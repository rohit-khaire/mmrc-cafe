import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '@mmrc/shared';
import type { Db } from '../db.ts';
import type { AuthUser } from '../http.ts';

const MINUTE = 60_000;
/** How long a sign-in lasts after it was last used. */
export const SESSION_LIFE: Record<Role, number> = {
  employee: 30 * 24 * 60 * MINUTE,
  caterer: 12 * 60 * MINUTE,
  super_admin: 30 * MINUTE,
};

export const hashToken = (token: string) => createHash('sha256').update(token).digest();

export async function createSession(db: Db, userId: number, now: Date): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await db.query<{ role: Role }>(`SELECT role FROM users WHERE id = $1`, [userId]);
  await db.query(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)`, [
    hashToken(token), userId, now, new Date(now.getTime() + SESSION_LIFE[rows[0]!.role]),
  ]);
  return token;
}

/** Finds who is signed in. Real activity extends the session; a background refresh (`idle`) doesn't. */
export async function readSession(db: Db, token: string, now: Date, idle: boolean): Promise<AuthUser | null> {
  const { rows } = await db.query<AuthUser & { expires_at: Date }>(
    `SELECT u.id, u.role, u.username, u.must_change_password AS "mustChangePassword", s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.is_active`,
    [hashToken(token), now],
  );
  const row = rows[0];
  if (!row) return null;
  const { expires_at, ...user } = row;
  const life = SESSION_LIFE[user.role];
  // Saving on every request would be wasteful, so extend only after a thirtieth of the time has passed.
  if (!idle && expires_at.getTime() - now.getTime() < life - life / 30) {
    await db.query(`UPDATE sessions SET expires_at = $2 WHERE token_hash = $1`, [hashToken(token), new Date(now.getTime() + life)]);
  }
  return user;
}

export async function endSessions(db: Db, userId: number, exceptToken?: string): Promise<void> {
  await db.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND session_hash IS DISTINCT FROM $2`, [
    userId, exceptToken ? hashToken(exceptToken) : null,
  ]);
  await db.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2`, [
    userId, exceptToken ? hashToken(exceptToken) : null,
  ]);
}
