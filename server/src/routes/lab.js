// A laboratory sees only the orders sent to it, and only the files it uploaded.
import { Router } from 'express';
import { z } from 'zod';
import { LabOrder, Report, User } from '../models.js';
import { parse, fail, zId, zText, zOpt, zPage, paginate, requireAuth, requireRole, notify, escapeRegex, localDate, toDate } from '../lib.js';
import { sendMail } from '../mail.js';
import { config } from '../config.js';
import { readUpload, uploadParser } from './reports.js';
import { returnToPatient } from '../labOrders.js';

const router = Router();
router.use(requireAuth, requireRole('lab'));

const VIEWS = { new: ['sent'], collected: ['collected'], completed: ['completed'] };

router.get('/overview', async (req, res) => {
  const mine = { lab: req.user._id };
  const [waiting, collected, today, unpaid] = await Promise.all([
    LabOrder.countDocuments({ ...mine, status: 'sent' }),
    LabOrder.countDocuments({ ...mine, status: 'collected' }),
    LabOrder.countDocuments({ ...mine, status: 'completed', completedAt: { $gte: toDate(localDate()) } }),
    LabOrder.countDocuments({ ...mine, status: { $in: ['sent', 'collected', 'completed'] }, 'payment.status': 'unpaid' }),
  ]);
  res.json({ waiting, collected, today, unpaid });
});

router.get('/refunds', async (req, res) => {
  const orders = await LabOrder.find({ refunds: { $elemMatch: { lab: req.user._id, status: 'due' } } }).populate('patient', 'name phone');
  res.json({
    refunds: orders.flatMap((o) => o.refunds.filter((r) => String(r.lab) === String(req.user._id) && r.status === 'due')
      .map((r) => ({ id: r._id, orderId: o._id, code: o.code, patient: o.patient, amount: r.amount, method: r.method }))),
  });
});

router.post('/orders/:id/refunds/:refundId', async (req, res) => {
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.id), refunds: { $elemMatch: { _id: parse(zId, req.params.refundId), lab: req.user._id, status: 'due' } } },
    { 'refunds.$.status': 'refunded', 'refunds.$.refundedAt': new Date() },
  );
  if (!order) fail(409, 'There is no refund to pay');
  await notify(order.patient, 'Refund paid', `${req.user.labName} refunded your payment for ${order.code}`, '/dashboard/lab-tests');
  res.json({ ok: true });
});

router.get('/orders', async (req, res) => {
  const q = parse(z.object({ view: z.enum(['new', 'collected', 'completed']).default('new'), q: zOpt(80), page: zPage }), req.query);
  const filter = { lab: req.user._id, status: { $in: VIEWS[q.view] } };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ code: rx }, { patient: { $in: await User.find({ role: 'patient', name: rx }).distinct('_id') } }];
  }
  const { rows, info } = await paginate(LabOrder, filter, {
    page: q.page,
    sort: { updatedAt: -1 },
    refine: (x) => x.populate('patient', 'name phone').populate('doctor', 'name'),
  });
  const files = await Report.find({ labOrder: { $in: rows.map((o) => o._id) }, uploadedBy: req.user._id }).select('labOrder title extension');
  const counts = Object.fromEntries(await Promise.all(Object.entries(VIEWS).map(async ([view, s]) =>
    [view, await LabOrder.countDocuments({ lab: req.user._id, status: { $in: s } })])));
  res.json({ orders: rows.map((o) => ({ ...o.toObject(), files: files.filter((f) => String(f.labOrder) === String(o._id)) })), counts, ...info });
});

const own = async (req, statuses) => {
  const order = await LabOrder.findOne({ _id: parse(zId, req.params.id), lab: req.user._id });
  if (!order) fail(404, 'Order not found');
  if (!statuses.includes(order.status)) fail(409, `This order is ${order.status}`);
  return order;
};

router.post('/orders/:id/collect', async (req, res) => {
  const order = await own(req, ['sent']);
  order.status = 'collected';
  await order.save();
  await notify(order.patient, 'Sample collected', `${req.user.labName} is working on ${order.code}`, '/dashboard/lab-tests');
  res.json({ ok: true });
});

// Sends the order back so the patient can pick another laboratory.
router.post('/orders/:id/reject', async (req, res) => {
  const { reason } = parse(z.object({ reason: zText(200) }), req.body);
  const order = await own(req, ['sent']);
  returnToPatient(order);
  await order.save();
  await notify(order.patient, 'Choose another laboratory', `${req.user.labName} cannot do ${order.code}: ${reason}`, '/dashboard/lab-tests');
  res.json({ ok: true });
});

router.post('/orders/:id/payment', async (req, res) => {
  const { method } = parse(z.object({ method: z.enum(['cash', 'card', 'insurance', 'other']) }), req.body);
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.id), lab: req.user._id, status: { $in: ['sent', 'collected', 'completed'] }, 'payment.status': 'unpaid' },
    { payment: { status: 'paid', method, paidAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!order) fail(409, 'This order has nothing to pay');
  await notify(order.patient, 'Payment recorded', `${req.user.labName} received payment for ${order.code}`, '/dashboard/lab-tests');
  res.json({ ok: true });
});

router.post('/orders/:id/result', uploadParser, async (req, res) => {
  const order = await own(req, ['collected', 'completed']);
  const { title } = parse(z.object({ title: zText(120) }), req.query);
  const file = readUpload(req);
  await Report.create({ ...file, title, patient: order.patient, uploadedBy: req.user._id, labOrder: order._id });
  const first = order.status !== 'completed';
  if (first) Object.assign(order, { status: 'completed', completedAt: new Date() });
  await order.save();
  const people = await User.find({ _id: { $in: [order.patient, order.doctor] }, status: 'active' });
  for (const person of people) {
    const path = person.role === 'patient' ? '/dashboard/lab-tests' : `/doctor-dashboard/patients/${order.patient}`;
    await notify(person._id, 'Test result ready', `${req.user.labName} uploaded a result for ${order.code}`, path);
    if (first) {
      sendMail({
        to: person.email, name: person.name, subject: 'MediCare: a test result is ready',
        lines: [`${req.user.labName} uploaded the result for order ${order.code}. Sign in to view it.`],
        button: { label: 'View result', link: `${config.clientUrl}${path}` },
      });
    }
  }
  res.status(201).json({ ok: true });
});

export default router;
