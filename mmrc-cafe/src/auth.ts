import type { Request, Response, NextFunction } from 'express';
import { pool, tx } from './db';

export const isDev = ['development', 'test'].includes(process.env.NODE_ENV ?? '');
export class HttpError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}
const ROLES = 'ARRAY(SELECT role FROM user_roles r WHERE r.user_id = u.id) AS roles, u.must_change, u.password_hash IS NOT NULL AS has_pw, u.pin_hash IS NOT NULL AS has_pin';

// Section 14. "One working day" for the caterer is assumed to be 12 hours.
function policy(type: string, roles: string[], hasPw: boolean) {
  if (roles.includes('ADMIN')) return { minutes: 30, sliding: true };
  if (type === 'LOCAL' && !hasPw) return { minutes: 90 * 24 * 60, sliding: true };
  if (type === 'CATERER') return { minutes: 12 * 60, sliding: false };
  return { minutes: 8 * 60, sliding: false };
}
const setCookie = (res: Response, id: string) =>
  res.cookie('sid', id, { httpOnly: true, secure: !isDev, sameSite: 'lax', maxAge: 90 * 864e5 });

export async function startSession(res: Response, userId: string, device: string) {
  const id = await tx(async (db) => {
    const u = (await db.query(
      `SELECT account_type, status, ${ROLES} FROM users u WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
    if (u?.status !== 'ACTIVE') throw new HttpError(403, 'NOT_ACTIVE');
    await db.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'NEW_LOGIN'
                    WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    const { rows } = await db.query(
      `INSERT INTO sessions (user_id, device, expires_at)
       VALUES ($1, $2, now() + make_interval(mins => $3)) RETURNING id`,
      [userId, device, policy(u.account_type, u.roles, u.has_pw).minutes]);
    return rows[0].id as string;
  });
  setCookie(res, id);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const sid: string = req.cookies.sid ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(sid)) throw new HttpError(401, 'SIGN_IN');
  const s = (await pool.query(
    `SELECT s.revoked_at, s.revoked_reason, s.expires_at > now() AS live, s.last_seen_at < now() - interval '1 minute' AS stale,
            u.id, u.name, u.account_type, u.status, ${ROLES}
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1`, [sid])).rows[0];
  if (s?.revoked_reason === 'NEW_LOGIN') throw new HttpError(401, 'SIGNED_IN_ELSEWHERE');
  if (!s || s.revoked_at || !s.live || s.status !== 'ACTIVE') throw new HttpError(401, 'SIGN_IN');
  const p = policy(s.account_type, s.roles, s.has_pw);
  if (p.sliding && s.stale) {
    await pool.query(`UPDATE sessions SET last_seen_at = now(),
      expires_at = now() + make_interval(mins => $2) WHERE id = $1`, [sid, p.minutes]);
    setCookie(res, sid);
  }
  res.locals.user = { id: s.id, name: s.name, roles: s.roles, mustChange: s.must_change, hasPin: s.has_pin };
  next();
}

export const requireRole = (role: string) => (_req: Request, res: Response, next: NextFunction) => {
  if (res.locals.user.mustChange || !res.locals.user.roles.includes(role)) throw new HttpError(403, 'FORBIDDEN');
  next();
};
export const hashOpts = { secret: Buffer.from(process.env.HASH_SECRET ?? ''), memoryCost: 19456, timeCost: 2, parallelism: 1 };
