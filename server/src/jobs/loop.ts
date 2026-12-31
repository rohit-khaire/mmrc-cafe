import { istDate, istMonth } from '@mmrc/shared';
import { withTx } from '../db.ts';
import type { Deps } from '../deps.ts';
import { lockAccount } from '../money/accounts.ts';
import { runBalanceCheck } from '../money/balanceCheck.ts';
import { settleDueRequests } from '../orders/paymentRequests.ts';
import { queuePendingRequestReminders, sendDueEmails } from './mailer.ts';

/** Lapses and refills every account that is behind. Accounts used since midnight are already up to date. */
export async function refillDueAccounts(deps: Deps): Promise<void> {
  const { rows } = await deps.pool.query<{ employee_id: number }>(
    `SELECT a.employee_id FROM employee_accounts a
       JOIN users u ON u.id = a.employee_id
       JOIN employees e ON e.user_id = a.employee_id
      WHERE NOT e.is_meeting
        AND (a.wallet_month < $1 OR (u.is_active AND (a.credited_month IS NULL OR a.credited_month < $1)))
      ORDER BY a.employee_id`,
    [istMonth(deps.clock.now())]);
  for (const { employee_id } of rows) {
    await withTx(deps.pool, (tx) => lockAccount(tx, employee_id, deps.clock.now()))
      .catch((error) => console.error(`Refill of employee ${employee_id} failed:`, error));
  }
  if (rows.length > 0) deps.events.publish({ role: 'employee' }, ['wallet']);
}

async function checkBalancesDaily(deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const { rowCount } = await deps.pool.query(`SELECT 1 FROM balance_checks WHERE business_date = $1`, [istDate(now)]);
  if (!rowCount) await runBalanceCheck(deps.pool, now);
}

async function clearExpired(deps: Deps): Promise<void> {
  const now = deps.clock.now();
  for (const table of ['sessions', 'captchas', 'login_attempts']) {
    await deps.pool.query(`DELETE FROM ${table} WHERE expires_at <= $1`, [now]);
  }
}

/** Everything that depends on the time. Each part catches up by itself after downtime. */
export async function tick(deps: Deps): Promise<void> {
  for (const job of [queuePendingRequestReminders, settleDueRequests, refillDueAccounts, checkBalancesDaily, sendDueEmails, clearExpired]) {
    await job(deps).catch((error) => console.error(`${job.name} failed:`, error));
  }
}

/** Runs once at start-up, then just after the start of every minute. */
export function startLoop(deps: Deps): () => Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let running = Promise.resolve();
  const run = () => {
    running = tick(deps).then(() => {
      if (!stopped) timer = setTimeout(run, 60_000 - (Date.now() % 60_000) + 50);
    });
  };
  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    return running;
  };
}
