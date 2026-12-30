import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });
const opts = { timestamps: true };

const userSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['patient', 'doctor', 'pharmacy', 'lab', 'admin'], required: true, index: true },
  status: { type: String, enum: ['active', 'suspended', 'removed'], default: 'active' },
  removedEmail: String, // kept for history; the address itself becomes free to use again
  emailVerified: Boolean, // false only while a new sign-up has not confirmed the address
  verifyTokenHash: { type: String, select: false },
  verifyExpires: { type: Date, select: false },
  fee: Number, // doctor's consultation fee in paise
  phone: String,
  address: String,
  specialization: String,
  licenseNumber: String,
  pharmacyName: String,
  labName: String,
  availability: {
    days: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
    start: { type: String, default: '09:00' },
    end: { type: String, default: '17:00' },
    leaves: { type: [String], default: [] },
  },
  medicalHistory: {
    allergies: [{ _id: false, name: String, severity: String }],
    conditions: [String],
    surgeries: [String],
    familyHistory: [String],
  },
  tokenVersion: { type: Number, default: 0, select: false },
  resetTokenHash: { type: String, select: false },
  resetExpires: { type: Date, select: false },
}, opts);

const appointmentSchema = new Schema({
  patient: ref('User', { required: true, index: true }),
  doctor: ref('User', { required: true, index: true }),
  date: { type: String, required: true },
  time: { type: String, required: true },
  startAt: { type: Date, required: true },
  mode: { type: String, enum: ['in-person', 'chat'], default: 'in-person' },
  reason: String,
  status: { type: String, enum: ['scheduled', 'completed', 'cancelled', 'no-show'], default: 'scheduled' },
  cancelReason: String,
  symptoms: String,
  diagnosis: String,
  doctorNotes: String, // advice the patient reads
  followUp: String,
  fee: Number, // the doctor's fee when the visit was booked, in paise
  bill: {
    number: String,
    amount: Number,
    status: { type: String, enum: ['unpaid', 'paid'] },
    method: String,
    paidAt: Date,
  },
  vitals: { heartRate: Number, temperature: Number, bloodPressure: String, glucose: Number },
}, opts);
// The database itself rejects double booking.
appointmentSchema.index({ doctor: 1, startAt: 1 }, { unique: true, partialFilterExpression: { status: 'scheduled' } });
appointmentSchema.index({ patient: 1, startAt: 1 }, { unique: true, partialFilterExpression: { status: 'scheduled' } });

const medicineSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  category: { type: String, required: true },
  requiresPrescription: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
}, opts);

const inventorySchema = new Schema({
  pharmacy: ref('User', { required: true }),
  medicine: ref('Medicine', { required: true }),
  price: { type: Number, required: true }, // paise
  reorderLevel: { type: Number, required: true },
  supplier: { type: String, required: true },
  lastRestocked: Date,
  batches: [{ _id: false, qty: Number, expiry: Date }],
  movements: [{ _id: false, type: { type: String }, qty: Number, by: ref('User'), note: String, at: { type: Date, default: Date.now } }],
}, opts);
inventorySchema.index({ pharmacy: 1, medicine: 1 }, { unique: true });

const prescriptionSchema = new Schema({
  code: { type: String, required: true, unique: true },
  patient: ref('User', { required: true, index: true }),
  doctor: ref('User', { required: true, index: true }),
  appointment: ref('Appointment'), // the visit it was written in, if any
  items: [{ _id: false, medicine: ref('Medicine'), name: String, dosage: String, frequency: String, duration: String, quantity: Number }],
  instructions: String,
  status: { type: String, enum: ['pending', 'sent', 'filled', 'cancelled'], default: 'pending' },
  pharmacy: ref('User'),
  expiresAt: { type: Date, required: true },
  refillStatus: { type: String, enum: ['none', 'requested', 'approved', 'declined'], default: 'none' },
}, opts);

const orderSchema = new Schema({
  number: { type: String, required: true, unique: true },
  pharmacy: ref('User', { required: true, index: true }),
  patient: ref('User', { index: true }),
  customerName: { type: String, required: true },
  prescription: ref('Prescription'),
  items: [{ _id: false, medicine: ref('Medicine'), name: String, qty: Number, price: Number, taken: [{ _id: false, qty: Number, expiry: Date }] }],
  subtotal: Number,
  taxRate: Number,
  tax: Number,
  total: Number,
  status: { type: String, enum: ['placed', 'processing', 'ready', 'in-transit', 'delivered', 'cancelled'], default: 'placed' },
  fulfilment: { type: String, enum: ['pickup', 'delivery'], default: 'pickup' },
  address: String,
  phone: String,
  source: { type: String, enum: ['online', 'counter'], default: 'online' },
  payment: {
    status: { type: String, enum: ['unpaid', 'paid', 'refund-due', 'refunded'], default: 'unpaid' },
    method: String,
    received: Number,
    change: Number,
    paidAt: Date,
  },
  stockReserved: { type: Boolean, default: false },
  deliveredAt: Date,
  idempotencyKey: String,
  history: [{ _id: false, status: String, by: ref('User'), note: String, at: { type: Date, default: Date.now } }],
}, opts);
orderSchema.index({ pharmacy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });

const messageSchema = new Schema({
  from: ref('User', { required: true }),
  to: ref('User', { required: true }),
  body: { type: String, required: true },
  readAt: Date,
}, opts);
messageSchema.index({ from: 1, to: 1, createdAt: 1 });

const notificationSchema = new Schema({
  user: ref('User', { required: true, index: true }),
  title: String,
  body: String,
  link: String,
  read: { type: Boolean, default: false },
}, opts);

const auditSchema = new Schema({ actor: ref('User'), action: String, detail: String }, opts);

const settingSchema = new Schema({
  key: { type: String, unique: true, default: 'main' },
  taxRate: { type: Number, default: 7 },
  slotMinutes: { type: Number, default: 30 },
  cancelCutoffHours: { type: Number, default: 2 },
  prescriptionValidDays: { type: Number, default: 30 },
  categories: { type: [String], default: [] }, // medicine categories added by the administrator
  specialties: {
    type: [String],
    default: ['General Medicine', 'Cardiology', 'Dermatology', 'Pediatrics', 'Orthopedics', 'Neurology', 'Psychiatry', 'Gynecology'],
  },
});

const labTestSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  price: { type: Number, required: true }, // paise
  active: { type: Boolean, default: true },
}, opts);

const labOrderSchema = new Schema({
  code: { type: String, unique: true },
  patient: ref('User', { required: true, index: true }),
  doctor: ref('User', { required: true }),
  appointment: ref('Appointment'),
  lab: ref('User', { index: true }),
  tests: [{ _id: false, name: String, price: Number }],
  total: Number,
  note: String,
  status: { type: String, enum: ['ordered', 'sent', 'collected', 'completed', 'cancelled'], default: 'ordered' },
  payment: {
    status: { type: String, enum: ['unpaid', 'paid', 'refund-due'], default: 'unpaid' },
    method: String,
    paidAt: Date,
  },
  completedAt: Date,
  // Money a laboratory owes back after returning a paid order. The order can then be paid again elsewhere.
  refunds: [{ lab: ref('User'), amount: Number, method: String, status: { type: String, enum: ['due', 'refunded'], default: 'due' }, refundedAt: Date }],
}, opts);

const reportSchema = new Schema({
  labOrder: ref('LabOrder'),
  patient: ref('User', { required: true, index: true }),
  uploadedBy: ref('User', { required: true }),
  title: { type: String, required: true },
  type: String,
  extension: String,
  size: Number,
  data: { type: Buffer, select: false },
}, opts);

const counterSchema = new Schema({ _id: String, value: Number });

// A doctor's summary about a patient. Only the doctor who wrote it may change it.
const clinicalNoteSchema = new Schema({
  patient: ref('User', { required: true, index: true }),
  doctor: ref('User', { required: true }),
  text: { type: String, required: true },
  shared: { type: Boolean, default: false }, // whether the patient can read it
}, opts);

export const ClinicalNote = model('ClinicalNote', clinicalNoteSchema);
export const User = model('User', userSchema);
export const Report = model('Report', reportSchema);
export const LabTest = model('LabTest', labTestSchema);
export const LabOrder = model('LabOrder', labOrderSchema);
export const Appointment = model('Appointment', appointmentSchema);
export const Medicine = model('Medicine', medicineSchema);
export const Inventory = model('Inventory', inventorySchema);
export const Prescription = model('Prescription', prescriptionSchema);
export const Order = model('Order', orderSchema);
export const Message = model('Message', messageSchema);
export const Notification = model('Notification', notificationSchema);
export const Audit = model('Audit', auditSchema);
export const Setting = model('Setting', settingSchema);
export const Counter = model('Counter', counterSchema);
