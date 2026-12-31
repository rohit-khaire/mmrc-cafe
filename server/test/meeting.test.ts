import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { refillDueAccounts } from '../src/jobs/loop.ts';
import { settleDueRequests } from '../src/orders/paymentRequests.ts';
import { balances, makeAdmin, makeCaterer, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient, md: ApiClient, caterer: ApiClient;
let catererId: number, mdId: number;
let menu: Record<string, number>;
const JAN = 'from=2027-01-01&to=2027-01-31';

beforeAll(async () => {
  t = await testApp('2027-01-15T06:00:00Z');
  hr = await t.as(await makeAdmin(t.db.pool));
  const res = await hr.post('/admin/employees', {
    name: 'MD Office Meetings', employeeCode: 'MTG-MD', designation: 'Meeting account', department: 'Administration',
    email: 'md.meetings@example.com', username: 'md.meetings', password: 'example123', isSodexo: false, isMeeting: true,
  }).expect(200);
  mdId = res.body.id;
  md = await t.as(mdId);
  catererId = await makeCaterer(t.db.pool);
  caterer = await t.as(catererId);
  menu = await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
});
afterAll(() => t.db.close());

const cart = (meetingName?: string) => ({
  catererId, items: [{ menuItemId: menu.Poha, quantity: 4 }, { menuItemId: menu.Tea, quantity: 4 }], deliverTo: 'Board room',
  expectedTotalPaise: 14000, agreedOutstandingPaise: 0, clientKey: randomUUID(), meetingName,
});
const get = async (path: string) => (await hr.get(path).expect(200)).body;

test('a meeting account gets no wallet money, even from the monthly job', async () => {
  await refillDueAccounts(t.deps);
  await md.get('/employee/wallet').expect(200);
  expect(await balances(t.db.pool, mdId)).toEqual({ food: 0, tea: 0, outstanding: 0 });
});

test('an order needs a meeting name, and MMRC pays for it', async () => {
  await md.post('/employee/orders', cart('   ')).expect(400);
  expect((await balances(t.db.pool, mdId)).outstanding).toBe(0);
  const { orderId } = (await md.post('/employee/orders', cart('Board review')).expect(200)).body;

  expect((await get(`/admin/reports/payable?${JAN}`)).caterers[0]).toMatchObject({ meetingPaise: 14000, payablePaise: 14000, outstandingPaise: 0 });
  expect(await get(`/admin/reports/meetings?${JAN}`)).toMatchObject([{ meetingName: 'Board review', amountPaise: 14000, cancelled: false }]);
  expect(await get(`/admin/reports/usage?${JAN}`)).toEqual([]);
  expect(await get(`/admin/reports/outstanding?${JAN}`)).toEqual([]);
  expect((await caterer.get('/caterer/outstanding')).body).toEqual([]);
  await caterer.post(`/caterer/outstanding/${mdId}/collect`, { amountPaise: 100, clientKey: randomUUID() }).expect(409);

  await caterer.post(`/caterer/orders/${orderId}/cancel`, { reason: 'Meeting moved' }).expect(204);
  expect((await get(`/admin/reports/payable?${JAN}`)).totalPayablePaise).toBe(0);
});

test('a caterer request needs a name to accept, and the 7 PM debit is still recorded', async () => {
  const send = async () => (await caterer.post('/caterer/requests', {
    employeeId: mdId, items: [{ menuItemId: menu.Poha, quantity: 1 }], clientKey: randomUUID(), peonName: 'Sunil',
  }).expect(200)).body.id as number;
  const accept = { expectedTotalPaise: 2500, agreedOutstandingPaise: 0 };
  const first = await send();
  await md.post(`/employee/requests/${first}/accept`, accept).expect(400);
  await md.post(`/employee/requests/${first}/accept`, { ...accept, meetingName: 'Vendor meet' }).expect(200);
  await send();
  t.clock.set('2027-01-15T14:00:00Z');
  await settleDueRequests(t.deps);
  hr = await t.as(await makeAdmin(t.db.pool));
  const rows = await get(`/admin/reports/meetings?${JAN}`);
  expect(rows.slice(-2).map((row: { meetingName: string | null }) => row.meetingName)).toEqual(['Vendor meet', null]);
  expect((await get(`/admin/reports/payable?${JAN}`)).totalPayablePaise).toBe(5000);
});
