import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { balances, makeAdmin, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient;
beforeAll(async () => void (t = await testApp()));
afterAll(() => t.db.close());
beforeEach(async () => {
  await t.db.reset();
  t.clock.set('2027-01-15T06:00:00Z');
  hr = await t.as(await makeAdmin(t.db.pool));
});

const peon = { name: 'Ramesh Kale', department: 'Finance', email: 'ramesh@example.com', username: 'ramesh', password: 'ramesh-123' };
const vendor = { businessName: 'Metro Foods', email: 'metro@example.com', username: 'metrofoods', password: 'metro-1234' };

describe('employees', () => {
  test('one without an employee ID can be added and gets the full allowance', async () => {
    const res = await hr.post('/admin/employees', peon);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Ramesh Kale', employeeCode: null, email: 'ramesh@example.com', isSodexo: false, isActive: true });
    expect(await balances(t.db.pool, res.body.id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });
  });

  test('email is required and must be valid when adding or updating an employee', async () => {
    const { email: _, ...withoutEmail } = peon;
    for (const body of [withoutEmail, { ...peon, email: '' }, { ...peon, email: '   ' }, { ...peon, email: 'not-an-email' }]) {
      const res = await hr.post('/admin/employees', body);
      expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['email']]);
    }
    const { body: created } = await hr.post('/admin/employees', peon).expect(200);
    const patch = await hr.patch(`/admin/employees/${created.id}`, { ...created, email: '' });
    expect([patch.status, Object.keys(patch.body.fields)]).toEqual([400, ['email']]);
  });

  test('a new joinee gets custom Food & Tea for this month, then normal allowance next month', async () => {
    const created = await hr.post('/admin/employees', {
      ...peon,
      initialAllowance: { foodPaise: 50000, teaPaise: 30000 },
    }).expect(200);
    expect(await balances(t.db.pool, created.body.id)).toEqual({ food: 50000, tea: 30000, outstanding: 0 });
    const txn = await t.db.pool.query(
      `SELECT type, note, actor_id FROM transactions WHERE employee_id = $1 AND type = 'allowance'`,
      [created.body.id],
    );
    expect(txn.rows).toHaveLength(1);
    expect(txn.rows[0].note).toContain('New joinee');

    // Reactivating in the same month does not credit a second allowance.
    await hr.delete(`/admin/employees/${created.body.id}`).expect(204);
    await hr.post(`/admin/employees/${created.body.id}/reactivate`).expect(204);
    expect(await balances(t.db.pool, created.body.id)).toEqual({ food: 50000, tea: 30000, outstanding: 0 });

    // Next month: remaining balance lapses and normal full allowance (₹1,000 + ₹600) is credited.
    t.clock.set('2027-02-01T06:00:00Z');
    await hrAgain();
    await hr.patch(`/admin/employees/${created.body.id}`, { ...created.body }).expect(200);
    expect(await balances(t.db.pool, created.body.id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });

    // Sodexo new joinee: Food must be 0, Tea up to ₹600, then ₹0 + ₹600 next month.
    const badSodexo = await hr.post('/admin/employees', {
      ...peon,
      username: 'sodexo_new',
      isSodexo: true,
      initialAllowance: { foodPaise: 10000, teaPaise: 20000 },
    });
    expect([badSodexo.status, Object.keys(badSodexo.body.fields)]).toEqual([400, ['initialAllowance.foodPaise']]);

    const sodexoNew = await hr.post('/admin/employees', {
      ...peon,
      username: 'sodexo_new',
      email: 'sodexo_new@example.com',
      isSodexo: true,
      initialAllowance: { foodPaise: 0, teaPaise: 25000 },
    }).expect(200);
    expect(await balances(t.db.pool, sodexoNew.body.id)).toEqual({ food: 0, tea: 25000, outstanding: 0 });

    // Cannot exceed normal monthly allowance.
    const tooHigh = await hr.post('/admin/employees', {
      ...peon,
      username: 'too_high',
      email: 'too_high@example.com',
      initialAllowance: { foodPaise: 100001, teaPaise: 60001 },
    });
    expect([tooHigh.status, Object.keys(tooHigh.body.fields).sort()]).toEqual([
      400,
      ['initialAllowance.foodPaise', 'initialAllowance.teaPaise'],
    ]);
  });

  test('monthly wallet allowance change applies from next month without affecting current month', async () => {
    const initial = await hr.get('/admin/allowance').expect(200);
    expect(initial.body).toMatchObject({
      currentMonth: '2027-01-01',
      current: { food: 100000, tea: 60000 },
      nextMonth: '2027-02-01',
      scheduled: null,
    });

    const emp1 = await hr.post('/admin/employees', peon).expect(200);
    const sodexoEmp = await hr.post('/admin/employees', { ...peon, username: 'sita', email: 'sita@example.com', isSodexo: true }).expect(200);

    // Schedule new allowance for February (₹1,200 Food + ₹700 Tea = ₹1,900).
    const firstSave = await hr.put('/admin/allowance', { foodPaise: 150000, teaPaise: 80000 }).expect(200);
    expect(firstSave.body.scheduled).toEqual({ food: 150000, tea: 80000 });
    const updated = await hr.put('/admin/allowance', { foodPaise: 120000, teaPaise: 70000 }).expect(200);
    expect(updated.body).toMatchObject({
      current: { food: 100000, tea: 60000 },
      scheduled: { food: 120000, tea: 70000 },
    });

    // Another employee added in January still receives January's allowance (₹1,000 + ₹600).
    const emp2 = await hr.post('/admin/employees', { ...peon, username: 'jan_late', email: 'jan_late@example.com' }).expect(200);
    expect(await balances(t.db.pool, emp2.body.id)).toEqual({ food: 100000, tea: 60000, outstanding: 0 });

    // On Feb 1st, everyone lapses leftover Jan funds and receives the new Feb allowance.
    t.clock.set('2027-02-01T06:00:00Z');
    await hrAgain();
    const febSettings = await hr.get('/admin/allowance').expect(200);
    expect(febSettings.body).toMatchObject({
      currentMonth: '2027-02-01',
      current: { food: 120000, tea: 70000 },
      nextMonth: '2027-03-01',
      scheduled: null,
    });
    await hr.patch(`/admin/employees/${emp1.body.id}`, { ...emp1.body }).expect(200);
    await hr.patch(`/admin/employees/${sodexoEmp.body.id}`, { ...sodexoEmp.body }).expect(200);
    expect(await balances(t.db.pool, emp1.body.id)).toEqual({ food: 120000, tea: 70000, outstanding: 0 });
    expect(await balances(t.db.pool, sodexoEmp.body.id)).toEqual({ food: 0, tea: 70000, outstanding: 0 });

    // New joinee in February can now receive up to the new ₹1,200 Food / ₹700 Tea cap.
    const febJoinee = await hr.post('/admin/employees', {
      ...peon,
      username: 'feb_new',
      email: 'feb_new@example.com',
      initialAllowance: { foodPaise: 110000, teaPaise: 65000 },
    }).expect(200);
    expect(await balances(t.db.pool, febJoinee.body.id)).toEqual({ food: 110000, tea: 65000, outstanding: 0 });
  });

  test('department must be one of the 13 allowed values (case-insensitive)', async () => {
    const { department: _, ...withoutDept } = peon;
    for (const body of [withoutDept, { ...peon, department: '' }, { ...peon, department: 'Rolling Stock' }]) {
      const res = await hr.post('/admin/employees', body);
      expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['department']]);
    }
    const created = await hr.post('/admin/employees', { ...peon, department: 'maintainance staff (vendor)' }).expect(200);
    expect(created.body.department).toBe('Maintainance Staff (Vendor)');
    const patch = await hr.patch(`/admin/employees/${created.body.id}`, { ...created.body, department: 'Unknown Dept' });
    expect([patch.status, Object.keys(patch.body.fields)]).toEqual([400, ['department']]);
  });

  test('two employees can both have no employee ID, but a real ID is unique', async () => {
    await hr.post('/admin/employees', { ...peon, employeeCode: '' }).expect(200);
    await hr.post('/admin/employees', { ...peon, username: 'suresh', email: 'suresh@example.com', employeeCode: 'M-1' }).expect(200);
    const res = await hr.post('/admin/employees', { ...peon, username: 'mahesh', email: 'mahesh@example.com', employeeCode: 'm-1' });
    expect([res.status, Object.keys(res.body.fields)]).toEqual([409, ['employeeCode']]);
  });

  test('employee email must be unique (case-insensitive) for clean SSO', async () => {
    const first = await hr.post('/admin/employees', peon).expect(200);
    const dup = await hr.post('/admin/employees', { ...peon, username: 'other', email: 'RAMESH@EXAMPLE.COM' });
    expect([dup.status, dup.body.fields.email]).toEqual([409, 'Another employee already has this email']);
    const second = await hr.post('/admin/employees', { ...peon, username: 'other', email: 'other@example.com' }).expect(200);
    const patchDup = await hr.patch(`/admin/employees/${second.body.id}`, { ...second.body, email: 'Ramesh@example.com' });
    expect([patchDup.status, patchDup.body.fields.email]).toEqual([409, 'Another employee already has this email']);
    // Updating an employee while keeping their own email succeeds.
    await hr.patch(`/admin/employees/${first.body.id}`, { ...first.body, designation: 'Clerk' }).expect(200);
  });

  test('a username that is taken is refused and leaves nothing behind', async () => {
    await hr.post('/admin/employees', peon).expect(200);
    const res = await hr.post('/admin/employees', { ...peon, username: 'RAMESH', email: 'other@example.com' });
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
  const { email: _, ...vendorWithoutEmail } = vendor;
  for (const invalid of [vendorWithoutEmail, { ...vendor, email: '' }, { ...vendor, email: 'bad' }]) {
    const res = await hr.post('/admin/caterers', invalid);
    expect([res.status, Object.keys(res.body.fields)]).toEqual([400, ['email']]);
  }
  const { body } = await hr.post('/admin/caterers', vendor).expect(200);
  expect(body).toMatchObject({ businessName: 'Metro Foods', email: 'metro@example.com', isActive: true });
  const cleared = await hr.patch(`/admin/caterers/${body.id}`, { ...body, email: '' });
  expect([cleared.status, Object.keys(cleared.body.fields)]).toEqual([400, ['email']]);
  const edited = await hr.patch(`/admin/caterers/${body.id}`, { ...body, phone: '022 1234' });
  expect(edited.body.phone).toBe('022 1234');
  await hr.delete(`/admin/caterers/${body.id}`).expect(204);
  expect((await hr.get('/admin/caterers')).body.rows).toEqual([]);
  await hr.post(`/admin/caterers/${body.id}/reactivate`).expect(204);
  expect((await hr.get('/admin/caterers')).body.total).toBe(1);
  // An employee's address can't be used to reach a vendor.
  expect((await hr.patch(`/admin/employees/${body.id}`, { name: 'X', department: 'Finance', email: 'x@example.com', username: 'xyz' })).status).toBe(404);
});

async function hrAgain() {
  hr = await t.as(await makeAdmin(t.db.pool)); // the old session has expired by then
}
