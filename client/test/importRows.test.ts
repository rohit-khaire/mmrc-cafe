import { expect, test } from 'vitest';
import { csvRows, headers, preview, validateRows } from '../src/admin/importRows.ts';

test('quoted CSV, empty lines, invalid rows and duplicate logins', () => {
  const rows = preview(csvRows(headers.join(',') + '\r\n"Patil, A",001,,finance,a@example.com,yes,asha,example123\r\n\r\nB,002,,Finance,b@example.com,No,ASHA,example456\r\nC,003,,Security,c@example.com,maybe,ccc,example789\r\nD,004,,Security,,No,ddd,example000\r\nE,005,,Rolling Stock,e@example.com,No,eee,example111\r\nF,006,,,f@example.com,No,fff,example222\r\nG,007,,Finance,A@EXAMPLE.COM,No,ggg,example333'));
  expect(rows[0]?.data).toMatchObject({ name:'Patil, A', employeeCode:'001', department:'Finance', email:'a@example.com', isSodexo:true });
  expect(rows[1]?.issue).toContain('Duplicate');
  expect(rows[1]?.fields.username).toContain('Duplicate');
  expect(rows[2]?.issue).toContain('Sodexo');
  expect(rows[2]?.fields.isSodexo).toContain('Sodexo');
  expect(rows[3]?.issue).toContain('Email is required');
  expect(rows[3]?.fields.email).toBe('Email is required');
  expect(rows[4]?.issue).toContain('Invalid department "Rolling Stock"');
  expect(rows[4]?.fields.department).toContain('Rolling Stock');
  expect(rows[4]?.data).toBeUndefined();
  expect(rows[5]?.issue).toContain('Department is required');
  expect(rows[5]?.fields.department).toBe('Department is required');
  expect(rows[5]?.data).toBeUndefined();
  expect(rows[6]?.issue).toContain('Duplicate email');
  expect(rows[6]?.fields.email).toContain('Duplicate email');
  expect(rows[6]?.data).toBeUndefined();
});

test('fixing a single flagged row re-validates it and clears its issue', () => {
  const rows = preview(csvRows(headers.join(',') + '\r\nE,005,,Rolling Stock,,No,eee,example111'));
  expect(rows[0]?.fields).toMatchObject({
    department: 'Invalid department "Rolling Stock". Choose one of the allowed departments.',
    email: 'Email is required',
  });
  const fixed = validateRows([{
    ...rows[0]!,
    raw: { ...rows[0]!.raw, department: 'finance', email: 'e@example.com' },
  }]);
  expect(fixed[0]?.issue).toBe('');
  expect(fixed[0]?.fields).toEqual({});
  expect(fixed[0]?.data).toMatchObject({ name: 'E', department: 'Finance', email: 'e@example.com', username: 'eee' });
});

test('reordered spreadsheet columns and optional blanks', () => {
  const [first] = preview([headers.slice().reverse(), ['example123','asha',false,'a@example.com','house - keeping agency',null,101,'Asha']]);
  expect(first?.data).toMatchObject({employeeCode:'101', department:'House - Keeping Agency', isSodexo:false, email:'a@example.com'});
  expect(() => preview([['Name']])).toThrow();
});
