import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { RequireRole } from './auth.tsx';
import { CartPage } from './employee/Checkout.tsx';
import { EmployeeHistory } from './employee/History.tsx';
import { Home } from './employee/Home.tsx';
import { EmployeeLayout } from './employee/Layout.tsx';
import { SendRequest } from './caterer/SendRequest.tsx';
import { Notifications } from './employee/Notifications.tsx';
import { Orders } from './employee/Orders.tsx';
import { Pay } from './employee/Pay.tsx';
import { Login } from './login/Login.tsx';
import { PwaStatus } from './layout/PwaStatus.tsx';
import { Loading } from './ui/display.tsx';

// Each role downloads only its own part. Phones get the scanner only when it is opened.
const Scan = lazy(async () => ({ default: (await import('./employee/Scan.tsx')).Scan }));
const CatererPages = lazy(() => import('./caterer/index.tsx'));
const AdminPages = lazy(() => import('./admin/index.tsx'));

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/caterer/*" element={<RequireRole role="caterer"><CatererPages /></RequireRole>} />
        <Route path="/admin/*" element={<RequireRole role="super_admin"><AdminPages /></RequireRole>} />
        <Route element={<RequireRole role={['employee', 'meeting']}><EmployeeLayout /></RequireRole>}>
          <Route index element={<Home />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="send-request" element={<RequireRole role="employee"><SendRequest /></RequireRole>} />
          <Route path="orders" element={<Orders />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="scan" element={<Scan />} />
          <Route path="pay/:token" element={<Pay />} />
          <Route path="history" element={<EmployeeHistory />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <PwaStatus />
    </Suspense>
  );
}
