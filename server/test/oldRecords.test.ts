import { hash } from '@node-rs/argon2';
import type pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { balances, makeAdmin, testApp, type TestApp } from './helpers.ts';

// People saved before email, employee ID, designation and department became compulsory, after the database is upgraded.
const PASSWORD = 'old-password-1';
let t: TestApp;
let peon: number;
let canteen: number;

async function oldPeople(pool: pg.Pool): Promise<void> {
  const user = async (role: 'employee' | 'caterer', username: string) => {
    const { rows } = await pool.query(
      `INSERT INTO users (role, username, password_hash) VALUES ($1, $2, $3) RETURNING id`,
      [role, username, await hash(PASSWORD)],
    );
    return rows[0].id as number;
  };
  peon = await user('employee', 'peon');
  await pool.query(`INSERT INTO employees (user_id, name) VALUES ($1, 'Ramesh Patil')`, [peon]);
  // January is already credited, and part of it spent.
  await pool.query(
    `INSERT INTO employee_accounts (employee_id, food_paise, tea_paise, wallet_month, credited_month)
     VALUES ($1, 41000, 9000, '2027-01-01', '2027-01-01')`,
    [peon],
  );
  canteen = await user('caterer', 'canteen');
  await pool.query(`INSERT INTO caterers (user_id, business_name, qr_token) VALUES ($1, 'Canteen', 'old-token')`, [canteen]);
}

beforeAll(async () => {
  t = await testApp(undefined, undefined, oldPeople);
});
afterAll(() => t.db.close());

async function login(role: 'employee' | 'caterer', username: string) {
  const anyone = await t.as(null);
  const captcha = await anyone.get('/auth/captcha');
  const { rows } = await t.db.pool.query(`SELECT answer FROM captchas WHERE id = $1`, [captcha.body.id]);
  return anyone.post('/auth/login', { role, username, password: PASSWORD, captchaId: captcha.body.id, captchaText: rows[0].answer });
}

test('an employee and a vendor with nothing filled in can still log in', async () => {
  expect((await login('employee', 'peon')).status).toBe(200);
  expect((await login('caterer', 'canteen')).status).toBe(200);
});

test('an employee edit names each missing field, then saves without touching the wallet', async () => {
  const hr = await t.as(await makeAdmin(t.db.pool));
  const asItIs = {
    name: 'Ramesh Patil', employeeCode: '', designation: '', department: '', email: '', isSodexo: false, username: 'peon',
  };
  const money = async () => ({
    ...(await balances(t.db.pool, peon)),
    entries: (await t.db.pool.query(`SELECT count(*) AS n FROM transactions`)).rows[0].n,
  });
  const before = await money();

  const refused = await hr.patch(`/admin/employees/${peon}`, asItIs);
  expect(refused.status).toBe(400);
  expect(refused.body.fields).toEqual({
    designation: 'Designation is required', department: 'Department is required',
    email: 'Email is required', employeeCode: 'Employee ID is required',
  });

  const filled = { designation: 'Peon', department: 'Administration', email: 'ramesh@example.com', employeeCode: 'ramesh.patil' };
  const saved = await hr.patch(`/admin/employees/${peon}`, { ...asItIs, ...filled });
  expect(saved.status).toBe(200);
  expect(saved.body).toMatchObject(filled);
  expect((await t.db.pool.query(`SELECT email FROM users WHERE id = $1`, [peon])).rows[0].email).toBe('ramesh@example.com');
  expect(await money()).toEqual(before);
  expect(before).toEqual({ food: 41000, tea: 9000, outstanding: 0, entries: 0 });
});

test('a vendor edit names the missing email, then saves', async () => {
  const hr = await t.as(await makeAdmin(t.db.pool));
  const asItIs = { businessName: 'Canteen', contactPerson: '', phone: '', email: '', username: 'canteen' };

  const refused = await hr.patch(`/admin/caterers/${canteen}`, asItIs);
  expect(refused.status).toBe(400);
  expect(refused.body.fields).toEqual({ email: 'Email is required' });

  const saved = await hr.patch(`/admin/caterers/${canteen}`, { ...asItIs, email: 'canteen@example.com' });
  expect(saved.status).toBe(200);
  expect((await t.db.pool.query(`SELECT email FROM users WHERE id = $1`, [canteen])).rows[0].email).toBe('canteen@example.com');
});
