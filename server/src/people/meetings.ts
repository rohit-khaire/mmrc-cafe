import { istMonth, meetingCreateBody, meetingUpdateBody, type MeetingRow, type Page } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Route } from '../http.ts';
import { audit, explainDuplicates, insertUser, likePattern, listQuery, PAGE_SIZE, setActive, updateUser } from './common.ts';

const SELECT = `
  SELECT u.id, e.name, e.email, u.username, u.is_active AS "isActive"
    FROM employees e JOIN users u ON u.id = e.user_id`;

async function readMeeting(db: Db, id: number): Promise<MeetingRow> {
  const { rows } = await db.query<MeetingRow>(`${SELECT} WHERE u.id = $1 AND e.is_meeting`, [id]);
  if (!rows[0]) throw notFound('Meeting Account');
  return rows[0];
}

export const meetingRoutes: Route[] = [
  {
    method: 'get', path: '/admin/meetings', access: 'super_admin',
    async run(ctx): Promise<Page<MeetingRow>> {
      const { q, status, page } = readQuery(ctx, listQuery);
      const where = `WHERE u.is_active = $1 AND e.is_meeting AND ($2 = '%%' OR concat_ws(' ', e.name, e.email, u.username) ILIKE $2)`;
      const params = [status === 'active', likePattern(q)];
      const [rows, count] = await Promise.all([
        ctx.deps.pool.query<MeetingRow>(`${SELECT} ${where} ORDER BY lower(e.name), u.id LIMIT ${PAGE_SIZE} OFFSET $3`, [...params, (page - 1) * PAGE_SIZE]),
        ctx.deps.pool.query<{ n: number }>(`SELECT count(*) AS n FROM employees e JOIN users u ON u.id = e.user_id ${where}`, params),
      ]);
      return { rows: rows.rows, total: count.rows[0]!.n };
    },
  },
  {
    method: 'post', path: '/admin/meetings', access: 'super_admin',
    run(ctx) {
      const body = readBody(ctx, meetingCreateBody);
      return explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        const id = await insertUser(tx, 'meeting', body.username, body.password, ctx.now);
        await tx.query(
          `INSERT INTO employees (user_id, name, designation, department, email, is_sodexo, is_meeting)
           VALUES ($1, $2, 'Meeting Account', 'Meetings', $3, false, true)`,
          [id, body.name, body.email],
        );
        // No monthly credits: wallet_month is tracked only for account locking.
        await tx.query(`INSERT INTO employee_accounts (employee_id, wallet_month) VALUES ($1, $2)`, [id, istMonth(ctx.now)]);
        const { password: _, ...details } = body;
        await audit(tx, ctx.user.id, 'meeting.create', id, details, ctx.now);
        return readMeeting(tx, id);
      }));
    },
  },
  {
    method: 'patch', path: '/admin/meetings/:id', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      const body = readBody(ctx, meetingUpdateBody);
      const saved = await explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        const before = await readMeeting(tx, id);
        await updateUser(tx, id, 'meeting', body.username, body.password);
        await tx.query(`UPDATE employees SET name = $2, email = $3 WHERE user_id = $1 AND is_meeting`, [id, body.name, body.email]);
        const after = await readMeeting(tx, id);
        await audit(tx, ctx.user.id, 'meeting.update', id, { before, after, passwordChanged: Boolean(body.password) }, ctx.now);
        return after;
      }));
      if (body.password) ctx.deps.events.disconnect(id);
      return saved;
    },
  },
  ...([['delete', '', false], ['post', '/reactivate', true]] as const).map(([method, suffix, active]): Route => ({
    method, path: `/admin/meetings/:id${suffix}`, access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      await withTx(ctx.deps.pool, async (tx) => {
        await setActive(tx, id, 'meeting', active);
        await audit(tx, ctx.user.id, active ? 'meeting.reactivate' : 'meeting.deactivate', id, {}, ctx.now);
      });
      if (!active) ctx.deps.events.disconnect(id);
    },
  })),
];
