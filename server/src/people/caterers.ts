import { randomBytes } from 'node:crypto';
import { catererCreateBody, catererUpdateBody, type CatererRow, type Page } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { notFound } from '../errors.ts';
import { readBody, readId, readQuery, type Route } from '../http.ts';
import { audit, explainDuplicates, insertUser, likePattern, listQuery, PAGE_SIZE, refuseUsedEmail, setActive, updateUser } from './common.ts';

const SELECT = `
  SELECT u.id, c.business_name AS "businessName", c.contact_person AS "contactPerson", c.phone, c.email,
         u.username, u.is_active AS "isActive"
    FROM caterers c JOIN users u ON u.id = c.user_id`;

async function readCaterer(db: Db, id: number): Promise<CatererRow> {
  const { rows } = await db.query<CatererRow>(`${SELECT} WHERE u.id = $1`, [id]);
  if (!rows[0]) throw notFound('Vendor');
  return rows[0];
}

export const catererRoutes: Route[] = [
  {
    method: 'get', path: '/admin/caterers', access: 'super_admin',
    async run(ctx): Promise<Page<CatererRow>> {
      const { q, status, page } = readQuery(ctx, listQuery);
      const where = `WHERE u.is_active = $1 AND ($2 = '%%' OR concat_ws(' ', c.business_name, c.contact_person, c.phone, u.username) ILIKE $2)`;
      const params = [status === 'active', likePattern(q)];
      const [rows, count] = await Promise.all([
        ctx.deps.pool.query<CatererRow>(`${SELECT} ${where} ORDER BY lower(c.business_name), u.id LIMIT ${PAGE_SIZE} OFFSET $3`, [...params, (page - 1) * PAGE_SIZE]),
        ctx.deps.pool.query<{ n: number }>(`SELECT count(*) AS n FROM caterers c JOIN users u ON u.id = c.user_id ${where}`, params),
      ]);
      return { rows: rows.rows, total: count.rows[0]!.n };
    },
  },
  {
    method: 'post', path: '/admin/caterers', access: 'super_admin',
    run(ctx) {
      const body = readBody(ctx, catererCreateBody);
      return explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        const id = await insertUser(tx, 'caterer', body.username, body.password, body.email, ctx.now);
        await refuseUsedEmail(tx, body.email, id);
        await tx.query(
          `INSERT INTO caterers (user_id, business_name, contact_person, phone, email, qr_token) VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, body.businessName, body.contactPerson, body.phone, body.email, randomBytes(12).toString('base64url')],
        );
        const { password: _, ...details } = body;
        await audit(tx, ctx.user.id, 'caterer.create', id, details, ctx.now);
        return readCaterer(tx, id);
      }));
    },
  },
  {
    method: 'patch', path: '/admin/caterers/:id', access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      const body = readBody(ctx, catererUpdateBody);
      const saved = await explainDuplicates(withTx(ctx.deps.pool, async (tx) => {
        const before = await readCaterer(tx, id);
        await updateUser(tx, id, 'caterer', body.username, body.password, body.email);
        await refuseUsedEmail(tx, body.email, id);
        await tx.query(`UPDATE caterers SET business_name = $2, contact_person = $3, phone = $4, email = $5 WHERE user_id = $1`, [
          id, body.businessName, body.contactPerson, body.phone, body.email,
        ]);
        const after = await readCaterer(tx, id);
        await audit(tx, ctx.user.id, 'caterer.update', id, { before, after, passwordChanged: Boolean(body.password) }, ctx.now);
        return after;
      }));
      if (body.password) ctx.deps.events.disconnect(id);
      return saved;
    },
  },
  ...([['delete', '', false], ['post', '/reactivate', true]] as const).map(([method, suffix, active]): Route => ({
    method, path: `/admin/caterers/:id${suffix}`, access: 'super_admin',
    async run(ctx) {
      const id = readId(ctx);
      await withTx(ctx.deps.pool, async (tx) => {
        await setActive(tx, id, 'caterer', active);
        await audit(tx, ctx.user.id, active ? 'caterer.reactivate' : 'caterer.deactivate', id, {}, ctx.now);
      });
      if (!active) ctx.deps.events.disconnect(id);
      ctx.deps.events.publish({ role: 'employee' }, ['menu']);
    },
  })),
];
