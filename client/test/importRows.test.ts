import { readFileSync } from 'node:fs';
import { DEPARTMENTS } from '@mmrc/shared';
import { expect, test } from 'vitest';
import { csvRows, formValues, headers, preview } from '../src/admin/importRows.ts';

test('quoted CSV, empty lines, invalid rows and duplicate logins', () => {
  const rows = preview(csvRows(headers.join(',') + '\r\n"Patil, A",001,Manager,Finance,a@example.com,yes,asha,example123\r\n\r\nB,002,Manager,Finance,b@example.com,No,ASHA,example456\r\nC,003,,,,maybe,ccc,example789'));
  expect(rows[0]?.data).toMatchObject({ name:'Patil, A', employeeCode:'001', isSodexo:true });
  expect(rows[1]?.issue).toContain('Duplicate');
  expect(rows[2]?.issue).toContain('Sodexo');
});
test('reordered spreadsheet columns and a blank email', () => {
  const [first, second] = preview([headers.slice().reverse(),
    ['example123','asha',false,'asha@example.com','Finance','Manager',101,'Asha'],
    ['example123','ravi',false,null,'Finance','Manager',102,'Ravi']]);
  expect(first?.data).toMatchObject({employeeCode:'101', isSodexo:false, email:'asha@example.com'});
  expect(second).toMatchObject({ issue:'Email is required', data:undefined });
  expect(() => preview([['Name']])).toThrow();
});

/** A complete row, so each test below changes only what it is about. */
const line = (id: string, email: string, login: string, password = 'example123') =>
  `Asha Patil,${id},Manager,Finance,${email},no,${login},${password}`;
const load = (...lines: string[]) => preview(csvRows([headers.join(','), ...lines].join('\r\n')));
const issues = (...lines: string[]) => load(...lines).map(r => r.issue);

test('an email repeated in different capitals is flagged', () => {
  expect(issues(line('E1', 'asha@example.com', 'asha'), line('E2', 'Asha@Example.COM', 'ravi')))
    .toEqual(['', 'Duplicate email in this file']);
});
test('an employee ID repeated in different capitals is flagged', () => {
  expect(issues(line('MMRC7', 'a@example.com', 'asha'), line('mmrc7', 'b@example.com', 'ravi')))
    .toEqual(['', 'Duplicate employee ID in this file']);
});
test('the message names everything that is repeated', () => {
  expect(issues(
    line('E1', 'a@example.com', 'asha'),
    line('E2', 'b@example.com', 'ASHA'),
    line('e1', 'A@example.com', 'asha'),
  )).toEqual(['', 'Duplicate username in this file', 'Duplicate username, email and employee ID in this file']);
});
test('a blank email is flagged', () => {
  expect(load(line('E1', '', 'asha'))[0]).toMatchObject({ issue: 'Email is required', data: undefined });
});
test('a blank employee ID is flagged, not made from the name', () => {
  expect(load(line('', 'a@example.com', 'asha'))[0]).toMatchObject({ issue: 'Employee ID is required', data: undefined });
});
test('an invalid row does not take its email', () => {
  const [bad, good] = load(line('E1', 'a@example.com', 'asha', 'short'), line('E2', 'a@example.com', 'ravi'));
  expect(bad?.issue).toBe('Password needs at least 8 characters');
  expect(good).toMatchObject({ issue: '', data: { email: 'a@example.com' } });
});

test('a department is saved with its official spelling, and an unknown one is flagged', () => {
  const rows = preview(csvRows([headers.join(','),
    'Asha Patil,E1,Manager,FINANCE,a@example.com,no,asha,example123', 'Ravi,E2,Manager,Rolling Stock,b@example.com,no,ravi,example123'].join('\r\n')));
  expect(rows[0]?.data?.department).toBe('Finance');
  expect(rows[1]?.issue).toBe('"Rolling Stock" is not on the department list');
});
test('a blank designation or department is flagged', () => {
  expect(preview(csvRows([headers.join(','),
    'A,E1,,Finance,a@example.com,no,aaa,example123', 'B,E2,Manager,,b@example.com,no,bbb,example123',
    'C,E3,  ,,c@example.com,no,ccc,example123'].join('\r\n'))).map(r => r.issue))
    .toEqual(['Designation is required', 'Department is required', 'Designation is required, Department is required']);
});

test('every reason for a row is listed together', () => {
  expect(issues('Asha,,Manager,Rolling Stock,,maybe,asha,short')).toEqual([[
    'Employee ID is required', '"Rolling Stock" is not on the department list', 'Email is required',
    'Enter Yes or No for Sodexo', 'Password needs at least 8 characters',
  ].join(', ')]);
});
test('a duplicate is listed along with the row’s other faults', () => {
  expect(issues(line('E1', 'a@example.com', 'asha'), line('E2', 'a@example.com', 'ravi', 'short'))[1])
    .toBe('Password needs at least 8 characters, Duplicate email in this file');
});
test('a row with any one field empty is not created, and the reason names it', () => {
  const full = ['Asha Patil', 'E1', 'Manager', 'Finance', 'a@example.com', 'no', 'asha', 'example123'];
  const reasons = ['Name is required', 'Employee ID is required', 'Designation is required', 'Department is required',
    'Email is required', 'Enter Yes or No for Sodexo', 'Username is required', 'Password is required'];
  reasons.forEach((reason, column) => {
    const [row] = load(full.map((value, i) => (i === column ? '' : value)).join(','));
    expect(row).toMatchObject({ issue: reason, data: undefined });
  });
});

test('"Fill details" keeps the row values and picks only an official department', () => {
  const [known, unknown] = preview([headers,
    ['Asha', '1', '', 'FINANCE', 'a@example.com', 'yes', 'asha', 'example123'],
    ['Ravi', '2', 'Clerk', 'Accounts', 'r@example.com', 'maybe', 'ravi', 'example123']]);
  expect(formValues(known!.values)).toMatchObject({ name: 'Asha', department: 'Finance', isSodexo: true, password: 'example123' });
  expect(formValues(unknown!.values)).toMatchObject({ designation: 'Clerk', department: '', isSodexo: false });
});

test('every row of the demo file can be imported and every official department is used', () => {
  const rows = preview(csvRows(readFileSync(new URL('../../demo_csv_500.csv', import.meta.url), 'utf8')));
  expect(rows).toHaveLength(500);
  expect(rows.filter(r => r.issue)).toEqual([]);
  // The file must already use the official spelling, not one the import would correct.
  expect(new Set(rows.map(r => r.values.department))).toEqual(new Set(DEPARTMENTS));
});
