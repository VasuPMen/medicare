import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CalendarDays, CalendarPlus, MessageSquare, Pill, Printer, ShoppingBag, Stethoscope, Store } from 'lucide-react';
import { api, fmtDate, fmtDateTime, fmtTime, money, shiftDate, today, query as qs } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, buttonClass, Card, Confirm, cx, Empty, Form, Input, Load, Modal, PageHeader, SearchSelect, Select, Stat, Submit, Tabs, Textarea, useData, useToast, Pager } from '../ui';
import { PrescriptionSheet, ReceiptSheet, VisitReceipt, VitalsGrid } from './records';
import { DemoPayment } from './lab';

export function Overview() {
  const { user } = useAuth();
  const state = useData('/patient/overview');
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState('appointments');
  return (
    <>
      <PageHeader title={`Hello, ${user.name.split(' ')[0]}`} subtitle="Here is your health at a glance.">
        <Link to="/dashboard/appointments/book" className={buttonClass('primary')}><CalendarPlus size={16} />Book appointment</Link>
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
            {tab === 'history' && <div className="space-y-3"><History onEdit={() => setEditing(true)} /><SharedNotes /></div>}
          </div>
          {editing && <OwnHistoryForm onClose={() => setEditing(false)} />}
        </div>
      )}</Load>
    </>
  );
}

function SharedNotes() {
  const state = useData('/patient/notes');
  return (
    <Card title="Summaries from your doctors">
      <Load state={state}>{({ notes }) => (!notes.length ? <p className="text-sm text-slate-500">Nothing has been shared with you yet.</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {notes.map((n) => (
            <li key={n._id} className="py-3">
              <p className="text-xs text-slate-500">Dr. {n.doctor.name} · {fmtDateTime(n.createdAt)}</p>
              <p className="mt-1 break-words whitespace-pre-wrap">{n.text}</p>
            </li>
          ))}
        </ul>
      ))}</Load>
    </Card>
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

function OwnHistoryForm({ onClose }) {
  const { user, setUser } = useAuth();
  return (
    <HistoryForm history={user.medicalHistory} onClose={onClose}
      onSave={async (body) => setUser((await api('/patient/history', { method: 'PUT', body })).user)} />
  );
}

/** Used by patients for their own history, and by their doctors. */
export function HistoryForm({ history: h, onSave, onClose }) {
  const toast = useToast();
  const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  return (
    <Modal title="Edit medical history" onClose={onClose}>
      <Form onSubmit={async (d) => {
        const allergies = lines(d.allergies).map((line) => {
          const [name, severity = 'mild'] = line.split(',').map((x) => x.trim());
          return { name, severity: severity.toLowerCase() };
        });
        const body = { allergies, conditions: lines(d.conditions), surgeries: lines(d.surgeries), familyHistory: lines(d.familyHistory) };
        await onSave(body);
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
/** A strip of days, then the free times on the chosen day. */
export function SlotPicker({ doctorId, availability, value, onChange }) {
  const [date, setDate] = useState('');
  const state = useData(doctorId && date ? `/patient/doctors/${doctorId}/slots?date=${date}` : null);
  const days = Array.from({ length: 14 }, (_, i) => shiftDate(today(), i));
  const off = (d) => availability && (!availability.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || availability.leaves?.includes(d));
  const choose = (d) => { setDate(d); onChange(null); };
  const part = (d, options) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { ...options, timeZone: 'UTC' });

  if (!doctorId) return <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">Choose a doctor to see free times.</p>;
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Date" className="flex gap-2 overflow-x-auto pt-0.5 pb-2">
        {days.map((d) => (
          <button key={d} type="button" disabled={off(d)} aria-pressed={date === d} aria-label={fmtDate(d)} onClick={() => choose(d)}
            className={cx('flex w-14 shrink-0 flex-col items-center rounded-xl border py-2 transition disabled:cursor-not-allowed disabled:border-dashed disabled:opacity-40',
              date === d ? 'border-brand-700 bg-brand-700 text-white shadow-sm' : 'border-slate-200 enabled:hover:border-brand-600 enabled:hover:bg-brand-50')}>
            <span className="text-xs">{off(d) ? 'Off' : part(d, { weekday: 'short' })}</span>
            <span className="text-lg font-bold leading-6">{part(d, { day: 'numeric' })}</span>
            <span className="text-xs">{part(d, { month: 'short' })}</span>
          </button>
        ))}
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        Later date
        <input type="date" className="control w-auto" min={today()} max={shiftDate(today(), 60)} value={date} onChange={(e) => choose(e.target.value)} />
      </label>
      {date && (
        <Load state={state}>{({ slots }) => {
          if (!slots.length) return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">No free times on {fmtDate(date)}. Try another day.</p>;
          const groups = [['Morning', slots.filter((t) => t < '12:00')], ['Afternoon', slots.filter((t) => t >= '12:00' && t < '17:00')], ['Evening', slots.filter((t) => t >= '17:00')]];
          return groups.filter(([, list]) => list.length).map(([name, list]) => (
            <fieldset key={name}>
              <legend className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">{name}</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {list.map((t) => {
                  const on = value?.time === t && value.date === date;
                  return (
                    <button key={t} type="button" aria-pressed={on} onClick={() => onChange({ date, time: t })}
                      className={cx('min-h-10 rounded-lg border text-sm font-medium transition', on ? 'border-brand-700 bg-brand-700 text-white shadow-sm' : 'border-slate-200 hover:border-brand-600 hover:bg-brand-50')}>
                      {fmtTime(t)}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ));
        }}</Load>
      )}
    </div>
  );
}

function Step({ number, title, children }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold">
        <span className="grid size-6 place-items-center rounded-full bg-brand-100 text-xs text-brand-800">{number}</span>{title}
      </h3>
      {children}
    </section>
  );
}

const MODES = [['in-person', 'In person', Stethoscope], ['chat', 'Chat', MessageSquare]];

export function BookAppointment() {
  const state = useData('/patient/doctors');
  const toast = useToast();
  const navigate = useNavigate();
  const [specialty, setSpecialty] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [slot, setSlot] = useState(null);
  const [mode, setMode] = useState('in-person');
  const [reason, setReason] = useState('');
  const back = '/dashboard/appointments';
  return (
    <>
      <Link to={back} className={cx(buttonClass('ghost', true), 'mb-3 -ml-2')}><ArrowLeft size={14} />All appointments</Link>
      <PageHeader title="Book an appointment" subtitle="Pick a specialty and doctor, then a time that suits you." />
      <Load state={state}>{({ doctors }) => {
        if (!doctors.length) return <Empty title="No doctors are available yet" />;
        const specialties = [...new Set(doctors.map((d) => d.specialization))].sort();
        const inSpecialty = doctors.filter((d) => d.specialization === specialty);
        const doctor = inSpecialty.find((d) => d._id === doctorId);
        const rows = [
          ['Specialty', specialty], ['Doctor', doctor && `Dr. ${doctor.name}`], ['Date', slot && fmtDate(slot.date)],
          ['Time', slot && fmtTime(slot.time)], ['Type', MODES.find(([v]) => v === mode)[1]],
          ['Fee', doctor && (doctor.fee ? money(doctor.fee) : 'No fee')],
        ];
        return (
          <Form onSubmit={async () => {
            await api('/patient/appointments', { method: 'POST', body: { doctorId: doctor._id, ...slot, mode, reason } });
            toast('Appointment booked');
            navigate(back);
          }}>
            <div className="grid items-start gap-4 lg:grid-cols-3">
              <div className="min-w-0 space-y-4 lg:col-span-2">
                <div className="card p-4 sm:p-5">
                  <Step number={1} title="Doctor">
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      <SearchSelect label="Specialty" name="specialty" required placeholder="Search specialty"
                        options={specialties.map((x) => ({ value: x, label: x }))}
                        onChange={(v) => { setSpecialty(v); setDoctorId(''); setSlot(null); }} />
                      <SearchSelect key={specialty} label="Doctor" name="doctor" required disabled={!specialty}
                        placeholder="Search doctor" hint={specialty ? undefined : 'Choose a specialty first'}
                        options={inSpecialty.map((d) => ({ value: d._id, label: `Dr. ${d.name}` }))}
                        onChange={(v) => { setDoctorId(v); setSlot(null); }} />
                    </div>
                  </Step>
                </div>
                <div className="card p-4 sm:p-5">
                  <Step number={2} title="Date and time">
                    <SlotPicker key={doctor?._id || ''} doctorId={doctor?._id} availability={doctor?.availability} value={slot} onChange={setSlot} />
                  </Step>
                </div>
                <div className="card p-4 sm:p-5">
                  <Step number={3} title="Visit details">
                    <div className="space-y-3">
                      <fieldset className="grid grid-cols-2 gap-2">
                        <legend className="sr-only">Appointment type</legend>
                        {MODES.map(([value, label, Icon]) => (
                          <label key={value} className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-semibold transition has-checked:border-brand-700 has-checked:bg-brand-50 has-checked:text-brand-800 has-focus-visible:outline-2 has-focus-visible:outline-brand-600">
                            <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="sr-only" />
                            <Icon size={16} />{label}
                          </label>
                        ))}
                      </fieldset>
                      <Textarea label="Reason for visit" name="reason" required minLength={10} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
                        placeholder="For example, fever and headache since Monday" hint={reason.length < 10 ? `At least 10 characters (${reason.length}/10)` : `${reason.length}/500`} />
                    </div>
                  </Step>
                </div>
              </div>
              <aside className="card p-4 sm:p-5 lg:sticky lg:top-20">
                <h2 className="flex items-center gap-2 font-semibold"><CalendarDays size={18} className="text-brand-700" />Your appointment</h2>
                <dl className="mt-3 divide-y divide-slate-100 text-sm">
                  {rows.map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3 py-2.5">
                      <dt className="text-slate-500">{label}</dt>
                      <dd className={cx('min-w-0 text-right break-words', value ? 'font-semibold' : 'text-slate-400')}>{value || 'Not chosen'}</dd>
                    </div>
                  ))}
                </dl>
                <Submit className="mt-3 min-h-11 w-full" disabled={!doctor || !slot}>Confirm booking</Submit>
                {(!doctor || !slot) && <p className="mt-2 text-center text-xs text-slate-500">{!doctor ? 'Choose a doctor to continue' : 'Choose a date and time to continue'}</p>}
              </aside>
            </div>
          </Form>
        );
      }}</Load>
    </>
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
  const toast = useToast();
  const [tab, setTab] = useState('upcoming');
  const [page, setPage] = useState(1);
  const state = useData(`/patient/appointments${qs({ view: tab, page })}`, { keep: true });
  const [moving, setMoving] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [paying, setPaying] = useState(null);
  const settings = useData('/settings');
  const { user } = useAuth();
  const [cancelling, setCancelling] = useState(null);
  const done = () => { setMoving(null); state.reload(); };
  return (
    <>
      <PageHeader title="Appointments" subtitle="Book, move or cancel your visits.">
        <Link to="/dashboard/appointments/book" className={buttonClass('primary')}><CalendarPlus size={16} />Book appointment</Link>
      </PageHeader>
      <Load state={state}>{({ appointments: list, counts }) => {
        return (
          <>
            <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={[{ value: 'upcoming', label: 'Upcoming', count: counts.upcoming }, { value: 'past', label: 'Past', count: counts.past }]} />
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
                    {a.diagnosis && <p className="mt-2 text-sm"><span className="font-semibold">Diagnosis: </span>{a.diagnosis}</p>}
                    {a.doctorNotes && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm break-words whitespace-pre-wrap"><span className="font-semibold">Doctor's advice: </span>{a.doctorNotes}</p>}
                    {a.followUp && <p className="mt-2 text-sm font-medium text-brand-800">Follow-up suggested: {fmtDate(a.followUp)}</p>}
                    {a.status === 'scheduled' && a.fee > 0 && <p className="mt-2 text-sm text-slate-500">Consultation fee {money(a.fee)}, paid at the visit.</p>}
                    {a.bill?.number && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold">{money(a.bill.amount)}</span><Badge value={a.bill.status} />
                        {a.bill.status === 'paid' && <Button small variant="secondary" onClick={() => setReceipt(a)}>Receipt</Button>}
                        {a.bill.status === 'unpaid' && settings.data?.demoPayments && <Button small onClick={() => setPaying(a)}>Pay now</Button>}
                      </div>
                    )}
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
            <Pager data={state.data} onPage={setPage} />
          </>
        );
      }}</Load>
      {receipt && <VisitReceipt visit={receipt} doctor={receipt.doctor} patientName={user.name} onClose={() => setReceipt(null)} />}
      {paying && <DemoPayment title={`Visit bill ${paying.bill.number} · Dr. ${paying.doctor.name}`} amount={paying.bill.amount} path={`/patient/appointments/${paying._id}/pay`} onClose={() => setPaying(null)} onPaid={state.reload} />}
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
  const [receipt, setReceipt] = useState(false);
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
        {order.payment.paidAt && <Button small variant="secondary" onClick={() => setReceipt(true)}><Printer size={14} />Receipt</Button>}
      </div>
      {receipt && <ReceiptSheet order={order} pharmacy={order.pharmacy} onClose={() => setReceipt(false)} />}
    </Card>
  );
}

export function Prescriptions() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('active');
  const [page, setPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const view = tab === 'history' ? 'history' : 'active';
  const rxState = useData(`/patient/prescriptions${qs({ view, page })}`, { keep: true });
  const orderState = useData(`/patient/orders${qs({ page: orderPage })}`, { keep: true });
  const [sending, setSending] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const reload = () => { rxState.reload(); orderState.reload(); };

  const rx = rxState.data?.prescriptions || [];
  const counts = rxState.data?.counts;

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
          <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={[{ value: 'active', label: 'Active', count: counts?.active }, { value: 'history', label: 'History', count: counts?.history }, { value: 'orders', label: 'Orders', count: orderState.data?.total }]} />
          {tab === 'active' && (rx.length ? cards(rx) : <Empty icon={Pill} title="No active prescriptions" />)}
          {tab === 'history' && (rx.length ? cards(rx) : <Empty title="No past prescriptions" />)}
          {tab !== 'orders' && <Pager data={rxState.data} onPage={setPage} />}
          {tab === 'orders' && (
            <Load state={orderState}>{({ orders }) => (orders.length
              ? <div className="grid gap-3 lg:grid-cols-2">{orders.map((o) => <OrderCard key={o._id} order={o} onCancel={setCancelling} />)}</div>
              : <Empty icon={ShoppingBag} title="No orders yet" />)}</Load>
          )}
          {tab === 'orders' && <Pager data={orderState.data} onPage={setOrderPage} />}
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
