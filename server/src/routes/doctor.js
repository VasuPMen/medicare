import { createLabOrder, labTests } from '../labOrders.js';
import { appointmentMail } from '../appointmentMail.js';
import { nextBillNumber } from '../services.js';
import { Router } from 'express';
import { z } from 'zod';
import { User, Appointment, Prescription, Medicine, ClinicalNote, LabOrder } from '../models.js';
import { parse, fail, historySchema, zId, zText, zOpt, requireAuth, requireRole, notify, getSettings, localDate, localNow, paginate, countByStatus, zPage, escapeRegex } from '../lib.js';
import { newCode, tx } from '../services.js';

const router = Router();
router.use(requireAuth, requireRole('doctor'));

const expiry = async () => new Date(Date.now() + (await getSettings()).prescriptionValidDays * 86400000);
const patientIds = (doctorId) => Appointment.find({ doctor: doctorId, status: { $ne: 'cancelled' } }).distinct('patient');

router.get('/overview', async (req, res) => {
  const me = req.user._id;
  const [today, upcoming, patients, rxCount, refillRequests] = await Promise.all([
    Appointment.find({ doctor: me, date: localDate(), status: { $ne: 'cancelled' } }).sort({ startAt: 1 }).populate('patient', 'name phone'),
    Appointment.find({ doctor: me, status: 'scheduled', startAt: { $gt: new Date() } }).sort({ startAt: 1 }).limit(10).populate('patient', 'name phone'),
    patientIds(me),
    Prescription.countDocuments({ doctor: me }),
    Prescription.find({ doctor: me, refillStatus: 'requested' }).sort({ updatedAt: -1 }).limit(20).populate('patient', 'name'),
  ]);
  res.json({ today, upcoming, patientCount: patients.length, rxCount, refillRequests });
});

router.get('/appointments', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['scheduled', 'completed', 'cancelled', 'no-show']).optional(), q: zOpt(80), page: zPage }), req.query);
  const base = { doctor: req.user._id };
  if (q.q) base.patient = { $in: await User.find({ role: 'patient', name: new RegExp(escapeRegex(q.q), 'i') }).distinct('_id') };
  const { rows, info } = await paginate(Appointment, q.status ? { ...base, status: q.status } : base, {
    page: q.page,
    sort: { startAt: q.status === 'scheduled' ? 1 : -1 }, // the next visit comes first
    refine: (x) => x.populate('patient', 'name phone'),
  });
  res.json({ appointments: rows, counts: await countByStatus(Appointment, base), ...info });
});

const vitalsSchema = z.object({
  heartRate: z.number().min(20).max(250).optional(),
  temperature: z.number().min(30).max(45).optional(),
  bloodPressure: z.string().regex(/^\d{2,3}\/\d{2,3}$/, 'Use a format like 120/80').optional(),
  glucose: z.number().min(20).max(800).optional(),
}).optional();

const rxItems = z.array(z.object({
  medicineId: zId, dosage: zText(60), frequency: zText(60), duration: zText(60),
  quantity: z.number().int().min(1).max(500),
})).max(15);

/** Check the chosen medicines against the catalog and copy their names. */
async function catalogItems(items) {
  if (new Set(items.map((i) => i.medicineId)).size !== items.length) fail(400, 'Each medicine can be added only once');
  const meds = await Medicine.find({ _id: { $in: items.map((i) => i.medicineId) }, active: true });
  if (meds.length !== items.length) fail(400, 'A selected medicine is not in the catalog');
  return items.map(({ medicineId, ...rest }) => ({
    ...rest, medicine: medicineId, name: meds.find((m) => String(m._id) === medicineId).name,
  }));
}

/** A finished visit with a fee gets one bill. */
async function raiseBill(a) {
  if (a.fee > 0 && !a.bill?.number) a.bill = { number: await nextBillNumber(), amount: a.fee, status: 'unpaid' };
}

const notifyRx = (patient, doctor, rx) => notify(patient, 'New prescription', `Dr. ${doctor.name} issued ${rx.code}`, '/dashboard/prescriptions');

router.get('/appointments/:id', async (req, res) => {
  const a = await Appointment.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id }).populate('patient', 'name phone');
  if (!a) fail(404, 'Appointment not found');
  res.json({ appointment: a });
});

// Everything from one visit is saved together, or not at all.
const labRequest = z.object({ tests: z.array(zId).min(1, 'Choose at least one test').max(20), note: zOpt(500) });
const notifyTests = (patient, doctor, order) => notify(patient, 'Tests to do', `Dr. ${doctor.name} ordered tests (${order.code}). Choose a laboratory.`, '/dashboard/lab-tests');

router.post('/patients/:id/lab-orders', async (req, res) => {
  const patient = parse(zId, req.params.id);
  if (!await Appointment.exists({ doctor: req.user._id, patient, status: { $ne: 'cancelled' } })) fail(403, 'This patient has no appointment with you');
  const { tests, note } = parse(labRequest, req.body);
  const order = await createLabOrder({ patient, doctor: req.user._id, tests: await labTests(tests), note });
  await notifyTests(patient, req.user, order);
  res.status(201).json({ order });
});

// Any of the patient's doctors may see which tests were ordered.
router.get('/patients/:id/lab-orders', async (req, res) => {
  const patient = parse(zId, req.params.id);
  if (!await Appointment.exists({ doctor: req.user._id, patient, status: { $ne: 'cancelled' } })) fail(403, 'This patient has no appointment with you');
  res.json({ orders: await LabOrder.find({ patient }).sort({ createdAt: -1 }).populate('lab', 'labName').populate('doctor', 'name') });
});

router.post('/lab-orders/:id/cancel', async (req, res) => {
  const order = await LabOrder.findOneAndUpdate(
    { _id: parse(zId, req.params.id), doctor: req.user._id, status: { $in: ['ordered', 'sent'] }, 'payment.status': 'unpaid' },
    { status: 'cancelled' },
  );
  if (!order) fail(409, 'Only an unpaid order with no sample taken can be cancelled');
  await notify(order.patient, 'Tests cancelled', `${order.code} was cancelled by your doctor`, '/dashboard/lab-tests');
  res.json({ ok: true });
});

router.post('/appointments/:id/consultation', async (req, res) => {
  const data = parse(z.object({
    symptoms: zOpt(1000),
    diagnosis: zOpt(500),
    doctorNotes: zOpt(2000),
    followUp: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(),
    vitals: vitalsSchema,
    summary: zOpt(3000),
    shareSummary: z.boolean().optional(),
    items: rxItems.optional(),
    instructions: zOpt(1000),
    complete: z.boolean().optional(),
  }), req.body);
  const id = parse(zId, req.params.id);
  const extra = parse(labRequest.partial(), { tests: req.body.tests?.length ? req.body.tests : undefined, note: req.body.testNote });
  const tests = extra.tests ? await labTests(extra.tests) : null;
  const items = data.items?.length ? await catalogItems(data.items) : null;
  const expiresAt = items && await expiry();

  const saved = await tx(async (session) => {
    const a = await Appointment.findOne({ _id: id, doctor: req.user._id }).session(session);
    if (!a) fail(404, 'Appointment not found');
    if (!['scheduled', 'completed'].includes(a.status)) fail(409, `This appointment is ${a.status}`);
    // An old follow-up date may stay as it is when the visit is corrected later.
    if (data.followUp && data.followUp !== a.followUp && data.followUp <= localDate()) fail(400, 'Choose a follow-up date after today');
    // The patient came early: the visit moves to now, which frees the booked slot.
    const moved = a.date > localDate();
    if (moved) Object.assign(a, localNow());

    for (const key of ['symptoms', 'diagnosis', 'doctorNotes', 'followUp']) if (data[key] !== undefined) a[key] = data[key];
    if (data.vitals) a.vitals = data.vitals;
    const completed = !!data.complete && a.status === 'scheduled';
    if (completed) a.status = 'completed';
    if (completed) await raiseBill(a);
    await a.save({ session });

    if (data.summary) {
      await ClinicalNote.create([{ patient: a.patient, doctor: req.user._id, text: data.summary, shared: !!data.shareSummary }], { session });
    }
    let rx = null;
    if (items) {
      [rx] = await Prescription.create([{
        code: newCode(), patient: a.patient, doctor: req.user._id, appointment: a._id, items, instructions: data.instructions, expiresAt,
      }], { session });
    }
    const labOrder = tests && await createLabOrder({ patient: a.patient, doctor: req.user._id, appointment: a._id, tests, note: extra.note }, session);
    return { a, rx, completed, moved, labOrder };
  });

  const { a, rx, completed, moved } = saved;
  if (moved) appointmentMail(a, 'rescheduled');
  if (moved && !completed) await notify(a.patient, 'Appointment moved to today', `Dr. ${req.user.name} started your visit early`, '/dashboard/appointments');
  if (completed) await notify(a.patient, 'Appointment completed', `Dr. ${req.user.name}, ${a.date} at ${a.time}`, '/dashboard/appointments');
  if (data.summary && data.shareSummary) await notify(a.patient, 'New summary from your doctor', `Dr. ${req.user.name} shared a summary`, '/dashboard');
  if (rx) await notifyRx(a.patient, req.user, rx);
  if (saved.labOrder) await notifyTests(a.patient, req.user, saved.labOrder);
  res.json({ appointment: a, prescription: rx });
});

// Records money taken at the clinic; nothing is charged online.
router.post('/appointments/:id/payment', async (req, res) => {
  const { method } = parse(z.object({ method: z.enum(['cash', 'card', 'insurance', 'other']) }), req.body);
  const a = await Appointment.findOneAndUpdate(
    { _id: parse(zId, req.params.id), doctor: req.user._id, 'bill.status': 'unpaid' },
    { 'bill.status': 'paid', 'bill.method': method, 'bill.paidAt': new Date() },
    { returnDocument: 'after' },
  );
  if (!a) fail(409, 'This visit has no unpaid bill');
  await notify(a.patient, 'Payment recorded', `Receipt ${a.bill.number} is ready`, '/dashboard/appointments');
  res.json({ appointment: a });
});

router.patch('/appointments/:id', async (req, res) => {
  const data = parse(z.object({
    status: z.enum(['completed', 'cancelled', 'no-show']).optional(),
    cancelReason: zOpt(200),
    doctorNotes: zOpt(2000),
    vitals: vitalsSchema,
  }), req.body);
  const a = await Appointment.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id });
  if (!a) fail(404, 'Appointment not found');
  if (data.status) {
    if (a.status !== 'scheduled') fail(409, `This appointment is already ${a.status}`);
    if (data.status !== 'cancelled' && a.date > localDate()) fail(409, 'This appointment has not happened yet');
    a.status = data.status;
    if (data.status === 'completed') await raiseBill(a);
    if (data.status === 'cancelled') a.cancelReason = data.cancelReason || 'Cancelled by doctor';
  }
  if (data.doctorNotes !== undefined) a.doctorNotes = data.doctorNotes;
  if (data.vitals && Object.keys(data.vitals).length) {
    if (a.date > localDate()) fail(409, 'Vitals can be recorded on the day of the visit or later');
    a.vitals = data.vitals;
  }
  await a.save();
  if (data.status === 'cancelled') appointmentMail(a, 'cancelled');
  if (data.status) await notify(a.patient, `Appointment ${data.status}`, `Dr. ${req.user.name}, ${a.date} at ${a.time}`, '/dashboard/appointments');
  res.json({ appointment: a });
});

router.get('/patients', async (req, res) => {
  const q = parse(z.object({ q: zOpt(80), page: zPage }), req.query);
  const filter = { _id: { $in: await patientIds(req.user._id) } };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ name: rx }, { email: rx }];
  }
  const { rows, info } = await paginate(User, filter, { page: q.page, sort: { name: 1 }, refine: (x) => x.select('name email phone') });
  res.json({ patients: rows, ...info });
});

/** A doctor may open only the records of patients who have booked with them. */
async function myPatient(req) {
  const id = parse(zId, req.params.id);
  if (!(await patientIds(req.user._id)).map(String).includes(id)) fail(403, 'This patient has no appointment with you');
  return id;
}

router.put('/patients/:id/history', async (req, res) => {
  const id = await myPatient(req);
  await User.updateOne({ _id: id }, { medicalHistory: parse(historySchema, req.body) });
  await notify(id, 'Medical history updated', `Dr. ${req.user.name} updated your record`, '/dashboard');
  res.json({ ok: true });
});

router.post('/patients/:id/notes', async (req, res) => {
  const id = await myPatient(req);
  const data = parse(z.object({ text: z.string().trim().min(1, 'Write the summary first').max(3000), shared: z.boolean() }), req.body);
  const note = await ClinicalNote.create({ patient: id, doctor: req.user._id, ...data });
  if (data.shared) await notify(id, 'New summary from your doctor', `Dr. ${req.user.name} shared a summary`, '/dashboard');
  res.status(201).json({ note });
});

// A doctor may correct their own summaries, not another doctor's.
router.put('/notes/:id', async (req, res) => {
  const data = parse(z.object({ text: z.string().trim().min(1, 'Write the summary first').max(3000), shared: z.boolean() }), req.body);
  const note = await ClinicalNote.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id });
  if (!note || !(await patientIds(req.user._id)).map(String).includes(String(note.patient))) fail(404, 'Summary not found');
  const newlyShared = data.shared && !note.shared;
  note.set(data);
  await note.save();
  if (newlyShared) await notify(note.patient, 'New summary from your doctor', `Dr. ${req.user.name} shared a summary`, '/dashboard');
  res.json({ note });
});

router.get('/patients/:id', async (req, res) => {
  const id = await myPatient(req);
  const [notes, patient, appointments, prescriptions] = await Promise.all([
    // Summaries from every doctor treating this patient, for continuity of care.
    ClinicalNote.find({ patient: id }).sort({ createdAt: -1 }).limit(100).populate('doctor', 'name'),

    User.findById(id).select('name email phone medicalHistory'),
    Appointment.find({ doctor: req.user._id, patient: id }).sort({ startAt: -1 }),
    Prescription.find({ doctor: req.user._id, patient: id }).sort({ createdAt: -1 }),
  ]);
  res.json({ patient, appointments, prescriptions, notes });
});

router.post('/prescriptions', async (req, res) => {
  const data = parse(z.object({ patientId: zId, instructions: zOpt(1000), items: rxItems.min(1, 'Add at least one medicine') }), req.body);
  if (!(await patientIds(req.user._id)).map(String).includes(data.patientId)) fail(403, 'This patient has no appointment with you');
  const items = await catalogItems(data.items);
  const rx = await Prescription.create({
    code: newCode(), patient: data.patientId, doctor: req.user._id, items, instructions: data.instructions, expiresAt: await expiry(),
  });
  await notifyRx(data.patientId, req.user, rx);
  res.status(201).json({ prescription: rx });
});

const mine = async (req) => {
  const rx = await Prescription.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id });
  if (!rx) fail(404, 'Prescription not found');
  return rx;
};

// Only a prescription that has not been used yet can be changed.
router.put('/prescriptions/:id', async (req, res) => {
  const data = parse(z.object({ instructions: zOpt(1000), items: rxItems.min(1, 'Add at least one medicine') }), req.body);
  const rx = await mine(req);
  const items = await catalogItems(data.items);
  const done = await Prescription.updateOne({ _id: rx._id, status: 'pending' }, { items, instructions: data.instructions || '' });
  if (!done.matchedCount) fail(409, 'Only a pending prescription can be changed');
  await notify(rx.patient, 'Prescription updated', `Dr. ${req.user.name} changed ${rx.code}`, '/dashboard/prescriptions');
  res.json({ ok: true });
});

router.post('/prescriptions/:id/cancel', async (req, res) => {
  const rx = await mine(req);
  const done = await Prescription.updateOne({ _id: rx._id, status: 'pending' }, { status: 'cancelled' });
  if (!done.modifiedCount) fail(409, 'Only a pending prescription can be cancelled');
  await notify(rx.patient, 'Prescription cancelled', `${rx.code} was cancelled by your doctor`, '/dashboard/prescriptions');
  res.json({ ok: true });
});

router.post('/prescriptions/:id/refill', async (req, res) => {
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  const old = await mine(req);
  const claimed = await Prescription.updateOne({ _id: old._id, refillStatus: 'requested' }, { refillStatus: approve ? 'approved' : 'declined' });
  if (!claimed.modifiedCount) fail(409, 'There is no refill request to answer');
  if (approve) {
    await Prescription.create({
      code: newCode(), patient: old.patient, doctor: old.doctor, items: old.items, instructions: old.instructions, expiresAt: await expiry(),
    });
  }
  await notify(old.patient, approve ? 'Refill approved' : 'Refill declined', `Request for ${old.code}`, '/dashboard/prescriptions');
  res.json({ ok: true });
});

export default router;
