import { z } from 'zod';
import { menuChangeBody, reasonBody, type MenuItem, type MenuRequest } from '@mmrc/shared';
import { withTx, type Tx } from '../db.ts';
import { conflict, notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Ctx, type Route } from '../http.ts';
import { audit } from '../people/common.ts';

const REQUESTS = `
  SELECT r.id, r.caterer_id AS "catererId", c.business_name AS "catererName", r.kind, r.item_id AS "itemId",
         r.name, r.category, r.price_paise AS "pricePaise", r.status, r.decision_reason AS "decisionReason",
         r.created_at AS "createdAt", r.decided_at AS "decidedAt",
         CASE WHEN r.kind <> 'add' AND r.status = 'pending'
              THEN json_build_object('name', i.name, 'category', i.category, 'pricePaise', i.price_paise) END AS current
    FROM menu_requests r
    JOIN caterers c ON c.user_id = r.caterer_id
    LEFT JOIN menu_items i ON i.id = r.item_id`;

const nameUsed = (name: string) => conflict('NAME_USED', `"${name}" is already on the master menu.`);

async function refuseDuplicateName(tx: Tx, catererId: number, name: string, exceptId: number | null): Promise<void> {
  const { rowCount } = await tx.query(
    `SELECT 1 FROM menu_items WHERE caterer_id = $1 AND lower(name) = lower($2) AND is_active AND id IS DISTINCT FROM $3`,
    [catererId, name, exceptId],
  );
  if (rowCount) throw nameUsed(name);
}

/** Lets only the first of two HR decisions through. */
async function lockPending(tx: Tx, id: number) {
  const { rows } = await tx.query<Omit<MenuRequest, 'catererName' | 'current'>>(
    `SELECT id, caterer_id AS "catererId", kind, item_id AS "itemId", name, category, price_paise AS "pricePaise", status
       FROM menu_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw notFound('Request');
  if (rows[0].status !== 'pending') throw conflict('ALREADY_DECIDED', 'This request has already been decided.');
  return rows[0];
}

function announce({ deps }: Ctx, catererId: number): void {
  deps.events.publish({ role: 'super_admin', userIds: [catererId] }, ['menuRequests']);
}

export const masterMenuRoutes: Route[] = [
  {
    method: 'get', path: '/caterer/menu', access: 'caterer',
    async run({ deps, user }): Promise<{ items: MenuItem[]; requests: MenuRequest[] }> {
      const [items, requests] = await Promise.all([
        deps.pool.query<MenuItem>(
          `SELECT id, name, category, price_paise AS "pricePaise" FROM menu_items
            WHERE caterer_id = $1 AND is_active ORDER BY category, lower(name)`, [user.id]),
        deps.pool.query<MenuRequest>(`${REQUESTS} WHERE r.caterer_id = $1 ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT 50`, [user.id]),
      ]);
      return { items: items.rows, requests: requests.rows };
    },
  },
  {
    method: 'post', path: '/caterer/menu/requests', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const body = readBody(ctx, menuChangeBody);
      const id = await withTx(deps.pool, async (tx) => {
        let change = { itemId: null as number | null, name: '', category: 'food', pricePaise: 0 };
        if (body.kind !== 'add') {
          const { rows } = await tx.query<MenuItem>(
            `SELECT id, name, category, price_paise AS "pricePaise" FROM menu_items
              WHERE id = $1 AND caterer_id = $2 AND is_active FOR UPDATE`, [body.itemId, user.id]);
          if (!rows[0]) throw notFound('Item');
          const waiting = await tx.query(`SELECT 1 FROM menu_requests WHERE item_id = $1 AND status = 'pending'`, [body.itemId]);
          if (waiting.rowCount) throw conflict('CHANGE_WAITING', 'A change to this item is already waiting for HR.');
          change = { ...rows[0], itemId: rows[0].id };
        }
        if (body.kind !== 'remove') {
          change = { itemId: change.itemId, name: body.name, category: body.category, pricePaise: body.pricePaise };
          await refuseDuplicateName(tx, user.id, body.name, change.itemId);
        }
        const { rows } = await tx.query<{ id: number }>(
          `INSERT INTO menu_requests (caterer_id, kind, item_id, name, category, price_paise, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [user.id, body.kind, change.itemId, change.name, change.category, change.pricePaise, now],
        );
        return rows[0]!.id;
      });
      announce(ctx, user.id);
      return { id };
    },
  },
  {
    method: 'get', path: '/admin/menu-requests', access: 'super_admin',
    async run(ctx): Promise<MenuRequest[]> {
      const { status } = readQuery(ctx, z.object({ status: z.enum(['pending', 'decided']).default('pending') }));
      const { rows } = await ctx.deps.pool.query<MenuRequest>(
        status === 'pending'
          ? `${REQUESTS} WHERE r.status = 'pending' ORDER BY r.id`
          : `${REQUESTS} WHERE r.status <> 'pending' ORDER BY r.decided_at DESC, r.id DESC LIMIT 100`);
      return rows;
    },
  },
  {
    method: 'post', path: '/admin/menu-requests/:id/approve', access: 'super_admin',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const catererId = await withTx(deps.pool, async (tx) => {
        const request = await lockPending(tx, readId(ctx));
        let itemId = request.itemId;
        if (request.kind === 'remove') {
          await tx.query(`UPDATE menu_items SET is_active = false WHERE id = $1`, [itemId]);
        } else {
          await refuseDuplicateName(tx, request.catererId, request.name, itemId);
          const values = [request.name, request.category, request.pricePaise];
          if (request.kind === 'edit') {
            await tx.query(`UPDATE menu_items SET name = $1, category = $2, price_paise = $3 WHERE id = $4`, [...values, itemId]);
          } else {
            const { rows } = await tx.query<{ id: number }>(
              `INSERT INTO menu_items (name, category, price_paise, caterer_id) VALUES ($1, $2, $3, $4) RETURNING id`, [...values, request.catererId]);
            itemId = rows[0]!.id;
          }
        }
        await tx.query(`UPDATE menu_requests SET status = 'approved', item_id = $2, decided_by = $3, decided_at = $4 WHERE id = $1`, [request.id, itemId, user.id, now]);
        await audit(tx, user.id, 'menu.approve', request.id, request, now);
        return request.catererId;
      });
      announce(ctx, catererId);
    },
  },
  {
    method: 'post', path: '/admin/menu-requests/:id/reject', access: 'super_admin',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const { reason } = readBody(ctx, reasonBody);
      const catererId = await withTx(deps.pool, async (tx) => {
        const request = await lockPending(tx, readId(ctx));
        await tx.query(`UPDATE menu_requests SET status = 'rejected', decision_reason = $2, decided_by = $3, decided_at = $4 WHERE id = $1`, [request.id, reason, user.id, now]);
        await audit(tx, user.id, 'menu.reject', request.id, { ...request, reason }, now);
        return request.catererId;
      });
      announce(ctx, catererId);
    },
  },
];
