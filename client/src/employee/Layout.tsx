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
      <AppShell wrapNavLabels
        header={<WalletChips />}
        nav={[
          { to: '/', label: "Today's Menu", short: 'Menu', icon: UtensilsCrossed },
          { to: '/orders', label: 'My Cabin Orders', icon: Truck },
          { to: '/scan', label: 'Scan & Order', icon: ScanLine, main: true },
          { to: '/notifications', label: 'Notifications', short: 'Requests', icon: Bell, badge: waiting },
          { to: '/history', label: 'All Transactions', icon: History },
        ]}
      />
    </CartProvider>
  );
}
