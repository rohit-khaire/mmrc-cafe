import { afterAll, expect, test } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app';
import { pool } from '../src/db';

const H = { 'x-requested-with': 'mmrc-cafe' };
afterAll(() => pool.end());
async function signIn(role: string, plan = 'Standard') {
  const email = `${randomUUID()}@test.local`;
  const id = (await pool.query(`INSERT INTO users (account_type, name, email) VALUES ('M365','Test',$1) RETURNING id`, [email])).rows[0].id;
  await pool.query('INSERT INTO user_roles VALUES ($1,$2)', [id, role]);
  await pool.query(`INSERT INTO employee_plans SELECT $1::bigint, '2000-01', id FROM plans WHERE name = $2`, [id, plan]);
  const agent = request.agent(app);
  await agent.post('/auth/test-login').set(H).send({ email }).expect(200);
  return agent;
}

test('an item reaches the menu only after HR approves it, and keeps its category', async () => {
  const hr = await signIn('ADMIN');
  const employee = await signIn('EMPLOYEE', 'Sodexo / Pluxee');
  const userId = `cat-${randomUUID().slice(0, 8)}`;
  const { password } = (await hr.post('/api/admin/caterers').set(H).send({ vendor: 'Test', userId }).expect(201)).body;
  const caterer = request.agent(app);
  await caterer.post('/auth/login').set(H).send({ userId, password }).expect(200);
  await caterer.post('/api/change-password').set(H).send({ password: 'new-password-1' }).expect(200);
  const { id } = (await caterer.post('/api/vendor/items').set(H).send({ name: 'Dosa', category: 'FOOD', price: '40' }).expect(201)).body;
  const seen = async () => (await employee.get('/api/menu').expect(200)).body.find((i: any) => i.id === id);
  expect(await seen()).toBeUndefined();
  await employee.post(`/api/admin/items/${id}/approve`).set(H).send({ category: 'FOOD' }).expect(403);
  await hr.post(`/api/admin/items/${id}/approve`).set(H).send({ category: 'FOOD' }).expect(200);
  expect(await seen()).toBeUndefined(); // approved, but not yet on today's menu
  await caterer.post('/api/vendor/menu').set(H).send({ itemId: id, price: 40, available: true }).expect(200);
  expect(await seen()).toMatchObject({ price_paise: 4000, eligible: false });
  await expect(pool.query(`UPDATE items SET category = 'BEVERAGE' WHERE id = $1`, [id])).rejects.toThrow('category is fixed');
  await pool.query("UPDATE items SET approval = 'RETIRED' WHERE id = $1", [id]); // keep test food off your menu
});
