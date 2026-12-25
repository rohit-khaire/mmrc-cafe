import { useQuery } from '@tanstack/react-query';
import { Bell, History, ScanLine, Truck, UtensilsCrossed } from 'lucide-react';
import type { RequestView } from '@mmrc/shared';
import { api } from '../api.ts';
import { AppShell } from '../layout/AppShell.tsx';
import { CartProvider } from './cart.tsx';
import { PendingCheck, WalletChips } from './wallet.tsx';

export const useRequests = () => useQuery({ queryKey: ['requests'], queryFn: () => api<RequestView[]>('/employee/requests') });

export function EmployeeLayout() {
  const { data } = useRequests();
  const waiting = data?.filter((request) => request.status === 'pending').length;
  return (
    <CartProvider>
      <PendingCheck />
      <AppShell
        header={<WalletChips />}
        nav={[
          { to: '/', label: "Today's menu", short: 'Menu', icon: UtensilsCrossed },
          { to: '/orders', label: 'My orders', short: 'Orders', icon: Truck },
          { to: '/scan', label: 'Scan & Pay', icon: ScanLine, main: true },
          { to: '/notifications', label: 'Notifications', short: 'Requests', icon: Bell, badge: waiting },
          { to: '/history', label: 'History', icon: History },
        ]}
      />
    </CartProvider>
  );
}
