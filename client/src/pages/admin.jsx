import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, IndianRupee, Pill, Plus, ShoppingBag, Store, Stethoscope, UserCheck, UserRound } from 'lucide-react';
import { api, fmtDate, fmtDateTime, fmtTime, money } from '../api';
import { Badge, BarChart, Button, buttonClass, Card, Confirm, Empty, Form, Input, Load, Modal, PageHeader, SearchBox, Select, Stat, Submit, Table, Tabs, Textarea, useData, useToast } from '../ui';

function useUserStatus(reload) {
  const toast = useToast();
  const [pending, setPending] = useState(null); // { user, status, verb }
  const dialog = pending && (
    <Confirm title={`${pending.verb} ${pending.user.name}?`} confirmLabel={pending.verb} onClose={() => setPending(null)}
      message={pending.status === 'suspended' ? 'They are signed out, and their open appointments and orders are cancelled.' : 'They will be able to use MediCare.'}
      onConfirm={async () => {
        await api(`/admin/users/${pending.user.id}/status`, { method: 'POST', body: { status: pending.status } });
        toast('Account updated');
        reload();
      }} />
  );
  return [setPending, dialog];
}

export function Overview() {
  const state = useData('/admin/overview');
  const [ask, dialog] = useUserStatus(state.reload);
  return (
    <>
      <PageHeader title="Admin overview" subtitle="Everything happening on the platform." />
      <Load state={state}>{(d) => (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Patients" value={d.counts.patient || 0} icon={UserRound} />
            <Stat label="Doctors" value={d.counts.doctor || 0} icon={Stethoscope} tone="blue" />
            <Stat label="Pharmacies" value={d.counts.pharmacy || 0} icon={Store} tone="violet" />
            <Stat label="Pending approvals" value={d.pending.length} icon={UserCheck} tone="amber" />
            <Stat label="Scheduled visits" value={d.appointments} icon={CalendarDays} />
            <Stat label="Open orders" value={d.orders} icon={ShoppingBag} tone="blue" />
            <Stat label="Prescriptions" value={d.prescriptions} icon={Pill} tone="violet" />
            <Stat label="Total sales" value={money(d.revenue)} icon={IndianRupee} tone="green" />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Card title="Waiting for approval">
              {!d.pending.length ? <p className="text-sm text-slate-500">Nothing to review.</p> : (
                <ul className="divide-y divide-slate-100">
                  {d.pending.map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{u.pharmacyName || u.name}</p>
                        <p className="text-sm break-words text-slate-500">{u.role} · {u.specialization || u.address} · Licence {u.licenseNumber}</p>
                      </div>
                      <div className="flex gap-2">
                        <Button small onClick={() => ask({ user: u, status: 'active', verb: 'Approve' })}>Approve</Button>
                        <Button small variant="danger" onClick={() => ask({ user: u, status: 'suspended', verb: 'Reject' })}>Reject</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Recent admin activity" action={<Link to="/admin/audit" className={buttonClass('ghost', true)}>View all</Link>}>
              {!d.activity.length ? <p className="text-sm text-slate-500">No activity yet.</p> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {d.activity.map((a) => <li key={a._id} className="py-2"><b>{a.action}</b> · {a.detail}<span className="block text-xs text-slate-400">{fmtDateTime(a.createdAt)}</span></li>)}
                </ul>
              )}
            </Card>
          </div>
          <Card title="Sales, last 14 days"><BarChart label="Sales over the last 14 days" format={money} data={d.days.map((x) => ({ label: fmtDate(x.date), value: x.revenue }))} /></Card>
        </div>
      )}</Load>
      {dialog}
    </>
  );
}

export function Users() {
  const [params] = useSearchParams();
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState(params.get('status') || '');
  const search = new URLSearchParams(Object.entries({ q: query.trim(), role, status }).filter(([, v]) => v));
  const state = useData(`/admin/users?${search}`);
  const [ask, dialog] = useUserStatus(state.reload);
  return (
    <>
      <PageHeader title="Users" subtitle="Approve, suspend and reactivate accounts." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or email" />
        <select className="control sm:w-44" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option><option value="patient">Patients</option><option value="doctor">Doctors</option><option value="pharmacy">Pharmacies</option><option value="admin">Admins</option>
        </select>
        <select className="control sm:w-44" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option><option value="active">Active</option><option value="pending">Pending</option><option value="suspended">Suspended</option>
        </select>
      </div>
      <Load state={state}>{({ users }) => (
        <Table rows={users} empty="No users match" columns={[
          { header: 'User', cell: (u) => <><span className="font-semibold">{u.pharmacyName || u.name}</span><span className="block text-xs break-all text-slate-500">{u.email}</span></> },
          { header: 'Role', cell: (u) => <><span className="capitalize">{u.role}</span>{u.licenseNumber && <span className="block text-xs text-slate-500">Licence {u.licenseNumber}</span>}</> },
          { header: 'Joined', cell: (u) => fmtDate(u.createdAt) },
          { header: 'Status', cell: (u) => <Badge value={u.status} /> },
          { header: 'Actions', right: true, cell: (u) => u.role !== 'admin' && (
            <div className="flex flex-wrap justify-end gap-2">
              {u.status === 'pending' && <><Button small onClick={() => ask({ user: u, status: 'active', verb: 'Approve' })}>Approve</Button><Button small variant="danger" onClick={() => ask({ user: u, status: 'suspended', verb: 'Reject' })}>Reject</Button></>}
              {u.status === 'active' && <Button small variant="danger" onClick={() => ask({ user: u, status: 'suspended', verb: 'Suspend' })}>Suspend</Button>}
              {u.status === 'suspended' && <Button small variant="secondary" onClick={() => ask({ user: u, status: 'active', verb: 'Reactivate' })}>Reactivate</Button>}
            </div>
          ) },
        ]} />
      )}</Load>
      {dialog}
    </>
  );
}

export function Appointments() {
  const state = useData('/admin/appointments');
  const toast = useToast();
  const [tab, setTab] = useState('scheduled');
  const [query, setQuery] = useState('');
  const [cancelling, setCancelling] = useState(null);
  return (
    <>
      <PageHeader title="Appointments" subtitle="Medical details are hidden from administrators.">
        <SearchBox value={query} onChange={setQuery} placeholder="Patient or doctor" />
      </PageHeader>
      <Load state={state}>{({ appointments }) => (
        <>
          <Tabs value={tab} onChange={setTab} tabs={['scheduled', 'completed', 'cancelled', 'no-show'].map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: appointments.filter((a) => a.status === s).length }))} />
          <Table rows={appointments.filter((a) => a.status === tab && `${a.patient?.name} ${a.doctor?.name}`.toLowerCase().includes(query.toLowerCase()))} empty="No appointments here" columns={[
            { header: 'Patient', cell: (a) => <span className="font-semibold">{a.patient?.name}</span> },
            { header: 'Doctor', cell: (a) => <>Dr. {a.doctor?.name}<span className="block text-xs text-slate-500">{a.doctor?.specialization}</span></> },
            { header: 'When', cell: (a) => <>{fmtDate(a.date)}<span className="block text-xs text-slate-500">{fmtTime(a.time)}</span></> },
            { header: 'Status', cell: (a) => <><Badge value={a.status} />{a.cancelReason && <span className="block text-xs text-slate-500">{a.cancelReason}</span>}</> },
            { header: 'Actions', right: true, cell: (a) => a.status === 'scheduled' && <Button small variant="danger" onClick={() => setCancelling(a)}>Cancel</Button> },
          ]} />
        </>
      )}</Load>
      {cancelling && (
        <Confirm title="Cancel appointment?" message="Both the patient and the doctor are notified." reason confirmLabel="Cancel appointment" onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { await api(`/admin/appointments/${cancelling._id}/cancel`, { method: 'POST', body: { reason } }); toast('Appointment cancelled'); state.reload(); }} />
      )}
    </>
  );
}

export function Orders() {
  const state = useData('/admin/orders');
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [cancelling, setCancelling] = useState(null);
  return (
    <>
      <PageHeader title="Orders" subtitle="Orders across all pharmacies.">
        <SearchBox value={query} onChange={setQuery} placeholder="Order, customer or pharmacy" />
        <select className="control w-auto" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {['placed', 'processing', 'ready', 'in-transit', 'delivered', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </PageHeader>
      <Load state={state}>{({ orders }) => (
        <Table rows={orders.filter((o) => (!status || o.status === status) && `${o.number} ${o.customerName} ${o.pharmacy?.pharmacyName}`.toLowerCase().includes(query.toLowerCase()))} empty="No orders found" columns={[
          { header: 'Order', cell: (o) => <><span className="font-semibold">{o.number}</span><span className="block text-xs text-slate-500">{fmtDateTime(o.createdAt)} · {o.source}</span></> },
          { header: 'Customer', cell: (o) => o.customerName },
          { header: 'Pharmacy', cell: (o) => o.pharmacy?.pharmacyName },
          { header: 'Total', right: true, cell: (o) => <>{money(o.total)}<span className="block text-xs text-slate-500">{o.itemCount} {o.itemCount === 1 ? 'unit' : 'units'}</span></> },
          { header: 'Status', cell: (o) => <div className="flex flex-wrap justify-end gap-1 md:justify-start"><Badge value={o.status} /><Badge value={o.payment} /></div> },
          { header: 'Actions', right: true, cell: (o) => ['placed', 'processing', 'ready'].includes(o.status) && <Button small variant="danger" onClick={() => setCancelling(o)}>Cancel</Button> },
        ]} />
      )}</Load>
      {cancelling && (
        <Confirm title={`Cancel order ${cancelling.number}?`} message="Reserved stock is returned and both sides are notified." reason confirmLabel="Cancel order" onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { await api(`/admin/orders/${cancelling._id}/cancel`, { method: 'POST', body: { reason } }); toast('Order cancelled'); state.reload(); }} />
      )}
    </>
  );
}

function MedicineForm({ medicine: m, onClose, onDone }) {
  const toast = useToast();
  return (
    <Modal title={m._id ? 'Edit medicine' : 'Add medicine'} onClose={onClose}>
      <Form onSubmit={async (d) => {
        const body = { name: d.name, category: d.category, requiresPrescription: !!d.requiresPrescription, active: !!d.active };
        await api(m._id ? `/admin/medicines/${m._id}` : '/admin/medicines', { method: m._id ? 'PUT' : 'POST', body });
        toast('Medicine saved');
        onDone();
      }}>
        <Input label="Name and strength" name="name" required maxLength={100} defaultValue={m.name} placeholder="Amoxicillin 500mg" />
        <Input label="Category" name="category" required maxLength={60} defaultValue={m.category} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="requiresPrescription" className="size-4 accent-teal-700" defaultChecked={m.requiresPrescription ?? true} />Requires a prescription</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" className="size-4 accent-teal-700" defaultChecked={m.active ?? true} />Available for new prescriptions and stock</label>
        <Submit className="w-full">Save medicine</Submit>
      </Form>
    </Modal>
  );
}

export function Medicines() {
  const state = useData('/admin/medicines');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  return (
    <>
      <PageHeader title="Medicine catalog" subtitle="The shared list used by doctors and pharmacies.">
        <SearchBox value={query} onChange={setQuery} placeholder="Search medicines" />
        <Button onClick={() => setEditing({})}><Plus size={16} />Add medicine</Button>
      </PageHeader>
      <Load state={state}>{({ medicines }) => (
        <Table rows={medicines.filter((m) => `${m.name} ${m.category}`.toLowerCase().includes(query.toLowerCase()))} empty="No medicines found" columns={[
          { header: 'Name', cell: (m) => <span className="font-semibold">{m.name}</span> },
          { header: 'Category', cell: (m) => m.category },
          { header: 'Type', cell: (m) => <Badge tone={m.requiresPrescription ? 'violet' : 'gray'}>{m.requiresPrescription ? 'Prescription' : 'Over the counter'}</Badge> },
          { header: 'Status', cell: (m) => <Badge value={m.active ? 'active' : 'suspended'}>{m.active ? 'Active' : 'Inactive'}</Badge> },
          { header: 'Actions', right: true, cell: (m) => <Button small variant="secondary" onClick={() => setEditing(m)}>Edit</Button> },
        ]} />
      )}</Load>
      {editing && <MedicineForm medicine={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); state.reload(); }} />}
    </>
  );
}

export function PlatformSettings() {
  const state = useData('/settings');
  const toast = useToast();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Platform settings" subtitle="Rules that apply to everyone." />
      <Load state={state}>{({ settings: s }) => (
        <Card>
          <Form onSubmit={async (d) => {
            const body = {
              taxRate: Number(d.taxRate), slotMinutes: Number(d.slotMinutes), cancelCutoffHours: Number(d.cancelCutoffHours),
              prescriptionValidDays: Number(d.prescriptionValidDays), specialties: d.specialties.split('\n').map((x) => x.trim()).filter(Boolean),
            };
            await api('/admin/settings', { method: 'PUT', body });
            toast('Settings saved');
            state.reload();
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Tax rate (%)" name="taxRate" type="number" min={0} max={50} step="0.01" required defaultValue={s.taxRate} />
              <Select label="Appointment length" name="slotMinutes" defaultValue={s.slotMinutes}>{[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select>
              <Input label="Cancellation notice (hours)" name="cancelCutoffHours" type="number" min={0} max={72} required defaultValue={s.cancelCutoffHours} />
              <Input label="Prescription validity (days)" name="prescriptionValidDays" type="number" min={1} max={365} required defaultValue={s.prescriptionValidDays} />
            </div>
            <Textarea label="Specialties" name="specialties" rows={8} hint="One per line. Offered when doctors register." defaultValue={s.specialties.join('\n')} />
            <Submit>Save settings</Submit>
          </Form>
        </Card>
      )}</Load>
    </div>
  );
}

export function AuditLog() {
  const state = useData('/admin/audit');
  return (
    <>
      <PageHeader title="Activity log" subtitle="Actions taken by administrators." />
      <Load state={state}>{({ entries }) => (entries.length ? (
        <Table rows={entries} columns={[
          { header: 'When', cell: (e) => fmtDateTime(e.createdAt) },
          { header: 'Admin', cell: (e) => e.actor?.name },
          { header: 'Action', cell: (e) => <span className="font-semibold">{e.action}</span> },
          { header: 'Detail', cell: (e) => e.detail },
        ]} />
      ) : <Empty title="No activity yet" />)}</Load>
    </>
  );
}
