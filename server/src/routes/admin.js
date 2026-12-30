// Administrators manage accounts and operations. Medical contents are never returned here.
import { Router } from 'express';
import { z } from 'zod';
import { User, Appointment, Order, Medicine, Audit, Prescription } from '../models.js';
import { parse, fail, zId, zText, zOpt, requireAuth, requireRole, notify, audit, getSettings, escapeRegex, localDate, addDays, toDate } from '../lib.js';
import { closeOpenWork, cancelOrder } from '../services.js';
import { publicUser } from './auth.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

router.get('/overview', async (req, res) => {
  const start = addDays(localDate(), -13);
  const [roles, pending, appointments, orders, prescriptions, delivered, recent, activity] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    User.find({ status: 'pending' }).sort({ createdAt: 1 }),
    Appointment.countDocuments({ status: 'scheduled' }),
    Order.countDocuments({ status: { $in: ['placed', 'processing', 'ready', 'in-transit'] } }),
    Prescription.countDocuments(),
    Order.aggregate([{ $match: { status: 'delivered' } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
    Order.find({ status: 'delivered', deliveredAt: { $gte: toDate(start) } }).select('total deliveredAt'),
    Audit.find().sort({ createdAt: -1 }).limit(6).populate('actor', 'name'),
  ]);
  const days = Array.from({ length: 14 }, (_, i) => ({ date: addDays(start, i), revenue: 0, orders: 0 }));
  for (const o of recent) {
    const d = days.find((x) => x.date === localDate(o.deliveredAt));
    if (d) { d.revenue += o.total; d.orders += 1; }
  }
  res.json({
    counts: Object.fromEntries(roles.map((r) => [r._id, r.count])),
    pending: pending.map(publicUser),
    appointments, orders, prescriptions, revenue: delivered[0]?.total ?? 0, days,
    activity,
  });
});

router.get('/users', async (req, res) => {
  const q = parse(z.object({ q: zOpt(80), role: z.enum(['patient', 'doctor', 'pharmacy', 'admin']).optional(), status: z.enum(['active', 'pending', 'suspended']).optional() }), req.query);
  const filter = {};
  if (q.role) filter.role = q.role;
  if (q.status) filter.status = q.status;
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { pharmacyName: rx }];
  }
  const users = await User.find(filter).sort({ createdAt: -1 }).limit(500);
  res.json({ users: users.map((u) => ({ ...publicUser(u), medicalHistory: undefined, createdAt: u.createdAt })) });
});

router.post('/users/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'suspended']) }), req.body);
  const user = await User.findById(parse(zId, req.params.id));
  if (!user) fail(404, 'User not found');
  if (user.role === 'admin') fail(403, 'Administrator accounts cannot be changed here');
  if (user.status === status) fail(409, `This account is already ${status}`);
  const was = user.status;
  user.status = status;
  await user.save();
  if (status === 'suspended') await closeOpenWork(user, req.user._id);
  else await notify(user._id, 'Account active', 'Your account has been approved', '/');
  const verb = status === 'active' ? (was === 'pending' ? 'Approved' : 'Reactivated') : (was === 'pending' ? 'Rejected' : 'Suspended');
  await audit(req.user._id, `${verb} ${user.role}`, `${user.name} (${user.email})`);
  res.json({ ok: true });
});

router.get('/appointments', async (req, res) => {
  const items = await Appointment.find().sort({ startAt: -1 }).limit(500)
    .select('date time mode status cancelReason patient doctor')
    .populate('patient', 'name').populate('doctor', 'name specialization');
  res.json({ appointments: items });
});

router.post('/appointments/:id/cancel', async (req, res) => {
  const { reason } = parse(z.object({ reason: zText(200) }), req.body);
  const a = await Appointment.findOneAndUpdate(
    { _id: parse(zId, req.params.id), status: 'scheduled' }, { status: 'cancelled', cancelReason: reason }, { returnDocument: 'after' },
  );
  if (!a) fail(409, 'Only a scheduled appointment can be cancelled');
  await notify(a.patient, 'Appointment cancelled', `${a.date} at ${a.time}: ${reason}`, '/dashboard/appointments');
  await notify(a.doctor, 'Appointment cancelled', `${a.date} at ${a.time}: ${reason}`, '/doctor-dashboard/appointments');
  await audit(req.user._id, 'Cancelled appointment', `${a.date} ${a.time}: ${reason}`);
  res.json({ ok: true });
});

router.get('/orders', async (req, res) => {
  const orders = await Order.find().sort({ createdAt: -1 }).limit(500).populate('pharmacy', 'pharmacyName name');
  res.json({
    orders: orders.map((o) => ({
      _id: o._id, number: o.number, pharmacy: o.pharmacy, customerName: o.customerName, total: o.total, status: o.status,
      payment: o.payment.status, source: o.source, createdAt: o.createdAt, itemCount: o.items.reduce((s, i) => s + i.qty, 0),
    })),
  });
});

router.post('/orders/:id/cancel', async (req, res) => {
  const { reason } = parse(z.object({ reason: zText(200) }), req.body);
  const order = await cancelOrder(parse(zId, req.params.id), req.user._id, reason);
  await audit(req.user._id, 'Cancelled order', `${order.number}: ${reason}`);
  res.json({ ok: true });
});

const medicineSchema = z.object({ name: zText(100), category: zText(60), requiresPrescription: z.boolean(), active: z.boolean() });
const duplicate = (e) => {
  if (e.code === 11000) fail(409, 'A medicine with this name already exists');
  throw e;
};

router.get('/medicines', async (req, res) => res.json({ medicines: await Medicine.find().sort({ name: 1 }) }));

router.post('/medicines', async (req, res) => {
  const medicine = await Medicine.create(parse(medicineSchema, req.body)).catch(duplicate);
  await audit(req.user._id, 'Added medicine', medicine.name);
  res.status(201).json({ medicine });
});

router.put('/medicines/:id', async (req, res) => {
  const data = parse(medicineSchema, req.body);
  const medicine = await Medicine.findByIdAndUpdate(parse(zId, req.params.id), data, { returnDocument: 'after', runValidators: true }).catch(duplicate);
  if (!medicine) fail(404, 'Medicine not found');
  await audit(req.user._id, 'Updated medicine', medicine.name);
  res.json({ medicine });
});

router.put('/settings', async (req, res) => {
  const data = parse(z.object({
    taxRate: z.number().min(0).max(50),
    slotMinutes: z.union([z.literal(15), z.literal(20), z.literal(30), z.literal(45), z.literal(60)]),
    cancelCutoffHours: z.number().int().min(0).max(72),
    prescriptionValidDays: z.number().int().min(1).max(365),
    specialties: z.array(zText(60)).min(1).max(40),
  }), req.body);
  const settings = await getSettings();
  Object.assign(settings, data);
  await settings.save();
  await audit(req.user._id, 'Changed settings', `Tax ${data.taxRate}%, slot ${data.slotMinutes} min`);
  res.json({ settings });
});

router.get('/audit', async (req, res) => {
  res.json({ entries: await Audit.find().sort({ createdAt: -1 }).limit(300).populate('actor', 'name') });
});

export default router;
