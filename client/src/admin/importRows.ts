import Papa from 'papaparse';
import { employeeCreateBody } from '@mmrc/shared';

export const headers = ['Name','Employee ID','Designation','Department','Email','Has Sodexo','Username','Password'];

export interface RawEmployeeRow {
  name: string;
  employeeCode: string;
  designation: string;
  department: string;
  email: string;
  sodexo: string;
  username: string;
  password: string;
}

export interface ImportRow {
  number: number;
  label: string;
  raw: RawEmployeeRow;
  extraColumns: boolean;
  issue: string;
  fields: Record<string, string>;
  data?: ReturnType<typeof employeeCreateBody.parse>;
  created?: boolean;
  uncertain?: boolean;
  serverError?: boolean;
}

export function csvRows(text: string) {
  const result = Papa.parse<string[]>(text, { delimiter: ',', skipEmptyLines: false });
  if (result.errors.length) throw new Error('Invalid CSV quoting. Check the file and try again.');
  return result.data;
}

export function validateRow(raw: RawEmployeeRow, extraColumns = false) {
  const fields: Record<string, string> = {};
  const issues: string[] = [];
  if (extraColumns) issues.push('Too many columns');

  const flag = raw.sodexo.trim().toLowerCase();
  const isSodexo = ['yes','true','1'].includes(flag) ? true :
    ['no','false','0'].includes(flag) ? false : undefined;
  if (isSodexo === undefined) {
    fields.isSodexo = 'Enter Yes or No for Sodexo';
    issues.push(fields.isSodexo);
  }

  const result = employeeCreateBody.safeParse({
    name: raw.name.trim(),
    employeeCode: raw.employeeCode.trim(),
    designation: raw.designation.trim(),
    department: raw.department.trim(),
    email: raw.email.trim(),
    isSodexo,
    username: raw.username.trim(),
    password: raw.password,
  });

  if (!result.success) {
    for (const e of result.error.issues) {
      const key = String(e.path[0] ?? '');
      if (key === 'isSodexo' && fields.isSodexo) continue;
      if (key && !fields[key]) fields[key] = e.message;
      issues.push(e.message);
    }
  }

  const label = [raw.name.trim(), raw.username.trim()].filter(Boolean).join(' · ') || 'Blank row';
  const valid = issues.length === 0 && result.success;
  return { label, issue: issues.join(', '), fields, data: valid ? result.data : undefined };
}

export function validateRows(rows: ImportRow[]): ImportRow[] {
  const seenLogins = new Set<string>();
  const seenCodes = new Set<string>();
  const seenEmails = new Set<string>();
  for (const row of rows) {
    if (!row.created) continue;
    const login = row.raw.username.trim().toLowerCase();
    if (login) seenLogins.add(login);
    const code = row.raw.employeeCode.trim().toLowerCase();
    if (code) seenCodes.add(code);
    const email = row.raw.email.trim().toLowerCase();
    if (email) seenEmails.add(email);
  }

  return rows.map((row) => {
    if (row.created || row.uncertain) return row;
    if (row.serverError) return row;
    const checked = validateRow(row.raw, row.extraColumns);
    const login = row.raw.username.trim().toLowerCase();
    const code = row.raw.employeeCode.trim().toLowerCase();
    const email = row.raw.email.trim().toLowerCase();
    if (!checked.issue) {
      if (seenLogins.has(login)) {
        checked.fields.username = 'Duplicate username in this file';
        checked.issue = checked.fields.username;
        checked.data = undefined;
      } else if (code && seenCodes.has(code)) {
        checked.fields.employeeCode = 'Duplicate employee ID in this file';
        checked.issue = checked.fields.employeeCode;
        checked.data = undefined;
      } else if (seenEmails.has(email)) {
        checked.fields.email = 'Duplicate email in this file';
        checked.issue = checked.fields.email;
        checked.data = undefined;
      } else {
        seenLogins.add(login);
        if (code) seenCodes.add(code);
        seenEmails.add(email);
      }
    }
    return { ...row, ...checked };
  });
}

export function preview(table: unknown[][]): ImportRow[] {
  const normalize = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[ _-]/g, '');
  const labels = (table[0] ?? []).map(normalize);
  const positions = headers.map(h => labels.indexOf(normalize(h)));
  if (positions.some(i => i < 0) || new Set(labels).size !== labels.length || labels.length !== headers.length)
    throw new Error('Use the eight column headings in the template. Columns can be reordered.');

  const rawRows: ImportRow[] = table.slice(1).flatMap((row, i) => {
    if (!row.some(v => String(v ?? '').trim())) return [];
    const cell = (j: number) => String(row[positions[j]!] ?? '').trim();
    const raw: RawEmployeeRow = {
      name: cell(0),
      employeeCode: cell(1),
      designation: cell(2),
      department: cell(3),
      email: cell(4),
      sodexo: cell(5),
      username: cell(6),
      password: String(row[positions[7]!] ?? ''),
    };
    return [{ number: i + 2, label: '', raw, extraColumns: row.length > labels.length, issue: '', fields: {} }];
  });

  if (!rawRows.length || rawRows.length > 500) throw new Error('Choose a file containing 1 to 500 employees.');
  return validateRows(rawRows);
}
