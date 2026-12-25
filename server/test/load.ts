/**
 * Load check: 50 payments a second for one minute, over real HTTP, with real locking.
 * Run with: npm run load -w server
 */
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { runBalanceCheck } from '../src/money/balanceCheck.ts';
import { makeCaterer, makeEmployee, openCafe, testApp } from './helpers.ts';

const PER_SECOND = 50;
const SECONDS = Number(process.argv[2] ?? 60);
const EMPLOYEES = 200;

const t = await testApp();
const catererId = await makeCaterer(t.db.pool);
const menu = await openCafe(t, catererId, [{ name: 'Poha', category: 'food', price: 2500 }, { name: 'Tea', category: 'tea', price: 1000 }]);
const token = (await (await t.as(catererId)).get('/caterer/qr')).body.payUrl.split('/pay/')[1];
const cookies = await Promise.all(Array.from({ length: EMPLOYEES }, async () => (await t.as(await makeEmployee(t.db.pool))).cookie));

const server = t.app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const times: number[] = [];
const failures: string[] = [];
const receipts = new Map<string, Set<number>>();

async function pay(cookie: string, key: string, cabin: boolean): Promise<void> {
  const started = performance.now();
  const common = { agreedOutstandingPaise: 1e6, clientKey: key };
  const [path, body] = cabin
    ? ['/employee/orders', { ...common, catererId, items: [{ menuItemId: menu.Poha, quantity: 1 }, { menuItemId: menu.Tea, quantity: 1 }], deliverTo: 'Desk', expectedTotalPaise: 3500 }]
    : [`/employee/pay/${token}`, { ...common, foodPaise: 4000, teaPaise: 1000 }];
  try {
    const res = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'mmrc-cafe', Cookie: cookie }, body: JSON.stringify(body),
    });
    const reply = (await res.json()) as { transactionId: number; message: string };
    if (!res.ok) failures.push(`${res.status} ${reply.message}`);
    else receipts.set(key, (receipts.get(key) ?? new Set()).add(reply.transactionId));
  } catch (error) {
    failures.push(String(error));
  }
  times.push(performance.now() - started);
}

const work: Promise<void>[] = [];
const began = performance.now();
for (let i = 0; i < PER_SECOND * SECONDS; i += 1) {
  const wait = began + (i * 1000) / PER_SECOND - performance.now();
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
  const cookie = cookies[Math.floor(Math.random() * EMPLOYEES)]!;
  const key = randomUUID();
  work.push(pay(cookie, key, i % 2 === 0));
  if (i % 20 === 0) work.push(pay(cookie, key, i % 2 === 0)); // 5% are double taps
}
await Promise.all(work);
const seconds = (performance.now() - began) / 1000;

times.sort((a, b) => a - b);
const at = (share: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))]!);
const charged = (await t.db.pool.query(`SELECT count(*) AS n FROM transactions WHERE client_key IS NOT NULL`)).rows[0].n;
const { mismatches } = await runBalanceCheck(t.db.pool, t.clock.now());
const chargedTwice = [...receipts.values()].filter((ids) => ids.size !== 1).length;
const result = {
  requests: times.length, seconds: Math.round(seconds), perSecond: Math.round(times.length / seconds), failures: failures.length,
  medianMs: at(0.5), p95Ms: at(0.95), slowestMs: at(1), uniquePayments: receipts.size, charged, chargedTwice, mismatches,
};
console.log(result);
if (failures.length > 0) console.log([...new Set(failures)].slice(0, 5));

server.closeAllConnections();
server.close();
await t.db.close();
const passed = failures.length === 0 && mismatches === 0 && chargedTwice === 0 && charged === receipts.size && result.p95Ms <= 1000;
console.log(passed ? 'PASSED' : 'FAILED');
process.exitCode = passed ? 0 : 1;
