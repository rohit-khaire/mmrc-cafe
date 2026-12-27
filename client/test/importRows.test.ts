import { expect, test } from 'vitest';
import { csvRows, headers, preview } from '../src/admin/importRows.ts';

test('quoted CSV, empty lines, invalid rows and duplicate logins', () => {
  const rows = preview(csvRows(headers.join(',') + '\r\n"Patil, A",001,,,a@example.com,yes,asha,example123\r\n\r\nB,002,,,,No,ASHA,example456\r\nC,003,,,,maybe,ccc,example789'));
  expect(rows[0]?.data).toMatchObject({ name:'Patil, A', employeeCode:'001', isSodexo:true });
  expect(rows[1]?.issue).toContain('Duplicate');
  expect(rows[2]?.issue).toContain('Sodexo');
});
test('reordered spreadsheet columns and optional blanks', () => {
  const [first] = preview([headers.slice().reverse(), ['example123','asha',false,null,null,null,101,'Asha']]);
  expect(first?.data).toMatchObject({employeeCode:'101', isSodexo:false, email:null});
  expect(() => preview([['Name']])).toThrow();
});
