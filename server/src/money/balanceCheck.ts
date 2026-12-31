import { istDate, type BalanceCheck } from '@mmrc/shared';
import type { Pool } from '../db.ts';

// One statement sees one moment in time, so payments in progress can't cause a false alarm.
const COMPARE = `
  WITH stored AS (
    SELECT employee_id, 'food' AS account, 0::bigint AS caterer_id, food_paise AS amount FROM employee_accounts
    UNION ALL SELECT employee_id, 'tea', 0, tea_paise FROM employee_accounts
    UNION ALL SELECT employee_id, 'outstanding', caterer_id, balance_paise FROM outstanding_balances
    UNION ALL SELECT employee_id, 'meeting', caterer_id, balance_paise FROM meeting_balances
  ), ledger AS (
    SELECT employee_id, account::text AS account,
           CASE WHEN account IN ('outstanding', 'meeting') THEN caterer_id ELSE 0 END AS caterer_id, sum(amount_paise)::bigint AS amount
      FROM ledger_entries GROUP BY 1, 2, 3
  )
  SELECT employee_id AS "employeeId", e.name, account,
         coalesce(stored.amount, 0) AS "storedPaise", coalesce(ledger.amount, 0) AS "ledgerPaise"
    FROM stored FULL JOIN ledger USING (employee_id, account, caterer_id)
    JOIN employees e ON e.user_id = employee_id
   WHERE coalesce(stored.amount, 0) <> coalesce(ledger.amount, 0)
   ORDER BY e.name, account`;

/** Compares every stored balance with its ledger. It reports differences and never changes a balance. */
export async function runBalanceCheck(pool: Pool, now: Date): Promise<BalanceCheck> {
  const { rows: details } = await pool.query<BalanceCheck['details'][number]>(COMPARE);
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*) AS n FROM employee_accounts`);
  const accountsChecked = rows[0]!.n;
  await pool.query(
    `INSERT INTO balance_checks (business_date, ran_at, accounts_checked, mismatches, details) VALUES ($1, $2, $3, $4, $5)`,
    [istDate(now), now, accountsChecked, details.length, JSON.stringify(details)],
  );
  if (details.length > 0) console.error(`Balance check: ${details.length} balances do not match the ledger`);
  return { ranAt: now.toISOString(), accountsChecked, mismatches: details.length, details };
}
