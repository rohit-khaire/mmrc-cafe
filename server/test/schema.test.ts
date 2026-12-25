import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { withTx } from '../src/db.ts';
import { testDb, type TestDb } from './helpers.ts';

let db: TestDb;
beforeAll(async () => void (db = await testDb()));
afterAll(() => db.close());
beforeEach(() => db.reset());

async function addEmployee(username = 'asha'): Promise<number> {
  const { rows } = await db.pool.query(
    `INSERT INTO users (role, username, password_hash) VALUES ('employee', $1, 'x') RETURNING id`,
    [username],
  );
  const id = rows[0].id as number;
  await db.pool.query(`INSERT INTO employees (user_id, name, designation, department) VALUES ($1, 'Asha', 'AM', 'IT')`, [id]);
  await db.pool.query(`INSERT INTO employee_accounts (employee_id, wallet_month) VALUES ($1, '2027-01-01')`, [id]);
  return id;
}

async function addAllowance(employeeId: number): Promise<number> {
  const { rows } = await db.pool.query(
    `INSERT INTO transactions (type, employee_id, business_date, allowance_month, created_at)
     VALUES ('allowance', $1, '2027-01-01', '2027-01-01', now()) RETURNING id`,
    [employeeId],
  );
  return rows[0].id as number;
}

test('a wallet balance cannot go below zero', async () => {
  const id = await addEmployee();
  await expect(
    db.pool.query(`UPDATE employee_accounts SET food_paise = -1 WHERE employee_id = $1`, [id]),
  ).rejects.toMatchObject({ code: '23514' });
});

test('transactions and ledger entries cannot be changed or deleted', async () => {
  const id = await addEmployee();
  const txn = await addAllowance(id);
  await db.pool.query(
    `INSERT INTO ledger_entries (transaction_id, employee_id, account, category, amount_paise, balance_after_paise, business_date)
     VALUES ($1, $2, 'food', 'food', 100000, 100000, '2027-01-01')`,
    [txn, id],
  );
  for (const sql of [
    `UPDATE ledger_entries SET amount_paise = 1`,
    `DELETE FROM ledger_entries`,
    `TRUNCATE ledger_entries`,
    `UPDATE transactions SET note = 'x'`,
    `DELETE FROM transactions`,
  ]) {
    await expect(db.pool.query(sql), sql).rejects.toThrow(/append-only/);
  }
});

test('an employee gets only one allowance per month', async () => {
  const id = await addEmployee();
  await addAllowance(id);
  await expect(addAllowance(id)).rejects.toMatchObject({ code: '23505' });
});

test('usernames are unique whatever the letter case', async () => {
  await addEmployee('asha');
  await expect(addEmployee('ASHA')).rejects.toMatchObject({ code: '23505' });
});

test('withTx undoes everything when the work fails', async () => {
  await expect(
    withTx(db.pool, async (tx) => {
      await tx.query(`INSERT INTO users (role, username, password_hash) VALUES ('employee', 'temp', 'x')`);
      throw new Error('stop');
    }),
  ).rejects.toThrow('stop');
  const { rows } = await db.pool.query(`SELECT count(*) AS n FROM users`);
  expect(rows[0].n).toBe(0);
});

test('withTx runs the work again after a deadlock', async () => {
  let runs = 0;
  const result = await withTx(db.pool, async () => {
    runs += 1;
    if (runs === 1) throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
    return 'done';
  });
  expect([result, runs]).toEqual(['done', 2]);
});
