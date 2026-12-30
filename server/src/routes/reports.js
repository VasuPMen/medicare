// Reports and scans. They are medical records: the patient and their doctors only.
import express, { Router } from 'express';
import { z } from 'zod';
import { Report, Appointment } from '../models.js';
import { parse, fail, zId, zText, requireAuth, requireRole, notify } from '../lib.js';

const router = Router();
router.use('/reports', requireAuth, requireRole('patient', 'doctor', 'lab'));
const careOnly = requireRole('patient', 'doctor');

export const uploadParser = express.raw({ type: ['application/pdf', 'image/jpeg', 'image/png'], limit: '5mb' });

/** The checked file in a raw upload request. */
export function readUpload(req) {
  const found = Buffer.isBuffer(req.body) && TYPES.find(([, , magic]) => magic.every((b, i) => req.body[i] === b));
  if (!found) fail(400, 'Upload a PDF, JPG or PNG file');
  const [type, extension] = found;
  return { type, extension, size: req.body.length, data: req.body };
}

const MAX_PER_PATIENT = 100;
// The content decides the type, whatever the browser claims.
const TYPES = [
  ['application/pdf', 'pdf', [0x25, 0x50, 0x44, 0x46]],
  ['image/jpeg', 'jpg', [0xff, 0xd8, 0xff]],
  ['image/png', 'png', [0x89, 0x50, 0x4e, 0x47]],
];

/** The patient whose reports may be handled. */
async function patientFor(req, id) {
  if (req.user.role === 'patient') return req.user._id;
  const patient = parse(zId, id);
  const mine = await Appointment.exists({ doctor: req.user._id, patient, status: { $ne: 'cancelled' } });
  if (!mine) fail(403, 'This patient has no appointment with you');
  return patient;
}

async function ownReport(req) {
  const report = await Report.findById(parse(zId, req.params.id)).select('+data');
  if (!report) fail(404, 'Report not found');
  if (req.user.role === 'lab') {
    if (String(report.uploadedBy) !== String(req.user._id)) fail(404, 'Report not found');
    return report;
  }
  if (req.user.role === 'patient' && String(report.patient) !== String(req.user._id)) fail(404, 'Report not found');
  await patientFor(req, String(report.patient));
  return report;
}

router.get('/reports', careOnly, async (req, res) => {
  const patient = await patientFor(req, req.query.patient);
  const reports = await Report.find({ patient }).sort({ createdAt: -1 }).populate('uploadedBy', 'name role labName');
  res.json({ reports });
});

router.post('/reports', careOnly, uploadParser, async (req, res) => {
  const patient = await patientFor(req, req.query.patient);
  const { title } = parse(z.object({ title: zText(120) }), req.query);
  const file = readUpload(req);
  if (await Report.countDocuments({ patient }) >= MAX_PER_PATIENT) fail(409, 'This record has reached its limit of files');
  const report = await Report.create({ ...file, patient, uploadedBy: req.user._id, title });
  if (req.user.role === 'doctor') await notify(patient, 'New report', `Dr. ${req.user.name} added a report`, '/dashboard/reports');
  res.status(201).json({ id: report._id });
});

router.get('/reports/:id/file', async (req, res) => {
  const report = await ownReport(req);
  const name = `${report.title.replace(/[^\w -]+/g, '').trim() || 'report'}.${report.extension}`;
  res.set({ 'Content-Type': report.type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' });
  res.send(report.data);
});

router.delete('/reports/:id', careOnly, async (req, res) => {
  const report = await ownReport(req);
  if (String(report.uploadedBy) !== String(req.user._id)) fail(403, 'Only the person who uploaded this file can delete it');
  await report.deleteOne();
  res.json({ ok: true });
});

export default router;
