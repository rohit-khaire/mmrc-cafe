import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { formatINR, parseRupees, type AllowanceRate, type AllowanceSettings } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Field, Select } from '../ui/controls.tsx';
import { ConfirmDialog, Dialog, useAction } from '../ui/dialog.tsx';
import { Loaded, Notice } from '../ui/display.tsx';
import { showMonth } from '../ui/format.ts';
import { useToast } from '../ui/toast.tsx';

const PATH = '/admin/allowance';
const KEY = ['allowance'];

const describe = (rate: AllowanceRate) => `${formatINR(rate.foodPaise)} Food and ${formatINR(rate.teaPaise)} Tea`;

/** The months after `month`, as 'YYYY-MM-01'. */
function monthsAfter(month: string, count: number): string[] {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(year, number + i, 1)).toISOString().slice(0, 10));
}

// An amount can be nothing, which parseRupees does not accept. Anything unclear is left out, and the server asks for it.
export const toPaise = (typed: string) => (/^0(\.0{1,2})?$/.test(typed.trim()) ? 0 : parseRupees(typed) ?? undefined);

/** The amounts HR has saved. The employee form and this window share them, so a saved change shows at once. */
export const useAllowance = () => useQuery({ queryKey: KEY, queryFn: () => api<AllowanceSettings>(PATH) });

export function Allowance() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button kind="plain" onClick={() => setOpen(true)}>Monthly amounts</Button>
      {open && <AllowanceDialog close={() => setOpen(false)} />}
    </>
  );
}

function AllowanceDialog({ close }: { close(): void }) {
  const query = useAllowance();
  return (
    <Dialog title="Monthly amounts" onClose={close}>
      <Loaded query={query}>{(settings) => <Settings settings={settings} />}</Loaded>
    </Dialog>
  );
}

function Settings({ settings }: { settings: AllowanceSettings }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const months = monthsAfter(settings.current.month, 12);
  const [form, setForm] = useState({ month: months[0]!.slice(0, 7), food: '', tea: '' });
  const [cancelling, setCancelling] = useState<AllowanceRate | null>(null);
  const amount = (key: 'food' | 'tea') => ({
    value: form[key], error: error?.fields[`${key}Paise`], inputMode: 'decimal' as const, prefix: '₹', required: true,
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { month: form.month, foodPaise: toPaise(form.food), teaPaise: toPaise(form.tea) };
    const saved = await run(async () => client.setQueryData(KEY, await api<AllowanceSettings>(PATH, { method: 'PUT', body })));
    if (!saved) return;
    setForm({ ...form, food: '', tea: '' });
    toast(`The new amounts start in ${showMonth(`${form.month}-01`)}.`);
  };
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-muted">This month, {showMonth(settings.current.month)}</p>
        <p className="font-bold">{describe(settings.current)}</p>
        <p className="text-sm text-muted">Sodexo employees get the Tea amount only.</p>
      </div>
      <div>
        <h3 className="font-bold">Scheduled changes</h3>
        {settings.scheduled.length === 0 && <p className="text-sm text-muted">None.</p>}
        <ul className="divide-y divide-line">
          {settings.scheduled.map((rate) => (
            <li key={rate.month} className="flex items-center justify-between gap-3 py-2">
              <span>From {showMonth(rate.month)}<span className="block text-sm text-muted">{describe(rate)}</span></span>
              <Button kind="danger" aria-label={`Cancel the change from ${showMonth(rate.month)}`} onClick={() => setCancelling(rate)}>Cancel</Button>
            </li>
          ))}
        </ul>
      </div>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        <h3 className="font-bold">New amounts</h3>
        <Select label="Starting from" required error={error?.fields.month} value={form.month} onChange={(month) => setForm({ ...form, month })}>
          {months.map((month) => <option key={month} value={month.slice(0, 7)}>{showMonth(month)}</option>)}
        </Select>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Food each month" {...amount('food')} />
          <Field label="Tea each month" {...amount('tea')} />
        </div>
        <p className="text-sm text-muted">Saving a month that is already scheduled replaces it.</p>
        {error && Object.keys(error.fields).length === 0 && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} className="min-h-12">Schedule change</Button>
      </form>
      {cancelling && (
        <ConfirmDialog
          title={`Cancel the ${showMonth(cancelling.month)} change?`} action="Cancel change" danger onClose={() => setCancelling(null)}
          onConfirm={async () => {
            client.setQueryData(KEY, await api<AllowanceSettings>(`${PATH}/${cancelling.month.slice(0, 7)}`, { method: 'DELETE' }));
            toast('The scheduled change was cancelled.');
          }}
        >
          {describe(cancelling)} will not be used.
        </ConfirmDialog>
      )}
    </div>
  );
}
