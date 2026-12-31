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
  employeeId: ashaId, items: [{ menuItemId: menu.Poha, quantity: 2 }, { menuItemId: menu.Tea, quantity: 1 }], clientKey: randomUUID(), peonName: 'Raju', ...over,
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
        { id: ashaId, name: 'Asha Patil', designation: 'Manager', department: 'Finance' },
      ]);
    }
  });

  test('nothing is debited until the employee answers, and a double tap sends one request', async () => {
    const body = bill();
    const ids = await Promise.all([1, 2, 3].map(async () => (await caterer.post('/caterer/requests', body)).body.id));
    expect(new Set(ids).size).toBe(1);
    expect((await asha.get('/employee/requests')).body).toHaveLength(1);
    expect((await caterer.get('/caterer/requests')).body).toMatchObject([{ peonName: 'Raju' }]);
    expect(await mine()).toMatchObject({ status: 'pending', peonName: 'Raju', foodPaise: 5000, teaPaise: 1000, dueAt: '2027-01-15T13:30:00.000Z' });
    expect(await wallet()).toEqual(untouched);
  });

  test('a second tap with a changed bill is refused, not silently ignored', async () => {
    const body = bill();
    const raviId = await makeEmployee(t.db.pool, { name: 'Ravi Iyer' });
    await caterer.post('/caterer/requests', body).expect(200);
    for (const change of [{ items: [{ menuItemId: menu.Poha, quantity: 3 }, { menuItemId: menu.Tea, quantity: 1 }] }, { items: [body.items[0]] }, { employeeId: raviId }, { peonName: 'Suresh' }]) {
      const res = await caterer.post('/caterer/requests', { ...body, ...change });
      expect([res.status, res.body.code]).toEqual([409, 'KEY_REUSED']);
    }
    expect((await caterer.get('/caterer/requests')).body).toMatchObject([{ foodPaise: 5000, teaPaise: 1000 }]);
  });

  test('a peon name is required', async () => {
    for (const peonName of [undefined, '', '   ']) {
      const res = await caterer.post('/caterer/requests', bill({ peonName }));
      expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['peonName']]);
    }
    expect((await caterer.get('/caterer/requests')).body).toEqual([]);
  });

  test('an employee saves up to 2 helpers, and the caterer sees them', async () => {
    await asha.post('/employee/helpers', { names: [' Raju ', ''] }).expect(204);
    expect((await asha.get('/employee/helpers')).body).toEqual({ names: ['Raju'] });
    expect((await caterer.get(`/caterer/employees/${ashaId}/helpers`)).body).toEqual({ names: ['Raju'] });
    await asha.post('/employee/helpers', { names: ['A', 'B', 'C'] }).expect(400);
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
    expect(mail.body).toContain('Peon name: Raju');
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

describe('employee History', () => {
  const peons = async () =>
    ((await asha.get('/employee/history')).body.rows as { type: string; peonName: string | null }[]).map((row) => [row.type, row.peonName]);

  test('shows the peon name on accepted and auto-debited requests only', async () => {
    await accept(await send()).expect(200);
    await caterer.post('/caterer/requests', bill({ peonName: 'Suresh' })).expect(200);
    t.clock.set('2027-01-15T13:30:00Z');
    await settleDueRequests(t.deps);
    expect(await peons()).toEqual([['auto_debit', 'Suresh'], ['request', 'Raju'], ['allowance', null]]);
  });

  test('shows none for a request from before peon names', async () => {
    const id = await send();
    await t.db.pool.query(`UPDATE payment_requests SET peon_name = NULL`);
    await accept(id).expect(200);
    expect(await peons()).toEqual([['request', null], ['allowance', null]]);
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
    expect(rows[0].body).toContain('Peon name: Raju');
    expect(rows[0].body).toContain('₹60');
    expect((await t.db.pool.query(`SELECT reminder_queued_at FROM payment_requests`)).rows[0].reminder_queued_at).not.toBeNull();
  });

  test('a request from before peon names says "Not recorded" in both emails', async () => {
    await send();
    await t.db.pool.query(`UPDATE payment_requests SET peon_name = NULL`);
    t.clock.set('2027-01-15T11:30:00Z');
    await queuePendingRequestReminders(t.deps);
    t.clock.set('2027-01-15T13:30:00Z');
    await settleDueRequests(t.deps);
    const { rows } = await t.db.pool.query(`SELECT body FROM email_outbox ORDER BY id`);
    expect(rows).toHaveLength(2);
    for (const { body } of rows) expect(body).toContain('Peon name: Not recorded');
  });

  test('does not remind an employee who has already answered', async () => {
    const id = await send();
    await accept(id);
    t.clock.set('2027-01-15T11:30:00Z');
    await queuePendingRequestReminders(t.deps);
    expect((await t.db.pool.query(`SELECT 1 FROM email_outbox`)).rowCount).toBe(0);
  });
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
