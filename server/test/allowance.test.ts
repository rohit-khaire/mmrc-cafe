import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { withTx } from '../src/db.ts';
import { refillDueAccounts } from '../src/jobs/loop.ts';
import { lockAccount } from '../src/money/accounts.ts';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { balances, makeAdmin, testApp, type ApiClient, type TestApp } from './helpers.ts';

const DEC_15 = '2026-12-15T06:00:00Z';
const JAN_1 = '2026-12-31T18:30:00Z'; // 1 January, 00:00 in India

let t: TestApp;
let admin: number;
let hr: ApiClient;
beforeAll(async () => void (t = await testApp(DEC_15)));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set(DEC_15);
  admin = await makeAdmin(t.db.pool);
  hr = await t.as(admin);
});

/** Moves the clock, and logs HR in again, as the earlier session has run out by then. */
async function moveTo(iso: string): Promise<void> {
  t.clock.set(iso);
  hr = await t.as(admin);
}

const rupees = (food: number, tea: number) => ({ foodPaise: food * 100, teaPaise: tea * 100 });
const schedule = (month: string, food: number, tea: number) => hr.put('/admin/allowance', { month, ...rupees(food, tea) });

describe('HR sets the monthly amounts', () => {
  test('a change is shown as scheduled, can be replaced, and can be cancelled before it starts', async () => {
    const before = await hr.get('/admin/allowance').expect(200);
    expect(before.body).toEqual({ current: { month: '2026-12-01', ...rupees(1000, 600) }, scheduled: [] });

    await schedule('2027-03', 1500, 800).expect(200);
    await schedule('2027-01', 1200, 700).expect(200);
    const replaced = await schedule('2027-01', 1100, 0).expect(200);
    expect(replaced.body.current).toEqual(before.body.current);
    expect(replaced.body.scheduled).toEqual([
      { month: '2027-01-01', ...rupees(1100, 0) },
      { month: '2027-03-01', ...rupees(1500, 800) },
    ]);

    const cancelled = await hr.delete('/admin/allowance/2027-01').expect(200);
    expect(cancelled.body.scheduled).toEqual([{ month: '2027-03-01', ...rupees(1500, 800) }]);
    await hr.delete('/admin/allowance/2027-01').expect(404);
    const log = await t.db.pool.query(`SELECT action FROM audit_log ORDER BY id`);
    expect(log.rows.map((row) => row.action)).toEqual(['allowance.schedule', 'allowance.schedule', 'allowance.schedule', 'allowance.cancel']);
  });

  test('this month and earlier months cannot be set', async () => {
    for (const month of ['2026-12', '2026-11', '2025-12']) {
      const res = await schedule(month, 1200, 700);
      expect([res.status, Object.keys(res.body.fields)], month).toEqual([400, ['month']]);
    }
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM allowance_rates`)).rows[0].n).toBe(0);
  });

  test('a change that has started cannot be cancelled, and becomes the current amount', async () => {
    await schedule('2027-01', 1200, 700).expect(200);
    await moveTo(JAN_1);
    const res = await hr.delete('/admin/allowance/2027-01');
    expect([res.status, res.body.code]).toEqual([409, 'ALREADY_STARTED']);
    expect((await hr.get('/admin/allowance')).body).toEqual({ current: { month: '2027-01-01', ...rupees(1200, 700) }, scheduled: [] });
  });

  test('both amounts are needed, from ₹0 to ₹10,000 in whole paise', async () => {
    for (const foodPaise of [undefined, -1, 0.5, 10_000_01]) {
      const res = await hr.put('/admin/allowance', { month: '2027-01', foodPaise, teaPaise: 60000 });
      expect([res.status, Object.keys(res.body.fields)], String(foodPaise)).toEqual([400, ['foodPaise']]);
    }
    const res = await hr.put('/admin/allowance', { month: '2027-13', ...rupees(1000, 600) });
    expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['month']]);
  });
});

/** Adds an employee through the same address the form and bulk import use. */
async function join(username: string, isSodexo = false, newJoinee?: ReturnType<typeof rupees>): Promise<number> {
  const res = await hr.post('/admin/employees', { ...person(username), isSodexo, newJoinee }).expect(200);
  return res.body.id as number;
}

const person = (username: string) => ({
  name: username, employeeCode: `M-${username}`, designation: 'Assistant', department: 'Finance',
  email: `${username}@example.com`, username, password: 'password-123',
});

const credits = async (id: number) =>
  (await t.db.pool.query(
    `SELECT allowance_month AS month, note FROM transactions WHERE employee_id = $1 AND type = 'allowance' ORDER BY id`, [id])).rows;

const wallet = async (id: number) => {
  const { food, tea } = await balances(t.db.pool, id);
  return [food / 100, tea / 100];
};

describe('monthly credit', () => {
  test('a change saved in December leaves December alone and is used from January', async () => {
    const asha = await join('asha');
    const sam = await join('sam', true);
    await schedule('2027-01', 1200, 700).expect(200);
    await refillDueAccounts(t.deps);
    expect([await wallet(asha), await wallet(sam)]).toEqual([[1000, 600], [0, 600]]);
    expect(await wallet(await join('late'))).toEqual([1000, 600]);

    await moveTo(JAN_1);
    await refillDueAccounts(t.deps);
    expect([await wallet(asha), await wallet(sam)]).toEqual([[1200, 700], [0, 700]]);
    expect([await wallet(await join('ravi')), await wallet(await join('meena', true))]).toEqual([[1200, 700], [0, 700]]);
    expect((await runBalanceCheck(t.db.pool, t.clock.now())).mismatches).toBe(0);
  });

  test('each month uses the latest change that has started by then', async () => {
    const asha = await join('asha');
    await schedule('2027-01', 1200, 700).expect(200);
    await schedule('2027-03', 900, 500).expect(200);
    for (const [iso, expected] of [
      [JAN_1, [1200, 700]],
      ['2027-02-10T06:00:00Z', [1200, 700]],
      ['2027-03-10T06:00:00Z', [900, 500]],
    ] as const) {
      await moveTo(iso);
      await refillDueAccounts(t.deps);
      expect(await wallet(asha), iso).toEqual(expected);
    }
  });

  test('a cancelled change is not used', async () => {
    const asha = await join('asha');
    await schedule('2027-01', 1200, 700).expect(200);
    await hr.delete('/admin/allowance/2027-01').expect(200);
    await moveTo(JAN_1);
    await refillDueAccounts(t.deps);
    expect(await wallet(asha)).toEqual([1000, 600]);
  });
});

describe('new joinee', () => {
  test('one who joins on 15 December gets ₹600 and ₹200, then the normal amounts from 1 January', async () => {
    const asha = await join('asha', false, rupees(600, 200));
    const unticked = await join('ravi');
    expect([await wallet(asha), await wallet(unticked)]).toEqual([[600, 200], [1000, 600]]);

    await moveTo(JAN_1);
    await refillDueAccounts(t.deps);
    expect(await wallet(asha)).toEqual([1000, 600]);
    expect(await credits(asha)).toEqual([
      { month: '2026-12-01', note: 'New joinee credit' },
      { month: '2027-01-01', note: null },
    ]);
    expect((await runBalanceCheck(t.db.pool, t.clock.now())).mismatches).toBe(0);
  });

  test('a Sodexo new joinee gets only Tea, and Food money is refused', async () => {
    const res = await hr.post('/admin/employees', { ...person('sam'), isSodexo: true, newJoinee: rupees(600, 200) });
    expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['newJoinee.foodPaise']]);
    const sam = await join('sam', true, rupees(0, 200));
    expect(await wallet(sam)).toEqual([0, 200]);
    await moveTo(JAN_1);
    await refillDueAccounts(t.deps);
    expect(await wallet(sam)).toEqual([0, 600]);
  });

  test('the amounts are used once, and editing cannot give them', async () => {
    const asha = await join('asha', false, rupees(0, 0));
    await withTx(t.db.pool, (tx) => lockAccount(tx, asha, t.clock.now(), { food: 60000, tea: 20000 }));
    await hr.patch(`/admin/employees/${asha}`, { ...person('asha'), newJoinee: rupees(600, 200) }).expect(200);
    expect(await wallet(asha)).toEqual([0, 0]);
    expect(await credits(asha)).toHaveLength(1);

    await moveTo(JAN_1);
    await withTx(t.db.pool, (tx) => lockAccount(tx, asha, t.clock.now(), { food: 60000, tea: 20000 }));
    expect(await wallet(asha)).toEqual([1000, 600]);
  });
});
