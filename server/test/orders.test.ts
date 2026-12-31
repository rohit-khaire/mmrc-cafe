import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { balances, makeCaterer, makeEmployee, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let catererId: number, ashaId: number;
let caterer: ApiClient, asha: ApiClient;
let menu: Record<string, number>;
let token: string;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  catererId = await makeCaterer(t.db.pool);
  ashaId = await makeEmployee(t.db.pool);
  caterer = await t.as(catererId);
  asha = await t.as(ashaId);
  menu = await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
  token = (await caterer.get('/caterer/qr')).body.payUrl.split('/pay/')[1];
});
afterEach(async () => {
  expect((await runBalanceCheck(t.db.pool, t.clock.now())).mismatches).toBe(0);
});

const cart = (over: object = {}) => ({
  catererId, items: [{ menuItemId: menu.Poha, quantity: 2 }, { menuItemId: menu.Tea, quantity: 1 }],
  deliverTo: 'Cabin 4', expectedTotalPaise: 6000, agreedOutstandingPaise: 0, clientKey: randomUUID(), ...over,
});
const scan = (food: number, tea: number, over: object = {}) =>
  asha.post(`/employee/pay/${token}`, { foodPaise: food, teaPaise: tea, agreedOutstandingPaise: 0, clientKey: randomUUID(), ...over });
const order = async (over: object = {}) => (await asha.post('/employee/orders', cart(over)).expect(200)).body.orderId as number;

describe('cabin orders', () => {
  test('Food and Tea are charged to their own wallets', async () => {
    const res = await asha.post('/employee/orders', cart());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ foodPaise: 5000, teaPaise: 1000, catererName: 'Metro Foods', split: { outstandingTotal: 0 } });
    expect(await balances(t.db.pool, ashaId)).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
    expect((await caterer.get('/caterer/orders')).body).toMatchObject([{
      status: 'placed', deliverTo: 'Cabin 4', employee: { name: 'Asha Patil', department: 'Finance' },
      items: [{ name: 'Poha', quantity: 2 }, { name: 'Tea', quantity: 1 }],
    }]);
    expect((await asha.get('/employee/wallet')).body).toEqual({
      foodPaise: 95000, teaPaise: 59000, isSodexo: false, isMeeting: false, outstandingPaise: 0, lastDeliverTo: 'Cabin 4',
    });
  });

  test('tapping Pay ten times charges once and gives the same order', async () => {
    const body = cart();
    const all = await Promise.all(Array.from({ length: 10 }, () => asha.post('/employee/orders', body)));
    expect(new Set(all.map((res) => res.status))).toEqual(new Set([200]));
    expect(new Set(all.map((res) => JSON.stringify(res.body))).size).toBe(1);
    expect((await balances(t.db.pool, ashaId)).food).toBe(95000);
  });

  test('a repeated tap still gets its result after the café has closed', async () => {
    const body = cart();
    const first = await asha.post('/employee/orders', body).expect(200);
    await caterer.put('/caterer/today', { open: false, items: [] }).expect(200);
    expect((await asha.post('/employee/orders', body)).body).toEqual(first.body);
  });

  test('a one-time key cannot be used for a different amount', async () => {
    const body = cart();
    await asha.post('/employee/orders', body).expect(200);
    const res = await asha.post('/employee/orders', { ...body, items: [{ menuItemId: menu.Tea, quantity: 1 }], expectedTotalPaise: 1000 });
    expect(res.body.code).toBe('KEY_REUSED');
  });

  test('an item that is no longer on the menu is named, and nothing is charged', async () => {
    const { items } = (await caterer.get('/caterer/today')).body;
    const tea = items.find((i: { name: string }) => i.name === 'Tea');
    await caterer.put('/caterer/today', { open: true, items: [{ itemId: tea.itemId, meal: 'all_day' }] });
    const res = await asha.post('/employee/orders', cart());
    expect([res.status, res.body.code]).toEqual([409, 'ITEM_UNAVAILABLE']);
    expect(res.body.message).toContain('Poha');
    expect((await balances(t.db.pool, ashaId)).outstanding).toBe(0);
    expect((await asha.get('/employee/orders')).body).toEqual([]);
  });

  test('ordering from a closed café, or from yesterday’s menu, is refused', async () => {
    t.clock.set('2027-01-15T18:31:00Z');
    expect((await asha.post('/employee/orders', cart())).body.code).toBe('CAFE_CLOSED');
    t.clock.set('2027-01-15T06:00:00Z');
    await caterer.put('/caterer/today', { open: false, items: [] });
    expect((await asha.post('/employee/orders', cart())).body.code).toBe('CAFE_CLOSED');
  });

  test('a total that differs from the one shown is refused', async () => {
    expect((await asha.post('/employee/orders', cart({ expectedTotalPaise: 5900 }))).body.code).toBe('TOTAL_CHANGED');
  });

  test('outstanding must be agreed to first', async () => {
    await scan(98000, 0).expect(200);
    const refused = await asha.post('/employee/orders', cart());
    expect([refused.body.code, refused.body.details.split.outstandingTotal]).toEqual(['OUTSTANDING_CHANGED', 3000]);
    await order({ agreedOutstandingPaise: 3000 });
    expect(await balances(t.db.pool, ashaId)).toEqual({ food: 0, tea: 59000, outstanding: 3000 });
  });
});

describe('delivery', () => {
  test('goes from placed to out for delivery to delivered, by either side', async () => {
    const id = await order();
    expect((await asha.post(`/employee/orders/${id}/delivered`)).body.code).toBe('WRONG_STATUS');
    await caterer.post(`/caterer/orders/${id}/dispatch`).expect(204);
    expect((await asha.get('/employee/orders')).body[0].status).toBe('out_for_delivery');
    await asha.post(`/employee/orders/${id}/delivered`).expect(204);
    expect((await caterer.get('/caterer/orders')).body).toEqual([]);
    const second = await order();
    await caterer.post(`/caterer/orders/${second}/dispatch`).expect(204);
    await caterer.post(`/caterer/orders/${second}/delivered`).expect(204);
    await scan(6000, 1000);
    expect((await caterer.get('/caterer/counter')).body).toHaveLength(1);
    expect((await caterer.get('/caterer/orders?view=done')).body).toHaveLength(2);
  });

  test('both sides see who marked it delivered, and older orders say neither', async () => {
    const seen = async (id: number) => {
      const mine = (await asha.get('/employee/orders')).body as { id: number; deliveredByRole: string | null }[];
      const theirs = (await caterer.get('/caterer/orders?view=done')).body as typeof mine;
      return [mine, theirs].map((list) => list.find((o) => o.id === id)?.deliveredByRole);
    };
    const first = await order();
    await caterer.post(`/caterer/orders/${first}/dispatch`).expect(204);
    expect((await asha.get('/employee/orders')).body[0].deliveredByRole).toBeNull();
    await asha.post(`/employee/orders/${first}/delivered`).expect(204);
    expect(await seen(first)).toEqual(['employee', 'employee']);
    // A second tap from the other side does not change who did it.
    expect((await caterer.post(`/caterer/orders/${first}/delivered`)).body.code).toBe('WRONG_STATUS');
    expect(await seen(first)).toEqual(['employee', 'employee']);

    const second = await order();
    await caterer.post(`/caterer/orders/${second}/dispatch`).expect(204);
    await caterer.post(`/caterer/orders/${second}/delivered`).expect(204);
    expect(await seen(second)).toEqual(['caterer', 'caterer']);

    await t.db.pool.query(`UPDATE orders SET delivered_by_role = NULL WHERE id = $1`, [second]);
    expect(await seen(second)).toEqual([null, null]);
  });

  test('cancelling needs a reason and refunds exactly', async () => {
    const id = await order();
    expect((await caterer.post(`/caterer/orders/${id}/cancel`, {})).status).toBe(400);
    await caterer.post(`/caterer/orders/${id}/cancel`, { reason: 'Poha finished' }).expect(204);
    expect(await balances(t.db.pool, ashaId)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
    expect((await asha.get('/employee/orders')).body[0]).toMatchObject({ status: 'cancelled', cancelReason: 'Poha finished' });
    expect((await caterer.post(`/caterer/orders/${id}/cancel`, { reason: 'again' })).body.code).toBe('WRONG_STATUS');
  });

  test('a delivered order cannot be cancelled', async () => {
    const id = await order();
    await caterer.post(`/caterer/orders/${id}/dispatch`);
    await caterer.post(`/caterer/orders/${id}/delivered`);
    expect((await caterer.post(`/caterer/orders/${id}/cancel`, { reason: 'x' })).body.code).toBe('WRONG_STATUS');
  });

  test('when Delivered and Cancel arrive together, only one wins', async () => {
    const id = await order();
    await caterer.post(`/caterer/orders/${id}/dispatch`);
    const [delivered, cancelled] = await Promise.all([
      asha.post(`/employee/orders/${id}/delivered`),
      caterer.post(`/caterer/orders/${id}/cancel`, { reason: 'x' }),
    ]);
    expect([delivered.status, cancelled.status].sort()).toEqual([204, 409]);
    expect((await balances(t.db.pool, ashaId)).food).toBe(cancelled.status === 204 ? 100000 : 95000);
  });
});

describe('Scan & Pay', () => {
  test('Food, Tea or both are paid from the right wallets, even with no menu open', async () => {
    await caterer.put('/caterer/today', { open: false, items: [] });
    expect((await asha.get(`/employee/pay/${token}`)).body).toEqual({ catererId, catererName: 'Metro Foods' });
    const res = await scan(6000, 1000);
    expect(res.body).toMatchObject({ foodPaise: 6000, teaPaise: 1000, employee: { name: 'Asha Patil', department: 'Finance' } });
    expect(await balances(t.db.pool, ashaId)).toEqual({ food: 94000, tea: 59000, outstanding: 0 });
    expect((await caterer.get('/caterer/orders?view=done')).body).toEqual([]);
    expect((await caterer.get('/caterer/counter')).body).toMatchObject([{ source: 'counter', foodPaise: 6000, teaPaise: 1000 }]);
  });

  test('a counter payment is final: it cannot be cancelled', async () => {
    const { body } = await scan(50000, 0);
    const res = await caterer.post(`/caterer/orders/${body.orderId}/cancel`, { reason: 'typed 500 instead of 50' });
    expect([res.status, res.body.code]).toEqual([409, 'PAYMENT_FINAL']);
    expect((await balances(t.db.pool, ashaId)).food).toBe(50000);
  });

  test('odd amounts are refused', async () => {
    expect((await scan(0, 0)).status).toBe(400);
    expect((await scan(-100, 200)).status).toBe(400);
    expect((await scan(10.5, 0)).status).toBe(400);
    expect((await scan(1000001, 0)).status).toBe(400);
  });

  test('an unknown code or a deleted vendor’s code is refused', async () => {
    expect((await asha.get('/employee/pay/nope')).status).toBe(404);
    await t.db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [catererId]);
    expect((await scan(1000, 0)).status).toBe(404);
  });
});

test('after a lost connection, the receipt can be looked up by its one-time key, by its owner only', async () => {
  const clientKey = randomUUID();
  expect((await asha.get(`/employee/receipts/${clientKey}`)).status).toBe(404);
  const paid = await scan(5000, 0, { clientKey }).expect(200);
  expect((await asha.get(`/employee/receipts/${clientKey}`)).body).toEqual(paid.body);
  const ravi = await t.as(await makeEmployee(t.db.pool, { name: 'Ravi' }));
  expect((await ravi.get(`/employee/receipts/${clientKey}`)).status).toBe(404);
  expect((await asha.get('/employee/receipts/not-a-key')).status).toBe(404);
});

describe('outstanding and history', () => {
  test('the caterer sees who owes what and marks part of it as collected', async () => {
    await scan(103000, 0, { agreedOutstandingPaise: 3000 }).expect(200);
    const row = { employee: { id: ashaId, name: 'Asha Patil', designation: 'Manager', department: 'Finance' }, balancePaise: 3000, isActive: true };
    expect((await caterer.get('/caterer/outstanding')).body).toEqual([row]);
    const collect = { amountPaise: 1000, clientKey: randomUUID() };
    await Promise.all([1, 2, 3].map(() => caterer.post(`/caterer/outstanding/${ashaId}/collect`, collect).expect(204)));
    expect((await caterer.get('/caterer/outstanding')).body[0].balancePaise).toBe(2000);
    await caterer.post(`/caterer/outstanding/${ashaId}/collect`, { amountPaise: 2000, clientKey: randomUUID() }).expect(204);
    expect((await caterer.get('/caterer/outstanding')).body).toEqual([]);
  });

  test('history lists every transaction, newest first, in pages', async () => {
    await order();
    await scan(103000, 0, { agreedOutstandingPaise: 8000 }).expect(200);
    const mine = (await asha.get('/employee/history')).body.rows;
    expect(mine.map((r: { type: string }) => r.type)).toEqual(['counter', 'order', 'allowance']);
    expect(mine[0]).toMatchObject({ foodPaise: -95000, outstandingFoodPaise: 8000, catererName: 'Metro Foods' });
    expect(mine[1]).toMatchObject({ foodPaise: -5000, teaPaise: -1000, items: 'Poha × 2, Tea × 1' });
    const older = (await asha.get(`/employee/history?before=${mine[0].id}`)).body.rows;
    expect(older.map((r: { type: string }) => r.type)).toEqual(['order', 'allowance']);
    const theirs = (await caterer.get('/caterer/history?q=asha')).body.rows;
    expect(theirs.map((r: { type: string }) => r.type)).toEqual(['counter', 'order']);
    expect((await caterer.get('/caterer/history?q=nobody')).body.rows).toEqual([]);
  });
});

describe('privacy', () => {
  test('nobody can act on someone else’s order', async () => {
    const id = await order();
    await caterer.post(`/caterer/orders/${id}/dispatch`);
    const ravi = await t.as(await makeEmployee(t.db.pool, { name: 'Ravi' }));
    const other = await t.as(await makeCaterer(t.db.pool, 'Other'));
    expect((await ravi.post(`/employee/orders/${id}/delivered`)).status).toBe(404);
    expect((await ravi.get('/employee/orders')).body).toEqual([]);
    await ravi.get('/employee/wallet').expect(200); // credits this month's allowance
    expect((await ravi.get('/employee/history')).body.rows.map((r: { type: string }) => r.type)).toEqual(['allowance']);
    for (const action of ['dispatch', 'delivered', 'cancel']) {
      expect((await other.post(`/caterer/orders/${id}/${action}`, { reason: 'x' })).status, action).toBe(404);
    }
    expect((await other.get('/caterer/history')).body.rows).toEqual([]);
  });
});
