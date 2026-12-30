import { useState } from 'react';
import { Boxes, Download, IndianRupee, Minus, Package, PackagePlus, Plus, ReceiptText, ShoppingCart, Trash2 } from 'lucide-react';
import { api, downloadCsv, fmtDate, fmtDateTime, money, shiftDate, today, toPaise } from '../api';
import { Badge, BarChart, Button, Card, cx, Empty, Form, Input, Load, Modal, PageHeader, SearchBox, Select, Stat, Submit, Table, Tabs, useData, useToast } from '../ui';
import { useAuth } from '../auth';
import { ReceiptSheet } from './records';

const SUPPLIERS = ['MediSupply Inc.', 'PharmaDirect', 'GlobalMeds', 'PharmaWholesale', 'MedExpress'];
const tomorrow = () => shiftDate(today(), 1);

function AddItem({ existing, onClose, onDone }) {
  const state = useData('/medicines');
  const toast = useToast();
  return (
    <Modal title="Add new item" onClose={onClose}>
      <Load state={state}>{({ medicines }) => {
        const options = medicines.filter((m) => !existing.includes(m._id));
        if (!options.length) return <Empty title="Every catalog medicine is already listed">Ask the administrator to add new medicines.</Empty>;
        return (
          <Form onSubmit={async (d) => {
            await api('/pharmacy/inventory', { method: 'POST', body: { medicineId: d.medicineId, quantity: Number(d.quantity), reorderLevel: Number(d.reorderLevel), supplier: d.supplier, price: toPaise(d.price), expiry: d.expiry } });
            toast('Item added');
            onDone();
          }}>
            <Select label="Medicine" name="medicineId" required>
              <option value="">Choose from the catalog</option>
              {options.map((m) => <option key={m._id} value={m._id}>{m.name} · {m.category}</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Starting stock" name="quantity" type="number" min={0} max={100000} required />
              <Input label="Reorder level" name="reorderLevel" type="number" min={1} max={100000} required />
              <Input label="Price per unit (₹)" name="price" type="number" min={0.01} step="0.01" required />
              <Input label="Expiry date" name="expiry" type="date" min={tomorrow()} required />
            </div>
            <Select label="Supplier" name="supplier">{SUPPLIERS.map((s) => <option key={s}>{s}</option>)}</Select>
            <Submit className="w-full">Add item</Submit>
          </Form>
        );
      }}</Load>
    </Modal>
  );
}

function Restock({ item, onClose, onDone }) {
  const toast = useToast();
  return (
    <Modal title={`Restock ${item.medicine.name}`} onClose={onClose}>
      <Form onSubmit={async (d) => {
        await api(`/pharmacy/inventory/${item.id}/restock`, { method: 'POST', body: { quantity: Number(d.quantity), expiry: d.expiry } });
        toast('Stock updated');
        onDone();
      }}>
        <p className="text-sm text-slate-600">In stock: {item.stock}. Reorder level: {item.reorderLevel}.</p>
        <Input label="Quantity to add" name="quantity" type="number" min={1} max={100000} required defaultValue={Math.max(item.reorderLevel - item.stock, 1)} />
        <Input label="Expiry date of this batch" name="expiry" type="date" min={tomorrow()} required />
        <Submit className="w-full">Add stock</Submit>
      </Form>
    </Modal>
  );
}

function EditItem({ item, onClose, onDone }) {
  const toast = useToast();
  const log = useData(`/pharmacy/inventory/${item.id}/movements`);
  return (
    <Modal title={item.medicine.name} onClose={onClose}>
      <Form onSubmit={async (d) => {
        await api(`/pharmacy/inventory/${item.id}`, { method: 'PUT', body: { price: toPaise(d.price), reorderLevel: Number(d.reorderLevel), supplier: d.supplier } });
        toast('Item saved');
        onDone();
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Price per unit (₹)" name="price" type="number" min={0.01} step="0.01" required defaultValue={item.price / 100} />
          <Input label="Reorder level" name="reorderLevel" type="number" min={1} required defaultValue={item.reorderLevel} />
        </div>
        <Select label="Supplier" name="supplier" defaultValue={item.supplier}>{[...new Set([item.supplier, ...SUPPLIERS])].map((s) => <option key={s}>{s}</option>)}</Select>
        <Submit className="w-full">Save changes</Submit>
      </Form>
      <p className="mt-5 mb-1 text-sm font-semibold">Stock history</p>
      <Load state={log}>{({ movements }) => (movements.length ? (
        <ul className="max-h-40 divide-y divide-slate-100 overflow-y-auto text-sm">
          {movements.map((m, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span className="capitalize">{m.type} {m.note}</span><span>{m.qty > 0 && '+'}{m.qty} · {fmtDateTime(m.at)}</span></li>)}
        </ul>
      ) : <p className="text-sm text-slate-500">No changes recorded</p>)}</Load>
    </Modal>
  );
}

export function Inventory() {
  const state = useData('/pharmacy/inventory');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');
  const [adding, setAdding] = useState(false);
  const [restock, setRestock] = useState(null);
  const [editing, setEditing] = useState(null);
  const done = () => { setAdding(false); setRestock(null); setEditing(null); state.reload(); };
  return (
    <>
      <PageHeader title="Inventory Management" subtitle="Stock, reorder levels and expiry dates.">
        <Button onClick={() => setAdding(true)}><PackagePlus size={16} />Add new item</Button>
      </PageHeader>
      <Load state={state}>{({ inventory }) => {
        const found = inventory.filter((i) => `${i.medicine.name} ${i.medicine.category} ${i.supplier}`.toLowerCase().includes(query.toLowerCase()));
        const list = found.filter((i) => tab === 'all' || i.level === tab);
        return (
          <>
            <div className="mb-3"><SearchBox value={query} onChange={setQuery} placeholder="Name, category or supplier" /></div>
            <Tabs value={tab} onChange={setTab} tabs={[['all', 'All items'], ['low', 'Low stock'], ['normal', 'Normal stock'], ['good', 'Good stock']].map(([value, label]) => ({ value, label, count: found.filter((i) => value === 'all' || i.level === value).length }))} />
            {!list.length ? <Empty icon={Boxes} title="No items found" /> : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((i) => (
                  <Card key={i.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><p className="truncate font-semibold">{i.medicine.name}</p><p className="text-sm text-slate-500">{i.medicine.category}</p></div>
                      <Badge value={i.level}>{i.level} stock</Badge>
                    </div>
                    <div className="mt-3 flex justify-between text-sm"><span><b className="text-xl">{i.stock}</b> in stock</span><span className="self-end text-slate-500">reorder at {i.reorderLevel}</span></div>
                    <div role="progressbar" aria-label={`${i.medicine.name} stock`} aria-valuemin={0} aria-valuemax={i.reorderLevel * 2} aria-valuenow={Math.min(i.stock, i.reorderLevel * 2)} className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className={cx('h-full rounded-full', { low: 'bg-red-500', normal: 'bg-amber-500', good: 'bg-emerald-500' }[i.level])} style={{ width: `${Math.min(100, (i.stock / (i.reorderLevel * 2)) * 100)}%` }} />
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <div><dt className="text-xs text-slate-500">Price</dt><dd className="font-medium">{money(i.price)}</dd></div>
                      <div><dt className="text-xs text-slate-500">Supplier</dt><dd className="truncate font-medium">{i.supplier}</dd></div>
                      <div><dt className="text-xs text-slate-500">Last restocked</dt><dd>{fmtDate(i.lastRestocked)}</dd></div>
                      <div><dt className="text-xs text-slate-500">Next expiry</dt><dd>{fmtDate(i.nextExpiry)}</dd></div>
                    </dl>
                    {i.expired > 0 && <p className="mt-2 text-sm font-medium text-red-700">{i.expired} expired units are blocked from sale</p>}
                    <div className="mt-3 flex gap-2">
                      <Button small onClick={() => setRestock(i)}><Plus size={14} />Restock</Button>
                      <Button small variant="secondary" onClick={() => setEditing(i)}>Edit</Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
            {adding && <AddItem existing={inventory.map((i) => i.medicine._id)} onClose={() => setAdding(false)} onDone={done} />}
          </>
        );
      }}</Load>
      {restock && <Restock item={restock} onClose={() => setRestock(null)} onDone={done} />}
      {editing && <EditItem item={editing} onClose={() => setEditing(null)} onDone={done} />}
    </>
  );
}

export function Checkout() {
  const inv = useData('/pharmacy/inventory');
  const settings = useData('/settings');
  const toast = useToast();
  const { user } = useAuth();
  const [receipt, setReceipt] = useState(null);
  const [key, setKey] = useState(() => crypto.randomUUID()); // makes retries safe
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [rx, setRx] = useState(null);
  const [cart, setCart] = useState({});
  const [method, setMethod] = useState('cash');
  const [received, setReceived] = useState('');
  const [rxError, setRxError] = useState('');

  const items = inv.data?.inventory || [];
  const lines = Object.entries(cart).map(([id, qty]) => ({ item: items.find((i) => i.medicine._id === id), qty })).filter((l) => l.item);
  const taxRate = settings.data?.settings.taxRate ?? 0;
  const subtotal = lines.reduce((s, l) => s + l.item.price * l.qty, 0);
  const tax = Math.round((subtotal * taxRate) / 100);
  const total = subtotal + tax;
  const prescribed = (id) => rx?.items.find((i) => i.medicine === id);
  const problem = (l) => {
    if (l.qty > l.item.stock) return `Only ${l.item.stock} in stock`;
    if (l.item.medicine.requiresPrescription) {
      const p = prescribed(l.item.medicine._id);
      if (!p) return 'Needs a prescription code';
      if (l.qty > p.quantity) return `Only ${p.quantity} prescribed`;
    }
    return '';
  };
  const cashShort = method === 'cash' && !(toPaise(received) >= total);

  const setQty = (id, qty) => setCart((c) => {
    const next = { ...c };
    if (qty > 0) next[id] = Math.min(qty, 500);
    else delete next[id];
    return next;
  });

  async function verify(e) {
    e.preventDefault();
    setRxError('');
    setRx(null);
    try {
      const { prescription } = await api(`/pharmacy/prescriptions/lookup/${encodeURIComponent(code.trim())}`);
      setRx(prescription);
      setName(prescription.patient.name);
      setCart((c) => {
        const next = { ...c };
        for (const p of prescription.items) if (items.some((i) => i.medicine._id === p.medicine)) next[p.medicine] = p.quantity;
        return next;
      });
      const missing = prescription.items.filter((p) => !items.some((i) => i.medicine._id === p.medicine));
      if (missing.length) setRxError(`Not stocked here: ${missing.map((m) => m.name).join(', ')}`);
    } catch (err) {
      setRxError(err.message);
    }
  }

  async function complete() {
    const body = {
      idempotencyKey: key, customerName: name.trim(), method,
      items: lines.map((l) => ({ medicineId: l.item.medicine._id, qty: l.qty })),
      ...(rx && { prescriptionCode: rx.code }),
      ...(method === 'cash' && { received: toPaise(received) }),
    };
    const { order } = await api('/pharmacy/checkout', { method: 'POST', body });
    toast(`Sale ${order.number} complete${order.payment.change ? `. Change ${money(order.payment.change)}` : ''}`);
    setReceipt({ ...order, prescription: rx && { code: rx.code } });
    setKey(crypto.randomUUID());
    setCart({});
    setName('');
    setCode('');
    setRx(null);
    setReceived('');
    setMethod('cash');
    inv.reload();
  }

  const found = items.filter((i) => i.medicine.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <>
      <PageHeader title="Checkout" subtitle="Counter sales. Stock and prices are checked by the server." />
      <Load state={inv}>{() => (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-4">
            <Card title="Customer">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <Input label="Customer name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Walk-in customer" />
                <form onSubmit={verify} className="flex items-end gap-2">
                  <Input className="flex-1" label="Prescription code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="RX-1A2B3C4D" maxLength={20} />
                  <Button type="submit" variant="secondary" disabled={!code.trim()}>Verify</Button>
                </form>
              </div>
              {rx && <p role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Verified: {rx.code} for {rx.patient.name} by Dr. {rx.doctor.name}<button type="button" className="font-semibold underline" onClick={() => { setRx(null); setCode(''); }}>Remove</button></p>}
              {rxError && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{rxError}</p>}
            </Card>
            <Card title="Products" action={<SearchBox value={query} onChange={setQuery} placeholder="Search medicine" />}>
              {!found.length ? <Empty icon={Package} title="No medicines found" /> : (
                <ul className="grid max-h-[28rem] gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {found.map((i) => (
                    <li key={i.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold break-words">{i.medicine.name}</p>
                        <p className="text-xs text-slate-500">{money(i.price)} · {i.stock} left</p>
                        {i.medicine.requiresPrescription && <Badge tone="violet">Rx</Badge>}
                      </div>
                      <Button small variant="secondary" disabled={!i.stock || cart[i.medicine._id] >= i.stock} aria-label={`Add ${i.medicine.name}`} onClick={() => setQty(i.medicine._id, (cart[i.medicine._id] || 0) + 1)}><Plus size={14} />Add</Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card title="Cart" className="lg:sticky lg:top-20">
            {!lines.length ? <Empty icon={ShoppingCart} title="The cart is empty" /> : (
              <div className="space-y-3">
                <ul className="divide-y divide-slate-100">
                  {lines.map(({ item, qty }) => {
                    const id = item.medicine._id;
                    const issue = problem({ item, qty });
                    return (
                      <li key={id} className="py-2">
                        <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{item.medicine.name}</span><span className="font-semibold">{money(item.price * qty)}</span></div>
                        <div className="mt-1 flex items-center gap-1">
                          <Button small variant="secondary" aria-label="Decrease quantity" onClick={() => setQty(id, qty - 1)}><Minus size={14} /></Button>
                          <input type="number" aria-label={`Quantity of ${item.medicine.name}`} className="control w-16 text-center" min={1} max={500} value={qty} onChange={(e) => setQty(id, Math.max(1, Math.floor(Number(e.target.value)) || 1))} />
                          <Button small variant="secondary" aria-label="Increase quantity" onClick={() => setQty(id, qty + 1)}><Plus size={14} /></Button>
                          <Button small variant="ghost" className="ml-auto text-red-700" aria-label={`Remove ${item.medicine.name}`} onClick={() => setQty(id, 0)}><Trash2 size={14} /></Button>
                        </div>
                        {issue && <p className="mt-1 text-xs font-medium text-red-700">{issue}</p>}
                      </li>
                    );
                  })}
                </ul>
                <dl className="space-y-1 border-t border-slate-200 pt-3 text-sm">
                  <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
                  <div className="flex justify-between"><dt>Tax ({taxRate}%)</dt><dd>{money(tax)}</dd></div>
                  <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{money(total)}</dd></div>
                </dl>
                <Form onSubmit={complete}>
                  <Select label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
                    <option value="cash">Cash</option><option value="card">Card</option><option value="insurance">Insurance</option><option value="other">Other</option>
                  </Select>
                  {method === 'cash' ? (
                    <>
                      <Input label="Cash received (₹)" type="number" min={0} step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} />
                      {!cashShort && <p className="text-sm font-semibold text-emerald-700">Change: {money(toPaise(received) - total)}</p>}
                    </>
                  ) : <p className="text-xs text-slate-500">Take the payment on your own terminal first. This only records it.</p>}
                  <Submit className="w-full" disabled={!name.trim() || cashShort || lines.some(problem)}>Complete sale · {money(total)}</Submit>
                  {!name.trim() && <p className="text-center text-xs text-slate-500">Enter the customer's name to continue</p>}
                </Form>
              </div>
            )}
          </Card>
        </div>
      )}</Load>
      {receipt && <ReceiptSheet order={receipt} pharmacy={user} onClose={() => setReceipt(null)} />}
    </>
  );
}

const RANGES = [['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 365 days'], ['custom', 'Custom range']];

export function Reports() {
  const [range, setRange] = useState('30');
  const [custom, setCustom] = useState({ from: shiftDate(today(), -13), to: today() });
  const [tab, setTab] = useState('sales');
  const [restock, setRestock] = useState(null);
  const { from, to } = range === 'custom' ? custom : { from: shiftDate(today(), 1 - Number(range)), to: today() };
  const valid = from && to && from <= to;
  const state = useData(valid ? `/pharmacy/reports?from=${from}&to=${to}` : null);

  const change = (now, then) => {
    if (!then) return 'No sales in the previous period';
    const pct = Math.round(((now - then) / then) * 100);
    return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs previous period`;
  };

  function exportCsv(d) {
    const rupees = (p) => (p / 100).toFixed(2);
    downloadCsv(`medicare-report-${from}-to-${to}.csv`, [
      ['Date', 'Revenue (INR)', 'Orders', 'Items sold'],
      ...d.days.map((x) => [x.date, rupees(x.revenue), x.orders, x.items]),
      [],
      ['Medicine', 'Quantity', 'Revenue before tax (INR)'],
      ...d.top.map((x) => [x.name, x.quantity, rupees(x.revenue)]),
    ]);
  }

  return (
    <>
      <PageHeader title="Reports" subtitle={valid ? `${fmtDate(from)} to ${fmtDate(to)}` : 'Choose a valid date range'}>
        <select className="control w-auto" aria-label="Time range" value={range} onChange={(e) => setRange(e.target.value)}>
          {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Button variant="secondary" disabled={!state.data} onClick={() => exportCsv(state.data)}><Download size={16} />Export CSV</Button>
      </PageHeader>
      {range === 'custom' && (
        <Card className="mb-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="From" type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <Input label="To" type="date" value={custom.to} min={custom.from} max={today()} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </div>
        </Card>
      )}
      {valid ? (
        <Load state={state}>{(d) => (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label="Total revenue" value={money(d.totals.revenue)} icon={IndianRupee} hint={change(d.totals.revenue, d.previous.revenue)} />
              <Stat label="Total orders" value={d.totals.orders} icon={ReceiptText} tone="blue" hint={change(d.totals.orders, d.previous.orders)} />
              <Stat label="Items sold" value={d.totals.items} icon={Package} tone="violet" hint={change(d.totals.items, d.previous.items)} />
            </div>
            <Card title="Revenue by day"><BarChart label="Revenue by day" format={money} data={d.days.map((x) => ({ label: fmtDate(x.date), value: x.revenue }))} /></Card>
            <div>
              <Tabs value={tab} onChange={setTab} tabs={[{ value: 'sales', label: 'Sales history' }, { value: 'top', label: 'Top selling items' }, { value: 'alerts', label: 'Inventory alerts', count: d.alerts.length }]} />
              {tab === 'sales' && <Table rows={[...d.days].reverse().filter((x) => x.orders)} rowKey={(x) => x.date} empty="No sales in this period" columns={[
                { header: 'Date', cell: (x) => fmtDate(x.date) },
                { header: 'Orders', right: true, cell: (x) => x.orders },
                { header: 'Items', right: true, cell: (x) => x.items },
                { header: 'Revenue', right: true, cell: (x) => money(x.revenue) },
              ]} />}
              {tab === 'top' && <Table rows={d.top.map((x, i) => ({ ...x, rank: i + 1 }))} rowKey={(x) => x.name} empty="No sales in this period" columns={[
                { header: 'Rank', cell: (x) => `#${x.rank}` },
                { header: 'Medication', cell: (x) => <span className="font-semibold">{x.name}</span> },
                { header: 'Quantity sold', right: true, cell: (x) => x.quantity },
                { header: 'Revenue before tax', right: true, cell: (x) => money(x.revenue) },
              ]} />}
              {tab === 'alerts' && <Table rows={d.alerts} rowKey={(x) => x.id} empty="Stock levels are healthy" columns={[
                { header: 'Medication', cell: (x) => <span className="font-semibold">{x.medicine.name}</span> },
                { header: 'Current stock', right: true, cell: (x) => x.stock },
                { header: 'Reorder level', right: true, cell: (x) => x.reorderLevel },
                { header: 'Status', cell: () => <Badge value="low">Low stock</Badge> },
                { header: 'Action', right: true, cell: (x) => <Button small onClick={() => setRestock(x)}>Order more</Button> },
              ]} />}
            </div>
          </div>
        )}</Load>
      ) : <Empty title="The start date must be before the end date" />}
      {restock && <Restock item={restock} onClose={() => setRestock(null)} onDone={() => { setRestock(null); state.reload(); }} />}
    </>
  );
}
