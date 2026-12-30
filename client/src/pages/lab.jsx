// Lab tests: the doctor orders, the patient chooses a laboratory, the laboratory returns the result.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Download, FlaskConical, Upload, Wallet, X } from 'lucide-react';
import { api, downloadFile, fmtDate, money, query as qs, toPaise, uploadFile } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, buttonClass, Confirm, Empty, Form, Input, Load, Modal, PageHeader, Pager, SearchBox, SearchSelect, Select, Submit, Tabs, Textarea, useAction, useData, useDebounced, useToast } from '../ui';

const names = (order) => order.tests.map((t) => t.name).join(', ');
const PAYMENT = { unpaid: 'Not paid', paid: 'Paid', 'refund-due': 'Refund due' };
const MAX_BYTES = 5 * 1024 * 1024;

function Files({ files }) {
  const toast = useToast();
  return files.length > 0 && (
    <div className="mt-3 flex flex-wrap gap-2">
      {files.map((f) => (
        <Button key={f._id} small variant="secondary" onClick={() => downloadFile(`/reports/${f._id}/file`, `${f.title}.${f.extension}`).catch((e) => toast(e.message, 'error'))}>
          <Download size={14} />{f.title}
        </Button>
      ))}
    </div>
  );
}

/** A stand-in for a payment gateway: nothing is charged and no card details are asked for. */
export function DemoPayment({ title, amount, path, onClose, onPaid }) {
  const toast = useToast();
  return (
    <Modal title="Pay online" onClose={onClose}>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"><b>Demo payment.</b> No money is taken. It only marks the bill as paid.</p>
      <p className="mt-3 text-sm text-slate-500">{title}</p>
      <p className="mb-3 text-3xl font-extrabold">{money(amount)}</p>
      <Form onSubmit={async (d) => {
        await api(path, { method: 'POST', body: { method: d.method } });
        toast('Marked as paid (demo)');
        await onPaid();
        onClose();
      }}>
        <Select label="Pay with" name="method"><option value="upi">UPI</option><option value="card">Card</option></Select>
        <Submit className="w-full">Pay {money(amount)}</Submit>
      </Form>
    </Modal>
  );
}

/** Choose tests from the catalog; the parent keeps the list of chosen ids. */
export function TestPicker({ chosen, setChosen }) {
  const state = useData('/lab-tests');
  const [picks, setPicks] = useState(0); // a new key empties the search box after each pick
  const tests = state.data?.tests ?? [];
  return (
    <>
      <SearchSelect key={picks} label="Add a test" name="testSearch" placeholder="Search tests"
        options={tests.filter((t) => !chosen.includes(t._id)).map((t) => ({ value: t._id, label: t.name, hint: money(t.price) }))}
        onChange={(id) => { if (id) { setChosen([...chosen, id]); setPicks(picks + 1); } }} />
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((id) => (
            <li key={id} className="flex items-center gap-1 rounded-full bg-brand-50 py-1 pr-1 pl-3 text-sm text-brand-900">
              {tests.find((t) => t._id === id)?.name}
              <button type="button" className="rounded-full p-1 hover:bg-brand-100" aria-label={`Remove ${tests.find((t) => t._id === id)?.name}`} onClick={() => setChosen(chosen.filter((x) => x !== id))}><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The doctor's view of one patient's test orders. */
export function DoctorTests({ patientId }) {
  const { user } = useAuth();
  const toast = useToast();
  const state = useData(`/doctor/patients/${patientId}/lab-orders`);
  const [ordering, setOrdering] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [run, busy] = useAction();
  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto flex items-center gap-2 font-semibold"><FlaskConical size={18} className="text-brand-700" />Lab tests</h3>
        <Button small onClick={() => { setChosen([]); setOrdering(true); }}>Order tests</Button>
      </div>
      <div className="mt-3">
        <Load state={state}>{({ orders }) => (!orders.length ? <Empty title="No tests ordered" /> : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {orders.map((o) => (
              <li key={o._id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <div className="mr-auto min-w-0">
                  <p className="font-medium break-words">{names(o)}</p>
                  <p className="text-xs text-slate-500">{o.code} · {fmtDate(o.createdAt)} · Dr. {o.doctor?.name}{o.lab && ` · ${o.lab.labName}`}</p>
                </div>
                <Badge value={o.status} />
                {o.doctor?._id === user.id && ['ordered', 'sent'].includes(o.status) && o.payment.status === 'unpaid' && (
                  <Button small variant="danger" busy={busy} onClick={async () => {
                    if (await run(() => api(`/doctor/lab-orders/${o._id}/cancel`, { method: 'POST' }), 'Order cancelled')) await state.reload();
                  }}>Cancel</Button>
                )}
              </li>
            ))}
          </ul>
        ))}</Load>
      </div>
      {ordering && (
        <Modal title="Order tests" onClose={() => setOrdering(false)}>
          <Form onSubmit={async (d) => {
            if (!chosen.length) throw new Error('Add at least one test');
            await api(`/doctor/patients/${patientId}/lab-orders`, { method: 'POST', body: { tests: chosen, note: d.note } });
            toast('Tests ordered');
            setOrdering(false);
            await state.reload();
          }}>
            <TestPicker chosen={chosen} setChosen={setChosen} />
            <Textarea label="Note for the laboratory" name="note" maxLength={500} />
            <Submit className="w-full">Order tests</Submit>
          </Form>
        </Modal>
      )}
    </section>
  );
}

/* Patient */

export function PatientLabTests() {
  const [page, setPage] = useState(1);
  const state = useData(`/patient/lab-orders${qs({ page })}`, { keep: true });
  const labs = useData('/patient/labs');
  const settings = useData('/settings');
  const [paying, setPaying] = useState(null);
  const toast = useToast();
  const [run, busy] = useAction();
  const act = async (path, body, message) => {
    if (await run(() => api(path, { method: 'POST', body }), message)) await state.reload();
  };
  return (
    <>
      <PageHeader title="Lab tests" subtitle="Tests your doctor asked for. Choose a laboratory and get your results here." />
      <Load state={state}>{({ orders }) => (!orders.length ? <Empty title="No tests yet" /> : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {orders.map((o) => (
            <article key={o._id} className="card p-4 sm:p-5">
              <div className="flex items-start gap-2">
                <div className="mr-auto min-w-0">
                  <p className="font-semibold break-words">{names(o)}</p>
                  <p className="text-xs text-slate-500">{o.code} · Dr. {o.doctor?.name} · {fmtDate(o.createdAt)}</p>
                </div>
                <Badge value={o.status} />
              </div>
              {o.note && <p className="mt-2 text-sm text-slate-600">{o.note}</p>}
              <p className="mt-2 text-sm"><b>{money(o.total)}</b> · {PAYMENT[o.payment.status]}{o.payment.method && ` · ${o.payment.method}`}</p>
              {o.refunds?.map((r) => (
                <p key={r._id} className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  Refund of <b>{money(r.amount)}</b> from {r.lab?.labName}: {r.status === 'due' ? 'due' : `paid on ${fmtDate(r.refundedAt)}`}
                </p>
              ))}
              {o.lab && <p className="mt-1 text-sm text-slate-500">{o.lab.labName}, {o.lab.address}{o.lab.phone && ` · ${o.lab.phone}`}</p>}
              {o.status === 'ordered' && (
                <Form onSubmit={async (d) => {
                  await api(`/patient/lab-orders/${o._id}/send`, { method: 'POST', body: { labId: d.labId } });
                  toast('Sent to the laboratory');
                  await state.reload();
                }}>
                  <div className="mt-3"><SearchSelect label="Choose a laboratory" name="labId" required placeholder="Search laboratories"
                    options={(labs.data?.labs ?? []).map((l) => ({ value: l._id, label: l.labName, hint: l.address }))} /></div>
                  <Submit>Send to laboratory</Submit>
                </Form>
              )}
              <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
                {settings.data?.demoPayments && o.payment.status === 'unpaid' && ['sent', 'collected', 'completed'].includes(o.status) && (
                  <Button small onClick={() => setPaying(o)}><Wallet size={14} />Pay now</Button>
                )}
                {o.status === 'sent' && o.payment.status === 'unpaid' && (
                  <Button small variant="secondary" busy={busy} onClick={() => act(`/patient/lab-orders/${o._id}/withdraw`, {}, 'Order withdrawn')}>Change laboratory</Button>
                )}
              </div>
              <Files files={o.files} />
            </article>
          ))}
        </div>
      ))}</Load>
      <Pager data={state.data} onPage={setPage} />
      {paying && <DemoPayment title={`${paying.code} · ${names(paying)}`} amount={paying.total} path={`/patient/lab-orders/${paying._id}/pay`} onClose={() => setPaying(null)} onPaid={state.reload} />}
    </>
  );
}

/* Laboratory */

/** Money to give back. `path` turns a row into the address that records it as paid. */
function Refunds({ source, path }) {
  const state = useData(source);
  const [run, busy] = useAction();
  const refunds = state.data?.refunds ?? [];
  return refunds.length > 0 && (
    <section className="card mt-4 px-4 py-3 sm:px-5">
      <h3 className="font-semibold">Refunds to pay</h3>
      <ul className="divide-y divide-slate-100">
        {refunds.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
            <div className="mr-auto min-w-0">
              <p className="font-medium">{r.patient?.name}{r.patient?.phone && ` · ${r.patient.phone}`}</p>
              <p className="text-xs text-slate-500">{r.code} · paid by {r.method}{r.lab && ` · ${r.lab}`}</p>
            </div>
            <b>{money(r.amount)}</b>
            <Button small busy={busy} onClick={async () => {
              if (await run(() => api(path(r), { method: 'POST' }), 'Refund recorded')) await state.reload();
            }}>Mark as refunded</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LabOverview() {
  const { user } = useAuth();
  const state = useData('/lab/overview');
  const cards = [['New orders', 'waiting', Clock], ['Samples in progress', 'collected', FlaskConical], ['Completed today', 'today', CheckCircle2], ['Unpaid orders', 'unpaid', Wallet]];
  return (
    <>
      <PageHeader title={user.labName} subtitle="Today's work.">
        <Link to="/lab-dashboard/orders" className={buttonClass('primary')}>Open test orders</Link>
      </PageHeader>
      <Load state={state}>{(d) => (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map(([label, key, Icon]) => (
            <div key={key} className="card p-4">
              <p className="flex items-center justify-between gap-2 text-sm text-slate-500">{label}<Icon size={18} className="shrink-0 text-brand-700" /></p>
              <p className="mt-1 text-2xl font-extrabold">{d[key]}</p>
            </div>
          ))}
        </div>
      )}</Load>
      <Refunds source="/lab/refunds" path={(r) => `/lab/orders/${r.orderId}/refunds/${r.id}`} />
    </>
  );
}

function LabOrderCard({ order: o, reload }) {
  const toast = useToast();
  const [run, busy] = useAction();
  const [method, setMethod] = useState('cash');
  const [rejecting, setRejecting] = useState(false);
  const path = `/lab/orders/${o._id}`;
  const act = async (url, body, message) => {
    if (await run(() => api(url, { method: 'POST', body }), message)) await reload();
  };

  async function upload(d, form) {
    const file = form.elements.file.files[0];
    if (file.size > MAX_BYTES) throw new Error('The file is too large. The limit is 5 MB.');
    await uploadFile(`${path}/result?${new URLSearchParams({ title: d.title })}`, file);
    form.reset();
    toast('Result sent to the patient and doctor');
    await reload();
  }

  return (
    <article className="card p-4 sm:p-5">
      <div className="flex items-start gap-2">
        <div className="mr-auto min-w-0">
          <p className="font-semibold">{o.patient.name}</p>
          <p className="text-xs text-slate-500">{o.code}{o.patient.phone && ` · ${o.patient.phone}`} · Dr. {o.doctor.name}</p>
        </div>
        <Badge value={o.status} />
      </div>
      <p className="mt-2 text-sm font-medium break-words">{names(o)}</p>
      {o.note && <p className="mt-1 text-sm text-slate-600">{o.note}</p>}
      <p className="mt-2 text-sm"><b>{money(o.total)}</b> · {PAYMENT[o.payment.status]}{o.payment.method && ` · ${o.payment.method}`}</p>
      {o.payment.status === 'unpaid' && (
        <div className="mt-2 flex gap-2">
          <select className="control w-auto" aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="insurance">Insurance</option><option value="other">Other</option>
          </select>
          <Button small variant="secondary" busy={busy} onClick={() => act(`${path}/payment`, { method }, 'Payment recorded')}>Mark as paid</Button>
        </div>
      )}
      {o.status === 'sent' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button busy={busy} onClick={() => act(`${path}/collect`, {}, 'Sample collected')}>Sample collected</Button>
          <Button variant="danger" onClick={() => setRejecting(true)}>Cannot do it</Button>
        </div>
      )}
      <Files files={o.files} />
      {['collected', 'completed'].includes(o.status) && (
        <Form onSubmit={upload}>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input label="Result title" name="title" required maxLength={120} defaultValue={names(o).slice(0, 120)} />
            <Input label={o.status === 'completed' ? 'Add another file' : 'Result file'} name="file" type="file" required accept="application/pdf,image/jpeg,image/png" hint="PDF, JPG or PNG, up to 5 MB." />
          </div>
          <Submit><Upload size={16} />Upload result</Submit>
        </Form>
      )}
      {rejecting && (
        <Confirm title={`Return ${o.code}?`} message="The patient is asked to choose another laboratory." reason confirmLabel="Return order" onClose={() => setRejecting(false)}
          onConfirm={async (reason) => { await api(`${path}/reject`, { method: 'POST', body: { reason } }); toast('Order returned'); await reload(); }} />
      )}
    </article>
  );
}

export function LabOrders() {
  const [view, setView] = useState('new');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());
  const state = useData(`/lab/orders${qs({ view, q, page })}`, { keep: true });
  return (
    <>
      <PageHeader title="Test orders" subtitle="Collect the sample, then upload the result." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Tabs value={view} onChange={(v) => { setView(v); setPage(1); }} label="Order status" tabs={[['new', 'New'], ['collected', 'In progress'], ['completed', 'Completed']].map(([value, label]) => ({ value, label, count: state.data?.counts[value] }))} />
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search patient or order code" />
      </div>
      <Load state={state}>{({ orders }) => (!orders.length ? <Empty title="No orders here" /> : (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {orders.map((o) => <LabOrderCard key={o._id} order={o} reload={state.reload} />)}
        </div>
      ))}</Load>
      <Pager data={state.data} onPage={setPage} />
    </>
  );
}

/* Admin: the test catalog and its prices */

export function AdminLabTests() {
  const toast = useToast();
  const state = useData('/lab-tests');
  const [editing, setEditing] = useState(null); // a test, or {} for a new one
  return (
    <>
      <PageHeader title="Lab tests" subtitle="The tests doctors can order, and their prices.">
        <Button onClick={() => setEditing({})}>Add test</Button>
      </PageHeader>
      <section className="card px-4 py-1 sm:px-5">
        <Load state={state}>{({ tests }) => (!tests.length ? <Empty title="No tests yet" /> : (
          <ul className="divide-y divide-slate-100">
            {tests.map((t) => (
              <li key={t._id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <span className="mr-auto min-w-0 font-medium break-words">{t.name}</span>
                <span>{money(t.price)}</span>
                {!t.active && <Badge value="inactive" />}
                <Button small variant="secondary" onClick={() => setEditing(t)}>Edit</Button>
              </li>
            ))}
          </ul>
        ))}</Load>
      </section>
      <Refunds source="/admin/lab-refunds" path={(r) => `/admin/lab-refunds/${r.orderId}/${r.id}`} />
      {editing && (
        <Modal title={editing._id ? 'Edit test' : 'Add test'} onClose={() => setEditing(null)}>
          <Form onSubmit={async (d) => {
            const body = { name: d.name, price: toPaise(d.price), active: editing._id ? !!d.active : true };
            await api(editing._id ? `/admin/lab-tests/${editing._id}` : '/admin/lab-tests', { method: editing._id ? 'PUT' : 'POST', body });
            toast('Test saved');
            setEditing(null);
            await state.reload();
          }}>
            <Input label="Test name" name="name" required maxLength={100} defaultValue={editing.name} />
            <Input label="Price (₹)" name="price" type="number" min="0" max="100000" step="0.01" required defaultValue={editing._id ? editing.price / 100 : ''} />
            {editing._id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={editing.active} className="size-4 accent-teal-700" />Doctors can order this test</label>}
            <Submit className="w-full">Save</Submit>
          </Form>
        </Modal>
      )}
    </>
  );
}
