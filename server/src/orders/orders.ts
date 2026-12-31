import { notify } from '../push.ts';
import { z } from 'zod';
import {
  counterPayBody, istDate, istMonth, orderBody, reasonBody,
  type Amounts, type OrderStatus, type OrderView, type PaymentResult, type PayPoint, type QrInfo, type Wallet,
} from '@mmrc/shared';
import { withTx, type Db, type Tx } from '../db.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Ctx, type Route } from '../http.ts';
import { findByClientKey, lockAccount, refundOrder, type Account } from '../money/accounts.ts';
import { addUp, createPaidOrder, priceLines, readReceipt } from './payments.ts';

const ORDERS = `
  SELECT o.id, o.source, o.status, o.food_paise AS "foodPaise", o.tea_paise AS "teaPaise",
         o.deliver_to AS "deliverTo", o.cancel_reason AS "cancelReason", o.placed_at AS "placedAt",
         o.dispatched_at AS "dispatchedAt", o.delivered_at AS "deliveredAt", o.cancelled_at AS "cancelledAt",
         o.delivered_by_role AS "deliveredByRole",
         c.business_name AS "catererName", e.is_meeting AS "isMeeting", o.meeting_name AS "meetingName",
         json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department) AS employee,
         (SELECT coalesce(json_agg(json_build_object('name', i.name, 'category', i.category,
                   'unitPricePaise', i.unit_price_paise, 'quantity', i.quantity) ORDER BY i.id), '[]')
            FROM order_items i WHERE i.order_id = o.id) AS items,
         (SELECT coalesce(sum(l.amount_paise), 0) FROM transactions t JOIN ledger_entries l ON l.transaction_id = t.id
           WHERE t.order_id = o.id AND t.type <> 'refund' AND l.account = 'outstanding') AS "outstandingPaise"
    FROM orders o
    JOIN employees e ON e.user_id = o.employee_id
    JOIN caterers c ON c.user_id = o.caterer_id`;

const listOrders = async (db: Db, rest: string, params: unknown[]) => (await db.query<OrderView>(`${ORDERS} ${rest}`, params)).rows;

/** If this tap was already charged, returns that receipt. Refuses a key that is reused for something else. */
async function alreadyPaid(tx: Tx, account: Account, clientKey: string, catererId: number, expected: Partial<Amounts> & { total: number }) {
  const found = await findByClientKey(tx, account.employeeId, clientKey);
  if (!found) return null;
  const { rows } = await tx.query<{ caterer_id: number; food: number; tea: number }>(
    `SELECT caterer_id, food_paise AS food, tea_paise AS tea FROM orders WHERE id = $1`, [found.order_id]);
  const order = rows[0];
  const same = order && order.caterer_id === catererId && order.food + order.tea === expected.total
    && (expected.food === undefined || expected.food === order.food);
  if (!same) throw conflict('KEY_REUSED', 'Your earlier payment did go through. Please check your History before paying again.');
  return readReceipt(tx, found.id);
}

async function findPayPoint(db: Db, token: string): Promise<PayPoint> {
  const { rows } = await db.query<PayPoint>(
    `SELECT c.user_id AS "catererId", c.business_name AS "catererName"
       FROM caterers c JOIN users u ON u.id = c.user_id AND u.is_active WHERE c.qr_token = $1`, [token]);
  if (!rows[0]) throw new AppError(404, 'BAD_QR', 'This QR code is not from MMRC Café, or it is no longer in use.');
  return rows[0];
}

function announcePayment({ deps, user }: Ctx, catererId: number, topic: 'orders' | 'counter'): void {
  deps.events.publish({ userIds: [user.id] }, ['wallet', 'orders']);
  deps.events.publish({ userIds: [catererId] }, [topic, 'outstanding']);
  if (topic === 'orders') notify(deps, catererId, 'New order', 'A new order has been placed.', '/caterer');
}

const STATUS_TEXT: Record<OrderStatus, string> = {
  placed: 'not out for delivery yet', out_for_delivery: 'already out for delivery', delivered: 'already delivered',
  cancelled: 'already cancelled', completed: 'complete',
};

/** Explains why an order could not move on: it isn't theirs, or its status has changed. */
async function whyNot(db: Db, id: number, owner: 'caterer_id' | 'employee_id', userId: number): Promise<AppError> {
  const { rows } = await db.query<{ status: OrderStatus }>(`SELECT status FROM orders WHERE id = $1 AND ${owner} = $2`, [id, userId]);
  if (!rows[0]) return notFound('Order');
  return conflict('WRONG_STATUS', `This order is ${STATUS_TEXT[rows[0].status]}.`);
}

/** Moves an order on in a single statement, so two people can't both do it. */
async function moveOn(ctx: Ctx, owner: 'caterer_id' | 'employee_id', from: OrderStatus, to: OrderStatus, timeColumn: string) {
  const { deps, user, now } = ctx;
  const id = readId(ctx);
  // Saved in the same statement, so it is always the person whose tap moved the order.
  const { rows } = await deps.pool.query<{ caterer_id: number; employee_id: number }>(
    `UPDATE orders SET status = $4, ${timeColumn} = $5, delivered_by_role = $6
      WHERE id = $1 AND ${owner} = $2 AND status = $3 RETURNING caterer_id, employee_id`,
    [id, user.id, from, to, now, to === 'delivered' ? user.role : null]);
  if (!rows[0]) throw await whyNot(deps.pool, id, owner, user.id);
  deps.events.publish({ userIds: [rows[0].caterer_id, rows[0].employee_id] }, ['orders']);
  if (user.role === 'caterer') {
    notify(deps, rows[0].employee_id, to === 'delivered' ? 'Order delivered' : 'Order on the way', to === 'delivered' ? 'Your order has been delivered.' : 'Your order is out for delivery.', '/orders');
  }
}

export const orderRoutes: Route[] = [
  {
    method: 'get', path: '/employee/wallet', access: 'employee',
    async run({ deps, user, now }): Promise<Wallet> {
      const read = () => deps.pool.query<Wallet & { fresh: boolean }>(
        `SELECT a.food_paise AS "foodPaise", a.tea_paise AS "teaPaise", e.is_sodexo AS "isSodexo", e.is_meeting AS "isMeeting", e.last_deliver_to AS "lastDeliverTo",
                (SELECT coalesce(sum(balance_paise), 0) FROM outstanding_balances o WHERE o.employee_id = a.employee_id) AS "outstandingPaise",
                a.wallet_month = $2 AND (e.is_meeting OR a.credited_month IS NOT DISTINCT FROM $2) AS fresh
           FROM employee_accounts a JOIN employees e ON e.user_id = a.employee_id WHERE a.employee_id = $1`, [user.id, istMonth(now)]);
      let { rows } = await read();
      if (!rows[0]!.fresh) {
        await withTx(deps.pool, (tx) => lockAccount(tx, user.id, now)); // a new month has begun
        ({ rows } = await read());
      }
      const { fresh: _, ...wallet } = rows[0]!;
      return wallet;
    },
  },
  {
    method: 'get', path: '/employee/orders', access: 'employee',
    run: ({ deps, user }) => listOrders(deps.pool, `WHERE o.employee_id = $1 AND o.source = 'cabin' ORDER BY o.id DESC LIMIT 30`, [user.id]),
  },
  {
    method: 'post', path: '/employee/orders', access: 'employee',
    async run(ctx): Promise<PaymentResult> {
      const { deps, user, now } = ctx;
      const body = readBody(ctx, orderBody);
      const receipt = await withTx(deps.pool, async (tx) => {
        const account = await lockAccount(tx, user.id, now);
        const earlier = await alreadyPaid(tx, account, body.clientKey, body.catererId, { total: body.expectedTotalPaise });
        if (earlier) return earlier;
        const lines = await priceLines(tx, body.catererId, body.items, now);
        const amounts = addUp(lines);
        if (amounts.food + amounts.tea !== body.expectedTotalPaise) {
          throw conflict('TOTAL_CHANGED', 'The total has changed. Please check your cart again. Nothing was charged.');
        }
        const paid = await createPaidOrder(tx, account, {
          type: 'order', source: 'cabin', catererId: body.catererId, actorId: user.id, amounts, lines, deliverTo: body.deliverTo, meetingName: body.meetingName,
          clientKey: body.clientKey, agreedOutstandingPaise: body.agreedOutstandingPaise, now,
        });
        await tx.query(`UPDATE employees SET last_deliver_to = $2 WHERE user_id = $1`, [user.id, body.deliverTo]);
        return readReceipt(tx, paid.transactionId);
      });
      announcePayment(ctx, body.catererId, 'orders');
      return receipt;
    },
  },
  {
    method: 'post', path: '/employee/orders/:id/delivered', access: 'employee',
    run: (ctx) => moveOn(ctx, 'employee_id', 'out_for_delivery', 'delivered', 'delivered_at'),
  },
  {
    // Lets a phone that lost its connection find out whether its payment went through.
    method: 'get', path: '/employee/receipts/:key', access: 'employee',
    async run({ deps, user, req }): Promise<PaymentResult> {
      const key = z.uuid().safeParse(req.params.key);
      const found = key.success ? await findByClientKey(deps.pool, user.id, key.data) : undefined;
      if (!found) throw notFound('Payment');
      return readReceipt(deps.pool, found.id);
    },
  },
  {
    method: 'get', path: '/employee/pay/:token', access: 'employee',
    run: ({ deps, req }) => findPayPoint(deps.pool, String(req.params.token)),
  },
  {
    method: 'post', path: '/employee/pay/:token', access: 'employee',
    async run(ctx): Promise<PaymentResult> {
      const { deps, user, now, req } = ctx;
      const body = readBody(ctx, counterPayBody);
      const { catererId } = await findPayPoint(deps.pool, String(req.params.token));
      const amounts = { food: body.foodPaise, tea: body.teaPaise };
      const receipt = await withTx(deps.pool, async (tx) => {
        const account = await lockAccount(tx, user.id, now);
        const earlier = await alreadyPaid(tx, account, body.clientKey, catererId, { ...amounts, total: amounts.food + amounts.tea });
        if (earlier) return earlier;
        const paid = await createPaidOrder(tx, account, {
          type: 'counter', source: 'counter', catererId, actorId: user.id, amounts, meetingName: body.meetingName,
          clientKey: body.clientKey, agreedOutstandingPaise: body.agreedOutstandingPaise, now,
        });
        return readReceipt(tx, paid.transactionId);
      });
      announcePayment(ctx, catererId, 'counter');
      return receipt;
    },
  },
  {
    method: 'get', path: '/caterer/orders', access: 'caterer',
    run(ctx) {
      const { view } = readQuery(ctx, z.object({ view: z.enum(['active', 'done']).default('active') }));
      return view === 'active'
        ? listOrders(ctx.deps.pool, `WHERE o.caterer_id = $1 AND o.status IN ('placed', 'out_for_delivery') ORDER BY o.id`, [ctx.user.id])
        : listOrders(ctx.deps.pool, `WHERE o.caterer_id = $1 AND o.source = 'cabin' AND o.status IN ('delivered', 'cancelled') ORDER BY o.id DESC LIMIT 50`, [ctx.user.id]);
    },
  },
  {
    method: 'get', path: '/caterer/counter', access: 'caterer',
    run: ({ deps, user, now }) => listOrders(
      deps.pool,
      `WHERE o.caterer_id = $1 AND o.source = 'counter' AND (o.placed_at AT TIME ZONE 'Asia/Kolkata')::date = $2 ORDER BY o.id DESC LIMIT 100`,
      [user.id, istDate(now)]),
  },
  {
    method: 'post', path: '/caterer/orders/:id/dispatch', access: 'caterer',
    run: (ctx) => moveOn(ctx, 'caterer_id', 'placed', 'out_for_delivery', 'dispatched_at'),
  },
  {
    method: 'post', path: '/caterer/orders/:id/delivered', access: 'caterer',
    run: (ctx) => moveOn(ctx, 'caterer_id', 'out_for_delivery', 'delivered', 'delivered_at'),
  },
  {
    method: 'post', path: '/caterer/orders/:id/cancel', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const id = readId(ctx);
      const { reason } = readBody(ctx, reasonBody);
      const found = await deps.pool.query<{ employee_id: number; source: string }>(
        `SELECT employee_id, source FROM orders WHERE id = $1 AND caterer_id = $2`, [id, user.id]);
      const order = found.rows[0];
      if (!order) throw notFound('Order');
      if (order.source !== 'cabin') throw conflict('PAYMENT_FINAL', 'A payment that has been made cannot be cancelled or refunded.');
      await withTx(deps.pool, async (tx) => {
        const account = await lockAccount(tx, order.employee_id, now);
        const { rowCount } = await tx.query(
          `UPDATE orders SET status = 'cancelled', cancel_reason = $2, cancelled_at = $3
            WHERE id = $1 AND status IN ('placed', 'out_for_delivery')`, [id, reason, now]);
        if (!rowCount) throw await whyNot(tx, id, 'caterer_id', user.id);
        await refundOrder(tx, account, { orderId: id, actorId: user.id, reason, now });
      });
      deps.events.publish({ userIds: [user.id, order.employee_id] }, ['orders', 'wallet', 'outstanding']);
      notify(deps, order.employee_id, 'Order cancelled', reason, '/orders');
    },
  },
  {
    method: 'get', path: '/caterer/qr', access: 'caterer',
    async run({ deps, user }): Promise<QrInfo> {
      const { rows } = await deps.pool.query<{ business_name: string; qr_token: string }>(
        `SELECT business_name, qr_token FROM caterers WHERE user_id = $1`, [user.id]);
      return { catererName: rows[0]!.business_name, payUrl: `${deps.config.publicUrl}/pay/${rows[0]!.qr_token}` };
    },
  },
];
