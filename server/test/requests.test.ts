import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { queuePendingRequestReminders } from '../src/jobs/mailer.ts';
import { settleDueRequests } from '../src/orders/paymentRequests.ts';
import { balances, makeCaterer, makeEmployee, openCafe, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let catererId: number, ashaId: number;
let caterer: ApiClient, asha: ApiClient;
let menu: Record<string, number>;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  catererId = await makeCaterer(t.db.pool);
  ashaId = await makeEmployee(t.db.pool, { email: 'asha@example.com' });
  caterer = await t.as(catererId);
  asha = await t.as(ashaId);
  menu = await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
});
afterEach(async () => {
  expect((await runBalanceCheck(t.db.pool, t.clock.now())).mismatches).toBe(0);
});

const bill = (over: object = {}) => ({
  employeeId: ashaId, peonName: 'Ramesh', items: [{ menuItemId: menu.Poha, quantity: 2 }, { menuItemId: menu.Tea, quantity: 1 }], clientKey: randomUUID(), ...over,
});
const send = async () => (await caterer.post('/caterer/requests', bill()).expect(200)).body.id as number;
const mine = async () => (await asha.get('/employee/requests')).body[0];
const accept = (id: number, total = 6000, agreed = 0) =>
  asha.post(`/employee/requests/${id}/accept`, { expectedTotalPaise: total, agreedOutstandingPaise: agreed });
const untouched = { food: 100000, tea: 60000, outstanding: 0 };
const wallet = async () => {
  await asha.get('/employee/wallet');
  return balances(t.db.pool, ashaId);
};

describe('sending', () => {
  test('the caterer finds an employee by name, designation or department', async () => {
    for (const q of ['asha', 'manager', 'finan']) {
      expect((await caterer.get(`/caterer/employees?q=${q}`)).body, q).toEqual([
        { id: ashaId, name: 'Asha Patil', designation: 'Manager', department: 'Finance', isMeeting: false },
      ]);
    }
  });

  test('nothing is debited until the employee answers, and a double tap sends one request', async () => {
    const body = bill();
    const ids = await Promise.all([1, 2, 3].map(async () => (await caterer.post('/caterer/requests', body)).body.id));
    expect(new Set(ids).size).toBe(1);
    expect((await asha.get('/employee/requests')).body).toHaveLength(1);
    expect(await mine()).toMatchObject({ status: 'pending', foodPaise: 5000, teaPaise: 1000, dueAt: '2027-01-15T13:30:00.000Z' });
    expect(await wallet()).toEqual(untouched);
  });

  test('a second tap with a changed bill is refused, not silently ignored', async () => {
    const body = bill();
    const raviId = await makeEmployee(t.db.pool, { name: 'Ravi Iyer' });
    await caterer.post('/caterer/requests', body).expect(200);
    for (const change of [{ items: [{ menuItemId: menu.Poha, quantity: 3 }, { menuItemId: menu.Tea, quantity: 1 }] }, { items: [body.items[0]] }, { employeeId: raviId }]) {
      const res = await caterer.post('/caterer/requests', { ...body, ...change });
      expect([res.status, res.body.code]).toEqual([409, 'KEY_REUSED']);
    }
    expect((await caterer.get('/caterer/requests')).body).toMatchObject([{ foodPaise: 5000, teaPaise: 1000 }]);
  });

  test('the caterer can always see every request that is still waiting', async () => {
    const first = await send();
    for (let i = 0; i < 52; i += 1) await send();
    const list = (await caterer.get('/caterer/requests')).body as { id: number; status: string }[];
    expect(list.filter((request) => request.status === 'pending')).toHaveLength(53);
    expect(list.map((request) => request.id)).toContain(first);
  });

  test('one sent at 7 PM or later is due the next day', async () => {
    t.clock.set('2027-01-15T13:29:59Z');
    await send();
    expect((await mine()).dueAt).toBe('2027-01-15T13:30:00.000Z');
    t.clock.set('2027-01-15T13:30:00Z');
    await send();
    expect((await mine()).dueAt).toBe('2027-01-16T13:30:00.000Z');
  });

  test('a withdrawn request can no longer be accepted or debited', async () => {
    const id = await send();
    await caterer.post(`/caterer/requests/${id}/withdraw`).expect(204);
    expect((await accept(id)).body.code).toBe('ALREADY_ANSWERED');
    t.clock.set('2027-01-15T14:00:00Z');
    await settleDueRequests(t.deps);
    expect(await wallet()).toEqual(untouched);
  });
});

describe('answering', () => {
  test('accept debits both wallets once', async () => {
    const id = await send();
    const results = await Promise.all([accept(id), accept(id)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await wallet()).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
    expect((await caterer.get('/caterer/requests')).body[0].status).toBe('accepted');
  });

  test('decline needs a reason and debits nothing', async () => {
    const id = await send();
    expect((await asha.post(`/employee/requests/${id}/decline`, { reason: '' })).status).toBe(400);
    await asha.post(`/employee/requests/${id}/decline`, { reason: 'I did not order this' }).expect(204);
    expect((await caterer.get('/caterer/requests')).body[0]).toMatchObject({ status: 'declined', declineReason: 'I did not order this' });
    t.clock.set('2027-01-15T14:00:00Z');
    await settleDueRequests(t.deps);
    expect(await wallet()).toEqual(untouched);
  });

  test('modify keeps the original, shows the new amount, and waits for accept', async () => {
    const id = await send();
    const [poha, tea] = (await mine()).items;
    await asha.post(`/employee/requests/${id}/modify`, { reason: 'Only one poha', items: [{ id: poha.id, quantity: 1 }, { id: tea.id, quantity: 1 }] }).expect(204);
    const changed = await mine();
    expect(changed).toMatchObject({ status: 'pending', foodPaise: 2500, teaPaise: 1000, originalTotalPaise: 6000, modifyReason: 'Only one poha' });
    expect(changed.items[0]).toMatchObject({ originalQuantity: 2, quantity: 1 });
    expect(await wallet()).toEqual(untouched);
    expect((await accept(id, 6000)).body.code).toBe('TOTAL_CHANGED'); // an old screen still showing ₹60
    await accept(id, 3500).expect(200);
    expect(await wallet()).toEqual({ food: 97500, tea: 59000, outstanding: 0 });
  });

  test('removing everything is refused with advice to decline', async () => {
    const id = await send();
    const items = (await mine()).items.map((i: { id: number }) => ({ id: i.id, quantity: 0 }));
    expect((await asha.post(`/employee/requests/${id}/modify`, { reason: 'x', items })).body.code).toBe('DECLINE_INSTEAD');
  });

  test('accepting into outstanding needs agreement', async () => {
    await t.db.pool.query(`UPDATE employees SET is_sodexo = true WHERE user_id = $1`, [ashaId]);
    const id = await send();
    expect((await accept(id)).body.code).toBe('OUTSTANDING_CHANGED');
    await accept(id, 6000, 5000).expect(200);
    expect(await wallet()).toEqual({ food: 0, tea: 59000, outstanding: 5000 });
  });

  test('another employee cannot see or answer it', async () => {
    const id = await send();
    const ravi = await t.as(await makeEmployee(t.db.pool, { name: 'Ravi' }));
    expect((await ravi.get('/employee/requests')).body).toEqual([]);
    expect((await ravi.post(`/employee/requests/${id}/decline`, { reason: 'x' })).status).toBe(404);
  });
});

describe('at 7 PM', () => {
  const emails = async () => (await t.db.pool.query(`SELECT to_email, subject, body FROM email_outbox ORDER BY id`)).rows;

  test('pending requests are debited and the employee is emailed', async () => {
    await send();
    t.clock.set('2027-01-15T13:29:59Z');
    await settleDueRequests(t.deps);
    expect(await wallet()).toEqual(untouched);
    t.clock.set('2027-01-15T13:30:00Z');
    await settleDueRequests(t.deps);
    expect(await wallet()).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
    expect(await mine()).toMatchObject({ status: 'auto_debited' });
    const [mail, ...rest] = await emails();
    expect(rest).toEqual([]);
    expect(mail.to_email).toBe('asha@example.com');
    expect(mail.body).toContain('Poha × 2');
    expect(mail.body).toContain('₹60');
  });

  test('a modified request that was never accepted is debited at the modified amount', async () => {
    const id = await send();
    const [poha] = (await mine()).items;
    await asha.post(`/employee/requests/${id}/modify`, { reason: 'one', items: [{ id: poha.id, quantity: 1 }] }).expect(204);
    t.clock.set('2027-01-15T13:30:00Z');
    await settleDueRequests(t.deps);
    expect(await wallet()).toEqual({ food: 97500, tea: 59000, outstanding: 0 });
  });

  test('a late answer cannot avoid the debit', async () => {
    const id = await send();
    t.clock.set('2027-01-15T13:30:00Z');
    expect((await asha.post(`/employee/requests/${id}/decline`, { reason: 'late' })).body.code).toBe('DEADLINE_PASSED');
    expect((await accept(id)).body.code).toBe('DEADLINE_PASSED');
    expect((await caterer.post(`/caterer/requests/${id}/withdraw`)).body.code).toBe('DEADLINE_PASSED');
  });

  test('two runs at once, and an accept in the last second, still debit once', async () => {
    const id = await send();
    t.clock.set('2027-01-15T13:29:59Z');
    const accepting = accept(id);
    const late = { ...t.deps, clock: { now: () => new Date('2027-01-15T13:30:00Z') } };
    await Promise.all([accepting, settleDueRequests(late), settleDueRequests(late)]);
    expect(await wallet()).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM orders`)).rows[0].n).toBe(1);
  });

  test('an employee without email, or one HR has deleted, is still debited', async () => {
    await t.db.pool.query(`UPDATE employees SET email = NULL WHERE user_id = $1`, [ashaId]);
    await send();
    await asha.get('/employee/wallet');
    await t.db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [ashaId]);
    t.clock.set('2027-01-15T15:30:00Z'); // the server was down at 7 PM
    await settleDueRequests(t.deps);
    expect((await balances(t.db.pool, ashaId)).food).toBe(95000);
    expect(await emails()).toEqual([]);
  });
});

describe('5 PM reminder', () => {
  test('queues one reminder during the two hours before a pending request is debited', async () => {
    await send();
    t.clock.set('2027-01-15T11:29:00Z'); // 4:59 PM in India
    await queuePendingRequestReminders(t.deps);
    expect((await t.db.pool.query(`SELECT 1 FROM email_outbox`)).rowCount).toBe(0);

    t.clock.set('2027-01-15T11:30:00Z'); // 5 PM in India
    await Promise.all([queuePendingRequestReminders(t.deps), queuePendingRequestReminders(t.deps)]);
    const { rows } = await t.db.pool.query(`SELECT to_email, subject, body FROM email_outbox`);
    expect(rows).toHaveLength(1);
    expect(rows[0].to_email).toBe('asha@example.com');
    expect(rows[0].body).toContain('still pending');
    expect(rows[0].body).toContain('₹60');
    expect((await t.db.pool.query(`SELECT reminder_queued_at FROM payment_requests`)).rows[0].reminder_queued_at).not.toBeNull();
  });

  test('does not remind an employee who has already answered', async () => {
    const id = await send();
    await accept(id);
    t.clock.set('2027-01-15T11:30:00Z');
    await queuePendingRequestReminders(t.deps);
    expect((await t.db.pool.query(`SELECT 1 FROM email_outbox`)).rowCount).toBe(0);
  });
});

test('peon name is required and included in 5 PM reminder and 7 PM auto-accept emails', async () => {
  const { peonName: _, ...withoutPeon } = bill();
  for (const invalid of [withoutPeon, bill({ peonName: '' }), bill({ peonName: '   ' })]) {
    const res = await caterer.post('/caterer/requests', invalid);
    expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['peonName']]);
  }
  await caterer.post('/caterer/requests', bill({ peonName: 'Ramesh' })).expect(200);
  expect((await asha.get('/employee/requests')).body[0].peonName).toBe('Ramesh');
  expect((await caterer.get('/caterer/requests')).body[0].peonName).toBe('Ramesh');

  t.clock.set('2027-01-15T11:30:00Z'); // 5 PM in India
  await queuePendingRequestReminders(t.deps);
  t.clock.set('2027-01-15T13:30:00Z'); // 7 PM in India
  await settleDueRequests(t.deps);

  const { rows } = await t.db.pool.query(`SELECT subject, body FROM email_outbox ORDER BY id`);
  expect(rows).toHaveLength(2);
  expect(rows[0].body).toContain('Ramesh');
  expect(rows[1].body).toContain('Ramesh');
});

test('caterer can send current positive balances by email on demand', async () => {
  await t.db.pool.query(
    `UPDATE employee_accounts SET food_paise = 0, tea_paise = 0, credited_month = '2027-01-01' WHERE employee_id = $1`, [ashaId]);
  const id = await send();
  await accept(id, 6000, 6000);

  const response = await caterer.post('/caterer/outstanding/reminders').expect(200);
  expect(response.body).toEqual({ queued: 1 });
  expect(t.sent).toHaveLength(1);
  expect(t.sent[0]).toMatchObject({ to: 'asha@example.com' });
  expect(t.sent[0]!.text).toContain('₹60');
  expect(t.sent[0]!.subject).toContain('outstanding balance');
});

test('employee requests identify the sender and auto-accept once against the recipient', async () => {
  const senderId = await makeEmployee(t.db.pool, { name: 'Ravi' });
  const sender = await t.as(senderId);
  const path = '/employee/sent-requests';
  expect((await sender.get('/employee/colleagues')).body.map((e: { id: number }) => e.id)).toEqual([ashaId]);
  await sender.post(path, bill({ catererId, employeeId: senderId })).expect(409);
  const body = bill({ catererId });
  const { id } = (await sender.post(path, body).expect(200)).body;
  expect((await sender.post(path, body)).body.id).toBe(id);
  expect(await mine()).toMatchObject({ id, requestedByName: 'Ravi', status: 'pending' });
  expect((await asha.get(path)).body).toEqual([]);
  await asha.post(path + '/' + id + '/withdraw').expect(404);
  expect(await wallet()).toEqual(untouched);
  t.clock.set('2027-01-15T13:30:00Z');
  await settleDueRequests(t.deps);
  await settleDueRequests(t.deps);
  expect(await wallet()).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
  expect((await sender.get(path)).body[0].status).toBe('auto_debited');
  await sender.get('/employee/wallet');
  expect(await balances(t.db.pool, senderId)).toEqual(untouched);
});

test('January correction preserves spending, covers excess, and leaves February intact', async () => {
  const db = t.db.pool;
  await db.query("INSERT INTO allowance_settings (effective_month,food_paise,tea_paise) VALUES ('2027-01-01',500000,50000),('2027-02-01',100000,60000)");
  const teaOnly = await makeEmployee(db, { sodexo: true });
  const normal = await makeEmployee(db);
  for (const id of [teaOnly, normal]) await (await t.as(id)).get('/employee/wallet').expect(200);
  const items = [{ menuItemId: menu.Poha, quantity: 48 }, { menuItemId: menu.Tea, quantity: 1 }];
  const request = await caterer.post('/caterer/requests', bill({ items })).expect(200);
  await accept(request.body.id, 121000).expect(200);
  const sql = await readFile(new URL('../migrations/011_january_2027.sql', import.meta.url), 'utf8');
  for (let i = 0; i < 2; i++) await db.query(sql.replace("(now() AT TIME ZONE 'Asia/Kolkata')::date", "DATE '2027-01-15'"));
  expect(await wallet()).toEqual({ food: 0, tea: 59000, outstanding: 0 });
  expect(await balances(db, normal)).toEqual(untouched);
  expect(await balances(db, teaOnly)).toEqual({ food: 0, tea: 60000, outstanding: 0 });
  expect((await db.query('SELECT food_paise, tea_paise FROM allowance_settings')).rows)
    .toEqual(Array(2).fill({ food_paise: 100000, tea_paise: 60000 }));
});

test('coworkers can withdraw their own pending bill or have the recipient accept it', async () => {
  const sender = await t.as(await makeEmployee(t.db.pool, { name: 'Ravi' }));
  const path = '/employee/sent-requests';
  const sendPeer = async () => (await sender.post(path, bill({ catererId })).expect(200)).body.id;
  const first = await sendPeer();
  await sender.post(path + '/' + first + '/withdraw').expect(204);
  expect((await mine()).status).toBe('withdrawn');
  expect(await wallet()).toEqual(untouched);
  const second = await sendPeer();
  await accept(second).expect(200);
  expect((await sender.get(path)).body[0].status).toBe('accepted');
  expect(await wallet()).toEqual({ food: 95000, tea: 59000, outstanding: 0 });
});
