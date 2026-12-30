// npm run seed       -> settings, medicine catalog and the first admin
// npm run seed:demo  -> also adds demo doctor, patient, pharmacy and stock (local testing only)
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { config, assertConfig } from './config.js';
import { LabTest, User, Medicine, Inventory, Appointment, Prescription, Order } from './models.js';
import { getSettings, toDate, localDate, addDays } from './lib.js';
import { newCode } from './services.js';

export const DEMO_PASSWORD = 'Demo@12345'; // demo accounts only

const MEDICINES = [
  // name, category, needs prescription, price (paise), stock, reorder level, supplier
  ['Amoxicillin 500mg', 'Antibiotic', true, 1200, 180, 50, 'MediSupply Inc.'],
  ['Lisinopril 10mg', 'Blood pressure', true, 800, 40, 60, 'PharmaDirect'],
  ['Metformin 500mg', 'Diabetes', true, 500, 220, 80, 'GlobalMeds'],
  ['Atorvastatin 20mg', 'Cholesterol', true, 1500, 75, 50, 'PharmaWholesale'],
  ['Loratadine 10mg', 'Allergy', false, 600, 130, 40, 'MedExpress'],
  ['Ibuprofen 400mg', 'Pain relief', false, 300, 25, 70, 'MediSupply Inc.'],
  ['Omeprazole 20mg', 'Gastric', false, 900, 160, 60, 'PharmaDirect'],
  ['Simvastatin 40mg', 'Cholesterol', true, 1400, 90, 30, 'GlobalMeds'],
  ['Paracetamol 650mg', 'Pain relief', false, 200, 400, 100, 'MedExpress'],
  ['Cetirizine 10mg', 'Allergy', false, 250, 200, 50, 'PharmaWholesale'],
];

async function upsertUser(data, password) {
  const found = await User.findOne({ email: data.email });
  if (found) return found;
  return User.create({ ...data, status: 'active', passwordHash: await bcrypt.hash(password, 11) });
}

const LAB_TESTS = [
  ['Complete blood count', 35000], ['Blood sugar (fasting)', 12000], ['Lipid profile', 60000], ['Thyroid profile', 55000],
  ['Liver function test', 70000], ['Urine routine', 15000], ['Chest X-ray', 45000], ['ECG', 30000],
];

export async function seed({ demo = false, adminEmail, adminPassword } = {}) {
  await getSettings();
  for (const [name, category, requiresPrescription] of MEDICINES) {
    await Medicine.updateOne({ name }, { $setOnInsert: { name, category, requiresPrescription } }, { upsert: true });
  }
  for (const [name, price] of LAB_TESTS) await LabTest.updateOne({ name }, { $setOnInsert: { name, price } }, { upsert: true });
  await upsertUser({ name: 'Administrator', email: adminEmail, role: 'admin' }, adminPassword);
  if (!demo) return;

  const doctor = await upsertUser({ name: 'Priya Sharma', email: 'doctor@medicare.test', role: 'doctor', specialization: 'General Medicine', licenseNumber: 'DEMO-DOC-1', fee: 50000, availability: { days: [0, 1, 2, 3, 4, 5, 6] } }, DEMO_PASSWORD);
  await upsertUser({ name: 'Arjun Mehta', email: 'cardio@medicare.test', role: 'doctor', specialization: 'Cardiology', licenseNumber: 'DEMO-DOC-2', fee: 80000 }, DEMO_PASSWORD);
  const patient = await upsertUser({ name: 'Rahul Verma', email: 'patient@medicare.test', role: 'patient', phone: '9000000001', address: '12 Lake View Road', medicalHistory: { allergies: [{ name: 'Penicillin', severity: 'severe' }], conditions: ['Hypertension'], surgeries: ['Appendectomy (2019)'], familyHistory: ['Diabetes (father)'] } }, DEMO_PASSWORD);
  const pharmacy = await upsertUser({ name: 'Neha Kapoor', email: 'pharmacy@medicare.test', role: 'pharmacy', pharmacyName: 'CityCare Pharmacy', licenseNumber: 'DEMO-PH-1', address: '4 Market Street', phone: '9000000002' }, DEMO_PASSWORD);

  await upsertUser({ name: 'Kiran Rao', email: 'lab@medicare.test', role: 'lab', labName: 'HealthFirst Diagnostics', licenseNumber: 'DEMO-LAB-1', address: '21 Station Road', phone: '9000000003' }, DEMO_PASSWORD);

  const meds = await Medicine.find();
  const med = (n) => meds.find((m) => m.name === n);
  const expiry = toDate(addDays(localDate(), 365));
  for (const [name, , , price, stock, reorderLevel, supplier] of MEDICINES) {
    await Inventory.updateOne(
      { pharmacy: pharmacy._id, medicine: med(name)._id },
      { $setOnInsert: { price, reorderLevel, supplier, lastRestocked: new Date(), batches: [{ qty: stock, expiry }] } },
      { upsert: true },
    );
  }

  if (await Appointment.exists({ patient: patient._id })) return;
  const past = addDays(localDate(), -3);
  const next = addDays(localDate(), 2);
  await Appointment.create([
    { patient: patient._id, doctor: doctor._id, date: past, time: '10:00', startAt: toDate(past, '10:00'), reason: 'Headache and mild fever for two days', status: 'completed', doctorNotes: 'Rest and fluids.', vitals: { heartRate: 78, temperature: 37.4, bloodPressure: '128/84', glucose: 98 } },
    { patient: patient._id, doctor: doctor._id, date: next, time: '11:00', startAt: toDate(next, '11:00'), reason: 'Follow-up on blood pressure' },
  ]);
  const item = (name, dosage, frequency, duration, quantity) => ({ medicine: med(name)._id, name, dosage, frequency, duration, quantity });
  await Prescription.create({
    code: newCode(), patient: patient._id, doctor: doctor._id, expiresAt: toDate(addDays(localDate(), 30)),
    instructions: 'Take after food.',
    items: [item('Lisinopril 10mg', '1 tablet', 'Once a day', '30 days', 30), item('Paracetamol 650mg', '1 tablet', 'Twice a day', '5 days', 10)],
  });

  // Past sales so that reports have something to show
  for (let i = 1; i <= 9; i++) {
    const when = toDate(addDays(localDate(), -i), '12:00');
    const m = MEDICINES[4 + (i % 3)];
    const qty = 2 + (i % 4);
    const subtotal = m[3] * qty;
    const tax = Math.round(subtotal * 0.07);
    await Order.create({
      number: `DEMO${1000 + i}`, pharmacy: pharmacy._id, customerName: 'Walk-in customer', source: 'counter',
      items: [{ medicine: med(m[0])._id, name: m[0], qty, price: m[3] }], subtotal, taxRate: 7, tax, total: subtotal + tax,
      status: 'delivered', deliveredAt: when, payment: { status: 'paid', method: 'cash', paidAt: when },
    });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertConfig();
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) in server/.env');
    process.exit(1);
  }
  const demo = process.argv.includes('--demo');
  if (demo && config.isProd) {
    console.error('Demo data is not allowed in production');
    process.exit(1);
  }
  await mongoose.connect(config.mongoUri);
  await seed({ demo, adminEmail: ADMIN_EMAIL.toLowerCase(), adminPassword: ADMIN_PASSWORD });
  console.log(demo ? 'Seeded settings, catalog, admin and demo accounts (see README).' : 'Seeded settings, catalog and admin.');
  await mongoose.disconnect();
}
