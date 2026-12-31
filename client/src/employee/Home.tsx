import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ScanLine, ShoppingBag, Store } from 'lucide-react';
import { Link } from 'react-router';
import { formatINR, MEALS, type EmployeeMenu } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button, Stepper } from '../ui/controls.tsx';
import { Card, CategoryBadge, Empty, Loaded, PageTitle } from '../ui/display.tsx';
import { readCart, useCart } from './cart.tsx';
import { Checkout } from './Checkout.tsx';

export const useMenu = () => useQuery({ queryKey: ['menu'], queryFn: () => api<EmployeeMenu[]>('/employee/menu') });

export function Home() {
  const menus = useMenu();
  return <Loaded query={menus}>{(data) => (data.length === 0 ? <Closed /> : <Menus menus={data} />)}</Loaded>;
}

const Closed = () => (
  <>
    <PageTitle title="Today's Menu" />
    <Empty icon={Store} title="The café is not open yet">
      <p>Today's menu appears here as soon as the caterer opens the café. You can still pay at the counter.</p>
      <Link to="/scan" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-deep px-4 font-semibold text-white hover:bg-teal-press"><ScanLine className="size-5" aria-hidden /> Scan & Order</Link>
    </Empty>
  </>
);

function Menus({ menus }: { menus: EmployeeMenu[] }) {
  const cart = useCart();
  const carts = menus.map((menu) => readCart(cart.lines, menu));
  const count = carts.reduce((n, one) => n + one.count, 0);
  const total = carts.reduce((n, one) => n + one.total, 0);
  return (
    <div className="lg:grid lg:grid-cols-[1fr_22rem] lg:items-start lg:gap-8">
      <div className={`space-y-8 ${count > 0 ? 'pb-20 lg:pb-0' : ''}`}>
        {menus.map((menu) => (
          <section key={menu.catererId} aria-label={menu.catererName}>
            <PageTitle title={menus.length > 1 ? menu.catererName : "Today's Menu"} note={menus.length > 1 ? undefined : menu.catererName} />
            <div className="space-y-7">
              {MEALS.map((meal) => {
                const items = menu.items.filter((item) => item.meal === meal.id);
                return items.length > 0 && (
                  <section key={meal.id} aria-labelledby={`${menu.catererId}-${meal.id}`}>
                    <h2 id={`${menu.catererId}-${meal.id}`} className="mb-2.5 text-lg font-bold">{meal.label}</h2>
                    <Card className="divide-y divide-line">
                      {items.map((item) => {
                        const quantity = cart.quantity(item.id);
                        const set = (next: number) => cart.set(item, menu.catererId, next);
                        return (
                          <div key={item.id} className="flex min-h-18 items-center gap-3 px-4 py-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold break-words">{item.name}</p>
                              <p className="mt-0.5 flex items-center gap-2"><span className="font-bold">{formatINR(item.pricePaise)}</span> <CategoryBadge category={item.category} /></p>
                            </div>
                            {quantity > 0
                              ? <Stepper name={item.name} value={quantity} onChange={set} />
                              : <Button kind="plain" onClick={() => set(1)} aria-label={`Add ${item.name}`} className="min-w-20 text-teal-deep">Add</Button>}
                          </div>
                        );
                      })}
                    </Card>
                  </section>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <aside aria-label="Your Cart" className="sticky top-24 hidden lg:block"><Checkout menus={menus} /></aside>
      {count > 0 && (
        <Link to="/cart" className="animate-rise fixed inset-x-4 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-20 mx-auto flex min-h-13 max-w-md items-center gap-3 rounded-2xl bg-teal-deep px-4 font-bold text-white shadow-lg lg:hidden">
          <ShoppingBag className="size-5" aria-hidden /> {count} {count === 1 ? 'item' : 'items'} · {formatINR(total)}
          <span className="ml-auto flex items-center">View Cart <ChevronRight className="size-5" aria-hidden /></span>
        </Link>
      )}
    </div>
  );
}
