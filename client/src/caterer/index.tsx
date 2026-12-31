import { useQuery } from '@tanstack/react-query';
import { BookOpenText, ChartNoAxesColumn, ClipboardList, History, QrCode, Send, UtensilsCrossed } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router';
import type { OrderView } from '@mmrc/shared';
import { api } from '../api.ts';
import { AppShell } from '../layout/AppShell.tsx';
import { CatererHistory } from './History.tsx';
import { Dashboard } from './Dashboard.tsx';
import { MasterMenu } from './MasterMenu.tsx';
import { Notifications } from './Notifications.tsx';
import { Qr } from './Qr.tsx';
import { SendRequest } from './SendRequest.tsx';
import { Today } from './Today.tsx';

export const useActiveOrders = () => useQuery({ queryKey: ['orders', 'active'], queryFn: () => api<OrderView[]>('/caterer/orders') });

export default function CatererPages() {
  const { data } = useActiveOrders();
  return (
    <Routes>
      <Route
        element={(
          <AppShell nav={[
            { to: '/caterer', label: 'Notifications', short: 'Orders', icon: ClipboardList, badge: data?.length },
            { to: '/caterer/today', label: "Today's Menu", short: 'Today', icon: UtensilsCrossed },
            { to: '/caterer/request', label: 'Send Request on Behalf of', short: 'Request', icon: Send },
            { to: '/caterer/dashboard', label: 'Collection from Employees', short: 'Collect', icon: ChartNoAxesColumn },
            { to: '/caterer/history', label: 'History', icon: History },
            { to: '/caterer/menu', label: 'Master Menu', icon: BookOpenText },
            { to: '/caterer/qr', label: 'My QR', icon: QrCode },
          ]}
          />
        )}
      >
        <Route index element={<Notifications />} />
        <Route path="today" element={<Today />} />
        <Route path="request" element={<SendRequest />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="history" element={<CatererHistory />} />
        <Route path="menu" element={<MasterMenu />} />
        <Route path="qr" element={<Qr />} />
        <Route path="*" element={<Navigate to="/caterer" replace />} />
      </Route>
    </Routes>
  );
}
