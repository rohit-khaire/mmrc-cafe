import { afterAll, expect, test } from 'vitest';
import request from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
import { app } from '../src/app';
import { pool } from '../src/db';

const H = { 'x-requested-with': 'mmrc-cafe' };
afterAll(() => pool.end());
const one = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0].id as string;

test('T1, T5, T28: one charge from both wallets; a large tea order is blocked', async () => {
  // a separate test counter, so your real caterer is not touched
  const canteen = await one(`INSERT INTO canteens (name) VALUES ('Test') RETURNING id`);
  const vendor = await one(`INSERT INTO vendors (name) VALUES ('Test') RETURNING id`);
  const contract = await one(`INSERT INTO contracts (vendor_id, canteen_id, status) VALUES ($1, $2, 'ACTIVE') RETURNING id`, [vendor, canteen]);
  const code = randomBytes(3).toString('hex').toUpperCase();
  await pool.query('INSERT INTO qr_codes (contract_id, token, counter_code) VALUES ($1, $2, $3)', [contract, randomUUID(), code]);
  const item = (category: string, price: number) => one(`INSERT INTO items (vendor_id, name, category, price_paise, approval)
    VALUES ($1, 'x', $2, $3, 'APPROVED') RETURNING id`, [vendor, category, price]);
  const dosa = await item('FOOD', 4000);
  const coffee = await item('BEVERAGE', 1500);

  await pool.query(`INSERT INTO menu_entries (item_id, menu_date, price_paise)
    SELECT id, (now() AT TIME ZONE 'Asia/Kolkata')::date, price_paise FROM items WHERE vendor_id = $1`, [vendor]);

  const email = `${randomUUID()}@test.local`;
  const user = await one(`INSERT INTO users (account_type, name, email) VALUES ('M365','Test',$1) RETURNING id`, [email]);
  await pool.query(`INSERT INTO user_roles VALUES ($1, 'EMPLOYEE')`, [user]);
  const agent = request.agent(app);
  await agent.post('/auth/test-login').set(H).send({ email }).expect(200);
  await agent.post('/api/me/pin').set(H).send({ pin: '4821' }).expect(200);
  const buy = (items: { id: string; qty: number }[], expectedTotalPaise: number, key: string) =>
    agent.post('/api/orders').set(H).set('idempotency-key', key).send({ code, pin: '4821', expectedTotalPaise, items });

  const both = [{ id: dosa, qty: 1 }, { id: coffee, qty: 1 }];
  const key = randomUUID();
  await buy(both, 5500, key).expect(201);
  await buy(both, 5500, key).expect(201); // same tap sent again
  await buy([{ id: coffee, qty: 7 }], 10500, randomUUID()).expect(409);
  const left = (await pool.query('SELECT balance_paise FROM wallets WHERE user_id = $1 ORDER BY category DESC', [user])).rows;
  expect(left.map((r) => r.balance_paise)).toEqual([96000, 58500]);
  await pool.query(`UPDATE items SET approval = 'RETIRED' WHERE vendor_id = $1`, [vendor]);
});
