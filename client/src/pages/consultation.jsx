// Appointments: write a visit once, then only view it. Patients: the one place to change a record.
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, FilePlus2, History, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { money, api, fmtDate, fmtDateTime, fmtTime, shiftDate, today } from '../api';
import { Badge, Button, buttonClass, Confirm, cx, Form, Input, Load, Modal, SearchSelect, Submit, Tabs, Textarea, useAction, useData, useToast } from '../ui';
import { useAuth } from '../auth';
import { ReportsPanel } from './reports';
import { DoctorTests, TestPicker } from './lab';
import { VisitReceipt } from './records';
import { HistoryForm } from './patient';

const newRow = () => crypto.randomUUID();
const readItems = (d, rows) => rows.map((k) => ({
  medicineId: d[`med-${k}`], dosage: d[`dosage-${k}`], frequency: d[`frequency-${k}`], duration: d[`duration-${k}`], quantity: Number(d[`quantity-${k}`]),
}));

function MedicineRows({ rows, setRows, minimum = 0, initial = {} }) {
  const state = useData('/medicines');
  return (
    <Load state={state}>{({ medicines }) => (
      <div className="space-y-3">
        {rows.map((k, i) => (
          <fieldset key={k} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <legend className="px-1 text-sm font-semibold">Medicine {i + 1}</legend>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <SearchSelect className="col-span-2 md:col-span-4" label="Name" name={`med-${k}`} required defaultValue={initial[k]?.medicine}
                placeholder="Search by medicine or category" options={medicines.map((m) => ({ value: m._id, label: m.name, hint: m.category }))} />
              <Input label="Dosage" name={`dosage-${k}`} required maxLength={60} placeholder="1 tablet" defaultValue={initial[k]?.dosage} />
              <Input label="Frequency" name={`frequency-${k}`} required maxLength={60} placeholder="Twice a day" defaultValue={initial[k]?.frequency} />
              <Input label="Duration" name={`duration-${k}`} required maxLength={60} placeholder="5 days" defaultValue={initial[k]?.duration} />
              <Input label="Quantity" name={`quantity-${k}`} type="number" min={1} max={500} required defaultValue={initial[k]?.quantity} />
            </div>
            {rows.length > minimum && <Button small variant="ghost" className="mt-2 text-red-700" onClick={() => setRows(rows.filter((x) => x !== k))}><Trash2 size={14} />Remove</Button>}
          </fieldset>
        ))}
        <Button variant="secondary" small disabled={rows.length >= 15} onClick={() => setRows([...rows, newRow()])}>
          <Plus size={14} />{rows.length ? 'Add another medicine' : 'Add medicine'}
        </Button>
      </div>
    )}</Load>
  );
}

function PrescriptionModal({ patient, rx, onClose, onDone }) {
  const toast = useToast();
  const [initial] = useState(() => Object.fromEntries((rx?.items || []).map((i) => [newRow(), i])));
  const [rows, setRows] = useState(() => (rx ? Object.keys(initial) : [newRow()]));
  return (
    <Modal title={rx ? `Edit ${rx.code}` : `Prescription for ${patient.name}`} onClose={onClose} wide>
      <Form onSubmit={async (d) => {
        const body = { instructions: d.instructions, items: readItems(d, rows) };
        if (rx) await api(`/doctor/prescriptions/${rx._id}`, { method: 'PUT', body });
        else await api('/doctor/prescriptions', { method: 'POST', body: { patientId: patient._id, ...body } });
        toast(rx ? 'Prescription updated' : 'Prescription created');
        await onDone();
        onClose();
      }}>
        <MedicineRows rows={rows} setRows={setRows} minimum={1} initial={initial} />
        <Textarea label="Instructions" name="instructions" maxLength={1000} defaultValue={rx?.instructions} />
        <Submit className="w-full">{rx ? 'Save changes' : 'Create prescription'}</Submit>
      </Form>
    </Modal>
  );
}

function Section({ title, hint, children }) {
  return (
    <section className="card p-4 sm:p-5">
      <h3 className="font-semibold">{title}</h3>
      {hint && <p className="mt-0.5 text-sm text-slate-500">{hint}</p>}
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function Consultation({ visit, allergies, onSaved, onCancel }) {
  const toast = useToast();
  const complete = useRef(false);
  const [rows, setRows] = useState([]);
  const [tests, setTests] = useState([]);
  const v = visit.vitals || {};
  const open = visit.status === 'scheduled';

  async function save(d) {
    const vitals = {};
    for (const k of ['heartRate', 'temperature', 'glucose']) if (d[k]) vitals[k] = Number(d[k]);
    if (d.bloodPressure) vitals.bloodPressure = d.bloodPressure;
    await api(`/doctor/appointments/${visit._id}/consultation`, {
      method: 'POST',
      body: {
        symptoms: d.symptoms, diagnosis: d.diagnosis, doctorNotes: d.doctorNotes, followUp: d.followUp, vitals,
        summary: d.summary, shareSummary: !!d.shareSummary, items: readItems(d, rows), instructions: d.instructions,
        complete: complete.current, tests, testNote: d.testNote,
      },
    });
    toast(complete.current ? 'Visit completed' : 'Visit saved');
    await onSaved();
  }

  return (
    <Form onSubmit={save}>
      <Section title="Complaint and diagnosis" hint={`Booked for: ${visit.reason}`}>
        <Textarea label="Symptoms" name="symptoms" maxLength={1000} defaultValue={visit.symptoms} placeholder="What the patient reports, and since when" />
        <Input label="Diagnosis" name="diagnosis" maxLength={500} defaultValue={visit.diagnosis} placeholder="For example, viral fever" />
      </Section>

      <Section title="Vitals" hint="Fill in only what you measured">
        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
          <Input label="Heart rate (bpm)" name="heartRate" type="number" min={20} max={250} defaultValue={v.heartRate} />
          <Input label="Temperature (°C)" name="temperature" type="number" step="0.1" min={30} max={45} defaultValue={v.temperature} />
          <Input label="Blood pressure" name="bloodPressure" placeholder="120/80" pattern="\d{2,3}/\d{2,3}" defaultValue={v.bloodPressure} />
          <Input label="Glucose (mg/dL)" name="glucose" type="number" min={20} max={800} defaultValue={v.glucose} />
        </div>
      </Section>

      <Section title={open ? 'Prescription' : 'Add a prescription to this visit'} hint={open ? 'Optional. It is sent to the patient when you save.' : 'To change one already given, use Edit under Medicines on the patient page.'}>
        {allergies.length > 0 && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">Check allergies: {allergies.map((a) => a.name).join(', ')}</p>}
        <MedicineRows rows={rows} setRows={setRows} />
        {rows.length > 0 && <Textarea label="Instructions" name="instructions" maxLength={1000} placeholder="After food, avoid driving, and so on" />}
      </Section>

      <Section title="Tests to do" hint="Optional. The patient chooses a laboratory, and the result comes back here.">
        <TestPicker chosen={tests} setChosen={setTests} />
        {tests.length > 0 && <Textarea label="Note for the laboratory" name="testNote" maxLength={500} />}
      </Section>

      <Section title="Advice and follow-up">
        <Textarea label="Advice for the patient" name="doctorNotes" maxLength={2000} defaultValue={visit.doctorNotes} hint="The patient can read this" />
        <Input className="sm:max-w-60" label="Follow-up date" name="followUp" type="date" min={visit.followUp && visit.followUp <= today() ? visit.followUp : shiftDate(today(), 1)} defaultValue={visit.followUp} />
      </Section>

      {open && <Section title="Summary for next time" hint="Your private reminder of what to check. Added to the patient's summaries.">
        <Textarea label="Summary" name="summary" maxLength={3000} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="shareSummary" className="size-4 accent-teal-700" />Let the patient read this</label>
      </Section>}

      <div className="sticky bottom-3 z-10 flex gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-lg sm:justify-end [&>button]:flex-1 sm:[&>button]:flex-none">
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Submit variant={open ? 'secondary' : 'primary'} onClick={() => { complete.current = false; }}>{open ? 'Save draft' : 'Save changes'}</Submit>
        {open && <Submit onClick={() => { complete.current = true; }}><CheckCircle2 size={16} />Complete visit</Submit>}
      </div>
    </Form>
  );
}

function Vitals({ vitals }) {
  const list = [
    vitals?.heartRate && `${vitals.heartRate} bpm`,
    vitals?.temperature && `${vitals.temperature} °C`,
    vitals?.bloodPressure && `BP ${vitals.bloodPressure}`,
    vitals?.glucose && `Glucose ${vitals.glucose}`,
  ].filter(Boolean);
  if (!list.length) return null;
  return <div className="mt-2 flex flex-wrap gap-1.5">{list.map((t) => <span key={t} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium">{t}</span>)}</div>;
}

const Line = ({ label, children }) => (children ? <p className="mt-1.5 break-words whitespace-pre-wrap"><span className="font-semibold">{label}: </span>{children}</p> : null);
const None = ({ children }) => <p className="py-6 text-center text-sm text-slate-500">{children}</p>;

function VisitDetails({ visit: a, prescriptions }) {
  const medicines = prescriptions.filter((r) => r.appointment === a._id && r.status !== 'cancelled')
    .flatMap((r) => r.items.map((i) => `${i.name} (${i.dosage}, ${i.frequency}, ${i.duration})`));
  return (
    <>
      <p className="mt-1 break-words text-slate-600">{a.reason}</p>
      <Line label="Symptoms">{a.symptoms}</Line>
      <Line label="Diagnosis">{a.diagnosis}</Line>
      <Vitals vitals={a.vitals} />
      <Line label="Advice">{a.doctorNotes}</Line>
      <Line label="Medicines">{medicines.join('; ')}</Line>
      <Line label="Follow-up">{a.followUp && fmtDate(a.followUp)}</Line>
    </>
  );
}

function NoteModal({ note, onClose, onDone }) {
  const toast = useToast();
  return (
    <Modal title="Edit summary" onClose={onClose}>
      <Form onSubmit={async (d) => {
        await api(`/doctor/notes/${note._id}`, { method: 'PUT', body: { text: d.text, shared: !!d.shared } });
        toast('Summary updated');
        await onDone();
        onClose();
      }}>
        <Textarea label="Summary" name="text" required maxLength={3000} defaultValue={note.text} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="shared" className="size-4 accent-teal-700" defaultChecked={note.shared} />Let the patient read this</label>
        <Submit className="w-full">Save changes</Submit>
      </Form>
    </Modal>
  );
}

function PreviousHistory({ visits, prescriptions, notes, reload, editable, patient }) {
  const { user } = useAuth();
  const toast = useToast();
  const [editRx, setEditRx] = useState(null);
  const [editNote, setEditNote] = useState(null);
  const [run, busy] = useAction();
  const [tab, setTab] = useState(prescriptions.some((r) => r.refillStatus === 'requested') ? 'rx' : 'visits');
  const [cancelling, setCancelling] = useState(null);
  const answer = async (r, approve) => {
    await run(() => api(`/doctor/prescriptions/${r._id}/refill`, { method: 'POST', body: { approve } }), approve ? 'Refill approved' : 'Refill declined');
    await reload();
  };

  return (
    <section className="card p-4 sm:p-5">
      <h3 className="mb-3 flex items-center gap-2 font-semibold"><History size={18} className="text-brand-700" />Previous history</h3>
      <Tabs fill value={tab} onChange={setTab} tabs={[
        { value: 'visits', label: 'Visits', count: visits.length },
        { value: 'rx', label: 'Medicines', count: prescriptions.length },
        { value: 'notes', label: 'Summaries', count: notes.length },
      ]} />
      <div className="text-sm">
        {tab === 'visits' && (!visits.length ? <None>No earlier visits with you.</None> : (
          <ol className="space-y-3">
            {visits.map((a) => (
              <li key={a._id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-2"><p className="font-semibold">{fmtDate(a.date)} · {fmtTime(a.time)}</p><Badge value={a.status} /></div>
                <VisitDetails visit={a} prescriptions={prescriptions} />
                {editable && a.status === 'completed' && <Link to={`visits/${a._id}`} relative="path" className={cx(buttonClass('secondary', true), 'mt-2')}><Pencil size={14} />Edit visit</Link>}
              </li>
            ))}
          </ol>
        ))}
        {tab === 'rx' && (!prescriptions.length ? <None>No prescriptions yet.</None> : (
          <ul className="space-y-3">
            {prescriptions.map((r) => (
              <li key={r._id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{fmtDate(r.createdAt)}<span className="ml-2 text-xs font-normal text-slate-500">{r.code}</span></p>
                  <Badge value={r.status} />
                </div>
                <ul className="mt-1.5">
                  {r.items.map((i) => <li key={i.medicine}>{i.name} × {i.quantity}<span className="text-slate-500"> · {i.dosage}, {i.frequency}, {i.duration}</span></li>)}
                </ul>
                <Line label="Instructions">{r.instructions}</Line>
                {editable && r.refillStatus === 'requested' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-2">
                    <span className="mr-auto font-medium text-amber-800">Refill requested</span>
                    <Button small busy={busy} onClick={() => answer(r, true)}>Approve</Button>
                    <Button small variant="secondary" disabled={busy} onClick={() => answer(r, false)}>Decline</Button>
                  </div>
                )}
                {editable && r.status === 'pending' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button small variant="secondary" onClick={() => setEditRx(r)}><Pencil size={14} />Edit</Button>
                    <Button small variant="danger" onClick={() => setCancelling(r)}>Cancel prescription</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ))}
        {tab === 'notes' && (!notes.length ? <None>No summaries yet.</None> : (
          <ul className="space-y-3">
            {notes.map((n) => (
              <li key={n._id} className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs text-slate-500">Dr. {n.doctor.name} · {fmtDateTime(n.createdAt)} · {n.shared ? 'Shared with patient' : 'Doctors only'}{n.updatedAt !== n.createdAt && ' · Edited'}</p>
                <p className="mt-1 break-words whitespace-pre-wrap">{n.text}</p>
                {editable && n.doctor._id === user.id && <Button small variant="secondary" className="mt-2" onClick={() => setEditNote(n)}><Pencil size={14} />Edit</Button>}
              </li>
            ))}
          </ul>
        ))}
      </div>
      {editRx && <PrescriptionModal patient={patient} rx={editRx} onClose={() => setEditRx(null)} onDone={reload} />}
      {editNote && <NoteModal note={editNote} onClose={() => setEditNote(null)} onDone={reload} />}
      {cancelling && (
        <Confirm title="Cancel prescription?" message={`${cancelling.code} can no longer be used.`} confirmLabel="Cancel prescription"
          onClose={() => setCancelling(null)}
          onConfirm={async () => { await api(`/doctor/prescriptions/${cancelling._id}/cancel`, { method: 'POST' }); toast('Prescription cancelled'); await reload(); }} />
      )}
    </section>
  );
}

function PatientHeader({ patient, visit, children }) {
  return (
    <header className="card flex flex-wrap items-center gap-3 p-4 sm:gap-4 sm:p-5">
      <div aria-hidden="true" className="grid size-12 shrink-0 place-items-center sm:size-14 rounded-full bg-brand-100 text-xl font-bold text-brand-800">{patient.name[0].toUpperCase()}</div>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-bold sm:text-2xl">{patient.name}</h1>
        <p className="break-words text-sm text-slate-500">{patient.phone ? `${patient.phone} · ` : ''}{patient.email}</p>
        {visit && <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">{fmtDate(visit.date)} at {fmtTime(visit.time)} · {visit.mode} <Badge value={visit.status} /></p>}
      </div>
      {children && <div className="flex w-full flex-wrap gap-2 sm:w-auto [&>a]:flex-1 [&>button]:flex-1">{children}</div>}
    </header>
  );
}

function AllergyAlert({ allergies }) {
  if (!allergies.length) return null;
  return (
    <p className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
      <AlertTriangle size={18} className="shrink-0" />Allergies: {allergies.map((a) => `${a.name} (${a.severity})`).join(', ')}
    </p>
  );
}

function Background({ history: h, onEdit }) {
  const facts = [['Allergies', h.allergies.map((a) => `${a.name} (${a.severity})`)], ['Conditions', h.conditions], ['Past surgery', h.surgeries], ['Family history', h.familyHistory]];
  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Medical background</h3>
        {onEdit && <Button small variant="secondary" onClick={onEdit}><Pencil size={14} />Edit</Button>}
      </div>
      <dl className="mt-2 space-y-2 text-sm">
        {facts.map(([label, values]) => (
          <div key={label}><dt className="text-slate-500">{label}</dt><dd className="font-medium break-words">{values.length ? values.join(', ') : 'None recorded'}</dd></div>
        ))}
      </dl>
    </section>
  );
}

const BackLink = ({ to, children }) => <Link to={to} className={cx(buttonClass('ghost', true), 'mb-3 -ml-2')}><ArrowLeft size={14} />{children}</Link>;

/** The fee for a finished visit, and recording that it was paid. */
function VisitBill({ visit: a, patientName, onPaid }) {
  const { user } = useAuth();
  const [method, setMethod] = useState('cash');
  const [receipt, setReceipt] = useState(false);
  const [run, busy] = useAction();
  if (!a.bill?.number) return null;
  return (
    <section className="card flex flex-wrap items-center gap-2 p-4 text-sm">
      <p className="mr-auto"><span className="font-semibold">Bill {a.bill.number}: {money(a.bill.amount)}</span> <Badge value={a.bill.status} /></p>
      {a.bill.status === 'unpaid' ? (
        <>
          <select className="control w-auto" aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="insurance">Insurance</option><option value="other">Other</option>
          </select>
          <Button small busy={busy} onClick={async () => {
            if (await run(() => api(`/doctor/appointments/${a._id}/payment`, { method: 'POST', body: { method } }), 'Payment recorded')) await onPaid();
          }}>Mark as paid</Button>
        </>
      ) : <Button small variant="secondary" onClick={() => setReceipt(true)}>Receipt</Button>}
      {receipt && <VisitReceipt visit={a} doctor={user} patientName={patientName} onClose={() => setReceipt(false)} />}
    </section>
  );
}

function VisitRecord({ visit, reloadVisit }) {
  const state = useData(`/doctor/patients/${visit.patient._id}`);
  const toast = useToast();
  const navigate = useNavigate();
  const [run, busy] = useAction();
  const [cancelling, setCancelling] = useState(false);
  const [saves, setSaves] = useState(0); // a new key clears the one-time fields after saving
  const open = visit.status === 'scheduled';
  const path = `/doctor/appointments/${visit._id}`;

  const noShow = async () => {
    if (await run(() => api(path, { method: 'PATCH', body: { status: 'no-show' } }), 'Marked as no-show')) navigate('/doctor-dashboard/appointments');
  };

  return (
    <Load state={state}>{({ patient, appointments, prescriptions, notes }) => (
      <div className="space-y-4">
        <PatientHeader patient={patient} visit={visit}>
          {open && visit.date <= today() && <Button variant="secondary" busy={busy} onClick={noShow}>No-show</Button>}
          {open && <Button variant="danger" onClick={() => setCancelling(true)}>Cancel appointment</Button>}
        </PatientHeader>
        <AllergyAlert allergies={patient.medicalHistory.allergies} />
        {open && visit.date > today() && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            This visit is booked for {fmtDate(visit.date)} at {fmtTime(visit.time)}. If the patient is here now, saving moves it to today.
          </p>
        )}
        <div className="grid items-start gap-4 xl:grid-cols-5">
          <div className="min-w-0 space-y-4 xl:col-span-3">
            <VisitBill visit={visit} patientName={patient.name} onPaid={reloadVisit} />
            {open ? (
              <Consultation key={`${visit._id}-${saves}`} visit={visit} allergies={patient.medicalHistory.allergies}
                onSaved={async () => { await Promise.all([reloadVisit(), state.reload()]); setSaves((n) => n + 1); }} />
            ) : (
              <section className="card p-4 text-sm sm:p-5">
                <h3 className="text-base font-semibold">Visit details</h3>
                <VisitDetails visit={visit} prescriptions={prescriptions} />
                <div className="mt-4 flex flex-col gap-2 rounded-xl bg-slate-50 p-3 sm:flex-row sm:items-center">
                  <p className="mr-auto text-slate-600">This visit is view only. Make changes from Patients.</p>
                  <Link to={`/doctor-dashboard/patients/${patient._id}`} className={buttonClass('secondary', true)}>Open patient</Link>
                </div>
              </section>
            )}
          </div>
          <div className="min-w-0 space-y-4 xl:col-span-2">
            <Background history={patient.medicalHistory} />
            <DoctorTests key={saves} patientId={patient._id} />
            <ReportsPanel patientId={patient._id} />
            <PreviousHistory visits={appointments.filter((a) => a._id !== visit._id && a.date <= today())} prescriptions={prescriptions} notes={notes} reload={state.reload} />
          </div>
        </div>
        {cancelling && (
          <Confirm title="Cancel appointment?" message={`${patient.name}, ${fmtDate(visit.date)} at ${fmtTime(visit.time)}. The patient is notified.`} reason confirmLabel="Cancel appointment"
            onClose={() => setCancelling(false)}
            onConfirm={async (reason) => {
              await api(path, { method: 'PATCH', body: { status: 'cancelled', cancelReason: reason } });
              toast('Appointment cancelled');
              navigate('/doctor-dashboard/appointments');
            }} />
        )}
      </div>
    )}</Load>
  );
}

export function VisitPage() {
  const { id } = useParams();
  const state = useData(`/doctor/appointments/${id}`);
  return (
    <>
      <BackLink to="/doctor-dashboard/appointments">All appointments</BackLink>
      <Load state={state}>{({ appointment: visit }) => (['scheduled', 'completed'].includes(visit.status)
        ? <VisitRecord key={visit._id} visit={visit} reloadVisit={state.reload} />
        : <p className="card p-5 text-sm">This appointment with {visit.patient.name} on {fmtDate(visit.date)} is {visit.status}.</p>
      )}</Load>
    </>
  );
}

/** Correcting a finished visit, reached only from the patient's page. */
export function VisitEditPage() {
  const { id, visitId } = useParams();
  const navigate = useNavigate();
  const state = useData(`/doctor/patients/${id}`);
  const back = `/doctor-dashboard/patients/${id}`;
  return (
    <>
      <BackLink to={back}>Back to patient</BackLink>
      <Load state={state}>{({ patient, appointments, prescriptions, notes }) => {
        const visit = appointments.find((a) => a._id === visitId && a.status === 'completed');
        if (!visit) return <p className="card p-5 text-sm">There is no completed visit to edit here.</p>;
        return (
          <div className="space-y-4">
            <PatientHeader patient={patient} visit={visit} />
            <AllergyAlert allergies={patient.medicalHistory.allergies} />
            <div className="grid items-start gap-4 xl:grid-cols-5">
              <div className="min-w-0 xl:col-span-3">
                <Consultation visit={visit} allergies={patient.medicalHistory.allergies} onSaved={() => navigate(back)} onCancel={() => navigate(back)} />
              </div>
              <div className="min-w-0 space-y-4 xl:col-span-2">
                <Background history={patient.medicalHistory} />
                <PreviousHistory visits={appointments.filter((a) => a._id !== visit._id && a.date <= today())} prescriptions={prescriptions} notes={notes} reload={state.reload} />
              </div>
            </div>
          </div>
        );
      }}</Load>
    </>
  );
}

export function PatientPage() {
  const { id } = useParams();
  const state = useData(`/doctor/patients/${id}`);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [prescribing, setPrescribing] = useState(false);

  async function addSummary(d, form) {
    await api(`/doctor/patients/${id}/notes`, { method: 'POST', body: { text: d.text, shared: !!d.shared } });
    form.reset();
    toast('Summary saved');
    await state.reload();
  }

  return (
    <>
      <BackLink to="/doctor-dashboard/patients">All patients</BackLink>
      <Load state={state}>{({ patient, appointments, prescriptions, notes }) => (
        <div className="space-y-4">
          <PatientHeader patient={patient}>
            <Link to="/doctor-dashboard/messages" className={buttonClass('secondary')}><MessageSquare size={16} />Message</Link>
            <Button onClick={() => setPrescribing(true)}><FilePlus2 size={16} />Add prescription</Button>
          </PatientHeader>
          <AllergyAlert allergies={patient.medicalHistory.allergies} />
          <div className="grid items-start gap-4 xl:grid-cols-5">
            <div className="min-w-0 space-y-4 xl:col-span-2">
              <Background history={patient.medicalHistory} onEdit={() => setEditing(true)} />
              <Section title="Add a summary" hint="Something to check next time">
                <Form onSubmit={addSummary}>
                  <Textarea label="Summary" name="text" required maxLength={3000} />
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="shared" className="size-4 accent-teal-700" />Let the patient read this</label>
                  <Submit>Save summary</Submit>
                </Form>
              </Section>
            </div>
            <div className="min-w-0 space-y-4 xl:col-span-3">
              <DoctorTests patientId={patient._id} />
              <ReportsPanel patientId={patient._id} />
              <PreviousHistory editable patient={patient} visits={appointments.filter((a) => a.date <= today())} prescriptions={prescriptions} notes={notes} reload={state.reload} />
            </div>
          </div>
          {editing && <HistoryForm history={patient.medicalHistory} onClose={() => setEditing(false)}
            onSave={async (body) => { await api(`/doctor/patients/${id}/history`, { method: 'PUT', body }); await state.reload(); }} />}
          {prescribing && <PrescriptionModal patient={patient} onClose={() => setPrescribing(false)} onDone={state.reload} />}
        </div>
      )}</Load>
    </>
  );
}
