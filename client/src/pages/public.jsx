import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, FileText, FlaskConical, MessageSquare, BellRing, CalendarCheck, Eye, EyeOff, Lock, Pill, ShieldCheck, Stethoscope, Store, UserRound } from 'lucide-react';
import { api } from '../api';
import { useAuth, homeFor } from '../auth';
import { Brand } from '../layout';
import { useAction, Button, buttonClass, cx, Form, Input, Submit, useToast } from '../ui';

const ROLES = [
  { value: 'patient', title: 'Patients', icon: UserRound, tone: 'bg-brand-50 text-brand-700', points: ['Book, move or cancel visits', 'Order medicines and lab tests', 'Keep reports and receipts together'] },
  { value: 'doctor', title: 'Doctors', icon: Stethoscope, tone: 'bg-sky-50 text-sky-700', points: ['See the day and patient history', 'Write prescriptions and order tests', 'Get results back on the record'] },
  { value: 'pharmacy', title: 'Pharmacies', icon: Store, tone: 'bg-violet-50 text-violet-700', points: ['Track stock and expiry dates', 'Fulfil orders and counter sales', 'Print receipts and view reports'] },
  { value: 'lab', title: 'Laboratories', icon: FlaskConical, tone: 'bg-amber-50 text-amber-700', points: ['Receive test orders from patients', 'Record samples and payments', 'Upload results straight to the doctor'] },
];

const STEPS = [
  { icon: CalendarCheck, title: 'Book a visit', text: 'Choose a specialty, a doctor and a free time.' },
  { icon: Stethoscope, title: 'See your doctor', text: 'Diagnosis, advice and prescription are saved.' },
  { icon: FlaskConical, title: 'Get tested', text: 'Send ordered tests to a laboratory you choose.' },
  { icon: Pill, title: 'Get medicines', text: 'Send the prescription to a pharmacy.' },
];

const FEATURES = [
  { icon: ShieldCheck, title: 'Private by role', text: 'Each account sees only what its job needs.' },
  { icon: BellRing, title: 'Updates at every step', text: 'Alerts in the app, with emails for bookings and results.' },
  { icon: FileText, title: 'Records in one place', text: 'Visits, prescriptions, reports and receipts stay together.' },
  { icon: MessageSquare, title: 'Message your doctor', text: 'Ask a follow-up question after your visit.' },
];

// An illustration of the patient's view; the names are made up.
function Preview() {
  const rows = [
    [CalendarCheck, 'Visit with Dr. Sharma', 'Tomorrow, 10:30 AM', 'Booked', 'bg-sky-50 text-sky-800'],
    [FlaskConical, 'Blood sugar (fasting)', 'HealthFirst Diagnostics', 'Result ready', 'bg-emerald-50 text-emerald-800'],
    [Pill, 'Prescription order', 'CityCare Pharmacy', 'Ready for pickup', 'bg-brand-50 text-brand-800'],
  ];
  return (
    <div aria-hidden className="animate-in rounded-3xl bg-white/10 p-3 ring-1 ring-white/20 sm:p-4">
      <div className="rounded-2xl bg-white p-4 text-slate-900 shadow-2xl sm:p-5">
        <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Your care today</p>
        <ul className="mt-3 space-y-3">
          {rows.map(([Icon, title, sub, state, tone]) => (
            <li key={title} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 p-3">
              <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Icon size={18} /></span>
              <span className="mr-auto min-w-0">
                <span className="block text-sm font-semibold">{title}</span>
                <span className="block text-xs text-slate-500">{sub}</span>
              </span>
              <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-semibold', tone)}>{state}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Landing() {
  const { user } = useAuth();
  const start = user ? homeFor(user.role) : '/register';
  return (
    <div className="min-h-dvh bg-white">
      <header className="sticky top-0 z-20 border-b border-slate-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Brand />
          <nav aria-label="Main" className="flex items-center gap-1 sm:gap-2">
            <a href="#how" className={cx(buttonClass('ghost'), 'max-md:hidden')}>How it works</a>
            <a href="#roles" className={cx(buttonClass('ghost'), 'max-md:hidden')}>Who it is for</a>
            {user ? (
              <Link to={homeFor(user.role)} className={buttonClass('primary')}>Open dashboard</Link>
            ) : (
              <>
                <Link to="/login" className={buttonClass('ghost')}>Sign in</Link>
                <Link to="/register" className={cx(buttonClass('primary'), 'max-[380px]:hidden')}>Patient sign up</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main>
        <section className="relative overflow-hidden bg-gradient-to-br from-brand-900 via-brand-700 to-sky-700 text-white">
          <div aria-hidden className="absolute -top-24 -right-24 size-96 rounded-full bg-white/10 blur-3xl" />
          <div aria-hidden className="absolute -bottom-32 -left-20 size-80 rounded-full bg-brand-500/30 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:py-20 lg:grid-cols-2">
            <div className="animate-in">
              <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold"><ShieldCheck size={14} />Patients, doctors, pharmacies and labs</p>
              <h1 className="text-4xl leading-tight font-extrabold tracking-tight sm:text-5xl lg:text-6xl">Your whole care journey, in one place.</h1>
              <p className="mt-5 max-w-lg text-lg text-teal-50">Book a doctor, get tests done, collect your medicines and keep every record together.</p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link to={start} className={cx(buttonClass('secondary'), 'min-h-12 border-0 px-6')}>{user ? 'Open dashboard' : 'Book an appointment'} <ArrowRight size={16} /></Link>
                {!user && <Link to="/login" className="inline-flex min-h-12 items-center justify-center rounded-lg px-6 text-sm font-semibold ring-1 ring-white/40 hover:bg-white/10">I already have an account</Link>}
              </div>
            </div>
            <Preview />
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16">
          <h2 className="text-center text-3xl font-bold tracking-tight">How it works</h2>
          <p className="mt-2 text-center text-slate-600">From booking to medicines in four steps.</p>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <li key={title} className="card relative p-5">
                <span aria-hidden className="absolute top-3 right-4 text-4xl font-extrabold text-slate-100">{i + 1}</span>
                <span className="relative inline-block rounded-xl bg-brand-700 p-3 text-white"><Icon size={22} /></span>
                <h3 className="mt-4 font-bold">{title}</h3>
                <p className="mt-1 text-sm text-slate-600">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="roles" className="scroll-mt-20 bg-slate-50 py-16">
          <div className="mx-auto max-w-6xl px-4">
            <h2 className="text-center text-3xl font-bold tracking-tight">Built for everyone in your care</h2>
            <p className="mt-2 text-center text-slate-600">Patients sign up here. Doctor, pharmacy and laboratory accounts are created by the administrator.</p>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {ROLES.map(({ value, title, icon: Icon, tone, points }) => (
                <Link key={value} to={value === 'patient' && !user ? '/register' : '/login'} className="card group flex flex-col p-5 transition hover:-translate-y-1 hover:border-brand-500 hover:shadow-lg">
                  <span className={cx('self-start rounded-xl p-3', tone)}><Icon size={24} /></span>
                  <h3 className="mt-4 text-lg font-bold">{title}</h3>
                  <ul className="mt-3 flex-1 space-y-2 text-sm text-slate-600">
                    {points.map((p) => <li key={p} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-brand-600" />{p}</li>)}
                  </ul>
                  <span className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">{value === 'patient' && !user ? 'Create account' : 'Sign in'} <ArrowRight size={16} className="transition group-hover:translate-x-1" /></span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="flex gap-3">
                <Icon size={22} className="shrink-0 text-brand-700" />
                <div><h3 className="font-bold">{title}</h3><p className="mt-1 text-sm text-slate-600">{text}</p></div>
              </div>
            ))}
          </div>
          <div className="mt-14 rounded-3xl bg-gradient-to-br from-brand-800 to-sky-700 px-6 py-12 text-center text-white">
            <h2 className="text-2xl font-bold sm:text-3xl">Ready to book your next visit?</h2>
            <Link to={start} className={cx(buttonClass('secondary'), 'mt-6 min-h-12 border-0 px-6')}>{user ? 'Open dashboard' : 'Create a patient account'} <ArrowRight size={16} /></Link>
          </div>
        </section>
      </main>
      <footer className="border-t border-slate-200 py-8 text-center text-sm text-slate-500">
        <p className="font-semibold text-slate-700">MediCare</p>
        <p className="mt-1">In an emergency, call your local emergency number.</p>
      </footer>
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
  const [waiting, setWaiting] = useState(''); // address that still has to be confirmed
  const [run, busy] = useAction();
  if (user) {
    const from = location.state?.from;
    const home = homeFor(user.role);
    return <Navigate to={from && (from === home || from.startsWith(`${home}/`)) ? from : home} replace />;
  }
  return (
    <AuthShell title="Welcome back" subtitle="Sign in to continue to your dashboard."
      footer={<>New patient? <Link className={link} to="/register">Create an account</Link></>}>
      <Form onSubmit={async (d) => {
        setWaiting('');
        try {
          setUser((await api('/auth/login', { method: 'POST', body: d })).user);
        } catch (e) {
          if (e.fields?.unverified) setWaiting(d.email);
          throw e;
        }
      }}>
        <Input label="Email" name="email" type="email" required autoComplete="email" />
        <Password name="password" autoComplete="current-password" />
        <div className="text-right text-sm"><Link className={link} to="/forgot-password">Forgot password?</Link></div>
        <Submit className="w-full">Sign in</Submit>
      </Form>
      {waiting && (
        <Button variant="secondary" className="mt-3 w-full" busy={busy}
          onClick={() => run(() => api('/auth/resend-verification', { method: 'POST', body: { email: waiting } }), 'A new link is on its way')}>
          Send the confirmation email again
        </Button>
      )}
    </AuthShell>
  );
}

export function Register() {
  const navigate = useNavigate();
  const toast = useToast();
  const [waiting, setWaiting] = useState(null);

  async function submit(d) {
    if (d.password !== d.confirm) throw new Error('The two passwords do not match');
    delete d.confirm;
    const { verify, sent } = await api('/auth/register', { method: 'POST', body: d });
    if (verify) return setWaiting({ email: d.email, sent });
    toast('Account created. Please sign in.');
    navigate('/login');
  }

  if (waiting) {
    return (
      <AuthShell title="Confirm your email" subtitle="One more step before you can sign in." footer={<Link className={link} to="/login">Go to sign in</Link>}>
        <div role="status" className="rounded-lg bg-brand-50 p-4 text-sm text-brand-900">
          {waiting.sent
            ? <p>We sent a link to <b className="break-all">{waiting.email}</b>. Open it within 24 hours. Check your spam folder too.</p>
            : <p>Your account is created, but email is not set up on this server. The confirmation link is printed in the server window.</p>}
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your patient account" subtitle="Doctor and pharmacy accounts are created by the administrator."
      footer={<>Already registered? <Link className={link} to="/login">Sign in</Link></>}>
      <Form onSubmit={submit}>
        <Input label="Full name" name="name" required maxLength={80} autoComplete="name" />
        <Input label="Email" name="email" type="email" required autoComplete="email" />
        <Input label="Phone" name="phone" type="tel" maxLength={20} autoComplete="tel" />
        <Password name="password" minLength={8} autoComplete="new-password" />
        <Password name="confirm" label="Confirm password" autoComplete="new-password" />
        <p className="text-xs text-slate-500">Use at least 8 characters, with a letter and a number.</p>
        <Submit className="w-full">Create account</Submit>
      </Form>
    </AuthShell>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [done, setDone] = useState('');
  return (
    <AuthShell title="Confirm your email" subtitle="Finish creating your account." footer={<Link className={link} to="/login">Go to sign in</Link>}>
      {!token ? <p role="alert" className="text-sm text-red-700">This link is incomplete.</p> : done ? (
        <p role="status" className="rounded-lg bg-brand-50 p-4 text-sm text-brand-900">{done}</p>
      ) : (
        <Form onSubmit={async () => setDone((await api('/auth/verify-email', { method: 'POST', body: { token } })).message)}>
          <Submit className="w-full">Confirm my email</Submit>
        </Form>
      )}
    </AuthShell>
  );
}

export function Forgot() {
  const [done, setDone] = useState(null);
  return (
    <AuthShell title="Reset your password" subtitle="Enter your email and we will send you a reset link." footer={<Link className={link} to="/login">Back to sign in</Link>}>
      {done ? (
        <div role="status" className="rounded-lg bg-brand-50 p-4 text-sm text-brand-900">
          <p>{done.message}</p>
          {done.sent && <p className="mt-2">Check your inbox and spam folder.</p>}
        </div>
      ) : (
        <Form onSubmit={async (d) => setDone(await api('/auth/forgot-password', { method: 'POST', body: d }))}>
          <Input label="Email" name="email" type="email" required autoComplete="email" />
          <Submit className="w-full">Send reset link</Submit>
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
