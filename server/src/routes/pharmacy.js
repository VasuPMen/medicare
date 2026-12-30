import { Router } from 'express';
import { z } from 'zod';
import { Inventory, Medicine, Order, Prescription, User } from '../models.js';
import { parse, fail, zId, zText, zOpt, zDate, requireAuth, requireRole, notify, getSettings, toDate, localDate, addDays, paginate, countByStatus, zPage, escapeRegex } from '../lib.js';
import { tx, inventoryView, priceItems, totals, nextOrderNumber, reserveStock, cancelOrder } from '../services.js';

const router = Router();
router.use(requireAuth, requireRole('pharmacy'));

const zMoney = z.number().int().min(1).max(100_000_000); // paise
const zFutureDate = zDate.refine((d) => d > localDate(), 'Expiry date must be in the future');
const PAY = z.enum(['cash', 'card', 'insurance', 'other']);

const inventoryOf = async (pharmacy) =>
  (await Inventory.find({ pharmacy }).populate('medicine')).map(inventoryView)
    .sort((a, b) => a.medicine.name.localeCompare(b.medicine.name));

router.get('/overview', async (req, res) => {
  const me = req.user._id;
  const start = toDate(localDate());
  const [inventory, recent, open, today] = await Promise.all([
    inventoryOf(me),
    Order.find({ pharmacy: me }).sort({ createdAt: -1 }).limit(6),
    Order.countDocuments({ pharmacy: me, status: { $in: ['placed', 'processing', 'ready', 'in-transit'] } }),
    Order.find({ pharmacy: me, status: 'delivered', deliveredAt: { $gte: start } }),
  ]);
  const newOrders = await Order.find({ pharmacy: me, status: 'placed' }).sort({ createdAt: 1 }).limit(6).populate('prescription', 'code');
  res.json({
    recent, newOrders, openOrders: open,
    salesToday: today.reduce((s, o) => s + o.total, 0),
    ordersToday: today.length,
    lowStock: inventory.filter((i) => i.level === 'low'),
    itemCount: inventory.length,
  });
});

router.get('/inventory', async (req, res) => res.json({ inventory: await inventoryOf(req.user._id) }));

router.post('/inventory', async (req, res) => {
  const d = parse(z.object({
    medicineId: zId, price: zMoney, quantity: z.number().int().min(0).max(100000),
    reorderLevel: z.number().int().min(1).max(100000), supplier: zText(80), expiry: zFutureDate,
  }), req.body);
  if (!(await Medicine.exists({ _id: d.medicineId, active: true }))) fail(400, 'Medicine not found in the catalog');
  await Inventory.create({
    pharmacy: req.user._id, medicine: d.medicineId, price: d.price, reorderLevel: d.reorderLevel, supplier: d.supplier,
    lastRestocked: new Date(),
    batches: d.quantity ? [{ qty: d.quantity, expiry: toDate(d.expiry) }] : [],
    movements: [{ type: 'added', qty: d.quantity, by: req.user._id }],
  }).catch((e) => {
    if (e.code === 11000) fail(409, 'This medicine is already in your inventory. Use Restock instead.');
    throw e;
  });
  res.status(201).json({ ok: true });
});

const ownItem = async (req) => {
  const item = await Inventory.findOne({ _id: parse(zId, req.params.id), pharmacy: req.user._id });
  if (!item) fail(404, 'Item not found');
  return item;
};

router.put('/inventory/:id', async (req, res) => {
  const d = parse(z.object({ price: zMoney, reorderLevel: z.number().int().min(1).max(100000), supplier: zText(80) }), req.body);
  const item = await ownItem(req);
  Object.assign(item, d);
  await item.save();
  res.json({ ok: true });
});

router.post('/inventory/:id/restock', async (req, res) => {
  const d = parse(z.object({ quantity: z.number().int().min(1).max(100000), expiry: zFutureDate }), req.body);
  await ownItem(req);
  await Inventory.updateOne({ _id: req.params.id }, {
    $push: {
      batches: { qty: d.quantity, expiry: toDate(d.expiry) },
      movements: { type: 'restock', qty: d.quantity, by: req.user._id, at: new Date() },
    },
    lastRestocked: new Date(),
  });
  res.json({ ok: true });
});

router.get('/inventory/:id/movements', async (req, res) => {
  const item = await ownItem(req);
  res.json({ movements: item.movements.slice(-50).reverse() });
});

// Prescriptions sent to this pharmacy
router.get('/prescriptions', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['sent', 'filled']).optional(), q: zOpt(80), page: zPage }), req.query);
  const base = { pharmacy: req.user._id };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    base.$or = [{ code: rx }, { 'items.name': rx }, { patient: { $in: await User.find({ name: rx }).distinct('_id') } }];
  }
  const { rows, info } = await paginate(Prescription, q.status ? { ...base, status: q.status } : base, {
    page: q.page, sort: { createdAt: -1 }, refine: (x) => x.populate('patient', 'name phone').populate('doctor', 'name specialization'),
  });
  const orders = await Order.find({ pharmacy: req.user._id, prescription: { $in: rows.map((p) => p._id) }, status: { $ne: 'cancelled' } });
  res.json({
    ...info,
    counts: await countByStatus(Prescription, base),
    prescriptions: rows.map((p) => {
      const order = orders.find((o) => String(o.prescription) === String(p._id));
      return { ...p.toObject(), order: order && { number: order.number, status: order.status } };
    }),
  });
});

// Walk-in: look up a prescription by the code the patient shows
router.get('/prescriptions/lookup/:code', async (req, res) => {
  const code = parse(zText(20), req.params.code).toUpperCase();
  const rx = await Prescription.findOne({ code }).populate('patient', 'name').populate('doctor', 'name');
  if (!rx) fail(404, 'No prescription has this code');
  if (rx.status === 'sent') fail(409, 'This prescription already has an online order. Handle it from Orders.');
  if (rx.status !== 'pending') fail(409, `This prescription is already ${rx.status}`);
  if (rx.expiresAt < new Date()) fail(409, 'This prescription has expired');
  res.json({ prescription: rx });
});

router.get('/orders', async (req, res) => {
  const q = parse(z.object({
    status: z.enum(['placed', 'processing', 'ready', 'in-transit', 'completed']).optional(), q: zOpt(80), page: zPage,
  }), req.query);
  const base = { pharmacy: req.user._id };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    base.$or = [{ number: rx }, { customerName: rx }];
  }
  const status = q.status === 'completed' ? { $in: ['delivered', 'cancelled'] } : q.status;
  const { rows, info } = await paginate(Order, status ? { ...base, status } : base, {
    page: q.page, sort: { createdAt: -1 }, refine: (x) => x.populate('prescription', 'code'),
  });
  res.json({ orders: rows, counts: await countByStatus(Order, base), ...info });
});

const ownOrder = async (req, session) => {
  const order = await Order.findOne({ _id: parse(zId, req.params.id), pharmacy: req.user._id }).session(session ?? null);
  if (!order) fail(404, 'Order not found');
  return order;
};

const MESSAGES = {
  processing: 'is being prepared', ready: 'is ready', 'in-transit': 'is on the way', delivered: 'is complete',
};

router.post('/orders/:id/action', async (req, res) => {
  const body = parse(z.object({
    action: z.enum(['accept', 'ready', 'dispatch', 'pay', 'complete', 'cancel', 'refund']),
    method: PAY.optional(), received: z.number().int().min(0).optional(), reason: zOpt(200),
  }), req.body);
  const { action } = body;

  if (action === 'cancel') {
    await ownOrder(req);
    if (!body.reason) fail(400, 'Please give a reason for cancelling');
    return res.json({ order: await cancelOrder(req.params.id, req.user._id, body.reason) });
  }

  const order = await tx(async (session) => {
    const o = await ownOrder(req, session);
    const need = (...allowed) => { if (!allowed.includes(o.status)) fail(409, `Not possible while the order is ${o.status}`); };
    if (action === 'accept') {
      need('placed');
      await reserveStock(o, req.user._id, session);
      o.status = 'processing';
    } else if (action === 'ready') {
      need('processing');
      o.status = 'ready';
    } else if (action === 'dispatch') {
      need('ready');
      if (o.fulfilment !== 'delivery') fail(409, 'This is a pickup order');
      o.status = 'in-transit';
    } else if (action === 'pay') {
      need('processing', 'ready', 'in-transit');
      if (o.payment.status !== 'unpaid') fail(409, 'This order is already paid');
      if (!body.method) fail(400, 'Choose a payment method');
      if (body.method === 'cash' && !(body.received >= o.total)) fail(400, 'Amount received is less than the total');
      o.payment = {
        status: 'paid', method: body.method, paidAt: new Date(),
        received: body.method === 'cash' ? body.received : o.total,
        change: body.method === 'cash' ? body.received - o.total : 0,
      };
    } else if (action === 'complete') {
      need(o.fulfilment === 'delivery' ? 'in-transit' : 'ready');
      if (o.payment.status !== 'paid') fail(409, 'Record the payment before completing the order');
      o.status = 'delivered';
      o.deliveredAt = new Date();
      if (o.prescription) await Prescription.updateOne({ _id: o.prescription }, { status: 'filled' }, { session });
    } else if (action === 'refund') {
      if (o.payment.status !== 'refund-due') fail(409, 'No refund is due');
      o.payment.status = 'refunded';
    }
    o.history.push({ status: action === 'pay' ? 'paid' : action === 'refund' ? 'refunded' : o.status, by: req.user._id });
    await o.save({ session });
    return o;
  });
  if (MESSAGES[order.status] && !['pay', 'refund'].includes(action)) {
    await notify(order.patient, 'Order update', `Order ${order.number} ${MESSAGES[order.status]}`, '/dashboard/prescriptions');
  }
  res.json({ order });
});

// Counter sale
router.post('/checkout', async (req, res) => {
  const d = parse(z.object({
    idempotencyKey: zText(60),
    customerName: zText(80),
    prescriptionCode: zOpt(20),
    items: z.array(z.object({ medicineId: zId, qty: z.number().int().min(1).max(500) })).min(1, 'The cart is empty').max(40),
    method: PAY,
    received: z.number().int().min(0).optional(),
  }), req.body);

  const existing = await Order.findOne({ pharmacy: req.user._id, idempotencyKey: d.idempotencyKey });
  if (existing) return res.json({ order: existing, duplicate: true });
  if (new Set(d.items.map((i) => i.medicineId)).size !== d.items.length) fail(400, 'Each medicine can appear only once in the cart');

  const { taxRate } = await getSettings();
  const number = await nextOrderNumber();
  let order;
  try {
    order = await tx(async (session) => {
      const items = await priceItems(req.user._id, d.items.map((i) => ({ medicine: i.medicineId, qty: i.qty })), session);
      let rx = null;
      if (d.prescriptionCode) {
        rx = await Prescription.findOne({ code: d.prescriptionCode.toUpperCase(), status: 'pending', expiresAt: { $gt: new Date() } }).session(session);
        if (!rx) fail(409, 'The prescription code is not valid for this sale');
      }
      for (const item of items.filter((i) => i.requiresPrescription)) {
        const prescribed = rx?.items.find((p) => String(p.medicine) === String(item.medicine));
        if (!prescribed) fail(409, `${item.name} needs a valid prescription`);
        if (item.qty > prescribed.quantity) fail(409, `Only ${prescribed.quantity} of ${item.name} are prescribed`);
      }
      // A code is only consumed when the sale actually dispenses something from it.
      const usesRx = rx && items.some((i) => rx.items.some((p) => String(p.medicine) === String(i.medicine)));
      const sums = totals(items, taxRate);
      if (d.method === 'cash' && !(d.received >= sums.total)) fail(400, 'Amount received is less than the total');

      const doc = new Order({
        number, pharmacy: req.user._id, source: 'counter', idempotencyKey: d.idempotencyKey,
        patient: usesRx ? rx.patient : undefined, prescription: usesRx ? rx._id : undefined,
        customerName: d.customerName, items, ...sums, status: 'delivered', deliveredAt: new Date(),
        payment: {
          status: 'paid', method: d.method, paidAt: new Date(),
          received: d.method === 'cash' ? d.received : sums.total,
          change: d.method === 'cash' ? d.received - sums.total : 0,
        },
        history: [{ status: 'delivered', by: req.user._id, note: 'Counter sale' }],
      });
      await reserveStock(doc, req.user._id, session);
      await doc.save({ session });
      if (usesRx) {
        const used = await Prescription.updateOne({ _id: rx._id, status: 'pending' }, { status: 'filled', pharmacy: req.user._id }, { session });
        if (!used.modifiedCount) fail(409, 'This prescription was just used');
      }
      return doc;
    });
  } catch (e) {
    if (e.code === 11000) {
      const same = await Order.findOne({ pharmacy: req.user._id, idempotencyKey: d.idempotencyKey });
      if (same) return res.json({ order: same, duplicate: true });
    }
    throw e;
  }
  res.status(201).json({ order });
});

router.get('/reports', async (req, res) => {
  const { from, to } = parse(z.object({ from: zDate, to: zDate })
    .refine((v) => v.from <= v.to, { path: ['to'], message: 'End date must be after start date' }), req.query);
  const days = Math.round((toDate(to) - toDate(from)) / 86400000) + 1;
  if (days > 366) fail(400, 'Choose a range of one year or less');

  const sold = (a, b) => Order.find({
    pharmacy: req.user._id, status: 'delivered', deliveredAt: { $gte: toDate(a), $lt: toDate(addDays(b, 1)) },
  });
  const [orders, before, inventory] = await Promise.all([
    sold(from, to), sold(addDays(from, -days), addDays(from, -1)), inventoryOf(req.user._id),
  ]);
  const count = (list) => ({
    revenue: list.reduce((s, o) => s + o.total, 0),
    orders: list.length,
    items: list.reduce((s, o) => s + o.items.reduce((n, i) => n + i.qty, 0), 0),
  });
  const byDay = new Map();
  for (let i = 0; i < days; i++) byDay.set(addDays(from, i), { date: addDays(from, i), revenue: 0, orders: 0, items: 0 });
  const byMed = new Map();
  for (const o of orders) {
    const day = byDay.get(localDate(o.deliveredAt));
    day.revenue += o.total;
    day.orders += 1;
    for (const i of o.items) {
      day.items += i.qty;
      const m = byMed.get(i.name) || { name: i.name, quantity: 0, revenue: 0 };
      m.quantity += i.qty;
      m.revenue += i.qty * i.price;
      byMed.set(i.name, m);
    }
  }
  res.json({
    totals: count(orders), previous: count(before), days: [...byDay.values()],
    top: [...byMed.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 10),
    alerts: inventory.filter((i) => i.level === 'low'),
  });
});

export default router;
