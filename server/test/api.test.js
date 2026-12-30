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

let db, server, base;
const ADMIN_PASSWORD = 'Admin@12345';

function client() {
  let cookie = '';
  return async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'X-Requested-With': 'medicare', 'Content-Type': 'application/json', cookie, ...headers },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
const post = (c, path, body) => c(path, { method: 'POST', body });
const login = async (email, password = DEMO_PASSWORD) => {
  const c = client();
  const res = await post(c, '/auth/login', { email, password });
  assert.equal(res.status, 200, res.body.error);
  return c;
};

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

  test('a new doctor waits for approval, then gets access', async () => {
    const data = { role: 'doctor', name: 'New Doc', email: 'new@doc.test', password: 'Abcdef12', specialization: 'Cardiology', licenseNumber: 'L1', status: 'active' };
    assert.equal((await post(anon, '/auth/register', data)).body.status, 'pending');
    const newDoc = await login('new@doc.test', 'Abcdef12');
    assert.equal((await newDoc('/doctor/overview')).status, 403);
    const pending = (await admin('/admin/users?status=pending')).body.users;
    assert.equal(pending.length, 1);
    assert.equal((await post(admin, `/admin/users/${pending[0].id}/status`, { status: 'active' })).status, 200);
    assert.equal((await newDoc('/doctor/overview')).status, 200);
  });

  test('wrong password is rejected without saying which part was wrong', async () => {
    const a = await post(client(), '/auth/login', { email: 'patient@medicare.test', password: 'nope12345' });
    const b = await post(client(), '/auth/login', { email: 'nobody@medicare.test', password: 'nope12345' });
    assert.equal(a.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  test('password reset works once and signs out old sessions', async () => {
    await post(anon, '/auth/register', { role: 'patient', name: 'Reset Me', email: 'reset@me.test', password: 'Abcdef12' });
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
    await post(other, '/auth/register', { role: 'patient', name: 'Second', email: 'second@p.test', password: 'Abcdef12' });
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
  test('admin views never contain medical details', async () => {
    const appts = JSON.stringify((await admin('/admin/appointments')).body);
    const orders = JSON.stringify((await admin('/admin/orders')).body);
    const users = JSON.stringify((await admin('/admin/users')).body);
    for (const secret of ['reason":', 'doctorNotes', 'vitals']) assert.ok(!appts.includes(secret), secret);
    assert.ok(!orders.includes('Amoxicillin'));
    for (const secret of ['allergies', 'passwordHash', 'resetToken']) assert.ok(!users.includes(secret), secret);
  });

  test('settings change the tax applied to new sales', async () => {
    const settings = (await anon('/settings')).body.settings;
    const res = await admin('/admin/settings', { method: 'PUT', body: { ...settings, taxRate: 10 } });
    assert.equal(res.status, 200, res.body.error);
    const { order } = (await sale([{ medicineId: med('Paracetamol'), qty: 10 }])).body;
    assert.equal(order.tax, Math.round(order.subtotal * 0.1));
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
