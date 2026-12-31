import { z } from 'zod';
import { employeeCreateBody, employeeUpdateBody, istMonth, type EmployeeRow, type Page } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { AppError, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Route } from '../http.ts';
import { lockAccount } from '../money/accounts.ts';
import { audit, explainDuplicates, insertUser, likePattern, listQuery, PAGE_SIZE, refuseUsedEmail, setActive, updateUser } from './common.ts';

const SELECT = `
  SELECT u.id, e.name, e.employee_code AS "employeeCode", e.designation, e.department, e.email,
         e.is_sodexo AS "isSodexo", e.is_meeting AS "isMeeting", u.username, u.is_active AS "isActive"
    FROM employees e JOIN users u ON u.id = e.user_id`;

async function readEmployee(db: Db, id: number): Promise<EmployeeRow> {
  const { rows } = await db.query<EmployeeRow>(`${SELECT} WHERE u.id = $1`, [id]);
  if (!rows[0]) throw notFound('Employee');
  return rows[0];
}

/** `firstname.lastname` in lowercase, or the only word of a one-word name. */
function codeFromName(name: string): string {
  const words = name.toLowerCase().split(/[\s.,]+/)
    .map((word) => word.replace(/[^\p{L}\p{M}\p{N}-]/gu, ''))
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  return words.length > 1 ? `${words[0]}.${words.at(-1)}` : (words[0] ?? '');
}

/** The first of ramesh.patil, ramesh.patil2 and so on that no other employee has, deleted ones included. */
async function freeCode(db: Db, name: string, ownerId: number | null): Promise<string> {
  const base = codeFromName(name);
  if (!base) {
    const message = 'No ID can be made from this name. Type the Employee ID.';
    throw new AppError(400, 'INVALID', message, { fields: { employeeCode: message } });
  }
  // Two saves of the same name take turns, so the second one gets the next number.
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [base]);
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : String(n);
    const code = base.slice(0, 40 - suffix.length) + suffix;
    const { rowCount } = await db.query(
      `SELECT 1 FROM employees WHERE lower(employee_code) = lower($1) AND user_id IS DISTINCT FROM $2`, [code, ownerId]);
    if (!rowCount) return code;
  }
}

const codeQuery = z.object({ name: z.string().trim().max(120), id: z.coerce.number().int().positive().optional() });

export const employeeRoutes: Route[] = [
  {
    // What "No MMRC ID" will fill in, to show on the form. It is chosen again when saving.
    method: 'get', path: '/admin/employees/free-code', access: 'super_admin',
    async run(ctx) {
      const { name, id } = readQuery(ctx, codeQuery);
      return { employeeCode: await freeCode(ctx.deps.pool, name, id ?? null) };
    },
  },
  {
    method: 'get', path: '/admin/employees', access: 'super_admin',
    async run(ctx): Promise<Page<EmployeeRow>> {
      const { q, status, page } = readQuery(ctx, listQuery);
      const where = `WHERE u.is_active = $1 AND ($2 = '%%' OR concat_ws(' ', e.name, e.employee_code, e.designation, e.department, u.username) ILIKE $2)`;
      const params = [status === 'active', likePattern(q)];
      const [rows, count] = await Promise.all([
        ctx.deps.pool.query<EmployeeRow>(`${SELECT} ${where} ORDER BY lower(e.name), u.id LIMIT ${PAGE_SIZE} OFFSET $3`, [...params, (page - 1) * PAGE_SIZE]),
        ctx.deps.pool.query<{ n: number }>(`SELECT count(*) AS n FROM employees e JOIN users u ON u.id = e.user_id ${where}`, params),
      ]);
      return { rows: rows.rows, total: count.rows[0]!.n };
    },
  },
  {
    method: 'post', path: '/admin/employees', access: 'super_admin',
    run(ctx) {
      const body = readBody(ctx, employeeCreateBody);
      return explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        const id = await insertUser(tx, 'employee', body.username, body.password, body.email, ctx.now);
        await refuseUsedEmail(tx, body.email, id);
        const employeeCode = body.noMmrcId ? await freeCode(tx, body.name, id) : body.employeeCode;
        await tx.query(
          `INSERT INTO employees (user_id, name, employee_code, designation, department, email, is_sodexo, is_meeting) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, body.name, employeeCode, body.designation, body.department, body.email, body.isSodexo, body.isMeeting],
        );
        await tx.query(`INSERT INTO employee_accounts (employee_id, wallet_month) VALUES ($1, $2)`, [id, istMonth(ctx.now)]);
        const joinee = body.newJoinee && { food: body.newJoinee.foodPaise, tea: body.newJoinee.teaPaise };
        await lockAccount(tx, id, ctx.now, joinee); // the first credit: a new joinee's amounts, or else a full month
        const { password: _, ...details } = body;
        await audit(tx, ctx.user.id, 'employee.create', id, { ...details, employeeCode }, ctx.now);
        return readEmployee(tx, id);
      }));
    },
  },
  {
    method: 'patch', path: '/admin/employees/:id', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      const body = readBody(ctx, employeeUpdateBody);
      let signedOut = false;
      const saved = await explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        // Refill first, so a Sodexo change never affects a month that has already begun.
        await lockAccount(tx, id, ctx.now);
        const before = await readEmployee(tx, id);
        signedOut = await updateUser(tx, id, 'employee', body.username, body.password, body.email);
        await refuseUsedEmail(tx, body.email, id);
        const employeeCode = body.noMmrcId ? await freeCode(tx, body.name, id) : body.employeeCode;
        await tx.query(
          `UPDATE employees SET name = $2, employee_code = $3, designation = $4, department = $5, email = $6, is_sodexo = $7 AND NOT is_meeting WHERE user_id = $1`,
          [id, body.name, employeeCode, body.designation, body.department, body.email, body.isSodexo],
        );
        const after = await readEmployee(tx, id);
        await audit(tx, ctx.user.id, 'employee.update', id, { before, after, passwordChanged: Boolean(body.password) }, ctx.now);
        return after;
      }));
      if (signedOut) ctx.deps.events.disconnect(id);
      ctx.deps.events.publish({ userIds: [id] }, ['wallet']);
      return saved;
    },
  },
  {
    method: 'delete', path: '/admin/employees/:id', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      await withTx(ctx.deps.pool, async (tx) => {
        await lockAccount(tx, id, ctx.now);
        await setActive(tx, id, 'employee', false);
        await audit(tx, ctx.user.id, 'employee.deactivate', id, {}, ctx.now);
      });
      ctx.deps.events.disconnect(id);
    },
  },
  {
    method: 'post', path: '/admin/employees/:id/reactivate', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      await withTx(ctx.deps.pool, async (tx) => {
        await lockAccount(tx, id, ctx.now);
        await setActive(tx, id, 'employee', true);
        await lockAccount(tx, id, ctx.now); // credits this month, unless it was already credited
        await audit(tx, ctx.user.id, 'employee.reactivate', id, {}, ctx.now);
      });
    },
  },
];
