import { employeeCreateBody, employeeUpdateBody, formatINR, istMonth, type EmployeeRow, type Page } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { AppError, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Route } from '../http.ts';
import { lockAccount } from '../money/accounts.ts';
import { getAllowanceForMonth } from '../money/allowance.ts';
import { audit, explainDuplicates, insertUser, likePattern, listQuery, PAGE_SIZE, setActive, updateUser } from './common.ts';

const SELECT = `
  SELECT u.id, e.name, e.employee_code AS "employeeCode", e.designation, e.department, e.email,
         e.is_sodexo AS "isSodexo", u.username, u.is_active AS "isActive"
    FROM employees e JOIN users u ON u.id = e.user_id`;

async function readEmployee(db: Db, id: number): Promise<EmployeeRow> {
  const { rows } = await db.query<EmployeeRow>(`${SELECT} WHERE u.id = $1`, [id]);
  if (!rows[0]) throw notFound('Employee');
  return rows[0];
}

export const employeeRoutes: Route[] = [
  {
    method: 'get', path: '/admin/employees', access: 'super_admin',
    async run(ctx): Promise<Page<EmployeeRow>> {
      const { q, status, page } = readQuery(ctx, listQuery);
      const where = `WHERE u.is_active = $1 AND NOT e.is_meeting AND ($2 = '%%' OR concat_ws(' ', e.name, e.employee_code, e.designation, e.department, u.username) ILIKE $2)`;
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
        if (body.initialAllowance) {
          const monthly = await getAllowanceForMonth(tx, istMonth(ctx.now));
          const maxFood = body.isSodexo ? 0 : monthly.food;
          const fields: Record<string, string> = {};
          if (body.initialAllowance.foodPaise > maxFood) {
            fields['initialAllowance.foodPaise'] = body.isSodexo
              ? 'Sodexo employees receive Tea allowance only (Food must be ₹0)'
              : `Cannot exceed normal monthly Food allowance (${formatINR(maxFood)})`;
          }
          if (body.initialAllowance.teaPaise > monthly.tea) {
            fields['initialAllowance.teaPaise'] = `Cannot exceed normal monthly Tea allowance (${formatINR(monthly.tea)})`;
          }
          if (Object.keys(fields).length > 0) {
            throw new AppError(400, 'INVALID', Object.values(fields)[0]!, { fields });
          }
        }
        const id = await insertUser(tx, 'employee', body.username, body.password, ctx.now);
        await tx.query(
          `INSERT INTO employees (user_id, name, employee_code, designation, department, email, is_sodexo) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, body.name, body.employeeCode, body.designation, body.department, body.email, body.isSodexo],
        );
        await tx.query(`INSERT INTO employee_accounts (employee_id, wallet_month) VALUES ($1, $2)`, [id, istMonth(ctx.now)]);
        await lockAccount(
          tx,
          id,
          ctx.now,
          body.initialAllowance
            ? {
                amounts: { food: body.initialAllowance.foodPaise, tea: body.initialAllowance.teaPaise },
                actorId: ctx.user.id,
                note: 'New joinee allowance (this month only)',
              }
            : undefined,
        ); // credits this month's allowance (custom for new joinee, otherwise full)
        const { password: _, ...details } = body;
        await audit(tx, ctx.user.id, 'employee.create', id, details, ctx.now);
        return readEmployee(tx, id);
      }));
    },
  },
  {
    method: 'patch', path: '/admin/employees/:id', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      const body = readBody(ctx, employeeUpdateBody);
      const saved = await explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        // Refill first, so a Sodexo change never affects a month that has already begun.
        await lockAccount(tx, id, ctx.now);
        const before = await readEmployee(tx, id);
        await updateUser(tx, id, 'employee', body.username, body.password);
        await tx.query(
          `UPDATE employees SET name = $2, employee_code = $3, designation = $4, department = $5, email = $6, is_sodexo = $7 WHERE user_id = $1`,
          [id, body.name, body.employeeCode, body.designation, body.department, body.email, body.isSodexo],
        );
        const after = await readEmployee(tx, id);
        await audit(tx, ctx.user.id, 'employee.update', id, { before, after, passwordChanged: Boolean(body.password) }, ctx.now);
        return after;
      }));
      if (body.password) ctx.deps.events.disconnect(id);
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
