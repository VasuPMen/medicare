import { config } from '../config.js';
import { appointmentMail } from '../appointmentMail.js';
import { Router } from 'express';
import { z } from 'zod';
import { LabOrder, Report, User, Appointment, Prescription, Order, Message, ClinicalNote } from '../models.js';
import { parse, fail, historySchema, zId, zDate, zTime, zOpt, requireAuth, requireRole, notify, getSettings, toDate, paginate, zPage } from '../lib.js';
import { bookableSlots, assertSlot, slotClash, priceItems, totals, nextOrderNumber, cancelOrder, tx } from '../services.js';
import { publicUser } from './auth.js';

const router = Router();
router.use(requireAuth, requireRole('patient'));

const own = async (Model, id, patientId, label) => {
  const doc = await Model.findOne({ _id: parse(zId, id), patient: patientId });
  if (!doc) fail(404, `${label} not found`);
  return doc;
};

router.get('/overview', async (req, res) => {
  const me = req.user._id;
  const [upcoming, activeRx, unread, activeOrders, lastVitals] = await Promise.all([
    Appointment.find({ patient: me, status: 'scheduled', startAt: { $gt: new Date() } }).sort({ startAt: 1 }).populate('doctor', 'name specialization'),
    Prescription.find({ patient: me, status: { $in: ['pending', 'sent'] }, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).populate('doctor', 'name'),
    Message.countDocuments({ to: me, readAt: null }),
    Order.countDocuments({ patient: me, status: { $in: ['placed', 'processing', 'ready', 'in-transit'] } }),
    Appointment.findOne({ patient: me, 'vitals.heartRate': { $exists: true } }).sort({ startAt: -1 }),
  ]);
  res.json({ upcoming, activeRx, unread, activeOrders, vitals: lastVitals?.vitals ?? null, vitalsAt: lastVitals?.date });
});

router.put('/history', async (req, res) => {
  req.user.medicalHistory = parse(historySchema, req.body);
  await req.user.save();
  res.json({ user: publicUser(req.user) });
});

router.get('/notes', async (req, res) => {
  const notes = await ClinicalNote.find({ patient: req.user._id, shared: true }).sort({ createdAt: -1 }).limit(100).populate('doctor', 'name specialization');
  res.json({ notes });
});

router.get('/doctors', async (req, res) => {
  const doctors = await User.find({ role: 'doctor', status: 'active' }).sort({ name: 1 }).select('name specialization fee availability.days availability.leaves');
  res.json({ doctors });
});

const activeDoctor = async (id) => {
  const doctor = await User.findOne({ _id: parse(zId, id), role: 'doctor', status: 'active' });
  if (!doctor) fail(404, 'Doctor not found');
  return doctor;
};

router.get('/doctors/:id/slots', async (req, res) => {
  const date = parse(zDate, req.query.date);
  const doctor = await activeDoctor(req.params.id);
  res.json({ slots: await bookableSlots(doctor, date) });
});

router.get('/appointments', async (req, res) => {
  const q = parse(z.object({ view: z.enum(['upcoming', 'past']).optional(), page: zPage }), req.query);
  const base = { patient: req.user._id };
  const views = { upcoming: { status: 'scheduled' }, past: { status: { $ne: 'scheduled' } } };
  const { rows, info } = await paginate(Appointment, { ...base, ...views[q.view] }, {
    page: q.page,
    sort: { startAt: q.view === 'upcoming' ? 1 : -1 },
    refine: (x) => x.populate('doctor', 'name specialization'),
  });
  const [upcoming, past] = await Promise.all(['upcoming', 'past'].map((v) => Appointment.countDocuments({ ...base, ...views[v] })));
  res.json({ appointments: rows, counts: { upcoming, past }, ...info });
});

router.post('/appointments', async (req, res) => {
  const data = parse(z.object({
    doctorId: zId, date: zDate, time: zTime,
    mode: z.enum(['in-person', 'chat']),
    reason: z.string().trim().min(10, 'Describe the reason in at least 10 characters').max(500),
  }), req.body);
  const doctor = await activeDoctor(data.doctorId);
  await assertSlot(doctor, data.date, data.time);
  const appointment = await Appointment.create({
    patient: req.user._id, doctor: doctor._id, date: data.date, time: data.time,
    startAt: toDate(data.date, data.time), mode: data.mode, reason: data.reason, fee: doctor.fee || 0,
  }).catch(slotClash);
  appointmentMail(appointment, 'booked');
  await notify(doctor._id, 'New appointment', `${req.user.name} booked ${data.date} at ${data.time}`, '/doctor-dashboard/appointments');
  res.status(201).json({ appointment });
});

async function changeable(req) {
  const a = await own(Appointment, req.params.id, req.user._id, 'Appointment');
  if (a.status !== 'scheduled') fail(409, `This appointment is already ${a.status}`);
  const { cancelCutoffHours } = await getSettings();
  if (a.startAt - Date.now() < cancelCutoffHours * 3600000) {
    fail(409, `Changes are allowed only until ${cancelCutoffHours} hours before the appointment`);
  }
  return a;
}

router.post('/appointments/:id/cancel', async (req, res) => {
  const a = await changeable(req);
  a.status = 'cancelled';
  a.cancelReason = 'Cancelled by patient';
  await a.save();
  appointmentMail(a, 'cancelled');
  await notify(a.doctor, 'Appointment cancelled', `${req.user.name} cancelled ${a.date} at ${a.time}`, '/doctor-dashboard/appointments');
  res.json({ appointment: a });
});

router.post('/appointments/:id/reschedule', async (req, res) => {
  const { date, time } = parse(z.object({ date: zDate, time: zTime }), req.body);
  const a = await changeable(req);
  await assertSlot(await activeDoctor(String(a.doctor)), date, time);
  Object.assign(a, { date, time, startAt: toDate(date, time) });
  await a.save().catch(slotClash);
  appointmentMail(a, 'rescheduled');
  await notify(a.doctor, 'Appointment rescheduled', `${req.user.name} moved to ${date} at ${time}`, '/doctor-dashboard/appointments');
  res.json({ appointment: a });
});

router.get('/prescriptions', async (req, res) => {
  const q = parse(z.object({ view: z.enum(['active', 'history']).optional(), page: zPage }), req.query);
  const base = { patient: req.user._id };
  const active = [{ status: 'sent' }, { status: 'pending', expiresAt: { $gt: new Date() } }];
  const views = { active: { $or: active }, history: { $nor: active } };
  const { rows, info } = await paginate(Prescription, { ...base, ...views[q.view] }, {
    page: q.page,
    sort: { createdAt: -1 },
    refine: (x) => x.populate('doctor', 'name specialization').populate('pharmacy', 'pharmacyName address'),
  });
  const [current, history] = await Promise.all(['active', 'history'].map((v) => Prescription.countDocuments({ ...base, ...views[v] })));
  res.json({ prescriptions: rows, counts: { active: current, history }, ...info });
});

const linesOf = (rx) => rx.items.map((i) => ({ medicine: i.medicine, name: i.name, qty: i.quantity }));

const sendable = async (req) => {
  const rx = await own(Prescription, req.params.id, req.user._id, 'Prescription');
  if (rx.status !== 'pending') fail(409, `This prescription is already ${rx.status}`);
  if (rx.expiresAt < new Date()) fail(409, 'This prescription has expired. Please request a refill.');
  return rx;
};

router.get('/prescriptions/:id/pharmacies', async (req, res) => {
  const rx = await sendable(req);
  const { taxRate } = await getSettings();
  const pharmacies = await User.find({ role: 'pharmacy', status: 'active' });
  const options = await Promise.all(pharmacies.map(async (p) => {
    const base = { id: p._id, name: p.pharmacyName || p.name, address: p.address, phone: p.phone };
    try {
      const items = await priceItems(p._id, linesOf(rx));
      const short = items.filter((i) => i.available < i.qty).map((i) => i.name);
      return { ...base, available: !short.length, total: totals(items, taxRate).total, note: short.length ? `Low on ${short.join(', ')}` : '' };
    } catch {
      return { ...base, available: false, total: null, note: 'Does not stock all medicines' };
    }
  }));
  options.sort((a, b) => b.available - a.available);
  res.json({ pharmacies: options });
});

router.post('/prescriptions/:id/send', async (req, res) => {
  const data = parse(z.object({
    pharmacyId: zId, fulfilment: z.enum(['pickup', 'delivery']), address: zOpt(250), phone: zOpt(20),
  }).refine((v) => v.fulfilment !== 'delivery' || (v.address && v.phone), { path: ['address'], message: 'Delivery needs an address and phone number' }), req.body);
  const rx = await sendable(req);
  const pharmacy = await User.findOne({ _id: data.pharmacyId, role: 'pharmacy', status: 'active' });
  if (!pharmacy) fail(404, 'Pharmacy not found');
  const items = await priceItems(pharmacy._id, linesOf(rx));
  if (items.some((i) => i.available < i.qty)) fail(409, 'This pharmacy does not have enough stock. Please choose another.');
  const { taxRate } = await getSettings();
  const number = await nextOrderNumber();

  const order = await tx(async (session) => {
    const locked = await Prescription.updateOne({ _id: rx._id, status: 'pending' }, { status: 'sent', pharmacy: pharmacy._id }, { session });
    if (!locked.modifiedCount) fail(409, 'This prescription was already sent');
    const [o] = await Order.create([{
      number, pharmacy: pharmacy._id, patient: req.user._id, customerName: req.user.name, prescription: rx._id,
      items, ...totals(items, taxRate), fulfilment: data.fulfilment,
      address: data.fulfilment === 'delivery' ? data.address : undefined,
      phone: data.phone || req.user.phone,
      history: [{ status: 'placed', by: req.user._id }],
    }], { session });
    return o;
  });
  await notify(pharmacy._id, 'New order', `${req.user.name} sent order ${number}`, '/pharmacy-dashboard/orders');
  res.status(201).json({ order });
});

router.post('/prescriptions/:id/refill', async (req, res) => {
  const rx = await own(Prescription, req.params.id, req.user._id, 'Prescription');
  if (rx.status === 'sent' || rx.status === 'cancelled') fail(409, 'A refill cannot be requested for this prescription');
  if (rx.status === 'pending' && rx.expiresAt > new Date()) fail(409, 'This prescription is still valid');
  if (rx.refillStatus === 'requested') fail(409, 'A refill request is already waiting for the doctor');
  if (rx.refillStatus === 'approved') fail(409, 'This prescription was already refilled');
  rx.refillStatus = 'requested';
  await rx.save();
  await notify(rx.doctor, 'Refill requested', `${req.user.name} asked to refill ${rx.code}`, `/doctor-dashboard/patients/${req.user._id}`);
  res.json({ prescription: rx });
});

router.get('/orders', async (req, res) => {
  const { page } = parse(z.object({ page: zPage }), req.query);
  const { rows, info } = await paginate(Order, { patient: req.user._id }, {
    page, sort: { createdAt: -1 }, refine: (x) => x.populate('pharmacy', 'pharmacyName address phone licenseNumber'),
  });
  res.json({ orders: rows, ...info });
});

router.post('/orders/:id/cancel', async (req, res) => {
  const order = await own(Order, req.params.id, req.user._id, 'Order');
  if (order.status !== 'placed') fail(409, 'The pharmacy has started this order. Please contact them to cancel.');
  res.json({ order: await cancelOrder(order._id, req.user._id, 'Cancelled by patient') });
});

router.get('/labs', async (req, res) => {
  res.json({ labs: await User.find({ role: 'lab', status: 'active' }).sort({ labName: 1 }).select('labName address phone') });
});

router.get('/lab-orders', async (req, res) => {
  const q = parse(z.object({ page: zPage }), req.query);
  const { rows, info } = await paginate(LabOrder, { patient: req.user._id }, {
    page: q.page,
    sort: { createdAt: -1 },
    refine: (x) => x.populate('doctor', 'name').populate('lab', 'labName address phone').populate('refunds.lab', 'labName'),
  });
  const files = await Report.find({ labOrder: { $in: rows.map((o) => o._id) }, patient: req.user._id }).select('labOrder title extension');
  res.json({ orders: rows.map((o) => ({ ...o.toObject(), files: files.filter((f) => String(f.labOrder) === String(o._id)) })), ...info });
});

router.post('/lab-orders/:id/send', async (req, res) => {
  const { labId } = parse(z.object({ labId: zId }), req.body);
  const lab = await User.findOne({ _id: labId, role: 'lab', status: 'active' });
  if (!lab) fail(404, 'Laboratory not found');
  const order = await LabOrder.findOneAndUpdate({ _id: parse(zId, req.params.id), patient: req.user._id, status: 'ordered' }, { status: 'sent', lab: lab._id });
  if (!order) fail(409, 'This order cannot be sent');
  await notify(lab._id, 'New test order', `${req.user.name} sent ${order.code}`, '/lab-dashboard/orders');
  res.json({ ok: true });
});

router.post('/lab-orders/:id/withdraw', async (req, res) => {
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.id), patient: req.user._id, status: 'sent', 'payment.status': 'unpaid' },
    { status: 'ordered', $unset: { lab: 1 } },
  );
  if (!order) fail(409, 'This order can no longer be withdrawn');
  await notify(order.lab, 'Order withdrawn', `${req.user.name} withdrew ${order.code}`, '/lab-dashboard/orders');
  res.json({ ok: true });
});

// No money moves and no card details are asked for. Real payments need a payment provider.
const demoMethod = (req) => {
  if (!config.demoPayments) fail(403, 'Online payment is not available. Please pay at the counter.');
  const { method } = parse(z.object({ method: z.enum(['upi', 'card']) }), req.body);
  return { upi: 'UPI (demo)', card: 'Card (demo)' }[method];
};

router.post('/appointments/:id/pay', async (req, res) => {
  const method = demoMethod(req);
  const a = await Appointment.findOneAndUpdate(
    { _id: parse(zId, req.params.id), patient: req.user._id, 'bill.status': 'unpaid' },
    { 'bill.status': 'paid', 'bill.method': method, 'bill.paidAt': new Date() },
  );
  if (!a) fail(409, 'This visit has no unpaid bill');
  await notify(a.doctor, 'Bill paid', `${req.user.name} paid ${a.bill.number} by ${method}`, `/doctor-dashboard/appointments/${a._id}`);
  res.json({ ok: true });
});

router.post('/lab-orders/:id/pay', async (req, res) => {
  const method = demoMethod(req);
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.id), patient: req.user._id, status: { $in: ['sent', 'collected', 'completed'] }, 'payment.status': 'unpaid' },
    { payment: { status: 'paid', method, paidAt: new Date() } },
  );
  if (!order) fail(409, 'This order has nothing to pay');
  await notify(order.lab, 'Order paid', `${order.code} was paid by ${method}`, '/lab-dashboard/orders');
  res.json({ ok: true });
});

export default router;
