import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, FilePlus2, Pill, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { api, fmtDate, fmtTime, today } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, buttonClass, Confirm, Empty, Form, Input, Load, Modal, PageHeader, SearchBox, Select, Stat, Submit, Table, Tabs, Textarea, useAction, useData, useToast } from '../ui';
import { VitalsGrid } from './records';

export function Overview() {
  const { user } = useAuth();
  const state = useData('/doctor/overview');
  const [tab, setTab] = useState('today');
  return (
    <>
      <PageHeader title={`Good to see you, Dr. ${user.name.split(' ')[0]}`} subtitle={fmtDate(today())}>
        <Link to="/settings" className={buttonClass('secondary')}>Set working hours</Link>
      </PageHeader>
      <Load state={state}>{(d) => {
        const list = tab === 'today' ? d.today : d.upcoming;
        return (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Today's visits" value={d.today.length} icon={CalendarCheck} />
              <Stat label="Patients" value={d.patientCount} icon={Users} tone="blue" />
              <Stat label="Prescriptions written" value={d.rxCount} icon={Pill} tone="violet" />
              <Stat label="Refill requests" value={d.refills} icon={RefreshCw} tone="amber" />
            </div>
            <div>
              <Tabs value={tab} onChange={setTab} tabs={[{ value: 'today', label: "Today's schedule", count: d.today.length }, { value: 'upcoming', label: 'Upcoming', count: d.upcoming.length }]} />
              <Table rows={list} empty={tab === 'today' ? 'No visits today' : 'No upcoming visits'} columns={[
                { header: 'Patient', cell: (a) => <span className="font-semibold">{a.patient.name}</span> },
                { header: 'When', cell: (a) => `${fmtDate(a.date)}, ${fmtTime(a.time)}` },
                { header: 'Reason', cell: (a) => a.reason },
                { header: 'Status', cell: (a) => <Badge value={a.status} /> },
              ]} />
              <Link to="/doctor-dashboard/appointments" className={`${buttonClass('secondary', true)} mt-3`}>Manage appointments</Link>
            </div>
          </div>
        );
      }}</Load>
    </>
  );
}

function VisitForm({ appointment: a, onClose, onDone }) {
  const toast = useToast();
  const v = a.vitals || {};
  const past = a.date <= today();
  return (
    <Modal title={`Visit: ${a.patient.name}`} onClose={onClose}>
      <p className="mb-4 text-sm text-slate-600">{fmtDate(a.date)} at {fmtTime(a.time)} · {a.reason}</p>
      <Form onSubmit={async (d) => {
        const vitals = {};
        for (const k of ['heartRate', 'temperature', 'glucose']) if (d[k]) vitals[k] = Number(d[k]);
        if (d.bloodPressure) vitals.bloodPressure = d.bloodPressure;
        await api(`/doctor/appointments/${a._id}`, { method: 'PATCH', body: { doctorNotes: d.doctorNotes, vitals, ...(d.complete && { status: 'completed' }) } });
        toast(d.complete ? 'Visit completed' : 'Visit saved');
        onDone();
      }}>
        {!past && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Vitals can be recorded on the day of the visit.</p>}
        <div className={past ? 'grid grid-cols-2 gap-3' : 'hidden'}>
          <Input label="Heart rate (bpm)" name="heartRate" type="number" min={20} max={250} defaultValue={v.heartRate} />
          <Input label="Temperature (°C)" name="temperature" type="number" step="0.1" min={30} max={45} defaultValue={v.temperature} />
          <Input label="Blood pressure" name="bloodPressure" placeholder="120/80" pattern="\d{2,3}/\d{2,3}" defaultValue={v.bloodPressure} />
          <Input label="Glucose (mg/dL)" name="glucose" type="number" min={20} max={800} defaultValue={v.glucose} />
        </div>
        <Textarea label="Notes for the patient" name="doctorNotes" maxLength={2000} defaultValue={a.doctorNotes} />
        {a.status === 'scheduled' && past && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complete" className="size-4 accent-teal-700" />Mark this visit as completed</label>
        )}
        <Submit className="w-full">Save visit</Submit>
      </Form>
    </Modal>
  );
}

export function Appointments() {
  const state = useData('/doctor/appointments');
  const toast = useToast();
  const [run] = useAction();
  const [tab, setTab] = useState('scheduled');
  const [query, setQuery] = useState('');
  const [visit, setVisit] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  const noShow = async (a) => {
    await run(() => api(`/doctor/appointments/${a._id}`, { method: 'PATCH', body: { status: 'no-show' } }), 'Marked as no-show');
    state.reload();
  };

  return (
    <>
      <PageHeader title="Appointments" subtitle="Only visits booked with you." />
      <Load state={state}>{({ appointments }) => {
        const count = (s) => appointments.filter((a) => a.status === s).length;
        let list = appointments.filter((a) => a.status === tab && a.patient.name.toLowerCase().includes(query.toLowerCase()));
        if (tab === 'scheduled') list = [...list].reverse();
        return (
          <>
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <Tabs value={tab} onChange={setTab} tabs={['scheduled', 'completed', 'cancelled', 'no-show'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: count(s) }))} />
              <div className="mb-4 w-full md:w-64"><SearchBox value={query} onChange={setQuery} placeholder="Search patient" /></div>
            </div>
            <Table rows={list} empty="No appointments here" columns={[
              { header: 'Patient', cell: (a) => <><span className="font-semibold">{a.patient.name}</span><span className="block text-xs text-slate-500">{a.patient.phone}</span></> },
              { header: 'When', cell: (a) => <>{fmtDate(a.date)}<span className="block text-xs text-slate-500">{fmtTime(a.time)} · {a.mode}</span></> },
              { header: 'Reason', cell: (a) => <span className="inline-block max-w-xs">{a.cancelReason || a.reason}</span> },
              {
                header: 'Actions', right: true, cell: (a) => (
                  <div className="flex flex-wrap justify-end gap-2">
                    {a.status !== 'cancelled' && <Button small onClick={() => setVisit(a)}>{a.status === 'scheduled' ? 'Open visit' : 'Notes'}</Button>}
                    {a.status === 'scheduled' && a.date <= today() && <Button small variant="secondary" onClick={() => noShow(a)}>No-show</Button>}
                    {a.status === 'scheduled' && <Button small variant="danger" onClick={() => setCancelling(a)}>Cancel</Button>}
                  </div>
                ),
              },
            ]} />
          </>
        );
      }}</Load>
      {visit && <VisitForm appointment={visit} onClose={() => setVisit(null)} onDone={() => { setVisit(null); state.reload(); }} />}
      {cancelling && (
        <Confirm title="Cancel appointment?" message={`${cancelling.patient.name}, ${fmtDate(cancelling.date)} at ${fmtTime(cancelling.time)}. The patient is notified.`} reason confirmLabel="Cancel appointment"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { await api(`/doctor/appointments/${cancelling._id}`, { method: 'PATCH', body: { status: 'cancelled', cancelReason: reason } }); toast('Appointment cancelled'); state.reload(); }} />
      )}
    </>
  );
}

function PrescriptionForm({ patientId, onClose, onDone }) {
  const patients = useData('/doctor/patients');
  const medicines = useData('/medicines');
  const toast = useToast();
  const [rows, setRows] = useState([crypto.randomUUID()]);

  async function submit(d) {
    const items = rows.map((k) => ({
      medicineId: d[`med-${k}`], dosage: d[`dosage-${k}`], frequency: d[`frequency-${k}`], duration: d[`duration-${k}`], quantity: Number(d[`quantity-${k}`]),
    }));
    await api('/doctor/prescriptions', { method: 'POST', body: { patientId: d.patientId, instructions: d.instructions, items } });
    toast('Prescription created');
    onDone();
  }

  return (
    <Modal title="New prescription" onClose={onClose} wide>
      <Load state={patients}>{({ patients: list }) => (
        <Load state={medicines}>{({ medicines: meds }) => (!list.length ? <Empty title="No patients yet">A patient appears here after booking with you.</Empty> : (
          <Form onSubmit={submit}>
            <Select label="Patient" name="patientId" required defaultValue={patientId || ''}>
              <option value="">Select a patient</option>
              {list.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.email})</option>)}
            </Select>
            {rows.map((k, i) => (
              <fieldset key={k} className="rounded-xl border border-slate-200 p-3">
                <legend className="px-1 text-sm font-semibold">Medicine {i + 1}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select className="sm:col-span-2" label="Name" name={`med-${k}`} required>
                    <option value="">Choose from the catalog</option>
                    {meds.map((m) => <option key={m._id} value={m._id}>{m.name} · {m.category}</option>)}
                  </Select>
                  <Input label="Dosage" name={`dosage-${k}`} required maxLength={60} placeholder="1 tablet" />
                  <Input label="Frequency" name={`frequency-${k}`} required maxLength={60} placeholder="Twice a day" />
                  <Input label="Duration" name={`duration-${k}`} required maxLength={60} placeholder="5 days" />
                  <Input label="Quantity" name={`quantity-${k}`} type="number" min={1} max={500} required />
                </div>
                {rows.length > 1 && <Button small variant="ghost" className="mt-2 text-red-700" onClick={() => setRows(rows.filter((x) => x !== k))}><Trash2 size={14} />Remove</Button>}
              </fieldset>
            ))}
            <Button variant="secondary" small disabled={rows.length >= 15} onClick={() => setRows([...rows, crypto.randomUUID()])}><Plus size={14} />Add another medicine</Button>
            <Textarea label="Instructions" name="instructions" maxLength={1000} />
            <Submit className="w-full">Create prescription</Submit>
          </Form>
        ))}</Load>
      )}</Load>
    </Modal>
  );
}

function PatientRecord({ id, onClose }) {
  const state = useData(`/doctor/patients/${id}`);
  return (
    <Modal title="Patient record" onClose={onClose} wide>
      <Load state={state}>{({ patient, appointments, prescriptions }) => {
        const h = patient.medicalHistory;
        const vitals = appointments.find((a) => a.vitals?.heartRate || a.vitals?.bloodPressure);
        const line = (label, values) => <p><b>{label}: </b>{values.length ? values.join(', ') : 'None recorded'}</p>;
        return (
          <div className="space-y-4 text-sm">
            <div><p className="text-base font-bold">{patient.name}</p><p className="text-slate-500">{patient.email} {patient.phone && `· ${patient.phone}`}</p></div>
            <div className="space-y-1 rounded-xl bg-slate-50 p-3">
              {line('Allergies', h.allergies.map((a) => `${a.name} (${a.severity})`))}
              {line('Conditions', h.conditions)}
              {line('Surgery', h.surgeries)}
              {line('Family history', h.familyHistory)}
            </div>
            {vitals && <div><p className="mb-2 font-semibold">Vitals on {fmtDate(vitals.date)}</p><VitalsGrid vitals={vitals.vitals} /></div>}
            <div>
              <p className="mb-1 font-semibold">Visits with you</p>
              <ul className="divide-y divide-slate-100">
                {appointments.map((a) => <li key={a._id} className="flex justify-between gap-3 py-2"><span>{fmtDate(a.date)} · {a.reason}</span><Badge value={a.status} /></li>)}
              </ul>
            </div>
            <div>
              <p className="mb-1 font-semibold">Your prescriptions</p>
              {!prescriptions.length && <p className="text-slate-500">None yet</p>}
              <ul className="divide-y divide-slate-100">
                {prescriptions.map((r) => <li key={r._id} className="flex justify-between gap-3 py-2"><span>{fmtDate(r.createdAt)} · {r.items.map((i) => i.name).join(', ')}</span><Badge value={r.status} /></li>)}
              </ul>
            </div>
          </div>
        );
      }}</Load>
    </Modal>
  );
}

export function Patients() {
  const state = useData('/doctor/patients');
  const [query, setQuery] = useState('');
  const [record, setRecord] = useState(null);
  const [prescribe, setPrescribe] = useState(null);
  return (
    <>
      <PageHeader title="Patients" subtitle="People who have booked an appointment with you.">
        <SearchBox value={query} onChange={setQuery} placeholder="Search patients" />
      </PageHeader>
      <Load state={state}>{({ patients }) => (
        <Table rows={patients.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(query.toLowerCase()))} empty="No patients found" columns={[
          { header: 'Name', cell: (p) => <span className="font-semibold">{p.name}</span> },
          { header: 'Email', cell: (p) => p.email },
          { header: 'Phone', cell: (p) => p.phone || '—' },
          { header: 'Actions', right: true, cell: (p) => (
            <div className="flex flex-wrap justify-end gap-2">
              <Button small variant="secondary" onClick={() => setRecord(p._id)}>View record</Button>
              <Button small onClick={() => setPrescribe(p._id)}>Prescribe</Button>
            </div>
          ) },
        ]} />
      )}</Load>
      {record && <PatientRecord id={record} onClose={() => setRecord(null)} />}
      {prescribe && <PrescriptionForm patientId={prescribe} onClose={() => setPrescribe(null)} onDone={() => setPrescribe(null)} />}
    </>
  );
}

export function Prescriptions() {
  const state = useData('/doctor/prescriptions');
  const toast = useToast();
  const [run] = useAction();
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [record, setRecord] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  const answer = async (r, approve) => {
    await run(() => api(`/doctor/prescriptions/${r._id}/refill`, { method: 'POST', body: { approve } }), approve ? 'Refill approved' : 'Refill declined');
    state.reload();
  };

  return (
    <>
      <PageHeader title="Prescriptions" subtitle="Prescriptions you have written.">
        <Button onClick={() => setCreating(true)}><FilePlus2 size={16} />New prescription</Button>
      </PageHeader>
      <Load state={state}>{({ prescriptions }) => {
        const matches = (r, t) => t === 'all' || (t === 'refill' ? r.refillStatus === 'requested' : r.status === t);
        const list = prescriptions.filter((r) => matches(r, tab) && `${r.patient.name} ${r.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
        const tabs = [['all', 'All'], ['refill', 'Refill requests'], ['pending', 'Pending'], ['sent', 'At pharmacy'], ['filled', 'Filled'], ['cancelled', 'Cancelled']];
        return (
          <>
            <div className="mb-3"><SearchBox value={query} onChange={setQuery} placeholder="Search patient or medicine" /></div>
            <Tabs value={tab} onChange={setTab} tabs={tabs.map(([value, label]) => ({ value, label, count: prescriptions.filter((r) => matches(r, value)).length }))} />
            <Table rows={list} empty="No prescriptions here" columns={[
              { header: 'Patient', cell: (r) => <><button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setRecord(r.patient._id)}>{r.patient.name}</button><span className="block text-xs text-slate-500">{r.code} · {fmtDate(r.createdAt)}</span></> },
              { header: 'Medicines', cell: (r) => r.items.map((i) => <span key={i.medicine} className="block">{i.name} × {i.quantity}<span className="text-slate-500"> · {i.frequency}</span></span>) },
              { header: 'Status', cell: (r) => <div className="flex flex-wrap justify-end gap-1 md:justify-start"><Badge value={r.status} />{r.refillStatus !== 'none' && <Badge value={r.refillStatus}>Refill {r.refillStatus}</Badge>}</div> },
              { header: 'Actions', right: true, cell: (r) => (
                <div className="flex flex-wrap justify-end gap-2">
                  {r.refillStatus === 'requested' && <><Button small onClick={() => answer(r, true)}>Approve</Button><Button small variant="secondary" onClick={() => answer(r, false)}>Decline</Button></>}
                  {r.status === 'pending' && <Button small variant="danger" onClick={() => setCancelling(r)}>Cancel</Button>}
                </div>
              ) },
            ]} />
          </>
        );
      }}</Load>
      {creating && <PrescriptionForm onClose={() => setCreating(false)} onDone={() => { setCreating(false); state.reload(); }} />}
      {record && <PatientRecord id={record} onClose={() => setRecord(null)} />}
      {cancelling && (
        <Confirm title="Cancel prescription?" message={`${cancelling.code} for ${cancelling.patient.name} can no longer be used.`} confirmLabel="Cancel prescription"
          onClose={() => setCancelling(null)}
          onConfirm={async () => { await api(`/doctor/prescriptions/${cancelling._id}/cancel`, { method: 'POST' }); toast('Prescription cancelled'); state.reload(); }} />
      )}
    </>
  );
}
