import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Download, Printer, TriangleAlert } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { formatINR, istDate, istMonth, monthEnd, type BalanceCheck, type CatererRow, type EmployeeRow, type MeetingRow, type Page } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Field, Select } from '../ui/controls.tsx';
import { useAction } from '../ui/dialog.tsx';
import { Card, PageTitle } from '../ui/display.tsx';
import { showDate, showDateTime, showMonth } from '../ui/format.ts';
import { MeetingsTable, OutstandingTable, PayableTable, SummaryTable, TransactionsTable, UsageTable } from './ReportTables.tsx';

const REPORTS = [
  { id: 'payable', label: 'Caterer Payable' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'usage', label: 'Employee Usage' },
  { id: 'summary', label: 'Monthly Summary' },
  { id: 'outstanding', label: 'Outstanding' },
  { id: 'transactions', label: 'Transactions' },
] as const;
export type ReportId = (typeof REPORTS)[number]['id'];

/** The last 13 months, newest first, as the first day of each. */
function recentMonths(): string[] {
  const [year, month] = istMonth(new Date()).split('-').map(Number) as [number, number];
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 10));
}

/** The report, dates and filters live in the address, so Back works and a report can be bookmarked. */
export function Reports() {
  const [params, setParams] = useSearchParams();
  const months = recentMonths();
  const report = REPORTS.find(({ id }) => id === params.get('report'))?.id ?? 'payable';
  const from = params.get('from') ?? months[0]!;
  const to = params.get('to') ?? monthEnd(months[0]!);
  const wholeMonth = months.find((month) => month === from && monthEnd(month) === to);
  const custom = params.has('custom') || !wholeMonth;
  const set = (changes: Record<string, string | null>, replace = true) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    for (const [key, value] of Object.entries(changes)) value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace });
  };

  const caterers = useQuery({
    queryKey: ['/admin/caterers', 'filter'], refetchInterval: false,
    queryFn: async () => (await Promise.all(['active', 'inactive'].map((status) => api<Page<CatererRow>>(`/admin/caterers?status=${status}`)))).flatMap((page) => page.rows),
  });
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api<string[]>('/admin/departments'), refetchInterval: false, enabled: report === 'transactions' });

  const query = new URLSearchParams({ from, to });
  const filters = report === 'transactions' ? ['catererId', 'employeeId', 'department', 'category', 'type'] : report === 'summary' ? [] : ['catererId'];
  for (const key of filters) if (params.get(key)) query.set(key, params.get(key)!);
  const valid = from <= to;
  /** Opens the transactions behind a number, keeping the dates. */
  const drill = (changes: Record<string, string>) => {
    const next = new URLSearchParams({ report: 'transactions', from, to, ...(params.get('catererId') ? { catererId: params.get('catererId')! } : {}), ...changes });
    if (custom) next.set('custom', '1');
    setParams(next);
    scrollTo(0, 0);
  };
  const catererName = caterers.data?.find((row) => String(row.id) === params.get('catererId'))?.businessName;

  return (
    <>
      <PageTitle title="Reports" note={<span className="hidden print:inline">{REPORTS.find(({ id }) => id === report)!.label}: {showDate(from)} to {showDate(to)}{catererName && `, ${catererName}`}</span>}>
        <a
          href={valid ? `/api/admin/reports/${report}.xlsx?${query}` : undefined} download aria-disabled={!valid}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-white px-4 font-semibold hover:bg-ground aria-disabled:opacity-50"
        ><Download className="size-5" aria-hidden /> Excel</a>
        <Button kind="plain" onClick={() => print()}><Printer className="size-5" aria-hidden /> Print</Button>
      </PageTitle>
      <BalanceStatus />

      <div className="no-print -mx-4 mb-5 overflow-x-auto px-4">
        <div role="tablist" aria-label="Report" className="flex min-w-max gap-1 border-b border-line">
          {REPORTS.map(({ id, label }) => (
            <button
              key={id} type="button" role="tab" aria-selected={id === report} onClick={() => set({ report: id, employeeId: null }, false)}
              className={`-mb-px min-h-11 border-b-3 px-3.5 font-semibold whitespace-nowrap ${id === report ? 'border-teal-deep text-teal-deep' : 'border-transparent text-muted hover:text-ink'}`}
            >{label}</button>
          ))}
        </div>
      </div>

      <div className="no-print mb-5 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <Select
          label="Period" value={custom ? 'custom' : wholeMonth!} className="col-span-2 sm:w-52"
          onChange={(value) => (value === 'custom' ? set({ custom: '1', from, to }) : set({ custom: null, from: value, to: monthEnd(value) }))}
        >
          {months.map((month) => <option key={month} value={month}>{showMonth(month)}</option>)}
          <option value="custom">Choose Dates</option>
        </Select>
        {custom && (
          <>
            <Field label="From" type="date" value={from} max={istDate(new Date())} onChange={(e) => e.target.value && set({ custom: '1', from: e.target.value, to })} />
            <Field label="To" type="date" value={to} error={valid ? undefined : 'Must be after From'} onChange={(e) => e.target.value && set({ custom: '1', from, to: e.target.value })} />
          </>
        )}
        {filters.includes('catererId') && (caterers.data?.length ?? 0) > 1 && (
          <Select label="Caterer" value={params.get('catererId') ?? ''} onChange={(value) => set({ catererId: value || null })} className="sm:w-52">
            <option value="">All Caterers</option>
            {caterers.data!.map((row) => <option key={row.id} value={row.id}>{row.businessName}{row.isActive ? '' : ' (deleted)'}</option>)}
          </Select>
        )}
        {report === 'transactions' && (
          <>
            <Select label="Type" value={params.get('type') ?? ''} onChange={(value) => set({ type: value || null })} className="sm:w-48">
              <option value="">All Types</option>
              <option value="order">Cabin Order</option><option value="counter">Scan & Pay</option><option value="request">Request Accepted</option>
              <option value="auto_debit">7 PM Auto-Accept</option><option value="refund">Refund</option><option value="collection">Outstanding Collected</option>
              <option value="adjustment">Coupon Adjustment</option><option value="allowance">Monthly Credit</option><option value="lapse">Unused Money Lapsed</option>
            </Select>
            <Select label="Category" value={params.get('category') ?? ''} onChange={(value) => set({ category: value || null })} className="sm:w-44">
              <option value="">Food and Tea</option><option value="food">Food</option><option value="tea">Tea</option>
            </Select>
            <Select label="Department" value={params.get('department') ?? ''} onChange={(value) => set({ department: value || null })} className="col-span-2 sm:w-48">
              <option value="">All Departments</option>
              {departments.data?.map((name) => <option key={name}>{name}</option>)}
            </Select>
            <EmployeeFilter id={params.get('employeeId')} onChange={(id) => set({ employeeId: id })} />
          </>
        )}
      </div>

      {valid && report === 'payable' && <PayableTable query={query.toString()} drill={drill} />}
      {valid && report === 'meetings' && <MeetingsTable query={query.toString()} drill={drill} />}
      {valid && report === 'usage' && <UsageTable query={query.toString()} drill={drill} />}
      {valid && report === 'summary' && <SummaryTable query={query.toString()} drill={drill} />}
      {valid && report === 'outstanding' && <OutstandingTable query={query.toString()} drill={drill} />}
      {valid && report === 'transactions' && (
        <TransactionsTable query={query.toString()} page={Math.max(1, Number(params.get('page')) || 1)} onPage={(page) => { const next = new URLSearchParams(params); next.set('page', String(page)); setParams(next); }} />
      )}
    </>
  );
}

function EmployeeFilter({ id, onChange }: { id: string | null; onChange(id: string | null): void }) {
  // MMRC has a few hundred employees, so the first pages of names are enough to pick from.
  const people = useQuery({
    queryKey: ['/admin/employees', 'filter'], refetchInterval: false, placeholderData: keepPreviousData,
    queryFn: async () => {
      const load = (path: string, status: string, page: number) => api<Page<{ id: number; name: string; department?: string; isActive: boolean }>>(`${path}?status=${status}&page=${page}`);
      const all: (EmployeeRow | (MeetingRow & { department?: string }))[] = [];
      for (const path of ['/admin/employees', '/admin/meetings']) {
        for (const status of ['active', 'inactive']) {
          for (let page = 1; ; page += 1) {
            const { rows, total } = await load(path, status, page);
            all.push(...(rows as (EmployeeRow | MeetingRow)[]));
            if (rows.length === 0 || page * 50 >= total) break;
          }
        }
      }
      return all;
    },
  });
  return (
    <Select label="Employee / Meeting" value={id ?? ''} onChange={(value) => onChange(value || null)} className="col-span-2 sm:w-60">
      <option value="">All Accounts</option>
      {people.data?.map((row) => <option key={row.id} value={row.id}>{row.name}{'department' in row && row.department ? `, ${row.department}` : ' (Meeting)'}{row.isActive ? '' : ' (deleted)'}</option>)}
    </Select>
  );
}

/** Quiet when every balance matches its ledger, and red when one doesn't. */
function BalanceStatus() {
  const client = useQueryClient();
  const check = useQuery({ queryKey: ['balanceCheck'], queryFn: () => api<BalanceCheck | null>('/admin/reports/balance-check') });
  const { busy, error, run } = useAction();
  const again = () => run(async () => client.setQueryData(['balanceCheck'], await post<BalanceCheck>('/admin/reports/balance-check')));
  if (!check.data) return null;
  const { mismatches, ranAt, details, accountsChecked } = check.data;
  if (mismatches === 0) {
    return (
      <div className="no-print mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5 font-semibold text-food"><CircleCheck className="size-4.5" aria-hidden /> All {accountsChecked} accounts match their transactions</span>
        <span className="text-muted">Checked {showDateTime(ranAt)}</span>
        <button type="button" onClick={again} disabled={busy} className="min-h-8 font-semibold text-teal-deep underline">{busy ? 'Checking' : 'Check Now'}</button>
        {error && <span className="text-due">{error.message}</span>}
      </div>
    );
  }
  return (
    <Card className="mb-5 border-due! bg-due-wash! p-5 text-due">
      <p role="alert" className="flex items-center gap-2 text-lg font-bold"><TriangleAlert className="size-6" aria-hidden /> {mismatches} {mismatches === 1 ? 'balance does' : 'balances do'} not match the transactions</p>
      <p className="mt-1">Don't pay the caterer from these reports until your IT team has looked into this. Checked {showDateTime(ranAt)}.</p>
      <ul className="my-3 list-disc pl-6">
        {details.slice(0, 10).map((row) => <li key={`${row.employeeId}-${row.account}`}>{row.name}, {row.account}: balance {formatINR(row.storedPaise)}, transactions {formatINR(row.ledgerPaise)}</li>)}
      </ul>
      <Button kind="plain" busy={busy} onClick={again} className="no-print">Check Again</Button>
    </Card>
  );
}
