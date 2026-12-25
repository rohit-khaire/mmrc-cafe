import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { EmployeeMenu, TodayItem } from '@mmrc/shared';
import { useUser } from '../auth.tsx';

/** Quantities by today's-menu id. Names are kept so that an item which runs out can still be named. */
type Lines = Record<number, { quantity: number; name: string; catererId: number }>;

interface Cart {
  lines: Lines;
  quantity(id: number): number;
  set(item: Pick<TodayItem, 'id' | 'name'>, catererId: number, quantity: number): void;
  clear(catererId: number): void;
}

const CartContext = createContext<Cart | null>(null);
export const useCart = () => useContext(CartContext)!;

function readSaved(store: string): Lines {
  try {
    return JSON.parse(localStorage.getItem(store) ?? '{}') as Lines;
  } catch {
    return {};
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const store = `mmrc-cart-${useUser().id}`;
  const [lines, setLines] = useState(() => readSaved(store));
  const change = useCallback((edit: (lines: Lines) => Lines) => {
    setLines((old) => {
      const next = edit(old);
      localStorage.setItem(store, JSON.stringify(next));
      return next;
    });
  }, [store]);
  const clear = useCallback((catererId: number) => change((old) => Object.fromEntries(Object.entries(old).filter(([, line]) => line.catererId !== catererId))), [change]);
  const cart = useMemo((): Cart => ({
    lines,
    quantity: (id) => lines[id]?.quantity ?? 0,
    set: (item, catererId, quantity) => change((old) => {
      const { [item.id]: _, ...rest } = old;
      return quantity > 0 ? { ...rest, [item.id]: { quantity, name: item.name, catererId } } : rest;
    }),
    clear,
  }), [lines, change, clear]);
  return <CartContext value={cart}>{children}</CartContext>;
}

/** Splits one caterer's cart into what can be ordered now and what has left the menu. */
export function readCart(lines: Lines, menu: EmployeeMenu) {
  const mine = Object.entries(lines).filter(([, line]) => line.catererId === menu.catererId);
  const available = mine.flatMap(([id, line]) => {
    const item = menu.items.find((candidate) => candidate.id === Number(id));
    return item ? [{ item, quantity: line.quantity }] : [];
  });
  const gone = mine.filter(([id]) => !menu.items.some((item) => item.id === Number(id))).map(([id, line]) => ({ id: Number(id), name: line.name }));
  const amounts = { food: 0, tea: 0 };
  for (const { item, quantity } of available) amounts[item.category] += item.pricePaise * quantity;
  return { available, gone, amounts, total: amounts.food + amounts.tea, count: available.reduce((n, line) => n + line.quantity, 0) };
}
