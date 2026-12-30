import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, IndianRupee, PackageCheck, ShoppingBag } from 'lucide-react';
import { api, fmtDate, fmtDateTime, money, toPaise, query as qs } from '../api';
import { useAuth } from '../auth';
import { ReceiptSheet } from './records';
import { Badge, Button, buttonClass, Card, Confirm, Empty, Form, Input, Load, Modal, PageHeader, SearchBox, Select, Stat, Submit, Table, Tabs, useAction, useData, useToast, Pager, useDebounced } from '../ui';

const units = (o) => o.items.reduce((s, i) => s + i.qty, 0);

export function Overview() {
  const { user } = useAuth();
  const state = useData('/pharmacy/overview');
  const [tab, setTab] = useState('new');
  return (
    <>
      <PageHeader title={user.pharmacyName || 'Pharmacy'} subtitle="Today's operations.">
        <Link to="/pharmacy-dashboard/checkout" className={buttonClass('primary')}>New counter sale</Link>
      </PageHeader>
      <Load state={state}>{(d) => (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sales today" value={money(d.salesToday)} icon={IndianRupee} />
            <Stat label="Orders completed today" value={d.ordersToday} icon={PackageCheck} tone="green" />
            <Stat label="Open orders" value={d.openOrders} icon={ShoppingBag} tone="blue" />
            <Stat label="Low stock items" value={d.lowStock.length} icon={AlertTriangle} tone="amber" hint={`of ${d.itemCount} in inventory`} />
          </div>
          <div>
            <Tabs value={tab} onChange={setTab} tabs={[{ value: 'new', label: 'New orders', count: d.newOrders.length }, { value: 'recent', label: 'Recent orders' }, { value: 'stock', label: 'Low stock', count: d.lowStock.length }]} />
            {tab === 'stock' ? (
              <Table rows={d.lowStock} rowKey={(i) => i.id} empty="Stock levels are healthy" columns={[
                { header: 'Medicine', cell: (i) => <span className="font-semibold">{i.medicine.name}</span> },
                { header: 'In stock', cell: (i) => i.stock },
                { header: 'Reorder at', cell: (i) => i.reorderLevel },
                { header: 'Supplier', cell: (i) => i.supplier },
              ]} />
            ) : (
              <Table rows={tab === 'new' ? d.newOrders : d.recent} empty={tab === 'new' ? 'No new orders waiting' : 'No orders yet'} columns={[
                { header: 'Order', cell: (o) => <span className="font-semibold">{o.number}</span> },
                { header: 'Customer', cell: (o) => o.customerName },
                { header: 'Placed', cell: (o) => fmtDateTime(o.createdAt) },
                { header: 'Total', cell: (o) => money(o.total) },
                { header: 'Status', cell: (o) => <Badge value={o.status} /> },
              ]} />
            )}
            <Link to={`/pharmacy-dashboard/${tab === 'stock' ? 'inventory' : 'orders'}`} className={`${buttonClass('secondary', true)} mt-3`}>{tab === 'stock' ? 'Go to inventory' : 'Go to orders'}</Link>
          </div>
        </div>
      )}</Load>
    </>
  );
}

function PayForm({ order, onClose, onDone }) {
  const toast = useToast();
  const [method, setMethod] = useState('cash');
  const [received, setReceived] = useState('');
  const change = toPaise(received) - order.total;
  return (
    <Modal title={`Payment for ${order.number}`} onClose={onClose}>
      <Form onSubmit={async () => {
        await api(`/pharmacy/orders/${order._id}/action`, { method: 'POST', body: { action: 'pay', method, ...(method === 'cash' && { received: toPaise(received) }) } });
        toast('Payment recorded');
        onDone();
      }}>
        <p className="flex justify-between text-lg font-bold"><span>Amount due</span><span>{money(order.total)}</span></p>
        <Select label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Cash</option><option value="card">Card</option><option value="insurance">Insurance</option><option value="other">Other</option>
        </Select>
        {method === 'cash' ? (
          <>
            <Input label="Cash received (₹)" type="number" step="0.01" min={order.total / 100} required value={received} onChange={(e) => setReceived(e.target.value)} />
            {received && change >= 0 && <p className="text-sm font-semibold text-emerald-700">Change to return: {money(change)}</p>}
          </>
        ) : <p className="text-sm text-slate-500">Take the payment on your own terminal first. This only records it.</p>}
        <Submit className="w-full">Record payment</Submit>
      </Form>
    </Modal>
  );
}

function OrderDetails({ order: o, onClose }) {
  return (
    <Modal title={`Order ${o.number}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2"><Badge value={o.status} /><Badge value={o.payment.status} /><Badge tone="gray">{o.source === 'counter' ? 'Counter sale' : o.fulfilment}</Badge></div>
        <p><b>{o.customerName}</b>{o.phone && <> · <a className="text-brand-700 underline" href={`tel:${o.phone}`}>{o.phone}</a></>}</p>
        {o.address && <p>Deliver to: {o.address}</p>}
        {o.prescription && <p>Prescription: {o.prescription.code}</p>}
        <ul className="divide-y divide-slate-100 border-y border-slate-200">
          {o.items.map((i) => <li key={i.medicine} className="flex justify-between gap-3 py-2"><span>{i.name} × {i.qty}</span><span>{money(i.price * i.qty)}</span></li>)}
        </ul>
        <p className="flex justify-between"><span>Subtotal</span><span>{money(o.subtotal)}</span></p>
        <p className="flex justify-between"><span>Tax ({o.taxRate}%)</span><span>{money(o.tax)}</span></p>
        <p className="flex justify-between text-base font-bold"><span>Total</span><span>{money(o.total)}</span></p>
        {o.payment.method && <p>Paid by {o.payment.method}{o.payment.change > 0 && `, change ${money(o.payment.change)}`}</p>}
        <div>
          <p className="mb-1 font-semibold">History</p>
          <ul className="space-y-1 text-slate-600">
            {o.history.map((h, i) => <li key={i}>{fmtDateTime(h.at)} · <span className="capitalize">{h.status.replace('-', ' ')}</span>{h.note && ` · ${h.note}`}</li>)}
          </ul>
        </div>
      </div>
    </Modal>
  );
}

const TABS = [
  { value: 'placed', label: 'New', match: ['placed'] },
  { value: 'processing', label: 'Processing', match: ['processing'] },
  { value: 'ready', label: 'Ready', match: ['ready'] },
  { value: 'in-transit', label: 'In transit', match: ['in-transit'] },
  { value: 'completed', label: 'Completed', match: ['delivered', 'cancelled'] },
];

export function Orders() {
  const { user } = useAuth();
  const [receipt, setReceipt] = useState(null);
  const toast = useToast();
  const [run, busy] = useAction();
  const [tab, setTab] = useState('placed');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/pharmacy/orders${qs({ status: tab, q, page })}`, { keep: true });
  const [viewing, setViewing] = useState(null);
  const [paying, setPaying] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  const act = async (o, action, message) => {
    await run(() => api(`/pharmacy/orders/${o._id}/action`, { method: 'POST', body: { action } }), message);
    state.reload();
  };

  const actions = (o) => {
    const paid = o.payment.status === 'paid';
    const primary = (label, action, message) => <Button small busy={busy} onClick={() => act(o, action, message)}>{label}</Button>;
    const pay = <Button small onClick={() => setPaying(o)}>Collect payment</Button>;
    return (
      <>
        {o.status === 'placed' && primary('Accept', 'accept', 'Order accepted and stock reserved')}
        {o.status === 'processing' && primary('Mark as ready', 'ready', 'Order marked ready')}
        {o.status === 'ready' && o.fulfilment === 'delivery' && primary('Start delivery', 'dispatch', 'Delivery started')}
        {o.status === 'ready' && o.fulfilment === 'pickup' && (paid ? primary('Hand over', 'complete', 'Order completed') : pay)}
        {o.status === 'in-transit' && (paid ? primary('Mark delivered', 'complete', 'Order delivered') : pay)}
        {o.payment.status === 'refund-due' && primary('Mark refunded', 'refund', 'Refund recorded')}
        {o.payment.paidAt && <Button small variant="secondary" onClick={() => setReceipt(o)}>Receipt</Button>}
        <Button small variant="secondary" onClick={() => setViewing(o)}>Details</Button>
        {['placed', 'processing', 'ready'].includes(o.status) && <Button small variant="danger" onClick={() => setCancelling(o)}>{o.status === 'placed' ? 'Reject' : 'Cancel'}</Button>}
      </>
    );
  };

  return (
    <>
      <PageHeader title="Orders" subtitle="Online orders and counter sales.">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Order number or customer" />
      </PageHeader>
      <Load state={state}>{({ orders: list, counts }) => {
        return (
          <>
            <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={TABS.map((t) => ({ value: t.value, label: t.label, count: t.match.reduce((n, s) => n + (counts[s] || 0), 0) }))} />
            {!list.length ? <Empty icon={ShoppingBag} title="No orders here" /> : (
              <div className="grid gap-3 lg:grid-cols-2">
                {list.map((o) => (
                  <Card key={o._id} title={o.number} action={<Badge value={o.status} />}>
                    <p className="font-medium">{o.customerName}</p>
                    <p className="text-sm text-slate-500">{fmtDateTime(o.createdAt)} · {o.source === 'counter' ? 'counter' : o.fulfilment} · {units(o)} {units(o) === 1 ? 'unit' : 'units'}</p>
                    <p className="mt-2 line-clamp-2 text-sm text-slate-600">{o.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}</p>
                    <div className="mt-2 flex items-center gap-2"><span className="text-lg font-bold">{money(o.total)}</span><Badge value={o.payment.status} /></div>
                    <div className="mt-3 flex flex-wrap gap-2">{actions(o)}</div>
                  </Card>
                ))}
              </div>
            )}
            <Pager data={state.data} onPage={setPage} />
          </>
        );
      }}</Load>
      {receipt && <ReceiptSheet order={receipt} pharmacy={user} onClose={() => setReceipt(null)} />}
      {viewing && <OrderDetails order={viewing} onClose={() => setViewing(null)} />}
      {paying && <PayForm order={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); state.reload(); }} />}
      {cancelling && (
        <Confirm title={`Cancel order ${cancelling.number}?`} message="The customer is notified and reserved stock is returned." reason confirmLabel="Cancel order"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => { await api(`/pharmacy/orders/${cancelling._id}/action`, { method: 'POST', body: { action: 'cancel', reason } }); toast('Order cancelled'); state.reload(); }} />
      )}
    </>
  );
}

export function Prescriptions() {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('sent');
  const [page, setPage] = useState(1);
  const q = useDebounced(query.trim());
  const state = useData(`/pharmacy/prescriptions${qs({ status: tab, q, page })}`, { keep: true });
  return (
    <>
      <PageHeader title="Prescriptions" subtitle="Prescriptions sent to or filled by your pharmacy.">
        <SearchBox value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Patient, code or medicine" />
      </PageHeader>
      <Load state={state}>{({ prescriptions, counts }) => (
        <>
          <Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={[['sent', 'To fill'], ['filled', 'Filled']].map(([value, label]) => ({ value, label, count: counts[value] || 0 }))} />
          <Table rows={prescriptions} empty="No prescriptions here" columns={[
            { header: 'Patient', cell: (r) => <><span className="font-semibold">{r.patient.name}</span><span className="block text-xs text-slate-500">{r.code} · {fmtDate(r.createdAt)}</span></> },
            { header: 'Doctor', cell: (r) => <>Dr. {r.doctor.name}<span className="block text-xs text-slate-500">{r.doctor.specialization}</span></> },
            { header: 'Medicines', cell: (r) => r.items.map((i) => <span key={i.medicine} className="block">{i.name} × {i.quantity}<span className="text-slate-500"> · {i.dosage}, {i.frequency}</span></span>) },
            { header: 'Order', right: true, cell: (r) => (r.order ? <Link to="/pharmacy-dashboard/orders" className="font-semibold text-brand-700 hover:underline">{r.order.number} <Badge value={r.order.status} /></Link> : '—') },
          ]} />
          <Pager data={state.data} onPage={setPage} />
        </>
      )}</Load>
    </>
  );
}
