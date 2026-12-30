import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Clock, MessageSquare, Send, Trash2 } from 'lucide-react';
import { api, fmtDate, fmtDateTime, today } from '../api';
import { useAuth } from '../auth';
import { initials } from '../layout';
import { Badge, Button, Card, cx, Empty, Form, Input, Load, PageHeader, Submit, useAction, useData, useToast } from '../ui';

export function Pending() {
  const { setUser } = useAuth();
  const [run, busy] = useAction();
  return (
    <div className="mx-auto max-w-lg">
      <Empty icon={Clock} title="Waiting for approval">
        <p>An administrator is checking your licence details. You will get access once your account is approved.</p>
        <Button className="mt-4" busy={busy} onClick={() => run(async () => setUser((await api('/auth/me')).user))}>Check again</Button>
      </Empty>
    </div>
  );
}

export function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Profile" subtitle="Your account details." />
      <Card>
        <div className="mb-5 flex items-center gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-full bg-brand-100 text-xl font-bold text-brand-800">{initials(user.name)}</span>
          <div className="min-w-0">
            <p className="truncate font-bold">{user.name}</p>
            <p className="truncate text-sm text-slate-500">{user.email}</p>
            <div className="mt-1 flex gap-2"><Badge tone="teal">{user.role}</Badge><Badge value={user.status} /></div>
          </div>
        </div>
        <Form onSubmit={async (d) => { setUser((await api('/me', { method: 'PUT', body: d })).user); toast('Profile saved'); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Full name" name="name" required defaultValue={user.name} maxLength={80} />
            <Input label="Phone" name="phone" type="tel" defaultValue={user.phone} maxLength={20} />
            {user.role === 'doctor' && <Input label="Specialization" name="specialization" defaultValue={user.specialization} maxLength={80} />}
            {user.role === 'pharmacy' && <Input label="Pharmacy name" name="pharmacyName" defaultValue={user.pharmacyName} maxLength={100} />}
            <Input className="sm:col-span-2" label="Address" name="address" defaultValue={user.address} maxLength={250} />
          </div>
          {user.licenseNumber && <p className="text-sm text-slate-500">Licence number: {user.licenseNumber}</p>}
          <Submit>Save changes</Submit>
        </Form>
      </Card>
    </div>
  );
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Availability() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [leaves, setLeaves] = useState(user.availability.leaves);
  const [leave, setLeave] = useState('');

  async function save(d, form) {
    const days = new FormData(form).getAll('days').map(Number);
    const body = { days, start: d.start, end: d.end, leaves: leaves.filter((l) => l >= today()) };
    setUser((await api('/me/availability', { method: 'PUT', body })).user);
    toast('Availability saved');
  }

  return (
    <Card title="Working hours">
      <Form onSubmit={save}>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700">Working days</legend>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d, i) => (
              <label key={d} className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium has-checked:border-brand-600 has-checked:bg-brand-700 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-brand-600">
                <input type="checkbox" name="days" value={i} defaultChecked={user.availability.days.includes(i)} className="sr-only" />{d}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <Input label="From" name="start" type="time" required defaultValue={user.availability.start} />
          <Input label="To" name="end" type="time" required defaultValue={user.availability.end} />
        </div>
        <div>
          <div className="flex items-end gap-2">
            <Input className="flex-1" label="Leave day" type="date" min={today()} value={leave} onChange={(e) => setLeave(e.target.value)} />
            <Button variant="secondary" disabled={!leave} onClick={() => { setLeaves([...new Set([...leaves, leave])].sort()); setLeave(''); }}>Add</Button>
          </div>
          <ul className="mt-2 flex flex-wrap gap-2">
            {leaves.filter((l) => l >= today()).map((l) => (
              <li key={l} className="flex items-center gap-1 rounded-full bg-slate-100 py-1 pr-1 pl-3 text-sm">
                {fmtDate(l)}
                <button type="button" aria-label={`Remove leave ${l}`} className="rounded-full p-1 hover:bg-slate-200" onClick={() => setLeaves(leaves.filter((x) => x !== l))}><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
        </div>
        <Submit>Save availability</Submit>
      </Form>
    </Card>
  );
}

export function Settings() {
  const { user } = useAuth();
  const toast = useToast();
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Settings" subtitle="Security and preferences." />
      {user.role === 'doctor' && user.status === 'active' && <Availability />}
      <Card title="Change password">
        <Form onSubmit={async (d, form) => {
          if (d.next !== d.confirm) throw new Error('The two new passwords do not match');
          await api('/me/password', { method: 'PUT', body: { current: d.current, next: d.next } });
          form.reset();
          toast('Password changed');
        }}>
          <Input label="Current password" name="current" type="password" required autoComplete="current-password" />
          <Input label="New password" name="next" type="password" required minLength={8} autoComplete="new-password" hint="At least 8 characters, with a letter and a number." />
          <Input label="Confirm new password" name="confirm" type="password" required autoComplete="new-password" />
          <Submit>Change password</Submit>
        </Form>
      </Card>
    </div>
  );
}

function Thread({ contact, onBack, onChanged }) {
  const { user } = useAuth();
  const state = useData(`/messages/${contact.id}`);
  const [text, setText] = useState('');
  const [run, busy] = useAction();
  const end = useRef(null);
  const { reload } = state;
  const loaded = !!state.data;

  useEffect(() => {
    const onMessage = async (e) => {
      if (e.detail.from !== contact.id) return;
      await reload();
      onChanged();
    };
    window.addEventListener('medicare:message', onMessage);
    return () => window.removeEventListener('medicare:message', onMessage);
  }, [contact.id, reload, onChanged]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [state.data]);
  useEffect(() => { if (loaded) onChanged(); }, [loaded]); // opening a thread marks it read

  async function send(e) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    const ok = await run(() => api(`/messages/${contact.id}`, { method: 'POST', body: { body: text } }));
    if (ok) {
      setText('');
      await reload();
      onChanged();
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-slate-200 p-3">
        <button type="button" onClick={onBack} aria-label="Back to conversations" className="rounded-lg p-2 hover:bg-slate-100 md:hidden"><ArrowLeft size={18} /></button>
        <span className="grid size-10 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">{initials(contact.name)}</span>
        <div><p className="font-semibold">{contact.name}</p><p className="text-xs text-slate-500">{contact.specialization || contact.role}</p></div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto bg-slate-50 p-4" aria-live="polite">
        <Load state={state}>{({ messages }) => (messages.length ? messages.map((m) => {
          const mine = m.from === user.id;
          return (
            <div key={m._id} className={cx('flex', mine && 'justify-end')}>
              <div className={cx('max-w-[80%] rounded-2xl px-4 py-2 text-sm', mine ? 'rounded-br-sm bg-brand-700 text-white' : 'rounded-bl-sm border border-slate-200 bg-white')}>
                <p className="break-words whitespace-pre-wrap">{m.body}</p>
                <p className={cx('mt-1 text-[11px]', mine ? 'text-teal-100' : 'text-slate-400')}>{fmtDateTime(m.createdAt)}</p>
              </div>
            </div>
          );
        }) : <p className="py-10 text-center text-sm text-slate-500">No messages yet. Say hello.</p>)}</Load>
        <div ref={end} />
      </div>
      <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-3">
        <input className="control" aria-label="Message" placeholder="Type a message" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" busy={busy} disabled={!text.trim()} aria-label="Send"><Send size={16} /></Button>
      </form>
    </div>
  );
}

export function Messages() {
  const state = useData('/messages/contacts');
  const [openId, setOpenId] = useState(null);
  return (
    <>
      <PageHeader title="Messages" subtitle="Private text chat between patients and their doctors." />
      <Load state={state}>{({ contacts }) => {
        if (!contacts.length) return <Empty icon={MessageSquare} title="No conversations yet">Messaging opens after an appointment is booked.</Empty>;
        const open = contacts.find((c) => c.id === openId);
        return (
          <div className="card flex h-[calc(100dvh-13rem)] min-h-96 overflow-hidden">
            <ul className={cx('w-full overflow-y-auto border-slate-200 md:w-72 md:shrink-0 md:border-r', open && 'hidden md:block')}>
              {contacts.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setOpenId(c.id)} aria-current={c.id === openId}
                    className={cx('flex w-full items-center gap-3 border-b border-slate-100 p-3 text-left hover:bg-slate-50', c.id === openId && 'bg-brand-50')}>
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">{initials(c.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{c.name}</span>
                      <span className="block truncate text-xs text-slate-500">{c.last || c.specialization || 'Start a conversation'}</span>
                    </span>
                    {c.unread > 0 && <span className="rounded-full bg-brand-700 px-2 text-xs font-bold text-white">{c.unread}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {open ? <Thread key={open.id} contact={open} onBack={() => setOpenId(null)} onChanged={state.reload} />
              : <div className="hidden flex-1 place-items-center text-sm text-slate-500 md:grid">Select a conversation</div>}
          </div>
        );
      }}</Load>
    </>
  );
}
