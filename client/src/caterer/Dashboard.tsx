import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatINR, parseRupees, type OutstandingRow } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Field } from '../ui/controls.tsx';
import { Dialog, useAction } from '../ui/dialog.tsx';
import { Badge, Card, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';
import { newKey } from '../ui/uuid.ts';

export function Dashboard() {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const outstanding = useQuery({ queryKey: ['outstanding'], queryFn: () => api<OutstandingRow[]>('/caterer/outstanding') });
  const [search, setSearch] = useState('');
  const [collecting, setCollecting] = useState<OutstandingRow | null>(null);
  return (
    <>
      <PageTitle title="Collection from Employees" note="Money to collect from employees. MMRC does not pay this part." />
      <Loaded query={outstanding}>
        {(rows) => {
          const owing = rows.filter((row) => row.balancePaise > 0);
          const credits = rows.filter((row) => row.balancePaise < 0);
          const shown = owing.filter(({ employee }) => `${employee.name} ${employee.designation} ${employee.department}`.toLowerCase().includes(search.trim().toLowerCase()));
          return (
            <div className="space-y-5">
              <Card className="flex flex-wrap items-center justify-between gap-4 p-5 lg:p-6">
                <div>
                  <p className="font-semibold text-muted">To Be Collected</p>
                  <p className="text-4xl font-extrabold tracking-tight">{formatINR(owing.reduce((sum, row) => sum + row.balancePaise, 0))}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-muted">from <b className="text-ink">{owing.length}</b> {owing.length === 1 ? 'employee' : 'employees'}</p>
                  {owing.length > 0 && (
                    <Button kind="plain" busy={busy} onClick={async () => {
                      let queued = 0;
                      const ok = await run(async () => { queued = (await post<{ queued: number }>('/caterer/outstanding/reminders')).queued; });
                      if (ok) toast(queued === 0 ? 'No employees with an email address currently owe money.' : `Balance reminders queued for ${queued} ${queued === 1 ? 'employee' : 'employees'}.`);
                    }}>
                      <Mail className="size-4" aria-hidden /> Send balance reminders
                    </Button>
                  )}
                </div>
              </Card>
              {error && <Notice tone="due">{error.message}</Notice>}
              {owing.length === 0
                ? <Empty icon={HandCoins} title="Nothing to collect">When an employee runs out of coupons, what the employee owes you is listed here.</Empty>
                : (
                  <>
                    <Field label="Find an Employee" type="search" placeholder="Name, designation or department" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-md" />
                    {shown.length === 0 && <p className="text-muted">No one who owes money matches “{search}”.</p>}
                    {shown.length > 0 && (
                      <Card className="divide-y divide-line">
                        {shown.map((row) => (
                          <div key={row.employee.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap">
                            <div className="min-w-0 flex-1 basis-40">
                              <p className="font-semibold">{row.employee.name} {!row.isActive && <Badge tone="wait">Left MMRC</Badge>}</p>
                              <p className="text-sm text-muted">{[row.employee.designation, row.employee.department].filter(Boolean).join(', ')}</p>
                            </div>
                            <p className="text-lg font-bold text-due">{formatINR(row.balancePaise)}</p>
                            <Button kind="plain" onClick={() => setCollecting(row)} className="w-full sm:w-auto">Mark as Collected</Button>
                          </div>
                        ))}
                      </Card>
                    )}
                  </>
                )}
              {credits.length > 0 && (
                <Card className="p-5">
                  <h2 className="font-bold">Credits</h2>
                  <p className="mb-2 text-sm text-muted">You collected this money and then cancelled the order. It is used up by the employee's next outstanding purchase.</p>
                  <ul className="divide-y divide-line">
                    {credits.map((row) => <li key={row.employee.id} className="flex justify-between py-2"><span>{row.employee.name}</span><b>{formatINR(-row.balancePaise)}</b></li>)}
                  </ul>
                </Card>
              )}
            </div>
          );
        }}
      </Loaded>
      {collecting && <CollectDialog row={collecting} onClose={() => setCollecting(null)} />}
    </>
  );
}

function CollectDialog({ row, onClose }: { row: OutstandingRow; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [key] = useState(newKey); // the same for every tap in this window, so it is recorded once
  const [typed, setTyped] = useState(String(row.balancePaise / 100));
  const amount = parseRupees(typed);
  const tooMuch = amount !== null && amount > row.balancePaise;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(() => post(`/caterer/outstanding/${row.employee.id}/collect`, { amountPaise: amount, clientKey: key }));
    for (const queryKey of [['outstanding'], ['history']]) void client.invalidateQueries({ queryKey });
    if (!ok) return;
    toast(`${formatINR(amount!)} collected from ${row.employee.name}.`);
    onClose();
  };
  return (
    <Dialog title="Mark as Collected" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p>{row.employee.name} owes you <b>{formatINR(row.balancePaise)}</b>. Record the money only after you have received it.</p>
        <Field
          label="Amount Collected" prefix="₹" inputMode="decimal" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)}
          hint="Lower this if you received only a part" error={tooMuch ? `This is more than the ${formatINR(row.balancePaise)} owed` : amount === null ? 'Enter an amount such as 50' : undefined}
        />
        {error && <Notice tone="due">{error.message}</Notice>}
        <Button type="submit" wide busy={busy} disabled={amount === null || tooMuch}>{amount && !tooMuch ? `Record ${formatINR(amount)} as collected` : 'Record as Collected'}</Button>
      </form>
    </Dialog>
  );
}
