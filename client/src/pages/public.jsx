import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, BellRing, CalendarCheck, Eye, EyeOff, Lock, Pill, ShieldCheck, Stethoscope, Store, UserRound } from 'lucide-react';
import { api } from '../api';
import { useAuth, homeFor } from '../auth';
import { Brand } from '../layout';
import { buttonClass, cx, Form, Input, Select, Submit, useData, useToast } from '../ui';

const ROLES = [
  { value: 'patient', label: 'Patient', plural: 'patients', icon: UserRound, text: 'Book visits, keep prescriptions in one place and order from a pharmacy.' },
  { value: 'doctor', label: 'Doctor', plural: 'doctors', icon: Stethoscope, text: 'Manage your schedule, review patient history and write prescriptions.' },
  { value: 'pharmacy', label: 'Pharmacy', plural: 'pharmacies', icon: Store, text: 'Track stock and expiry, fulfil orders, bill at the counter and see reports.' },
];

const STEPS = [
  { icon: CalendarCheck, title: 'Book', text: 'Choose a doctor and a free time slot.' },
  { icon: Stethoscope, title: 'Consult', text: 'Your doctor records notes and a prescription.' },
  { icon: Pill, title: 'Order', text: 'Send it to a pharmacy for pickup or delivery.' },
  { icon: BellRing, title: 'Track', text: 'Get an update at every step.' },
];

export function Landing() {
  const { user } = useAuth();
  return (
    <div className="min-h-dvh bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
        <Brand />
        <nav className="flex gap-2">
          {user ? (
            <Link to={homeFor(user.role)} className={buttonClass('primary')}>Open dashboard</Link>
          ) : (
            <>
              <Link to="/login" className={buttonClass('ghost')}>Sign in</Link>
              <Link to="/register" className={cx(buttonClass('primary'), 'max-[380px]:hidden')}>Get started</Link>
            </>
          )}
        </nav>
      </header>
      <main>
        <section className="relative overflow-hidden bg-gradient-to-br from-brand-900 via-brand-700 to-sky-700 text-white">
          <div aria-hidden className="absolute -top-24 -right-24 size-96 rounded-full bg-white/10 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:py-24 lg:grid-cols-2">
            <div className="animate-in">
              <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold"><ShieldCheck size={14} />Role-based and private by design</p>
              <h1 className="text-4xl leading-tight font-extrabold tracking-tight sm:text-5xl">Care, prescriptions and pharmacy, connected.</h1>
              <p className="mt-4 max-w-lg text-lg text-teal-50">MediCare brings patients, doctors and pharmacies onto one platform, from booking a visit to collecting medicine.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/register?role=patient" className={cx(buttonClass('secondary'), 'border-0')}>Book as a patient <ArrowRight size={16} /></Link>
                <Link to="/login" className="inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-semibold ring-1 ring-white/40 hover:bg-white/10">I already have an account</Link>
              </div>
            </div>
            <ol className="grid gap-3 sm:grid-cols-2">
              {STEPS.map(({ icon: Icon, title, text }, i) => (
                <li key={title} className="rounded-2xl bg-white/10 p-5 ring-1 ring-white/20 backdrop-blur">
                  <Icon size={24} className="text-brand-200" />
                  <p className="mt-3 font-bold">{i + 1}. {title}</p>
                  <p className="mt-1 text-sm text-teal-50">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <section className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="text-center text-3xl font-bold tracking-tight">Built for everyone in the care journey</h2>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {ROLES.map(({ value, plural, icon: Icon, text }) => (
              <Link key={value} to={`/register?role=${value}`} className="card group p-6 transition hover:-translate-y-1 hover:border-brand-500 hover:shadow-lg">
                <span className="inline-block rounded-xl bg-brand-50 p-3 text-brand-700"><Icon size={26} /></span>
                <h3 className="mt-4 text-xl font-bold">For {plural}</h3>
                <p className="mt-2 text-sm text-slate-600">{text}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">Create account <ArrowRight size={16} className="transition group-hover:translate-x-1" /></span>
              </Link>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-slate-200 py-6 text-center text-sm text-slate-500">MediCare</footer>
    </div>
  );
}

function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[2fr_3fr]">
      <aside className="hidden flex-col justify-between bg-gradient-to-br from-brand-900 to-brand-700 p-10 text-white lg:flex">
        <Brand light />
        <div>
          <p className="text-3xl leading-snug font-bold">One place for your visits, prescriptions and medicines.</p>
          <p className="mt-4 flex items-center gap-2 text-teal-100"><Lock size={16} />Your records are visible only to the people who need them.</p>
        </div>
        <span />
      </aside>
      <main className="flex items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 py-10">
        <div className="w-full max-w-md animate-in">
          <div className="mb-6 flex justify-center lg:hidden"><Brand /></div>
          <div className="card p-6 sm:p-8">
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="mt-1 mb-6 text-sm text-slate-500">{subtitle}</p>
            {children}
          </div>
          <p className="mt-4 text-center text-sm text-slate-600">{footer}</p>
        </div>
      </main>
    </div>
  );
}

const link = 'font-semibold text-brand-700 hover:underline';

function Password({ label = 'Password', ...props }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input label={label} type={show ? 'text' : 'password'} required maxLength={72} {...props} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}
        className="absolute top-7 right-1 rounded-lg p-2.5 text-slate-500 hover:bg-slate-100">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function Login() {
  const { user, setUser } = useAuth();
  const location = useLocation();
  if (user) {
    const from = location.state?.from;
    const home = homeFor(user.role);
    return <Navigate to={from && (from === home || from.startsWith(`${home}/`)) ? from : home} replace />;
  }
  return (
    <AuthShell title="Welcome back" subtitle="Sign in to continue to your dashboard."
      footer={<>New to MediCare? <Link className={link} to="/register">Create an account</Link></>}>
      <Form onSubmit={async (d) => setUser((await api('/auth/login', { method: 'POST', body: d })).user)}>
        <Input label="Email" name="email" type="email" required autoComplete="email" />
        <Password name="password" autoComplete="current-password" />
        <div className="text-right text-sm"><Link className={link} to="/forgot-password">Forgot password?</Link></div>
        <Submit className="w-full">Sign in</Submit>
      </Form>
    </AuthShell>
  );
}

export function Register() {
  const [params] = useSearchParams();
  const initial = ROLES.some((r) => r.value === params.get('role')) ? params.get('role') : 'patient';
  const [role, setRole] = useState(initial);
  const navigate = useNavigate();
  const toast = useToast();
  const specialties = useData('/settings');

  async function submit(d) {
    if (d.password !== d.confirm) throw new Error('The two passwords do not match');
    delete d.confirm;
    delete d.accountType;
    const { status } = await api('/auth/register', { method: 'POST', body: { ...d, role } });
    toast(status === 'pending' ? 'Account created. An administrator will review it.' : 'Account created. Please sign in.');
    navigate('/login');
  }

  return (
    <AuthShell title="Create your account" subtitle="Choose how you will use MediCare."
      footer={<>Already registered? <Link className={link} to="/login">Sign in</Link></>}>
      <Form onSubmit={submit}>
        <fieldset>
          <legend className="sr-only">Account type</legend>
          <div className="grid grid-cols-3 gap-2">
            {ROLES.map(({ value, label, icon: Icon }) => (
              <label key={value} className={cx('flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 p-3 text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-brand-600', role === value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600')}>
                <input type="radio" className="sr-only" name="accountType" checked={role === value} onChange={() => setRole(value)} />
                <Icon size={20} />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <Input label="Full name" name="name" required maxLength={80} autoComplete="name" />
        <Input label="Email" name="email" type="email" required autoComplete="email" />
        <Input label="Phone" name="phone" type="tel" maxLength={20} autoComplete="tel" />
        {role === 'doctor' && (
          <Select label="Specialization" name="specialization" required>
            <option value="">Select your specialization</option>
            {specialties.data?.settings.specialties.map((s) => <option key={s}>{s}</option>)}
          </Select>
        )}
        {role === 'pharmacy' && (
          <>
            <Input label="Pharmacy name" name="pharmacyName" required maxLength={100} />
            <Input label="Pharmacy address" name="address" required maxLength={250} />
          </>
        )}
        {role !== 'patient' && <Input label="Licence number" name="licenseNumber" required maxLength={60} hint="An administrator checks this before activating the account." />}
        <Password name="password" minLength={8} autoComplete="new-password" />
        <Password name="confirm" label="Confirm password" autoComplete="new-password" />
        <p className="text-xs text-slate-500">Use at least 8 characters, with a letter and a number.</p>
        <Submit className="w-full">Create account</Submit>
      </Form>
    </AuthShell>
  );
}

export function Forgot() {
  const [done, setDone] = useState('');
  return (
    <AuthShell title="Reset your password" subtitle="Enter your email and we will create a reset link." footer={<Link className={link} to="/login">Back to sign in</Link>}>
      {done ? (
        <div role="status" className="rounded-lg bg-brand-50 p-4 text-sm text-brand-900">
          <p>{done}</p>
          <p className="mt-2">Email delivery is not set up yet. Please contact your administrator.</p>
        </div>
      ) : (
        <Form onSubmit={async (d) => setDone((await api('/auth/forgot-password', { method: 'POST', body: d })).message)}>
          <Input label="Email" name="email" type="email" required autoComplete="email" />
          <Submit className="w-full">Create reset link</Submit>
        </Form>
      )}
    </AuthShell>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const token = params.get('token');
  return (
    <AuthShell title="Choose a new password" subtitle="The link works once and expires after 30 minutes." footer={<Link className={link} to="/login">Back to sign in</Link>}>
      {!token ? <p role="alert" className="text-sm text-red-700">This reset link is incomplete.</p> : (
        <Form onSubmit={async (d) => {
          if (d.password !== d.confirm) throw new Error('The two passwords do not match');
          await api('/auth/reset-password', { method: 'POST', body: { token, password: d.password } });
          toast('Password updated. Please sign in.');
          navigate('/login');
        }}>
          <Password name="password" label="New password" minLength={8} autoComplete="new-password" />
          <Password name="confirm" label="Confirm password" autoComplete="new-password" />
          <Submit className="w-full">Update password</Submit>
        </Form>
      )}
    </AuthShell>
  );
}

export function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <p className="text-6xl font-extrabold text-brand-700">404</p>
        <h1 className="mt-2 text-2xl font-bold">Page not found</h1>
        <p className="mt-1 text-slate-500">The page you asked for does not exist.</p>
        <Link to="/" className={cx(buttonClass('primary'), 'mt-6')}>Go home</Link>
      </div>
    </main>
  );
}
