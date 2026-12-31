import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ALLOWANCE, DEPARTMENTS, formatINR } from '@mmrc/shared';
import { ApiFailure, post } from '../api.ts';
import { Button, Field, Select } from '../ui/controls.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { Notice } from '../ui/display.tsx';
import { csvRows, headers, preview, validateRow, validateRows, type ImportRow, type RawEmployeeRow } from './importRows.ts';
import { useAllowanceSettings } from './Wallet.tsx';

export function EmployeeImport() {
  const [open, setOpen] = useState(false);
  return <>
    <Button kind="plain" onClick={() => setOpen(true)}>Import employees</Button>
    {open && <ImportDialog close={() => setOpen(false)} />}
  </>;
}

const normalizeSodexo = (value: string) => {
  const flag = value.trim().toLowerCase();
  if (['yes', 'true', '1'].includes(flag)) return 'Yes';
  if (['no', 'false', '0'].includes(flag)) return 'No';
  return '';
};

function ImportDialog({ close }: { close(): void }) {
  const client = useQueryClient();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [editingNumber, setEditingNumber] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [stopped, setStopped] = useState(false);

  const ready = rows.filter(r => r.data && !r.created && !r.uncertain);
  const flagged = rows.filter(r => !r.created && !r.uncertain && r.issue);
  const invalidDepartments = flagged.filter(r => /department/i.test(r.issue));
  const createdCount = rows.filter(r => r.created).length;
  const editingRow = editingNumber === null ? null : rows.find(r => r.number === editingNumber) ?? null;

  async function load(file: File) {
    setRows([]); setEditingNumber(null); setMessage('Reading file…'); setBusy(true); setStopped(false);
    try {
      if (file.size > 2_000_000 || !/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose a CSV or XLSX up to 2 MB.');
      const table = /\.csv$/i.test(file.name) ? csvRows(await file.text()) :
        await (await import('read-excel-file/browser')).readSheet(file).catch(() => { throw new Error('Cannot read this workbook. Save it as an unprotected XLSX.'); });
      setRows(preview(table)); setMessage('');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not open file.'); }
    finally { setBusy(false); }
  }

  function applyRowFix(rowNumber: number, raw: RawEmployeeRow) {
    setRows(current => validateRows(current.map(r =>
      r.number === rowNumber ? { ...r, raw, extraColumns: false, serverError: false } : r,
    )));
    setMessage('');
    setEditingNumber(null);
  }

  function markRowCreated(rowNumber: number, raw: RawEmployeeRow) {
    setRows(current => validateRows(current.map(r =>
      r.number === rowNumber ? { ...r, raw, extraColumns: false, serverError: false, created: true, issue: 'Created', fields: {}, data: undefined } : r,
    )));
    setMessage('');
    setEditingNumber(null);
    void client.invalidateQueries({ queryKey: ['/admin/employees'] });
  }

  async function create() {
    setBusy(true);
    let created = 0;
    let failed = 0;
    let halted = false;
    const results = rows.slice();
    try {
      for (const row of ready) {
        const index = results.findIndex(r => r.number === row.number);
        setMessage('Creating employees… ' + (createdCount + created) + ' created');
        try {
          await post('/admin/employees', row.data);
          results[index] = { ...row, data: undefined, created: true, serverError: false, issue: 'Created', fields: {} };
          created++;
        } catch (e) {
          if (e instanceof ApiFailure && [400, 409, 422].includes(e.status)) {
            results[index] = { ...row, data: undefined, serverError: true, issue: e.message, fields: e.fields };
            failed++;
          } else {
            results[index] = { ...row, data: undefined, uncertain: true, issue: 'Could not confirm. Check Employees before retrying.', fields: {} };
            halted = true;
          }
        }
        setRows(results.slice());
        if (halted) break;
      }
    } finally {
      setStopped(halted);
      const totalCreated = results.filter(r => r.created).length;
      const remainingFlagged = results.filter(r => !r.created && !r.uncertain && r.issue).length;
      setMessage(
        (halted ? 'Import stopped. ' : '') +
        totalCreated + ' of ' + results.length + ' created.' +
        (failed > 0 || remainingFlagged > 0 ? ' Fix flagged rows below to add them.' : ''),
      );
      setBusy(false);
      void client.invalidateQueries({ queryKey: ['/admin/employees'] });
    }
  }

  if (editingRow) {
    return (
      <FixImportRowDialog
        row={editingRow}
        otherRows={rows.filter(r => r.number !== editingRow.number)}
        onBack={() => setEditingNumber(null)}
        onSave={(raw) => applyRowFix(editingRow.number, raw)}
        onCreated={(raw) => markRowCreated(editingRow.number, raw)}
      />
    );
  }

  const allDone = rows.length > 0 && createdCount === rows.length;

  return (
    <Dialog title="Import employees" onClose={() => { if (!busy) close(); }}>
      <div className="space-y-4">
        <a className="font-semibold underline" download="employees.csv" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(headers.join(',') + '\r\n')}>Download CSV template</a>
        <p className="text-sm">CSV or Excel (.xlsx, first sheet), up to 500 rows and 2 MB. Email and Department are required. Department matching is case-insensitive, and unknown departments are flagged so you can fix them. Use Yes or No for Has Sodexo. Format IDs and passwords as text. Use unique passwords of at least 8 characters and keep the file private.</p>
        <details className="text-sm text-muted">
          <summary className="cursor-pointer font-semibold text-ink">Allowed departments ({DEPARTMENTS.length})</summary>
          <p className="mt-1">{DEPARTMENTS.join(', ')}</p>
        </details>
        <input aria-label="Employee file" className="w-full" type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file);
        }}/>
        <p role="status">{message || (rows.length ? `${ready.length} ready${flagged.length ? `, ${flagged.length} need attention` : ''}.` : '')}</p>
        {flagged.length > 0 && (
          <Notice tone="due">
            {flagged.length} {flagged.length === 1 ? 'row needs' : 'rows need'} attention
            {invalidDepartments.length > 0 && ` (${invalidDepartments.length} with an invalid or missing department)`}.
            {' '}Click Fix on a flagged row to correct and add that employee.
          </Notice>
        )}
        <ol className="max-h-60 overflow-auto divide-y divide-line text-sm">
          {rows.map(r => (
            <li key={r.number} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0 flex-1 break-words">
                <div>Row {r.number} · {r.label}</div>
                <div className={r.issue && !r.created ? 'text-due' : 'text-teal-deep'}>
                  {r.created ? 'Created' : r.issue || (r.data?.isSodexo ? 'Ready · Sodexo' : 'Ready · Standard')}
                </div>
              </div>
              {!r.created && !r.uncertain && r.issue && !busy && (
                <Button kind="plain" className="min-h-9 shrink-0 px-3 py-1 text-sm" onClick={() => setEditingNumber(r.number)}>
                  Fix
                </Button>
              )}
            </li>
          ))}
        </ol>
        {allDone || (stopped && ready.length === 0)
          ? <Button wide onClick={close}>Done</Button>
          : ready.length > 0
            ? <Button wide busy={busy} onClick={create}>Create {ready.length} {ready.length === 1 ? 'employee' : 'employees'} and credit wallets</Button>
            : <Button wide kind="plain" disabled={busy} onClick={close}>Close</Button>}
      </div>
    </Dialog>
  );
}

function FixImportRowDialog({ row, otherRows, onBack, onSave, onCreated }: {
  row: ImportRow;
  otherRows: ImportRow[];
  onBack(): void;
  onSave(raw: RawEmployeeRow): void;
  onCreated(raw: RawEmployeeRow): void;
}) {
  const initialDepartment =
    DEPARTMENTS.find((d) => d.toLowerCase() === row.raw.department.trim().toLowerCase()) ??
    row.raw.department.trim();
  const [form, setForm] = useState<RawEmployeeRow>({
    ...row.raw,
    department: initialDepartment,
    sodexo: normalizeSodexo(row.raw.sodexo),
  });
  const [errors, setErrors] = useState<Record<string, string>>(row.fields);
  const [topError, setTopError] = useState(Object.keys(row.fields).length === 0 ? row.issue : '');
  const [busy, setBusy] = useState(false);

  const setValue = (key: keyof RawEmployeeRow, value: string) => {
    setForm(current => ({ ...current, [key]: value }));
    const errorKey = key === 'sodexo' ? 'isSodexo' : key;
    if (errors[errorKey]) {
      setErrors(current => {
        const next = { ...current };
        delete next[errorKey];
        return next;
      });
    }
    if (topError) setTopError('');
  };

  function validateLocal() {
    const checked = validateRow(form, false);
    const login = form.username.trim().toLowerCase();
    const code = form.employeeCode.trim().toLowerCase();
    const email = form.email.trim().toLowerCase();
    if (!checked.issue) {
      if (otherRows.some(r => r.raw.username.trim().toLowerCase() === login)) {
        checked.fields.username = 'Duplicate username in this file';
        checked.issue = checked.fields.username;
        checked.data = undefined;
      } else if (code && otherRows.some(r => r.raw.employeeCode.trim().toLowerCase() === code)) {
        checked.fields.employeeCode = 'Duplicate employee ID in this file';
        checked.issue = checked.fields.employeeCode;
        checked.data = undefined;
      } else if (otherRows.some(r => r.raw.email.trim().toLowerCase() === email)) {
        checked.fields.email = 'Duplicate email in this file';
        checked.issue = checked.fields.email;
        checked.data = undefined;
      }
    }
    setErrors(checked.fields);
    setTopError(Object.keys(checked.fields).length === 0 ? checked.issue : '');
    return checked;
  }

  const { data: settings } = useAllowanceSettings();
  const currentNormal = settings?.current ?? ALLOWANCE.normal;
  const allowance = form.sodexo === 'Yes' ? { food: 0, tea: currentNormal.tea } : currentNormal;

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const checked = validateLocal();
    if (checked.data) onSave(form);
  };

  const handleCreateNow = async () => {
    const checked = validateLocal();
    if (!checked.data) return;
    setBusy(true);
    try {
      await post('/admin/employees', checked.data);
      onCreated(form);
    } catch (e) {
      if (e instanceof ApiFailure && [400, 409, 422].includes(e.status)) {
        setErrors(e.fields);
        setTopError(Object.keys(e.fields).length === 0 ? e.message : '');
      } else {
        setTopError('Could not confirm. Check Employees before retrying.');
      }
    } finally {
      setBusy(false);
    }
  };

  const hasUnknownOriginalDept =
    Boolean(row.raw.department.trim()) &&
    !DEPARTMENTS.some((d) => d.toLowerCase() === row.raw.department.trim().toLowerCase());
  const invalidOriginalSodexo = Boolean(row.raw.sodexo.trim()) && !normalizeSodexo(row.raw.sodexo);

  return (
    <Dialog title={`Fix row ${row.number}`} onClose={() => { if (!busy) onBack(); }}>
      <form onSubmit={handleSave} className="space-y-4" autoComplete="off">
        {row.issue && <Notice tone="due">{row.issue}</Notice>}
        {row.extraColumns && (
          <Notice tone="due">This row had extra columns in the file. Review every field below before saving.</Notice>
        )}
        <Field label="Name" value={form.name} error={errors.name} onChange={e => setValue('name', e.target.value)} maxLength={120} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Designation" value={form.designation} error={errors.designation} onChange={e => setValue('designation', e.target.value)} maxLength={80} />
          <Select
            label="Department"
            value={form.department}
            error={errors.department}
            onChange={(value) => setValue('department', value)}
            required
          >
            <option value="">Select department</option>
            {hasUnknownOriginalDept && (
              <option value={row.raw.department.trim()} disabled>{row.raw.department.trim()} (not allowed — choose another)</option>
            )}
            {DEPARTMENTS.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
          </Select>
          <Field label="Employee ID (optional)" value={form.employeeCode} error={errors.employeeCode} onChange={e => setValue('employeeCode', e.target.value)} maxLength={40} />
          <Field label="Email" type="email" value={form.email} error={errors.email} onChange={e => setValue('email', e.target.value)} maxLength={200} required />
        </div>
        <Select
          label="Has Sodexo"
          value={form.sodexo}
          error={errors.isSodexo}
          hint={invalidOriginalSodexo ? `In file: "${row.raw.sodexo}"` : form.sodexo ? `Each month: ${allowance.food > 0 ? `${formatINR(allowance.food)} Food and ${formatINR(allowance.tea)} Tea` : `${formatINR(allowance.tea)} Tea only`}` : undefined}
          onChange={(value) => setValue('sodexo', value)}
          required
        >
          <option value="">Select Yes or No</option>
          <option value="No">No</option>
          <option value="Yes">Yes</option>
        </Select>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" value={form.username} error={errors.username} onChange={e => setValue('username', e.target.value)} maxLength={60} required />
          <Field label="Password" type="text" autoComplete="new-password" spellCheck={false} value={form.password} error={errors.password} hint="At least 8 characters" onChange={e => setValue('password', e.target.value)} required />
        </div>
        {topError && <Notice tone="due">{topError}</Notice>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button kind="plain" onClick={onBack} disabled={busy} className="sm:flex-1">Back</Button>
          <Button type="submit" kind="plain" disabled={busy} className="sm:flex-1">Save fix</Button>
          <Button onClick={handleCreateNow} busy={busy} className="sm:flex-[1.4]">Create this employee</Button>
        </div>
      </form>
    </Dialog>
  );
}
