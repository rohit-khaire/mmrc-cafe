import Papa from 'papaparse';
import { employeeCreateBody } from '@mmrc/shared';

export const headers = ['Name','Employee ID','Designation','Department','Email','Has Sodexo','Username','Password'];
export function csvRows(text: string) {
  const result = Papa.parse<string[]>(text, { delimiter: ',', skipEmptyLines: false });
  if (result.errors.length) throw new Error('Invalid CSV quoting. Check the file and try again.');
  return result.data;
}

export function preview(table: unknown[][]) {
  const normalize = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[ _-]/g, '');
  const labels = (table[0] ?? []).map(normalize);
  const positions = headers.map(h => labels.indexOf(normalize(h)));
  if (positions.some(i => i < 0) || new Set(labels).size !== labels.length || labels.length !== headers.length)
    throw new Error('Use the eight column headings in the template. Columns can be reordered.');
  const seen = new Set<string>();
  const rows = table.slice(1).flatMap((row, i) => {
    if (!row.some(v => String(v ?? '').trim())) return [];
    const cell = (j: number) => String(row[positions[j]!] ?? '').trim();
    const flag = cell(5).toLowerCase();
    const result = employeeCreateBody.safeParse({
      name: cell(0), employeeCode: cell(1), designation: cell(2), department: cell(3),
      email: cell(4), isSodexo: ['yes','true','1'].includes(flag) ? true :
        ['no','false','0'].includes(flag) ? false : undefined,
      username: cell(6), password: String(row[positions[7]!] ?? ''),
    });
    const keys = ['login-' + cell(6).toLowerCase()];
    if (cell(1)) keys.push('id-' + cell(1).toLowerCase());
    let issue = '';
    if (row.length > labels.length) issue = 'Too many columns';
    else if (!['yes','no','true','false','1','0'].includes(flag)) issue = 'Enter Yes or No for Sodexo';
    else if (!result.success) issue = result.error.issues.map(e => e.message).join(', ');
    else if (keys.some(k => seen.has(k))) issue = 'Duplicate username or ID in this file';
    if (!issue) keys.forEach(k => seen.add(k));
    return [{ number: i + 2, label: cell(0) + ' · ' + cell(6), issue, data: issue ? undefined : result.data }];
  });
  if (!rows.length || rows.length > 500) throw new Error('Choose a file containing 1 to 500 employees.');
  return rows;
}
