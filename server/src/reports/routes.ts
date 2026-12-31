import type { BalanceCheck } from '@mmrc/shared';
import { readQuery, type Ctx, type Route } from '../http.ts';
import { runBalanceCheck } from '../money/balanceCheck.ts';
import { buildExcel, type ReportName } from './excel.ts';
import {
  meetingsReport, outstandingReport, payableReport, periodQuery, summaryReport, transactionsQuery, transactionsReport, usageReport,
} from './queries.ts';

const screens: Record<ReportName, (ctx: Ctx) => Promise<unknown>> = {
  payable: (ctx) => payableReport(ctx.deps.pool, readQuery(ctx, periodQuery)),
  meetings: (ctx) => meetingsReport(ctx.deps.pool, readQuery(ctx, periodQuery)),
  usage: (ctx) => usageReport(ctx.deps.pool, readQuery(ctx, periodQuery)),
  summary: (ctx) => summaryReport(ctx.deps.pool, readQuery(ctx, periodQuery)),
  outstanding: (ctx) => outstandingReport(ctx.deps.pool, readQuery(ctx, periodQuery)),
  transactions: (ctx) => transactionsReport(ctx.deps.pool, readQuery(ctx, transactionsQuery), 50),
};

export const reportRoutes: Route[] = [
  ...(Object.keys(screens) as ReportName[]).flatMap((name): Route[] => [
    { method: 'get', path: `/admin/reports/${name}`, access: 'super_admin', run: screens[name] },
    {
      method: 'get', path: `/admin/reports/${name}.xlsx`, access: 'super_admin',
      async run(ctx) {
        const query = readQuery(ctx, name === 'transactions' ? transactionsQuery : periodQuery);
        const file = await buildExcel(ctx.deps.pool, name, query, ctx.now);
        ctx.res
          .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          .set('Content-Disposition', `attachment; filename="mmrc-cafe-${name}-${query.from}-to-${query.to}.xlsx"`)
          .send(file);
      },
    },
  ]),
  {
    method: 'get', path: '/admin/reports/balance-check', access: 'super_admin',
    async run({ deps }): Promise<BalanceCheck | null> {
      const { rows } = await deps.pool.query<BalanceCheck>(
        `SELECT ran_at AS "ranAt", accounts_checked AS "accountsChecked", mismatches, details FROM balance_checks ORDER BY id DESC LIMIT 1`);
      return rows[0] ?? null;
    },
  },
  {
    method: 'post', path: '/admin/reports/balance-check', access: 'super_admin',
    run: ({ deps, now }) => runBalanceCheck(deps.pool, now),
  },
  {
    method: 'get', path: '/admin/departments', access: 'super_admin',
    async run({ deps }): Promise<string[]> {
      const { rows } = await deps.pool.query<{ department: string }>(`SELECT DISTINCT department FROM employees WHERE NOT is_meeting AND department <> '' ORDER BY department`);
      return rows.map((row) => row.department);
    },
  },
];
