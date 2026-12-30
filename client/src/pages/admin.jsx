import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarDays, IndianRupee, Pill, Plus, ShoppingBag, Store, Stethoscope, UserRound, Pencil, Trash2 } from 'lucide-react';
import { toPaise, api, fmtDate, fmtDateTime, fmtTime, money, query as qs } from '../api';
import { Badge, BarChart, Button, buttonClass, Card, Confirm, Empty, Form, Input, Load, Modal, PageHeader, SearchBox, Select, Stat, Submit, Table, Tabs, useData, useToast, Pager, useDebounced } from '../ui';

export function Overview() {
  const state = useData('/admin/overview');
  return (
    <>
      <PageHeader title="Admin overview" subtitle="Everything happening on the platform." />
      <Load state={state}>{(d) => (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Patients" value={d.counts.patient || 0} icon={UserRound} />
            <Stat label="Doctors" value={d.counts.doctor || 0} icon={Stethoscope} tone="blue" />
            <Stat label="Pharmacies" value={d.counts.pharmacy || 0} icon={Store} tone="violet" />
            <Stat label="Scheduled visits" value={d.appointments} icon={CalendarDays} />
            <Stat label="Open orders" value={d.orders} icon={ShoppingBag} tone="blue" />
            <Stat label="Prescriptions" value={d.prescriptions} icon={Pill} tone="violet" />
            <Stat label="Total sales" value={money(d.revenue)} icon={IndianRupee} tone="green" />
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Card title="Accounts">
              <p className="mb-4 text-sm text-slate-600">Add or remove patients, doctors and pharmacies.</p>
              <Link to="/admin/users" className={buttonClass('primary')}>Manage accounts</Link>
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
    </>
  );
}

/** Adds an account, or edits one when `user` is given. */
function AccountForm({ user: u, initialRole, onClose, onDone }) {
  const toast = useToast();
  const settings = useData('/settings');
  const [role, setRole] = useState(u?.role || initialRole);
  return (
    <Modal title={u ? `Edit ${u.role}` : 'Add an account'} onClose={onClose} wide>
      <Form onSubmit={async (d) => {
        const body = { ...d, ...(role === 'doctor' && { fee: toPaise(d.fee || 0) }) };
        if (u) await api(`/admin/users/${u.id}`, { method: 'PUT', body });
        else await api('/admin/users', { method: 'POST', body: { ...body, role } });
        toast(u ? 'Account saved' : 'Account created');
        onDone();
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
        {!u && (
          <Select className="sm:col-span-2" label="Account type" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="patient">Patient</option><option value="doctor">Doctor</option><option value="pharmacy">Pharmacy</option><option value="lab">Laboratory</option>
          </Select>
        )}
        <Input label={['pharmacy', 'lab'].includes(role) ? 'Contact person' : 'Full name'} name="name" required maxLength={80} defaultValue={u?.name} />
        {role === 'pharmacy' && <Input label="Pharmacy name" name="pharmacyName" required maxLength={100} defaultValue={u?.pharmacyName} />}
        {role === 'lab' && <Input label="Laboratory name" name="labName" required maxLength={100} defaultValue={u?.labName} />}
        <Input label="Email" name="email" type="email" required autoComplete="off" defaultValue={u?.email} />
        <Input label="Phone" name="phone" type="tel" maxLength={20} defaultValue={u?.phone} />
        {role === 'doctor' && (
          <Select key={settings.data ? 'ready' : 'loading'} label="Specialization" name="specialization" required defaultValue={u?.specialization || ''}>
            <option value="">Select a specialization</option>
            {settings.data?.settings.specialties.map((s) => <option key={s}>{s}</option>)}
          </Select>
        )}
        {role === 'lab' && <Input className="sm:col-span-2" label="Laboratory address" name="address" required maxLength={250} defaultValue={u?.address} />}
        {role === 'pharmacy' && <Input className="sm:col-span-2" label="Pharmacy address" name="address" required maxLength={250} defaultValue={u?.address} />}
        {role === 'patient' && u && <Input className="sm:col-span-2" label="Address" name="address" maxLength={250} defaultValue={u.address} />}
        {role !== 'patient' && <Input label="Licence number" name="licenseNumber" required maxLength={60} defaultValue={u?.licenseNumber} />}
        {role === 'doctor' && <Input label="Consultation fee (₹)" name="fee" type="number" min="0" max="100000" step="0.01" defaultValue={u?.fee ? u.fee / 100 : ''} hint="Leave empty for no fee." />}
        {!u && <Input label="Temporary password" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password"
          hint="At least 8 characters with a letter and a number. Share it privately; they can change it in Settings." />}
        </div>
        <Submit className="w-full">{u ? 'Save changes' : 'Create account'}</Submit>
      </Form>
    </Modal>
  );
}

export function Users() {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [action, setAction] = useState(null); // { user, verb }
  const toast = useToast();
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/admin/users${qs({ q, role, status, page })}`, { keep: true });
  const messages = {
    Suspend: 'They are signed out, and their open appointments and orders are cancelled. You can reactivate them later.',
    Reactivate: 'They will be able to use MediCare again.',
    Remove: 'This cannot be undone. They can no longer sign in, and their open appointments and orders are cancelled. Past records are kept.',
  };
  async function apply() {
    const { user, verb } = action;
    if (verb === 'Remove') await api(`/admin/users/${user.id}`, { method: 'DELETE' });
    else await api(`/admin/users/${user.id}/status`, { method: 'POST', body: { status: verb === 'Suspend' ? 'suspended' : 'active' } });
    toast(verb === 'Remove' ? 'Account removed' : 'Account updated');
    state.reload();
  }
  return (
    <>
      <PageHeader title="Users" subtitle="Add, edit, suspend and remove accounts.">
        <Button onClick={() => setAdding(true)}><Plus size={16} />Add account</Button>
      </PageHeader>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Search name or email" />
        <select className="control sm:w-44" aria-label="Role" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
          <option value="">All roles</option><option value="patient">Patients</option><option value="doctor">Doctors</option><option value="pharmacy">Pharmacies</option><option value="lab">Laboratories</option><option value="admin">Admins</option>
        </select>
        <select className="control sm:w-44" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option>
        </select>
      </div>
      <Load state={state}>{({ users }) => (
        <Table rows={users} empty="No users match" columns={[
          { header: 'User', cell: (u) => <><span className="font-semibold">{u.pharmacyName || u.labName || u.name}</span><span className="block text-xs break-all text-slate-500">{u.email}</span></> },
          { header: 'Role', cell: (u) => <><span className="capitalize">{u.role}</span>{u.licenseNumber && <span className="block text-xs text-slate-500">Licence {u.licenseNumber}</span>}</> },
          { header: 'Joined', cell: (u) => fmtDate(u.createdAt) },
          { header: 'Status', cell: (u) => <Badge value={u.status} /> },
          { header: 'Actions', right: true, cell: (u) => u.role !== 'admin' && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button small variant="secondary" onClick={() => setEditing(u)}>Edit</Button>
              {u.status === 'active'
                ? <Button small variant="secondary" onClick={() => setAction({ user: u, verb: 'Suspend' })}>Suspend</Button>
                : <Button small variant="secondary" onClick={() => setAction({ user: u, verb: 'Reactivate' })}>Reactivate</Button>}
              <Button small variant="danger" onClick={() => setAction({ user: u, verb: 'Remove' })}>Remove</Button>
            </div>
          ) },
        ]} />
      )}</Load>
      <Pager data={state.data} onPage={setPage} />
      {adding && <AccountForm initialRole={role && role !== 'admin' ? role : 'doctor'} onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(); }} />}
      {editing && <AccountForm user={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); state.reload(); }} />}
      {action && (
        <Confirm title={`${action.verb} ${action.user.pharmacyName || action.user.labName || action.user.name}?`} confirmLabel={action.verb} message={messages[action.verb]}
          onClose={() => setAction(null)} onConfirm={apply} />
      )}
    </>
  );
}

export function Specialties() {
  const toast = useToast();
  const state = useData('/admin/specialties');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null); // a specialty, or {} for a new one
  const [removing, setRemoving] = useState(null);
  const words = search.trim().toLowerCase();

  return (
    <>
      <PageHeader title="Specialties" subtitle="The list you choose from when adding a doctor.">
        <Button onClick={() => setEditing({})}><Plus size={16} />Add specialty</Button>
      </PageHeader>
      <Load state={state}>{({ specialties }) => {
        const shown = specialties.filter((x) => x.name.toLowerCase().includes(words));
        return (
          <>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <SearchBox value={search} onChange={setSearch} placeholder="Search specialties" />
              <p className="text-sm text-slate-500 sm:ml-auto">{specialties.length} specialties · {specialties.reduce((sum, x) => sum + x.doctors, 0)} doctors</p>
            </div>
            {!shown.length ? <Empty title="No specialty matches" /> : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((x) => (
                  <li key={x.name} className="card flex items-center gap-3 p-4 transition hover:border-brand-500 hover:shadow-md">
                    <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-lg font-bold text-brand-800 uppercase">{x.name[0]}</span>
                    <div className="mr-auto min-w-0">
                      <p className="font-semibold break-words">{x.name}</p>
                      <p className="text-xs text-slate-500">{x.doctors === 0 ? 'No doctors yet' : `${x.doctors} ${x.doctors === 1 ? 'doctor' : 'doctors'}`}</p>
                    </div>
                    <button type="button" className="rounded-lg p-2.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700" aria-label={`Rename ${x.name}`} title="Rename" onClick={() => setEditing(x)}><Pencil size={17} /></button>
                    <button type="button" className="rounded-lg p-2.5 text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                      aria-label={`Remove ${x.name}`} title={x.doctors ? 'In use by a doctor, so it cannot be removed' : 'Remove'} disabled={x.doctors > 0} onClick={() => setRemoving(x)}><Trash2 size={17} /></button>
                  </li>
                ))}
              </ul>
            )}
          </>
        );
      }}</Load>
      {editing && (
        <Modal title={editing.name ? 'Rename specialty' : 'Add specialty'} onClose={() => setEditing(null)}>
          <Form onSubmit={async (d) => {
            if (editing.name) await api('/admin/specialties/rename', { method: 'POST', body: { from: editing.name, to: d.name } });
            else await api('/admin/specialties', { method: 'POST', body: { name: d.name } });
            toast(editing.name ? 'Specialty renamed' : 'Specialty added');
            setEditing(null);
            await state.reload();
          }}>
            <Input label="Name" name="name" required maxLength={80} defaultValue={editing.name} placeholder="Ophthalmology" autoFocus
              hint={editing.doctors ? 'Doctors with this specialty get the new name.' : undefined} />
            <Submit className="w-full">{editing.name ? 'Save' : 'Add specialty'}</Submit>
          </Form>
        </Modal>
      )}
      {removing && (
        <Confirm title={`Remove ${removing.name}?`} message="It will no longer be offered when adding a doctor." confirmLabel="Remove" onClose={() => setRemoving(null)}
          onConfirm={async () => { await api('/admin/specialties/remove', { method: 'POST', body: { name: removing.name } }); toast('Specialty removed'); await state.reload(); }} />
      )}
    </>
  );
}

export function Appointments() {
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/admin/appointments${qs({ status: tab !== 'all' && tab, q, page })}`, { keep: true });
  const statuses = ['all', 'scheduled', 'completed', 'cancelled', 'no-show'];
  return (
    <>
      <PageHeader title="Appointments" subtitle="View only. Medical details are hidden from administrators.">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Patient or doctor" />
      </PageHeader>
      <Load state={state}>{({ appointments, counts }) => (
        <>
          <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={statuses.map((s) => ({
            value: s,
            label: s[0].toUpperCase() + s.slice(1),
            count: s === 'all' ? Object.values(counts).reduce((a, b) => a + b, 0) : counts[s] || 0,
          }))} />
          <Table rows={appointments} empty="No appointments here" columns={[
            { header: 'Patient', cell: (a) => <span className="font-semibold">{a.patient?.name}</span> },
            { header: 'Doctor', cell: (a) => <>Dr. {a.doctor?.name}<span className="block text-xs text-slate-500">{a.doctor?.specialization}</span></> },
            { header: 'When', cell: (a) => <>{fmtDate(a.date)}<span className="block text-xs text-slate-500">{fmtTime(a.time)}</span></> },
            { header: 'Fee', cell: (a) => (a.bill?.number ? <>{money(a.bill.amount)} <Badge value={a.bill.status} /></> : a.fee ? money(a.fee) : '—') },
            { header: 'Status', cell: (a) => <><Badge value={a.status} />{a.cancelReason && <span className="block text-xs text-slate-500">{a.cancelReason}</span>}</> },
          ]} />
          <Pager data={state.data} onPage={setPage} />
        </>
      )}</Load>
    </>
  );
}

export function Orders() {
  const list = useData('/admin/orders');
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [cancelling, setCancelling] = useState(null);
  const [pharmacy, setPharmacy] = useState(null);
  const q = useDebounced(query.trim());
  const state = useData(pharmacy ? `/admin/orders${qs({ pharmacy: pharmacy._id, status, q, page })}` : null, { keep: true });
  if (!pharmacy) {
    return (
      <>
        <PageHeader title="Orders" subtitle="Choose a pharmacy to see its orders.">
          <SearchBox value={query} onChange={setQuery} placeholder="Search pharmacy" />
        </PageHeader>
        <Load state={list}>{({ pharmacies = [] }) => {
          const shown = pharmacies.filter((p) => `${p.pharmacyName} ${p.address}`.toLowerCase().includes(query.toLowerCase()));
          if (!shown.length) return <Empty icon={Store} title="No pharmacies found" />;
          return (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((p) => (
                <button key={p._id} type="button" onClick={() => { setPharmacy(p); setQuery(''); setPage(1); }}
                  className="card p-5 text-left transition hover:border-brand-500 hover:shadow-md">
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-semibold break-words">{p.pharmacyName}</span>
                    {p.status !== 'active' && <Badge value={p.status} />}
                  </span>
                  <span className="block text-sm break-words text-slate-500">{p.address}</span>
                  <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span><b>{p.orders}</b> {p.orders === 1 ? 'order' : 'orders'}</span>
                    <span><b>{p.open}</b> open</span>
                    <span><b>{money(p.sales)}</b> sales</span>
                  </span>
                </button>
              ))}
            </div>
          );
        }}</Load>
      </>
    );
  }
  return (
    <>
      <Button small variant="ghost" className="mb-2" onClick={() => { setPharmacy(null); setQuery(''); setStatus(''); list.reload(); }}><ArrowLeft size={16} />All pharmacies</Button>
      <PageHeader title={pharmacy.pharmacyName} subtitle="Orders for this pharmacy.">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Order or customer" />
        <select className="control w-auto" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">Any status</option>
          {['placed', 'processing', 'ready', 'in-transit', 'delivered', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </PageHeader>
      <Load state={state}>{({ orders = [] }) => (
        <>
          <Table rows={orders} empty="No orders found" columns={[
            { header: 'Order', cell: (o) => <><span className="font-semibold">{o.number}</span><span className="block text-xs text-slate-500">{fmtDateTime(o.createdAt)} · {o.source}</span></> },
            { header: 'Customer', cell: (o) => o.customerName },
            { header: 'Total', right: true, cell: (o) => <>{money(o.total)}<span className="block text-xs text-slate-500">{o.itemCount} {o.itemCount === 1 ? 'unit' : 'units'}</span></> },
            { header: 'Status', cell: (o) => <div className="flex flex-wrap justify-end gap-1 md:justify-start"><Badge value={o.status} /><Badge value={o.payment} /></div> },
            { header: 'Actions', right: true, cell: (o) => ['placed', 'processing', 'ready'].includes(o.status) && <Button small variant="danger" onClick={() => setCancelling(o)}>Cancel</Button> },
          ]} />
          <Pager data={state.data} onPage={setPage} />
        </>
      )}</Load>
      {cancelling && (
        <Confirm title={`Cancel order ${cancelling.number}?`} message="Reserved stock is returned and both sides are notified." reason confirmLabel="Cancel order" onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { await api(`/admin/orders/${cancelling._id}/cancel`, { method: 'POST', body: { reason } }); toast('Order cancelled'); state.reload(); }} />
      )}
    </>
  );
}

function MedicineForm({ medicine: m, categories, onClose, onDone }) {
  const toast = useToast();
  return (
    <Modal title={m._id ? 'Edit medicine' : 'Add medicine'} onClose={onClose} wide>
      <Form onSubmit={async (d) => {
        const body = { name: d.name, category: d.category, requiresPrescription: d.type === 'prescription', active: !!d.active };
        await api(m._id ? `/admin/medicines/${m._id}` : '/admin/medicines', { method: m._id ? 'PUT' : 'POST', body });
        toast('Medicine saved');
        onDone();
      }}>
        <Input label="Name and strength" name="name" required maxLength={100} defaultValue={m.name} placeholder="Amoxicillin 500mg" />
        <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Category" name="category" required defaultValue={m.category || ''} hint="Use New category on the previous screen to add one.">
          <option value="">Select a category</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <Select label="Type" name="type" required defaultValue={m._id ? (m.requiresPrescription ? 'prescription' : 'otc') : ''}
          hint="Prescription medicines cannot be sold without a valid prescription.">
          <option value="">Select a type</option>
          <option value="prescription">Prescription</option>
          <option value="otc">Over the counter</option>
        </Select>
        </div>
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
  const [addingCategory, setAddingCategory] = useState(false);
  const [category, setCategory] = useState('');
  const toast = useToast();
  return (
    <>
      <PageHeader title="Medicine catalog" subtitle="The shared list used by doctors and pharmacies.">
        <Button variant="secondary" onClick={() => setAddingCategory(true)}><Plus size={16} />New category</Button>
        <Button onClick={() => setEditing({})}><Plus size={16} />Add medicine</Button>
      </PageHeader>
      <Load state={state}>{({ medicines, categories }) => (
        <>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <SearchBox value={query} onChange={setQuery} placeholder="Search medicines" />
        <select className="control sm:w-64" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories ({categories.length})</option>
          {categories.map((c) => <option key={c} value={c}>{c} ({medicines.filter((m) => m.category === c).length})</option>)}
        </select>
        </div>
        <Table rows={medicines.filter((m) => (!category || m.category === category) && `${m.name} ${m.category}`.toLowerCase().includes(query.toLowerCase()))} empty="No medicines found" columns={[
          { header: 'Name', cell: (m) => <span className="font-semibold">{m.name}</span> },
          { header: 'Category', cell: (m) => m.category },
          { header: 'Type', cell: (m) => <Badge tone={m.requiresPrescription ? 'violet' : 'gray'}>{m.requiresPrescription ? 'Prescription' : 'Over the counter'}</Badge> },
          { header: 'Status', cell: (m) => <Badge value={m.active ? 'active' : 'suspended'}>{m.active ? 'Active' : 'Inactive'}</Badge> },
          { header: 'Actions', right: true, cell: (m) => <Button small variant="secondary" onClick={() => setEditing(m)}>Edit</Button> },
        ]} />
        </>
      )}</Load>
      {addingCategory && (
        <Modal title="New category" onClose={() => setAddingCategory(false)}>
          <Form onSubmit={async (d) => {
            await api('/admin/categories', { method: 'POST', body: { name: d.name } });
            toast('Category added');
            setAddingCategory(false);
            state.reload();
          }}>
            <Input label="Category name" name="name" required maxLength={60} placeholder="Antiviral" />
            <Submit className="w-full">Add category</Submit>
          </Form>
        </Modal>
      )}
      {editing && <MedicineForm categories={state.data?.categories || []} medicine={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); state.reload(); }} />}
    </>
  );
}


export function AuditLog() {
  const [page, setPage] = useState(1);
  const state = useData(`/admin/audit${qs({ page })}`, { keep: true });
  return (
    <>
      <PageHeader title="Activity log" subtitle="Actions taken by administrators." />
      <Load state={state}>{({ entries }) => (entries.length ? (
        <>
          <Table rows={entries} columns={[
            { header: 'When', cell: (e) => fmtDateTime(e.createdAt) },
            { header: 'Admin', cell: (e) => e.actor?.name },
            { header: 'Action', cell: (e) => <span className="font-semibold">{e.action}</span> },
            { header: 'Detail', cell: (e) => e.detail },
          ]} />
          <Pager data={state.data} onPage={setPage} />
        </>
      ) : <Empty title="No activity yet" />)}</Load>
    </>
  );
}
