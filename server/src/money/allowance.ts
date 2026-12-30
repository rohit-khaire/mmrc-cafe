import { allowanceUpdateBody, ALLOWANCE, istMonth, nextMonth, type AllowanceSettings, type Amounts } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { readBody, type Route } from '../http.ts';
import { audit } from '../people/common.ts';

/** Returns the normal (non-Sodexo) allowance in effect for the given month ('YYYY-MM-01'). */
export async function getAllowanceForMonth(db: Db, month: string): Promise<Amounts> {
  const { rows } = await db.query<{ food: number; tea: number }>(
    `SELECT food_paise AS food, tea_paise AS tea
       FROM allowance_settings
      WHERE effective_month <= $1
      ORDER BY effective_month DESC
      LIMIT 1`,
    [month],
  );
  return rows[0] ?? { food: ALLOWANCE.normal.food, tea: ALLOWANCE.normal.tea };
}

export async function getAllowanceSettings(db: Db, now: Date): Promise<AllowanceSettings> {
  const currentMonth = istMonth(now);
  const upcomingMonth = nextMonth(currentMonth);
  const [current, scheduledResult] = await Promise.all([
    getAllowanceForMonth(db, currentMonth),
    db.query<{ food: number; tea: number; updatedAt: string }>(
      `SELECT food_paise AS food, tea_paise AS tea, updated_at AS "updatedAt"
         FROM allowance_settings
        WHERE effective_month = $1`,
      [upcomingMonth],
    ),
  ]);
  const row = scheduledResult.rows[0];
  return {
    currentMonth,
    current,
    nextMonth: upcomingMonth,
    scheduled: row ? { food: row.food, tea: row.tea } : null,
    updatedAt: row?.updatedAt ?? null,
  };
}

export const allowanceRoutes: Route[] = [
  {
    method: 'get', path: '/admin/allowance', access: 'super_admin',
    run: (ctx) => getAllowanceSettings(ctx.deps.pool, ctx.now),
  },
  {
    method: 'put', path: '/admin/allowance', access: 'super_admin',
    async run(ctx) {
      const body = readBody(ctx, allowanceUpdateBody);
      return withTx(ctx.deps.pool, async (tx) => {
        const currentMonth = istMonth(ctx.now);
        const effectiveMonth = nextMonth(currentMonth);
        const previous = await getAllowanceForMonth(tx, effectiveMonth);
        await tx.query(
          `INSERT INTO allowance_settings (effective_month, food_paise, tea_paise, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (effective_month)
           DO UPDATE SET food_paise = EXCLUDED.food_paise, tea_paise = EXCLUDED.tea_paise,
                         updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
          [effectiveMonth, body.foodPaise, body.teaPaise, ctx.user.id, ctx.now],
        );
        await audit(tx, ctx.user.id, 'allowance.update', ctx.user.id, {
          effectiveMonth,
          before: previous,
          after: { food: body.foodPaise, tea: body.teaPaise },
        }, ctx.now);
        return getAllowanceSettings(tx, ctx.now);
      });
    },
  },
];
