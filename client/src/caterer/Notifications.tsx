import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, MapPin, QrCode } from 'lucide-react';
import { useState } from 'react';
import { formatINR, type OrderView } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button, Choice } from '../ui/controls.tsx';
import { ReasonDialog, useAction } from '../ui/dialog.tsx';
import { AmountBlocks, Badge, Card, CategoryBadge, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showTime, showWhen } from '../ui/format.ts';
import { deliveredText } from '../ui/OrderTrack.tsx';
import { useActiveOrders } from './index.tsx';

export function Notifications() {
  const [tab, setTab] = useState<'orders' | 'counter' | 'done'>('orders');
  const active = useActiveOrders();
  return (
    <>
      <PageTitle title="Notifications" note="New orders and payments appear here by themselves" />
      <Choice
        label="Show" className="mb-5 max-w-xl" value={tab} onChange={(id) => setTab(id)}
        options={[
          { id: 'orders', label: 'Cabin orders' },
          { id: 'counter', label: 'Counter' },
          { id: 'done', label: 'Finished' },
        ]}
      />
      {tab === 'orders' && (
        <Loaded query={active}>
          {(orders) => (orders.length === 0
            ? <Empty icon={ClipboardCheck} title="No orders waiting">Orders from cabins appear here as soon as they are paid.</Empty>
            : <div className="grid items-start gap-4 lg:grid-cols-2">{orders.map((order) => <ActiveOrder key={order.id} order={order} />)}</div>)}
        </Loaded>
      )}
      {tab === 'counter' && <CounterPayments />}
      {tab === 'done' && <DoneOrders />}
    </>
  );
}

const personLine = (order: OrderView) => [order.employee.designation, order.employee.department].filter(Boolean).join(', ');

function ActiveOrder({ order }: { order: OrderView }) {
  const client = useQueryClient();
  const { busy, error, run } = useAction();
  const [cancelling, setCancelling] = useState(false);
  const refresh = () => { for (const queryKey of [['orders'], ['history'], ['outstanding']]) void client.invalidateQueries({ queryKey }); };
  const move = async (action: 'dispatch' | 'delivered') => {
    await run(() => post(`/caterer/orders/${order.id}/${action}`));
    refresh();
  };
  const out = order.status === 'out_for_delivery';
  return (
    <Card className={`p-5 ${out ? '' : 'border-teal/60!'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-bold break-words">{order.employee.name}</p>
          <p className="text-sm text-muted">{personLine(order)}</p>
          {order.isMeeting && <p className="text-sm font-semibold break-words">{order.meetingName ?? 'Meeting'}: MMRC pays, collect nothing</p>}
        </div>
        <div className="shrink-0 text-right">
          <Badge tone={out ? 'wait' : 'teal'}>{out ? 'Out for delivery' : 'New'}</Badge>
          <p className="mt-1 text-sm text-muted">{showWhen(order.placedAt)}</p>
        </div>
      </div>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-ground px-3 py-2 font-semibold"><MapPin className="mt-0.5 size-4.5 shrink-0 text-teal-deep" aria-hidden /> <span className="min-w-0 break-words">{order.deliverTo}</span></p>
      <ul className="my-3 space-y-1.5">
        {order.items.map((item, i) => (
          <li key={i} className="flex items-center gap-3"><span className="w-9 text-lg font-extrabold">{item.quantity} ×</span><span className="flex-1 font-semibold">{item.name}</span><CategoryBadge category={item.category} /></li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <AmountBlocks food={order.foodPaise} tea={order.teaPaise} />
        <span className="text-sm text-muted">Order {order.id}</span>
      </div>
      {error && <Notice tone="due" className="mt-3">{error.message}</Notice>}
      <div className="mt-4 flex gap-3">
        <Button className="flex-1" busy={busy} onClick={() => move(out ? 'delivered' : 'dispatch')}>{out ? 'Mark as delivered' : 'Out for delivery'}</Button>
        <Button kind="danger" onClick={() => setCancelling(true)}>Cancel</Button>
      </div>
      {cancelling && (
        <ReasonDialog
          title={`Cancel order ${order.id}?`} action="Cancel order" placeholder="For example: poha is finished"
          note={order.isMeeting
            ? <>{formatINR(order.foodPaise + order.teaPaise)} comes off MMRC's bill. {order.employee.name} will see your reason.</>
            : <>{formatINR(order.foodPaise + order.teaPaise)} goes back to {order.employee.name}, who will see your reason.</>}
          onSubmit={async (reason) => { await post(`/caterer/orders/${order.id}/cancel`, { reason }); refresh(); }} onClose={() => setCancelling(false)}
        />
      )}
    </Card>
  );
}

function CounterPayments() {
  const payments = useQuery({ queryKey: ['counter'], queryFn: () => api<OrderView[]>('/caterer/counter') });
  return (
    <Loaded query={payments}>
      {(data) => (data.length === 0
        ? <Empty icon={QrCode} title="No counter payments today">When someone scans your QR code and pays, it shows here at once.</Empty>
        : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.map((payment) => (
              <li key={payment.id} className="animate-rise">
                <Card className="overflow-hidden">
                  <div className="flex text-white">
                    {payment.foodPaise > 0 && <div className="flex-1 bg-food px-4 py-3"><p className="text-sm font-semibold">Food</p><p className="text-3xl font-extrabold">{formatINR(payment.foodPaise)}</p></div>}
                    {payment.teaPaise > 0 && <div className="flex-1 bg-tea px-4 py-3"><p className="text-sm font-semibold">Tea</p><p className="text-3xl font-extrabold">{formatINR(payment.teaPaise)}</p></div>}
                  </div>
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0"><p className="truncate font-bold">{payment.employee.name}</p><p className="truncate text-sm text-muted">{payment.isMeeting ? 'Meeting account: MMRC pays' : personLine(payment)}</p></div>
                    <p className="shrink-0 font-bold">{showTime(payment.placedAt)}</p>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        ))}
    </Loaded>
  );
}

function DoneOrders() {
  const done = useQuery({ queryKey: ['orders', 'done'], queryFn: () => api<OrderView[]>('/caterer/orders?view=done') });
  return (
    <Loaded query={done}>
      {(data) => (data.length === 0
        ? <Empty icon={ClipboardCheck} title="No finished online orders yet" />
        : (
          <Card className="divide-y divide-line">
            {data.map((order) => (
              <div key={order.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{order.employee.name} <span className="font-normal text-muted">· order {order.id}</span></p>
                  {order.isMeeting && <p className="text-sm font-semibold">{order.meetingName ?? 'Meeting'}: MMRC pays</p>}
                  <p className="text-sm">{order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</p>
                  <p className="text-sm text-muted">{showWhen(order.deliveredAt ?? order.cancelledAt ?? order.placedAt)}{order.cancelReason && ` · ${order.cancelReason}`}</p>
                  {order.deliveredByRole && <p className="text-sm text-muted">{deliveredText(order)}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-bold">{formatINR(order.foodPaise + order.teaPaise)}</p>
                  <Badge tone={order.status === 'cancelled' ? 'due' : 'food'}>
                    {order.status === 'delivered' ? 'Online · Delivered' : 'Online · Cancelled'}
                  </Badge>
                </div>
              </div>
            ))}
          </Card>
        ))}
    </Loaded>
  );
}
