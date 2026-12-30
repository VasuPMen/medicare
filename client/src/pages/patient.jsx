import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, CalendarPlus, MessageSquare, Pill, Printer, ShoppingBag, Store } from 'lucide-react';
import { api, fmtDate, fmtTime, money, shiftDate, today } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, buttonClass, Card, Confirm, cx, Empty, Form, Input, Load, Modal, PageHeader, Select, Stat, Submit, Tabs, Textarea, useData, useToast } from '../ui';
import { PrescriptionSheet, VitalsGrid } from './records';

export function Overview() {
  const { user } = useAuth();
  const state = useData('/patient/overview');
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState('appointments');
  return (
    <>
      <PageHeader title={`Hello, ${user.name.split(' ')[0]}`} subtitle="Here is your health at a glance.">
        <Link to="/dashboard/appointments?book=1" className={buttonClass('primary')}><CalendarPlus size={16} />Book appointment</Link>
      </PageHeader>
      <Load state={state}>{(d) => (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Upcoming visits" value={d.upcoming.length} icon={CalendarDays} />
            <Stat label="Active prescriptions" value={d.activeRx.length} icon={Pill} tone="blue" />
            <Stat label="Open orders" value={d.activeOrders} icon={ShoppingBag} tone="violet" />
            <Stat label="Unread messages" value={d.unread} icon={MessageSquare} tone="amber" />
          </div>
          <Card title="Latest vitals">
            {d.vitals ? <><VitalsGrid vitals={d.vitals} /><p className="mt-3 text-xs text-slate-500">Recorded by your doctor on {fmtDate(d.vitalsAt)}.</p></>
              : <p className="text-sm text-slate-500">Your doctor records vitals during a visit. None yet.</p>}
          </Card>
          <div>
            <Tabs value={tab} onChange={setTab} label="Summary" tabs={[{ value: 'appointments', label: 'Appointments' }, { value: 'prescriptions', label: 'Prescriptions' }, { value: 'history', label: 'Medical history' }]} />
            {tab === 'appointments' && (d.upcoming.length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {d.upcoming.slice(0, 4).map((a) => (
                  <Card key={a._id}>
                    <p className="font-semibold">Dr. {a.doctor.name}</p>
                    <p className="text-sm text-slate-500">{a.doctor.specialization}</p>
                    <p className="mt-2 text-sm font-medium">{fmtDate(a.date)} at {fmtTime(a.time)}</p>
                    <Link to="/dashboard/messages" className={cx(buttonClass('secondary', true), 'mt-3')}>Message doctor</Link>
                  </Card>
                ))}
              </div>
            ) : <Empty title="No upcoming appointments" />)}
            {tab === 'prescriptions' && (d.activeRx.length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {d.activeRx.slice(0, 4).map((r) => (
                  <Card key={r._id} title={r.items.map((i) => i.name).join(', ')} action={<Badge value={r.status} />}>
                    <p className="text-sm text-slate-500">Dr. {r.doctor.name} · valid until {fmtDate(r.expiresAt)}</p>
                    <Link to="/dashboard/prescriptions" className={cx(buttonClass('secondary', true), 'mt-3')}>View and order</Link>
                  </Card>
                ))}
              </div>
            ) : <Empty title="No active prescriptions" />)}
            {tab === 'history' && <History onEdit={() => setEditing(true)} />}
          </div>
          {editing && <HistoryForm onClose={() => setEditing(false)} />}
        </div>
      )}</Load>
    </>
  );
}

function History({ onEdit }) {
  const h = useAuth().user.medicalHistory;
  const block = (title, items) => (
    <div>
      <p className="mb-2 text-sm font-semibold text-slate-700">{title}</p>
      {items.length ? <ul className="space-y-1 text-sm text-slate-600">{items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="text-sm text-slate-400">None recorded</p>}
    </div>
  );
  return (
    <Card title="Medical history" action={<Button small variant="secondary" onClick={onEdit}>Edit</Button>}>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-700">Allergies</p>
          {h.allergies.length ? <ul className="space-y-2 text-sm">{h.allergies.map((a) => <li key={a.name} className="flex items-center gap-2">{a.name}<Badge value={a.severity} /></li>)}</ul>
            : <p className="text-sm text-slate-400">None recorded</p>}
        </div>
        {block('Chronic conditions', h.conditions)}
        {block('Past surgery', h.surgeries)}
        {block('Family history', h.familyHistory)}
      </div>
    </Card>
  );
}

function HistoryForm({ onClose }) {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const h = user.medicalHistory;
  const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  return (
    <Modal title="Edit medical history" onClose={onClose}>
      <Form onSubmit={async (d) => {
        const allergies = lines(d.allergies).map((line) => {
          const [name, severity = 'mild'] = line.split(',').map((x) => x.trim());
          return { name, severity: severity.toLowerCase() };
        });
        const body = { allergies, conditions: lines(d.conditions), surgeries: lines(d.surgeries), familyHistory: lines(d.familyHistory) };
        setUser((await api('/patient/history', { method: 'PUT', body })).user);
        toast('Medical history saved');
        onClose();
      }}>
        <Textarea label="Allergies" name="allergies" hint="One per line: name, mild / moderate / severe" defaultValue={h.allergies.map((a) => `${a.name}, ${a.severity}`).join('\n')} />
        <Textarea label="Chronic conditions" name="conditions" hint="One per line" defaultValue={h.conditions.join('\n')} />
        <Textarea label="Past surgery" name="surgeries" hint="One per line" defaultValue={h.surgeries.join('\n')} />
        <Textarea label="Family history" name="familyHistory" hint="One per line" defaultValue={h.familyHistory.join('\n')} />
        <Submit className="w-full">Save</Submit>
      </Form>
    </Modal>
  );
}

/* ---------- appointments ---------- */
export function SlotPicker({ doctorId, value, onChange }) {
  const [date, setDate] = useState('');
  const state = useData(doctorId && date ? `/patient/doctors/${doctorId}/slots?date=${date}` : null);
  return (
    <div className="space-y-3">
      <Input label="Date" type="date" name="date" required min={today()} max={shiftDate(today(), 60)} value={date} disabled={!doctorId}
        hint={doctorId ? undefined : 'Choose a doctor first'} onChange={(e) => { setDate(e.target.value); onChange(null); }} />
      {doctorId && date && (
        <Load state={state}>{({ slots }) => (slots.length ? (
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">Available times</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {slots.map((t) => (
                <button key={t} type="button" aria-pressed={value?.time === t && value.date === date} onClick={() => onChange({ date, time: t })}
                  className={cx('min-h-10 rounded-lg border text-sm font-medium', value?.time === t && value.date === date ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 hover:border-brand-600 hover:bg-brand-50')}>
                  {fmtTime(t)}
                </button>
              ))}
            </div>
          </fieldset>
        ) : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">No free times on this date. Try another day.</p>)}</Load>
      )}
    </div>
  );
}

function BookingForm({ onClose, onDone }) {
  const state = useData('/patient/doctors');
  const toast = useToast();
  const [specialty, setSpecialty] = useState('');
  const [search, setSearch] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [slot, setSlot] = useState(null);
  return (
    <Modal title="Book an appointment" onClose={onClose} wide>
      <Load state={state}>{({ doctors }) => {
        if (!doctors.length) return <Empty title="No doctors are available yet" />;
        const specialties = [...new Set(doctors.map((d) => d.specialization))].sort();
        const shown = doctors.filter((d) => (!specialty || d.specialization === specialty) && d.name.toLowerCase().includes(search.toLowerCase()));
        const chosen = shown.some((d) => d._id === doctorId) ? doctorId : '';
        return (
          <Form onSubmit={async (d) => {
            if (!slot) throw new Error('Choose a date and time');
            await api('/patient/appointments', { method: 'POST', body: { doctorId: chosen, ...slot, mode: d.mode, reason: d.reason } });
            toast('Appointment booked');
            onDone();
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Specialty" value={specialty} onChange={(e) => { setSpecialty(e.target.value); setSlot(null); }}>
                <option value="">All specialties</option>
                {specialties.map((s) => <option key={s}>{s}</option>)}
              </Select>
              <Input label="Search doctor" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name" />
            </div>
            <Select label="Doctor" required value={chosen} onChange={(e) => { setDoctorId(e.target.value); setSlot(null); }}>
              <option value="">{shown.length ? 'Select a doctor' : 'No doctor matches'}</option>
              {shown.map((d) => <option key={d._id} value={d._id}>Dr. {d.name} · {d.specialization}</option>)}
            </Select>
            <SlotPicker key={chosen} doctorId={chosen} value={slot} onChange={setSlot} />
            <Select label="Appointment type" name="mode"><option value="in-person">In person</option><option value="chat">Chat</option></Select>
            <Textarea label="Reason for visit" name="reason" required minLength={10} maxLength={500} hint="At least 10 characters" />
            <Submit className="w-full">Confirm booking</Submit>
          </Form>
        );
      }}</Load>
    </Modal>
  );
}

function Reschedule({ appointment, onClose, onDone }) {
  const [slot, setSlot] = useState(null);
  const toast = useToast();
  return (
    <Modal title="Reschedule appointment" onClose={onClose}>
      <Form onSubmit={async () => {
        if (!slot) throw new Error('Choose a new date and time');
        await api(`/patient/appointments/${appointment._id}/reschedule`, { method: 'POST', body: slot });
        toast('Appointment moved');
        onDone();
      }}>
        <p className="text-sm text-slate-600">Currently {fmtDate(appointment.date)} at {fmtTime(appointment.time)} with Dr. {appointment.doctor.name}.</p>
        <SlotPicker doctorId={appointment.doctor._id} value={slot} onChange={setSlot} />
        <Submit className="w-full">Move appointment</Submit>
      </Form>
    </Modal>
  );
}

export function Appointments() {
  const state = useData('/patient/appointments');
  const toast = useToast();
  const [booking, setBooking] = useState(() => new URLSearchParams(window.location.search).has('book'));
  const [tab, setTab] = useState('upcoming');
  const [moving, setMoving] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const done = () => { setBooking(false); setMoving(null); state.reload(); };
  return (
    <>
      <PageHeader title="Appointments" subtitle="Book, move or cancel your visits.">
        <Button onClick={() => setBooking(true)}><CalendarPlus size={16} />Book appointment</Button>
      </PageHeader>
      <Load state={state}>{({ appointments }) => {
        const upcoming = appointments.filter((a) => a.status === 'scheduled').reverse();
        const past = appointments.filter((a) => a.status !== 'scheduled');
        const list = tab === 'upcoming' ? upcoming : past;
        return (
          <>
            <Tabs value={tab} onChange={setTab} tabs={[{ value: 'upcoming', label: 'Upcoming', count: upcoming.length }, { value: 'past', label: 'Past', count: past.length }]} />
            {!list.length ? <Empty icon={CalendarDays} title={tab === 'upcoming' ? 'No upcoming appointments' : 'No past appointments'} /> : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((a) => (
                  <Card key={a._id}>
                    <div className="flex items-start justify-between gap-2">
                      <div><p className="font-semibold">Dr. {a.doctor?.name}</p><p className="text-sm text-slate-500">{a.doctor?.specialization}</p></div>
                      <Badge value={a.status} />
                    </div>
                    <p className="mt-3 font-medium">{fmtDate(a.date)} · {fmtTime(a.time)}</p>
                    <p className="mt-1 text-sm text-slate-600">{a.mode === 'chat' ? 'Chat' : 'In person'} · {a.reason}</p>
                    {a.cancelReason && <p className="mt-2 text-sm text-red-700">{a.cancelReason}</p>}
                    {a.doctorNotes && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm"><span className="font-semibold">Doctor's notes: </span>{a.doctorNotes}</p>}
                    {a.status === 'scheduled' && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button small variant="secondary" onClick={() => setMoving(a)}>Reschedule</Button>
                        <Button small variant="danger" onClick={() => setCancelling(a)}>Cancel</Button>
                        <Link to="/dashboard/messages" className={buttonClass('ghost', true)}>Message</Link>
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </>
        );
      }}</Load>
      {booking && <BookingForm onClose={() => setBooking(false)} onDone={done} />}
      {moving && <Reschedule appointment={moving} onClose={() => setMoving(null)} onDone={done} />}
      {cancelling && (
        <Confirm title="Cancel appointment?" message={`${fmtDate(cancelling.date)} at ${fmtTime(cancelling.time)} with Dr. ${cancelling.doctor.name}.`} confirmLabel="Cancel appointment"
          onClose={() => setCancelling(null)}
          onConfirm={async () => { await api(`/patient/appointments/${cancelling._id}/cancel`, { method: 'POST' }); toast('Appointment cancelled'); state.reload(); }} />
      )}
    </>
  );
}

/* ---------- prescriptions & orders ---------- */
function SendToPharmacy({ rx, onClose, onDone }) {
  const state = useData(`/patient/prescriptions/${rx._id}/pharmacies`);
  const { user } = useAuth();
  const toast = useToast();
  const [pharmacyId, setPharmacyId] = useState('');
  const [fulfilment, setFulfilment] = useState('pickup');
  return (
    <Modal title="Send to a pharmacy" onClose={onClose}>
      <Load state={state}>{({ pharmacies }) => (pharmacies.length ? (
        <Form onSubmit={async (d) => {
          if (!pharmacyId) throw new Error('Choose a pharmacy');
          await api(`/patient/prescriptions/${rx._id}/send`, { method: 'POST', body: { pharmacyId, fulfilment, address: d.address, phone: d.phone } });
          toast('Order placed');
          onDone();
        }}>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-slate-700">Pharmacy</legend>
            {pharmacies.map((p) => (
              <label key={p.id} className={cx('flex items-start gap-3 rounded-xl border p-3', p.available ? 'cursor-pointer has-checked:border-brand-600 has-checked:bg-brand-50' : 'cursor-not-allowed opacity-60')}>
                <input type="radio" name="pharmacy" className="mt-1 accent-teal-700" disabled={!p.available} checked={pharmacyId === p.id} onChange={() => setPharmacyId(p.id)} />
                <span className="flex-1">
                  <span className="block font-semibold">{p.name}</span>
                  <span className="block text-xs text-slate-500">{p.address}</span>
                  {p.note && <span className="block text-xs text-red-700">{p.note}</span>}
                </span>
                {p.total != null && <span className="font-semibold">{money(p.total)}</span>}
              </label>
            ))}
          </fieldset>
          <Select label="How will you get it?" value={fulfilment} onChange={(e) => setFulfilment(e.target.value)}>
            <option value="pickup">Pick up at the pharmacy</option>
            <option value="delivery">Home delivery</option>
          </Select>
          {fulfilment === 'delivery' && (
            <>
              <Input label="Delivery address" name="address" required defaultValue={user.address} maxLength={250} />
              <Input label="Phone" name="phone" type="tel" required defaultValue={user.phone} maxLength={20} />
            </>
          )}
          <p className="text-xs text-slate-500">You pay at the pharmacy or on delivery. Prices include tax.</p>
          <Submit className="w-full">Place order</Submit>
        </Form>
      ) : <Empty icon={Store} title="No pharmacies are available yet" />)}</Load>
    </Modal>
  );
}

const STEPS = { pickup: ['placed', 'processing', 'ready', 'delivered'], delivery: ['placed', 'processing', 'ready', 'in-transit', 'delivered'] };
const STEP_NAMES = { placed: 'Placed', processing: 'Preparing', ready: 'Ready', 'in-transit': 'On the way', delivered: 'Completed' };

function OrderCard({ order, onCancel }) {
  const steps = STEPS[order.fulfilment];
  const at = steps.indexOf(order.status);
  return (
    <Card title={`Order ${order.number}`} action={<Badge value={order.status} />}>
      <p className="text-sm text-slate-500">{order.pharmacy?.pharmacyName} · {order.fulfilment === 'delivery' ? `Delivery to ${order.address}` : 'Pickup'} · {fmtDate(order.createdAt)}</p>
      <ul className="mt-3 space-y-1 text-sm">
        {order.items.map((i) => <li key={i.medicine} className="flex justify-between gap-3"><span>{i.name} × {i.qty}</span><span>{money(i.price * i.qty)}</span></li>)}
        <li className="flex justify-between border-t border-slate-100 pt-1 font-bold"><span>Total (incl. {order.taxRate}% tax)</span><span>{money(order.total)}</span></li>
      </ul>
      {at >= 0 && (
        <ol aria-label="Order progress" className="mt-4 flex gap-1">
          {steps.map((s, i) => (
            <li key={s} aria-current={i === at ? 'step' : undefined} className="flex-1">
              <div className={cx('h-1.5 rounded-full', i <= at ? 'bg-brand-600' : 'bg-slate-200')} />
              <p className={cx('mt-1 text-[11px]', i === at ? 'font-semibold text-brand-800' : 'text-slate-400')}>{STEP_NAMES[s]}</p>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge value={order.payment.status} />
        {order.status === 'placed' && <Button small variant="danger" onClick={() => onCancel(order)}>Cancel order</Button>}
      </div>
    </Card>
  );
}

export function Prescriptions() {
  const rxState = useData('/patient/prescriptions');
  const orderState = useData('/patient/orders');
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('active');
  const [sending, setSending] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const reload = () => { rxState.reload(); orderState.reload(); };

  const isActive = (r) => r.status === 'sent' || (r.status === 'pending' && new Date(r.expiresAt) > new Date());
  const rx = rxState.data?.prescriptions || [];
  const active = rx.filter(isActive);
  const history = rx.filter((r) => !isActive(r));

  async function refill(r) {
    try {
      await api(`/patient/prescriptions/${r._id}/refill`, { method: 'POST' });
      toast('Refill request sent to your doctor');
      reload();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  const cards = (list) => (
    <div className="grid gap-3 lg:grid-cols-2">
      {list.map((r) => {
        const expired = r.status === 'pending' && new Date(r.expiresAt) < new Date();
        return (
          <Card key={r._id} title={r.code} action={<Badge value={expired ? 'cancelled' : r.status}>{expired ? 'expired' : undefined}</Badge>}>
            <p className="text-sm text-slate-500">Dr. {r.doctor.name} · {fmtDate(r.createdAt)} · valid until {fmtDate(r.expiresAt)}</p>
            <ul className="mt-3 space-y-2">
              {r.items.map((i) => (
                <li key={i.medicine} className="rounded-lg bg-slate-50 p-3 text-sm">
                  <span className="font-semibold">{i.name}</span> × {i.quantity}
                  <span className="block text-slate-600">{i.dosage} · {i.frequency} · {i.duration}</span>
                </li>
              ))}
            </ul>
            {r.instructions && <p className="mt-2 text-sm text-slate-600">{r.instructions}</p>}
            {r.pharmacy && <p className="mt-2 text-sm text-slate-500">Pharmacy: {r.pharmacy.pharmacyName}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {r.status === 'pending' && !expired && <Button small onClick={() => setSending(r)}><Store size={14} />Send to pharmacy</Button>}
              <Button small variant="secondary" onClick={() => setViewing(r)}><Printer size={14} />Print / save PDF</Button>
              {(r.status === 'filled' || expired) && ['none', 'declined'].includes(r.refillStatus) && <Button small variant="secondary" onClick={() => refill(r)}>Request refill</Button>}
              {r.refillStatus !== 'none' && <Badge value={r.refillStatus}>Refill {r.refillStatus}</Badge>}
            </div>
          </Card>
        );
      })}
    </div>
  );

  return (
    <>
      <PageHeader title="Prescriptions" subtitle="Order medicines and follow your orders." />
      <Load state={rxState}>{() => (
        <>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'active', label: 'Active', count: active.length }, { value: 'history', label: 'History', count: history.length }, { value: 'orders', label: 'Orders', count: orderState.data?.orders.length }]} />
          {tab === 'active' && (active.length ? cards(active) : <Empty icon={Pill} title="No active prescriptions" />)}
          {tab === 'history' && (history.length ? cards(history) : <Empty title="No past prescriptions" />)}
          {tab === 'orders' && (
            <Load state={orderState}>{({ orders }) => (orders.length
              ? <div className="grid gap-3 lg:grid-cols-2">{orders.map((o) => <OrderCard key={o._id} order={o} onCancel={setCancelling} />)}</div>
              : <Empty icon={ShoppingBag} title="No orders yet" />)}</Load>
          )}
        </>
      )}</Load>
      {sending && <SendToPharmacy rx={sending} onClose={() => setSending(null)} onDone={() => { setSending(null); setTab('orders'); reload(); }} />}
      {viewing && <PrescriptionSheet rx={viewing} patientName={user.name} onClose={() => setViewing(null)} />}
      {cancelling && (
        <Confirm title="Cancel this order?" message={`Order ${cancelling.number} will be cancelled. Your prescription stays valid.`} confirmLabel="Cancel order"
          onClose={() => setCancelling(null)}
          onConfirm={async () => { await api(`/patient/orders/${cancelling._id}/cancel`, { method: 'POST' }); toast('Order cancelled'); reload(); }} />
      )}
    </>
  );
}
