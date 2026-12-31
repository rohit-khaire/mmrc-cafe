import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import request from 'supertest';
import { refillDueAccounts } from '../src/jobs/loop.ts';
import { makeAdmin, makeCaterer, makeEmployee, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

/*
 * One story over two months, with every total worked out by hand:
 *
 *   Asha (normal)  15 Jan  counter  Food ₹60, Tea ₹10            wallets 60 + 10
 *                  31 Jan  cabin    Poha × 2 = ₹50               wallet 50        cancelled on 1 Feb
 *   Ravi (Sodexo)  15 Jan  counter  Food ₹40, Tea ₹20            Tea wallet 20, outstanding 40
 *                  20 Jan  cabin    Poha ₹25 + Tea ₹10           cancelled the same day
 *   Asha            2 Feb  counter  Food ₹100                    wallet 100
 *   Ravi            2 Feb  collects ₹30 of the outstanding ₹40
 *
 * January payable:  Food 60 + 50 = 110, Tea 10 + 20 + 10 = 40, refund 10 → ₹140
 * February payable: Food 100, refund 50 → ₹50
 */
let t: TestApp;
let hr: ApiClient;
let catererId: number, asha: number, ravi: number;

beforeAll(async () => {
  t = await testApp('2027-01-15T06:00:00Z');
  const db = t.db.pool;
  catererId = await makeCaterer(db);
  asha = await makeEmployee(db, { name: 'Asha' });
  ravi = await makeEmployee(db, { name: '=1+1 Ravi', sodexo: true, department: 'IT' });
  await refillDueAccounts(t.deps);
  const caterer = async () => t.as(catererId);
  const token = (await (await caterer()).get('/caterer/qr')).body.payUrl.split('/pay/')[1];
  const scan = async (who: number, food: number, tea: number) =>
    (await t.as(who)).post(`/employee/pay/${token}`, { foodPaise: food, teaPaise: tea, agreedOutstandingPaise: 1e6, clientKey: randomUUID() }).expect(200);
  const order = async (who: number, lines: [string, number][], total: number) => {
    const menu = await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
    const { body } = await (await t.as(who)).post('/employee/orders', {
      catererId, items: lines.map(([name, quantity]) => ({ menuItemId: menu[name], quantity })), deliverTo: 'Desk',
      expectedTotalPaise: total, agreedOutstandingPaise: 1e6, clientKey: randomUUID(),
    }).expect(200);
    return body.orderId as number;
  };
  const cancel = async (id: number) => (await caterer()).post(`/caterer/orders/${id}/cancel`, { reason: 'Finished' }).expect(204);

  await scan(asha, 6000, 1000);
  await scan(ravi, 4000, 2000);
  t.clock.set('2027-01-20T06:00:00Z');
  await cancel(await order(ravi, [['Poha', 1], ['Tea', 1]], 3500));
  t.clock.set('2027-01-31T10:00:00Z');
  const late = await order(asha, [['Poha', 2]], 5000);
  t.clock.set('2027-02-01T04:00:00Z');
  await refillDueAccounts(t.deps);
  await cancel(late);
  t.clock.set('2027-02-02T06:00:00Z');
  await scan(asha, 10000, 0);
  await (await caterer()).post(`/caterer/outstanding/${ravi}/collect`, { amountPaise: 3000, clientKey: randomUUID() }).expect(204);
  hr = await t.as(await makeAdmin(db));
});
afterAll(() => t.db.close());

const JAN = 'from=2027-01-01&to=2027-01-31';
const FEB = 'from=2027-02-01&to=2027-02-28';
const report = async (name: string, query: string) => {
  const res = await hr.get(`/admin/reports/${name}?${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};

test('January payable is wallet spending minus refunds, without outstanding', async () => {
  const body = await report('payable', JAN);
  expect(body.totalPayablePaise).toBe(14000);
  expect(body.caterers).toHaveLength(1);
  expect(body.caterers[0]).toMatchObject({
    catererName: 'Metro Foods', foodPaise: 11000, teaPaise: 4000, foodRefundPaise: 0, teaRefundPaise: 1000, payablePaise: 14000, outstandingPaise: 4000,
  });
  expect(body.caterers[0].days).toEqual([
    { date: '2027-01-15', foodPaise: 6000, teaPaise: 3000, refundPaise: 0, meetingPaise: 0, payablePaise: 9000, outstandingPaise: 4000 },
    { date: '2027-01-20', foodPaise: 0, teaPaise: 1000, refundPaise: 1000, meetingPaise: 0, payablePaise: 0, outstandingPaise: 0 },
    { date: '2027-01-31', foodPaise: 5000, teaPaise: 0, refundPaise: 0, meetingPaise: 0, payablePaise: 5000, outstandingPaise: 0 },
  ]);
});

test('a January order cancelled in February comes off the February bill', async () => {
  const body = await report('payable', FEB);
  expect(body.caterers[0]).toMatchObject({ foodPaise: 10000, foodRefundPaise: 5000, payablePaise: 5000 });
});

test('the transactions behind a payable total add up to it', async () => {
  for (const period of [JAN, FEB]) {
    const { totalPayablePaise } = await report('payable', period);
    const { rows, total, totals } = await report('transactions', `${period}&catererId=${catererId}`);
    expect(rows).toHaveLength(total);
    const sum = rows.reduce((n: number, r: { foodPaise: number; teaPaise: number }) => n - r.foodPaise - r.teaPaise, 0);
    expect(sum).toBe(totalPayablePaise);
    expect(-totals.foodPaise - totals.teaPaise).toBe(totalPayablePaise);
  }
});

test('usage shows what each employee was given, used, lost and owes', async () => {
  const rows = await report('usage', JAN);
  expect(rows.map((r: { employee: { name: string } }) => r.employee.name)).toEqual(['=1+1 Ravi', 'Asha']);
  expect(rows[1]).toMatchObject({ creditedPaise: 160000, foodUsedPaise: 11000, teaUsedPaise: 1000, lapsedPaise: 148000, outstandingAddedPaise: 0 });
  expect(rows[0]).toMatchObject({ isSodexo: true, creditedPaise: 60000, foodUsedPaise: 0, teaUsedPaise: 2000, lapsedPaise: 58000, outstandingAddedPaise: 4000 });
});

test('every month: credited = consumed + lapsed + still in wallets', async () => {
  const rows = await report('summary', 'from=2027-01-01&to=2027-02-28');
  expect(rows).toEqual([
    { month: '2027-01-01', creditedPaise: 220000, consumedPaise: 14000, lapsedPaise: 206000, inWalletsPaise: 0, balanced: true },
    { month: '2027-02-01', creditedPaise: 220000, consumedPaise: 5000, lapsedPaise: 5000, inWalletsPaise: 210000, balanced: true },
  ]);
});

test('outstanding shows what was added and collected in the period, and what is owed now', async () => {
  expect(await report('outstanding', JAN)).toMatchObject([{ addedPaise: 4000, collectedPaise: 0, owedNowPaise: 1000 }]);
  expect(await report('outstanding', FEB)).toMatchObject([{ addedPaise: 0, collectedPaise: 3000, owedNowPaise: 1000 }]);
});

test('transactions can be filtered by employee, department, category and type', async () => {
  const count = async (filter: string) => (await report('transactions', `${JAN}&${filter}`)).total;
  expect(await count(`employeeId=${asha}`)).toBe(4); // allowance, counter, order, lapse
  expect(await count('department=IT')).toBe(5); // allowance, counter, order, refund, lapse
  expect(await count('type=refund')).toBe(1);
  expect(await count('type=counter&category=tea')).toBe(2);
  expect((await hr.get('/admin/departments')).body).toEqual(['Finance', 'IT']);
});

test('a wrong period is refused', async () => {
  for (const period of ['from=2027-02-01&to=2027-01-01', 'from=2027-02-30&to=2027-03-01', 'from=x&to=y', 'from=2020-01-01&to=2027-01-01']) {
    expect((await hr.get(`/admin/reports/payable?${period}`)).status, period).toBe(400);
  }
});

const download = async (name: string, query: string) => {
  const res = await request(t.app).get(`/api/admin/reports/${name}.xlsx?${query}`).set('Cookie', hr.cookie).buffer(true)
    .parse((stream, done) => {
      const parts: Buffer[] = [];
      stream.on('data', (part: Buffer) => parts.push(part));
      stream.on('end', () => done(null, Buffer.concat(parts)));
    });
  expect(res.status).toBe(200);
  expect(res.headers['content-disposition']).toContain(`${name}`);
  return readSheet(res.body);
};

test('the Excel file has the same totals as the screen, as real numbers', async () => {
  const rows = await download('payable', JAN);
  expect(rows.at(-1)).toEqual(['Total', null, 110, 40, 10, 0, 140, 40]);
  for (const name of ['usage', 'summary', 'outstanding', 'transactions']) expect((await download(name, JAN)).length, name).toBeGreaterThan(4);
});

test('a name that looks like a formula stays text in Excel', async () => {
  expect((await download('usage', JAN)).flat()).toContain('=1+1 Ravi');
});

test('the balance check can be read and run again', async () => {
  expect((await hr.get('/admin/reports/balance-check')).body).toBeNull();
  expect((await hr.post('/admin/reports/balance-check')).body).toMatchObject({ accountsChecked: 2, mismatches: 0 });
  expect((await hr.get('/admin/reports/balance-check')).body).toMatchObject({ mismatches: 0 });
});

// Last in the file: it adds a second caterer's sale, which would change the totals above.
test('the usage "Payable by MMRC" total equals the caterer payable total', async () => {
  const second = await makeCaterer(t.db.pool, 'Second Foods');
  const token = (await (await t.as(second)).get('/caterer/qr')).body.payUrl.split('/pay/')[1];
  await (await t.as(asha)).post(`/employee/pay/${token}`, { foodPaise: 2000, teaPaise: 500, agreedOutstandingPaise: 1e6, clientKey: randomUUID() }).expect(200);

  for (const query of [JAN, FEB, `${FEB}&catererId=${second}`]) {
    const { totalPayablePaise } = await report('payable', query);
    const usage = await download('usage', query);
    const column = usage.find((row) => row.includes('Payable by MMRC (₹)'))!.indexOf('Payable by MMRC (₹)');
    expect(usage.at(-1)![column], query).toBe(totalPayablePaise / 100);
  }
});
