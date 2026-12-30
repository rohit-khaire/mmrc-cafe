import { Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ALLOWANCE, DEPARTMENTS, formatINR, type EmployeeRow } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Checkbox, Field, Select } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Notice } from '../ui/display.tsx';
import { EmployeeImport } from './EmployeeImport.tsx';
import { PeopleList } from './PeopleList.tsx';

const PATH = '/admin/employees';

export const Employees = () => (
  <PeopleList<EmployeeRow>
    extra={<EmployeeImport />} title="Employees" one="employee" path={PATH} icon={Users} searchHint="Name, employee ID, designation or department" nameOf={(row) => row.name}
    deleteNote="They can no longer log in or receive money. Their past transactions stay in the reports, and anything they owe the caterer stays on the caterer's list. You can bring them back later."
    details={(row) => (
      <>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold"><span className="break-words">{row.name}</span> {row.isSodexo && <Badge tone="tea">Sodexo</Badge>}</p>
        <p className="text-sm text-muted">{[row.designation, row.department, row.employeeCode && `ID ${row.employeeCode}`].filter(Boolean).join(' · ') || 'No designation or department'}</p>
        <p className="text-sm break-words text-muted">Login: {row.username}{!row.email && ' · No email'}</p>
      </>
    )}
    form={(row, close) => <EmployeeForm row={row} close={close} />}
  />
);

function EmployeeForm({ row, close }: { row: EmployeeRow | null; close(saved: boolean): void }) {
  const { busy, error, run } = useAction();
  const initialDepartment = DEPARTMENTS.find((d) => d.toLowerCase() === (row?.department ?? '').trim().toLowerCase()) ?? row?.department ?? '';
  const [form, setForm] = useState({
    name: row?.name ?? '', employeeCode: row?.employeeCode ?? '', designation: row?.designation ?? '', department: initialDepartment,
    email: row?.email ?? '', username: row?.username ?? '', password: '', isSodexo: row?.isSodexo ?? false,
  });
  const field = (key: Exclude<keyof typeof form, 'isSodexo'>) => ({
    value: form[key], error: error?.fields[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const allowance = form.isSodexo ? ALLOWANCE.sodexo : ALLOWANCE.normal;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { ...form, password: form.password || undefined };
    if (await run(() => api(row ? `${PATH}/${row.id}` : PATH, { method: row ? 'PATCH' : 'POST', body }))) close(true);
  };
  return (
    <Dialog title={row ? `Edit ${row.name}` : 'Add employee'} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        <Field label="Name" {...field('name')} maxLength={120} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Designation" {...field('designation')} maxLength={80} />
          <Select
            label="Department"
            value={form.department}
            error={error?.fields.department}
            onChange={(department) => setForm({ ...form, department })}
            required
          >
            <option value="">Select department</option>
            {row?.department && !DEPARTMENTS.some((d) => d.toLowerCase() === row.department.trim().toLowerCase()) && (
              <option value={row.department} disabled>{row.department} (not allowed — choose another)</option>
            )}
            {DEPARTMENTS.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
          </Select>
          <Field label="Employee ID (optional)" {...field('employeeCode')} maxLength={40} />
          <Field label="Email" type="email" hint="For the 7 PM auto-debit notice" {...field('email')} maxLength={200} required />
        </div>
        <div className={`rounded-xl border px-4 pt-2 pb-1 ${form.isSodexo ? 'border-tea/40 bg-tea-wash' : 'border-line'}`}>
          <Checkbox checked={form.isSodexo} onChange={(isSodexo) => setForm({ ...form, isSodexo })}>
            <b>Has Sodexo</b>
            <span className="block text-sm text-muted">
              {row && row.isSodexo !== form.isSodexo ? 'From next month: ' : 'Each month: '}
              {allowance.food > 0 ? `${formatINR(allowance.food)} Food and ${formatINR(allowance.tea)} Tea` : `${formatINR(allowance.tea)} Tea only`}
            </span>
          </Checkbox>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} maxLength={60} required />
          <Field
            label={row ? 'New password (optional)' : 'Password'} type="text" autoComplete="new-password" spellCheck={false}
            hint={row ? 'Leave empty to keep the current one' : 'At least 8 characters. Tell it to the employee.'} {...field('password')} required={!row}
          />
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">{row ? 'Save changes' : `Add employee and credit ${formatINR(allowance.food + allowance.tea)}`}</Button>
      </form>
    </Dialog>
  );
}
