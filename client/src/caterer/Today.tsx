import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatINR, type Meal, type MenuItem, type TodayMenu } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button } from '../ui/controls.tsx';
import { useAction } from '../ui/dialog.tsx';
import { Card, Empty, Loaded, Notice, PageTitle } from '../ui/display.tsx';
import { useToast } from '../ui/toast.tsx';
import { useMasterMenu } from './MasterMenu.tsx';

export const useToday = () => useQuery({ queryKey: ['today'], queryFn: () => api<TodayMenu>('/caterer/today') });

const FOOD_MEALS = [{ id: 'breakfast', label: 'Breakfast' }, { id: 'lunch', label: 'Lunch' }, { id: 'snacks', label: 'Snacks' }] as const;
const ALL_DAY = [{ id: 'all_day', label: 'All day' }] as const;
const keyOf = (itemId: number, meal: Meal) => `${itemId}:${meal}`;

export function Today() {
  const master = useMasterMenu();
  const today = useToday();
  return (
    <Loaded query={today}>
      {(menu) => <Loaded query={master}>{({ items }) => <TodayForm menu={menu} items={items} />}</Loaded>}
    </Loaded>
  );
}

function TodayForm({ menu, items: master }: { menu: TodayMenu; items: MenuItem[] }) {
  const client = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const saved = new Set(menu.items.map((item) => keyOf(item.itemId, item.meal)));
  const [edited, setEdited] = useState<Set<string> | null>(null);
  const ticked = edited ?? saved;
  const changed = edited !== null && (edited.size !== saved.size || [...edited].some((key) => !saved.has(key)));

  // Today's prices are fixed. An item HR removed today stays listed until tomorrow.
  const items = [
    ...master.map((item) => ({ ...item, pricePaise: menu.items.find((t) => t.itemId === item.id)?.pricePaise ?? item.pricePaise })),
    ...menu.items.filter((t, i) => !master.some((item) => item.id === t.itemId) && menu.items.findIndex((other) => other.itemId === t.itemId) === i)
      .map((t) => ({ id: t.itemId, name: t.name, category: t.category, pricePaise: t.pricePaise })),
  ];
  const toggle = (key: string) => {
    const next = new Set(ticked);
    if (!next.delete(key)) next.add(key);
    setEdited(next);
  };
  const save = async (open: boolean, done: string) => {
    const body = { open, items: [...ticked].map((key) => ({ itemId: Number(key.split(':')[0]), meal: key.split(':')[1] })) };
    const ok = await run(async () => client.setQueryData(['today'], await api<TodayMenu>('/caterer/today', { method: 'PUT', body })));
    if (!ok) return;
    setEdited(null);
    toast(done);
  };

  if (items.length === 0) {
    return (
      <>
        <PageTitle title="Today's menu" />
        <Empty icon={UtensilsCrossed} title="Your master menu is empty">
          <p>Add items and get them approved by HR first.</p>
          <Link to="/caterer/menu" className="mt-3 inline-block font-semibold text-teal-deep underline">Go to Change menu</Link>
        </Empty>
      </>
    );
  }
  return (
    <div className="mx-auto max-w-3xl pb-24 lg:pb-0">
      <PageTitle title="Today's menu" note={menu.open ? 'The café is open. Employees see your changes as soon as you save.' : 'Tick what you are serving, then open the café.'}>
        <span className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-bold ${menu.open ? 'bg-food-wash text-food' : 'bg-ink/6 text-muted'}`}>
          <span aria-hidden className={`size-2.5 rounded-full ${menu.open ? 'bg-food' : 'bg-muted'}`} /> {menu.open ? 'Open' : 'Closed'}
        </span>
      </PageTitle>
      {(['food', 'tea'] as const).map((category) => {
        const list = items.filter((item) => item.category === category);
        return list.length > 0 && (
          <section key={category} className="mb-6">
            <h2 className={`mb-2.5 text-lg font-bold ${category === 'food' ? 'text-food' : 'text-tea'}`}>{category === 'food' ? 'Food' : 'Tea'}</h2>
            <Card className="divide-y divide-line">
              {list.map((item) => (
                <fieldset key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <legend className="sr-only">{item.name}</legend>
                  <p className="min-w-0 flex-1 basis-40 font-semibold break-words">{item.name} <span className="font-normal text-muted">· {formatINR(item.pricePaise)}</span></p>
                  <div className="flex w-full gap-2 sm:w-auto">
                    {(category === 'food' ? FOOD_MEALS : ALL_DAY).map((meal) => {
                      const key = keyOf(item.id, meal.id);
                      const on = ticked.has(key);
                      return (
                        <label key={meal.id} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 text-sm font-semibold transition-colors has-focus-visible:outline-3 has-focus-visible:outline-teal ${on ? 'border-teal-deep bg-teal-deep text-white' : 'border-line bg-white text-muted hover:border-teal'}`}>
                          <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(key)} />
                          <span aria-hidden className={`flex size-4.5 shrink-0 items-center justify-center rounded border ${on ? 'border-white bg-white text-teal-deep' : 'border-muted/50'}`}>{on && <Check className="size-3.5" strokeWidth={3.5} />}</span>
                          {meal.label}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </Card>
          </section>
        );
      })}
      {error && <Notice tone="due" className="mb-4">{error.message}</Notice>}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 flex gap-3 border-t border-line bg-white p-3 lg:static lg:border-0 lg:bg-transparent lg:p-0">
        {menu.open
          ? (
            <>
              <Button kind="danger" busy={busy} onClick={() => save(false, 'The café is closed.')}>Close café</Button>
              <Button className="flex-1 lg:flex-none" busy={busy} disabled={!changed} onClick={() => save(true, "Today's menu is updated.")}>{changed ? 'Save changes' : 'No changes to save'}</Button>
            </>
          )
          : <Button className="flex-1 lg:flex-none lg:px-10" busy={busy} disabled={ticked.size === 0} onClick={() => save(true, 'The café is open. Employees can order now.')}>Open café</Button>}
      </div>
    </div>
  );
}

