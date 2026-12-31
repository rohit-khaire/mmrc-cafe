import { hash } from '@node-rs/argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { seedAdmin } from '../src/seed.ts';
import { apiClient, makeCaterer, makeEmployee, testApp, type TestApp } from './helpers.ts';

let t: TestApp;
let asha: number;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  asha = await makeEmployee(t.db.pool, { username: 'asha' });
  await t.db.pool.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [asha, await hash('correct-horse')]);
});

async function captcha() {
  const nobody = await t.as(null);
  const { body } = await nobody.get('/auth/captcha').expect(200);
  const { rows } = await t.db.pool.query(`SELECT answer FROM captchas WHERE id = $1`, [body.id]);
  return { captchaId: body.id as string, captchaText: rows[0].answer as string };
}
async function login(over: object = {}) {
  const nobody = await t.as(null);
  return nobody.post('/auth/login', { role: 'employee', username: 'asha', password: 'correct-horse', ...(await captcha()), ...over });
}
const cookieOf = (res: { headers: Record<string, unknown> }) => (res.headers['set-cookie'] as string[])[0]!;

describe('login', () => {
  test('the right details open a session', async () => {
    const res = await login({ username: 'ASHA' });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: asha, role: 'employee', username: 'asha', name: 'Asha Patil', mustChangePassword: false });
    expect(cookieOf(res)).toMatch(/HttpOnly/);
    expect(cookieOf(res)).toMatch(/Secure/);
    expect(cookieOf(res)).toMatch(/SameSite=Lax/);
    const me = await apiClient(t.app, cookieOf(res).split(';')[0]!).get('/auth/me');
    expect(me.body.user.name).toBe('Asha Patil');
  });

  test('only a hash of the session token is stored', async () => {
    const token = cookieOf(await login()).split(';')[0]!.split('=')[1]!;
    const { rows } = await t.db.pool.query(`SELECT encode(token_hash, 'hex') AS h FROM sessions`);
    expect(rows).toHaveLength(1);
    expect(rows[0].h).not.toContain(token);
  });

  test('a wrong password, wrong section and unknown user all give the same answer', async () => {
    const answers = await Promise.all([
      login({ password: 'wrong' }),
      login({ role: 'caterer' }),
      login({ username: 'nobody' }),
    ]);
    expect(answers.map((res) => res.status)).toEqual([401, 401, 401]);
    expect(new Set(answers.map((res) => res.body.message)).size).toBe(1);
  });

  test('a captcha must be right and works only once', async () => {
    const wrong = await login({ captchaText: 'zzzzz' });
    expect([wrong.status, wrong.body.code]).toEqual([400, 'CAPTCHA_WRONG']);
    const used = await captcha();
    expect((await login(used)).status).toBe(200);
    expect((await login(used)).body.code).toBe('CAPTCHA_WRONG');
  });

  test('a captcha expires', async () => {
    const old = await captcha();
    t.clock.set('2027-01-15T06:11:00Z');
    expect((await login(old)).body.code).toBe('CAPTCHA_WRONG');
  });

  test('5 wrong passwords pause that username for 15 minutes', async () => {
    for (let i = 0; i < 5; i += 1) expect((await login({ password: 'wrong' })).status).toBe(401);
    expect((await login()).status).toBe(429);
    t.clock.set('2027-01-15T06:16:00Z');
    expect((await login()).status).toBe(200);
  });

  test('a deactivated user cannot log in', async () => {
    await t.db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [asha]);
    expect((await login()).status).toBe(401);
  });
});

describe('sessions', () => {
  const user = async (id: number) => (await (await t.as(id)).get('/auth/me')).body.user;

  test('logout ends the session', async () => {
    const client = await t.as(asha);
    await client.post('/auth/logout').expect(204);
    expect((await client.get('/auth/me')).body.user).toBeNull();
  });

  test('deactivating a user ends their session at once', async () => {
    const client = await t.as(asha);
    await t.db.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [asha]);
    expect((await client.get('/auth/me')).body.user).toBeNull();
    expect(await user(asha)).toBeNull();
  });

  test('the admin is signed out after 30 idle minutes, and background refreshes do not count as activity', async () => {
    await seedAdmin(t.db.pool);
    const { rows } = await t.db.pool.query(`SELECT id FROM users WHERE role = 'super_admin'`);
    const admin = await t.as(rows[0].id);
    t.clock.set('2027-01-15T06:20:00Z');
    expect((await admin.get('/auth/me')).body.user).not.toBeNull(); // real activity: now valid until 06:50
    t.clock.set('2027-01-15T06:45:00Z');
    expect((await admin.get('/auth/me').set('X-Idle', '1')).body.user).not.toBeNull();
    t.clock.set('2027-01-15T06:51:00Z');
    expect((await admin.get('/auth/me')).body.user).toBeNull();
  });

  test('a caterer stays signed in for 12 hours and an employee for 30 days', async () => {
    const caterer = await t.as(await makeCaterer(t.db.pool));
    const employee = await t.as(asha);
    t.clock.set('2027-01-15T17:59:00Z');
    expect((await caterer.get('/auth/me').set('X-Idle', '1')).body.user).not.toBeNull();
    t.clock.set('2027-01-15T18:01:00Z');
    expect((await caterer.get('/auth/me')).body.user).toBeNull();
    t.clock.set('2027-02-14T05:59:00Z');
    expect((await employee.get('/auth/me')).body.user).not.toBeNull();
  });

  test('a change request without our header is refused', async () => {
    const client = await t.as(asha);
    const res = await client.post('/auth/logout').unset('X-Requested-With');
    expect([res.status, res.body.code]).toEqual([403, 'BAD_ORIGIN']);
  });
});

describe('passwords', () => {
  test('changing it needs the current one and signs out other devices', async () => {
    const phone = await t.as(asha);
    const laptop = await t.as(asha);
    expect((await phone.post('/auth/password', { current: 'nope', next: 'new-password-1' })).body.code).toBe('WRONG_PASSWORD');
    await phone.post('/auth/password', { current: 'correct-horse', next: 'new-password-1' }).expect(204);
    expect((await phone.get('/auth/me')).body.user).not.toBeNull();
    expect((await laptop.get('/auth/me')).body.user).toBeNull();
    expect((await login({ password: 'new-password-1' })).status).toBe(200);
  });

  test('a short new password is refused with a message for that field', async () => {
    const res = await (await t.as(asha)).post('/auth/password', { current: 'correct-horse', next: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.fields.next).toMatch(/8 characters/);
  });

  test('admin / admin works at first and asks to be changed', async () => {
    await seedAdmin(t.db.pool);
    await seedAdmin(t.db.pool); // a second start must not add another admin
    const res = await login({ role: 'super_admin', username: 'admin', password: 'admin' });
    expect(res.body.user).toMatchObject({ role: 'super_admin', mustChangePassword: true });
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM users WHERE role = 'super_admin'`)).rows[0].n).toBe(1);
  });
});

describe('the super admin’s email', () => {
  const asHr = async () => {
    await seedAdmin(t.db.pool);
    const res = await login({ role: 'super_admin', username: 'admin', password: 'admin' });
    return { first: res.body.user, hr: apiClient(t.app, cookieOf(res).split(';')[0]!) };
  };
  const employee = { name: 'Admin Officer', employeeCode: 'M-9', designation: 'Officer', department: 'Administration', username: 'officer', password: 'officer-pass', email: 'officer@example.com' };

  test('is empty until set, and stays after it is saved', async () => {
    const { first, hr } = await asHr();
    expect(first.email).toBeNull();
    await hr.post('/admin/email', { email: '  hr@example.com ' }).expect(204);
    expect((await hr.get('/auth/me')).body.user.email).toBe('hr@example.com');
    expect((await login({ role: 'super_admin', username: 'admin', password: 'admin' })).body.user.email).toBe('hr@example.com');
  });

  test('must be a valid address, and cannot be emptied', async () => {
    const { hr } = await asHr();
    await hr.post('/admin/email', { email: 'hr@example.com' }).expect(204);
    for (const email of [undefined, '', '   ', 'not-an-address']) {
      const res = await hr.post('/admin/email', { email });
      expect([res.status, Object.keys(res.body.fields)], String(email)).toEqual([400, ['email']]);
    }
    expect((await hr.get('/auth/me')).body.user.email).toBe('hr@example.com');
  });

  test('may be the same as their own employee login, whichever is saved first', async () => {
    const { hr } = await asHr();
    await hr.post('/admin/email', { email: 'OFFICER@example.com' }).expect(204);
    await hr.post('/admin/employees', employee).expect(200);
    await hr.post('/admin/email', { email: employee.email }).expect(204);
  });
});

test('an unknown API address gives a JSON 404', async () => {
  const res = await (await t.as(asha)).get('/nothing-here');
  expect([res.status, res.body.code]).toEqual([404, 'NOT_FOUND']);
});
