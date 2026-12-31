import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileSearch } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  formatINR, monthEnd, type HistoryRow, type MeetingReportRow, type OutstandingReportRow, type PayableReport, type PersonSummary, type SummaryRow, type TransactionsReport, type UsageRow,
} from '@mmrc/shared';
import { api } from '../api.ts';
import { Button } from '../ui/controls.tsx';
import { Badge, Card, Empty, Loaded } from '../ui/display.tsx';
import { showDate, showDateTime, showMonth } from '../ui/format.ts';
import { TYPES } from '../ui/HistoryList.tsx';

type Drill = (changes: Record<string, string>) => void;

const useReport = <T,>(name: string, query: string) =>
  useQuery({ queryKey: ['report', name, query], queryFn: () => api<T>(`/admin/reports/${name}?${query}`), placeholderData: keepPreviousData, staleTime: 0 });

interface Column<T> {
  head: string;
  cell(row: T): ReactNode;
  /** Money columns are right-aligned and can have a total. */
  money?: boolean;
  total?: ReactNode;
  strong?: boolean;
}

/** A table on laptops. On phones each row becomes a small card, so nothing is cut off. */
function Table<T>({ columns, rows, rowKey, onOpen, openLabel }: {
  columns: Column<T>[]; rows: T[]; rowKey(row: T): string | number; onOpen?(row: T): void; openLabel?(row: T): string;
}) {
  const hasTotals = columns.some((column) => column.total !== undefined);
  const [first, ...rest] = columns;
  return (
    <>
      <Card className="hidden overflow-x-auto md:block print:block print:border-0 print:shadow-none">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-wash text-sm">{columns.map((column) => <th key={column.head} scope="col" className={`px-4 py-2.5 font-bold ${column.money ? 'text-right' : ''}`}>{column.head}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => (
              <tr key={rowKey(row)} className={onOpen ? 'hover:bg-ground' : ''}>
                {columns.map((column, i) => (
                  <td key={column.head} className={`px-4 py-2.5 align-top ${column.money ? 'text-right whitespace-nowrap' : ''} ${column.strong ? 'font-bold' : ''}`}>
                    {i === 0 && onOpen
                      ? <button type="button" onClick={() => onOpen(row)} title={openLabel?.(row)} className="text-left font-semibold text-teal-deep hover:underline print:text-ink">{column.cell(row)}</button>
                      : column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {hasTotals && (
            <tfoot><tr className="border-t-2 border-ink/20 font-bold">{columns.map((column, i) => <td key={column.head} className={`px-4 py-3 ${column.money ? 'text-right whitespace-nowrap' : ''}`}>{i === 0 ? 'Total' : column.total}</td>)}</tr></tfoot>
          )}
        </table>
      </Card>

      <div className="space-y-3 md:hidden print:hidden">
        {hasTotals && (
          <Card className="border-teal/50! bg-wash! p-4">
            <p className="mb-1 font-bold">Total</p>
            <Pairs pairs={rest.filter((column) => column.total !== undefined).map((column) => [column.head, column.total, column.strong])} />
          </Card>
        )}
        {rows.map((row) => (
          <Card key={rowKey(row)} className="p-4">
            <div className="mb-1 font-semibold">
              {onOpen ? <button type="button" onClick={() => onOpen(row)} title={openLabel?.(row)} className="min-h-11 w-full text-left text-teal-deep">{first!.cell(row)}</button> : first!.cell(row)}
            </div>
            <Pairs pairs={rest.map((column) => [column.head, column.cell(row), column.strong])} />
          </Card>
        ))}
      </div>
    </>
  );
}

const Pairs = ({ pairs }: { pairs: [string, ReactNode, boolean | undefined][] }) => (
  <dl className="space-y-1">
    {pairs.filter(([, value]) => value !== null && value !== '').map(([label, value, strong]) => (
      <div key={label} className="flex justify-between gap-4"><dt className="text-sm text-muted">{label}</dt><dd className={`text-right ${strong ? 'font-bold' : ''}`}>{value}</dd></div>
    ))}
  </dl>
);

const Nothing = () => <Empty icon={FileSearch} title="Nothing in this period">Choose another period, or change the filters.</Empty>;
const add = <T,>(rows: T[], pick: (row: T) => number) => formatINR(rows.reduce((sum, row) => sum + pick(row), 0));
const Person = ({ person }: { person: PersonSummary }) => (
  <>{person.name}<span className="block text-sm font-normal text-muted">{[person.designation, person.department].filter(Boolean).join(', ')}</span></>
);

export function PayableTable({ query, drill }: { query: string; drill: Drill }) {
  const report = useReport<PayableReport>('payable', query);
  return (
    <Loaded query={report}>
      {({ caterers, totalPayablePaise, totalMeetingPaise }) => (caterers.length === 0 ? <Nothing /> : (
        <div className="space-y-8">
          <Card className="p-5 lg:p-6">
            <p className="font-semibold text-muted">MMRC owes {caterers.length === 1 ? caterers[0]!.catererName : 'all caterers'}</p>
            <p className="text-4xl font-extrabold tracking-tight lg:text-5xl">{formatINR(totalPayablePaise)}</p>
            <p className="mt-2 text-muted">
              Spending from employee coupons and meeting accounts, minus refunds. Outstanding is not included, because employees pay it themselves.
              {totalMeetingPaise > 0 && <> Includes <b className="text-ink">{formatINR(totalMeetingPaise)}</b> from meeting accounts.</>}
            </p>
          </Card>
          {caterers.map((caterer) => (
            <section key={caterer.catererId} aria-labelledby={`caterer-${caterer.catererId}`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 id={`caterer-${caterer.catererId}`} className="text-lg font-bold">{caterer.catererName}: {formatINR(caterer.payablePaise)}</h2>
                <Button kind="quiet" className="no-print" onClick={() => drill({ catererId: String(caterer.catererId) })}>See All Transactions</Button>
              </div>
              <Table
                rows={caterer.days} rowKey={(day) => day.date}
                onOpen={(day) => drill({ catererId: String(caterer.catererId), from: day.date, to: day.date, custom: '1' })} openLabel={(day) => `Transactions on ${showDate(day.date)}`}
                columns={[
                  { head: 'Date', cell: (day) => showDate(day.date) },
                  { head: 'Food', money: true, cell: (day) => formatINR(day.foodPaise), total: formatINR(caterer.foodPaise) },
                  { head: 'Tea', money: true, cell: (day) => formatINR(day.teaPaise), total: formatINR(caterer.teaPaise) },
                  { head: 'Refunds', money: true, cell: (day) => (day.refundPaise ? formatINR(-day.refundPaise) : formatINR(0)), total: formatINR(-(caterer.foodRefundPaise + caterer.teaRefundPaise) || 0) },
                  { head: 'Meetings', money: true, cell: (day) => formatINR(day.meetingPaise), total: formatINR(caterer.meetingPaise) },
                  { head: 'MMRC Pays', money: true, strong: true, cell: (day) => formatINR(day.payablePaise), total: formatINR(caterer.payablePaise) },
                  { head: 'Employees Pay', money: true, cell: (day) => <span className="text-muted">{formatINR(day.outstandingPaise)}</span>, total: <span className="font-normal text-muted">{formatINR(caterer.outstandingPaise)}</span> },
                ]}
              />
            </section>
          ))}
        </div>
      ))}
    </Loaded>
  );
}

export function MeetingsTable({ query, drill }: { query: string; drill: Drill }) {
  const report = useReport<MeetingReportRow[]>('meetings', query);
  return (
    <Loaded query={report}>
      {(rows) => (rows.length === 0 ? <Nothing /> : (
        <div className="space-y-5">
          <Card className="p-5 lg:p-6">
            <p className="font-semibold text-muted">Total Meeting Spending (Payable by MMRC)</p>
            <p className="text-4xl font-extrabold tracking-tight">{add(rows, (row) => row.totalPaise)}</p>
            <p className="mt-2 text-muted">
              {rows.reduce((n, row) => n + row.ordersCount, 0)} orders across {new Set(rows.map((row) => row.meeting.id)).size} meeting {new Set(rows.map((row) => row.meeting.id)).size === 1 ? 'account' : 'accounts'}. Already included in Caterer Payable.
            </p>
          </Card>
          <Table
            rows={rows}
            rowKey={(row) => `${row.meeting.id}-${row.catererId}`}
            onOpen={(row) => drill({ employeeId: String(row.meeting.id), catererId: String(row.catererId) })}
            openLabel={(row) => `Transactions of ${row.meeting.name}`}
            columns={[
              { head: 'Meeting Account', cell: (row) => <>{row.meeting.name}<span className="block text-sm font-normal text-muted"><Badge tone="teal">Meeting</Badge></span></> },
              { head: 'Caterer', cell: (row) => row.catererName },
              { head: 'Orders', money: true, cell: (row) => row.ordersCount, total: rows.reduce((n, row) => n + row.ordersCount, 0) },
              { head: 'Food', money: true, cell: (row) => formatINR(row.foodPaise), total: add(rows, (row) => row.foodPaise) },
              { head: 'Tea', money: true, cell: (row) => formatINR(row.teaPaise), total: add(rows, (row) => row.teaPaise) },
              { head: 'Refunds', money: true, cell: (row) => (row.refundPaise ? formatINR(-row.refundPaise) : formatINR(0)), total: formatINR(-rows.reduce((n, row) => n + row.refundPaise, 0) || 0) },
              { head: 'MMRC Pays', money: true, strong: true, cell: (row) => formatINR(row.totalPaise), total: add(rows, (row) => row.totalPaise) },
            ]}
          />
        </div>
      ))}
    </Loaded>
  );
}

export function UsageTable({ query, drill }: { query: string; drill: Drill }) {
  const report = useReport<UsageRow[]>('usage', query);
  return (
    <Loaded query={report}>
      {(rows) => (rows.length === 0 ? <Nothing /> : (
        <Table
          rows={rows} rowKey={(row) => row.employee.id} onOpen={(row) => drill({ employeeId: String(row.employee.id) })} openLabel={(row) => `Transactions of ${row.employee.name}`}
          columns={[
            { head: 'Employee', cell: (row) => <Person person={row.employee} /> },
            { head: 'Type', cell: (row) => (row.isSodexo ? <Badge tone="tea">Sodexo</Badge> : 'Normal') },
            { head: 'Credited', money: true, cell: (row) => formatINR(row.creditedPaise), total: add(rows, (row) => row.creditedPaise) },
            { head: 'Food', money: true, cell: (row) => formatINR(row.foodUsedPaise), total: add(rows, (row) => row.foodUsedPaise) },
            { head: 'Tea', money: true, cell: (row) => formatINR(row.teaUsedPaise), total: add(rows, (row) => row.teaUsedPaise) },
            { head: 'Lapsed', money: true, cell: (row) => formatINR(row.lapsedPaise), total: add(rows, (row) => row.lapsedPaise) },
            { head: 'Payable by MMRC', money: true, strong: true, cell: (row) => formatINR(row.foodUsedPaise + row.teaUsedPaise), total: add(rows, (row) => row.foodUsedPaise + row.teaUsedPaise) },
            { head: 'Payable to Caterer by the Employee (Outstanding Added)', money: true, cell: (row) => formatINR(row.outstandingAddedPaise), total: add(rows, (row) => row.outstandingAddedPaise) },
          ]}
        />
      ))}
    </Loaded>
  );
}

export function SummaryTable({ query, drill }: { query: string; drill: Drill }) {
  const report = useReport<SummaryRow[]>('summary', query);
  return (
    <Loaded query={report}>
      {(rows) => (rows.length === 0 ? <Nothing /> : (
        <>
          <Table
            rows={rows} rowKey={(row) => row.month}
            onOpen={(row) => drill({ from: row.month, to: monthEnd(row.month) })} openLabel={(row) => `Transactions in ${showMonth(row.month)}`}
            columns={[
              { head: 'Month', cell: (row) => showMonth(row.month) },
              { head: 'Credited', money: true, cell: (row) => formatINR(row.creditedPaise) },
              { head: 'Consumed', money: true, strong: true, cell: (row) => formatINR(row.consumedPaise) },
              { head: 'Lapsed', money: true, cell: (row) => formatINR(row.lapsedPaise) },
              { head: 'Meeting Spendings', money: true, cell: (row) => formatINR(row.meetingPaise) },
              { head: 'Remaining Coupons', money: true, cell: (row) => formatINR(row.inWalletsPaise) },
              { head: 'Check', cell: (row) => <Badge tone={row.balanced ? 'food' : 'due'}>{row.balanced ? 'Totals Agree' : 'Does not add up'}</Badge> },
            ]}
          />
          <p className="mt-3 text-sm text-muted">Totals agree when Credited = Consumed + Lapsed + Remaining Coupons. Meeting spendings are billed separately as Payable by MMRC. This report always covers whole months, up to {showDate(monthEnd(rows.at(-1)!.month))}.</p>
        </>
      ))}
    </Loaded>
  );
}

export function OutstandingTable({ query, drill }: { query: string; drill: Drill }) {
  const report = useReport<OutstandingReportRow[]>('outstanding', query);
  return (
    <Loaded query={report}>
      {(rows) => (rows.length === 0 ? <Nothing /> : (
        <>
          <p className="mb-3 text-muted">For information only. The caterer collects this from employees, and MMRC does not pay it.</p>
          <Table
            rows={rows} rowKey={(row) => `${row.employee.id}-${row.catererId}`} openLabel={(row) => `Transactions of ${row.employee.name}`}
            onOpen={(row) => drill({ employeeId: String(row.employee.id), catererId: String(row.catererId) })}
            columns={[
              { head: 'Employee', cell: (row) => <Person person={row.employee} /> },
              { head: 'Caterer', cell: (row) => row.catererName },
              { head: 'Outstanding', money: true, cell: (row) => formatINR(row.addedPaise), total: add(rows, (row) => row.addedPaise) },
              { head: 'Collected', money: true, cell: (row) => formatINR(row.collectedPaise), total: add(rows, (row) => row.collectedPaise) },
              { head: 'Balance Payable', money: true, strong: true, cell: (row) => formatINR(row.owedNowPaise), total: add(rows, (row) => row.owedNowPaise) },
            ]}
          />
        </>
      ))}
    </Loaded>
  );
}

const PAGE_SIZE = 50;

export function TransactionsTable({ query, page, onPage }: { query: string; page: number; onPage(page: number): void }) {
  const report = useReport<TransactionsReport>('transactions', `${query}&page=${page}`);
  const owed = (row: HistoryRow) => row.outstandingFoodPaise + row.outstandingTeaPaise;
  const blank = (paise: number) => (paise === 0 ? <span className="text-muted">₹0</span> : formatINR(paise));
  return (
    <Loaded query={report}>
      {({ rows, total, totals }) => {
        if (total === 0) return <Nothing />;
        const pages = Math.ceil(total / PAGE_SIZE);
        return (
          <>
            <p className="mb-3 text-muted">{total} {total === 1 ? 'transaction' : 'transactions'}. The total covers all of them. Negative amounts reduce the coupon balance.</p>
            <Table
              rows={rows} rowKey={(row) => row.id}
              columns={[
                { head: 'Employee', cell: (row) => <Person person={row.employee} /> },
                { head: 'Type', cell: (row) => <>{TYPES[row.type].label}{row.items && <span className="block text-sm text-muted">{row.items}</span>}{row.note && <span className="block text-sm text-muted">{row.note}</span>}</> },
                { head: 'Recorded', cell: (row) => <>{showDateTime(row.at)}<span className="block text-sm text-muted">No. {row.id}{row.actorName ? `, by ${row.actorName}` : ', automatic'}</span></> },
                { head: 'Food Coupons', money: true, cell: (row) => blank(row.foodPaise), total: formatINR(totals.foodPaise) },
                { head: 'Tea Coupons', money: true, cell: (row) => blank(row.teaPaise), total: formatINR(totals.teaPaise) },
                { head: 'Meeting (MMRC)', money: true, cell: (row) => blank(row.meetingFoodPaise + row.meetingTeaPaise), total: formatINR(totals.meetingPaise) },
                { head: 'Outstanding', money: true, cell: (row) => blank(owed(row) - row.collectedPaise), total: formatINR(totals.outstandingPaise - totals.collectedPaise) },
              ]}
            />
            {pages > 1 && (
              <div className="no-print mt-4 flex items-center justify-center gap-3">
                <Button kind="plain" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous Page"><ChevronLeft className="size-5" /></Button>
                <span className="font-semibold">Page {page} of {pages}</span>
                <Button kind="plain" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next Page"><ChevronRight className="size-5" /></Button>
              </div>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
