import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChartColumn, ClipboardCheck, Store, Users, Wallet as WalletIcon } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router';
import type { MenuRequest } from '@mmrc/shared';
import { api } from '../api.ts';
import { AppShell } from '../layout/AppShell.tsx';
import { Employees } from './Employees.tsx';
import { FoodRequests } from './FoodRequests.tsx';
import { Meetings } from './Meetings.tsx';
import { Reports } from './Reports.tsx';
import { Vendors } from './Vendors.tsx';
import { Wallet } from './Wallet.tsx';

export const usePendingRequests = () =>
  useQuery({ queryKey: ['menuRequests', 'pending'], queryFn: () => api<MenuRequest[]>('/admin/menu-requests') });

export default function AdminPages() {
  const { data } = usePendingRequests();
  return (
    <Routes>
      <Route
        element={(
          <AppShell nav={[
            { to: '/admin/reports', label: 'Reports', icon: ChartColumn },
            { to: '/admin/employees', label: 'Employees', icon: Users },
            { to: '/admin/meetings', label: 'Meetings', icon: CalendarDays },
            { to: '/admin/vendors', label: 'Vendors', icon: Store },
            { to: '/admin/food-requests', label: 'Food Requests', short: 'Requests', icon: ClipboardCheck, badge: data?.length },
            { to: '/admin/wallet', label: 'Coupons', icon: WalletIcon },
          ]}
          />
        )}
      >
        <Route path="reports" element={<Reports />} />
        <Route path="employees" element={<Employees />} />
        <Route path="meetings" element={<Meetings />} />
        <Route path="vendors" element={<Vendors />} />
        <Route path="food-requests" element={<FoodRequests />} />
        <Route path="wallet" element={<Wallet />} />
        <Route path="*" element={<Navigate to="/admin/reports" replace />} />
      </Route>
    </Routes>
  );
}
