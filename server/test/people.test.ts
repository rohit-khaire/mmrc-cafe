import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { balances, makeAdmin, makeEmployee, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  hr = await t.as(await makeAdmin(t.db.pool));
});

const post = { designation: 'Assistant', department: 'Finance' };
const peon = { name: 'Ramesh Kale', employeeCode: 'M-100', ...post, email: 'ramesh@example.com', username: 'ramesh', password: 'ramesh-123' };
const vendor = { businessName: 'Metro Foods', email: 'accounts@metrofoods.example', username: 'metrofoods', password: 'metro-1234' };
/** A second person, with their own login, email and ID. */
const other = (username: string) => ({ ...peon, username, email: `${username}@example.com`, employeeCode: `M-${username}` });

describe('employees', () => {
  test('one without an MMRC ID can be added and gets the full allowance', async () => {
    const res = await hr.post('/admin/employees', { ...peon, employeeCode: undefined, noMmrcId: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Ramesh Kale', employeeCode: 'ramesh.kale', email: 'ramesh@example.com', isSodexo: false, isActive: true });
    expect(await balances(t.db.pool, res.body.id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
  });

  test('an employee ID is compulsory, and unique whatever the letter case', async () => {
    for (const employeeCode of [undefined, null, '', '   ']) {
      const none = await hr.post('/admin/employees', { ...peon, employeeCode });
      expect([none.status, none.body.fields], String(employeeCode)).toEqual([400, { employeeCode: 'Employee ID is required' }]);
    }
    await hr.post('/admin/employees', { ...other('suresh'), employeeCode: 'M-1' }).expect(200);
    const res = await hr.post('/admin/employees', { ...other('mahesh'), employeeCode: 'm-1' });
    expect([res.status, Object.keys(res.body.fields)]).toEqual([409, ['employeeCode']]);
  });

  test('designation and department are compulsory, when adding and editing', async () => {
    const both = { designation: 'Designation is required', department: 'Department is required' };
    for (const empty of [undefined, null, '', '   ']) {
      const res = await hr.post('/admin/employees', { ...peon, designation: empty, department: empty });
      expect([res.status, res.body.fields], String(empty)).toEqual([400, both]);
    }
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM employees`)).rows[0].n).toBe(0);
    const { body } = await hr.post('/admin/employees', peon).expect(200);
    const res = await hr.patch(`/admin/employees/${body.id}`, { ...body, designation: '', department: '' });
    expect([res.status, res.body.fields]).toEqual([400, both]);
  });

  test('a username that is taken is refused and leaves nothing behind', async () => {
    await hr.post('/admin/employees', peon).expect(200);
    const res = await hr.post('/admin/employees', { ...peon, username: 'RAMESH' });
    expect([res.status, res.body.fields.username]).toEqual([409, 'This username is already taken']);
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM employees`)).rows[0].n).toBe(1);
  });

  test('a Sodexo change leaves this month alone and applies from the next 1st', async () => {
    const { body } = await hr.post('/admin/employees', peon);
    await hr.patch(`/admin/employees/${body.id}`, { ...body, isSodexo: true }).expect(200);
    expect((await balances(t.db.pool, body.id)).food).toBe(100000);
    t.clock.set('2027-02-01T06:00:00Z');
    await hrAgain();
    await hr.patch(`/admin/employees/${body.id}`, { ...body, isSodexo: true }).expect(200); // any use refills the account
    expect(await balances(t.db.pool, body.id)).toEqual({ food: 0, tea: 60000, outstanding: 0 });
  });

  test('a Sodexo change saved on the 1st, before the refill has run, still applies from the next 1st', async () => {
    const { body } = await hr.post('/admin/employees', peon);
    t.clock.set('2027-02-01T06:00:00Z');
    await hrAgain();
    await hr.patch(`/admin/employees/${body.id}`, { ...body, isSodexo: true }).expect(200);
    expect((await balances(t.db.pool, body.id)).food).toBe(100000);
  });

  test('deleting signs the employee out, keeps the record, and can be undone', async () => {
    const { body } = await hr.post('/admin/employees', peon);
    const ramesh = await t.as(body.id);
    await hr.delete(`/admin/employees/${body.id}`).expect(204);
    expect((await ramesh.get('/auth/me')).body.user).toBeNull();
    expect((await hr.get('/admin/employees')).body.total).toBe(0);
    expect((await hr.get('/admin/employees?status=inactive')).body.rows[0]).toMatchObject({ name: 'Ramesh Kale', isActive: false });
    await hr.post(`/admin/employees/${body.id}/reactivate`).expect(204);
    expect((await hr.get('/admin/employees')).body.total).toBe(1);
    expect((await balances(t.db.pool, body.id)).food).toBe(100000);
  });

  test('a new password signs the employee out, and other edits do not', async () => {
    const { body } = await hr.post('/admin/employees', peon);
    const ramesh = await t.as(body.id);
    await hr.patch(`/admin/employees/${body.id}`, { ...body, designation: 'Peon' }).expect(200);
    expect((await ramesh.get('/auth/me')).body.user).not.toBeNull();
    await hr.patch(`/admin/employees/${body.id}`, { ...body, password: 'another-pass' }).expect(200);
    expect((await ramesh.get('/auth/me')).body.user).toBeNull();
  });

  test('search finds by name, department or ID, and treats % as text', async () => {
    await hr.post('/admin/employees', { ...peon, department: 'Administration', employeeCode: 'M-77' });
    for (const q of ['rames', 'admin', 'm-77']) expect((await hr.get(`/admin/employees?q=${q}`)).body.total, q).toBe(1);
    expect((await hr.get('/admin/employees?q=%25')).body.total).toBe(0);
  });

  test('changes are logged without the password', async () => {
    await hr.post('/admin/employees', peon);
    const { rows } = await t.db.pool.query(`SELECT action, details::text AS details FROM audit_log`);
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('employee.create');
    expect(rows[0].details).not.toContain('ramesh-123');
  });
});

test('a vendor can be added, edited, deleted and brought back', async () => {
  const { body } = await hr.post('/admin/caterers', vendor).expect(200);
  expect(body).toMatchObject({ businessName: 'Metro Foods', isActive: true });
  const edited = await hr.patch(`/admin/caterers/${body.id}`, { ...body, phone: '022 1234' });
  expect(edited.body.phone).toBe('022 1234');
  await hr.delete(`/admin/caterers/${body.id}`).expect(204);
  expect((await hr.get('/admin/caterers')).body.rows).toEqual([]);
  await hr.post(`/admin/caterers/${body.id}/reactivate`).expect(204);
  expect((await hr.get('/admin/caterers')).body.total).toBe(1);
  // An employee's address can't be used to reach a vendor.
  expect((await hr.patch(`/admin/employees/${body.id}`, { name: 'X', employeeCode: 'X-1', ...post, email: 'x@example.com', username: 'xyz' })).status).toBe(404);
});

describe('No MMRC ID', () => {
  const ticked = (username: string, name: string) => ({ ...other(username), name, employeeCode: undefined, noMmrcId: true });
  const add = async (username: string, name: string) => (await hr.post('/admin/employees', ticked(username, name)).expect(200)).body;

  test.each([
    ['Ramesh Patil', 'ramesh.patil'],
    ['  RAMESH   Kumar  PATIL ', 'ramesh.patil'],
    ['R.K. D’Souza', 'r.dsouza'],
    ['Bhola', 'bhola'],
    ['रमेश पाटील', 'रमेश.पाटील'],
  ])('makes the ID of %j', async (name, code) => {
    expect((await add('one', name)).employeeCode).toBe(code);
  });

  test('picks the next free number, counting deleted employees and any letter case', async () => {
    const first = (await hr.post('/admin/employees', { ...other('old'), employeeCode: 'Ramesh.Patil' }).expect(200)).body;
    await hr.delete(`/admin/employees/${first.id}`).expect(204);
    expect((await add('two', 'Ramesh Patil')).employeeCode).toBe('ramesh.patil2');
    const third = await add('three', 'Ramesh Patil');
    expect(third.employeeCode).toBe('ramesh.patil3');
    // Ticking it again on an edit keeps their own number.
    const edit = await hr.patch(`/admin/employees/${third.id}`, { ...third, noMmrcId: true }).expect(200);
    expect(edit.body.employeeCode).toBe('ramesh.patil3');
  });

  test('shows the ID before saving, and ignores anything typed', async () => {
    const shown = async (query = '') => (await hr.get(`/admin/employees/free-code?name=Ramesh%20Patil${query}`).expect(200)).body.employeeCode;
    expect(await shown()).toBe('ramesh.patil');
    const one = (await hr.post('/admin/employees', { ...ticked('one', 'Ramesh Patil'), employeeCode: 'typed' }).expect(200)).body;
    expect(one.employeeCode).toBe('ramesh.patil');
    expect(await shown()).toBe('ramesh.patil2');
    expect(await shown(`&id=${one.id}`)).toBe('ramesh.patil');
  });

  test('gives different numbers to the same name saved at the same moment', async () => {
    const results = await Promise.all(['one', 'two', 'three', 'four'].map((username) => hr.post('/admin/employees', ticked(username, 'Ramesh Patil'))));
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(results.map((res) => res.body.employeeCode).sort()).toEqual(['ramesh.patil', 'ramesh.patil2', 'ramesh.patil3', 'ramesh.patil4']);
  });

  test('a name with no letters or numbers needs a typed ID', async () => {
    const res = await hr.post('/admin/employees', ticked('one', '---'));
    expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['employeeCode']]);
    expect((await t.db.pool.query(`SELECT count(*) AS n FROM employees`)).rows[0].n).toBe(0);
  });
});

describe('email', () => {
  const addresses = async (id: number) => (await t.db.pool.query(
    `SELECT u.email AS login, coalesce(e.email, c.email) AS record
       FROM users u LEFT JOIN employees e ON e.user_id = u.id LEFT JOIN caterers c ON c.user_id = u.id WHERE u.id = $1`, [id])).rows[0];
  const count = async () => (await t.db.pool.query(`SELECT count(*) AS n FROM users WHERE role <> 'super_admin'`)).rows[0].n;

  test.each([['/admin/employees', peon], ['/admin/caterers', vendor]])('is compulsory and must be valid on %s, when adding and editing', async (path, person) => {
    for (const email of [undefined, null, '', '   ', 'not-an-address']) {
      const res = await hr.post(path, { ...person, email });
      expect([res.status, Object.keys(res.body.fields)], String(email)).toEqual([400, ['email']]);
    }
    expect(await count()).toBe(0);
    const { body } = await hr.post(path, person).expect(200);
    const res = await hr.patch(`${path}/${body.id}`, { ...body, email: '' });
    expect([res.status, res.body.fields.email]).toEqual([400, 'Email is required']);
  });

  test('is saved on the login and on the record, when adding and editing', async () => {
    for (const [path, person] of [['/admin/employees', peon], ['/admin/caterers', vendor]] as const) {
      const { body } = await hr.post(path, person).expect(200);
      expect(await addresses(body.id)).toEqual({ login: person.email, record: person.email });
      await hr.patch(`${path}/${body.id}`, { ...body, email: `  New.${person.email}  ` }).expect(200);
      expect(await addresses(body.id)).toEqual({ login: `New.${person.email}`, record: `New.${person.email}` });
    }
  });

  test('belongs to one employee or vendor only, whatever the letter case', async () => {
    const first = (await hr.post('/admin/employees', peon).expect(200)).body;
    const taken = { ...other('suresh'), email: 'RAMESH@Example.COM' };
    for (const res of [
      await hr.post('/admin/employees', taken),
      await hr.post('/admin/caterers', { ...vendor, email: taken.email }),
    ]) {
      expect([res.status, Object.keys(res.body.fields)]).toEqual([409, ['email']]);
      expect(res.body.fields.email).toMatch(/already belongs/);
    }
    expect(await count()).toBe(1);

    const caterer = (await hr.post('/admin/caterers', vendor).expect(200)).body;
    const edit = await hr.patch(`/admin/caterers/${caterer.id}`, { ...caterer, email: peon.email });
    expect([edit.status, Object.keys(edit.body.fields)]).toEqual([409, ['email']]);
    expect(await addresses(caterer.id)).toEqual({ login: vendor.email, record: vendor.email });

    // A deleted person can be brought back, so their address stays theirs.
    await hr.delete(`/admin/employees/${first.id}`).expect(204);
    expect((await hr.post('/admin/employees', taken)).status).toBe(409);
  });

  test('left off the login as a duplicate can be kept by its owners but not taken by anyone new', async () => {
    // As the migration leaves two records that shared an address: on the record, not on the login.
    const one = await makeEmployee(t.db.pool, { username: 'one', email: 'shared@example.com' });
    const two = await makeEmployee(t.db.pool, { username: 'two', email: 'Shared@example.com' });

    const stranger = await hr.post('/admin/employees', { ...peon, email: 'shared@example.com' });
    expect([stranger.status, Object.keys(stranger.body.fields)]).toEqual([409, ['email']]);

    const edit = (id: number, username: string, email: string) =>
      hr.patch(`/admin/employees/${id}`, { name: 'Asha Patil', employeeCode: username, ...post, email, username });
    await edit(one, 'one', 'shared@example.com').expect(200); // the first one saved gets it
    expect((await edit(two, 'two', 'Shared@example.com')).body.fields.email).toMatch(/already belongs/);
    await edit(two, 'two', 'two@example.com').expect(200);
  });
});

async function hrAgain() {
  hr = await t.as(await makeAdmin(t.db.pool)); // the old session has expired by then
}
