// Profile, password, notifications, messages and the medicine catalog.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, Notification, Message, Appointment, Medicine, LabTest } from '../models.js';
import { parse, fail, zId, zText, zOpt, zPassword, zTime, zDate, requireAuth, requireRole, signToken, emit } from '../lib.js';
import { publicUser } from './auth.js';
import { config } from '../config.js';

const router = Router();
router.use(requireAuth);

router.put('/me', async (req, res) => {
  const data = parse(z.object({ name: zText(80), phone: zOpt(20), address: zOpt(250), pharmacyName: zOpt(100), labName: zOpt(100), specialization: zOpt(80) }), req.body);
  if (req.user.role !== 'pharmacy') delete data.pharmacyName;
  if (req.user.role !== 'doctor') delete data.specialization;
  if (req.user.role !== 'lab') delete data.labName;
  Object.assign(req.user, data);
  await req.user.save();
  res.json({ user: publicUser(req.user) });
});

router.put('/me/password', async (req, res) => {
  const { current, next } = parse(z.object({ current: zText(72), next: zPassword }), req.body);
  const user = await User.findById(req.user._id).select('+passwordHash +tokenVersion');
  if (!(await bcrypt.compare(current, user.passwordHash))) fail(400, 'Current password is incorrect');
  user.passwordHash = await bcrypt.hash(next, 11);
  user.tokenVersion += 1; // signs out other devices
  await user.save();
  res.cookie('token', signToken(user, user.tokenVersion), { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 7 * 86400000 });
  res.json({ ok: true });
});

router.put('/me/availability', requireRole('doctor'), async (req, res) => {
  const data = parse(z.object({
    days: z.array(z.number().int().min(0).max(6)).max(7),
    start: zTime,
    end: zTime,
    leaves: z.array(zDate).max(100),
  }).refine((v) => v.start < v.end, { path: ['end'], message: 'End time must be after start time' }), req.body);
  req.user.availability = data;
  await req.user.save();
  res.json({ user: publicUser(req.user) });
});

router.get('/notifications', async (req, res) => {
  const items = await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(30);
  const unread = await Notification.countDocuments({ user: req.user._id, read: false });
  res.json({ items, unread });
});

router.post('/notifications/read', async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ ok: true });
});

// ---------- Messages: only between a patient and a doctor who share an appointment ----------
const chat = requireRole('patient', 'doctor');

async function contactIds(user) {
  const other = user.role === 'patient' ? 'doctor' : 'patient';
  return Appointment.find({ [user.role]: user._id }).distinct(other);
}

router.get('/messages/contacts', chat, async (req, res) => {
  const me = req.user._id;
  const people = await User.find({ _id: { $in: await contactIds(req.user) }, status: 'active' }).select('name specialization role');
  const contacts = await Promise.all(people.map(async (p) => {
    const last = await Message.findOne({ $or: [{ from: me, to: p._id }, { from: p._id, to: me }] }).sort({ createdAt: -1 });
    const unread = await Message.countDocuments({ from: p._id, to: me, readAt: null });
    return { id: p._id, name: p.name, specialization: p.specialization, role: p.role, last: last?.body, lastAt: last?.createdAt, unread };
  }));
  contacts.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  res.json({ contacts });
});

async function assertContact(user, otherId) {
  const ids = (await contactIds(user)).map(String);
  if (!ids.includes(otherId)) fail(403, 'You can only message people you have an appointment with');
}

router.get('/messages/:userId', chat, async (req, res) => {
  const other = parse(zId, req.params.userId);
  await assertContact(req.user, other);
  const me = req.user._id;
  await Message.updateMany({ from: other, to: me, readAt: null }, { readAt: new Date() });
  const messages = await Message.find({ $or: [{ from: me, to: other }, { from: other, to: me }] }).sort({ createdAt: -1 }).limit(200);
  res.json({ messages: messages.reverse() });
});

router.post('/messages/:userId', chat, async (req, res) => {
  const other = parse(zId, req.params.userId);
  await assertContact(req.user, other);
  if (!(await User.exists({ _id: other, status: 'active' }))) fail(409, 'This account is no longer active');
  const { body } = parse(z.object({ body: zText(2000) }), req.body);
  const message = await Message.create({ from: req.user._id, to: other, body });
  emit(other, 'message', message);
  res.status(201).json({ message });
});

router.get('/lab-tests', requireRole('doctor', 'admin'), async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { active: true };
  res.json({ tests: await LabTest.find(filter).sort({ name: 1 }) });
});

router.get('/medicines', requireRole('doctor', 'pharmacy', 'admin'), async (req, res) => {
  res.json({ medicines: await Medicine.find({ active: true }).sort({ name: 1 }) });
});

export default router;
