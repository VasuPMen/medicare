import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Inbox, Loader2, Search, X } from 'lucide-react';
import { api } from './api';

export const cx = (...c) => c.filter(Boolean).join(' ');

/* ---------- data loading ---------- */
/** The value once it has stopped changing, so typing does not send a request per key. */
export function useDebounced(value, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** `keep` leaves the old results on screen while another page or filter loads. */
export function useData(path, { keep = false } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(path);
  latest.current = path;

  const reload = useCallback(async () => {
    if (!path) return setState({ data: null, error: null, loading: false });
    try {
      const data = await api(path);
      if (latest.current === path) setState({ data, error: null, loading: false });
    } catch (e) {
      if (latest.current === path) setState((s) => ({ ...s, error: e.message, loading: false }));
    }
  }, [path]);

  useEffect(() => {
    setState((s) => (keep && path && s.data ? { ...s, error: null } : { data: null, error: null, loading: !!path }));
    reload();
    window.addEventListener('medicare:notification', reload); // live refresh
    return () => window.removeEventListener('medicare:notification', reload);
  }, [reload, path, keep]);

  return { ...state, reload };
}

export function Load({ state, children }) {
  if (state.loading) return <Spinner />;
  if (!state.data) return <ErrorBox message={state.error} onRetry={state.reload} />;
  return children(state.data);
}

/* ---------- toasts ---------- */
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = crypto.randomUUID();
    setToasts((t) => [...t.slice(-2), { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <ToastList toasts={toasts} />
    </ToastContext.Provider>
  );
}

// A popover sits in the browser's top layer, so toasts stay visible above open dialogs.
function ToastList({ toasts }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);
  return (
    <div ref={ref} popover="manual" role="status" aria-live="polite"
      className="fixed inset-auto right-4 bottom-4 left-4 m-0 space-y-2 overflow-visible border-0 bg-transparent p-0 sm:left-auto sm:w-96">
      {toasts.map((t) => (
        <div key={t.id} className={cx('flex animate-in items-start gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg', t.type === 'error' ? 'bg-red-600' : 'bg-slate-900')}>
          {t.type === 'error' ? <AlertCircle size={18} className="shrink-0" /> : <CheckCircle2 size={18} className="shrink-0 text-emerald-400" />}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

/** Run a server action once, with toast feedback. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, success) => {
    setBusy(true);
    try {
      const result = await fn();
      if (success) toast(success);
      return result ?? true;
    } catch (e) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return [run, busy];
}

/* ---------- controls ---------- */
const VARIANTS = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 shadow-sm',
  secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
  ghost: 'text-slate-600 hover:bg-slate-100',
  danger: 'bg-white text-red-700 border border-red-200 hover:bg-red-50',
};

export const buttonClass = (variant = 'primary', small) => cx(
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition active:scale-[0.98]',
  'disabled:opacity-50 disabled:pointer-events-none',
  small ? 'min-h-8 px-3 text-xs' : 'min-h-10 px-4 text-sm',
  VARIANTS[variant],
);

export function Button({ variant, small, busy, className, children, disabled, type = 'button', ...props }) {
  return (
    <button type={type} disabled={disabled || busy} className={cx(buttonClass(variant, small), className)} {...props}>
      {busy && <Loader2 size={16} className="animate-spin" />}
      {children}
    </button>
  );
}

export function Field({ label, hint, className, children }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Input({ label, hint, className, ...props }) {
  return <Field label={label} hint={hint} className={className}><input className="control" {...props} /></Field>;
}
export function Textarea({ label, hint, className, ...props }) {
  return <Field label={label} hint={hint} className={className}><textarea className="control" rows={3} {...props} /></Field>;
}
export function Select({ label, hint, className, children, ...props }) {
  return <Field label={label} hint={hint} className={className}><select className="control" {...props}>{children}</select></Field>;
}

/** A dropdown you can type in. The chosen value is submitted under `name`. */
export function SearchSelect({ label, name, options, defaultValue = '', required, placeholder, className, disabled, hint, onChange }) {
  const id = useId();
  const input = useRef(null);
  const list = useRef(null);
  const [value, setValue] = useState(defaultValue);
  const [query, setQuery] = useState(null); // null until the user types
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chosen = options.find((o) => o.value === value);
  const words = (query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => words.every((w) => `${o.label} ${o.hint || ''}`.toLowerCase().includes(w)));

  // The browser blocks the form until something from the list is picked.
  useEffect(() => { input.current.setCustomValidity(required && !chosen ? 'Choose one from the list' : ''); }, [required, chosen]);
  useEffect(() => { if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  const show = () => { if (!open) { setOpen(true); setActive(0); } };
  const close = () => { setOpen(false); setQuery(null); };
  const select = (v) => { if (v !== value) { setValue(v); onChange?.(v); } };
  const pick = (o) => { select(o.value); close(); };

  function onKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return show();
      setActive((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (shown[active]) pick(shown[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); // close the list, not the pop-up around it
      close();
    }
  }

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">{label}</label>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
        <input ref={input} id={id} className="control pl-9" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined} autoComplete="off" required={required} disabled={disabled}
          placeholder={placeholder} value={query ?? chosen?.label ?? ''} onClick={show} onKeyDown={onKeyDown} onBlur={close}
          onFocus={(e) => e.target.select()}
          onChange={(e) => { setQuery(e.target.value); select(''); setOpen(true); setActive(0); }} />
      </div>
      <input type="hidden" name={name} value={value} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()}
          className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {shown.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} onClick={() => pick(o)} onMouseMove={() => setActive(i)}
              className={cx('flex min-h-10 cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm', i === active && 'bg-brand-50', o.value === value && 'font-semibold text-brand-800')}>
              <span>{o.label}</span>
              {o.hint && <span className="shrink-0 text-xs font-normal text-slate-500">{o.hint}</span>}
            </li>
          ))}
          {!shown.length && <li className="px-3 py-2 text-sm text-slate-500">No match found</li>}
        </ul>
      )}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative w-full sm:w-64">
      <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="control pl-9" />
    </div>
  );
}

/** Form with a busy state and an inline error. */
const FormContext = createContext(false);
export function Form({ onSubmit, children, className }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(Object.fromEntries(new FormData(e.target)), e.target);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormContext.Provider value={busy}>
      <form onSubmit={submit} className={cx('space-y-4', className)}>
        {error && <p role="alert" ref={(el) => el?.scrollIntoView({ block: 'nearest' })} className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle size={16} className="mt-0.5 shrink-0" />{error}</p>}
        {children}
      </form>
    </FormContext.Provider>
  );
}
export function Submit({ children, ...props }) {
  const busy = useContext(FormContext);
  return <Button type="submit" busy={busy} {...props}>{children}</Button>;
}

/* ---------- overlays ---------- */
export function Modal({ title, onClose, children, wide }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} className={cx('modal', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 py-3 pr-3 pl-5 sm:pl-6">
        <h2 id={id} className="min-w-0 text-lg font-bold break-words">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="no-print shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

/** Ask before a destructive action; can require a reason. */
export function Confirm({ title, message, reason, confirmLabel = 'Confirm', onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <Form onSubmit={async (d) => { await onConfirm(d.reason); onClose(); }}>
        <p className="text-sm text-slate-600">{message}</p>
        {reason && <Textarea label="Reason" name="reason" required maxLength={200} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Go back</Button>
          <Submit variant="danger">{confirmLabel}</Submit>
        </div>
      </Form>
    </Modal>
  );
}

/* ---------- display ---------- */
const TONES = {
  teal: 'bg-brand-50 text-brand-800 ring-brand-600/20',
  blue: 'bg-sky-50 text-sky-800 ring-sky-600/20',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  gray: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  violet: 'bg-violet-50 text-violet-800 ring-violet-600/20',
};
const STATUS = {
  ordered: 'amber', collected: 'violet', scheduled: 'blue', completed: 'green', cancelled: 'red', 'no-show': 'amber',
  pending: 'amber', sent: 'blue', filled: 'green',
  placed: 'amber', processing: 'blue', ready: 'teal', 'in-transit': 'violet', delivered: 'green',
  active: 'green', suspended: 'red', low: 'red', normal: 'amber', good: 'green',
  unpaid: 'amber', paid: 'green', 'refund-due': 'red', refunded: 'gray',
  requested: 'amber', approved: 'green', declined: 'red', severe: 'red', moderate: 'amber', mild: 'gray',
};
export function Badge({ value, children, tone }) {
  const text = children ?? String(value).replace('-', ' ');
  return (
    <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset', TONES[tone || STATUS[value] || 'gray'])}>
      {typeof text === 'string' ? text.charAt(0).toUpperCase() + text.slice(1) : text}
    </span>
  );
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {children && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>a]:flex-1 [&>button]:flex-1 sm:[&>a]:flex-none sm:[&>button]:flex-none">{children}</div>}
    </div>
  );
}

export function Card({ title, action, className, children }) {
  return (
    <section className={cx('card min-w-0 p-4 sm:p-5', className)}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, icon: Icon, hint, tone = 'teal' }) {
  return (
    <div className="card flex items-start justify-between gap-2 p-4">
      <div className="min-w-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="mt-1 text-xl font-bold tracking-tight break-words tabular-nums sm:text-2xl xl:text-3xl">{value}</p>
        {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      </div>
      {Icon && <span className={cx('shrink-0 rounded-lg p-1.5 ring-1 ring-inset max-[420px]:hidden lg:max-xl:hidden', TONES[tone])}><Icon size={20} /></span>}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label = 'Filter', fill }) {
  return (
    <div role="group" aria-label={label} className={cx('mb-4 flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-200/60 p-1', !fill && 'sm:inline-flex')}>
      {tabs.map((t) => (
        <button key={t.value} type="button" aria-pressed={value === t.value} onClick={() => onChange(t.value)}
          className={cx('flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition', fill ? 'px-1' : 'px-2.5 sm:flex-none', value === t.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
          {t.label}
          {t.count !== undefined && <span className={cx('rounded-full px-1.5 text-xs', value === t.value ? 'bg-brand-100 text-brand-800' : 'bg-slate-300/60')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A table on wide screens, stacked cards on phones. */
export function Pager({ data, onPage }) {
  if (!data || data.pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
      <Button small variant="secondary" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</Button>
      <p className="text-center text-sm text-slate-500">Page {data.page} of {data.pages} · {data.total} in total</p>
      <Button small variant="secondary" disabled={data.page >= data.pages} onClick={() => onPage(data.page + 1)}>Next</Button>
    </nav>
  );
}

export function Table({ columns, rows, empty = 'Nothing here yet', rowKey = (r) => r._id || r.id }) {
  if (!rows.length) return <Empty title={empty} />;
  return (
    <>
      <div className="card hidden overflow-x-auto md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
            <tr>{columns.map((c) => <th key={c.header} scope="col" className={cx('px-4 py-3 font-semibold', c.right && 'text-right')}>{c.header}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={rowKey(r)} className="hover:bg-slate-50/70">
                {columns.map((c) => <td key={c.header} className={cx('px-4 py-3 align-middle', c.right && 'text-right')}>{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)} className="card space-y-2 p-4 text-sm">
            {columns.map((c) => (
              <div key={c.header} className="flex items-start justify-between gap-3">
                <span className="shrink-0 text-xs font-medium text-slate-500 uppercase">{c.header}</span>
                <div className="min-w-0 text-right break-words">{c.cell(r)}</div>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}

export function Empty({ title, children, icon: Icon = Inbox }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
      <span className="mb-3 rounded-full bg-slate-100 p-3 text-slate-400"><Icon size={24} /></span>
      <p className="font-semibold text-slate-700">{title}</p>
      {children && <div className="mt-2 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Spinner() {
  return (
    <div role="status" className="flex justify-center py-16">
      <Loader2 className="animate-spin text-brand-600" size={32} />
      <span className="sr-only">Loading</span>
    </div>
  );
}

export function ErrorBox({ message, onRetry }) {
  return (
    <div role="alert" className="card flex flex-col items-center gap-3 p-8 text-center">
      <AlertCircle className="text-red-600" />
      <p className="text-sm text-slate-700">{message || 'Could not load this page.'}</p>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Single-series column chart. Exact figures are always listed in a table nearby. */
export function BarChart({ data, format, label }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  if (!data.some((d) => d.value)) return <Empty title="No sales in this period" />;
  return (
    <figure aria-label={label}>
      <p className="mb-2 text-xs text-slate-500">Peak {format(max)}</p>
      <div className="flex h-48 items-end gap-[2px] border-b border-slate-200">
        {data.map((d) => (
          <div key={d.label} tabIndex={0} aria-label={`${d.label}: ${format(d.value)}`} className="group relative flex h-full flex-1 items-end justify-center">
            <div className="w-full max-w-10 rounded-t bg-brand-600 group-hover:bg-brand-800 group-focus:bg-brand-800" style={{ height: `${(d.value / max) * 100}%` }} />
            <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden rounded-md bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white group-hover:block group-focus:block">
              {d.label}: {format(d.value)}
            </span>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 flex justify-between text-xs text-slate-500">
        <span>{data[0].label}</span><span>{data.at(-1).label}</span>
      </figcaption>
    </figure>
  );
}
