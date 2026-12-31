import { randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { parseCookie, stringifySetCookie } from 'cookie';
import type { Request, Response } from 'express';
import svgCaptcha from 'svg-captcha';
import { changeEmailBody, changePasswordBody, loginBody, type SessionUser } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import type { Deps } from '../deps.ts';
import { AppError } from '../errors.ts';
import { readBody, type AuthUser, type Route } from '../http.ts';
import { createSession, endSessions, hashToken, SESSION_LIFE } from './sessions.ts';

const COOKIE = 'mmrc_session';
const CAPTCHA_LIFE = 10 * 60_000;
const PAUSE = 15 * 60_000;
// The office may share one network address, so a pause always applies to a username.
const MAX_FAILURES = { fromOneAddress: 5, fromAnywhere: 25 };

export const readToken = (req: Request) => parseCookie(req.headers.cookie ?? '')[COOKIE] ?? '';

export function setSessionCookie(deps: Deps, res: Response, token: string, maxAgeMs: number): void {
  res.append('Set-Cookie', stringifySetCookie({
    name: COOKIE, value: token, httpOnly: true, sameSite: 'lax', path: '/',
    secure: deps.config.publicUrl.startsWith('https:'), maxAge: Math.floor(maxAgeMs / 1000),
  }));
}

async function describeUser(db: Db, user: AuthUser): Promise<SessionUser> {
  const { rows } = await db.query<{ name: string; email: string | null }>(
    `SELECT coalesce((SELECT name FROM employees WHERE user_id = $1),
                     (SELECT business_name FROM caterers WHERE user_id = $1), 'HR') AS name,
            (SELECT email FROM users WHERE id = $1) AS email`,
    [user.id],
  );
  const { name, email } = rows[0]!;
  const session = { id: user.id, role: user.role, username: user.username, name, mustChangePassword: user.mustChangePassword };
  return user.role === 'super_admin' ? { ...session, email } : session;
}

async function isPaused(db: Db, keys: [string, number][], now: Date): Promise<boolean> {
  const { rows } = await db.query<{ key: string; failures: number }>(
    `SELECT key, failures FROM login_attempts WHERE key = ANY($1) AND expires_at > $2`, [keys.map(([key]) => key), now]);
  return rows.some((row) => row.failures >= keys.find(([key]) => key === row.key)![1]);
}

async function addFailure(db: Db, keys: [string, number][], now: Date): Promise<void> {
  for (const [key] of keys) {
    await db.query(
      `INSERT INTO login_attempts AS a (key, failures, expires_at) VALUES ($1, 1, $2)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN a.expires_at > $3 THEN a.failures + 1 ELSE 1 END, expires_at = EXCLUDED.expires_at`,
      [key, new Date(now.getTime() + PAUSE), now],
    );
  }
}

// Checked when the username doesn't exist, so the reply takes as long as for a real one.
const nobodysHash = hash(randomUUID());

export const authRoutes: Route[] = [
  {
    method: 'get', path: '/auth/captcha', access: 'public',
    async run({ deps, now }) {
      const { data, text } = svgCaptcha.create({ size: 5, noise: 2, color: false, width: 180, height: 56, fontSize: 52, ignoreChars: '0OoQ1IilL5Ss8B2Zz9gq6bUuVv' });
      const id = randomUUID();
      await deps.pool.query(`INSERT INTO captchas (id, answer, expires_at) VALUES ($1, $2, $3)`, [
        id, text.toLowerCase(), new Date(now.getTime() + CAPTCHA_LIFE),
      ]);
      return { id, svg: data };
    },
  },
  {
    method: 'post', path: '/auth/login', access: 'public',
    async run(ctx) {
      const { deps, req, res, now } = ctx;
      const body = readBody(ctx, loginBody);

      // Deleting the captcha as it is read means it can never be used twice.
      const captcha = await deps.pool.query<{ answer: string }>(
        `DELETE FROM captchas WHERE id = $1 RETURNING CASE WHEN expires_at > $2 THEN answer END AS answer`, [body.captchaId, now]);
      if (captcha.rows[0]?.answer !== body.captchaText.toLowerCase()) {
        throw new AppError(400, 'CAPTCHA_WRONG', 'The captcha text did not match. Please try the new one.', { fields: { captchaText: 'Type the new text' } });
      }

      const name = body.username.toLowerCase();
      const keys: [string, number][] = [[`${name}|${req.ip}`, MAX_FAILURES.fromOneAddress], [name, MAX_FAILURES.fromAnywhere]];
      if (await isPaused(deps.pool, keys, now)) {
        throw new AppError(429, 'LOGIN_PAUSED', 'Too many wrong attempts. Please wait 15 minutes, or ask HR to reset your password.');
      }

      const { rows } = await deps.pool.query<AuthUser & { password_hash: string; is_active: boolean }>(
        `SELECT id, role, username, must_change_password AS "mustChangePassword", password_hash, is_active
           FROM users WHERE lower(username) = $1`, [name]);
      const user = rows[0];
      const passwordOk = await verify(user?.password_hash ?? (await nobodysHash), body.password);
      if (!user || !passwordOk || !user.is_active || user.role !== body.role) {
        await addFailure(deps.pool, keys, now);
        throw new AppError(401, 'LOGIN_FAILED', 'The username or password is not right for this section.');
      }
      await deps.pool.query(`DELETE FROM login_attempts WHERE key = ANY($1)`, [keys.map(([key]) => key)]);
      setSessionCookie(deps, res, await createSession(deps.pool, user.id, now), SESSION_LIFE.employee);
      return { user: await describeUser(deps.pool, user) };
    },
  },
  {
    method: 'get', path: '/auth/me', access: 'public',
    // Signed out is a normal answer here, not an error.
    run: async ({ deps, user }) => ({ user: user ? await describeUser(deps.pool, user) : null }),
  },
  {
    method: 'post', path: '/auth/logout', access: 'signed_in',
    async run({ deps, req, res }) {
      await deps.pool.query(`DELETE FROM push_subscriptions WHERE session_hash = $1`, [hashToken(readToken(req))]);
      await deps.pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(readToken(req))]);
      setSessionCookie(deps, res, '', 0);
    },
  },
  {
    method: 'post', path: '/auth/password', access: 'signed_in',
    async run(ctx) {
      const { deps, user, req } = ctx;
      const body = readBody(ctx, changePasswordBody);
      const { rows } = await deps.pool.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [user.id]);
      if (!(await verify(rows[0]!.password_hash, body.current))) {
        throw new AppError(400, 'WRONG_PASSWORD', 'Your current password is not right.', { fields: { current: 'This is not your current password' } });
      }
      const next = await hash(body.next);
      await withTx(deps.pool, async (tx) => {
        await tx.query(`UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1`, [user.id, next]);
        await endSessions(tx, user.id, readToken(req));
      });
    },
  },
  {
    // HR's own address. It may match their employee login, so the unique index leaves super admins out.
    method: 'post', path: '/admin/email', access: 'super_admin',
    async run(ctx) {
      const { email } = readBody(ctx, changeEmailBody);
      await ctx.deps.pool.query(
        `UPDATE users SET email = $2,
                microsoft_id = CASE WHEN lower(email) IS DISTINCT FROM lower($2) THEN NULL ELSE microsoft_id END
          WHERE id = $1`, [ctx.user.id, email]);
    },
  },
];

