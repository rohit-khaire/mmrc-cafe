import type { MicrosoftSettings } from './auth/microsoft.ts';

export interface Config {
  databaseUrl: string;
  port: number;
  /** The address employees open. The printed QR code contains it. */
  publicUrl: string;
  /** How many reverse proxies stand in front of the app. */
  trustProxy: number;
  /** For example smtp://user:password@mail.example:587. Empty means emails are recorded but not sent. */
  smtpUrl: string;
  mailFrom: string;
  /** Sign-in with Microsoft 365. Null when it is switched off. */
  microsoft: { demo: true } | ({ demo: false } & MicrosoftSettings) | null;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readMicrosoft(env: NodeJS.ProcessEnv, publicUrl: string): Config['microsoft'] {
  const tenantId = env.MS_TENANT_ID?.trim() ?? '';
  const clientId = env.MS_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.MS_CLIENT_SECRET?.trim() ?? '';
  const given = [tenantId, clientId, clientSecret].filter(Boolean).length;
  if (env.MS_DEMO === '1') {
    if (given) throw new Error('Set MS_DEMO=1 or the three MS_ settings, not both');
    if (!['localhost', '127.0.0.1'].includes(new URL(publicUrl).hostname)) {
      throw new Error('MS_DEMO=1 signs people in without a password, so it works only when PUBLIC_URL is on localhost');
    }
    return { demo: true };
  }
  if (!given) return null;
  if (given < 3) throw new Error('Set all of MS_TENANT_ID, MS_CLIENT_ID and MS_CLIENT_SECRET, or none of them');
  // A name such as "common" would let accounts from any organisation in.
  if (!GUID.test(tenantId)) throw new Error('MS_TENANT_ID must be the Directory (tenant) ID, a long code with dashes');
  return { demo: false, tenantId: tenantId.toLowerCase(), clientId, clientSecret };
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT ?? 4000);
  const trustProxy = Number(env.TRUST_PROXY ?? 0);
  if (!Number.isInteger(port) || !Number.isInteger(trustProxy)) throw new Error('PORT and TRUST_PROXY must be whole numbers');
  const publicUrl = new URL(env.PUBLIC_URL ?? 'http://localhost:5173').origin;
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://mmrc:mmrc_dev_only@127.0.0.1:5433/mmrc_cafe',
    port,
    publicUrl,
    trustProxy,
    smtpUrl: env.SMTP_URL ?? '',
    mailFrom: env.MAIL_FROM ?? 'MMRC Café <no-reply@localhost>',
    microsoft: readMicrosoft(env, publicUrl),
  };
}
