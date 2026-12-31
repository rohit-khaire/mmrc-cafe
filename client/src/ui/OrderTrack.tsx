import type { OrderView } from '@mmrc/shared';
import { showTime } from './format.ts';

/** Who marked it delivered. Orders delivered before this was saved say only "Delivered". */
export function deliveredText({ deliveredByRole }: Pick<OrderView, 'deliveredByRole'>): string {
  if (deliveredByRole === 'caterer') return 'Marked delivered by caterer';
  return deliveredByRole === 'employee' ? 'Received by employee' : 'Delivered';
}

/** An order's progress, drawn as three stops on a metro line. */
export function OrderTrack({ order }: { order: OrderView }) {
  const stops = [
    { label: 'Placed', at: order.placedAt },
    { label: 'Out for delivery', at: order.dispatchedAt },
    { label: deliveredText(order), at: order.deliveredAt },
  ];
  const reached = stops.findLastIndex((stop) => stop.at);
  return (
    <ol className="flex" aria-label="Order progress">
      {stops.map((stop, i) => {
        const done = i <= reached;
        return (
          <li key={stop.label} className="relative flex flex-1 flex-col items-center text-center" aria-current={i === reached ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className={`absolute top-[9px] right-1/2 h-1.5 w-full ${done ? 'bg-teal' : 'bg-line'}`} />}
            <span aria-hidden className={`relative z-10 size-6 rounded-full border-[5px] bg-white ${done ? 'border-teal-deep' : 'border-line'} ${i === reached && i < 2 ? 'ring-4 ring-teal/25' : ''}`} />
            <span className={`mt-1.5 text-sm font-semibold ${done ? '' : 'text-muted'}`}>{stop.label}</span>
            <span className="text-xs text-muted">{stop.at ? showTime(stop.at) : <span className="sr-only">not yet</span>}</span>
          </li>
        );
      })}
    </ol>
  );
}
