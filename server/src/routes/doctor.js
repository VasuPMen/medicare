import { Router } from 'express';
import { z } from 'zod';
import { User, Appointment, Prescription, Medicine } from '../models.js';
import { parse, fail, zId, zText, zOpt, requireAuth, requireRole, notify, getSettings, localDate } from '../lib.js';
import { newCode } from '../services.js';

const router = Router();
router.use(requireAuth, requireRole('doctor'));

const expiry = async () => new Date(Date.now() + (await getSettings()).prescriptionValidDays * 86400000);
const patientIds = (doctorId) => Appointment.find({ doctor: doctorId, status: { $ne: 'cancelled' } }).distinct('patient');

router.get('/overview', async (req, res) => {
  const me = req.user._id;
  const [today, upcoming, patients, rxCount, refills] = await Promise.all([
    Appointment.find({ doctor: me, date: localDate(), status: { $ne: 'cancelled' } }).sort({ startAt: 1 }).populate('patient', 'name phone'),
    Appointment.find({ doctor: me, status: 'scheduled', startAt: { $gt: new Date() } }).sort({ startAt: 1 }).limit(10).populate('patient', 'name phone'),
    patientIds(me),
    Prescription.countDocuments({ doctor: me }),
    Prescription.countDocuments({ doctor: me, refillStatus: 'requested' }),
  ]);
  res.json({ today, upcoming, patientCount: patients.length, rxCount, refills });
});

router.get('/appointments', async (req, res) => {
  const items = await Appointment.find({ doctor: req.user._id }).sort({ startAt: -1 }).limit(200).populate('patient', 'name phone');
  res.json({ appointments: items });
});

router.patch('/appointments/:id', async (req, res) => {
  const data = parse(z.object({
    status: z.enum(['completed', 'cancelled', 'no-show']).optional(),
    cancelReason: zOpt(200),
    doctorNotes: zOpt(2000),
    vitals: z.object({
      heartRate: z.number().min(20).max(250).optional(),
      temperature: z.number().min(30).max(45).optional(),
      bloodPressure: z.string().regex(/^\d{2,3}\/\d{2,3}$/, 'Use a format like 120/80').optional(),
      glucose: z.number().min(20).max(800).optional(),
    }).optional(),
  }), req.body);
  const a = await Appointment.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id });
  if (!a) fail(404, 'Appointment not found');
  if (data.status) {
    if (a.status !== 'scheduled') fail(409, `This appointment is already ${a.status}`);
    if (data.status !== 'cancelled' && a.date > localDate()) fail(409, 'This appointment has not happened yet');
    a.status = data.status;
    if (data.status === 'cancelled') a.cancelReason = data.cancelReason || 'Cancelled by doctor';
  }
  if (data.doctorNotes !== undefined) a.doctorNotes = data.doctorNotes;
  if (data.vitals && Object.keys(data.vitals).length) {
    if (a.date > localDate()) fail(409, 'Vitals can be recorded on the day of the visit or later');
    a.vitals = data.vitals;
  }
  await a.save();
  if (data.status) await notify(a.patient, `Appointment ${data.status}`, `Dr. ${req.user.name}, ${a.date} at ${a.time}`, '/dashboard/appointments');
  res.json({ appointment: a });
});

router.get('/patients', async (req, res) => {
  const patients = await User.find({ _id: { $in: await patientIds(req.user._id) } }).sort({ name: 1 }).select('name email phone');
  res.json({ patients });
});

router.get('/patients/:id', async (req, res) => {
  const id = parse(zId, req.params.id);
  if (!(await patientIds(req.user._id)).map(String).includes(id)) fail(403, 'This patient has no appointment with you');
  const [patient, appointments, prescriptions] = await Promise.all([
    User.findById(id).select('name email phone medicalHistory'),
    Appointment.find({ doctor: req.user._id, patient: id }).sort({ startAt: -1 }),
    Prescription.find({ doctor: req.user._id, patient: id }).sort({ createdAt: -1 }),
  ]);
  res.json({ patient, appointments, prescriptions });
});

router.get('/prescriptions', async (req, res) => {
  const items = await Prescription.find({ doctor: req.user._id }).sort({ createdAt: -1 }).limit(200).populate('patient', 'name');
  res.json({ prescriptions: items });
});

router.post('/prescriptions', async (req, res) => {
  const data = parse(z.object({
    patientId: zId,
    instructions: zOpt(1000),
    items: z.array(z.object({
      medicineId: zId, dosage: zText(60), frequency: zText(60), duration: zText(60),
      quantity: z.number().int().min(1).max(500),
    })).min(1, 'Add at least one medicine').max(15),
  }), req.body);
  if (!(await patientIds(req.user._id)).map(String).includes(data.patientId)) fail(403, 'This patient has no appointment with you');
  if (new Set(data.items.map((i) => i.medicineId)).size !== data.items.length) fail(400, 'Each medicine can be added only once');
  const meds = await Medicine.find({ _id: { $in: data.items.map((i) => i.medicineId) }, active: true });
  if (meds.length !== data.items.length) fail(400, 'A selected medicine is not in the catalog');
  const items = data.items.map(({ medicineId, ...rest }) => ({
    ...rest, medicine: medicineId, name: meds.find((m) => String(m._id) === medicineId).name,
  }));
  const rx = await Prescription.create({
    code: newCode(), patient: data.patientId, doctor: req.user._id, items, instructions: data.instructions, expiresAt: await expiry(),
  });
  await notify(data.patientId, 'New prescription', `Dr. ${req.user.name} issued ${rx.code}`, '/dashboard/prescriptions');
  res.status(201).json({ prescription: rx });
});

const mine = async (req) => {
  const rx = await Prescription.findOne({ _id: parse(zId, req.params.id), doctor: req.user._id });
  if (!rx) fail(404, 'Prescription not found');
  return rx;
};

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
