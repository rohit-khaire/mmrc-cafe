import { istDate, type Amounts, type Category, type OrderSource, type PaymentResult, type Split } from '@mmrc/shared';
import type { Db, Tx } from '../db.ts';
import { AppError, conflict } from '../errors.ts';
import { charge, type Account, type PaymentType } from '../money/accounts.ts';

export interface PricedLine {
  itemId: number;
  name: string;
  category: Category;
  unitPricePaise: number;
  quantity: number;
}

export function addUp(lines: Pick<PricedLine, 'category' | 'unitPricePaise' | 'quantity'>[]): Amounts {
  const sum = { food: 0, tea: 0 };
  for (const line of lines) sum[line.category] += line.unitPricePaise * line.quantity;
  return sum;
}

/** Looks up names and prices on today's open menu. The browser's own prices are never trusted. */
export async function priceLines(
  tx: Tx, catererId: number, lines: { menuItemId: number; quantity: number }[], now: Date,
): Promise<PricedLine[]> {
  const menu = await tx.query<{ id: number }>(
    `SELECT m.id FROM daily_menus m JOIN users u ON u.id = m.caterer_id
      WHERE m.caterer_id = $1 AND m.menu_date = $2 AND m.is_open AND u.is_active`, [catererId, istDate(now)]);
  if (!menu.rows[0]) throw conflict('CAFE_CLOSED', 'The café is closed right now. Nothing was charged.');
  const { rows } = await tx.query<Omit<PricedLine, 'quantity'> & { id: number; is_available: boolean }>(
    `SELECT id, item_id AS "itemId", name, category, price_paise AS "unitPricePaise", is_available
       FROM daily_menu_items WHERE daily_menu_id = $1 AND id = ANY($2)`, [menu.rows[0].id, lines.map((line) => line.menuItemId)]);
  const missing: string[] = [];
  const priced = lines.map(({ menuItemId, quantity }): PricedLine => {
    const item = rows.find((row) => row.id === menuItemId);
    if (!item?.is_available) missing.push(item?.name ?? 'An item');
    return { itemId: item?.itemId ?? 0, name: item?.name ?? '', category: item?.category ?? 'food', unitPricePaise: item?.unitPricePaise ?? 0, quantity };
  });
  if (missing.length > 0) {
    throw conflict('ITEM_UNAVAILABLE', `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} no longer on today's menu. Nothing was charged.`, { names: missing });
  }
  return priced;
}

export interface PaidOrderInput {
  type: PaymentType;
  source: OrderSource;
  catererId: number;
  actorId: number | null;
  amounts: Amounts;
  lines?: PricedLine[];
  deliverTo?: string;
  meetingName?: string;
  clientKey?: string;
  agreedOutstandingPaise: number | null;
  now: Date;
}

/** Saves the order and takes the money, together. The employee's account must already be locked. */
export async function createPaidOrder(
  tx: Tx, account: Account, input: PaidOrderInput,
): Promise<{ orderId: number; transactionId: number; split: Split }> {
  const meetingName = account.isMeeting ? input.meetingName || null : null;
  // Only the 7 PM debit may go without a name: nobody is there to type one.
  if (account.isMeeting && !meetingName && input.type !== 'auto_debit') {
    const message = 'Enter the meeting name. Nothing was charged.';
    throw new AppError(400, 'MEETING_NAME', message, { fields: { meetingName: message } });
  }
  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO orders (caterer_id, employee_id, source, status, food_paise, tea_paise, deliver_to, placed_at, meeting_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      input.catererId, account.employeeId, input.source, input.source === 'cabin' ? 'placed' : 'completed',
      input.amounts.food, input.amounts.tea, input.deliverTo ?? null, input.now, meetingName,
    ],
  );
  const orderId = rows[0]!.id;
  for (const line of input.lines ?? []) {
    await tx.query(
      `INSERT INTO order_items (order_id, item_id, name, category, unit_price_paise, quantity) VALUES ($1, $2, $3, $4, $5, $6)`,
      [orderId, line.itemId, line.name, line.category, line.unitPricePaise, line.quantity],
    );
  }
  return { orderId, ...(await charge(tx, account, { ...input, orderId })) };
}

/** The receipt, read back from the ledger. A repeated tap gets exactly the same one. */
export async function readReceipt(db: Db, transactionId: number): Promise<PaymentResult> {
  const { rows } = await db.query(
    `SELECT o.id AS "orderId", o.food_paise AS food, o.tea_paise AS tea, t.created_at AS "paidAt", c.business_name AS "catererName",
            e.user_id AS "employeeId", e.name, e.designation, e.department,
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category = 'food'), 0) AS "owedFood",
            coalesce(sum(l.amount_paise) FILTER (WHERE l.account = 'outstanding' AND l.category = 'tea'), 0) AS "owedTea"
       FROM transactions t
       JOIN orders o ON o.id = t.order_id
       JOIN caterers c ON c.user_id = t.caterer_id
       JOIN employees e ON e.user_id = t.employee_id
       JOIN ledger_entries l ON l.transaction_id = t.id
      WHERE t.id = $1 GROUP BY o.id, t.id, c.user_id, e.user_id`, [transactionId]);
  const row = rows[0]!;
  return {
    orderId: row.orderId, transactionId, foodPaise: row.food, teaPaise: row.tea,
    split: {
      wallet: { food: row.food - row.owedFood, tea: row.tea - row.owedTea },
      outstanding: { food: row.owedFood, tea: row.owedTea },
      outstandingTotal: row.owedFood + row.owedTea,
    },
    paidAt: row.paidAt.toISOString(), catererName: row.catererName,
    employee: { id: row.employeeId, name: row.name, designation: row.designation, department: row.department },
  };
}
