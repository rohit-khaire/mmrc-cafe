import { notify } from '../push.ts';
import { z } from 'zod';
import {
  autoDebitDeadline, formatINR, helperNamesBody, reasonBody, requestAcceptBody, requestCreateBody, requestModifyBody,
  type Category, type HelperNames, type PaymentResult, type PersonSummary, type RequestStatus, type RequestView,
} from '@mmrc/shared';
import { withTx, type Db, type Tx } from '../db.ts';
import type { Deps } from '../deps.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Ctx, type Route } from '../http.ts';
import { lockAccount } from '../money/accounts.ts';
import { likePattern } from '../people/common.ts';
import { addUp, createPaidOrder, priceLines, readReceipt, type PricedLine } from './payments.ts';

const REQUESTS = `
  SELECT r.id, r.status, r.peon_name AS "peonName", r.modify_reason AS "modifyReason", r.decline_reason AS "declineReason",
         r.due_at AS "dueAt", r.created_at AS "createdAt", r.resolved_at AS "resolvedAt",
         json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department) AS employee,
         c.business_name AS "catererName", i.*
    FROM payment_requests r
    JOIN employees e ON e.user_id = r.employee_id
    JOIN caterers c ON c.user_id = r.caterer_id
    CROSS JOIN LATERAL (
      SELECT json_agg(json_build_object('id', id, 'name', name, 'category', category, 'unitPricePaise', unit_price_paise,
                                        'originalQuantity', original_quantity, 'quantity', quantity) ORDER BY id) AS items,
             (coalesce(sum(unit_price_paise * quantity) FILTER (WHERE category = 'food'), 0))::bigint AS "foodPaise",
             (coalesce(sum(unit_price_paise * quantity) FILTER (WHERE category = 'tea'), 0))::bigint AS "teaPaise",
             sum(unit_price_paise * original_quantity)::bigint AS "originalTotalPaise"
        FROM payment_request_items WHERE request_id = r.id
    ) i`;

/** Every request that is still waiting, however many there are, then the latest settled ones. */
const listRequests = async (db: Db, owner: 'employee_id' | 'caterer_id', userId: number) =>
  (await db.query<RequestView>(
    `${REQUESTS} WHERE r.${owner} = $1 AND (r.status = 'pending' OR r.id IN (
        SELECT id FROM payment_requests WHERE ${owner} = $1 AND status <> 'pending' ORDER BY id DESC LIMIT 50))
      ORDER BY (r.status = 'pending') DESC, r.id DESC`, [userId])).rows;

/** Is the bill of this saved request the same as the one that has just been sent? */
async function sameBill(tx: Tx, id: number, body: z.output<typeof requestCreateBody>): Promise<boolean> {
  const { rows } = await tx.query<{ same: boolean }>(
    `SELECT r.employee_id = $2
            AND r.peon_name IS NOT DISTINCT FROM $5
            AND (SELECT array_agg(i.item_id || ':' || i.original_quantity ORDER BY i.item_id, i.original_quantity) FROM payment_request_items i WHERE i.request_id = r.id)
              = (SELECT array_agg(d.item_id || ':' || b.quantity ORDER BY d.item_id, b.quantity)
                   FROM unnest($3::bigint[], $4::int[]) AS b (id, quantity) JOIN daily_menu_items d ON d.id = b.id) AS same
       FROM payment_requests r WHERE r.id = $1`,
    [id, body.employeeId, body.items.map((item) => item.menuItemId), body.items.map((item) => item.quantity), body.peonName]);
  return rows[0]?.same === true;
}

interface OpenRequest {
  id: number;
  caterer_id: number;
  employee_id: number;
  status: RequestStatus;
  due_at: Date;
  created_at: Date;
}

/** Locks a request that can still be answered. Whoever gets here first decides it. */
async function lockOpen(tx: Tx, id: number, owner: 'employee_id' | 'caterer_id', userId: number, now: Date): Promise<OpenRequest> {
  const { rows } = await tx.query<OpenRequest>(
    `SELECT id, caterer_id, employee_id, status, due_at, created_at FROM payment_requests WHERE id = $1 AND ${owner} = $2 FOR UPDATE`, [id, userId]);
  const request = rows[0];
  if (!request) throw notFound('Request');
  if (request.status !== 'pending') throw conflict('ALREADY_ANSWERED', 'This request has already been settled.');
  if (request.due_at <= now) throw conflict('DEADLINE_PASSED', 'The 7 PM deadline has passed, so this request is being debited automatically.');
  return request;
}

async function currentLines(tx: Tx, requestId: number): Promise<PricedLine[]> {
  const { rows } = await tx.query<PricedLine>(
    `SELECT item_id AS "itemId", name, category, unit_price_paise AS "unitPricePaise", quantity
       FROM payment_request_items WHERE request_id = $1 AND quantity > 0 ORDER BY id`, [requestId]);
  return rows;
}

const close = (tx: Tx, id: number, status: RequestStatus, now: Date, orderId: number | null = null, declineReason: string | null = null) =>
  tx.query(`UPDATE payment_requests SET status = $2, resolved_at = $3, order_id = $4, decline_reason = $5 WHERE id = $1`, [id, status, now, orderId, declineReason]);

function announce(deps: Deps, request: Pick<OpenRequest, 'caterer_id' | 'employee_id'>, paid: boolean): void {
  deps.events.publish({ userIds: [request.employee_id] }, paid ? ['requests', 'wallet'] : ['requests']);
  deps.events.publish({ userIds: [request.caterer_id] }, paid ? ['requests', 'outstanding'] : ['requests']);
}

const inIndia = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const dayText = inIndia({ day: 'numeric', month: 'long', year: 'numeric' });
const timeText = inIndia({ hour: 'numeric', minute: '2-digit', hour12: true });

/** Debits one overdue request and queues its email, together. */
async function settleOne(deps: Deps, id: number, employeeId: number): Promise<void> {
  const now = deps.clock.now();
  const settled = await withTx(deps.pool, async (tx) => {
    const account = await lockAccount(tx, employeeId, now);
    const { rows } = await tx.query<OpenRequest & { peon_name: string | null }>(
      `SELECT id, caterer_id, employee_id, status, due_at, created_at, peon_name FROM payment_requests WHERE id = $1 FOR UPDATE`, [id]);
    const request = rows[0]!;
    if (request.status !== 'pending') return null; // answered while we waited for the lock
    const lines = await currentLines(tx, id);
    const { orderId, split } = await createPaidOrder(tx, account, {
      type: 'auto_debit', source: 'request', catererId: request.caterer_id, actorId: null,
      amounts: addUp(lines), lines, agreedOutstandingPaise: null, now,
    });
    await close(tx, id, 'auto_debited', now, orderId);

    const person = await tx.query<{ name: string; email: string | null; caterer: string }>(
      `SELECT e.name, e.email, (SELECT business_name FROM caterers WHERE user_id = $2) AS caterer FROM employees e WHERE e.user_id = $1`,
      [employeeId, request.caterer_id]);
    const { name, email, caterer } = person.rows[0]!;
    if (email) {
      const total = formatINR(lines.reduce((sum, line) => sum + line.unitPricePaise * line.quantity, 0));
      const day = dayText.format(request.created_at);
      const body = [
        `Dear ${name},`,
        '',
        `${caterer} sent you a request on ${day} at ${timeText.format(request.created_at)}. It was not answered by 7:00 PM, so it has been debited automatically.`,
        `Peon name: ${request.peon_name ?? 'Not recorded'}`,
        '',
        ...lines.map((line) => `  ${line.name} × ${line.quantity}: ${formatINR(line.unitPricePaise * line.quantity)}`),
        `  Total: ${total}`,
        '',
        ...(account.isMeeting ? ['  This is a meeting account: MMRC pays for it.'] : [
          `  From your Food wallet: ${formatINR(split.wallet.food)}`,
          `  From your Tea wallet: ${formatINR(split.wallet.tea)}`,
          ...(split.outstandingTotal > 0 ? [`  Added to your outstanding, to be paid to ${caterer}: ${formatINR(split.outstandingTotal)}`] : []),
        ]),
        '',
        `See your history: ${deps.config.publicUrl}/history`,
        '',
        'MMRC Café',
      ].join('\n');
      await tx.query(`INSERT INTO email_outbox (to_email, subject, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $4)`, [
        email, `MMRC Café: ${total} debited for your request of ${day}`, body, now,
      ]);
    }
    return request;
  });
  if (settled) {
    announce(deps, settled, true);
    notify(deps, employeeId, 'Request debited', 'An unanswered request was debited automatically.', '/history');
  }
}

/** Debits every request that is still pending after its 7 PM deadline. Safe to run at any time, any number of times. */
export async function settleDueRequests(deps: Deps): Promise<void> {
  const { rows } = await deps.pool.query<{ id: number; employee_id: number }>(
    `SELECT id, employee_id FROM payment_requests WHERE status = 'pending' AND due_at <= $1 ORDER BY due_at, id`, [deps.clock.now()]);
  for (const { id, employee_id } of rows) {
    // One request that can't be settled must not hold up the others. It is tried again a minute later.
    await settleOne(deps, id, employee_id).catch((error) => console.error(`Auto-debit of request ${id} failed:`, error));
  }
}

function answer(action: string, run: (ctx: Ctx, tx: Tx, request: OpenRequest) => Promise<void>): Route {
  return {
    method: 'post', path: `/employee/requests/:id/${action}`, access: 'employee',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const request = await withTx(deps.pool, async (tx) => {
        const open = await lockOpen(tx, readId(ctx), 'employee_id', user.id, now);
        await run(ctx, tx, open);
        return open;
      });
      announce(deps, request, false);
      notify(deps, request.caterer_id, action === 'decline' ? 'Request declined' : 'Request changed', 'An employee answered your request.', '/caterer');
    },
  };
}

const helperNames = async (db: Db, employeeId: number): Promise<HelperNames> => {
  const { rows } = await db.query<HelperNames>(
    `SELECT e.helper_names AS names FROM employees e JOIN users u ON u.id = e.user_id AND u.is_active WHERE e.user_id = $1`, [employeeId]);
  return { names: rows[0]?.names ?? [] };
};

export const paymentRequestRoutes: Route[] = [
  {
    method: 'get', path: '/employee/helpers', access: 'employee',
    run: ({ deps, user }) => helperNames(deps.pool, user.id),
  },
  {
    method: 'post', path: '/employee/helpers', access: 'employee',
    async run(ctx) {
      const { names } = readBody(ctx, helperNamesBody);
      await ctx.deps.pool.query(`UPDATE employees SET helper_names = $2 WHERE user_id = $1`, [ctx.user.id, names]);
    },
  },
  {
    method: 'get', path: '/caterer/employees/:id/helpers', access: 'caterer',
    run: (ctx) => helperNames(ctx.deps.pool, readId(ctx)),
  },
  {
    method: 'get', path: '/caterer/employees', access: 'caterer',
    async run(ctx): Promise<PersonSummary[]> {
      const { q } = readQuery(ctx, z.object({ q: z.string().trim().max(100).default('') }));
      const { rows } = await ctx.deps.pool.query<PersonSummary>(
        `SELECT e.user_id AS id, e.name, e.designation, e.department FROM employees e JOIN users u ON u.id = e.user_id AND u.is_active
          WHERE $1 = '%%' OR concat_ws(' ', e.name, e.designation, e.department) ILIKE $1 ORDER BY lower(e.name), e.user_id LIMIT 50`, [likePattern(q)]);
      return rows;
    },
  },
  {
    method: 'get', path: '/caterer/requests', access: 'caterer',
    run: ({ deps, user }) => listRequests(deps.pool, 'caterer_id', user.id),
  },
  {
    method: 'post', path: '/caterer/requests', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const body = readBody(ctx, requestCreateBody);
      const id = await withTx(deps.pool, async (tx) => {
        const alreadySent = async () => {
          const { rows } = await tx.query<{ id: number }>(`SELECT id FROM payment_requests WHERE caterer_id = $1 AND client_key = $2`, [user.id, body.clientKey]);
          if (rows[0] && !(await sameBill(tx, rows[0].id, body))) {
            throw conflict('KEY_REUSED', 'Your earlier tap did send a request, with the items and peon name entered then. Find it under Sent requests. If it is wrong, withdraw it and start again.');
          }
          return rows[0]?.id;
        };
        const sent = await alreadySent();
        if (sent) return sent;
        const person = await tx.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'employee' AND is_active`, [body.employeeId]);
        if (!person.rowCount) throw notFound('Employee');
        const lines = await priceLines(tx, user.id, body.items, now);
        const { rows } = await tx.query<{ id: number }>(
          `INSERT INTO payment_requests (caterer_id, employee_id, due_at, client_key, created_at, peon_name) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (caterer_id, client_key) DO NOTHING RETURNING id`, [user.id, body.employeeId, autoDebitDeadline(now), body.clientKey, now, body.peonName]);
        if (!rows[0]) return (await alreadySent())!; // a double tap arrived first
        for (const line of lines) {
          await tx.query(
            `INSERT INTO payment_request_items (request_id, item_id, name, category, unit_price_paise, original_quantity, quantity)
             VALUES ($1, $2, $3, $4, $5, $6, $6)`, [rows[0].id, line.itemId, line.name, line.category, line.unitPricePaise, line.quantity]);
        }
        return rows[0].id;
      });
      announce(deps, { caterer_id: user.id, employee_id: body.employeeId }, false);
      notify(deps, body.employeeId, 'New food request', 'Please accept, decline or change it before 7:00 PM.', '/notifications');
      return { id };
    },
  },
  {
    method: 'post', path: '/caterer/requests/:id/withdraw', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const request = await withTx(deps.pool, async (tx) => {
        const open = await lockOpen(tx, readId(ctx), 'caterer_id', user.id, now);
        await close(tx, open.id, 'withdrawn', now);
        return open;
      });
      announce(deps, request, false);
    },
  },
  {
    method: 'get', path: '/employee/requests', access: 'employee',
    run: ({ deps, user }) => listRequests(deps.pool, 'employee_id', user.id),
  },
  {
    method: 'post', path: '/employee/requests/:id/accept', access: 'employee',
    async run(ctx): Promise<PaymentResult> {
      const { deps, user, now } = ctx;
      const body = readBody(ctx, requestAcceptBody);
      const { request, receipt } = await withTx(deps.pool, async (tx) => {
        const account = await lockAccount(tx, user.id, now);
        const open = await lockOpen(tx, readId(ctx), 'employee_id', user.id, now);
        const lines = await currentLines(tx, open.id);
        const amounts: Record<Category, number> = addUp(lines);
        if (amounts.food + amounts.tea !== body.expectedTotalPaise) {
          throw conflict('TOTAL_CHANGED', 'The amount of this request has changed. Please check it again. Nothing was charged.');
        }
        const paid = await createPaidOrder(tx, account, {
          type: 'request', source: 'request', catererId: open.caterer_id, actorId: user.id, amounts, lines, meetingName: body.meetingName,
          agreedOutstandingPaise: body.agreedOutstandingPaise, now,
        });
        await close(tx, open.id, 'accepted', now, paid.orderId);
        return { request: open, receipt: await readReceipt(tx, paid.transactionId) };
      });
      announce(deps, request, true);
      notify(deps, request.caterer_id, 'Request accepted', 'An employee accepted your request.', '/caterer');
      return receipt;
    },
  },
  answer('decline', async (ctx, tx, request) => {
    const { reason } = readBody(ctx, reasonBody);
    await close(tx, request.id, 'declined', ctx.now, null, reason);
  }),
  answer('modify', async (ctx, tx, request) => {
    const body = readBody(ctx, requestModifyBody);
    for (const item of body.items) {
      const { rowCount } = await tx.query(`UPDATE payment_request_items SET quantity = $3 WHERE id = $1 AND request_id = $2`, [item.id, request.id, item.quantity]);
      if (!rowCount) throw notFound('One of the items');
    }
    if ((await currentLines(tx, request.id)).length === 0) {
      throw new AppError(400, 'DECLINE_INSTEAD', 'To remove every item, decline the request instead.');
    }
    await tx.query(`UPDATE payment_requests SET modify_reason = $2 WHERE id = $1`, [request.id, body.reason]);
  }),
];
