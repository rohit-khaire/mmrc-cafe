import { hash } from '@node-rs/argon2';
import { z } from 'zod';
import type { Role } from '@mmrc/shared';
import { endSessions } from '../auth/sessions.ts';
import type { Tx } from '../db.ts';
import { AppError, notFound } from '../errors.ts';

export const PAGE_SIZE = 50;

export const listQuery = z.object({
  q: z.string().trim().max(100).default(''),
  status: z.enum(['active', 'inactive']).default('active'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Turns typed text into a LIKE pattern in which % and _ are ordinary characters. */
export const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

export async function audit(tx: Tx, actorId: number, action: string, entityId: number, details: object, now: Date): Promise<void> {
  await tx.query(`INSERT INTO audit_log (actor_id, action, entity_id, details, created_at) VALUES ($1, $2, $3, $4, $5)`, [
    actorId, action, entityId, JSON.stringify(details), now,
  ]);
}

const EMAIL_TAKEN = 'This email already belongs to another employee or vendor. Check the Deleted list too.';

const TAKEN: Record<string, [string, string]> = {
  users_username_key: ['username', 'This username is already taken'],
  users_email_key: ['email', EMAIL_TAKEN],
  employees_code_key: ['employeeCode', 'Another employee already has this ID'],
};

/** Explains a duplicate username, email or employee ID beside the right form field. */
export async function explainDuplicates<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const taken = TAKEN[(error as { constraint?: string }).constraint ?? ''];
    if (taken) throw new AppError(409, 'TAKEN', taken[1], { fields: { [taken[0]]: taken[1] } });
    throw error;
  }
}

/**
 * The index on users.email can't see an address that migration 003 left out as a duplicate, so this
 * also looks at the addresses on file. Someone who already has an address may keep it.
 */
export async function refuseUsedEmail(tx: Tx, email: string, id: number): Promise<void> {
  const { rows } = await tx.query<{ user_id: number }>(
    `SELECT user_id FROM employees WHERE lower(email) = lower($1)
     UNION ALL SELECT user_id FROM caterers WHERE lower(email) = lower($1)`,
    [email],
  );
  if (rows.length > 0 && !rows.some((row) => row.user_id === id)) {
    throw new AppError(409, 'TAKEN', EMAIL_TAKEN, { fields: { email: EMAIL_TAKEN } });
  }
}

export async function insertUser(tx: Tx, role: Role, username: string, password: string, email: string, now: Date): Promise<number> {
  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO users (role, username, password_hash, email, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [role, username, await hash(password), email, now],
  );
  return rows[0]!.id;
}

/**
 * Changes the login. A new password signs the person out everywhere. So does a new email on a login
 * linked to Microsoft, and the link is dropped. Returns whether they were signed out.
 */
export async function updateUser(tx: Tx, id: number, role: Role, username: string, password: string | undefined, email: string): Promise<boolean> {
  const { rows } = await tx.query<{ unlink: boolean }>(
    `SELECT microsoft_id IS NOT NULL AND lower(email) IS DISTINCT FROM lower($3) AS unlink FROM users WHERE id = $1 AND role = $2`,
    [id, role, email],
  );
  if (!rows[0]) throw notFound(role === 'employee' ? 'Employee' : 'Vendor');
  const { unlink } = rows[0];
  await tx.query(
    `UPDATE users SET username = $2, password_hash = coalesce($3, password_hash), email = $4,
            microsoft_id = CASE WHEN $5 THEN NULL ELSE microsoft_id END
      WHERE id = $1`,
    [id, username, password ? await hash(password) : null, email, unlink],
  );
  const signOut = Boolean(password) || unlink;
  if (signOut) await endSessions(tx, id);
  return signOut;
}

export async function setActive(tx: Tx, id: number, role: Role, active: boolean): Promise<void> {
  const { rowCount } = await tx.query(`UPDATE users SET is_active = $3 WHERE id = $1 AND role = $2`, [id, role, active]);
  if (!rowCount) throw notFound(role === 'employee' ? 'Employee' : 'Vendor');
  if (!active) await endSessions(tx, id);
}
