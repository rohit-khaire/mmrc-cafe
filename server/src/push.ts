import { generateKeyPairSync, type webcrypto } from 'node:crypto';
import { z } from 'zod';
import { readToken } from './auth/routes.ts';
import { hashToken } from './auth/sessions.ts';
import type { Deps } from './deps.ts';
import { AppError } from './errors.ts';
import type { Route } from './http.ts';
import { authorization, encrypt, publicKeyOf } from './webPush.ts';

type JsonWebKey = webcrypto.JsonWebKey;

/** Only real browser push services, so nobody can make the server call an address of their choice. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;

const isPushAddress = (value: string) => {
  const url = URL.parse(value);
  return url?.protocol === 'https:' && url.port === '' && PUSH_HOSTS.test(url.hostname);
};

const subscription = z.object({
  endpoint: z.string().max(1000).refine(isPushAddress),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
});

/** Made on first use and kept in the database, so there is nothing to configure. */
async function serverKey(deps: Deps): Promise<JsonWebKey> {
  const made = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  await deps.pool.query(`INSERT INTO push_keys (id, private_jwk) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`, [made]);
  const { rows } = await deps.pool.query<{ private_jwk: JsonWebKey }>(`SELECT private_jwk FROM push_keys WHERE id = 1`);
  return rows[0]!.private_jwk;
}

async function send(deps: Deps, userId: number, message: { title: string; body: string; url: string }): Promise<void> {
  const { rows } = await deps.pool.query<{ endpoint: string; p256dh: string; auth: string }>(
    `SELECT p.endpoint, p.p256dh, p.auth FROM push_subscriptions p JOIN users u ON u.id = p.user_id AND u.is_active WHERE p.user_id = $1`, [userId]);
  if (rows.length === 0) return;
  const key = await serverKey(deps);
  const subject = deps.config.publicUrl.startsWith('https:') ? deps.config.publicUrl : 'mailto:admin@example.com';
  await Promise.all(rows.map(async ({ endpoint, p256dh, auth }) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization(key, endpoint, subject, deps.clock.now()),
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
      },
      body: new Uint8Array(encrypt(Buffer.from(JSON.stringify(message)), p256dh, auth)),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    // The browser has dropped this subscription.
    if (res.status === 404 || res.status === 410) await deps.pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
    else if (!res.ok) console.warn(`Push service answered ${res.status}`);
  }));
}

/** Call after the database has committed. It never delays or fails the action that caused it. */
export function notify(deps: Deps, userId: number, title: string, body: string, url: string): void {
  void send(deps, userId, { title, body, url }).catch((error) => console.warn('Push notification failed:', (error as Error).message));
}

export const pushRoutes: Route[] = [
  {
    method: 'get', path: '/push/key', access: 'signed_in',
    run: async ({ deps }) => ({ key: publicKeyOf(await serverKey(deps)) }),
  },
  {
    method: 'post', path: '/push/subscribe', access: 'signed_in',
    async run({ deps, req, user }) {
      const body = subscription.safeParse(req.body);
      if (!body.success) throw new AppError(400, 'BAD_SUBSCRIPTION', 'Notifications could not be turned on in this browser.');
      const { endpoint, keys } = body.data;
      // A shared phone belongs to whoever signed in last.
      await deps.pool.query(
        `INSERT INTO push_subscriptions (endpoint, user_id, session_hash, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, session_hash = $3, p256dh = $4, auth = $5`,
        [endpoint, user.id, hashToken(readToken(req)), keys.p256dh, keys.auth]);
    },
  },
  {
    method: 'post', path: '/push/unsubscribe', access: 'signed_in',
    async run({ deps, req, user }) {
      await deps.pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [String(req.body?.endpoint), user.id]);
    },
  },
];
