import { z } from 'zod';
import type {
  HistoryRow, MeetingReportRow, OutstandingReportRow, PayableDay, PayableReport, SummaryRow, TransactionsReport, UsageRow,
} from '@mmrc/shared';
import type { Db } from '../db.ts';
import { HISTORY } from '../orders/history.ts';

const date = z.iso.date('Choose a valid date');
const optionalId = z.coerce.number().int().positive().optional();
const optionalText = z.string().trim().max(80).transform((value) => value || undefined).optional();

export const periodQuery = z
  .object({ from: date, to: date, catererId: optionalId })
  .refine((q) => q.from <= q.to, { error: 'The first date must be before the last date', path: ['from'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, { error: 'Choose a period of one year or less', path: ['from'] });

export const transactionsQuery = periodQuery.safeExtend({
  employeeId: optionalId,
  department: optionalText,
  category: z.enum(['food', 'tea']).optional(),
  type: z.enum(['adjustment', 'allowance', 'lapse', 'order', 'counter', 'request', 'auto_debit', 'refund', 'collection']).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type Period = z.output<typeof periodQuery>;
export type TransactionsFilter = z.output<typeof transactionsQuery>;

const PERSON = `json_build_object('id', e.user_id, 'name', e.name, 'designation', e.designation, 'department', e.department, 'isMeeting', e.is_meeting)`;

/*
 * How the ledger is read:
 *   wallet entry with a caterer, not a refund   → the employee spent MMRC's money (amount below zero)
 *   wallet entry with a caterer, refund         → that money came back
 *   meeting entry, not a refund                 → meeting spend payable by MMRC (amount below zero? NO: positive)
 *   meeting entry, refund                       → meeting refund reducing payable by MMRC (amount negative)
 *   wallet entry without a caterer              → allowance or lapse
 *   outstanding entry with a category           → owed by the employee, or taken back by a refund
 *   outstanding entry without a category        → collected by the caterer
 */

/** What MMRC owes each caterer: wallet spending + meeting spending minus refunds. Outstanding is never part of it. */
export async function payableReport(db: Db, { from, to, catererId }: Period): Promise<PayableReport> {
  const { rows } = await db.query<{
    catererId: number; catererName: string; date: string;
    food: number; tea: number; foodRefund: number; teaRefund: number; meeting: number; outstanding: number;
  }>(
    `SELECT l.caterer_id AS "catererId", c.business_name AS "catererName", l.business_date AS date,
            coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'food' AND t.type <> 'refund'), 0)
              + coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'meeting' AND l.category = 'food' AND t.type <> 'refund'), 0) AS food,
            coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'tea' AND t.type <> 'refund'), 0)
              + coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'meeting' AND l.category = 'tea' AND t.type <> 'refund'), 0) AS tea,
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'food' AND t.type = 'refund'), 0)
              + coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'meeting' AND l.category = 'food' AND t.type = 'refund'), 0) AS "foodRefund",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'tea' AND t.type = 'refund'), 0)
              + coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'meeting' AND l.category = 'tea' AND t.type = 'refund'), 0) AS "teaRefund",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'meeting'), 0) AS meeting,
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category IS NOT NULL), 0) AS outstanding
       FROM ledger_entries l
       JOIN transactions t ON t.id = l.transaction_id AND t.type <> 'collection'
       JOIN caterers c ON c.user_id = l.caterer_id
      WHERE l.business_date BETWEEN $1 AND $2 AND ($3::bigint IS NULL OR l.caterer_id = $3)
      GROUP BY l.caterer_id, c.business_name, l.business_date
      ORDER BY lower(c.business_name), l.caterer_id, l.business_date`, [from, to, catererId ?? null]);

  const report: PayableReport = { from, to, caterers: [], totalPayablePaise: 0, totalMeetingPaise: 0 };
  for (const row of rows) {
    let caterer = report.caterers.at(-1);
    if (caterer?.catererId !== row.catererId) {
      caterer = {
        catererId: row.catererId, catererName: row.catererName, foodPaise: 0, teaPaise: 0, foodRefundPaise: 0, teaRefundPaise: 0,
        meetingPaise: 0, payablePaise: 0, outstandingPaise: 0, days: [],
      };
      report.caterers.push(caterer);
    }
    const refundPaise = row.foodRefund + row.teaRefund;
    const day: PayableDay = {
      date: row.date, foodPaise: row.food, teaPaise: row.tea, refundPaise, meetingPaise: row.meeting,
      payablePaise: row.food + row.tea - refundPaise, outstandingPaise: row.outstanding,
    };
    caterer!.days.push(day);
    caterer!.foodPaise += row.food;
    caterer!.teaPaise += row.tea;
    caterer!.foodRefundPaise += row.foodRefund;
    caterer!.teaRefundPaise += row.teaRefund;
    caterer!.meetingPaise += row.meeting;
    caterer!.payablePaise += day.payablePaise;
    caterer!.outstandingPaise += row.outstanding;
    report.totalPayablePaise += day.payablePaise;
    report.totalMeetingPaise += row.meeting;
  }
  return report;
}

export async function meetingsReport(db: Db, { from, to, catererId }: Period): Promise<MeetingReportRow[]> {
  const { rows } = await db.query<MeetingReportRow>(
    `SELECT ${PERSON} AS meeting, l.caterer_id AS "catererId", c.business_name AS "catererName",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.category = 'food' AND t.type <> 'refund'), 0) AS "foodPaise",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.category = 'tea' AND t.type <> 'refund'), 0) AS "teaPaise",
            coalesce(-sum(l.amount_paise) FILTER (WHERE t.type = 'refund'), 0) AS "refundPaise",
            coalesce(sum(l.amount_paise), 0) AS "totalPaise",
            count(DISTINCT t.order_id) FILTER (WHERE t.type <> 'refund')::int AS "ordersCount"
       FROM ledger_entries l
       JOIN transactions t ON t.id = l.transaction_id
       JOIN employees e ON e.user_id = l.employee_id AND e.is_meeting
       JOIN caterers c ON c.user_id = l.caterer_id
      WHERE l.account = 'meeting' AND l.business_date BETWEEN $1 AND $2 AND ($3::bigint IS NULL OR l.caterer_id = $3)
      GROUP BY e.user_id, l.caterer_id, c.business_name
      ORDER BY lower(e.name), l.caterer_id`, [from, to, catererId ?? null]);
  return rows;
}

export async function usageReport(db: Db, { from, to, catererId }: Period): Promise<UsageRow[]> {
  const { rows } = await db.query<UsageRow>(
    `SELECT ${PERSON} AS employee, e.employee_code AS "employeeCode", e.is_sodexo AS "isSodexo", s.*
       FROM (
         SELECT l.employee_id,
                coalesce(sum(l.amount_paise) FILTER (WHERE t.type IN ('allowance', 'adjustment')), 0) AS "creditedPaise",
                coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'food' AND l.caterer_id IS NOT NULL), 0) AS "foodUsedPaise",
                coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'tea' AND l.caterer_id IS NOT NULL), 0) AS "teaUsedPaise",
                coalesce(-sum(l.amount_paise) FILTER (WHERE t.type = 'lapse'), 0) AS "lapsedPaise",
                coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category IS NOT NULL), 0) AS "outstandingAddedPaise"
           FROM ledger_entries l JOIN transactions t ON t.id = l.transaction_id
          WHERE l.business_date BETWEEN $1 AND $2 AND ($3::bigint IS NULL OR l.caterer_id IS NULL OR l.caterer_id = $3)
          GROUP BY l.employee_id
       ) s JOIN employees e ON e.user_id = s.employee_id AND NOT e.is_meeting
      ORDER BY lower(e.name), e.user_id`, [from, to, catererId ?? null]);
  return rows.map(({ employee_id: _, ...row }: UsageRow & { employee_id?: number }) => row);
}

/** Whole months only. One statement, so the wallets and the ledger are read at the same moment. */
export async function summaryReport(db: Db, { from, to }: Period): Promise<SummaryRow[]> {
  const { rows } = await db.query<SummaryRow>(
    `WITH ledger AS (
       SELECT date_trunc('month', l.business_date)::date AS month,
              coalesce(sum(l.amount_paise) FILTER (WHERE l.account IN ('food', 'tea') AND t.type IN ('allowance', 'adjustment')), 0) AS credited,
              coalesce(-sum(l.amount_paise) FILTER (WHERE l.account IN ('food', 'tea') AND l.caterer_id IS NOT NULL), 0) AS consumed,
              coalesce(-sum(l.amount_paise) FILTER (WHERE l.account IN ('food', 'tea') AND t.type = 'lapse'), 0) AS lapsed,
              coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'meeting'), 0) AS meetings
         FROM ledger_entries l JOIN transactions t ON t.id = l.transaction_id
        WHERE l.account IN ('food', 'tea', 'meeting')
          AND l.business_date >= date_trunc('month', $1::date)
          AND l.business_date < date_trunc('month', $2::date) + interval '1 month'
        GROUP BY 1
     ), wallets AS (
       SELECT wallet_month AS month, sum(food_paise + tea_paise) AS amount FROM employee_accounts GROUP BY 1
     )
     SELECT ledger.month, credited AS "creditedPaise", consumed AS "consumedPaise", lapsed AS "lapsedPaise",
            meetings AS "meetingPaise",
            coalesce(wallets.amount, 0) AS "inWalletsPaise",
            credited = consumed + lapsed + coalesce(wallets.amount, 0) AS balanced
       FROM ledger LEFT JOIN wallets USING (month) ORDER BY month`, [from, to]);
  return rows;
}

export async function outstandingReport(db: Db, { from, to, catererId }: Period): Promise<OutstandingReportRow[]> {
  const { rows } = await db.query<OutstandingReportRow>(
    `SELECT ${PERSON} AS employee, o.caterer_id AS "catererId", c.business_name AS "catererName",
            p.added AS "addedPaise", p.collected AS "collectedPaise", o.balance_paise AS "owedNowPaise"
       FROM outstanding_balances o
       JOIN employees e ON e.user_id = o.employee_id
       JOIN caterers c ON c.user_id = o.caterer_id
       CROSS JOIN LATERAL (
         SELECT coalesce(sum(amount_paise) FILTER (WHERE category IS NOT NULL), 0) AS added,
                coalesce(-sum(amount_paise) FILTER (WHERE category IS NULL), 0) AS collected
           FROM ledger_entries l
          WHERE l.employee_id = o.employee_id AND l.caterer_id = o.caterer_id AND l.account = 'outstanding' AND l.business_date BETWEEN $1 AND $2
       ) p
      WHERE ($3::bigint IS NULL OR o.caterer_id = $3) AND (p.added <> 0 OR p.collected <> 0 OR o.balance_paise <> 0)
      ORDER BY o.balance_paise DESC, lower(e.name), o.caterer_id`, [from, to, catererId ?? null]);
  return rows;
}

export async function transactionsReport(db: Db, q: TransactionsFilter, pageSize: number): Promise<TransactionsReport> {
  const where = `
    t.business_date BETWEEN $1 AND $2
    AND ($3::bigint IS NULL OR t.caterer_id = $3)
    AND ($4::bigint IS NULL OR t.employee_id = $4)
    AND ($5::text IS NULL OR e.department = $5)
    AND ($6::category IS NULL OR EXISTS (SELECT 1 FROM ledger_entries x WHERE x.transaction_id = t.id AND x.category = $6))
    AND ($7::txn_type IS NULL OR t.type = $7)`;
  const params = [q.from, q.to, q.catererId ?? null, q.employeeId ?? null, q.department ?? null, q.category ?? null, q.type ?? null];
  const { rows: sums } = await db.query<TransactionsReport['totals'] & { total: number }>(
    `SELECT count(DISTINCT t.id) AS total,
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'food'), 0) AS "foodPaise",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'tea'), 0) AS "teaPaise",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'meeting'), 0) AS "meetingPaise",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category IS NOT NULL), 0) AS "outstandingPaise",
            coalesce(-sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category IS NULL), 0) AS "collectedPaise"
       FROM transactions t JOIN employees e ON e.user_id = t.employee_id LEFT JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE ${where}`, params);
  const { rows } = await db.query<HistoryRow>(
    `${HISTORY} WHERE ${where} ORDER BY t.business_date DESC, t.id DESC LIMIT $8 OFFSET $9`, [...params, pageSize, (q.page - 1) * pageSize]);
  const { total, ...totals } = sums[0]!;
  return { rows, total, totals };
}
