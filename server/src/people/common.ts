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

const TAKEN: Record<string, [string, string]> = {
  users_username_key: ['username', 'This username is already taken'],
  employees_code_key: ['employeeCode', 'Another employee already has this ID'],
  employees_email_key: ['email', 'Another employee already has this email'],
};

/** Explains a duplicate username or employee ID beside the right form field. */
export async function explainDuplicates<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const taken = TAKEN[(error as { constraint?: string }).constraint ?? ''];
    if (taken) throw new AppError(409, 'TAKEN', taken[1], { fields: { [taken[0]]: taken[1] } });
    throw error;
  }
}

export async function insertUser(tx: Tx, role: Role, username: string, password: string, now: Date): Promise<number> {
  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO users (role, username, password_hash, created_at) VALUES ($1, $2, $3, $4) RETURNING id`,
    [role, username, await hash(password), now],
  );
  return rows[0]!.id;
}

const ROLE_LABEL: Record<Role, string> = {
  employee: 'Employee',
  meeting: 'Meeting account',
  caterer: 'Vendor',
  super_admin: 'Admin',
};

/** Changes the login. A new password signs the person out everywhere. */
export async function updateUser(tx: Tx, id: number, role: Role, username: string, password: string | undefined): Promise<void> {
  const { rowCount } = await tx.query(
    `UPDATE users SET username = $3, password_hash = coalesce($4, password_hash) WHERE id = $1 AND role = $2`,
    [id, role, username, password ? await hash(password) : null],
  );
  if (!rowCount) throw notFound(ROLE_LABEL[role]);
  if (password) await endSessions(tx, id);
}

export async function setActive(tx: Tx, id: number, role: Role, active: boolean): Promise<void> {
  const { rowCount } = await tx.query(`UPDATE users SET is_active = $3 WHERE id = $1 AND role = $2`, [id, role, active]);
  if (!rowCount) throw notFound(ROLE_LABEL[role]);
  if (!active) await endSessions(tx, id);
}
