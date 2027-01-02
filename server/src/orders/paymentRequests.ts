import { z } from 'zod';
import {
  autoDebitDeadline, formatINR, reasonBody, requestAcceptBody, requestCreateBody, requestModifyBody,
  type Category, type PaymentResult, type PersonSummary, type RequestStatus, type RequestView,
} from '@mmrc/shared';
import { withTx, type Db, type Tx } from '../db.ts';
import type { Deps } from '../deps.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Ctx, type Route } from '../http.ts';
import { lockAccount } from '../money/accounts.ts';
import { likePattern } from '../people/common.ts';
import { addUp, createPaidOrder, priceLines, readReceipt, type PricedLine } from './payments.ts';

const REQUESTS = `
  SELECT r.id, r.status, (SELECT name FROM employees WHERE user_id = r.requested_by) AS "requestedByName", r.peon_name AS "peonName", r.modify_reason AS "modifyReason", r.decline_reason AS "declineReason",
         r.due_at AS "dueAt", r.created_at AS "createdAt", r.resolved_at AS "resolvedAt",
         json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department, 'isMeeting', e.is_meeting) AS employee,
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
const listRequests = async (db: Db, owner: 'employee_id' | 'caterer_id' | 'requested_by', userId: number) =>
  (await db.query<RequestView>(
    `${REQUESTS} WHERE r.${owner} = $1 AND (r.status = 'pending' OR r.id IN (
        SELECT id FROM payment_requests WHERE ${owner} = $1 AND status <> 'pending' ORDER BY id DESC LIMIT 50))
      ORDER BY (r.status = 'pending') DESC, r.id DESC`, [userId])).rows;

/** Is the bill of this saved request the same as the one that has just been sent? */
async function sameBill(tx: Tx, id: number, body: z.output<typeof requestCreateBody>): Promise<boolean> {
  const { rows } = await tx.query<{ same: boolean }>(
    `SELECT r.employee_id = $2
            AND (SELECT array_agg(i.item_id || ':' || i.original_quantity ORDER BY i.item_id, i.original_quantity) FROM payment_request_items i WHERE i.request_id = r.id)
              = (SELECT array_agg(d.item_id || ':' || b.quantity ORDER BY d.item_id, b.quantity)
                   FROM unnest($3::bigint[], $4::int[]) AS b (id, quantity) JOIN daily_menu_items d ON d.id = b.id) AS same
       FROM payment_requests r WHERE r.id = $1`,
    [id, body.employeeId, body.items.map((item) => item.menuItemId), body.items.map((item) => item.quantity)]);
  return rows[0]?.same === true;
}

interface OpenRequest {
  requested_by: number | null;
  id: number;
  caterer_id: number;
  employee_id: number;
  peon_name: string | null;
  status: RequestStatus;
  due_at: Date;
  created_at: Date;
}

/** Locks a request that can still be answered. Whoever gets here first decides it. */
async function lockOpen(tx: Tx, id: number, owner: 'employee_id' | 'caterer_id' | 'requested_by', userId: number, now: Date): Promise<OpenRequest> {
  const { rows } = await tx.query<OpenRequest>(
    `SELECT id, requested_by, caterer_id, employee_id, status, due_at, created_at FROM payment_requests WHERE id = $1 AND ${owner} = $2 FOR UPDATE`, [id, userId]);
  const request = rows[0];
  if (!request) throw notFound('Request');
  if (request.status !== 'pending') throw conflict('ALREADY_ANSWERED', 'This request has already been settled.');
  if (request.due_at <= now) throw conflict('DEADLINE_PASSED', 'The 7 PM deadline has passed, so this request is being auto-accepted.');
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

function announce(deps: Deps, request: Pick<OpenRequest, 'requested_by' | 'caterer_id' | 'employee_id'>, paid: boolean): void {
  if (request.requested_by) deps.events.publish({ userIds: [request.requested_by] }, ['requests']);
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
    const { rows } = await tx.query<OpenRequest>(
      `SELECT id, requested_by, caterer_id, employee_id, peon_name, status, due_at, created_at FROM payment_requests WHERE id = $1 FOR UPDATE`, [id]);
    const request = rows[0]!;
    if (request.status !== 'pending') return null; // answered while we waited for the lock
    const lines = await currentLines(tx, id);
    const { orderId, split } = await createPaidOrder(tx, account, {
      type: 'auto_debit', source: 'request', catererId: request.caterer_id, actorId: null,
      amounts: addUp(lines), lines, agreedOutstandingPaise: null, now,
    });
    await close(tx, id, 'auto_debited', now, orderId);

    const person = await tx.query<{ name: string; email: string | null; sender: string | null; caterer: string }>(
      `SELECT e.name, e.email, (SELECT name FROM employees WHERE user_id = $3) AS sender, (SELECT business_name FROM caterers WHERE user_id = $2) AS caterer FROM employees e WHERE e.user_id = $1`,
      [employeeId, request.caterer_id, request.requested_by]);
    const { name, email, caterer, sender } = person.rows[0]!;
    if (email) {
      const total = formatINR(lines.reduce((sum, line) => sum + line.unitPricePaise * line.quantity, 0));
      const day = dayText.format(request.created_at);
      const collectedBy = request.peon_name ? ` (ordered/collected by ${request.peon_name})` : '';
      const body = [
        `Dear ${name},`,
        '',
        `${sender ? sender + ' via ' + caterer : caterer} sent you a request on ${day} at ${timeText.format(request.created_at)}${collectedBy}. It was not answered by 7:00 PM, so it has been auto-accepted.`,
        '',
        ...lines.map((line) => `  ${line.name} × ${line.quantity}: ${formatINR(line.unitPricePaise * line.quantity)}`),
        `  Total: ${total}`,
        '',
        ...(account.isMeeting
          ? [`  Payable by MMRC (Meeting account): ${total}`]
          : [
              `  From your Food Coupons: ${formatINR(split.wallet.food)}`,
              `  From your Tea Coupons: ${formatINR(split.wallet.tea)}`,
              ...(split.outstandingTotal > 0 ? [`  Added to your outstanding, to be paid to ${caterer}: ${formatINR(split.outstandingTotal)}`] : []),
            ]),
        '',
        `See your history: ${deps.config.publicUrl}/history`,
        '',
        'MMRC Café',
      ].join('\n');
      await tx.query(`INSERT INTO email_outbox (to_email, subject, body, next_attempt_at, created_at) VALUES ($1, $2, $3, $4, $4)`, [
        email, `MMRC Café: Request for ${total} on ${day} auto-accepted`, body, now,
      ]);
    }
    return request;
  });
  if (settled) announce(deps, settled, true);
}

/** Debits every request that is still pending after its 7 PM deadline. Safe to run at any time, any number of times. */
export async function settleDueRequests(deps: Deps): Promise<void> {
  const { rows } = await deps.pool.query<{ id: number; employee_id: number }>(
    `SELECT id, employee_id FROM payment_requests WHERE status = 'pending' AND due_at <= $1 ORDER BY due_at, id`, [deps.clock.now()]);
  for (const { id, employee_id } of rows) {
    // One request that can't be settled must not hold up the others. It is tried again a minute later.
    await settleOne(deps, id, employee_id).catch((error) => console.error(`Auto-accept of request ${id} failed:`, error));
  }
}

function answer(action: string, run: (ctx: Ctx, tx: Tx, request: OpenRequest) => Promise<void>): Route {
  return {
    method: 'post', path: `/employee/requests/:id/${action}`, access: ['employee', 'meeting'],
    async run(ctx) {
      const { deps, user, now } = ctx;
      const request = await withTx(deps.pool, async (tx) => {
        const open = await lockOpen(tx, readId(ctx), 'employee_id', user.id, now);
        await run(ctx, tx, open);
        return open;
      });
      announce(deps, request, false);
    },
  };
}

function senderRoutes(peer: boolean): Route[] {
  const access = peer ? 'employee' : 'caterer';
  const path = peer ? '/employee/sent-requests' : '/caterer/requests';
  const owner = peer ? 'requested_by' : 'caterer_id';
  return [
    {
      method: 'get', path: peer ? '/employee/colleagues' : '/caterer/employees', access,
      async run(ctx): Promise<PersonSummary[]> {
        const { q } = readQuery(ctx, z.object({ q: z.string().trim().max(100).default('') }));
        const { rows } = await ctx.deps.pool.query<PersonSummary>(
          `SELECT e.user_id AS id, e.name, e.designation, e.department, e.is_meeting AS "isMeeting" FROM employees e JOIN users u ON u.id = e.user_id AND u.is_active
            WHERE ($2::bigint IS NULL OR (u.role = 'employee' AND NOT e.is_meeting AND e.user_id <> $2))
              AND ($1 = '%%' OR concat_ws(' ', e.name, e.designation, e.department) ILIKE $1) ORDER BY lower(e.name), e.user_id LIMIT 50`, [likePattern(q), peer ? ctx.user.id : null]);
        return rows;
      },
    },
    {
      method: 'get', path, access,
      run: ({ deps, user }) => listRequests(deps.pool, owner, user.id),
    },
    {
      method: 'post', path, access,
      async run(ctx) {
        const { deps, user, now } = ctx;
        const body = readBody(ctx, requestCreateBody.extend({ catererId: z.number().int().positive().optional() }));
        const sender = peer ? user.id : null;
        const catererId = peer ? body.catererId : user.id;
        if (!catererId) throw notFound('Caterer');
        if (sender === body.employeeId) throw conflict('SELF_REQUEST', 'Choose another employee.');
        const id = await withTx(deps.pool, async (tx) => {
          const alreadySent = async () => {
            const { rows } = await tx.query<{ id: number }>(`SELECT id FROM payment_requests WHERE caterer_id = $1 AND client_key = $2 AND requested_by IS NOT DISTINCT FROM $3`, [catererId, body.clientKey, sender]);
            if (rows[0] && !(await sameBill(tx, rows[0].id, body))) {
              throw conflict('KEY_REUSED', 'Your earlier tap did send a request, with the items chosen then. Find it under Sent requests. If it is wrong, withdraw it and start again.');
            }
            return rows[0]?.id;
          };
          const sent = await alreadySent();
          if (sent) return sent;
          const person = await tx.query(`SELECT 1 FROM users WHERE id = $1 AND role IN ('employee', 'meeting') AND is_active
            AND (NOT $2::boolean OR (role = 'employee' AND EXISTS (SELECT 1 FROM employees WHERE user_id = $1 AND NOT is_meeting)))`, [body.employeeId, peer]);
          if (!person.rowCount) throw notFound('Employee');
          const lines = await priceLines(tx, catererId, body.items, now);
          const { rows } = await tx.query<{ id: number }>(
            `INSERT INTO payment_requests (caterer_id, employee_id, peon_name, due_at, client_key, created_at, requested_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (caterer_id, client_key) DO NOTHING RETURNING id`, [catererId, body.employeeId, body.peonName, autoDebitDeadline(now), body.clientKey, now, sender]);
          if (!rows[0]) {
            const duplicate = await alreadySent();
            if (duplicate) return duplicate;
            throw conflict('KEY_REUSED', 'Start a new request.');
          }
          for (const line of lines) {
            await tx.query(
              `INSERT INTO payment_request_items (request_id, item_id, name, category, unit_price_paise, original_quantity, quantity)
               VALUES ($1, $2, $3, $4, $5, $6, $6)`, [rows[0].id, line.itemId, line.name, line.category, line.unitPricePaise, line.quantity]);
          }
          return rows[0].id;
        });
        announce(deps, { requested_by: sender, caterer_id: catererId, employee_id: body.employeeId }, false);
        return { id };
      },
    },
    {
      method: 'post', path: path + '/:id/withdraw', access,
      async run(ctx) {
        const { deps, user, now } = ctx;
        const request = await withTx(deps.pool, async (tx) => {
          const open = await lockOpen(tx, readId(ctx), owner, user.id, now);
          await close(tx, open.id, 'withdrawn', now);
          return open;
        });
        announce(deps, request, false);
      },
    },
  ];
}

export const paymentRequestRoutes: Route[] = [
  ...senderRoutes(false),
  ...senderRoutes(true),
  {
    method: 'get', path: '/employee/requests', access: ['employee', 'meeting'],
    run: ({ deps, user }) => listRequests(deps.pool, 'employee_id', user.id),
  },
  {
    method: 'post', path: '/employee/requests/:id/accept', access: ['employee', 'meeting'],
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
          type: 'request', source: 'request', catererId: open.caterer_id, actorId: user.id, amounts, lines,
          agreedOutstandingPaise: body.agreedOutstandingPaise, now,
        });
        await close(tx, open.id, 'accepted', now, paid.orderId);
        return { request: open, receipt: await readReceipt(tx, paid.transactionId) };
      });
      announce(deps, request, true);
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
