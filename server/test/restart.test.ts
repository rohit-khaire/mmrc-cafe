import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createPool } from '../src/db.ts';
import { startLoop } from '../src/jobs/loop.ts';
import { balances, makeCaterer, makeEmployee, openCafe, testApp, type TestApp } from './helpers.ts';

let t: TestApp;
let employeeId: number;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.sent.length = 0;
  t.clock.set('2027-01-31T06:00:00Z'); // 31 January, 11:30 in Mumbai
  employeeId = await makeEmployee(t.db.pool, { email: 'asha@example.com' });
  const catererId = await makeCaterer(t.db.pool);
  const menu = await openCafe(t, catererId, [{ name: 'Tea', category: 'tea', price: 1000 }]);
  const caterer = await t.as(catererId);
  await caterer.post('/caterer/requests', { employeeId, peonName: 'Ramesh', items: [{ menuItemId: menu.Tea, quantity: 3 }], clientKey: crypto.randomUUID() }).expect(200);
});

/** Starts the server's timed work with its own database connections, as a restarted process has. */
async function run(copies = 1): Promise<void> {
  const url = `postgres://mmrc:mmrc_dev_only@127.0.0.1:5433/${(await t.db.pool.query(`SELECT current_database() AS name`)).rows[0].name}`;
  const pools = Array.from({ length: copies }, () => createPool(url));
  const stops = pools.map((pool) => startLoop({ ...t.deps, pool }));
  await Promise.all(stops.map((stop) => stop()));
  await Promise.all(pools.map((pool) => pool.end()));
}

const counts = async () => Object.fromEntries((await t.db.pool.query(`SELECT type, count(*) AS n FROM transactions GROUP BY type`)).rows.map((row) => [row.type, row.n]));

test('a server that was off at 7 PM debits once when it comes back, and not again after another restart', async () => {
  await run();
  t.clock.set('2027-01-31T15:00:00Z'); // 8:30 PM
  await run();
  await run();
  expect(await counts()).toEqual({ allowance: 1, auto_debit: 1 });
  expect(await balances(t.db.pool, employeeId)).toEqual({ food: 100_000, tea: 57_000, outstanding: 0 });
  expect(t.sent).toHaveLength(1);
});

test('a server that was off at midnight on the 1st refills once when it comes back, even if two copies start together', async () => {
  await run();
  t.clock.set('2027-01-31T14:00:00Z'); // 7:30 PM
  await run(2);
  t.clock.set('2027-02-01T04:00:00Z'); // 1 February, 9:30 AM
  await run(2);
  await run();
  expect(await counts()).toEqual({ allowance: 2, auto_debit: 1, lapse: 1 });
  expect(await balances(t.db.pool, employeeId)).toEqual({ food: 100_000, tea: 60_000, outstanding: 0 });
  expect(t.sent).toHaveLength(1);
  expect((await t.db.pool.query(`SELECT count(*) AS n FROM balance_checks WHERE mismatches > 0`)).rows[0].n).toBe(0);
});
