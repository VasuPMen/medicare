import { Router } from 'express';
import { z } from 'zod';
import { User, Appointment, Prescription, Order, Message } from '../models.js';
import { parse, fail, zId, zDate, zTime, zText, zOpt, requireAuth, requireRole, notify, getSettings, toDate, localDate, addDays } from '../lib.js';
import { freeSlots, priceItems, totals, nextOrderNumber, cancelOrder, tx } from '../services.js';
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
  const list = z.array(zText(150)).max(30);
  req.user.medicalHistory = parse(z.object({
    allergies: z.array(z.object({ name: zText(80), severity: z.enum(['mild', 'moderate', 'severe']) })).max(30),
    conditions: list,
    surgeries: list,
    familyHistory: list,
  }), req.body);
  await req.user.save();
  res.json({ user: publicUser(req.user) });
});

router.get('/doctors', async (req, res) => {
  const doctors = await User.find({ role: 'doctor', status: 'active' }).sort({ name: 1 }).select('name specialization');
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
  const today = localDate();
  res.json({ slots: date < today || date > addDays(today, 60) ? [] : await freeSlots(doctor, date) });
});

router.get('/appointments', async (req, res) => {
  const items = await Appointment.find({ patient: req.user._id }).sort({ startAt: -1 }).limit(100).populate('doctor', 'name specialization');
  res.json({ appointments: items });
});

async function assertSlot(doctor, date, time) {
  const today = localDate();
  if (date < today || date > addDays(today, 60) || !(await freeSlots(doctor, date)).includes(time)) {
    fail(409, 'That time is no longer available. Please pick another slot.');
  }
}
const clash = (err) => {
  if (err.code === 11000) fail(409, 'You or the doctor already have an appointment at that time');
  throw err;
};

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
    startAt: toDate(data.date, data.time), mode: data.mode, reason: data.reason,
  }).catch(clash);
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
  await notify(a.doctor, 'Appointment cancelled', `${req.user.name} cancelled ${a.date} at ${a.time}`, '/doctor-dashboard/appointments');
  res.json({ appointment: a });
});

router.post('/appointments/:id/reschedule', async (req, res) => {
  const { date, time } = parse(z.object({ date: zDate, time: zTime }), req.body);
  const a = await changeable(req);
  await assertSlot(await activeDoctor(String(a.doctor)), date, time);
  Object.assign(a, { date, time, startAt: toDate(date, time) });
  await a.save().catch(clash);
  await notify(a.doctor, 'Appointment rescheduled', `${req.user.name} moved to ${date} at ${time}`, '/doctor-dashboard/appointments');
  res.json({ appointment: a });
});

router.get('/prescriptions', async (req, res) => {
  const items = await Prescription.find({ patient: req.user._id }).sort({ createdAt: -1 }).limit(100)
    .populate('doctor', 'name specialization').populate('pharmacy', 'pharmacyName address');
  res.json({ prescriptions: items });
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
  await notify(rx.doctor, 'Refill requested', `${req.user.name} asked to refill ${rx.code}`, '/doctor-dashboard/prescriptions');
  res.json({ prescription: rx });
});

router.get('/orders', async (req, res) => {
  const orders = await Order.find({ patient: req.user._id }).sort({ createdAt: -1 }).limit(100).populate('pharmacy', 'pharmacyName address phone');
  res.json({ orders });
});

router.post('/orders/:id/cancel', async (req, res) => {
  const order = await own(Order, req.params.id, req.user._id, 'Order');
  if (order.status !== 'placed') fail(409, 'The pharmacy has started this order. Please contact them to cancel.');
  res.json({ order: await cancelOrder(order._id, req.user._id, 'Cancelled by patient') });
});

export default router;
