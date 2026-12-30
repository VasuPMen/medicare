// Administrators manage accounts and operations. Medical contents are never returned here.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, Appointment, Order, Medicine, Audit, Prescription, LabTest, LabOrder } from '../models.js';
import { parse, fail, zId, zText, zOpt, zEmail, zPassword, requireAuth, requireRole, notify, audit, getSettings, escapeRegex, localDate, addDays, toDate, paginate, countByStatus, zPage } from '../lib.js';
import { closeOpenWork, cancelOrder } from '../services.js';
import { publicUser } from './auth.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

router.get('/overview', async (req, res) => {
  const start = addDays(localDate(), -13);
  const [roles, appointments, orders, prescriptions, delivered, recent, activity] = await Promise.all([
    User.aggregate([{ $match: { status: { $ne: 'removed' } } }, { $group: { _id: '$role', count: { $sum: 1 } } }]),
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
    appointments, orders, prescriptions, revenue: delivered[0]?.total ?? 0, days,
    activity,
  });
});

router.get('/users', async (req, res) => {
  const q = parse(z.object({ q: zOpt(80), role: z.enum(['patient', 'doctor', 'pharmacy', 'lab', 'admin']).optional(), status: z.enum(['active', 'suspended']).optional(), page: zPage }), req.query);
  const filter = { status: { $ne: 'removed' } };
  if (q.role) filter.role = q.role;
  if (q.status) filter.status = q.status;
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { pharmacyName: rx }, { labName: rx }];
  }
  const { rows, info } = await paginate(User, filter, { page: q.page, sort: { createdAt: -1 } });
  res.json({ users: rows.map((u) => ({ ...publicUser(u), medicalHistory: undefined, createdAt: u.createdAt })), ...info });
});

const accountFields = {
  name: zText(80),
  email: zEmail,
  phone: zOpt(20),
  specialization: zOpt(80),
  fee: z.number().int().min(0).max(10000000).optional(),
  pharmacyName: zOpt(100),
  labName: zOpt(100),
  licenseNumber: zOpt(60),
  address: zOpt(250),
};

/** Fields each role cannot be without. */
const needs = { patient: [], doctor: ['specialization', 'licenseNumber'], pharmacy: ['pharmacyName', 'licenseNumber', 'address'], lab: ['labName', 'licenseNumber', 'address'] };
const requireFields = (role, v, ctx) => {
  for (const key of needs[role]) if (!v[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required' });
};

const accountSchema = z.object({ role: z.enum(['patient', 'doctor', 'pharmacy', 'lab']), password: zPassword, ...accountFields })
  .superRefine((v, ctx) => requireFields(v.role, v, ctx));

router.post('/users', async (req, res) => {
  const { password, ...data } = parse(accountSchema, req.body);
  if (await User.exists({ email: data.email })) fail(409, 'An account with this email already exists');
  const user = await User.create({ ...data, passwordHash: await bcrypt.hash(password, 11) });
  await audit(req.user._id, `Added ${user.role}`, `${user.name} (${user.email})`);
  res.status(201).json({ user: { id: user._id } });
});

const managedUser = async (id) => {
  const user = await User.findOne({ _id: parse(zId, id), status: { $ne: 'removed' } });
  if (!user) fail(404, 'User not found');
  if (user.role === 'admin') fail(403, 'Administrator accounts cannot be changed here');
  return user;
};

// The role never changes: a different role is a different account.
router.put('/users/:id', async (req, res) => {
  const user = await managedUser(req.params.id);
  const data = parse(z.object(accountFields).superRefine((v, ctx) => requireFields(user.role, v, ctx)), req.body);
  if (await User.exists({ email: data.email, _id: { $ne: user._id } })) fail(409, 'An account with this email already exists');
  user.set(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)));
  await user.save();
  await notify(user._id, 'Account updated', 'The administrator updated your account details', '/profile');
  await audit(req.user._id, `Edited ${user.role}`, `${user.name} (${user.email})`);
  res.json({ ok: true });
});

const labTestSchema = z.object({ name: zText(100), price: z.number().int().min(0).max(10000000), active: z.boolean().default(true) });
const sameName = (name, except) => LabTest.exists({ name: new RegExp('^' + escapeRegex(name) + '$', 'i'), _id: { $ne: except } });

router.get('/lab-refunds', async (req, res) => {
  const orders = await LabOrder.find({ 'refunds.status': 'due' }).select('code patient refunds').populate('patient', 'name').populate('refunds.lab', 'labName status');
  res.json({
    refunds: orders.flatMap((o) => o.refunds.filter((r) => r.status === 'due' && r.lab?.status !== 'active')
      .map((r) => ({ id: r._id, orderId: o._id, code: o.code, patient: o.patient, lab: r.lab?.labName, amount: r.amount, method: r.method }))),
  });
});

router.post('/lab-refunds/:orderId/:refundId', async (req, res) => {
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.orderId), refunds: { $elemMatch: { _id: parse(zId, req.params.refundId), status: 'due' } } },
    { 'refunds.$.status': 'refunded', 'refunds.$.refundedAt': new Date() },
  );
  if (!order) fail(409, 'There is no refund to pay');
  await notify(order.patient, 'Refund paid', `Your payment for ${order.code} was refunded`, '/dashboard/lab-tests');
  await audit(req.user._id, 'Recorded lab refund', order.code);
  res.json({ ok: true });
});

router.post('/lab-tests', async (req, res) => {
  const data = parse(labTestSchema, req.body);
  if (await sameName(data.name)) fail(409, 'This test already exists');
  const test = await LabTest.create(data);
  await audit(req.user._id, 'Added lab test', test.name);
  res.status(201).json({ test });
});

router.put('/lab-tests/:id', async (req, res) => {
  const id = parse(zId, req.params.id);
  const data = parse(labTestSchema, req.body);
  if (await sameName(data.name, id)) fail(409, 'This test already exists');
  const test = await LabTest.findByIdAndUpdate(id, data, { returnDocument: 'after' });
  if (!test) fail(404, 'Test not found');
  await audit(req.user._id, 'Edited lab test', test.name);
  res.json({ test });
});

// Each specialty with the number of doctors who have it.
router.get('/specialties', async (req, res) => {
  const [settings, used] = await Promise.all([
    getSettings(),
    User.aggregate([{ $match: { role: 'doctor', status: { $ne: 'removed' } } }, { $group: { _id: '$specialization', doctors: { $sum: 1 } } }]),
  ]);
  res.json({ specialties: settings.specialties.map((name) => ({ name, doctors: used.find((u) => u._id === name)?.doctors ?? 0 })) });
});

router.post('/specialties', async (req, res) => {
  const { name } = parse(z.object({ name: zText(80) }), req.body);
  const settings = await getSettings();
  if (settings.specialties.some((s) => s.toLowerCase() === name.toLowerCase())) fail(409, 'This specialty already exists');
  settings.specialties.push(name);
  await settings.save();
  await audit(req.user._id, 'Added specialty', name);
  res.status(201).json({ name });
});

const findSpecialty = (settings, name) => {
  const found = settings.specialties.find((s) => s === name);
  if (!found) fail(404, 'Specialty not found');
  return found;
};

// Renaming carries the doctors along with it.
router.post('/specialties/rename', async (req, res) => {
  const { from, to } = parse(z.object({ from: zText(80), to: zText(80) }), req.body);
  const settings = await getSettings();
  findSpecialty(settings, from);
  if (settings.specialties.some((s) => s !== from && s.toLowerCase() === to.toLowerCase())) fail(409, 'This specialty already exists');
  settings.specialties = settings.specialties.map((s) => (s === from ? to : s));
  await settings.save();
  await User.updateMany({ role: 'doctor', specialization: from }, { specialization: to });
  await audit(req.user._id, 'Renamed specialty', `${from} to ${to}`);
  res.json({ ok: true });
});

router.post('/specialties/remove', async (req, res) => {
  const { name } = parse(z.object({ name: zText(80) }), req.body);
  const settings = await getSettings();
  findSpecialty(settings, name);
  const used = await User.countDocuments({ role: 'doctor', specialization: name, status: { $ne: 'removed' } });
  if (used) fail(409, `${used} ${used === 1 ? 'doctor uses' : 'doctors use'} this specialty. Change their specialty first, or rename it.`);
  if (settings.specialties.length === 1) fail(409, 'At least one specialty is needed');
  settings.specialties = settings.specialties.filter((s) => s !== name);
  await settings.save();
  await audit(req.user._id, 'Removed specialty', name);
  res.json({ ok: true });
});

router.post('/users/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'suspended']) }), req.body);
  const user = await managedUser(req.params.id);
  if (user.status === status) fail(409, `This account is already ${status}`);
  user.status = status;
  await user.save();
  if (status === 'suspended') await closeOpenWork(user, req.user._id);
  else await notify(user._id, 'Account active', 'Your account has been reactivated', '/');
  await audit(req.user._id, `${status === 'active' ? 'Reactivated' : 'Suspended'} ${user.role}`, `${user.name} (${user.email})`);
  res.json({ ok: true });
});

// Removal hides the account for good but keeps past records, which others still need.
router.delete('/users/:id', async (req, res) => {
  const user = await managedUser(req.params.id);
  if (user.role === 'pharmacy' && await Order.exists({ pharmacy: user._id, status: 'in-transit' })) {
    fail(409, 'This pharmacy has orders out for delivery. Remove it after they are delivered.');
  }
  const { email } = user;
  user.status = 'removed';
  user.removedEmail = email;
  user.email = `removed-${user._id}@removed.invalid`;
  await user.save();
  await closeOpenWork(user, req.user._id, 'Account removed by the administrator');
  if (user.role === 'patient') await Prescription.updateMany({ patient: user._id, status: 'pending' }, { status: 'cancelled' });
  if (user.role === 'doctor') await Prescription.updateMany({ doctor: user._id, refillStatus: 'requested' }, { refillStatus: 'declined' });
  await audit(req.user._id, `Removed ${user.role}`, `${user.name} (${email})`);
  res.json({ ok: true });
});

router.get('/appointments', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['scheduled', 'completed', 'cancelled', 'no-show']).optional(), q: zOpt(80), page: zPage }), req.query);
  const base = {};
  if (q.q) {
    const ids = await User.find({ name: new RegExp(escapeRegex(q.q), 'i') }).distinct('_id');
    base.$or = [{ patient: { $in: ids } }, { doctor: { $in: ids } }];
  }
  const { rows, info } = await paginate(Appointment, q.status ? { ...base, status: q.status } : base, {
    page: q.page,
    sort: { startAt: -1 },
    refine: (x) => x.select('date time mode status cancelReason fee bill patient doctor').populate('patient', 'name').populate('doctor', 'name specialization'),
  });
  res.json({ appointments: rows, counts: await countByStatus(Appointment, base), ...info });
});

const OPEN = ['placed', 'processing', 'ready', 'in-transit'];

// Without a pharmacy: every pharmacy with its totals. With one: a page of its orders.
router.get('/orders', async (req, res) => {
  const q = parse(z.object({
    pharmacy: zId.optional(), status: z.enum([...OPEN, 'delivered', 'cancelled']).optional(), q: zOpt(80), page: zPage,
  }), req.query);
  if (!q.pharmacy) {
    const [pharmacies, totals] = await Promise.all([
      User.find({ role: 'pharmacy', status: { $ne: 'removed' } }).sort({ pharmacyName: 1 }).select('pharmacyName name address status'),
      Order.aggregate([{ $group: {
        _id: '$pharmacy',
        orders: { $sum: 1 },
        open: { $sum: { $cond: [{ $in: ['$status', OPEN] }, 1, 0] } },
        sales: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] } },
      } }]),
    ]);
    return res.json({ pharmacies: pharmacies.map((p) => {
      const t = totals.find((x) => String(x._id) === String(p._id));
      return { _id: p._id, pharmacyName: p.pharmacyName, address: p.address, status: p.status, orders: t?.orders ?? 0, open: t?.open ?? 0, sales: t?.sales ?? 0 };
    }) });
  }
  const filter = { pharmacy: q.pharmacy };
  if (q.status) filter.status = q.status;
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ number: rx }, { customerName: rx }];
  }
  const { rows, info } = await paginate(Order, filter, { page: q.page, sort: { createdAt: -1 } });
  res.json({
    ...info,
    orders: rows.map((o) => ({
      _id: o._id, number: o.number, customerName: o.customerName, total: o.total, status: o.status,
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

/** Categories added by the administrator, plus any already used by a medicine. */
const allCategories = async () => {
  const [{ categories }, used] = await Promise.all([getSettings(), Medicine.distinct('category')]);
  return [...new Set([...categories, ...used])].sort((a, b) => a.localeCompare(b));
};

router.get('/medicines', async (req, res) => {
  const [medicines, categories] = await Promise.all([Medicine.find().sort({ name: 1 }), allCategories()]);
  res.json({ medicines, categories });
});

router.post('/categories', async (req, res) => {
  const { name } = parse(z.object({ name: zText(60) }), req.body);
  if ((await allCategories()).some((c) => c.toLowerCase() === name.toLowerCase())) fail(409, 'This category already exists');
  const settings = await getSettings();
  settings.categories.push(name);
  await settings.save();
  await audit(req.user._id, 'Added category', name);
  res.status(201).json({ name });
});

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

router.get('/audit', async (req, res) => {
  const { page } = parse(z.object({ page: zPage }), req.query);
  const { rows, info } = await paginate(Audit, {}, { page, sort: { createdAt: -1 }, refine: (q) => q.populate('actor', 'name') });
  res.json({ entries: rows, ...info });
});

export default router;
