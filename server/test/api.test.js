import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { testDatabase } from './testdb.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-'.repeat(3);

const { app } = await import('../src/app.js');
const { seed, DEMO_PASSWORD } = await import('../src/seed.js');
const auth = (await import('../src/routes/auth.js')).default;
const { localDate, addDays } = await import('../src/lib.js');
const { outbox } = await import('../src/mail.js');

let db, server, base;
const ADMIN_PASSWORD = 'Admin@12345';

function client() {
  let cookie = '';
  const call = async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'X-Requested-With': 'medicare', 'Content-Type': 'application/json', cookie, ...headers },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
  call.cookie = () => cookie;
  return call;
}
const post = (c, path, body) => c(path, { method: 'POST', body });
const login = async (email, password = DEMO_PASSWORD) => {
  const c = client();
  const res = await post(c, '/auth/login', { email, password });
  assert.equal(res.status, 200, res.body.error);
  return c;
};

/** Registers a patient and follows the confirmation link. */
async function signUp(data) {
  await post(anon, '/auth/register', { role: 'patient', ...data });
  await post(anon, '/auth/verify-email', { token: auth.lastVerifyToken });
}

let admin, patient, doctor, pharmacy, anon, cardio;
let medicines, doctorId, cardioId, patientId, pharmacyId;
const med = (name) => medicines.find((m) => m.name.startsWith(name))._id;
const stockOf = async (name) => (await pharmacy('/pharmacy/inventory')).body.inventory.find((i) => i.medicine.name.startsWith(name)).stock;
const tomorrow = () => addDays(localDate(), 1);

before(async () => {
  db = await testDatabase();
  await mongoose.connect(db.uri);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await seed({ demo: true, adminEmail: 'admin@medicare.test', adminPassword: ADMIN_PASSWORD });
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  anon = client();
  admin = await login('admin@medicare.test', ADMIN_PASSWORD);
  patient = await login('patient@medicare.test');
  doctor = await login('doctor@medicare.test');
  cardio = await login('cardio@medicare.test');
  pharmacy = await login('pharmacy@medicare.test');
  medicines = (await doctor('/medicines')).body.medicines;
  doctorId = (await doctor('/auth/me')).body.user.id;
  cardioId = (await cardio('/auth/me')).body.user.id;
  patientId = (await patient('/auth/me')).body.user.id;
  pharmacyId = (await pharmacy('/auth/me')).body.user.id;
});

after(async () => {
  server?.closeAllConnections();
  server?.close();
  await mongoose.disconnect();
  await db?.stop();
});

describe('accounts and permissions', () => {
  test('health check is public', async () => {
    assert.equal((await anon('/health')).body.status, 'OK');
  });

  test('protected routes need a session, and roles are enforced', async () => {
    assert.equal((await anon('/patient/overview')).status, 401);
    assert.equal((await patient('/pharmacy/inventory')).status, 403);
    assert.equal((await doctor('/admin/users')).status, 403);
    assert.equal((await pharmacy('/doctor/patients')).status, 403);
  });

  test('writes without the app header are blocked', async () => {
    const res = await patient('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'other' } });
    assert.equal(res.status, 403);
  });

  test('nobody can register as admin, and input is validated', async () => {
    assert.equal((await post(anon, '/auth/register', { role: 'admin', name: 'X', email: 'x@y.com', password: 'Abcdef12' })).status, 400);
    assert.equal((await post(anon, '/auth/register', { role: 'patient', name: 'X', email: 'bad', password: 'short' })).status, 400);
    assert.equal((await post(anon, '/auth/register', { role: 'patient', name: 'X', email: 'patient@medicare.test', password: 'Abcdef12' })).status, 409);
  });

  test('doctors and pharmacies cannot sign themselves up', async () => {
    for (const role of ['doctor', 'pharmacy']) {
      const data = { role, name: 'Self', email: `${role}@self.test`, password: 'Abcdef12', specialization: 'Cardiology', licenseNumber: 'L1', pharmacyName: 'P', address: 'A' };
      assert.equal((await post(anon, '/auth/register', data)).status, 400, role);
    }
  });

  test('admin adds accounts that work at once, and removes them', async () => {
    const doc = { role: 'doctor', name: 'New Doc', email: 'new@doc.test', password: 'Abcdef12', specialization: 'Cardiology', licenseNumber: 'L1' };
    const shop = { role: 'pharmacy', name: 'Owner', pharmacyName: 'New Pharmacy', email: 'new@shop.test', password: 'Abcdef12', licenseNumber: 'L2', address: '2 Road' };
    const person = { role: 'patient', name: 'Walk In', email: 'new@person.test', password: 'Abcdef12' };
    assert.equal((await post(patient, '/admin/users', doc)).status, 403);
    assert.equal((await post(admin, '/admin/users', { ...doc, licenseNumber: '' })).status, 400);
    assert.equal((await post(admin, '/admin/users', { ...doc, role: 'admin' })).status, 400);
    for (const [data, path] of [[doc, '/doctor/overview'], [shop, '/pharmacy/inventory'], [person, '/patient/overview']]) {
      const res = await post(admin, '/admin/users', data);
      assert.equal(res.status, 201, res.body.error);
      const session = await login(data.email, data.password);
      assert.equal((await session(path)).status, 200, path);
      assert.equal((await admin(`/admin/users/${res.body.user.id}`, { method: 'DELETE' })).status, 200);
      assert.equal((await session(path)).status, 401);
      assert.equal((await post(client(), '/auth/login', { email: data.email, password: data.password })).status, 401);
      assert.ok(!(await admin('/admin/users')).body.users.some((u) => u.email === data.email));
      assert.equal((await admin(`/admin/users/${res.body.user.id}`, { method: 'DELETE' })).status, 404);
    }
    assert.equal((await post(admin, '/admin/users', doc)).status, 201, 'a removed email can be used again');
  });

  test('wrong password is rejected without saying which part was wrong', async () => {
    const a = await post(client(), '/auth/login', { email: 'patient@medicare.test', password: 'nope12345' });
    const b = await post(client(), '/auth/login', { email: 'nobody@medicare.test', password: 'nope12345' });
    assert.equal(a.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  test('password reset works once and signs out old sessions', async () => {
    await signUp({ name: 'Reset Me', email: 'reset@me.test', password: 'Abcdef12' });
    const old = await login('reset@me.test', 'Abcdef12');
    await post(anon, '/auth/forgot-password', { email: 'reset@me.test' });
    const token = auth.lastResetToken;
    assert.equal((await post(anon, '/auth/reset-password', { token, password: 'Newpass123' })).status, 200);
    assert.equal((await post(anon, '/auth/reset-password', { token, password: 'Other1234' })).status, 400);
    assert.equal((await old('/auth/me')).status, 401);
    await login('reset@me.test', 'Newpass123');
  });
});

describe('appointments', () => {
  test('two people cannot book the same slot', async () => {
    const other = client();
    await signUp({ name: 'Second', email: 'second@p.test', password: 'Abcdef12' });
    await post(other, '/auth/login', { email: 'second@p.test', password: 'Abcdef12' });
    const slots = (await patient(`/patient/doctors/${doctorId}/slots?date=${tomorrow()}`)).body.slots;
    const booking = { doctorId, date: tomorrow(), time: slots[0], mode: 'in-person', reason: 'Recurring headache for a week' };
    const results = await Promise.all([post(patient, '/patient/appointments', booking), post(other, '/patient/appointments', booking)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const after_ = (await patient(`/patient/doctors/${doctorId}/slots?date=${tomorrow()}`)).body.slots;
    assert.ok(!after_.includes(slots[0]));
  });

  test('past dates and short reasons are refused', async () => {
    const past = { doctorId, date: addDays(localDate(), -1), time: '10:00', mode: 'chat', reason: 'A long enough reason' };
    assert.equal((await post(patient, '/patient/appointments', past)).status, 409);
    assert.equal((await post(patient, '/patient/appointments', { ...past, date: tomorrow(), reason: 'short' })).status, 400);
  });

  test('reschedule and cancel notify the doctor and free the slot', async () => {
    const date = addDays(localDate(), 5);
    const made = await post(patient, '/patient/appointments', { doctorId, date, time: '10:00', mode: 'chat', reason: 'Skin rash on the arm' });
    const id = made.body.appointment._id;
    assert.equal((await post(patient, `/patient/appointments/${id}/reschedule`, { date, time: '10:30' })).status, 200);
    assert.equal((await post(patient, `/patient/appointments/${id}/cancel`)).status, 200);
    assert.equal((await post(patient, `/patient/appointments/${id}/cancel`)).status, 409);
    assert.ok((await patient(`/patient/doctors/${doctorId}/slots?date=${date}`)).body.slots.includes('10:30'));
    assert.ok((await doctor('/notifications')).body.items.some((n) => n.title === 'Appointment cancelled'));
  });

  test('vitals cannot be recorded before the visit', async () => {
    const visit = (await doctor('/doctor/appointments')).body.appointments.find((a) => a.status === 'scheduled' && a.date > localDate());
    const res = await doctor(`/doctor/appointments/${visit._id}`, { method: 'PATCH', body: { vitals: { heartRate: 80 } } });
    assert.equal(res.status, 409);
  });

  test('a doctor records history and summaries, and the patient sees only shared ones', async () => {
    const path = `/doctor/patients/${patientId}`;
    const history = { allergies: [{ name: 'Penicillin', severity: 'severe' }], conditions: ['Asthma'], surgeries: [], familyHistory: [] };
    assert.equal((await cardio(`${path}/history`, { method: 'PUT', body: history })).status, 403);
    assert.equal((await post(cardio, `${path}/notes`, { text: 'x', shared: false })).status, 403);
    assert.equal((await doctor(`${path}/history`, { method: 'PUT', body: history })).status, 200);
    assert.equal((await post(doctor, `${path}/notes`, { text: 'Private finding', shared: false })).status, 201);
    assert.equal((await post(doctor, `${path}/notes`, { text: 'Drink more water', shared: true })).status, 201);
    const record = (await doctor(path)).body;
    assert.deepEqual(record.patient.medicalHistory.conditions, ['Asthma']);
    assert.equal(record.notes.length, 2);
    assert.deepEqual((await patient('/patient/notes')).body.notes.map((n) => n.text), ['Drink more water']);
    assert.equal((await admin('/patient/notes')).status, 403);
  });

  test('a visit is saved as one consultation, or not at all', async () => {
    const { Appointment } = await import('../src/models.js');
    const inThreeDays = addDays(localDate(), 3);
    const later = await Appointment.create({
      patient: patientId, doctor: doctorId, date: inThreeDays, time: '16:00', startAt: new Date(`${inThreeDays}T16:00:00+05:30`), reason: 'Came early',
    });
    const early = await post(doctor, `/doctor/appointments/${later._id}/consultation`, { diagnosis: 'Seen early', complete: true });
    assert.equal(early.status, 200, early.body.error);
    assert.equal(early.body.appointment.date, localDate());
    assert.equal((await doctor(`/doctor/appointments/${later._id}`)).body.appointment.status, 'completed');
    assert.equal((await cardio(`/doctor/appointments/${later._id}`)).status, 404);

    const visit = await Appointment.create({
      patient: patientId, doctor: doctorId, date: localDate(), time: '00:00', startAt: new Date(Date.now() - 3600000), reason: 'Fever for two days',
    });
    const path = `/doctor/appointments/${visit._id}/consultation`;
    const line = { medicineId: med('Loratadine'), dosage: '1', frequency: 'daily', duration: '3 days', quantity: 3 };
    assert.equal((await post(cardio, path, { diagnosis: 'x' })).status, 404);
    assert.equal((await post(doctor, path, { diagnosis: 'Not kept', items: [line, line] })).status, 400);
    assert.equal((await Appointment.findById(visit._id)).diagnosis, undefined);

    const res = await post(doctor, path, {
      symptoms: 'Fever', diagnosis: 'Viral fever', doctorNotes: 'Rest', vitals: { temperature: 38.2 }, items: [line], complete: true,
    });
    assert.equal(res.status, 200, res.body.error);
    assert.equal(res.body.appointment.status, 'completed');
    assert.equal(res.body.prescription.appointment, String(visit._id));
    const seen = (await patient('/patient/appointments')).body.appointments.find((a) => a._id === String(visit._id));
    assert.equal(seen.diagnosis, 'Viral fever');
  });

  test('a doctor can correct a past visit, an unused prescription and their own summary', async () => {
    const put = (c, path, body) => c(path, { method: 'PUT', body });
    const record = async () => (await doctor(`/doctor/patients/${patientId}`)).body;
    const visit = (await record()).appointments.find((a) => a.diagnosis === 'Viral fever');
    const fixed = await post(doctor, `/doctor/appointments/${visit._id}/consultation`, { diagnosis: 'Flu', vitals: {} });
    assert.equal(fixed.status, 200, fixed.body.error);
    assert.equal(fixed.body.appointment.status, 'completed');
    assert.equal(fixed.body.appointment.diagnosis, 'Flu');
    assert.equal(fixed.body.appointment.vitals?.temperature, undefined);

    const rx = (await record()).prescriptions.find((r) => r.appointment === visit._id);
    const items = [{ medicineId: med('Loratadine'), dosage: '2', frequency: 'daily', duration: '5 days', quantity: 5 }];
    assert.equal((await put(cardio, `/doctor/prescriptions/${rx._id}`, { items })).status, 404);
    assert.equal((await put(doctor, `/doctor/prescriptions/${rx._id}`, { items })).status, 200);
    assert.equal((await record()).prescriptions.find((r) => r._id === rx._id).items[0].quantity, 5);
    await post(doctor, `/doctor/prescriptions/${rx._id}/cancel`);
    assert.equal((await put(doctor, `/doctor/prescriptions/${rx._id}`, { items })).status, 409);

    const note = (await post(doctor, `/doctor/patients/${patientId}/notes`, { text: 'First', shared: false })).body.note;
    assert.equal((await put(cardio, `/doctor/notes/${note._id}`, { text: 'Not mine', shared: false })).status, 404);
    assert.equal((await put(doctor, `/doctor/notes/${note._id}`, { text: 'Corrected', shared: false })).status, 200);
    assert.ok((await record()).notes.some((n) => n._id === note._id && n.text === 'Corrected'));
  });

  test('a doctor sees and messages only their own patients', async () => {
    assert.equal((await cardio(`/doctor/patients/${patientId}`)).status, 403);
    assert.equal((await post(cardio, `/messages/${patientId}`, { body: 'hello' })).status, 403);
    assert.equal((await post(patient, `/messages/${cardioId}`, { body: 'hello' })).status, 403);
    assert.equal((await post(patient, `/messages/${doctorId}`, { body: 'Hello doctor' })).status, 201);
    assert.equal((await doctor(`/messages/${patientId}`)).body.messages.length, 1);
    const rx = { patientId, items: [{ medicineId: med('Loratadine'), dosage: '1', frequency: 'daily', duration: '3 days', quantity: 3 }] };
    assert.equal((await post(cardio, '/doctor/prescriptions', rx)).status, 403);
  });
});

async function prescribe(name, quantity) {
  const res = await post(doctor, '/doctor/prescriptions', {
    patientId, items: [{ medicineId: med(name), dosage: '1 tablet', frequency: 'Twice a day', duration: '5 days', quantity }],
  });
  assert.equal(res.status, 201, res.body.error);
  return res.body.prescription;
}
const send = (rx, extra = {}) => post(patient, `/patient/prescriptions/${rx._id}/send`, { pharmacyId, fulfilment: 'pickup', ...extra });
const act = (id, action, extra = {}) => post(pharmacy, `/pharmacy/orders/${id}/action`, { action, ...extra });
const myRx = async (rx) => (await patient('/patient/prescriptions')).body.prescriptions.find((p) => p._id === rx._id);

describe('prescription to delivery', () => {
  test('full online order: send, accept, ready, pay, hand over', async () => {
    const rx = await prescribe('Amoxicillin', 10);
    const options = (await patient(`/patient/prescriptions/${rx._id}/pharmacies`)).body.pharmacies;
    assert.equal(options[0].available, true);
    const before_ = await stockOf('Amoxicillin');
    const sent = await send(rx);
    assert.equal(sent.status, 201, sent.body.error);
    const { _id, total, subtotal, tax } = sent.body.order;
    assert.equal(total, subtotal + tax);
    assert.equal((await send(rx)).status, 409);
    assert.equal(await stockOf('Amoxicillin'), before_);

    assert.equal((await act(_id, 'ready')).status, 409);
    assert.equal((await act(_id, 'accept')).status, 200);
    assert.equal(await stockOf('Amoxicillin'), before_ - 10);
    assert.equal((await act(_id, 'ready')).status, 200);
    assert.equal((await act(_id, 'complete')).status, 409, 'cannot complete before payment');
    assert.equal((await act(_id, 'pay', { method: 'cash', received: total - 1 })).status, 400);
    assert.equal((await act(_id, 'pay', { method: 'cash', received: total + 500 })).body.order.payment.change, 500);
    assert.equal((await act(_id, 'complete')).status, 200);
    assert.equal((await myRx(rx)).status, 'filled');
  });

  test('cancelling returns stock, frees the prescription and flags a refund', async () => {
    const rx = await prescribe('Metformin', 20);
    const before_ = await stockOf('Metformin');
    const { _id } = (await send(rx, { fulfilment: 'delivery', address: '1 Road', phone: '999' })).body.order;
    await act(_id, 'accept');
    await act(_id, 'pay', { method: 'card' });
    assert.equal((await post(patient, `/patient/orders/${_id}/cancel`)).status, 409);
    assert.equal((await act(_id, 'cancel')).status, 400, 'reason required');
    const cancelled = await act(_id, 'cancel', { reason: 'Courier unavailable' });
    assert.equal(cancelled.body.order.payment.status, 'refund-due');
    assert.equal(await stockOf('Metformin'), before_);
    assert.equal((await myRx(rx)).status, 'pending');
    assert.equal((await act(_id, 'refund')).body.order.payment.status, 'refunded');
  });

  test('home delivery goes out, is paid on arrival and completes', async () => {
    const rx = await prescribe('Omeprazole', 4);
    const { _id, total } = (await send(rx, { fulfilment: 'delivery', address: '1 Road', phone: '999' })).body.order;
    for (const action of ['accept', 'ready', 'dispatch']) assert.equal((await act(_id, action)).status, 200, action);
    assert.equal((await act(_id, 'cancel', { reason: 'Too late' })).status, 409);
    assert.equal((await act(_id, 'complete')).status, 409);
    assert.equal((await act(_id, 'pay', { method: 'cash', received: total })).status, 200);
    assert.equal((await act(_id, 'complete')).body.order.status, 'delivered');
    assert.equal((await myRx(rx)).status, 'filled');
  });

  test('an administrator can cancel an open order', async () => {
    const rx = await prescribe('Cetirizine', 3);
    const { _id } = (await send(rx)).body.order;
    assert.equal((await post(admin, `/admin/orders/${_id}/cancel`, { reason: 'Duplicate' })).status, 200);
    assert.equal((await myRx(rx)).status, 'pending');
  });

  test('refill: patient asks, doctor approves, a new prescription appears', async () => {
    const filled = (await patient('/patient/prescriptions')).body.prescriptions.find((p) => p.status === 'filled');
    const count = (await patient('/patient/prescriptions')).body.prescriptions.length;
    assert.equal((await post(patient, `/patient/prescriptions/${filled._id}/refill`)).status, 200);
    assert.equal((await post(doctor, `/doctor/prescriptions/${filled._id}/refill`, { approve: true })).status, 200);
    assert.equal((await post(doctor, `/doctor/prescriptions/${filled._id}/refill`, { approve: true })).status, 409);
    assert.equal((await patient('/patient/prescriptions')).body.prescriptions.length, count + 1);
  });
});

const sale = (items, extra = {}) => post(pharmacy, '/pharmacy/checkout', {
  idempotencyKey: crypto.randomUUID(), customerName: 'Walk-in', items, method: 'card', ...extra,
});

describe('counter checkout', () => {
  test('prescription medicines need a valid, unused code', async () => {
    const items = [{ medicineId: med('Atorvastatin'), qty: 5 }];
    assert.equal((await sale(items)).status, 409);
    const rx = await prescribe('Atorvastatin', 5);
    assert.equal((await sale([{ medicineId: med('Atorvastatin'), qty: 6 }], { prescriptionCode: rx.code })).status, 409);
    const ok = await sale(items, { prescriptionCode: rx.code });
    assert.equal(ok.status, 201, ok.body.error);
    assert.equal((await sale(items, { prescriptionCode: rx.code })).status, 409);
    assert.equal((await myRx(rx)).status, 'filled');
  });

  test('retrying the same checkout does not sell twice', async () => {
    const before_ = await stockOf('Loratadine');
    const key = crypto.randomUUID();
    const items = [{ medicineId: med('Loratadine'), qty: 2 }];
    const [a, b] = await Promise.all([sale(items, { idempotencyKey: key }), sale(items, { idempotencyKey: key })]);
    assert.equal(a.body.order.number, b.body.order.number);
    assert.equal(await stockOf('Loratadine'), before_ - 2);
  });

  test('simultaneous sales never oversell', async () => {
    const have = await stockOf('Ibuprofen');
    const items = [{ medicineId: med('Ibuprofen'), qty: have - 1 }];
    const results = await Promise.all([sale(items), sale(items), sale(items)]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await stockOf('Ibuprofen'), 1);
  });

  test('restock needs a future expiry and positive quantity', async () => {
    const item = (await pharmacy('/pharmacy/inventory')).body.inventory.find((i) => i.medicine.name.startsWith('Ibuprofen'));
    const restock = (body) => post(pharmacy, `/pharmacy/inventory/${item.id}/restock`, body);
    assert.equal((await restock({ quantity: -5, expiry: addDays(localDate(), 90) })).status, 400);
    assert.equal((await restock({ quantity: 5, expiry: localDate() })).status, 400);
    assert.equal((await restock({ quantity: 50, expiry: addDays(localDate(), 90) })).status, 200);
    assert.equal(await stockOf('Ibuprofen'), 51);
  });

  test('reports add up and reject a backwards range', async () => {
    const res = await pharmacy(`/pharmacy/reports?from=${addDays(localDate(), -29)}&to=${localDate()}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.days.length, 30);
    assert.equal(res.body.days.reduce((s, d) => s + d.revenue, 0), res.body.totals.revenue);
    assert.ok(res.body.totals.orders > 0);
    assert.equal((await pharmacy(`/pharmacy/reports?from=${localDate()}&to=${addDays(localDate(), -1)}`)).status, 400);
  });
});

describe('administration', () => {
  test('administrators can view appointments but not create or cancel them', async () => {
    const { body } = await admin('/admin/appointments');
    assert.ok(body.appointments.length);
    assert.equal((await post(admin, '/admin/appointments', {})).status, 404);
    assert.equal((await post(admin, `/admin/appointments/${body.appointments[0]._id}/cancel`, { reason: 'x' })).status, 404);
  });

  test('admin adds a category, and orders come with their pharmacies', async () => {
    assert.equal((await post(admin, '/admin/categories', { name: 'Antiviral' })).status, 201);
    assert.equal((await post(admin, '/admin/categories', { name: 'antiviral' })).status, 409);
    assert.equal((await post(patient, '/admin/categories', { name: 'Other' })).status, 403);
    assert.ok((await admin('/admin/medicines')).body.categories.includes('Antiviral'));
    const { pharmacies } = (await admin('/admin/orders')).body;
    const { orders } = (await admin(`/admin/orders?pharmacy=${pharmacyId}`)).body;
    assert.ok(pharmacies.length);
    assert.equal(orders.length, Math.min(20, pharmacies.find((p) => p._id === pharmacyId).orders));
  });

  test('admin views never contain medical details', async () => {
    const appts = JSON.stringify((await admin('/admin/appointments')).body);
    const orders = JSON.stringify((await admin(`/admin/orders?pharmacy=${pharmacyId}`)).body);
    const users = JSON.stringify((await admin('/admin/users')).body);
    for (const secret of ['reason":', 'doctorNotes', 'vitals']) assert.ok(!appts.includes(secret), secret);
    assert.ok(!orders.includes('Amoxicillin'));
    for (const secret of ['allergies', 'passwordHash', 'resetToken']) assert.ok(!users.includes(secret), secret);
  });

  test('admin edits an account but cannot set its password', async () => {
    const account = { role: 'doctor', name: 'Edit Me', email: 'edit.me@medicare.test', password: 'First@12345', specialization: 'Neurology', licenseNumber: 'L-1' };
    const { id } = (await post(admin, '/admin/users', account)).body.user;
    const mine = await login(account.email, account.password);
    const save = (who, body) => who(`/admin/users/${id}`, { method: 'PUT', body });
    const changes = { name: 'Edited Doctor', email: 'edited@medicare.test', specialization: 'Cardiology', licenseNumber: 'L-2', role: 'admin' };

    assert.equal((await save(patient, changes)).status, 403);
    assert.equal((await save(admin, { ...changes, licenseNumber: '' })).status, 400);
    assert.equal((await save(admin, { ...changes, email: 'patient@medicare.test' })).status, 409);
    assert.equal((await save(admin, changes)).status, 200);
    const { user } = (await mine('/auth/me')).body;
    assert.deepEqual([user.name, user.specialization, user.role], ['Edited Doctor', 'Cardiology', 'doctor']);

    assert.equal((await post(admin, `/admin/users/${id}/password`, { password: 'Second@12345' })).status, 404);
  });

  test('long lists are split into pages that do not overlap', async () => {
    for (let i = 0; i < 22; i += 1) await post(admin, '/admin/specialties', { name: `Paging ${i}` });
    const first = (await admin('/admin/audit')).body;
    const second = (await admin('/admin/audit?page=2')).body;
    assert.equal(first.entries.length, 20);
    assert.ok(second.entries.length > 0 && first.pages >= 2);
    assert.ok(!second.entries.some((e) => first.entries.some((f) => f._id === e._id)));
    assert.equal((await admin('/admin/audit?page=999')).body.page, first.pages);
    assert.equal((await admin('/admin/users?page=0')).status, 400);
    assert.equal((await admin('/admin/users?q=Priya')).body.total, 1);
    const appts = (await doctor('/doctor/appointments?status=completed')).body;
    assert.ok(appts.appointments.every((a) => a.status === 'completed'));
    assert.equal(appts.total, appts.counts.completed ?? 0);
  });

  test('only an admin can add a specialty, once', async () => {
    assert.equal((await post(doctor, '/admin/specialties', { name: 'Ophthalmology' })).status, 403);
    assert.equal((await post(admin, '/admin/specialties', { name: 'Ophthalmology' })).status, 201);
    assert.equal((await post(admin, '/admin/specialties', { name: 'ophthalmology' })).status, 409);
    assert.ok((await admin('/settings')).body.settings.specialties.includes('Ophthalmology'));
  });

  test('platform rules are fixed and tax is applied to sales', async () => {
    assert.equal((await admin('/admin/settings', { method: 'PUT', body: {} })).status, 404);
    const { order } = (await sale([{ medicineId: med('Paracetamol'), qty: 10 }])).body;
    assert.equal(order.tax, Math.round(order.subtotal * 0.07));
  });

  test('medicine catalog can be extended without duplicates', async () => {
    const body = { name: 'Vitamin C 500mg', category: 'Supplement', requiresPrescription: false, active: true };
    assert.equal((await post(admin, '/admin/medicines', body)).status, 201);
    assert.equal((await post(admin, '/admin/medicines', body)).status, 409);
  });

  test('suspending a pharmacy cancels open orders and ends its session', async () => {
    const rx = await prescribe('Simvastatin', 5);
    const before_ = await stockOf('Simvastatin');
    const { _id } = (await send(rx)).body.order;
    await act(_id, 'accept');
    assert.equal((await post(admin, `/admin/users/${pharmacyId}/status`, { status: 'suspended' })).status, 200);
    assert.equal((await pharmacy('/pharmacy/orders')).status, 401);
    assert.equal((await myRx(rx)).status, 'pending');
    await post(admin, `/admin/users/${pharmacyId}/status`, { status: 'active' });
    pharmacy = await login('pharmacy@medicare.test');
    assert.equal(await stockOf('Simvastatin'), before_);
    assert.ok((await admin('/admin/audit')).body.entries.length >= 3);
  });
});

describe('email, fees, specialties and reports', () => {
  const PDF = Buffer.from('%PDF-1.4 test file');
  const upload = async (c, query, body = PDF, type = 'application/pdf') => {
    const cookie = c.cookie();
    const res = await fetch(`${base}/api/reports${query}`, { method: 'POST', headers: { 'X-Requested-With': 'medicare', 'Content-Type': type, cookie }, body });
    return { status: res.status, body: await res.json() };
  };
  const file = async (c, id) => fetch(`${base}/api/reports/${id}/file`, { headers: { cookie: c.cookie() } });

  test('a new sign-up cannot sign in until the email is confirmed', async () => {
    const account = { email: 'new@person.test', password: 'Abcdef12' };
    const made = await post(anon, '/auth/register', { role: 'patient', name: 'New Person', ...account });
    assert.equal(made.body.verify, true);
    const blocked = await post(client(), '/auth/login', account);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.fields.unverified, true);
    const first = auth.lastVerifyToken;
    await post(anon, '/auth/resend-verification', { email: account.email });
    assert.equal((await post(anon, '/auth/verify-email', { token: first })).status, 400);
    assert.equal((await post(anon, '/auth/verify-email', { token: auth.lastVerifyToken })).status, 200);
    await login(account.email, account.password);
    assert.equal((await post(anon, '/auth/register', { role: 'patient', name: 'Other', ...account })).status, 409);
  });

  test('booking and cancelling email both people, without the reason', async () => {
    outbox.length = 0;
    const date = addDays(localDate(), 9);
    const made = await post(patient, '/patient/appointments', { doctorId, date, time: '11:00', mode: 'chat', reason: 'Very private symptoms here' });
    await post(patient, `/patient/appointments/${made.body.appointment._id}/cancel`);
    await new Promise((r) => setTimeout(r, 1500));
    for (const subject of ['MediCare: Appointment confirmed', 'MediCare: Appointment cancelled']) {
      assert.deepEqual(outbox.filter((m) => m.subject === subject).map((m) => m.to).sort(), ['doctor@medicare.test', 'patient@medicare.test'], subject);
    }
    assert.ok(!JSON.stringify(outbox).includes('private symptoms'));
  });

  test('a completed visit is billed at the booked fee and can be paid once', async () => {
    const slots = (await patient(`/patient/doctors/${doctorId}/slots?date=${localDate()}`)).body.slots;
    const date = slots.length ? localDate() : tomorrow();
    const time = slots.length ? slots[0] : '12:00';
    const made = await post(patient, '/patient/appointments', { doctorId, date, time, mode: 'in-person', reason: 'Follow up on blood pressure' });
    assert.equal(made.body.appointment.fee, 50000);
    const id = made.body.appointment._id;
    assert.equal((await post(doctor, `/doctor/appointments/${id}/payment`, { method: 'cash' })).status, 409);
    const done = await post(doctor, `/doctor/appointments/${id}/consultation`, { diagnosis: 'Stable', complete: true });
    assert.equal(done.status, 200, done.body.error);
    assert.equal(done.body.appointment.bill.amount, 50000);
    assert.equal((await post(cardio, `/doctor/appointments/${id}/payment`, { method: 'cash' })).status, 409);
    assert.equal((await post(doctor, `/doctor/appointments/${id}/payment`, { method: 'cash' })).status, 200);
    assert.equal((await post(doctor, `/doctor/appointments/${id}/payment`, { method: 'cash' })).status, 409);
  });

  test('specialties can be renamed, and only unused ones removed', async () => {
    assert.equal((await post(doctor, '/admin/specialties/remove', { name: 'Cardiology' })).status, 403);
    assert.equal((await post(admin, '/admin/specialties/remove', { name: 'Cardiology' })).status, 409);
    assert.equal((await post(admin, '/admin/specialties/rename', { from: 'Cardiology', to: 'General Medicine' })).status, 409);
    assert.equal((await post(admin, '/admin/specialties/rename', { from: 'Cardiology', to: 'Heart Care' })).status, 200);
    assert.equal((await cardio('/auth/me')).body.user.specialization, 'Heart Care');
    await post(admin, '/admin/specialties', { name: 'Unused' });
    assert.equal((await post(admin, '/admin/specialties/remove', { name: 'Unused' })).status, 200);
  });

  test('reports are private to the patient and their doctors', async () => {
    assert.equal((await upload(patient, '?title=Blood%20test', Buffer.from('<script>'))).status, 400);
    const made = await upload(patient, '?title=Blood%20test');
    assert.equal(made.status, 201, made.body.error);
    const res = await file(doctor, made.body.id);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment/);
    assert.equal(Buffer.from(await res.arrayBuffer()).toString(), PDF.toString());
    assert.equal((await file(cardio, made.body.id)).status, 403);
    assert.equal((await file(pharmacy, made.body.id)).status, 403);
    assert.equal((await file(admin, made.body.id)).status, 403);
    assert.equal((await cardio(`/reports?patient=${patientId}`)).status, 403);
    assert.equal((await doctor(`/reports/${made.body.id}`, { method: 'DELETE' })).status, 403);
    assert.equal((await patient(`/reports/${made.body.id}`, { method: 'DELETE' })).status, 200);
  });
});

describe('lab tests and demo payment', () => {
  let lab, orderId;
  const result = async (c, id) => {
    const res = await fetch(`${base}/api/lab/orders/${id}/result?title=Report`, {
      method: 'POST', headers: { 'X-Requested-With': 'medicare', 'Content-Type': 'application/pdf', cookie: c.cookie() }, body: Buffer.from('%PDF-1.4 result'),
    });
    return res.status;
  };

  test('doctor orders, patient chooses, laboratory returns the result', async () => {
    lab = await login('lab@medicare.test');
    const labId = (await lab('/auth/me')).body.user.id;
    const tests = (await doctor('/lab-tests')).body.tests.slice(0, 2);
    const made = await post(doctor, `/doctor/patients/${patientId}/lab-orders`, { tests: tests.map((t) => t._id), note: 'Fasting' });
    assert.equal(made.status, 201, made.body.error);
    assert.equal(made.body.order.total, tests[0].price + tests[1].price);
    orderId = made.body.order._id;
    assert.equal((await lab('/lab/orders')).body.orders.length, 0);
    assert.equal((await post(patient, `/patient/lab-orders/${orderId}/send`, { labId })).status, 200);
    assert.equal((await lab('/lab/orders')).body.orders.length, 1);
    assert.equal(await result(lab, orderId), 409); // no sample yet
    assert.equal((await post(lab, `/lab/orders/${orderId}/collect`)).status, 200);
    assert.equal((await post(doctor, `/doctor/lab-orders/${orderId}/cancel`)).status, 409);
    assert.equal(await result(lab, orderId), 201);
    const mine = (await patient('/patient/lab-orders')).body.orders[0];
    assert.equal(mine.status, 'completed');
    assert.equal(mine.files.length, 1);
    assert.equal((await fetch(`${base}/api/reports/${mine.files[0]._id}/file`, { headers: { cookie: doctor.cookie() } })).status, 200);
  });

  test('a laboratory sees nothing else, and others cannot use its pages', async () => {
    assert.equal((await lab(`/reports?patient=${patientId}`)).status, 403);
    assert.equal((await lab(`/doctor/patients/${patientId}`)).status, 403);
    assert.equal((await patient('/lab/orders')).status, 403);
    assert.equal((await doctor('/lab/orders')).status, 403);
    assert.equal((await post(doctor, '/admin/lab-tests', { name: 'X', price: 100 })).status, 403);
    assert.equal((await post(admin, '/admin/lab-tests', { name: 'ecg', price: 100 })).status, 409);
  });

  test('a returned paid order is refunded and can be paid again', async () => {
    const labId = (await lab('/auth/me')).body.user.id;
    const test = (await doctor('/lab-tests')).body.tests[0];
    const id = (await post(doctor, `/doctor/patients/${patientId}/lab-orders`, { tests: [test._id] })).body.order._id;
    await post(patient, `/patient/lab-orders/${id}/send`, { labId });
    await post(patient, `/patient/lab-orders/${id}/pay`, { method: 'card' });
    assert.equal((await post(lab, `/lab/orders/${id}/reject`, { reason: 'Machine is down' })).status, 200);
    const refund = (await lab('/lab/refunds')).body.refunds.find((r) => r.orderId === id);
    assert.equal(refund.amount, test.price);
    assert.equal((await admin('/admin/lab-refunds')).body.refunds.length, 0); // the lab can still settle it
    await post(patient, `/patient/lab-orders/${id}/send`, { labId });
    assert.equal((await post(patient, `/patient/lab-orders/${id}/pay`, { method: 'upi' })).status, 200);
    assert.equal((await post(lab, `/lab/orders/${id}/refunds/${refund.id}`)).status, 200);
    assert.equal((await post(lab, `/lab/orders/${id}/refunds/${refund.id}`)).status, 409);
    const mine = (await patient('/patient/lab-orders')).body.orders.find((o) => o._id === id);
    assert.equal(mine.refunds[0].status, 'refunded');
    assert.equal(mine.payment.status, 'paid');
  });

  test('a demo payment marks a lab bill paid once', async () => {
    assert.equal((await post(patient, `/patient/lab-orders/${orderId}/pay`, { method: 'cheque' })).status, 400);
    assert.equal((await post(patient, `/patient/lab-orders/${orderId}/pay`, { method: 'upi' })).status, 200);
    assert.equal((await post(patient, `/patient/lab-orders/${orderId}/pay`, { method: 'upi' })).status, 409);
    assert.equal((await post(lab, `/lab/orders/${orderId}/payment`, { method: 'cash' })).status, 409);
  });
});

describe('remaining actions', () => {
  const ok = async (promise, label) => {
    const res = await promise;
    assert.ok(res.status < 300, `${label}: ${res.status} ${res.body.error || ''}`);
    return res.body;
  };
  const put = (c, path, body) => c(path, { method: 'PUT', body });
  const fresh = async (role, email) => {
    const extra = { doctor: { specialization: 'Dermatology', licenseNumber: 'R1' }, pharmacy: { pharmacyName: 'Extra Pharmacy', licenseNumber: 'R2', address: 'A' }, patient: {} }[role];
    await ok(post(admin, '/admin/users', { role, name: `Extra ${role}`, email, password: 'Abcdef12', ...extra }), 'add ' + role);
    return login(email, 'Abcdef12');
  };

  test('profile, password, availability, notifications and sign out', async () => {
    const doc = await fresh('doctor', 'extra.doc@x.test');
    await ok(put(doc, '/me', { name: 'Renamed Doctor', phone: '12345' }), 'profile');
    await ok(put(doc, '/me/availability', { days: [1, 2], start: '10:00', end: '12:00', leaves: [] }), 'availability');
    assert.equal((await put(doc, '/me/availability', { days: [1], start: '12:00', end: '10:00', leaves: [] })).status, 400);
    assert.equal((await put(doc, '/me/password', { current: 'wrong-one1', next: 'Newpass123' })).status, 400);
    await ok(put(doc, '/me/password', { current: 'Abcdef12', next: 'Newpass123' }), 'password');
    await ok(post(doc, '/notifications/read'), 'notifications');
    await ok(post(doc, '/auth/logout'), 'logout');
    assert.equal((await doc('/auth/me')).status, 401);
  });

  test('patient history, doctor list, laboratories, contacts, orders and reports', async () => {
    await ok(put(patient, '/patient/history', { allergies: [{ name: 'Dust', severity: 'mild' }], conditions: [], surgeries: [], familyHistory: [] }), 'history');
    assert.ok((await ok(patient('/patient/doctors'), 'doctors')).doctors.length);
    assert.ok((await ok(patient('/patient/labs'), 'labs')).labs.length);
    await ok(patient('/patient/orders'), 'orders');
    await ok(patient('/reports'), 'reports');
    assert.ok((await ok(patient('/messages/contacts'), 'contacts')).contacts.length);
    assert.ok((await ok(doctor('/doctor/patients'), 'patients')).patients.length);
    await ok(doctor(`/doctor/patients/${patientId}/lab-orders`), 'patient lab orders');
  });

  test('a patient can cancel an order only before the pharmacy starts it', async () => {
    const rx = (await post(doctor, '/doctor/prescriptions', { patientId, items: [{ medicineId: med('Metformin'), dosage: '1', frequency: 'daily', duration: '5 days', quantity: 1 }] })).body;
    const id = rx.prescription?._id ?? (await patient('/patient/prescriptions?view=active')).body.prescriptions[0]._id;
    const made = await ok(post(patient, `/patient/prescriptions/${id}/send`, { pharmacyId, fulfilment: 'pickup' }), 'order');
    await ok(post(patient, `/patient/orders/${made.order._id}/cancel`), 'cancel order');
    assert.equal((await post(patient, `/patient/orders/${made.order._id}/cancel`)).status, 409);
  });

  test('pharmacy overview, inventory and prescription screens', async () => {
    const chemist = await fresh('pharmacy', 'extra.ph@x.test');
    const item = { medicineId: med('Metformin'), price: 500, quantity: 5, reorderLevel: 2, supplier: 'MedExpress', expiry: addDays(localDate(), 100) };
    await ok(post(chemist, '/pharmacy/inventory', item), 'add stock item');
    assert.equal((await post(chemist, '/pharmacy/inventory', item)).status, 409);
    const added = (await chemist('/pharmacy/inventory')).body.inventory[0];
    await ok(put(chemist, `/pharmacy/inventory/${(added._id ?? added.id)}`, { price: 600, reorderLevel: 3, supplier: 'GlobalMeds' }), 'edit item');
    assert.ok((await ok(chemist(`/pharmacy/inventory/${(added._id ?? added.id)}/movements`), 'movements')).movements.length);
    assert.equal((await pharmacy(`/pharmacy/inventory/${(added._id ?? added.id)}/movements`)).status, 404);
    await ok(chemist('/pharmacy/overview'), 'overview');
    await ok(chemist('/pharmacy/orders'), 'orders');
    await ok(chemist('/pharmacy/prescriptions'), 'prescriptions');
    const made = await ok(post(doctor, '/doctor/prescriptions', { patientId, items: [{ medicineId: med('Metformin'), dosage: '1', frequency: 'daily', duration: '5 days', quantity: 1 }] }), 'prescribe');
    await ok(chemist(`/pharmacy/prescriptions/lookup/${made.prescription.code}`), 'lookup');
  });

  test('doctor can close a visit without the form, and cancel a test order', async () => {
    const doc = await login('cardio@medicare.test');
    const made = await ok(post(patient, '/patient/appointments', { doctorId: cardioId, date: addDays(localDate(), 12), time: (await patient(`/patient/doctors/${cardioId}/slots?date=${addDays(localDate(), 12)}`)).body.slots[0] ?? '10:00', mode: 'chat', reason: 'Palpitations at night' }), 'book');
    await ok(doc(`/doctor/appointments/${made.appointment._id}`, { method: 'PATCH', body: { status: 'cancelled', cancelReason: 'Away' } }), 'cancel visit');
    const test_ = (await doctor('/lab-tests')).body.tests[0];
    const order = await ok(post(doctor, `/doctor/patients/${patientId}/lab-orders`, { tests: [test_._id] }), 'order tests');
    await ok(post(doctor, `/doctor/lab-orders/${order.order._id}/cancel`), 'cancel tests');
  });

  test('withdrawing a test order, paying at the laboratory and by the patient', async () => {
    const labUser = await login('lab@medicare.test');
    const labId = (await labUser('/auth/me')).body.user.id;
    const test_ = (await doctor('/lab-tests')).body.tests[0];
    const id = (await ok(post(doctor, `/doctor/patients/${patientId}/lab-orders`, { tests: [test_._id] }), 'order')).order._id;
    await ok(post(patient, `/patient/lab-orders/${id}/send`, { labId }), 'send');
    await ok(post(patient, `/patient/lab-orders/${id}/withdraw`), 'withdraw');
    await ok(post(patient, `/patient/lab-orders/${id}/send`, { labId }), 'send again');
    await ok(post(labUser, `/lab/orders/${id}/payment`, { method: 'cash' }), 'counter payment');
    await ok(labUser('/lab/overview'), 'overview');

    const bill = (await patient('/patient/appointments?view=past')).body.appointments.find((a) => a.bill?.status === 'unpaid');
    if (bill) await ok(post(patient, `/patient/appointments/${bill._id}/pay`, { method: 'upi' }), 'pay visit');
    else {
      const slots = (await patient(`/patient/doctors/${doctorId}/slots?date=${addDays(localDate(), 8)}`)).body.slots;
      const a = (await ok(post(patient, '/patient/appointments', { doctorId, date: addDays(localDate(), 8), time: slots[0], mode: 'in-person', reason: 'Yearly health check' }), 'book')).appointment;
      await ok(post(doctor, `/doctor/appointments/${a._id}/consultation`, { diagnosis: 'Fine', complete: true }), 'complete');
      await ok(post(patient, `/patient/appointments/${a._id}/pay`, { method: 'upi' }), 'pay visit');
    }
  });

  test('admin overview, specialties, medicines, lab tests and refunds of a removed laboratory', async () => {
    await ok(admin('/admin/overview'), 'overview');
    assert.ok((await ok(admin('/admin/specialties'), 'specialties')).specialties.some((s) => s.doctors > 0));
    const made = await ok(post(admin, '/admin/lab-tests', { name: 'Vitamin D', price: 90000 }), 'add test');
    await ok(put(admin, `/admin/lab-tests/${made.test._id}`, { name: 'Vitamin D', price: 95000, active: false }), 'edit test');
    assert.ok(!(await doctor('/lab-tests')).body.tests.some((t) => t.name === 'Vitamin D'));
    const metformin = (await admin('/medicines')).body.medicines.find((m) => m.name.startsWith('Metformin'));
    await ok(put(admin, `/admin/medicines/${metformin._id}`, { name: metformin.name, category: metformin.category, requiresPrescription: metformin.requiresPrescription, active: true }), 'edit medicine');

    await ok(post(admin, '/admin/users', { role: 'lab', name: 'Temp', email: 'temp.lab@x.test', password: 'Abcdef12', labName: 'Temp Lab', licenseNumber: 'T1', address: 'A' }), 'add lab');
    const labId = (await login('temp.lab@x.test', 'Abcdef12'), (await patient('/patient/labs')).body.labs.find((l) => l.labName === 'Temp Lab')._id);
    const id = (await ok(post(doctor, `/doctor/patients/${patientId}/lab-orders`, { tests: [(await doctor('/lab-tests')).body.tests[0]._id] }), 'order')).order._id;
    await ok(post(patient, `/patient/lab-orders/${id}/send`, { labId }), 'send');
    await ok(post(patient, `/patient/lab-orders/${id}/pay`, { method: 'card' }), 'pay');
    await ok(admin(`/admin/users/${labId}`, { method: 'DELETE' }), 'remove lab');
    const refund = (await admin('/admin/lab-refunds')).body.refunds.find((r) => r.orderId === id);
    assert.ok(refund, 'admin sees the refund');
    await ok(post(admin, `/admin/lab-refunds/${id}/${refund.id}`), 'settle refund');
    const mine = (await patient('/patient/lab-orders')).body.orders.find((o) => o._id === id);
    assert.equal(mine.status, 'ordered');
  });
});
