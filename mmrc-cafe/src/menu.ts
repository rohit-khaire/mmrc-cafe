import { Router } from 'express';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, tx } from './db';
import { HttpError, hashOpts, requireAuth, requireRole } from './auth';
import { ensureWallets, period } from './wallet';

export const today = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
export const menuRoutes = Router();
const hr = [requireAuth, requireRole('ADMIN')];
const caterer = [requireAuth, requireRole('CATERER')];
const category = z.enum(['FOOD', 'BEVERAGE']);
export const audit = (db: PoolClient, actor: string, action: string, entity: string, id: string) =>
  db.query('INSERT INTO audit_log (actor_id, action, entity, entity_id) VALUES ($1, $2, $3, $4)', [actor, action, entity, id]);

menuRoutes.post('/api/admin/caterers', hr, async (req, res) => {
  const b = z.object({ vendor: z.string().trim().min(1), userId: z.string().trim().toLowerCase().min(3).max(50) }).parse(req.body);
  const password = randomBytes(6).toString('hex');
  const hash = await argon2.hash(password, hashOpts);
  await tx(async (db) => {
    const user = (await db.query(`INSERT INTO users (account_type, name, username, password_hash, must_change)
      VALUES ('CATERER', $1, $2, $3, true) RETURNING id`, [b.vendor, b.userId, hash])).rows[0].id;
    const vendor = (await db.query('INSERT INTO vendors (name) VALUES ($1) RETURNING id', [b.vendor])).rows[0].id;
    await db.query(`INSERT INTO user_roles VALUES ($1, 'CATERER')`, [user]);
    await db.query('INSERT INTO vendor_users VALUES ($1, $2)', [user, vendor]);
    await audit(db, res.locals.user.id, 'CREATE_CATERER', 'user', user);
  });
  res.status(201).json({ password });
});

menuRoutes.post('/api/vendor/items', caterer, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(60), category, price: z.coerce.number().min(1).max(5000) }).parse(req.body);
  const id = await tx(async (db) => {
    const row = (await db.query(`INSERT INTO items (vendor_id, name, category, price_paise)
      VALUES ((SELECT vendor_id FROM vendor_users WHERE user_id = $1), $2, $3, $4) RETURNING id`,
      [res.locals.user.id, b.name, b.category, Math.round(b.price * 100)])).rows[0];
    await audit(db, res.locals.user.id, 'PROPOSE_ITEM', 'item', row.id);
    return row.id;
  });
  res.status(201).json({ id });
});

menuRoutes.get('/api/vendor/items', caterer, async (_req, res) => {
  res.json((await pool.query(`SELECT i.id, i.name, i.price_paise, i.approval FROM items i
    JOIN vendor_users v ON v.vendor_id = i.vendor_id WHERE v.user_id = $1 ORDER BY i.name`, [res.locals.user.id])).rows);
});

menuRoutes.get('/api/admin/items', hr, async (_req, res) => {
  res.json((await pool.query(`SELECT id, name, category, price_paise FROM items WHERE approval = 'PENDING' ORDER BY id`)).rows);
});

menuRoutes.post('/api/admin/items/:id/approve', hr, async (req, res) => {
  const id = z.string().regex(/^\d+$/).parse(req.params.id);
  const b = z.object({ category }).parse(req.body);
  await tx(async (db) => {
    const r = await db.query(`UPDATE items SET approval = 'APPROVED', category = $2, approved_by = $3
      WHERE id = $1 AND approval = 'PENDING'`, [id, b.category, res.locals.user.id]);
    if (!r.rowCount) throw new HttpError(409, 'ALREADY_DECIDED');
    await audit(db, res.locals.user.id, 'APPROVE_ITEM', 'item', id);
  });
  res.json({ ok: true });
});

const mine = '(SELECT vendor_id FROM vendor_users WHERE user_id = $1)';
menuRoutes.get('/api/vendor/menu', caterer, async (_req, res) => {
  res.json((await pool.query(`SELECT i.id, i.name, coalesce(m.price_paise, i.price_paise) AS price_paise, coalesce(m.available, false) AS available
    FROM items i LEFT JOIN menu_entries m ON m.item_id = i.id AND m.menu_date = ${today}
    WHERE i.vendor_id = ${mine} AND i.approval = 'APPROVED' ORDER BY i.category, i.name`, [res.locals.user.id])).rows);
});

menuRoutes.post('/api/vendor/menu', caterer, async (req, res) => {
  const b = z.object({ itemId: z.string().regex(/^\d+$/), price: z.number().min(1).max(5000), available: z.boolean() }).parse(req.body);
  await tx(async (db) => {
    const r = await db.query(`INSERT INTO menu_entries (item_id, menu_date, price_paise, available)
      SELECT id, ${today}, $3::int, $4::boolean FROM items WHERE id = $2 AND vendor_id = ${mine} AND approval = 'APPROVED'
      ON CONFLICT (item_id, menu_date) DO UPDATE SET price_paise = excluded.price_paise, available = excluded.available`,
      [res.locals.user.id, b.itemId, Math.round(b.price * 100), b.available]);
    if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
    await audit(db, res.locals.user.id, 'SET_MENU', 'item', b.itemId);
  });
  res.json({ ok: true });
});

menuRoutes.post('/api/vendor/menu/copy', caterer, async (_req, res) => {
  await tx(async (db) => {
    await db.query(`INSERT INTO menu_entries (item_id, menu_date, price_paise)
      SELECT i.id, ${today}, m.price_paise FROM items i JOIN menu_entries m ON m.item_id = i.id AND m.menu_date = ${today} - 1
      WHERE i.vendor_id = ${mine} AND i.approval = 'APPROVED' ON CONFLICT DO NOTHING`, [res.locals.user.id]);
    await audit(db, res.locals.user.id, 'COPY_MENU', 'user', res.locals.user.id);
  });
  res.json({ ok: true });
});

menuRoutes.post('/api/admin/items/:id/reject', hr, async (req, res) => {
  const id = z.string().regex(/^\d+$/).parse(req.params.id);
  await tx(async (db) => {
    const r = await db.query(`UPDATE items SET approval = 'RETIRED' WHERE id = $1 AND approval = 'PENDING'`, [id]);
    if (!r.rowCount) throw new HttpError(409, 'ALREADY_DECIDED');
    await audit(db, res.locals.user.id, 'REJECT_ITEM', 'item', id);
  });
  res.json({ ok: true });
});

menuRoutes.get('/api/menu', requireAuth, requireRole('EMPLOYEE'), async (_req, res) => {
  const user = res.locals.user.id;
  await ensureWallets(user);
  res.json((await pool.query(`SELECT i.id, i.name, i.category, m.price_paise, EXISTS (SELECT 1 FROM wallets w
      WHERE w.user_id = $1 AND w.category = i.category AND w.period = ${period}) AS eligible
    FROM items i JOIN menu_entries m ON m.item_id = i.id AND m.menu_date = ${today} AND m.available WHERE i.approval = 'APPROVED' ORDER BY i.category, i.name`, [user])).rows);
});
