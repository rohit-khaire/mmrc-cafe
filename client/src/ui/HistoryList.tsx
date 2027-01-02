import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowDownLeft, BellRing, Banknote, CalendarX2, History, QrCode, RotateCcw, Truck, UserCheck, type LucideIcon } from 'lucide-react';
import { formatINR, type HistoryRow, type TxnType } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button } from './controls.tsx';
import { Badge, Card, Empty, Loaded } from './display.tsx';
import { showDateTime, showDayHeading, showTime } from './format.ts';

export const TYPES: Record<TxnType, { label: string; icon: LucideIcon }> = {
  adjustment: { label: 'Coupon Adjustment', icon: ArrowDownLeft },
  allowance: { label: 'Monthly Credit', icon: ArrowDownLeft },
  lapse: { label: 'Unused Money Lapsed', icon: CalendarX2 },
  order: { label: 'Cabin Order', icon: Truck },
  counter: { label: 'Scan & Pay', icon: QrCode },
  request: { label: 'Request Accepted', icon: UserCheck },
  auto_debit: { label: '7 PM Auto-Accept', icon: BellRing },
  refund: { label: 'Refund', icon: RotateCcw },
  collection: { label: 'Outstanding Collected', icon: Banknote },
};

/** Signed total of a transaction, as the employee/meeting account sees it: below zero means spent. */
const total = (row: HistoryRow) =>
  row.foodPaise + row.teaPaise - row.outstandingFoodPaise - row.outstandingTeaPaise - row.meetingFoodPaise - row.meetingTeaPaise;

export function HistoryList({ path, view }: { path: string; view: 'employee' | 'caterer' }) {
  const query = useInfiniteQuery({
    queryKey: ['history', path],
    queryFn: ({ pageParam }) => api<{ rows: HistoryRow[]; more: boolean }>(`${path}${path.includes('?') ? '&' : '?'}${pageParam ? `before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.more ? page.rows.at(-1)!.id : undefined),
    refetchInterval: false,
  });
  return (
    <Loaded query={query}>
      {({ pages }) => {
        const rows = pages.flatMap((page) => page.rows);
        if (rows.length === 0) return <Empty icon={History} title="No transactions yet">Payments, refunds and collections are listed here.</Empty>;
        const days = new Map<string, HistoryRow[]>();
        for (const row of rows) days.set(row.businessDate, [...(days.get(row.businessDate) ?? []), row]);
        return (
          <div className="space-y-6">
            {[...days].map(([date, list]) => (
              <section key={date}>
                <h2 className="mb-2 font-bold text-muted">{showDayHeading(date)}</h2>
                <Card className="divide-y divide-line">{list.map((row) => <Row key={row.id} row={row} view={view} />)}</Card>
              </section>
            ))}
            {query.hasNextPage && <Button kind="plain" wide busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Show Older Transactions</Button>}
          </div>
        );
      }}
    </Loaded>
  );
}

function Row({ row, view }: { row: HistoryRow; view: 'employee' | 'caterer' }) {
  const { label: defaultLabel, icon: Icon } = TYPES[row.type];
  const label = view === 'employee' && row.type === 'counter' ? 'Scan & Order' : defaultLabel;
  const owed = row.outstandingFoodPaise + row.outstandingTeaPaise;
  const meeting = row.meetingFoodPaise + row.meetingTeaPaise;
  const food = row.foodPaise - row.outstandingFoodPaise - row.meetingFoodPaise;
  const tea = row.teaPaise - row.outstandingTeaPaise - row.meetingTeaPaise;
  // The caterer receives what the employee spends, so the sign is the other way round.
  const amount = row.type === 'collection' ? row.collectedPaise : view === 'caterer' ? -total(row) : total(row);
  const person = [row.employee.designation, row.employee.department].filter(Boolean).join(', ');
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-ground/60 [&::-webkit-details-marker]:hidden">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-wash text-teal-deep"><Icon className="size-5" aria-hidden /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{view === 'caterer' ? row.employee.name : row.catererName ?? label}</span>
          <span className="block text-sm text-muted">{row.catererName || view === 'caterer' ? `${label} · ` : ''}{showTime(row.at)}</span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className={`font-bold ${row.type !== 'collection' && amount > 0 ? 'text-food' : ''}`}>{row.type !== 'collection' && amount > 0 ? '+' : ''}{formatINR(amount)}</span>
          <span className="flex gap-1">
            {food !== 0 && <Badge tone="food">Food</Badge>}
            {tea !== 0 && <Badge tone="tea">Tea</Badge>}
            {meeting !== 0 && <Badge tone="teal">Meeting</Badge>}
            {owed > 0 && <Badge tone="due">Outstanding</Badge>}
          </span>
        </span>
      </summary>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 bg-ground/60 px-4 py-3 pl-17 text-sm [&_dt]:text-muted">
        <dt>Transaction</dt><dd>{row.id}{row.orderId ? `, order ${row.orderId}` : ''}</dd>
        <dt>Time</dt><dd>{showDateTime(row.at)}</dd>
        {view === 'caterer' && person && <><dt>{row.employee.isMeeting ? 'Account' : 'Employee'}</dt><dd>{person}</dd></>}
        {row.items && <><dt>Items</dt><dd>{row.items}</dd></>}
        {food !== 0 && <><dt>Food</dt><dd>{formatINR(Math.abs(food))}</dd></>}
        {tea !== 0 && <><dt>Tea</dt><dd>{formatINR(Math.abs(tea))}</dd></>}
        {meeting !== 0 && <><dt>Payable by MMRC</dt><dd>{formatINR(Math.abs(meeting))}</dd></>}
        {owed !== 0 && <><dt>{owed > 0 ? 'Added to Outstanding' : 'Taken off Outstanding'}</dt><dd>{formatINR(Math.abs(owed))}</dd></>}
        {row.note && <><dt>Note</dt><dd>{row.note}</dd></>}
      </dl>
    </details>
  );
}
