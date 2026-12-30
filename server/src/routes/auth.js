import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { User } from '../models.js';
import { mailReady, sendMail } from '../mail.js';
import { parse, fail, zText, zEmail, zPassword, zOpt, signToken, requireAuth } from '../lib.js';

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
  specialization: u.specialization, fee: u.fee, licenseNumber: u.licenseNumber, pharmacyName: u.pharmacyName, labName: u.labName,
  availability: u.availability, medicalHistory: u.medicalHistory,
});

// Only patients sign themselves up. Doctors and pharmacies are created by an administrator.
const registerSchema = z.object({
  role: z.literal('patient').default('patient'),
  name: zText(80),
  email: zEmail,
  password: zPassword,
  phone: zOpt(20),
});

/** A new one-day link that proves the person can read this address. */
async function sendVerification(user) {
  const token = crypto.randomBytes(32).toString('hex');
  await User.updateOne({ _id: user._id }, { verifyTokenHash: hash(token), verifyExpires: new Date(Date.now() + 24 * 3600000) });
  if (config.isTest) router.lastVerifyToken = token;
  const link = `${config.clientUrl}/verify-email?token=${token}`;
  if (!config.isTest && !mailReady()) console.log(`\nEmail is not set up. Verification link for ${user.email}:\n${link}\n`);
  sendMail({
    to: user.email,
    name: user.name,
    subject: 'Confirm your MediCare email',
    lines: ['Confirm this address to finish creating your account. The link works for 24 hours.', 'If you did not sign up, ignore this email.'],
    button: { label: 'Confirm email', link },
  });
}

router.post('/register', limiter, async (req, res) => {
  const { password, ...data } = parse(registerSchema, req.body);
  const existing = await User.findOne({ email: data.email });
  // A sign-up that was never confirmed does not hold the address.
  if (existing && existing.emailVerified !== false) fail(409, 'An account with this email already exists');
  // A live site without email cannot verify anyone, and must not lock everyone out.
  const verify = mailReady() || !config.isProd;
  const account = { ...data, passwordHash: await bcrypt.hash(password, 11), ...(verify && { emailVerified: false }) };
  const user = existing ? Object.assign(existing, account) : new User(account);
  await user.save();
  if (verify) await sendVerification(user);
  res.status(201).json({ ok: true, verify, sent: verify && mailReady() });
});

router.post('/verify-email', limiter, async (req, res) => {
  const { token } = parse(z.object({ token: zText(100) }), req.body);
  const user = await User.findOneAndUpdate(
    { verifyTokenHash: hash(token), verifyExpires: { $gt: new Date() } },
    { emailVerified: true, $unset: { verifyTokenHash: 1, verifyExpires: 1 } },
  );
  if (!user) fail(400, 'This link is invalid or has expired. Sign in to get a new one.');
  res.json({ message: 'Email confirmed. You can sign in now.' });
});

router.post('/resend-verification', limiter, async (req, res) => {
  const { email } = parse(z.object({ email: zEmail }), req.body);
  const user = await User.findOne({ email, emailVerified: false });
  if (user) await sendVerification(user);
  res.json({ message: 'If that account is waiting for confirmation, a new link is on its way.' });
});

router.post('/login', limiter, async (req, res) => {
  const { email, password } = parse(z.object({ email: zEmail, password: z.string().min(1).max(72) }), req.body);
  const user = await User.findOne({ email }).select('+passwordHash +tokenVersion');
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) fail(401, 'Incorrect email or password');
  if (user.status === 'suspended') fail(403, 'This account is suspended. Please contact the administrator.');
  if (user.emailVerified === false) fail(403, 'Confirm your email first. We sent you a link.', { unverified: true });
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
    const link = `${config.clientUrl}/reset-password?token=${token}`;
    // Not awaited: the reply must take as long for unknown addresses as for known ones.
    if (config.isTest) router.lastResetToken = token;
    else if (mailReady()) sendMail({
      to: email,
      name: user.name,
      subject: 'Reset your MediCare password',
      lines: ['Choose a new password with the link below. It works once, for 30 minutes.', 'If you did not ask for this, ignore this email.'],
      button: { label: 'Reset password', link },
    });
    else if (!config.isProd) console.log(`\nEmail is not set up. Password reset link for ${email}:\n${link}\n`);
    else console.error('Email is not set up, so a password reset link could not be sent.');
  }
  const sent = mailReady();
  res.json({
    sent,
    message: sent ? 'If that email is registered, we have sent it a reset link. It works for 30 minutes.' : 'Email is not set up on this server yet, so no email was sent.',
  });
});

router.post('/reset-password', limiter, async (req, res) => {
  const { token, password } = parse(z.object({ token: zText(100), password: zPassword }), req.body);
  const user = await User.findOneAndUpdate(
    { resetTokenHash: hash(token), resetExpires: { $gt: new Date() } },
    { passwordHash: await bcrypt.hash(password, 11), emailVerified: true, $unset: { resetTokenHash: 1, resetExpires: 1 }, $inc: { tokenVersion: 1 } },
  );
  if (!user) fail(400, 'This reset link is invalid or has expired');
  res.json({ message: 'Password updated. You can sign in now.' });
});

export default router;
