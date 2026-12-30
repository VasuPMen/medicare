import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth, homeFor } from './auth';
import { Layout } from './layout';
import { Spinner } from './ui';
import { Forgot, Landing, Login, NotFound, Register, Reset } from './pages/public';
import { Messages, Pending, Profile, Settings } from './pages/shared';
import * as P from './pages/patient';
import * as D from './pages/doctor';
import * as Ph from './pages/pharmacy';
import * as S from './pages/pharmacy-stock';
import * as A from './pages/admin';

function Protected() {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Layout />;
}

// The server enforces permissions; this only keeps people on their own screens.
function Only({ role }) {
  const { user } = useAuth();
  if (user.role !== role) return <Navigate to={homeFor(user.role)} replace />;
  if (user.status !== 'active') return <Pending />;
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<Forgot />} />
      <Route path="/reset-password" element={<Reset />} />

      <Route element={<Protected />}>
        <Route path="/profile" element={<Profile />} />
        <Route path="/settings" element={<Settings />} />

        <Route path="/dashboard" element={<Only role="patient" />}>
          <Route index element={<P.Overview />} />
          <Route path="appointments" element={<P.Appointments />} />
          <Route path="prescriptions" element={<P.Prescriptions />} />
          <Route path="messages" element={<Messages />} />
        </Route>

        <Route path="/doctor-dashboard" element={<Only role="doctor" />}>
          <Route index element={<D.Overview />} />
          <Route path="appointments" element={<D.Appointments />} />
          <Route path="patients" element={<D.Patients />} />
          <Route path="prescriptions" element={<D.Prescriptions />} />
          <Route path="messages" element={<Messages />} />
        </Route>

        <Route path="/pharmacy-dashboard" element={<Only role="pharmacy" />}>
          <Route index element={<Ph.Overview />} />
          <Route path="orders" element={<Ph.Orders />} />
          <Route path="prescriptions" element={<Ph.Prescriptions />} />
          <Route path="inventory" element={<S.Inventory />} />
          <Route path="checkout" element={<S.Checkout />} />
          <Route path="reports" element={<S.Reports />} />
        </Route>

        <Route path="/admin" element={<Only role="admin" />}>
          <Route index element={<A.Overview />} />
          <Route path="users" element={<A.Users />} />
          <Route path="appointments" element={<A.Appointments />} />
          <Route path="orders" element={<A.Orders />} />
          <Route path="medicines" element={<A.Medicines />} />
          <Route path="settings" element={<A.PlatformSettings />} />
          <Route path="audit" element={<A.AuditLog />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
