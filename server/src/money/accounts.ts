import {
  ALLOWANCE, formatINR, istDate, istMonth, monthEnd, splitPayment,
  type Amounts, type Category, type Split, type TxnType,
} from '@mmrc/shared';
import type { Db, Tx } from '../db.ts';
import type { Deps } from '../deps.ts';
import { AppError, conflict, notFound } from '../errors.ts';

/**
 * Every change to an employee's money goes through this file, in this order:
 *   1. lockAccount: lock the employee's row, and refill it if the month has changed
 *   2. lock the order or request, if there is one
 *   3. post: change the balances and append the matching ledger entries
 * All three steps share one database transaction.
 */
export interface Account extends Amounts {
  employeeId: number;
  isActive: boolean;
  isMeeting: boolean;
}

export type PaymentType = Extract<TxnType, 'order' | 'counter' | 'request' | 'auto_debit'>;

interface Entry {
  account: Category | 'outstanding';
  category: Category | null;
  amount: number;
}

interface Header {
  type: TxnType;
  businessDate: string;
  now: Date;
  catererId?: number;
  orderId?: number;
  actorId?: number | null;
  allowanceMonth?: string;
  clientKey?: string;
  note?: string;
}

async function post(tx: Tx, account: Account, header: Header, entries: Entry[]): Promise<number> {
  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO transactions
       (type, employee_id, caterer_id, order_id, actor_id, business_date, allowance_month, client_key, note, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      header.type, account.employeeId, header.catererId ?? null, header.orderId ?? null, header.actorId ?? null,
      header.businessDate, header.allowanceMonth ?? null, header.clientKey ?? null, header.note ?? null, header.now,
    ],
  );
  const transactionId = rows[0]!.id;
  const real = entries.filter((entry) => entry.amount !== 0);
  const change = (kind: Entry['account']) =>
    real.reduce((sum, entry) => (entry.account === kind ? sum + entry.amount : sum), 0);

  const running = { food: account.food, tea: account.tea, outstanding: 0 };
  if (change('food') !== 0 || change('tea') !== 0) {
    const updated = await tx.query<Amounts>(
      `UPDATE employee_accounts SET food_paise = food_paise + $2, tea_paise = tea_paise + $3
        WHERE employee_id = $1 RETURNING food_paise AS food, tea_paise AS tea`,
      [account.employeeId, change('food'), change('tea')],
    );
    account.food = updated.rows[0]!.food;
    account.tea = updated.rows[0]!.tea;
  }
  if (real.some((entry) => entry.account === 'outstanding')) {
    const updated = await tx.query<{ balance: number }>(
      `INSERT INTO outstanding_balances (employee_id, caterer_id, balance_paise) VALUES ($1, $2, $3)
       ON CONFLICT (employee_id, caterer_id)
       DO UPDATE SET balance_paise = outstanding_balances.balance_paise + EXCLUDED.balance_paise
       RETURNING balance_paise AS balance`,
      [account.employeeId, header.catererId, change('outstanding')],
    );
    running.outstanding = updated.rows[0]!.balance - change('outstanding');
  }

  for (const entry of real) {
    running[entry.account] += entry.amount;
    await tx.query(
      `INSERT INTO ledger_entries
         (transaction_id, employee_id, caterer_id, account, category, amount_paise, balance_after_paise, business_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        transactionId, account.employeeId, header.catererId ?? null, entry.account, entry.category,
        entry.amount, running[entry.account], header.businessDate,
      ],
    );
  }
  return transactionId;
}

/** The amounts for a month: HR's latest change that has started by then, or else ALLOWANCE. */
export async function allowanceFor(db: Db, month: string): Promise<Amounts> {
  const { rows } = await db.query<Amounts>(
    `SELECT food_paise AS food, tea_paise AS tea FROM allowance_rates
      WHERE effective_month <= $1 ORDER BY effective_month DESC LIMIT 1`,
    [month],
  );
  return rows[0] ?? ALLOWANCE.normal;
}

/**
 * Holds off monthly credits while the amounts change, then says whether the month is still in the
 * future. The clock is read after the wait, so a change saved around midnight on the 1st can't reach
 * some employees and miss others.
 */
async function lockFutureMonth(tx: Tx, month: string, clock: Deps['clock']): Promise<boolean> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('allowance_rates'))`);
  return month > istMonth(clock.now());
}

/** Sets the amounts from a future month ('YYYY-MM-01') on, replacing any already saved for that month. */
export async function scheduleAllowance(
  tx: Tx,
  input: { month: string; amounts: Amounts; actorId: number; clock: Deps['clock'] },
): Promise<void> {
  if (!(await lockFutureMonth(tx, input.month, input.clock))) {
    const message = 'Choose next month or later. This month cannot be changed.';
    throw new AppError(400, 'INVALID', message, { fields: { month: message } });
  }
  await tx.query(
    `INSERT INTO allowance_rates (effective_month, food_paise, tea_paise, set_by, created_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (effective_month) DO UPDATE SET food_paise = EXCLUDED.food_paise, tea_paise = EXCLUDED.tea_paise,
       set_by = EXCLUDED.set_by, created_at = EXCLUDED.created_at`,
    [input.month, input.amounts.food, input.amounts.tea, input.actorId, input.clock.now()],
  );
}

/** Removes a change that has not started, and returns what it was. */
export async function cancelAllowance(tx: Tx, month: string, clock: Deps['clock']): Promise<Amounts> {
  if (!(await lockFutureMonth(tx, month, clock))) {
    throw conflict('ALREADY_STARTED', 'These amounts have already started, so they cannot be cancelled.');
  }
  const { rows } = await tx.query<Amounts>(
    `DELETE FROM allowance_rates WHERE effective_month = $1 RETURNING food_paise AS food, tea_paise AS tea`,
    [month],
  );
  if (!rows[0]) throw notFound('The scheduled change');
  return rows[0];
}

const walletEntries = (amounts: Amounts): Entry[] => [
  { account: 'food', category: 'food', amount: amounts.food },
  { account: 'tea', category: 'tea', amount: amounts.tea },
];
const outstandingEntries = (amounts: Amounts): Entry[] => [
  { account: 'outstanding', category: 'food', amount: amounts.food },
  { account: 'outstanding', category: 'tea', amount: amounts.tea },
];
const minus = (amounts: Amounts): Amounts => ({ food: -amounts.food, tea: -amounts.tea });

/**
 * Locks the employee's money until the transaction ends. If the month has changed, last month's
 * unused money lapses and the new allowance is credited first, so no payment can spend old money.
 *
 * `newJoinee` is what HR gave a new joinee. It replaces the month's amounts for the very first credit
 * only, and is not kept: later months use the amounts that apply to everyone.
 */
export async function lockAccount(tx: Tx, employeeId: number, now: Date, newJoinee?: Amounts): Promise<Account> {
  const locked = await tx.query<{ food: number; tea: number; wallet_month: string; credited_month: string | null }>(
    `SELECT food_paise AS food, tea_paise AS tea, wallet_month, credited_month
       FROM employee_accounts WHERE employee_id = $1 FOR UPDATE`,
    [employeeId],
  );
  const row = locked.rows[0];
  if (!row) throw notFound('Employee');

  // Read after the lock is held, so a change HR has just saved is seen.
  const person = await tx.query<{ is_active: boolean; is_sodexo: boolean; is_meeting: boolean }>(
    `SELECT u.is_active, e.is_sodexo, e.is_meeting FROM employees e JOIN users u ON u.id = e.user_id WHERE e.user_id = $1`,
    [employeeId],
  );
  const { is_active: isActive, is_sodexo: isSodexo, is_meeting: isMeeting } = person.rows[0]!;
  const account: Account = { employeeId, food: row.food, tea: row.tea, isActive, isMeeting };

  const month = istMonth(now);
  // This request began just before midnight on the 1st and waited until after it. Dating it in the old
  // month while spending the new month's money would leave both months unbalanced for ever.
  if (row.wallet_month > month) throw conflict('MONTH_CHANGED', 'A new month has just begun. Nothing was changed. Please try again.');
  if (row.wallet_month < month) {
    if (account.food + account.tea > 0) {
      await post(tx, account, { type: 'lapse', businessDate: monthEnd(row.wallet_month), now }, walletEntries(minus(account)));
    }
    await tx.query(`UPDATE employee_accounts SET wallet_month = $2 WHERE employee_id = $1`, [employeeId, month]);
  }
  if (isActive && !isMeeting && (row.credited_month === null || row.credited_month < month)) {
    // Waits for a change HR is saving at this moment, so everyone gets the same amounts for a month.
    await tx.query(`SELECT pg_advisory_xact_lock_shared(hashtext('allowance_rates'))`);
    const first = row.credited_month === null ? newJoinee : undefined;
    const amounts = first ?? (await allowanceFor(tx, month));
    await post(
      tx, account,
      { type: 'allowance', businessDate: istDate(now), allowanceMonth: month, note: first && 'New joinee credit', now },
      walletEntries(isSodexo ? { food: 0, tea: amounts.tea } : amounts),
    );
    await tx.query(`UPDATE employee_accounts SET credited_month = $2 WHERE employee_id = $1`, [employeeId, month]);
  }
  return account;
}

export interface ChargeInput {
  type: PaymentType;
  catererId: number;
  orderId: number;
  /** NULL when the system debits automatically. */
  actorId: number | null;
  amounts: Amounts;
  clientKey?: string;
  /** What the employee agreed to owe. NULL only for the 7 PM debit, which needs no agreement. */
  agreedOutstandingPaise: number | null;
  now: Date;
}

export async function charge(tx: Tx, account: Account, input: ChargeInput): Promise<{ transactionId: number; split: Split }> {
  const split = splitPayment(account, input.amounts);
  // A meeting account owes nothing personally, so there is nothing for its user to agree to.
  if (!account.isMeeting && input.agreedOutstandingPaise !== null && split.outstandingTotal > input.agreedOutstandingPaise) {
    throw conflict(
      'OUTSTANDING_CHANGED',
      `Your balance has changed. ${formatINR(split.outstandingTotal)} would now be added to your outstanding. Nothing was charged.`,
      { split },
    );
  }
  const transactionId = await post(
    tx, account,
    {
      type: input.type, catererId: input.catererId, orderId: input.orderId, actorId: input.actorId,
      clientKey: input.clientKey, businessDate: istDate(input.now), now: input.now,
    },
    [...walletEntries(minus(split.wallet)), ...outstandingEntries(split.outstanding)],
  );
  return { transactionId, split };
}

/** Puts an order's money back exactly where it came from. */
export async function refundOrder(
  tx: Tx,
  account: Account,
  input: { orderId: number; actorId: number; reason: string; now: Date },
): Promise<void> {
  const paid = await tx.query<{ account: Entry['account']; category: Category; amount: number; caterer_id: number; business_date: string }>(
    `SELECT l.account, l.category, l.amount_paise AS amount, t.caterer_id, t.business_date
       FROM transactions t JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.order_id = $1 AND t.employee_id = $2 AND t.type <> 'refund' ORDER BY l.id`,
    [input.orderId, account.employeeId],
  );
  const first = paid.rows[0];
  if (!first) throw notFound('The payment for this order');

  const today = istDate(input.now);
  await post(
    tx, account,
    { type: 'refund', catererId: first.caterer_id, orderId: input.orderId, actorId: input.actorId, note: input.reason, businessDate: today, now: input.now },
    paid.rows.map((row) => ({ account: row.account, category: row.category, amount: -row.amount })),
  );

  // Money from an earlier month has already lapsed. It comes off MMRC's bill, but can't be spent again.
  if (first.business_date < istMonth(input.now)) {
    const back = { food: 0, tea: 0 };
    for (const row of paid.rows) if (row.account !== 'outstanding') back[row.account] -= row.amount;
    if (back.food + back.tea > 0) {
      await post(
        tx, account,
        { type: 'lapse', businessDate: today, note: 'Refund of an order from an earlier month', now: input.now },
        walletEntries(minus(back)),
      );
    }
  }
}

/** The transaction already saved for this tap, if the same request has arrived before. */
export async function findByClientKey(db: Db, actorId: number, clientKey: string) {
  const { rows } = await db.query<{ id: number; type: TxnType; order_id: number | null; employee_id: number }>(
    `SELECT id, type, order_id, employee_id FROM transactions WHERE actor_id = $1 AND client_key = $2`,
    [actorId, clientKey],
  );
  return rows[0];
}

/** Records cash the caterer has collected from the employee. */
export async function collectOutstanding(
  tx: Tx,
  account: Account,
  input: { catererId: number; amountPaise: number; actorId: number; clientKey: string; now: Date },
): Promise<void> {
  const earlier = await findByClientKey(tx, input.actorId, input.clientKey);
  if (earlier) {
    const saved = await tx.query<{ amount: number }>(`SELECT -amount_paise AS amount FROM ledger_entries WHERE transaction_id = $1`, [earlier.id]);
    const amount = saved.rows[0]?.amount ?? 0;
    if (earlier.employee_id === account.employeeId && amount === input.amountPaise) return;
    throw conflict('KEY_REUSED', `Your earlier tap already recorded ${formatINR(amount)} as collected. Close this window and check what is still owed.`);
  }
  const { rows } = await tx.query<{ balance: number }>(
    `SELECT balance_paise AS balance FROM outstanding_balances WHERE employee_id = $1 AND caterer_id = $2`,
    [account.employeeId, input.catererId],
  );
  if (account.isMeeting) throw conflict('PAID_BY_MMRC', 'MMRC pays for meeting orders. Do not collect money for them.');
  const owed = Math.max(rows[0]?.balance ?? 0, 0);
  if (input.amountPaise > owed) {
    throw conflict('COLLECT_TOO_MUCH', `Only ${formatINR(owed)} is outstanding now. Nothing was recorded.`, { owedPaise: owed });
  }
  await post(
    tx, account,
    { type: 'collection', catererId: input.catererId, actorId: input.actorId, clientKey: input.clientKey, businessDate: istDate(input.now), now: input.now },
    [{ account: 'outstanding', category: null, amount: -input.amountPaise }],
  );
}
