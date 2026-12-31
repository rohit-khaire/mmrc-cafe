import { allowanceBody, allowanceMonth, istMonth, type AllowanceSettings } from '@mmrc/shared';
import { withTx, type Db } from '../db.ts';
import { AppError } from '../errors.ts';
import { readBody, type Route } from '../http.ts';
import { audit } from '../people/common.ts';
import { allowanceFor, cancelAllowance, scheduleAllowance } from './accounts.ts';

async function readSettings(db: Db, now: Date): Promise<AllowanceSettings> {
  const month = istMonth(now);
  const current = await allowanceFor(db, month);
  const { rows } = await db.query<AllowanceSettings['scheduled'][number]>(
    `SELECT effective_month AS month, food_paise AS "foodPaise", tea_paise AS "teaPaise"
       FROM allowance_rates WHERE effective_month > $1 ORDER BY effective_month`,
    [month],
  );
  return { current: { month, foodPaise: current.food, teaPaise: current.tea }, scheduled: rows };
}

/** The audit log needs a number: February 2027 is 202702. */
const auditId = (month: string) => Number(month.slice(0, 7).replace('-', ''));

export const allowanceRoutes: Route[] = [
  {
    method: 'get', path: '/admin/allowance', access: 'super_admin',
    run: ({ deps, now }) => readSettings(deps.pool, now),
  },
  {
    method: 'put', path: '/admin/allowance', access: 'super_admin',
    async run(ctx) {
      const { deps, user } = ctx;
      const body = readBody(ctx, allowanceBody);
      const month = `${body.month}-01`;
      const amounts = { food: body.foodPaise, tea: body.teaPaise };
      await withTx(deps.pool, async (tx) => {
        await scheduleAllowance(tx, { month, amounts, actorId: user.id, clock: deps.clock });
        await audit(tx, user.id, 'allowance.schedule', auditId(month), { month, ...amounts }, ctx.now);
      });
      return readSettings(deps.pool, deps.clock.now());
    },
  },
  {
    method: 'delete', path: '/admin/allowance/:month', access: 'super_admin',
    async run(ctx) {
      const { deps, user, req } = ctx;
      const typed = allowanceMonth.safeParse(req.params.month);
      if (!typed.success) throw new AppError(404, 'NOT_FOUND', 'Not found');
      const month = `${typed.data}-01`;
      await withTx(deps.pool, async (tx) => {
        const amounts = await cancelAllowance(tx, month, deps.clock);
        await audit(tx, user.id, 'allowance.cancel', auditId(month), { month, ...amounts }, ctx.now);
      });
      return readSettings(deps.pool, deps.clock.now());
    },
  },
];
