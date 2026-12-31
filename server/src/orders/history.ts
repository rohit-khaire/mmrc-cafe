import { z } from 'zod';
import { collectBody, formatINR, istDate, type HistoryRow, type OutstandingRow } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { AppError } from '../errors.ts';
import { readBody, readId, readQuery, type Route } from '../http.ts';
import { sendDueEmails } from '../jobs/mailer.ts';
import { collectOutstanding, lockAccount } from '../money/accounts.ts';
import { likePattern } from '../people/common.ts';

export const HISTORY = `
  SELECT t.id, t.type, t.created_at AS at, t.business_date AS "businessDate", t.order_id AS "orderId", t.note,
         json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department, 'isMeeting', e.is_meeting) AS employee,
         c.business_name AS "catererName", l.*,
         (SELECT string_agg(i.name || ' × ' || i.quantity, ', ' ORDER BY i.id) FROM order_items i WHERE i.order_id = t.order_id) AS items,
         CASE WHEN t.actor_id IS NULL THEN NULL
              ELSE coalesce((SELECT name FROM employees WHERE user_id = t.actor_id),
                            (SELECT business_name FROM caterers WHERE user_id = t.actor_id), 'HR') END AS "actorName"
    FROM transactions t
    JOIN employees e ON e.user_id = t.employee_id
    LEFT JOIN caterers c ON c.user_id = t.caterer_id
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(amount_paise) FILTER (WHERE account = 'food'), 0) AS "foodPaise",
             coalesce(sum(amount_paise) FILTER (WHERE account = 'tea'), 0) AS "teaPaise",
             coalesce(sum(amount_paise) FILTER (WHERE account = 'outstanding' AND category = 'food'), 0) AS "outstandingFoodPaise",
             coalesce(sum(amount_paise) FILTER (WHERE account = 'outstanding' AND category = 'tea'), 0) AS "outstandingTeaPaise",
             coalesce(sum(amount_paise) FILTER (WHERE account = 'meeting' AND category = 'food'), 0) AS "meetingFoodPaise",
             coalesce(sum(amount_paise) FILTER (WHERE account = 'meeting' AND category = 'tea'), 0) AS "meetingTeaPaise",
             coalesce(-sum(amount_paise) FILTER (WHERE account = 'outstanding' AND category IS NULL), 0) AS "collectedPaise"
        FROM ledger_entries WHERE transaction_id = t.id
    ) l`;

const PAGE = 40;
const historyQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(100).default(''),
});

/** One page, newest first. `more` says whether older transactions exist. */
async function readPage(db: Db, owner: 'employee_id' | 'caterer_id', userId: number, query: z.output<typeof historyQuery>) {
  const { rows } = await db.query<HistoryRow>(
    `${HISTORY} WHERE t.${owner} = $1 AND ($2::bigint IS NULL OR t.id < $2)
        AND ($3 = '%%' OR concat_ws(' ', e.name, e.designation, e.department) ILIKE $3)
      ORDER BY t.id DESC LIMIT ${PAGE + 1}`, [userId, query.before ?? null, likePattern(query.q)]);
  return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
}

export const historyRoutes: Route[] = [
  {
    method: 'get', path: '/employee/history', access: ['employee', 'meeting'],
    run: (ctx) => readPage(ctx.deps.pool, 'employee_id', ctx.user.id, { ...readQuery(ctx, historyQuery), q: '' }),
  },
  {
    method: 'get', path: '/caterer/history', access: 'caterer',
    run: (ctx) => readPage(ctx.deps.pool, 'caterer_id', ctx.user.id, readQuery(ctx, historyQuery)),
  },
  {
    method: 'get', path: '/caterer/outstanding', access: 'caterer',
    async run({ deps, user }): Promise<OutstandingRow[]> {
      const { rows } = await deps.pool.query<OutstandingRow>(
        `SELECT json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department) AS employee,
                o.balance_paise AS "balancePaise", u.is_active AS "isActive"
           FROM outstanding_balances o JOIN employees e ON e.user_id = o.employee_id JOIN users u ON u.id = o.employee_id
          WHERE o.caterer_id = $1 AND o.balance_paise <> 0 ORDER BY o.balance_paise DESC, lower(e.name)`, [user.id]);
      return rows;
    },
  },
  {
    method: 'post', path: '/caterer/outstanding/reminders', access: 'caterer',
    async run({ deps, user, now }) {
      const count = await withTx(deps.pool, async (tx) => {
        const { rows } = await tx.query<{ name: string; email: string; balance_paise: number; caterer: string }>(
          `SELECT e.name, e.email, o.balance_paise, c.business_name AS caterer
             FROM outstanding_balances o
             JOIN employees e ON e.user_id = o.employee_id
             JOIN caterers c ON c.user_id = o.caterer_id
            WHERE o.caterer_id = $1 AND o.balance_paise > 0 AND e.email IS NOT NULL
            ORDER BY lower(e.name), e.user_id`, [user.id]);
        if (rows.length > 0 && !deps.mailer) {
          throw new AppError(503, 'MAIL_UNAVAILABLE', 'Email is not configured. Set up SMTP before sending reminders.');
        }
        for (const row of rows) {
          const amount = formatINR(row.balance_paise);
          const body = [
            `Dear ${row.name},`,
            '',
            `Your outstanding balance with ${row.caterer} is ${amount} as of ${istDate(now)}.`,
            'Please contact the caterer to arrange payment.',
            '',
            'MMRC Café',
          ].join('\n');
          await tx.query(
            `INSERT INTO email_outbox (to_email, subject, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $4)`,
            [row.email, `MMRC Café: outstanding balance of ${amount}`, body, now],
          );
        }
        return rows.length;
      });
      if (count > 0) await sendDueEmails(deps);
      return { queued: count };
    },
  },
  {
    method: 'post', path: '/caterer/outstanding/:employeeId/collect', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const employeeId = readId(ctx, 'employeeId');
      const body = readBody(ctx, collectBody);
      await withTx(deps.pool, async (tx) => {
        const account = await lockAccount(tx, employeeId, now);
        await collectOutstanding(tx, account, { catererId: user.id, actorId: user.id, ...body, now });
      });
      deps.events.publish({ userIds: [user.id, employeeId] }, ['outstanding', 'wallet']);
    },
  },
];
