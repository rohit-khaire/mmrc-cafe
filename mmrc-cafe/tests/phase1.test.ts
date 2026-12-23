import { afterAll, expect, test } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app';
import { pool } from '../src/db';

const H = { 'x-requested-with': 'mmrc-cafe' };
async function user(role: string) {
  const email = `${randomUUID()}@test.local`;
  const id = (await pool.query(`INSERT INTO users (account_type, name, email) VALUES ('M365','Test',$1) RETURNING id`, [email])).rows[0].id;
  await pool.query('INSERT INTO user_roles VALUES ($1,$2)', [id, role]);
  return { id, email };
}
async function login(email: string) {
  const agent = request.agent(app);
  await agent.post('/auth/test-login').set(H).send({ email }).expect(200);
  return agent;
}
afterAll(() => pool.end());

test('T21 employee cannot call an HR endpoint', async () => {
  const a = await login((await user('EMPLOYEE')).email);
  await a.post('/api/admin/staff').set(H).send({}).expect(403);
});

test('T31 ten sign-ins leave exactly one session', async () => {
  const u = await user('EMPLOYEE');
  await Promise.all(Array.from({ length: 10 }, () => login(u.email)));
  const r = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [u.id]);
  expect(r.rows[0].n).toBe(1);
});

test('T32 old device is told why', async () => {
  const u = await user('EMPLOYEE');
  const old = await login(u.email);
  await login(u.email);
  const res = await old.get('/api/me').expect(401);
  expect(res.body.error).toBe('SIGNED_IN_ELSEWHERE');
});

test('T33 activation code cannot be reused or used after expiry', async () => {
  const hr = await login((await user('ADMIN')).email);
  const staff = { name: 'Peon', empCode: randomUUID(), worksFor: 'HR' };
  const { body } = await hr.post('/api/admin/staff').set(H).send(staff).expect(201);
  const use = (code: string) => request(app).post('/auth/activate').set(H).send({ empCode: staff.empCode, code, pin: '4821' });
  await use(body.code).expect(200);
  await use(body.code).expect(400);
  const again = (await hr.post(`/api/admin/staff/${body.id}/activation`).set(H).expect(201)).body;
  await pool.query('UPDATE activation_codes SET expires_at = now() WHERE user_id = $1', [body.id]);
  await use(again.code).expect(400);
});
