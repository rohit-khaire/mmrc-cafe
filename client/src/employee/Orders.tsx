import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import { formatINR, type OrderView } from '@mmrc/shared';
import { api, post } from '../api.ts';
import { Button } from '../ui/controls.tsx';
import { useAction } from '../ui/dialog.tsx';
import { AmountBlocks, Badge, Card, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { showWhen } from '../ui/format.ts';
import { OrderTrack } from '../ui/OrderTrack.tsx';

export function Orders() {
  const orders = useQuery({ queryKey: ['orders'], queryFn: () => api<OrderView[]>('/employee/orders') });
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="My orders" note="Orders delivered to your cabin" />
      <Loaded query={orders}>
        {(data) => (data.length === 0
          ? <Empty icon={Truck} title="No orders yet">Order from today's menu and follow the delivery here.</Empty>
          : <div className="space-y-4">{data.map((order) => <OrderCard key={order.id} order={order} />)}</div>)}
      </Loaded>
    </div>
  );
}

function OrderCard({ order }: { order: OrderView }) {
  const client = useQueryClient();
  const { busy, error, run } = useAction();
  const delivered = async () => {
    await run(() => post(`/employee/orders/${order.id}/delivered`));
    void client.invalidateQueries({ queryKey: ['orders'] });
  };
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="font-bold">Order {order.id}</p>
          <p className="text-sm text-muted">{showWhen(order.placedAt)} · {order.deliverTo}</p>
        </div>
        <p className="text-lg font-bold">{formatINR(order.foodPaise + order.teaPaise)}</p>
      </div>
      <p className="mb-3">{order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <AmountBlocks food={order.foodPaise} tea={order.teaPaise} />
        {order.isMeeting
          ? <Badge>{order.meetingName ?? 'Meeting'}: MMRC pays</Badge>
          : order.outstandingPaise > 0 && <Badge tone="due">{formatINR(order.outstandingPaise)} outstanding</Badge>}
      </div>
      {order.status === 'cancelled'
        ? <Notice tone="due" className="mt-4">Cancelled by {order.catererName}: {order.cancelReason}. {order.isMeeting ? 'Nothing is charged for it.' : 'Your money was returned.'}</Notice>
        : <div className="mt-5"><OrderTrack order={order} /></div>}
      {error && <Notice tone="due" className="mt-4">{error.message}</Notice>}
      {order.status === 'out_for_delivery' && <Button wide className="mt-5" busy={busy} onClick={delivered}>I have received it</Button>}
    </Card>
  );
}
