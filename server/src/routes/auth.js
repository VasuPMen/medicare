import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { User } from '../models.js';
import { parse, fail, zText, zEmail, zPassword, zOpt, signToken, requireAuth, notify } from '../lib.js';

const router = Router();
const hash = (v) => crypto.createHash('sha256').update(v).digest('hex');

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skip: () => config.isTest,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

const cookie = { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/' };

export const publicUser = (u) => ({
  id: u._id, name: u.name, email: u.email, role: u.role, status: u.status, phone: u.phone, address: u.address,
  specialization: u.specialization, licenseNumber: u.licenseNumber, pharmacyName: u.pharmacyName,
  availability: u.availability, medicalHistory: u.medicalHistory,
});

const registerSchema = z.object({
  role: z.enum(['patient', 'doctor', 'pharmacy']),
  name: zText(80),
  email: zEmail,
  password: zPassword,
  phone: zOpt(20),
  specialization: zOpt(80),
  pharmacyName: zOpt(100),
  licenseNumber: zOpt(60),
  address: zOpt(250),
}).superRefine((v, ctx) => {
  const need = (key) => { if (!v[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required' }); };
  if (v.role === 'doctor') { need('specialization'); need('licenseNumber'); }
  if (v.role === 'pharmacy') { need('pharmacyName'); need('licenseNumber'); need('address'); }
});

router.post('/register', limiter, async (req, res) => {
  const { password, ...data } = parse(registerSchema, req.body);
  if (await User.exists({ email: data.email })) fail(409, 'An account with this email already exists');
  const status = data.role === 'patient' ? 'active' : 'pending';
  const user = await User.create({ ...data, status, passwordHash: await bcrypt.hash(password, 11) });
  if (status === 'pending') {
    for (const admin of await User.find({ role: 'admin' })) {
      await notify(admin._id, 'Approval needed', `${user.name} registered as a ${user.role}`, '/admin/users?status=pending');
    }
  }
  res.status(201).json({ status });
});

router.post('/login', limiter, async (req, res) => {
  const { email, password } = parse(z.object({ email: zEmail, password: z.string().min(1).max(72) }), req.body);
  const user = await User.findOne({ email }).select('+passwordHash +tokenVersion');
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) fail(401, 'Incorrect email or password');
  if (user.status === 'suspended') fail(403, 'This account is suspended. Please contact the administrator.');
  res.cookie('token', signToken(user, user.tokenVersion), { ...cookie, maxAge: 7 * 86400000 });
  res.json({ user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  res.clearCookie('token', cookie).json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

router.post('/forgot-password', limiter, async (req, res) => {
  const { email } = parse(z.object({ email: zEmail }), req.body);
  const user = await User.findOne({ email });
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: user._id }, { resetTokenHash: hash(token), resetExpires: new Date(Date.now() + 30 * 60000) });
    // No email service yet: the link is printed for the developer only.
    if (!config.isProd && !config.isTest) console.log(`\nPassword reset link for ${email}:\n${config.clientUrl}/reset-password?token=${token}\n`);
    if (config.isTest) router.lastResetToken = token;
  }
  res.json({ message: 'If that email is registered, a reset link has been created.' });
});

router.post('/reset-password', limiter, async (req, res) => {
  const { token, password } = parse(z.object({ token: zText(100), password: zPassword }), req.body);
  const user = await User.findOneAndUpdate(
    { resetTokenHash: hash(token), resetExpires: { $gt: new Date() } },
    { passwordHash: await bcrypt.hash(password, 11), $unset: { resetTokenHash: 1, resetExpires: 1 }, $inc: { tokenVersion: 1 } },
  );
  if (!user) fail(400, 'This reset link is invalid or has expired');
  res.json({ message: 'Password updated. You can sign in now.' });
});

export default router;
