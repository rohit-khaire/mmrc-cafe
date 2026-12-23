import { afterAll, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pool } from '../src/db';
import { ensureWallets } from '../src/wallet';

afterAll(() => pool.end());
async function employee(plan?: string) {
  const id = (await pool.query(`INSERT INTO users (account_type, name, email) VALUES ('M365','Test',$1) RETURNING id`,
    [`${randomUUID()}@test.local`])).rows[0].id;
  await pool.query(`INSERT INTO user_roles VALUES ($1,'EMPLOYEE')`, [id]);
  if (plan) await pool.query(`INSERT INTO employee_plans SELECT $1::bigint, '2000-01', id FROM plans WHERE name = $2`, [id, plan]);
  return id as string;
}
const wallets = async (id: string) => (await pool.query(
  `SELECT w.category, w.balance_paise AS balance, sum(l.amount_paise)::int AS ledger, count(*)::int AS entries
   FROM wallets w JOIN ledger l ON l.wallet_id = w.id WHERE w.user_id = $1 GROUP BY w.id ORDER BY w.category`, [id])).rows;

test('T11, T24: repeated release gives one allocation that matches the ledger', async () => {
  const id = await employee();
  await Promise.all(Array.from({ length: 5 }, () => ensureWallets(id)));
  expect(await wallets(id)).toEqual([
    { category: 'BEVERAGE', balance: 60000, ledger: 60000, entries: 1 },
    { category: 'FOOD', balance: 100000, ledger: 100000, entries: 1 }]);
});
test('Sodexo holder gets tea/coffee only', async () => {
  const id = await employee('Sodexo / Pluxee');
  await ensureWallets(id);
  expect((await wallets(id)).map((w) => w.category)).toEqual(['BEVERAGE']);
});
test('ledger cannot be changed', async () => {
  await expect(pool.query('UPDATE ledger SET amount_paise = 0')).rejects.toThrow();
});
