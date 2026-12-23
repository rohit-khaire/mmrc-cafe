import { Router } from 'express';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, tx } from './db';
import { HttpError, hashOpts, requireAuth, requireRole } from './auth';
import { ensureWallets, period } from './wallet';
import { audit, today } from './menu';

export const payRoutes = Router();
const employee = [requireAuth, requireRole('EMPLOYEE')];
const caterer = [requireAuth, requireRole('CATERER')];
const hr = [requireAuth, requireRole('ADMIN')];
const idRule = z.string().regex(/^\d+$/);
const pinRule = z.string().regex(/^\d{4}$/);
const LABEL: Record<string, string> = { FOOD: 'Food', BEVERAGE: 'Tea/Coffee' };
const LIVE = `FROM qr_codes q JOIN contracts c ON c.id = q.contract_id JOIN vendors v ON v.id = c.vendor_id
  WHERE q.revoked_at IS NULL AND c.status = 'ACTIVE' AND now() BETWEEN c.starts_at AND c.ends_at`;
const CARD = `SELECT o.id, o.txn_id, o.token_no, o.basket_type, o.total_paise, o.flagged, o.served_at, o.created_at, u.name,
  (SELECT json_agg(json_build_object('name', i.item_name, 'qty', i.qty) ORDER BY i.id) FROM order_items i WHERE i.order_id = o.id) AS items
  FROM orders o JOIN users u ON u.id = o.user_id`;
const orderBody = z.object({ code: z.string().length(6), pin: pinRule, expectedTotalPaise: z.number().int().positive(),
  items: z.array(z.object({ id: idRule, qty: z.number().int().min(1).max(20) })).min(1).max(20) });

async function liveCounter(db: Pick<PoolClient, 'query'>, code: string) {
  const c = (await db.query(`SELECT c.id AS contract_id, c.vendor_id, v.name AS vendor ${LIVE} AND q.counter_code = $1`,
    [code.toUpperCase()])).rows[0];
  if (!c) throw new HttpError(404, 'NO_COUNTER');
  return c;
}

async function checkPin(user: string, pin: string) {
  // count the try first, so parallel guesses cannot beat the 5-try lock
  const u = (await pool.query(`UPDATE users SET pin_fails = CASE WHEN pin_locked_until IS NULL THEN pin_fails + 1 ELSE 1 END,
      pin_locked_until = CASE WHEN pin_locked_until IS NULL AND pin_fails >= 4 THEN now() + interval '15 minutes' END
    WHERE id = $1 AND pin_hash IS NOT NULL AND (pin_locked_until IS NULL OR pin_locked_until < now())
    RETURNING pin_hash`, [user])).rows[0];
  if (!u) throw new HttpError(403, 'PIN_LOCKED');
  if (!(await argon2.verify(u.pin_hash, pin, hashOpts))) throw new HttpError(403, 'WRONG_PIN');
  await pool.query('UPDATE users SET pin_fails = 0, pin_locked_until = NULL WHERE id = $1', [user]);
}

// Everything here is one transaction: all of it is saved, or none of it.
async function pay(db: PoolClient, user: string, key: string, b: z.infer<typeof orderBody>) {
  // lock this person's wallets, so their payments wait in line
  const wallets = (await db.query(`SELECT id, category, balance_paise - reserved_paise AS free FROM wallets
    WHERE user_id = $1 AND period = ${period} ORDER BY category FOR UPDATE`, [user])).rows;
  const old = (await db.query('SELECT id FROM orders WHERE created_by = $1 AND idempotency_key = $2', [user, key])).rows[0];
  if (old) return old.id;
  const counter = await liveCounter(db, b.code);
  const found = (await db.query(`SELECT i.id, i.name, i.category, m.price_paise FROM items i JOIN menu_entries m ON m.item_id = i.id AND m.menu_date = ${today} AND m.available
    WHERE i.id = ANY($1::bigint[]) AND i.vendor_id = $2 AND i.approval = 'APPROVED'`, [b.items.map((i) => i.id), counter.vendor_id])).rows;
  const lines = b.items.map((i) => {
    const item = found.find((f) => f.id === i.id);
    if (!item) throw new HttpError(409, 'ITEM_GONE');
    return { ...item, qty: i.qty };
  });
  const totals: Record<string, number> = {};
  for (const l of lines) totals[l.category] = (totals[l.category] ?? 0) + l.price_paise * l.qty;
  const total = Object.values(totals).reduce((a, n) => a + n, 0);
  if (total !== b.expectedTotalPaise) throw new HttpError(409, 'PRICE_CHANGED');

  let flagged = false;
  if (totals.BEVERAGE) {
    const past = (await db.query(`SELECT
        coalesce(sum(i.unit_price_paise * i.qty) FILTER (WHERE o.created_at >= now() - interval '30 minutes'), 0)::int AS half,
        coalesce(sum(i.unit_price_paise * i.qty) FILTER (WHERE o.created_at >= date_trunc('day', now(), 'Asia/Kolkata')), 0)::int AS day
      FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.user_id = $1 AND i.category = 'BEVERAGE' AND o.created_at >= now() - interval '1 day'
        AND o.status NOT IN ('CANCELLED','REJECTED','REFUNDED')`, [user])).rows[0];
    const value: Record<string, number> = {
      BEV_ORDER: totals.BEVERAGE, BEV_30MIN: totals.BEVERAGE + past.half, BEV_DAY: totals.BEVERAGE + past.day,
      BEV_CUPS: lines.filter((l) => l.category === 'BEVERAGE').reduce((n, l) => n + l.qty, 0) };
    const rules = (await db.query(`SELECT measure, at_least, action FROM risk_rules WHERE active AND channel IN ('ANY','COUNTER')`)).rows;
    const hits = rules.filter((r) => value[r.measure] >= r.at_least);
    if (hits.some((r) => r.action === 'BLOCK')) throw new HttpError(409, 'LIMIT_BLOCKED');
    flagged = hits.length > 0;
  }

  const debits: { wallet: string; amount: number; after: number }[] = [];
  for (const [category, amount] of Object.entries(totals)) {
    const w = wallets.find((x) => x.category === category);
    if (!w) throw new HttpError(409, `${LABEL[category]} is not in your plan`);
    if (w.free < amount) throw new HttpError(409, `${LABEL[category]} balance ₹${w.free / 100}, needed ₹${amount / 100}`);
    const row = (await db.query('UPDATE wallets SET balance_paise = balance_paise - $2 WHERE id = $1 RETURNING balance_paise', [w.id, amount])).rows[0];
    debits.push({ wallet: w.id, amount, after: row.balance_paise });
  }
  const tokenNo = (await db.query(`INSERT INTO token_counters (contract_id, day, last_no)
    VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, 1)
    ON CONFLICT (contract_id, day) DO UPDATE SET last_no = token_counters.last_no + 1 RETURNING last_no`, [counter.contract_id])).rows[0].last_no;
  const basket = Object.keys(totals).length > 1 ? 'MIXED' : Object.keys(totals)[0];
  const order = (await db.query(`INSERT INTO orders (token_no, user_id, contract_id, basket_type, status, flagged, total_paise, period, created_by, idempotency_key)
    VALUES ($1, $2, $3, $4, 'PAID', $5, $6, ${period}, $2, $7) RETURNING id`,
    [tokenNo, user, counter.contract_id, basket, flagged, total, key])).rows[0].id;
  for (const l of lines) await db.query(`INSERT INTO order_items (order_id, item_id, item_name, category, unit_price_paise, qty)
    VALUES ($1, $2, $3, $4, $5, $6)`, [order, l.id, l.name, l.category, l.price_paise, l.qty]);
  for (const d of debits) await db.query(`INSERT INTO ledger (wallet_id, order_id, entry_type, amount_paise, balance_after_paise, actor_id)
    VALUES ($1, $2, 'DEBIT', $3, $4, $5)`, [d.wallet, order, -d.amount, d.after, user]);
  return order;
}

payRoutes.post('/api/me/pin', employee, async (req, res) => {
  const { pin } = z.object({ pin: pinRule }).parse(req.body);
  const r = await pool.query('UPDATE users SET pin_hash = $2 WHERE id = $1 AND pin_hash IS NULL',
    [res.locals.user.id, await argon2.hash(pin, hashOpts)]);
  if (!r.rowCount) throw new HttpError(409, 'PIN_EXISTS');
  res.json({ ok: true });
});

payRoutes.post('/api/orders', employee, async (req, res) => {
  const b = orderBody.parse(req.body);
  const key = z.string().min(8).max(100).parse(req.get('idempotency-key'));
  const user = res.locals.user.id;
  await checkPin(user, b.pin);
  await ensureWallets(user);
  try {
    const id = await tx((db) => pay(db, user, key, b));
    res.status(201).json((await pool.query(`${CARD} WHERE o.id = $1`, [id])).rows[0]);
  } catch (e) {
    if (e instanceof HttpError) await pool.query('INSERT INTO payment_attempts (user_id, reason_code) VALUES ($1, $2)', [user, e.code]);
    throw e;
  }
});

payRoutes.get('/api/orders', employee, async (_req, res) => {
  res.json((await pool.query(`${CARD} WHERE o.user_id = $1 ORDER BY o.id DESC LIMIT 50`, [res.locals.user.id])).rows);
});

payRoutes.get('/api/orders/latest', employee, async (_req, res) => {
  res.json((await pool.query(`${CARD} WHERE o.user_id = $1 AND o.created_at > now() - interval '15 minutes'
    ORDER BY o.id DESC LIMIT 1`, [res.locals.user.id])).rows[0] ?? null);
});

payRoutes.get('/api/counters/:code', employee, async (req, res) => {
  const c = await liveCounter(pool, String(req.params.code));
  const user = res.locals.user.id;
  await ensureWallets(user);
  const items = (await pool.query(`SELECT i.id, i.name, i.category, m.price_paise, EXISTS (SELECT 1 FROM wallets w
      WHERE w.user_id = $2 AND w.category = i.category AND w.period = ${period}) AS eligible
    FROM items i JOIN menu_entries m ON m.item_id = i.id AND m.menu_date = ${today} AND m.available WHERE i.vendor_id = $1 AND i.approval = 'APPROVED' ORDER BY i.category, i.name`, [c.vendor_id, user])).rows;
  res.json({ vendor: c.vendor, items });
});

payRoutes.get('/api/admin/vendors', hr, async (_req, res) => {
  res.json((await pool.query(`SELECT v.id, v.name, q.counter_code AS code FROM vendors v
    LEFT JOIN contracts c ON c.vendor_id = v.id AND c.status = 'ACTIVE' AND c.canteen_id = (SELECT min(id) FROM canteens)
    LEFT JOIN qr_codes q ON q.contract_id = c.id AND q.revoked_at IS NULL ORDER BY v.id DESC`)).rows);
});

payRoutes.post('/api/admin/vendors/:id/go-live', hr, async (req, res) => {
  const vendor = idRule.parse(req.params.id);
  await tx(async (db) => {
    const canteen = (await db.query('SELECT id FROM canteens ORDER BY id LIMIT 1 FOR UPDATE')).rows[0].id;
    await db.query(`UPDATE qr_codes SET revoked_at = now() WHERE revoked_at IS NULL
      AND contract_id IN (SELECT id FROM contracts WHERE canteen_id = $1)`, [canteen]);
    await db.query(`UPDATE contracts SET status = 'CLOSED' WHERE canteen_id = $1 AND status <> 'CLOSED'`, [canteen]);
    const contract = (await db.query(`INSERT INTO contracts (vendor_id, canteen_id, status) VALUES ($1, $2, 'ACTIVE') RETURNING id`,
      [vendor, canteen])).rows[0].id;
    await db.query('INSERT INTO qr_codes (contract_id, token, counter_code) VALUES ($1, $2, $3)',
      [contract, randomBytes(24).toString('hex'), randomBytes(3).toString('hex').toUpperCase()]);
    await audit(db, res.locals.user.id, 'VENDOR_LIVE', 'vendor', vendor);
  });
  res.json({ ok: true });
});

payRoutes.get('/api/vendor/counter', caterer, async (_req, res) => {
  const user = res.locals.user.id;
  const code = (await pool.query(`SELECT q.counter_code ${LIVE}
    AND c.vendor_id = (SELECT vendor_id FROM vendor_users WHERE user_id = $1)`, [user])).rows[0]?.counter_code;
  const orders = (await pool.query(`${CARD} JOIN contracts c ON c.id = o.contract_id JOIN vendor_users vu ON vu.vendor_id = c.vendor_id
    WHERE vu.user_id = $1 AND o.created_at >= date_trunc('day', now(), 'Asia/Kolkata') ORDER BY o.id DESC LIMIT 30`, [user])).rows;
  res.json({ code, orders });
});

payRoutes.post('/api/vendor/orders/:id/served', caterer, async (req, res) => {
  const id = idRule.parse(req.params.id);
  await tx(async (db) => {
    const r = await db.query(`UPDATE orders SET served_at = now() WHERE id = $1 AND served_at IS NULL AND contract_id IN
      (SELECT c.id FROM contracts c JOIN vendor_users vu ON vu.vendor_id = c.vendor_id WHERE vu.user_id = $2)`,
      [id, res.locals.user.id]);
    if (!r.rowCount) throw new HttpError(409, 'ALREADY_SERVED');
    await audit(db, res.locals.user.id, 'SERVED', 'order', id);
  });
  res.json({ ok: true });
});
