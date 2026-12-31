import { istDate, todayMenuBody, type EmployeeMenu, type TodayItem, type TodayMenu } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { AppError, notFound } from '../errors.ts';
import { readBody, type Route } from '../http.ts';

const ITEM = `d.id, d.item_id AS "itemId", d.meal, d.name, d.category, d.price_paise AS "pricePaise"`;

async function readToday(db: Db, catererId: number, date: string): Promise<TodayMenu> {
  const menu = await db.query<{ id: number; is_open: boolean }>(`SELECT id, is_open FROM daily_menus WHERE caterer_id = $1 AND menu_date = $2`, [catererId, date]);
  if (!menu.rows[0]) return { open: false, items: [] };
  const items = await db.query<TodayItem>(
    `SELECT ${ITEM} FROM daily_menu_items d WHERE d.daily_menu_id = $1 AND d.is_available ORDER BY d.meal, lower(d.name)`, [menu.rows[0].id]);
  return { open: menu.rows[0].is_open, items: items.rows };
}

export const dailyMenuRoutes: Route[] = [
  {
    method: 'get', path: '/caterer/today', access: 'caterer',
    run: ({ deps, user, now }) => readToday(deps.pool, user.id, istDate(now)),
  },
  {
    method: 'put', path: '/caterer/today', access: 'caterer',
    async run(ctx) {
      const { deps, user, now } = ctx;
      const body = readBody(ctx, todayMenuBody);
      const date = istDate(now);
      if (body.open && body.items.length === 0) {
        throw new AppError(400, 'EMPTY_MENU', 'Select at least one item before opening the café.');
      }
      const saved = await withTx(deps.pool, async (tx) => {
        const menu = await tx.query<{ id: number }>(
          `INSERT INTO daily_menus (caterer_id, menu_date, is_open) VALUES ($1, $2, $3)
           ON CONFLICT (caterer_id, menu_date) DO UPDATE SET is_open = EXCLUDED.is_open RETURNING id`, [user.id, date, body.open]);
        const menuId = menu.rows[0]!.id;
        await tx.query(`UPDATE daily_menu_items SET is_available = false WHERE daily_menu_id = $1`, [menuId]);
        for (const { itemId, meal } of body.items) {
          // An item already on today's menu keeps today's name and price, even if HR has changed it since.
          const { rows } = await tx.query<{ category: string }>(
            `SELECT category FROM daily_menu_items WHERE daily_menu_id = $1 AND item_id = $2
             UNION ALL SELECT category FROM menu_items WHERE id = $2 AND caterer_id = $3 AND is_active LIMIT 1`, [menuId, itemId, user.id]);
          if (!rows[0]) throw notFound('One of the items');
          if ((rows[0].category === 'tea') !== (meal === 'all_day')) {
            throw new AppError(400, 'WRONG_MEAL', 'Tea is available all day. Food belongs to Breakfast, Lunch or Evening Snacks.');
          }
          await tx.query(
            `INSERT INTO daily_menu_items (daily_menu_id, item_id, meal, name, category, price_paise)
             SELECT $1, $2, $3::meal, name, category, price_paise FROM (
               SELECT 1 AS choice, name, category, price_paise FROM daily_menu_items WHERE daily_menu_id = $1 AND item_id = $2
               UNION ALL SELECT 2, name, category, price_paise FROM menu_items WHERE id = $2
               ORDER BY choice LIMIT 1) source
             ON CONFLICT (daily_menu_id, item_id, meal) DO UPDATE SET is_available = true`, [menuId, itemId, meal]);
        }
        return readToday(tx, user.id, date);
      });
      deps.events.publish({ role: 'employee' }, ['menu']);
      deps.events.publish({ role: 'meeting' }, ['menu']);
      return saved;
    },
  },
  {
    method: 'get', path: '/employee/menu', access: ['employee', 'meeting'],
    async run({ deps, now }): Promise<EmployeeMenu[]> {
      const { rows } = await deps.pool.query<TodayItem & { catererId: number; catererName: string }>(
        `SELECT ${ITEM}, m.caterer_id AS "catererId", c.business_name AS "catererName"
           FROM daily_menus m
           JOIN caterers c ON c.user_id = m.caterer_id
           JOIN users u ON u.id = m.caterer_id AND u.is_active
           JOIN daily_menu_items d ON d.daily_menu_id = m.id AND d.is_available
          WHERE m.menu_date = $1 AND m.is_open
          ORDER BY lower(c.business_name), m.caterer_id, d.meal, lower(d.name)`, [istDate(now)]);
      const menus = new Map<number, EmployeeMenu>();
      for (const { catererId, catererName, ...item } of rows) {
        if (!menus.has(catererId)) menus.set(catererId, { catererId, catererName, items: [] });
        menus.get(catererId)!.items.push(item);
      }
      return [...menus.values()];
    },
  },
];
