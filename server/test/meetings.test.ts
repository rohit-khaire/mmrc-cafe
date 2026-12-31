import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { queuePendingRequestReminders } from '../src/jobs/mailer.ts';
import { refillDueAccounts } from '../src/jobs/loop.ts';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { settleDueRequests } from '../src/orders/paymentRequests.ts';
import { makeAdmin, makeCaterer, makeEmployee, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient;
let catererId: number;
let caterer: ApiClient;
let menu: Record<string, number>;
let token: string;

beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  hr = await t.as(await makeAdmin(t.db.pool));
  catererId = await makeCaterer(t.db.pool);
  caterer = await t.as(catererId);
  menu = await openCafe(t, catererId, [{ name: 'Snacks Box', category: 'food', price: 15000 }, { name: 'Tea', category: 'tea', price: 1000 }]);
  token = (await caterer.get('/caterer/qr')).body.payUrl.split('/pay/')[1];
});
afterEach(async () => {
  expect((await runBalanceCheck(t.db.pool, t.clock.now())).mismatches).toBe(0);
});

const meetingInput = {
  name: 'Board Room Meeting',
  email: 'boardroom@example.com',
  username: 'boardroom',
  password: 'meeting-pass-1',
};

test('meeting accounts support CRUD, require email, and do not mix into employees', async () => {
  const { email: _, ...withoutEmail } = meetingInput;
  const bad = await hr.post('/admin/meetings', withoutEmail);
  expect([bad.status, Object.keys(bad.body.fields)]).toEqual([400, ['email']]);

  const { body } = await hr.post('/admin/meetings', meetingInput).expect(200);
  expect(body).toMatchObject({ name: 'Board Room Meeting', email: 'boardroom@example.com', username: 'boardroom', isActive: true });
  expect((await hr.get('/admin/employees')).body.total).toBe(0);
  expect((await hr.get('/admin/meetings')).body.total).toBe(1);

  const edited = await hr.patch(`/admin/meetings/${body.id}`, { ...body, name: 'MD Conference Room' }).expect(200);
  expect(edited.body.name).toBe('MD Conference Room');

  await hr.delete(`/admin/meetings/${body.id}`).expect(204);
  expect((await hr.get('/admin/meetings')).body.total).toBe(0);
  await hr.post(`/admin/meetings/${body.id}/reactivate`).expect(204);
  expect((await hr.get('/admin/meetings')).body.total).toBe(1);
});

test('meeting accounts get no wallet credits, spend as Payable by MMRC, and appear in Caterer Payable & Meetings reports', async () => {
  const { body: created } = await hr.post('/admin/meetings', meetingInput).expect(200);
  const meeting = await t.as(created.id);
  const empId = await makeEmployee(t.db.pool, { email: 'asha@example.com' });
  const emp = await t.as(empId);

  // No wallet credits now or on month rollover.
  expect((await meeting.get('/employee/wallet')).body).toMatchObject({
    foodPaise: 0, teaPaise: 0, isMeeting: true, meetingTotalPaise: 0, outstandingPaise: 0,
  });
  await refillDueAccounts(t.deps);
  expect((await meeting.get('/employee/wallet')).body).toMatchObject({ foodPaise: 0, teaPaise: 0, meetingTotalPaise: 0 });

  // Cabin order: ₹300 food + ₹20 tea = ₹320.
  const orderRes = await meeting.post('/employee/orders', {
    catererId,
    items: [{ menuItemId: menu['Snacks Box'], quantity: 2 }, { menuItemId: menu.Tea, quantity: 2 }],
    deliverTo: 'Board Room, 5th floor',
    expectedTotalPaise: 32000,
    agreedOutstandingPaise: 0,
    clientKey: randomUUID(),
  }).expect(200);
  expect(orderRes.body.split).toEqual({ wallet: { food: 0, tea: 0 }, outstanding: { food: 0, tea: 0 }, outstandingTotal: 0 });

  // Delivery marked by meeting account records role 'meeting'.
  await caterer.post(`/caterer/orders/${orderRes.body.orderId}/dispatch`).expect(204);
  await meeting.post(`/employee/orders/${orderRes.body.orderId}/delivered`).expect(204);
  expect((await meeting.get('/employee/orders')).body[0]).toMatchObject({ status: 'delivered', deliveredByRole: 'meeting' });

  // Counter pay: ₹150 food + ₹50 tea = ₹200 (no wallet limit!).
  await meeting.post(`/employee/pay/${token}`, {
    foodPaise: 15000, teaPaise: 5000, agreedOutstandingPaise: 0, clientKey: randomUUID(),
  }).expect(200);

  // Caterer sends a request to the meeting account; 5 PM reminder + 7 PM auto-accept fire with email.
  await caterer.post('/caterer/requests', {
    employeeId: created.id,
    peonName: 'Ramesh',
    items: [{ menuItemId: menu.Tea, quantity: 3 }],
    clientKey: randomUUID(),
  }).expect(200);
  t.clock.set('2027-01-15T11:30:00Z');
  await queuePendingRequestReminders(t.deps);
  t.clock.set('2027-01-15T13:30:00Z');
  await settleDueRequests(t.deps);

  const mails = (await t.db.pool.query(`SELECT to_email, body FROM email_outbox ORDER BY id`)).rows;
  expect(mails).toHaveLength(2);
  expect(mails[0].to_email).toBe('boardroom@example.com');
  expect(mails[0].body).toContain('Ramesh');
  expect(mails[1].body).toContain('Ramesh');
  expect(mails[1].body).toContain('Payable by MMRC');

  // Normal employee also spends ₹10 tea.
  await emp.post(`/employee/pay/${token}`, {
    foodPaise: 0, teaPaise: 1000, agreedOutstandingPaise: 0, clientKey: randomUUID(),
  }).expect(200);

  // Check payable total = ₹320 + ₹200 + ₹30 (meetings = ₹550) + ₹10 (employee) = ₹560.
  const payable = (await hr.get('/admin/reports/payable?from=2027-01-01&to=2027-01-31')).body;
  expect(payable.totalMeetingPaise).toBe(55000);
  expect(payable.totalPayablePaise).toBe(56000);

  // Meetings report has only the meeting account.
  const meetings = (await hr.get('/admin/reports/meetings?from=2027-01-01&to=2027-01-31')).body;
  expect(meetings).toHaveLength(1);
  expect(meetings[0]).toMatchObject({ foodPaise: 45000, teaPaise: 10000, refundPaise: 0, totalPaise: 55000, ordersCount: 3 });

  // Usage report excludes meeting accounts; summary stays balanced.
  const usage = (await hr.get('/admin/reports/usage?from=2027-01-01&to=2027-01-31')).body;
  expect(usage.map((r: { employee: { id: number } }) => r.employee.id)).toEqual([empId]);
  const summary = (await hr.get('/admin/reports/summary?from=2027-01-01&to=2027-01-31')).body;
  expect(summary[0]).toMatchObject({ meetingPaise: 55000, balanced: true });
});
