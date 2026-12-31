import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeAdmin, makeEmployee, testApp, type ApiClient, type TestApp } from './helpers.ts';

let t: TestApp;
let hr: ApiClient;
beforeAll(async () => {
  t = await testApp();
  hr = await t.as(await makeAdmin(t.db.pool));
});
afterAll(() => t.db.close());

const known = [
  ['FINANCE', 'Finance'], ['Systems', 'Systems'], ['systems / o&m', 'Systems/O&M'],
  ['it & erp agency staff  (it)', 'IT & ERP Agency Staff (IT)'], ['House - Keeping Agency', 'House-Keeping Agency'],
  ['Maintainance staff (Vendor)', 'Maintenance Staff (Vendor)'], ['Auditors', 'Others'], ['intern', 'Others'],
] as const;
const unknown = ['IT', 'Admin', 'Finance Department', 'Auditors, Interns'];
const person = (n: number, department: string) =>
  ({ name: 'Asha Patil', employeeCode: `D-${n}`, designation: 'Manager', email: `d${n}@example.com`, username: `dept${n}`, password: 'example123', department });

test('the server saves the official spelling and refuses other names', async () => {
  for (const [n, [typed, saved]] of known.entries()) {
    expect((await hr.post('/admin/employees', person(n, typed))).body.department, typed).toBe(saved);
  }
  for (const [n, typed] of unknown.entries()) {
    const res = await hr.post('/admin/employees', person(100 + n, typed));
    expect([res.status, res.body.fields.department], typed).toEqual([400, `"${typed}" is not on the department list`]);
  }
});

test('migration 004 renames old values the same way and leaves the rest', async () => {
  const cases = [...known, ...unknown.map((name) => [name, name] as const)];
  const ids: number[] = [];
  for (const [typed] of cases) ids.push(await makeEmployee(t.db.pool, { department: typed }));
  await t.db.pool.query(await readFile(new URL('../migrations/004_departments.sql', import.meta.url), 'utf8'));
  for (const [i, [typed, saved]] of cases.entries()) {
    const { rows } = await t.db.pool.query('SELECT department FROM employees WHERE user_id = $1', [ids[i]]);
    expect(rows[0].department, typed).toBe(saved);
  }
});
