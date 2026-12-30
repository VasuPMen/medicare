import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Pill, RefreshCw, Users } from 'lucide-react';
import { api, fmtDate, fmtTime, today, query as qs } from '../api';
import { useAuth } from '../auth';
import { Button, buttonClass, Badge, Confirm, Load, PageHeader, SearchBox, Stat, Table, Tabs, useAction, useData, useToast, Pager, useDebounced } from '../ui';

const patientLink = (patientId) => `/doctor-dashboard/patients/${patientId}`;
const visitLink = (visitId) => `/doctor-dashboard/appointments/${visitId}`;

/** Start, No-show and Cancel for one appointment; used by both appointment lists. */
function VisitActions({ visit: a, onNoShow, onCancel }) {
  const open = a.status === 'scheduled';
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {(open || a.status === 'completed') && <Link to={visitLink(a._id)} className={buttonClass(open ? 'primary' : 'secondary', true)}>{open ? 'Start' : 'View visit'}</Link>}
      {open && a.date <= today() && <Button small variant="secondary" onClick={() => onNoShow(a)}>No-show</Button>}
      {open && <Button small variant="danger" onClick={() => onCancel(a)}>Cancel</Button>}
    </div>
  );
}

/** Actions plus the cancel dialog, shared by the overview and the appointments page. */
function useVisitActions(reload) {
  const toast = useToast();
  const [run] = useAction();
  const [cancelling, setCancelling] = useState(null);
  const noShow = async (a) => {
    await run(() => api(`/doctor/appointments/${a._id}`, { method: 'PATCH', body: { status: 'no-show' } }), 'Marked as no-show');
    reload();
  };
  const column = { header: 'Actions', right: true, cell: (a) => <VisitActions visit={a} onNoShow={noShow} onCancel={setCancelling} /> };
  const dialog = cancelling && (
    <Confirm title="Cancel appointment?" message={`${cancelling.patient.name}, ${fmtDate(cancelling.date)} at ${fmtTime(cancelling.time)}. The patient is notified.`} reason confirmLabel="Cancel appointment"
      onClose={() => setCancelling(null)}
      onConfirm={async (reason) => { await api(`/doctor/appointments/${cancelling._id}`, { method: 'PATCH', body: { status: 'cancelled', cancelReason: reason } }); toast('Appointment cancelled'); reload(); }} />
  );
  return [column, dialog];
}

export function Overview() {
  const { user } = useAuth();
  const state = useData('/doctor/overview');
  const [tab, setTab] = useState('today');
  const [actions, dialog] = useVisitActions(state.reload);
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
              <Stat label="Refill requests" value={d.refillRequests.length} icon={RefreshCw} tone="amber" />
            </div>
            {d.refillRequests.length > 0 && (
              <section className="card p-4">
                <h2 className="font-semibold">Waiting for your answer</h2>
                <ul className="mt-2 divide-y divide-slate-100">
                  {d.refillRequests.map((r) => (
                    <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span><b>{r.patient.name}</b> asked to refill {r.items.map((i) => i.name).join(', ')}</span>
                      <Link to={patientLink(r.patient._id)} className={buttonClass('secondary', true)}>Review</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div>
              <Tabs value={tab} onChange={setTab} tabs={[{ value: 'today', label: "Today's schedule", count: d.today.length }, { value: 'upcoming', label: 'Upcoming', count: d.upcoming.length }]} />
              <Table rows={list} empty={tab === 'today' ? 'No visits today' : 'No upcoming visits'} columns={[
                { header: 'Patient', cell: (a) => <span className="font-semibold">{a.patient.name}</span> },
                { header: 'When', cell: (a) => `${fmtDate(a.date)}, ${fmtTime(a.time)}` },
                { header: 'Reason', cell: (a) => a.reason },
                { header: 'Status', cell: (a) => <Badge value={a.status} /> },
                actions,
              ]} />
              <Link to="/doctor-dashboard/appointments" className={`${buttonClass('secondary', true)} mt-3`}>Manage appointments</Link>
            </div>
          </div>
        );
      }}</Load>
      {dialog}
    </>
  );
}

export function Appointments() {
  const [tab, setTab] = useState('scheduled');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/doctor/appointments${qs({ status: tab, q, page })}`, { keep: true });
  const [actions, dialog] = useVisitActions(state.reload);

  return (
    <>
      <PageHeader title="Appointments" subtitle="Only visits booked with you." />
      <Load state={state}>{({ appointments, counts }) => {
        return (
          <>
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={['scheduled', 'completed', 'cancelled', 'no-show'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: counts[s] || 0 }))} />
              <div className="mb-4 w-full md:w-64"><SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Search patient" /></div>
            </div>
            <Table rows={appointments} empty="No appointments here" columns={[
              { header: 'Patient', cell: (a) => <><span className="font-semibold">{a.patient.name}</span><span className="block text-xs text-slate-500">{a.patient.phone}</span></> },
              { header: 'When', cell: (a) => <>{fmtDate(a.date)}<span className="block text-xs text-slate-500">{fmtTime(a.time)} · {a.mode}</span></> },
              { header: 'Reason', cell: (a) => <span className="inline-block max-w-xs">{a.cancelReason || a.reason}</span> },
              actions,
            ]} />
            <Pager data={state.data} onPage={setPage} />
          </>
        );
      }}</Load>
      {dialog}
    </>
  );
}

export function Patients() {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/doctor/patients${qs({ q, page })}`, { keep: true });
  return (
    <>
      <PageHeader title="Patients" subtitle="People who have booked an appointment with you.">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Search patients" />
      </PageHeader>
      <Load state={state}>{({ patients }) => (
        <><Table rows={patients} empty="No patients found" columns={[
          { header: 'Name', cell: (p) => <Link to={patientLink(p._id)} className="font-semibold text-brand-700 hover:underline">{p.name}</Link> },
          { header: 'Email', cell: (p) => p.email },
          { header: 'Phone', cell: (p) => p.phone || '—' },
          { header: 'Actions', right: true, cell: (p) => (
            <Link to={patientLink(p._id)} className={buttonClass('primary', true)}>Open patient</Link>
          ) },
        ]} />
        <Pager data={state.data} onPage={setPage} /></>
      )}</Load>
    </>
  );
}
