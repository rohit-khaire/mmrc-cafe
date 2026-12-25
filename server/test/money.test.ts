import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Amounts } from '@mmrc/shared';
import { withTx } from '../src/db.ts';
import { charge, collectOutstanding, lockAccount, refundOrder } from '../src/money/accounts.ts';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { balances, makeCaterer, makeEmployee, testDb, type TestDb } from './helpers.ts';

let db: TestDb;
let caterer: number;
beforeAll(async () => void (db = await testDb()));
afterAll(() => db.close());
beforeEach(async () => {
  await db.reset();
  caterer = await makeCaterer(db.pool);
});

const JAN_15 = new Date('2027-01-15T06:00:00Z');
const JAN_31 = new Date('2027-01-31T10:00:00Z');
const FEB_1 = new Date('2027-01-31T18:30:00Z'); // 1 February, 00:00 in India

const open = (id: number, now = JAN_15) => withTx(db.pool, (tx) => lockAccount(tx, id, now));

async function pay(id: number, amounts: Partial<Amounts>, options: { agreed?: number | null; now?: Date } = {}) {
  const now = options.now ?? JAN_15;
  const full = { food: 0, tea: 0, ...amounts };
  return withTx(db.pool, async (tx) => {
    const account = await lockAccount(tx, id, now);
    const { rows } = await tx.query(
      `INSERT INTO orders (caterer_id, employee_id, source, status, food_paise, tea_paise, placed_at)
       VALUES ($1, $2, 'cabin', 'placed', $3, $4, $5) RETURNING id`,
      [caterer, id, full.food, full.tea, now],
    );
    const orderId = rows[0].id as number;
    const result = await charge(tx, account, {
      type: 'order', catererId: caterer, orderId, actorId: id, amounts: full,
      clientKey: randomUUID(), agreedOutstandingPaise: options.agreed === undefined ? 1e9 : options.agreed, now,
    });
    return { orderId, ...result };
  });
}
const refund = (id: number, orderId: number, now = JAN_15) =>
  withTx(db.pool, async (tx) => refundOrder(tx, await lockAccount(tx, id, now), { orderId, actorId: caterer, reason: 'Sold out', now }));
const collect = (id: number, amountPaise: number, clientKey = randomUUID()) =>
  withTx(db.pool, async (tx) =>
    collectOutstanding(tx, await lockAccount(tx, id, JAN_15), { catererId: caterer, amountPaise, actorId: caterer, clientKey, now: JAN_15 }));
const ledger = async (id: number) =>
  (await db.pool.query(
    `SELECT t.type, l.account, l.amount_paise AS amount, l.business_date AS date
       FROM ledger_entries l JOIN transactions t ON t.id = l.transaction_id WHERE l.employee_id = $1 ORDER BY l.id`, [id])).rows;

// Whatever a test did, the stored balances must still equal the ledger.
let expectMismatches = 0;
afterEach(async () => {
  expect((await runBalanceCheck(db.pool, JAN_15)).mismatches).toBe(expectMismatches);
  expectMismatches = 0;
});

describe('allowance', () => {
  test('a normal employee joining mid-month gets the full ₹1000 and ₹600', async () => {
    const id = await makeEmployee(db.pool);
    await open(id);
    expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
  });

  test('a Sodexo employee gets only ₹600 for Tea', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await open(id);
    expect(await balances(db.pool, id)).toEqual({ food: 0, tea: 60000, outstanding: 0 });
  });

  test('unused money lapses on the 1st and is not carried forward', async () => {
    const id = await makeEmployee(db.pool);
    await pay(id, { food: 70000 });
    await open(id, FEB_1);
    await open(id, FEB_1);
    expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
    expect((await ledger(id)).slice(3)).toEqual([
      { type: 'lapse', account: 'food', amount: -30000, date: '2027-01-31' },
      { type: 'lapse', account: 'tea', amount: -60000, date: '2027-01-31' },
      { type: 'allowance', account: 'food', amount: 100000, date: '2027-02-01' },
      { type: 'allowance', account: 'tea', amount: 60000, date: '2027-02-01' },
    ]);
  });

  test('the first payment on the 1st uses the new month even if no job has run', async () => {
    const id = await makeEmployee(db.pool);
    await pay(id, { food: 100000 }, { now: JAN_31 });
    const { split } = await pay(id, { food: 5000 }, { now: FEB_1, agreed: 0 });
    expect(split.wallet.food).toBe(5000);
    expect((await balances(db.pool, id)).food).toBe(95000);
  });

  test('outstanding does not lapse', async () => {
    const id = await makeEmployee(db.pool);
    await pay(id, { food: 105000 });
    await open(id, FEB_1);
    expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 5000 });
  });

  test('an inactive employee lapses without a refill, and gets one refill on return', async () => {
    const id = await makeEmployee(db.pool);
    await open(id);
    await db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [id]);
    await open(id, FEB_1);
    expect(await balances(db.pool, id)).toEqual({ food: 0, tea: 0, outstanding: 0 });
    await db.pool.query(`UPDATE users SET is_active = true WHERE id = $1`, [id]);
    await open(id, FEB_1);
    await open(id, FEB_1);
    expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
  });
});

describe('paying', () => {
  test('40 payments at once spend ₹1000 once and owe the rest', async () => {
    const id = await makeEmployee(db.pool);
    await Promise.all(Array.from({ length: 40 }, () => pay(id, { food: 5000 })));
    expect(await balances(db.pool, id)).toEqual({ food: 0, tea: 60000, outstanding: 100000 });
  });

  test('more outstanding than the employee agreed to changes nothing', async () => {
    const id = await makeEmployee(db.pool);
    await pay(id, { food: 98000 });
    await expect(pay(id, { food: 5000 }, { agreed: 2999 })).rejects.toMatchObject({
      status: 409, code: 'OUTSTANDING_CHANGED', details: { split: { outstandingTotal: 3000 } },
    });
    expect(await balances(db.pool, id)).toEqual({ food: 2000, tea: 60000, outstanding: 0 });
    expect((await db.pool.query(`SELECT count(*) AS n FROM orders`)).rows[0].n).toBe(1);
  });

  test('the automatic debit needs no agreement', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await pay(id, { food: 5000 }, { agreed: null });
    expect(await balances(db.pool, id)).toEqual({ food: 0, tea: 60000, outstanding: 5000 });
  });
});

describe('refunds', () => {
  test('each part goes back where it came from', async () => {
    const id = await makeEmployee(db.pool);
    await pay(id, { food: 97000 });
    const { orderId } = await pay(id, { food: 5000, tea: 1000 });
    expect(await balances(db.pool, id)).toEqual({ food: 0, tea: 59000, outstanding: 2000 });
    await refund(id, orderId);
    expect(await balances(db.pool, id)).toEqual({ food: 3000, tea: 60000, outstanding: 0 });
  });

  test('an order cannot be refunded twice', async () => {
    const id = await makeEmployee(db.pool);
    const { orderId } = await pay(id, { food: 5000 });
    await refund(id, orderId);
    await expect(refund(id, orderId)).rejects.toThrow();
    expect((await balances(db.pool, id)).food).toBe(100000);
  });

  test("last month's refund lapses instead of topping up the new wallet", async () => {
    const id = await makeEmployee(db.pool);
    const { orderId } = await pay(id, { food: 5000 }, { now: JAN_31 });
    await refund(id, orderId, FEB_1);
    expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
    expect((await ledger(id)).slice(-2)).toEqual([
      { type: 'refund', account: 'food', amount: 5000, date: '2027-02-01' },
      { type: 'lapse', account: 'food', amount: -5000, date: '2027-02-01' },
    ]);
  });

  test('a refund after collection becomes a credit that the next purchase uses', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    const { orderId } = await pay(id, { food: 5000 });
    await collect(id, 5000);
    await refund(id, orderId);
    expect((await balances(db.pool, id)).outstanding).toBe(-5000);
    await pay(id, { food: 7000 });
    expect((await balances(db.pool, id)).outstanding).toBe(2000);
  });
});

test('a payment that began in the old month and waited past midnight is refused, so no month is left unbalanced', async () => {
  const id = await makeEmployee(db.pool);
  await open(id, FEB_1);
  const justBefore = new Date(FEB_1.getTime() - 50);
  await expect(pay(id, { food: 5000 }, { now: justBefore })).rejects.toMatchObject({ code: 'MONTH_CHANGED' });
  expect(await balances(db.pool, id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
});

describe('collecting', () => {
  test('a purchase made at the same moment stays outstanding', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await pay(id, { food: 5000 });
    await Promise.all([collect(id, 5000), pay(id, { food: 3000 })]);
    expect((await balances(db.pool, id)).outstanding).toBe(3000);
  });

  test('tapping twice collects once', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await pay(id, { food: 9000 });
    const key = randomUUID();
    await Promise.all([collect(id, 4000, key), collect(id, 4000, key)]);
    expect((await balances(db.pool, id)).outstanding).toBe(5000);
  });

  test('tapping again with another amount is refused, not silently ignored', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await pay(id, { food: 9000 });
    const key = randomUUID();
    await collect(id, 4000, key);
    await expect(collect(id, 5000, key)).rejects.toMatchObject({ code: 'KEY_REUSED', message: expect.stringContaining('₹40') });
    expect((await balances(db.pool, id)).outstanding).toBe(5000);
  });

  test('more than is owed is refused', async () => {
    const id = await makeEmployee(db.pool, { sodexo: true });
    await pay(id, { food: 5000 });
    await expect(collect(id, 5001)).rejects.toMatchObject({ code: 'COLLECT_TOO_MUCH' });
  });
});

test('the balance check reports a balance that was changed behind the ledger', async () => {
  const id = await makeEmployee(db.pool);
  await open(id);
  await db.pool.query(`UPDATE employee_accounts SET food_paise = food_paise + 100 WHERE employee_id = $1`, [id]);
  expectMismatches = 1;
});
