import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify, type JsonWebKeyInput } from 'node:crypto';
import { parseCookie, stringifySetCookie } from 'cookie';
import type { Request, Response } from 'express';
import type { Config } from '../config.ts';
import type { Route } from '../http.ts';
import { setCookie } from './routes.ts';
import { createSession, SESSION_LIFE } from './sessions.ts';

const MS_COOKIE = 'mmrc_ms_oauth';
const FLOW_TTL_MS = 10 * 60_000;
const MULTI_TENANTS = new Set(['common', 'organizations', 'consumers']);

interface FlowState {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}

type JwkWithKid = JsonWebKeyInput['key'] & {
  kid?: string;
  use?: string;
};

interface JwksCache {
  tenantId: string;
  keys: JwkWithKid[];
  fetchedAt: number;
}

export interface IdTokenClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  nonce?: string;
  tid?: string;
  email?: string;
  preferred_username?: string;
  upn?: string;
}

let jwksCache: JwksCache | null = null;

export const isMicrosoftConfigured = (config: Config) =>
  Boolean(config.microsoftClientId && config.microsoftClientSecret);

const safeNext = (value: unknown): string => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  return value.startsWith('/login') ? '/' : value;
};

const loginError = (res: Response, code: string) => res.redirect(302, `/login?msError=${encodeURIComponent(code)}`);

const setFlowCookie = (config: Config, res: Response, flow: FlowState | null) => {
  const value = flow ? Buffer.from(JSON.stringify(flow), 'utf8').toString('base64url') : '';
  res.append('Set-Cookie', stringifySetCookie({
    name: MS_COOKIE,
    value,
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/auth/microsoft',
    secure: config.publicUrl.startsWith('https:'),
    maxAge: flow ? Math.floor(FLOW_TTL_MS / 1000) : 0,
  }));
};

const readFlowCookie = (req: Request): FlowState | null => {
  const raw = parseCookie(req.headers.cookie ?? '')[MS_COOKIE];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<FlowState>;
    if (
      typeof parsed.state === 'string' &&
      typeof parsed.nonce === 'string' &&
      typeof parsed.verifier === 'string' &&
      typeof parsed.next === 'string'
    ) {
      return parsed as FlowState;
    }
    return null;
  } catch {
    return null;
  }
};

const equalStrings = (a: string, b: string) => {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
};

async function fetchJwks(tenantId: string, force = false): Promise<JwkWithKid[]> {
  if (!force && jwksCache && jwksCache.tenantId === tenantId && Date.now() - jwksCache.fetchedAt < 3_600_000) {
    return jwksCache.keys;
  }
  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/discovery/v2.0/keys`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Failed to fetch Microsoft JWKS (${res.status})`);
  const body = (await res.json()) as { keys?: JwkWithKid[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { tenantId, keys, fetchedAt: Date.now() };
  return keys;
}

/** Verifies signature and standard OIDC claims on a Microsoft v2.0 id_token. */
export function verifyIdTokenClaims(
  idToken: string,
  keys: JwkWithKid[],
  expected: { clientId: string; tenantId: string; nonce: string; nowSeconds: number },
): IdTokenClaims {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported ID token algorithm');

  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('UNKNOWN_KID');

  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const signed = Buffer.from(`${headerPart}.${payloadPart}`, 'utf8');
  const signature = Buffer.from(signaturePart, 'base64url');
  if (!verify('RSA-SHA256', signed, publicKey, signature)) {
    throw new Error('Invalid ID token signature');
  }

  const claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as IdTokenClaims;
  const audMatch = Array.isArray(claims.aud) ? claims.aud.includes(expected.clientId) : claims.aud === expected.clientId;
  if (!audMatch) throw new Error('Invalid ID token audience');

  if (typeof claims.exp !== 'number' || claims.exp <= expected.nowSeconds) throw new Error('ID token expired');
  if (typeof claims.nbf === 'number' && claims.nbf > expected.nowSeconds + 60) throw new Error('ID token not yet valid');

  if (typeof claims.nonce !== 'string' || !equalStrings(claims.nonce, expected.nonce)) {
    throw new Error('Invalid ID token nonce');
  }

  const expectedIssuer = MULTI_TENANTS.has(expected.tenantId.toLowerCase())
    ? (claims.tid ? `https://login.microsoftonline.com/${claims.tid}/v2.0` : '')
    : `https://login.microsoftonline.com/${expected.tenantId}/v2.0`;
  if (!expectedIssuer || claims.iss !== expectedIssuer) {
    throw new Error('Invalid ID token issuer');
  }
  return claims;
}

export const extractMicrosoftEmail = (claims: IdTokenClaims): string | null => {
  for (const candidate of [claims.email, claims.preferred_username, claims.upn]) {
    if (typeof candidate === 'string' && candidate.trim().includes('@')) {
      return candidate.trim().toLowerCase();
    }
  }
  return null;
};

async function verifyMicrosoftIdToken(config: Config, idToken: string, nonce: string, now: Date): Promise<IdTokenClaims> {
  const expected = {
    clientId: config.microsoftClientId,
    tenantId: config.microsoftTenantId,
    nonce,
    nowSeconds: Math.floor(now.getTime() / 1000),
  };
  let keys = await fetchJwks(config.microsoftTenantId);
  try {
    return verifyIdTokenClaims(idToken, keys, expected);
  } catch (error) {
    if ((error as Error).message !== 'UNKNOWN_KID') throw error;
    // Key rotation: retry once with fresh JWKS.
    keys = await fetchJwks(config.microsoftTenantId, true);
    return verifyIdTokenClaims(idToken, keys, expected);
  }
}

export const microsoftAuthRoutes: Route[] = [
  {
    method: 'get', path: '/auth/providers', access: 'public',
    run: ({ deps }) => ({ microsoft: isMicrosoftConfigured(deps.config) }),
  },
  {
    method: 'get', path: '/auth/microsoft', access: 'public',
    run({ deps, req, res }) {
      const { config } = deps;
      if (!isMicrosoftConfigured(config)) return void loginError(res, 'not_configured');

      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const next = safeNext(req.query.next);
      setFlowCookie(config, res, { state, nonce, verifier, next });

      const authorize = new URL(`https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenantId)}/oauth2/v2.0/authorize`);
      authorize.search = new URLSearchParams({
        client_id: config.microsoftClientId,
        response_type: 'code',
        redirect_uri: config.microsoftRedirectUri,
        response_mode: 'query',
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      res.redirect(302, authorize.toString());
    },
  },
  {
    method: 'get', path: '/auth/microsoft/callback', access: 'public',
    async run({ deps, req, res, now }) {
      const { config, pool } = deps;
      const flow = readFlowCookie(req);
      setFlowCookie(config, res, null);

      if (!isMicrosoftConfigured(config)) return void loginError(res, 'not_configured');
      if (typeof req.query.error === 'string') {
        return void loginError(res, req.query.error === 'access_denied' ? 'cancelled' : 'failed');
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!flow || !code || !state || !equalStrings(state, flow.state)) {
        return void loginError(res, 'state_invalid');
      }

      try {
        const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(config.microsoftTenantId)}/oauth2/v2.0/token`;
        const tokenRes = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: config.microsoftClientId,
            client_secret: config.microsoftClientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: config.microsoftRedirectUri,
            code_verifier: flow.verifier,
            scope: 'openid profile email',
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!tokenRes.ok) return void loginError(res, 'failed');
        const tokenBody = (await tokenRes.json()) as { id_token?: string };
        if (typeof tokenBody.id_token !== 'string') return void loginError(res, 'failed');

        const claims = await verifyMicrosoftIdToken(config, tokenBody.id_token, flow.nonce, now);
        const email = extractMicrosoftEmail(claims);
        if (!email) return void loginError(res, 'no_email');

        // Only registered, active Employees can sign in with Microsoft 365.
        const { rows } = await pool.query<{ id: number }>(
          `SELECT u.id
             FROM users u
             JOIN employees e ON e.user_id = u.id
            WHERE lower(e.email) = lower($1)
              AND u.role = 'employee'
              AND u.is_active
              AND NOT e.is_meeting`,
          [email],
        );
        if (rows.length === 0) return void loginError(res, 'not_registered');
        if (rows.length > 1) return void loginError(res, 'duplicate_email');

        const token = await createSession(pool, rows[0]!.id, now);
        setCookie(deps, res, token, SESSION_LIFE.employee);
        res.redirect(302, safeNext(flow.next));
      } catch (error) {
        console.error('Microsoft 365 sign-in failed:', error);
        loginError(res, 'failed');
      }
    },
  },
];
