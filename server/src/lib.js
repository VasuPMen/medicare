import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.js';
import { User, Notification, Audit, Setting } from './models.js';

export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}
export const fail = (status, message, fields) => { throw new HttpError(status, message, fields); };

export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  const [path, message] = Object.entries(fields)[0];
  throw new HttpError(400, `${path}: ${message}`, fields);
}

// Reusable validators
export const zId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
export const zText = (max = 200) => z.string().trim().min(1, 'Required').max(max);
export const zOpt = (max = 200) => z.string().trim().max(max).optional();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
export const zPassword = z.string().min(8, 'At least 8 characters').max(72)
  .regex(/[A-Za-z]/, 'Include a letter').regex(/\d/, 'Include a number');
export const zEmail = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));

export const PAGE_SIZE = 20;
export const zPage = z.coerce.number().int().min(1).max(100000).default(1);

/** One page of results, newest page number clamped to what exists. */
export async function paginate(Model, filter, { page, sort, refine = (q) => q }) {
  const total = await Model.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const at = Math.min(page, pages);
  const rows = await refine(Model.find(filter).sort({ ...sort, _id: -1 }).skip((at - 1) * PAGE_SIZE).limit(PAGE_SIZE));
  return { rows, info: { page: at, pages, total } };
}

/** How many records have each status, for tab labels. */
export async function countByStatus(Model, match) {
  const groups = await Model.aggregate([{ $match: match }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  return Object.fromEntries(groups.map((g) => [g._id, g.n]));
}

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Time in the clinic's time zone
export const toDate = (date, time = '00:00') => new Date(`${date}T${time}:00${config.tzOffset}`);
export function localDate(d = new Date()) {
  const sign = config.tzOffset.startsWith('-') ? -1 : 1;
  const [h, m] = config.tzOffset.slice(1).split(':').map(Number);
  return new Date(d.getTime() + sign * (h * 60 + m) * 60000).toISOString().slice(0, 10);
}
/** "YYYY-MM-DD" and "HH:MM" for right now, in the clinic's time zone. */
export function localNow() {
  const now = new Date();
  const time = new Date(now.getTime() - toDate('2000-01-01').getTime() + Date.UTC(2000, 0, 1)).toISOString().slice(11, 16);
  return { date: localDate(now), time, startAt: now };
}
export const addDays = (date, n) => localDate(new Date(toDate(date, '12:00').getTime() + n * 86400000));
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

export const getSettings = () => Setting.findOneAndUpdate(
  { key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
);

// Realtime
let io = null;
export const setIo = (server) => { io = server; };
export const emit = (userId, event, payload) => io?.to(String(userId)).emit(event, payload);

export async function notify(userId, title, body, link) {
  if (!userId) return;
  const n = await Notification.create({ user: userId, title, body, link });
  emit(userId, 'notification', n);
}
export const audit = (actor, action, detail) => Audit.create({ actor, action, detail });

export const signToken = (user, tokenVersion = 0) =>
  jwt.sign({ sub: String(user._id), v: tokenVersion }, config.jwtSecret, { expiresIn: '7d' });

export async function userFromToken(token) {
  if (!token) return null;
  try {
    const { sub, v } = jwt.verify(token, config.jwtSecret);
    const user = await User.findById(sub).select('+tokenVersion');
    if (!user || user.tokenVersion !== v || user.status !== 'active') return null;
    return user;
  } catch {
    return null;
  }
}

export async function requireAuth(req, res, next) {
  req.user = await userFromToken(req.cookies?.token);
  if (!req.user) throw new HttpError(401, 'Please sign in to continue');
  next();
}

export const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, 'You do not have access to this');
  next();
};

const historyList = z.array(zText(150)).max(30);
export const historySchema = z.object({
  allergies: z.array(z.object({ name: zText(80), severity: z.enum(['mild', 'moderate', 'severe']) })).max(30),
  conditions: historyList,
  surgeries: historyList,
  familyHistory: historyList,
});
