import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { FlaskConical, Stethoscope,
  Activity, BarChart3, Bell, Boxes, CalendarDays, ClipboardList, FileText, LayoutDashboard, LogOut, Menu, MessageSquare,
  Pill, ScrollText, Settings, ShoppingBag, ShoppingCart, UserRound, Users, X,
} from 'lucide-react';
import { api, fmtDateTime } from './api';
import { useAuth, homeFor } from './auth';
import { cx, useData } from './ui';

const item = (to, label, icon) => ({ to, label, icon });
export const NAV = {
  patient: [
    item('/dashboard', 'Overview', LayoutDashboard),
    item('/dashboard/appointments', 'Appointments', CalendarDays),
    item('/dashboard/prescriptions', 'Prescriptions', Pill),
    item('/dashboard/lab-tests', 'Lab tests', FlaskConical),
    item('/dashboard/reports', 'Reports', FileText),
    item('/dashboard/messages', 'Messages', MessageSquare),
  ],
  doctor: [
    item('/doctor-dashboard', 'Overview', LayoutDashboard),
    item('/doctor-dashboard/appointments', 'Appointments', CalendarDays),
    item('/doctor-dashboard/patients', 'Patients', Users),
    item('/doctor-dashboard/messages', 'Messages', MessageSquare),
  ],
  pharmacy: [
    item('/pharmacy-dashboard', 'Overview', LayoutDashboard),
    item('/pharmacy-dashboard/orders', 'Orders', ShoppingBag),
    item('/pharmacy-dashboard/inventory', 'Inventory', Boxes),
    item('/pharmacy-dashboard/prescriptions', 'Prescriptions', FileText),
    item('/pharmacy-dashboard/checkout', 'Checkout', ShoppingCart),
    item('/pharmacy-dashboard/reports', 'Reports', BarChart3),
  ],
  lab: [
    item('/lab-dashboard', 'Overview', LayoutDashboard),
    item('/lab-dashboard/orders', 'Test orders', FlaskConical),
  ],
  admin: [
    item('/admin', 'Overview', LayoutDashboard),
    item('/admin/users', 'Users', Users),
    item('/admin/specialties', 'Specialties', Stethoscope),
    item('/admin/appointments', 'Appointments', CalendarDays),
    item('/admin/orders', 'Orders', ClipboardList),
    item('/admin/medicines', 'Medicines', Pill),
    item('/admin/lab-tests', 'Lab tests', FlaskConical),
    item('/admin/audit', 'Activity log', ScrollText),
  ],
};
const PORTAL = { patient: 'Patient Portal', doctor: 'Healthcare Provider Portal', pharmacy: 'Pharmacy Portal', lab: 'Laboratory Portal', admin: 'Admin Portal' };

export function Brand({ to = '/', light }) {
  return (
    <Link to={to} className="flex items-center gap-2.5 rounded-lg">
      <span className="grid size-9 place-items-center rounded-xl bg-brand-700 text-white shadow-sm"><Activity size={20} /></span>
      <span className={cx('text-xl font-extrabold tracking-tight', light ? 'text-white' : 'text-slate-900')}>MediCare</span>
    </Link>
  );
}

export const initials = (name = '') => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function usePopover() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e) => (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest('[data-popover]')) && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return [open, setOpen];
}

function Bellmenu() {
  const [open, setOpen] = usePopover();
  const { data, reload } = useData('/notifications');
  const unread = data?.unread || 0;
  const toggle = async () => {
    setOpen(!open);
    if (!open && unread) {
      await api('/notifications/read', { method: 'POST' }).catch(() => {});
      setTimeout(reload, 2500);
    }
  };
  return (
    <div className="relative" data-popover>
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={`Notifications, ${unread} unread`} className="relative rounded-lg p-2.5 text-slate-600 hover:bg-slate-100">
        <Bell size={20} />
        {unread > 0 && <span className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="card fixed top-16 right-3 left-3 z-30 max-h-[70dvh] animate-in overflow-y-auto shadow-xl sm:absolute sm:top-full sm:right-0 sm:left-auto sm:mt-2 sm:w-80">
          <p className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">Notifications</p>
          {!data?.items.length && <p className="px-4 py-6 text-center text-sm text-slate-500">You're all caught up.</p>}
          {data?.items.map((n) => (
            <Link key={n._id} to={n.link || '#'} onClick={() => setOpen(false)} className={cx('block border-b border-slate-100 px-4 py-3 text-sm hover:bg-slate-50', !n.read && 'bg-brand-50/60')}>
              <span className="block font-semibold">{n.title}</span>
              <span className="block text-slate-600">{n.body}</span>
              <span className="text-xs text-slate-400">{fmtDateTime(n.createdAt)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = usePopover();
  const row = 'flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-slate-50';
  return (
    <div className="relative" data-popover>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account menu" className="flex items-center gap-2 rounded-full p-1 hover:bg-slate-100 sm:pr-3">
        <span className="grid size-9 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">{initials(user.name)}</span>
        <span className="hidden max-w-40 truncate text-sm font-semibold sm:block">{user.name}</span>
      </button>
      {open && (
        <div className="card absolute right-0 z-30 mt-2 w-56 animate-in overflow-hidden py-1 shadow-xl">
          <p className="truncate px-4 py-2 text-xs text-slate-500">{user.email}</p>
          <Link className={row} to="/profile"><UserRound size={16} />Profile</Link>
          <Link className={row} to="/settings"><Settings size={16} />Settings</Link>
          <button type="button" className={cx(row, 'text-red-700')} onClick={async () => { await logout(); navigate('/login'); }}><LogOut size={16} />Log out</button>
        </div>
      )}
    </div>
  );
}

function SideNav({ role, onNavigate }) {
  return (
    <nav aria-label="Main" className="space-y-1 p-3">
      {NAV[role].map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === homeFor(role)} onClick={onNavigate}
          className={({ isActive }) => cx('flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition', isActive ? 'bg-brand-700 text-white shadow-sm' : 'text-slate-600 hover:bg-brand-50 hover:text-brand-800')}>
          <Icon size={18} />{label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout() {
  const { user } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const { pathname } = useLocation();
  const active = user.status === 'active';
  useEffect(() => { setDrawer(false); window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);

  return (
    <div className="min-h-dvh lg:pl-64">
      <a href="#main" className="sr-only z-50 rounded-lg bg-white px-4 py-2 font-semibold shadow focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
      <aside className="no-print fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center border-b border-slate-100 px-5"><Brand to={homeFor(user.role)} /></div>
        <p className="px-6 pt-5 text-xs font-semibold tracking-wider text-slate-400 uppercase">{PORTAL[user.role]}</p>
        {active && <SideNav role={user.role} />}
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-slate-900/50" onClick={() => setDrawer(false)} />
          <div className="relative flex h-full w-72 max-w-[85%] animate-in flex-col overflow-y-auto bg-white shadow-xl">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-4">
              <Brand to={homeFor(user.role)} />
              <button type="button" aria-label="Close menu" className="rounded-lg p-2 hover:bg-slate-100" onClick={() => setDrawer(false)}><X size={20} /></button>
            </div>
            <p className="px-6 pt-4 text-xs font-semibold tracking-wider text-slate-400 uppercase">{PORTAL[user.role]}</p>
            <SideNav role={user.role} onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}

      <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur sm:px-6">
        {active && <button type="button" aria-label="Open menu" className="rounded-lg p-2.5 hover:bg-slate-100 lg:hidden" onClick={() => setDrawer(true)}><Menu size={20} /></button>}
        <div className="lg:hidden"><Brand to={homeFor(user.role)} /></div>
        <p className="hidden text-sm font-medium text-slate-500 lg:block">{PORTAL[user.role]}</p>
        <div className="ml-auto flex items-center gap-1"><Bellmenu /><UserMenu /></div>
      </header>
      <main id="main" className="mx-auto max-w-7xl animate-in p-4 sm:p-6 lg:p-8" key={pathname}>
        <Outlet />
      </main>
    </div>
  );
}
