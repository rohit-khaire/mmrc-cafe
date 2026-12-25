import { CircleAlert, LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatINR, type Category } from '@mmrc/shared';
import { Button } from './controls.tsx';

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-2xl border border-line bg-white shadow-card ${className}`}>{children}</div>
);

export function PageTitle({ title, children, note }: { title: string; children?: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight lg:text-[28px]">{title}</h1>
        {note && <p className="mt-0.5 text-muted">{note}</p>}
      </div>
      {children && <div className="no-print flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

const TONES = {
  food: 'bg-food-wash text-food', tea: 'bg-tea-wash text-tea', teal: 'bg-wash text-teal-press',
  wait: 'bg-wait-wash text-wait', due: 'bg-due-wash text-due', plain: 'bg-ink/6 text-muted',
};
export const Badge = ({ tone = 'plain', children }: { tone?: keyof typeof TONES; children: ReactNode }) => (
  <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ${TONES[tone]}`}>{children}</span>
);

export const CategoryBadge = ({ category }: { category: Category }) => <Badge tone={category}>{category === 'food' ? 'Food' : 'Tea'}</Badge>;

/** Food always on green and Tea always on brown, so the counter can tell them apart at a glance. */
export function AmountBlocks({ food, tea, size = 'small' }: { food: number; tea: number; size?: 'small' | 'large' }) {
  const large = size === 'large';
  return (
    <div className={large ? 'grid gap-3' : 'flex flex-wrap gap-1.5'}>
      {([['food', food], ['tea', tea]] as const).filter(([, amount]) => amount !== 0).map(([category, amount]) => (
        <div
          key={category}
          className={`flex items-center justify-between text-white ${category === 'food' ? 'bg-food' : 'bg-tea'} ${
            large ? 'rounded-2xl px-6 py-7' : 'gap-2 rounded-lg px-2.5 py-1'}`}
        >
          <span className={large ? 'text-2xl font-bold' : 'text-xs font-semibold'}>{category === 'food' ? 'Food' : 'Tea'}</span>
          <span className={large ? 'text-5xl font-extrabold tracking-tight' : 'text-sm font-bold'}>{formatINR(Math.abs(amount))}</span>
        </div>
      ))}
    </div>
  );
}

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 py-16 text-muted"><LoaderCircle className="size-5 animate-spin" aria-hidden /> {label}</div>
);

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-line bg-white/60 px-6 py-12 text-center">
      <span className="mb-3 flex size-12 items-center justify-center rounded-full bg-wash text-teal-deep"><Icon className="size-6" aria-hidden /></span>
      <p className="text-lg font-bold">{title}</p>
      {children && <div className="mt-1 max-w-sm text-muted">{children}</div>}
    </div>
  );
}

export function Notice({ tone, children, className = '' }: { tone: 'wait' | 'due' | 'teal'; children: ReactNode; className?: string }) {
  return (
    <div role={tone === 'due' ? 'alert' : undefined} className={`flex items-start gap-2.5 rounded-xl px-4 py-3 font-medium ${TONES[tone]} ${className}`}>
      <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden /><div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Shows a list's loading and error states, so every page handles them the same way. */
export function Loaded<T>({ query, children }: {
  query: { data: T | undefined; error: Error | null; isPending: boolean; refetch(): unknown }; children(data: T): ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) {
    return (
      <Notice tone="due">
        <p>{query.error.message}</p>
        <Button kind="plain" className="mt-2" onClick={() => query.refetch()}>Try again</Button>
      </Notice>
    );
  }
  return <Loading />;
}
