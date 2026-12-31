import { Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ALLOWANCE, DEPARTMENTS, formatINR, type EmployeeRow } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Checkbox, Field, Select } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Notice } from '../ui/display.tsx';
import { parseNonNegativeRupees } from '../ui/format.ts';
import { EmployeeImport } from './EmployeeImport.tsx';
import { PeopleList } from './PeopleList.tsx';
import { useAllowanceSettings } from './Wallet.tsx';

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
  const { data: settings } = useAllowanceSettings();
  const initialDepartment = DEPARTMENTS.find((d) => d.toLowerCase() === (row?.department ?? '').trim().toLowerCase()) ?? row?.department ?? '';
  const [form, setForm] = useState({
    name: row?.name ?? '', employeeCode: row?.employeeCode ?? '', designation: row?.designation ?? '', department: initialDepartment,
    email: row?.email ?? '', username: row?.username ?? '', password: '', isSodexo: row?.isSodexo ?? false,
  });
  const [isNewJoinee, setIsNewJoinee] = useState(false);
  const [joineeFood, setJoineeFood] = useState('');
  const [joineeTea, setJoineeTea] = useState('');
  const [joineeErrors, setJoineeErrors] = useState<{ food?: string; tea?: string }>({});

  const field = (key: Exclude<keyof typeof form, 'isSodexo'>) => ({
    value: form[key], error: error?.fields[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const currentNormal = settings?.current ?? ALLOWANCE.normal;
  const upcomingNormal = settings?.scheduled ?? currentNormal;
  const allowance = form.isSodexo ? { food: 0, tea: currentNormal.tea } : currentNormal;
  const nextAllowance = form.isSodexo ? { food: 0, tea: upcomingNormal.tea } : upcomingNormal;
  const foodPaise = form.isSodexo ? 0 : parseNonNegativeRupees(joineeFood);
  const teaPaise = parseNonNegativeRupees(joineeTea);
  const creditTotal = isNewJoinee
    ? (foodPaise !== null && teaPaise !== null ? foodPaise + teaPaise : null)
    : allowance.food + allowance.tea;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let initialAllowance: { foodPaise: number; teaPaise: number } | undefined;
    if (!row && isNewJoinee) {
      const nextErrors: { food?: string; tea?: string } = {};
      if (foodPaise === null) nextErrors.food = 'Enter an amount (0 or more)';
      else if (foodPaise > allowance.food) nextErrors.food = `Cannot exceed ${formatINR(allowance.food)}`;
      if (teaPaise === null) nextErrors.tea = 'Enter an amount (0 or more)';
      else if (teaPaise > allowance.tea) nextErrors.tea = `Cannot exceed ${formatINR(allowance.tea)}`;
      setJoineeErrors(nextErrors);
      if (nextErrors.food || nextErrors.tea) return;
      initialAllowance = { foodPaise: foodPaise!, teaPaise: teaPaise! };
    } else {
      setJoineeErrors({});
    }
    const body = { ...form, password: form.password || undefined, ...(initialAllowance ? { initialAllowance } : {}) };
    if (await run(() => api(row ? `${PATH}/${row.id}` : PATH, { method: row ? 'PATCH' : 'POST', body }))) close(true);
  };

  return (
    <Dialog title={row ? `Edit ${row.name}` : 'Add Employee'} onClose={() => close(false)}>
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
            <option value="">Select Department</option>
            {row?.department && !DEPARTMENTS.some((d) => d.toLowerCase() === row.department.trim().toLowerCase()) && (
              <option value={row.department} disabled>{row.department} (not allowed — choose another)</option>
            )}
            {DEPARTMENTS.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
          </Select>
          <Field label="Employee ID (optional)" {...field('employeeCode')} maxLength={40} />
          <Field label="Email" type="email" hint="For the 7 PM auto-accept notice" {...field('email')} maxLength={200} required />
        </div>
        <div className={`rounded-xl border px-4 pt-2 pb-1 ${form.isSodexo ? 'border-tea/40 bg-tea-wash' : 'border-line'}`}>
          <Checkbox
            checked={form.isSodexo}
            onChange={(isSodexo) => {
              setForm({ ...form, isSodexo });
              if (isSodexo) setJoineeFood('0');
              setJoineeErrors((prev) => ({ ...prev, food: undefined }));
            }}
          >
            <b>Has Sodexo</b>
            <span className="block text-sm text-muted">
              {row && row.isSodexo !== form.isSodexo ? 'From next month: ' : 'Each month: '}
              {(row && row.isSodexo !== form.isSodexo ? nextAllowance : allowance).food > 0
                ? `${formatINR((row && row.isSodexo !== form.isSodexo ? nextAllowance : allowance).food)} Food and ${formatINR((row && row.isSodexo !== form.isSodexo ? nextAllowance : allowance).tea)} Tea`
                : `${formatINR((row && row.isSodexo !== form.isSodexo ? nextAllowance : allowance).tea)} Tea only`}
            </span>
          </Checkbox>
        </div>
        {!row && (
          <div className={`rounded-xl border px-4 pt-2 pb-3 ${isNewJoinee ? 'border-teal/40 bg-wash' : 'border-line pb-1'}`}>
            <Checkbox
              checked={isNewJoinee}
              onChange={(checked) => {
                setIsNewJoinee(checked);
                setJoineeErrors({});
                if (checked && form.isSodexo) setJoineeFood('0');
              }}
            >
              <b>New Joinee</b>
              <span className="block text-sm text-muted">
                Set Food &amp; Tea balance for this month only. From next month: {formatINR(nextAllowance.food + nextAllowance.tea)} ({nextAllowance.food > 0 ? `${formatINR(nextAllowance.food)} Food, ${formatINR(nextAllowance.tea)} Tea` : `${formatINR(nextAllowance.tea)} Tea only`}).
              </span>
            </Checkbox>
            {isNewJoinee && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Field
                  label="Food Balance (this month)"
                  prefix="₹"
                  inputMode="decimal"
                  placeholder={form.isSodexo ? '0' : 'e.g. 500'}
                  value={form.isSodexo ? '0' : joineeFood}
                  disabled={form.isSodexo}
                  hint={form.isSodexo ? 'Sodexo employees get Tea only' : `Up to ${formatINR(allowance.food)}`}
                  error={joineeErrors.food ?? error?.fields['initialAllowance.foodPaise']}
                  onChange={(e) => {
                    setJoineeFood(e.target.value);
                    setJoineeErrors((prev) => ({ ...prev, food: undefined }));
                  }}
                  required
                />
                <Field
                  label="Tea Balance (this month)"
                  prefix="₹"
                  inputMode="decimal"
                  placeholder="e.g. 300"
                  value={joineeTea}
                  hint={`Up to ${formatINR(allowance.tea)}`}
                  error={joineeErrors.tea ?? error?.fields['initialAllowance.teaPaise']}
                  onChange={(e) => {
                    setJoineeTea(e.target.value);
                    setJoineeErrors((prev) => ({ ...prev, tea: undefined }));
                  }}
                  required
                />
              </div>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} maxLength={60} required />
          <Field
            label={row ? 'New Password (optional)' : 'Password'} type="text" autoComplete="new-password" spellCheck={false}
            hint={row ? 'Leave empty to keep the current one' : 'At least 8 characters. Tell it to the employee.'} {...field('password')} required={!row}
          />
        </div>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">
          {row ? 'Save Changes' : creditTotal !== null ? `Add employee and credit ${formatINR(creditTotal)}` : 'Add Employee'}
        </Button>
      </form>
    </Dialog>
  );
}
