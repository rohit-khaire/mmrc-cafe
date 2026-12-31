import Papa from 'papaparse';
import { employeeCreateBody, officialDepartment } from '@mmrc/shared';

export const headers = ['Name','Employee ID','Designation','Department','Email','Has Sodexo','Username','Password'];
const andList = new Intl.ListFormat('en-GB'); // "username, email and employee ID"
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
    const isSodexo = ['yes','true','1'].includes(flag) ? true : ['no','false','0'].includes(flag) ? false : null;
    const values = {
      name: cell(0), employeeCode: cell(1), designation: cell(2), department: cell(3),
      email: cell(4), isSodexo, username: cell(6), password: String(row[positions[7]!] ?? ''),
    };
    const result = employeeCreateBody.safeParse({ ...values, isSodexo: isSodexo ?? undefined });
    // Each may appear once in a file, ignoring capitals. Only a row that is ready takes its values.
    const keys = Object.entries({ username: cell(6), email: cell(4), 'employee ID': cell(1) })
      .map(([what, value]) => ({ what, key: what + ':' + value.toLowerCase() }));
    const repeated = keys.filter(k => seen.has(k.key)).map(k => k.what);
    // Everything wrong with the row is listed, so it can all be put right in one go. One reason for each field.
    const wrong = new Map<PropertyKey, string>();
    const inColumnOrder = () => [...Object.keys(values), 'file'].flatMap(field => wrong.get(field) ?? []);
    if (isSodexo === null) wrong.set('isSodexo', 'Enter Yes or No for Sodexo');
    for (const e of result.error?.issues ?? []) if (!wrong.has(e.path[0]!)) wrong.set(e.path[0]!, e.message);
    if (repeated.length) wrong.set('file', `Duplicate ${andList.format(repeated)} in this file`);
    // With extra cells the values may sit under the wrong headings, so other reasons would mislead.
    const issue = row.length > labels.length ? 'Too many columns, so values may be in the wrong fields' : inColumnOrder().join(', ');
    if (!issue) keys.forEach(k => seen.add(k.key));
    return [{ number: i + 2, label: cell(0) + ' · ' + cell(6), issue, values, data: issue ? undefined : result.data }];
  });
  if (!rows.length || rows.length > 500) throw new Error('Choose a file containing 1 to 500 employees.');
  return rows;
}

/** What the Add employee form starts with for a flagged row. The dropdown takes only an official department. */
export function formValues(values: ReturnType<typeof preview>[number]['values']) {
  return { ...values, department: officialDepartment(values.department) ?? '', isSodexo: values.isSodexo === true };
}
