import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { DEPARTMENTS, formatINR, type EmployeeRow } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Checkbox, Field, Select } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Notice } from '../ui/display.tsx';
import { useDebounced } from '../ui/useDebounced.ts';
import { Allowance, toPaise, useAllowance } from './Allowance.tsx';
import { EmployeeImport, type Prefill } from './EmployeeImport.tsx';
import { PeopleList } from './PeopleList.tsx';
import { shownAmounts } from './shownAmounts.ts';

const PATH = '/admin/employees';
const orList = new Intl.ListFormat('en-GB', { type: 'disjunction' }); // "designation, department or email"

export const Employees = () => (
  <PeopleList<EmployeeRow>
    extra={<><EmployeeImport form={(prefill, close) => <EmployeeForm row={null} prefill={prefill} close={close} />} /><Allowance /></>} title="Employees" one="employee" path={PATH} icon={Users} searchHint="Name, employee ID, designation or department" nameOf={(row) => row.name}
    deleteNote="They can no longer log in or receive money. Their past transactions stay in the reports, and anything they owe the caterer stays on the caterer's list. You can bring them back later."
    details={(row) => (
      <>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold"><span className="break-words">{row.name}</span> {row.isSodexo && <Badge tone="tea">Sodexo</Badge>} {row.isMeeting && <Badge tone="teal">Meeting</Badge>}</p>
        <p className="text-sm text-muted">{[row.designation, row.department, row.employeeCode && `ID ${row.employeeCode}`].filter(Boolean).join(' · ') || 'No designation or department'}</p>
        <p className="text-sm break-words text-muted">Login: {row.username}{!row.employeeCode && ' · No employee ID'}{!row.email && ' · No email'}</p>
      </>
    )}
    form={(row, close) => <EmployeeForm row={row} close={close} />}
  />
);

function EmployeeForm({ row, prefill, close }: { row: EmployeeRow | null; prefill?: Prefill; close(saved: boolean): void }) {
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({
    name: row?.name ?? '', employeeCode: row?.employeeCode ?? '', designation: row?.designation ?? '', department: row?.department ?? '',
    email: row?.email ?? '', username: row?.username ?? '', password: '', isSodexo: row?.isSodexo ?? false, isMeeting: row?.isMeeting ?? false, noMmrcId: false,
    ...prefill?.values,
  });
  const [joinee, setJoinee] = useState({ on: false, food: '600', tea: '200' });
  // Sodexo gets no Food money. What was typed comes back if Sodexo is unticked.
  const joineeFood = form.isSodexo ? '0' : joinee.food;
  const first = { foodPaise: toPaise(joineeFood), teaPaise: toPaise(joinee.tea) };
  const field = (key: Exclude<keyof typeof form, 'isSodexo' | 'isMeeting' | 'noMmrcId'>) => ({
    value: form[key], error: error?.fields[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  // A department typed before the list existed stays visible, so an edit never drops it unnoticed.
  const oldDepartment = row?.department && !(DEPARTMENTS as readonly string[]).includes(row.department) ? row.department : '';
  const sodexoChanged = Boolean(row) && row!.isSodexo !== form.isSodexo;
  // Unknown until loaded. No amount is shown then, rather than one that may be wrong.
  const rates = useAllowance().data;
  const allowance = rates && shownAmounts(rates, form.isSodexo, sodexoChanged);
  // Shows what "No MMRC ID" will fill in. The server makes the ID again when saving.
  const name = useDebounced(form.name.trim());
  const suggested = useQuery({
    queryKey: ['free-code', name, row?.id], enabled: form.noMmrcId && name !== '', refetchInterval: false, gcTime: 0,
    queryFn: () => api<{ employeeCode: string }>(`${PATH}/free-code?name=${encodeURIComponent(name)}${row ? `&id=${row.id}` : ''}`),
  });
  const credit = form.isMeeting ? null : !joinee.on ? (allowance ? allowance.food + allowance.tea : null)
    : first.foodPaise !== undefined && first.teaPaise !== undefined ? first.foodPaise + first.teaPaise : null;
  const missing = row
    ? [!row.designation && 'designation', !row.department && 'department', !row.employeeCode && 'employee ID', !row.email && 'email'].filter((what) => what !== false)
    : [];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { ...form, password: form.password || undefined, newJoinee: joinee.on && !form.isMeeting ? first : undefined };
    if (await run(() => api(row ? `${PATH}/${row.id}` : PATH, { method: row ? 'PATCH' : 'POST', body }))) close(true);
  };
  return (
    <Dialog title={row ? `Edit ${row.name}` : 'Add employee'} onClose={() => close(false)}>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        {prefill && <Notice tone="wait">{prefill.note}</Notice>}
        {missing.length > 0 && <Notice tone="wait">This record has no {orList.format(missing)} yet. Add {missing.length > 1 ? 'them' : 'it'} to save any change.</Notice>}
        <Field label="Name" {...field('name')} maxLength={120} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Designation" {...field('designation')} maxLength={80} required />
          <Select label="Department" required error={error?.fields.department} value={form.department} onChange={(department) => setForm({ ...form, department })}>
            <option value="">Choose a department</option>
            {oldDepartment && <option value={oldDepartment}>{oldDepartment} (old, not in the list)</option>}
            {DEPARTMENTS.map((name) => <option key={name} value={name}>{name === 'Others' ? 'Others (auditors, interns)' : name}</option>)}
          </Select>
          <div>
            <Field
              label="Employee ID" {...field('employeeCode')} maxLength={40} required={!form.noMmrcId}
              {...(form.noMmrcId && {
                value: suggested.data?.employeeCode ?? '', readOnly: true, hint: 'Made from the name',
                error: error?.fields.employeeCode ?? suggested.error?.message,
              })}
            />
            <Checkbox className="mt-2" checked={form.noMmrcId} onChange={(noMmrcId) => setForm({ ...form, noMmrcId })}>No MMRC ID</Checkbox>
          </div>
          <Field label="Email" type="email" hint="For the 7 PM auto-debit notice" {...field('email')} maxLength={200} required />
        </div>
        <div className="rounded-xl border border-line px-4 pt-2 pb-1">
          <Checkbox
            checked={form.isMeeting} disabled={Boolean(row)}
            onChange={(isMeeting) => { setForm({ ...form, isMeeting, isSodexo: false }); setJoinee({ ...joinee, on: false }); }}
          >
            <b>Meeting refreshment account</b>
            <span className="block text-sm text-muted">No wallet money. MMRC pays for every order.{row ? ' This cannot be changed.' : ''}</span>
          </Checkbox>
        </div>
        {!form.isMeeting && <div className={`rounded-xl border px-4 pt-2 pb-1 ${form.isSodexo ? 'border-tea/40 bg-tea-wash' : 'border-line'}`}>
          <Checkbox checked={form.isSodexo} onChange={(isSodexo) => setForm({ ...form, isSodexo })}>
            <b>Has Sodexo</b>
            {allowance && (
              <span className="block text-sm text-muted">
                {sodexoChanged ? 'From next month: ' : 'Each month: '}
                {allowance.food > 0 ? `${formatINR(allowance.food)} Food and ${formatINR(allowance.tea)} Tea` : `${formatINR(allowance.tea)} Tea only`}
              </span>
            )}
          </Checkbox>
        </div>}
        {!row && !form.isMeeting && (
          <div className="rounded-xl border border-line px-4 pt-2 pb-1">
            <Checkbox checked={joinee.on} onChange={(on) => setJoinee({ ...joinee, on })}>
              <b>New joinee</b>
              <span className="block text-sm text-muted">Set a different first credit</span>
            </Checkbox>
            {joinee.on && (
              <div className="mt-2 mb-3 grid grid-cols-2 gap-4">
                <Field
                  label="Food" prefix="₹" inputMode="decimal" required readOnly={form.isSodexo} hint={form.isSodexo ? 'Locked for Sodexo' : undefined}
                  value={joineeFood} error={error?.fields['newJoinee.foodPaise']} onChange={(e) => setJoinee({ ...joinee, food: e.target.value })}
                />
                <Field
                  label="Tea" prefix="₹" inputMode="decimal" required
                  value={joinee.tea} error={error?.fields['newJoinee.teaPaise']} onChange={(e) => setJoinee({ ...joinee, tea: e.target.value })}
                />
              </div>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} maxLength={60} required />
          <Field
            label={row ? 'New password (optional)' : 'Password'} type="text" autoComplete="new-password" spellCheck={false}
            hint={row ? 'Leave empty to keep the current one' : 'At least 8 characters. Tell it to the employee.'} {...field('password')} required={!row}
          />
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">{row ? 'Save changes' : form.isMeeting ? 'Add meeting account' : credit === null ? 'Add employee' : `Add employee and credit ${formatINR(credit)}`}</Button>
      </form>
    </Dialog>
  );
}
