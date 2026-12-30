// Business rules shared by several roles: stock, orders, cancellations.
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { returnToPatient } from './labOrders.js';
import { appointmentMail } from './appointmentMail.js';
import { Inventory, Order, Prescription, Appointment, Counter, User, LabOrder } from './models.js';
import { fail, notify, getSettings, toDate, localDate, addDays } from './lib.js';

export const tx = async (work) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
};

export const usableStock = (inv) =>
  inv.batches.reduce((sum, b) => sum + (b.expiry > new Date() ? b.qty : 0), 0);

export const inventoryView = (inv) => {
  const stock = usableStock(inv);
  const live = inv.batches.filter((b) => b.qty > 0).sort((a, b) => a.expiry - b.expiry);
  return {
    id: inv._id,
    medicine: inv.medicine,
    price: inv.price,
    reorderLevel: inv.reorderLevel,
    supplier: inv.supplier,
    lastRestocked: inv.lastRestocked,
    stock,
    expired: live.filter((b) => b.expiry <= new Date()).reduce((s, b) => s + b.qty, 0),
    nextExpiry: live.find((b) => b.expiry > new Date())?.expiry ?? null,
    level: stock < inv.reorderLevel ? 'low' : stock < inv.reorderLevel * 2 ? 'normal' : 'good',
  };
};

export async function nextOrderNumber() {
  const c = await Counter.findOneAndUpdate(
    { _id: 'order' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' },
  );
  return `MED${12344 + c.value}`;
}

export async function nextBillNumber() {
  const c = await Counter.findOneAndUpdate({ _id: 'bill' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
  return `VIS${1000 + c.value}`;
}

export const newCode = () => `RX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

export function totals(items, taxRate) {
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const tax = Math.round((subtotal * taxRate) / 100);
  return { subtotal, taxRate, tax, total: subtotal + tax };
}

/** Server-side prices for a pharmacy. Never trusts prices sent by the browser. */
export async function priceItems(pharmacyId, lines, session) {
  const invs = await Inventory.find({ pharmacy: pharmacyId, medicine: { $in: lines.map((l) => l.medicine) } })
    .populate('medicine').session(session ?? null);
  return lines.map((line) => {
    const inv = invs.find((i) => String(i.medicine._id) === String(line.medicine));
    if (!inv) fail(409, `This pharmacy does not stock ${line.name || 'one of the medicines'}`);
    return {
      medicine: inv.medicine._id,
      name: inv.medicine.name,
      qty: line.qty,
      price: inv.price,
      requiresPrescription: inv.medicine.requiresPrescription,
      available: usableStock(inv),
    };
  });
}

/** Take stock, earliest expiry first. Runs inside a transaction. */
export async function reserveStock(order, userId, session) {
  for (const item of order.items) {
    const inv = await Inventory.findOne({ pharmacy: order.pharmacy, medicine: item.medicine }).session(session);
    if (!inv || usableStock(inv) < item.qty) fail(409, `Not enough stock of ${item.name}`);
    let needed = item.qty;
    const taken = [];
    for (const batch of [...inv.batches].sort((a, b) => a.expiry - b.expiry)) {
      if (!needed) break;
      if (batch.expiry <= new Date() || batch.qty <= 0) continue;
      const qty = Math.min(batch.qty, needed);
      batch.qty -= qty;
      needed -= qty;
      taken.push({ qty, expiry: batch.expiry });
    }
    inv.movements.push({ type: 'sale', qty: -item.qty, by: userId, note: order.number });
    await inv.save({ session });
    item.taken = taken;
  }
  order.stockReserved = true;
}

export async function releaseStock(order, userId, session) {
  if (!order.stockReserved) return;
  for (const item of order.items) {
    const inv = await Inventory.findOne({ pharmacy: order.pharmacy, medicine: item.medicine }).session(session);
    if (!inv) continue;
    for (const t of item.taken) inv.batches.push({ qty: t.qty, expiry: t.expiry });
    inv.movements.push({ type: 'return', qty: item.qty, by: userId, note: order.number });
    await inv.save({ session });
  }
  order.stockReserved = false;
}

const CANCELLABLE = ['placed', 'processing', 'ready'];

export async function cancelOrder(orderId, actorId, reason) {
  const order = await tx(async (session) => {
    const o = await Order.findById(orderId).session(session);
    if (!o) fail(404, 'Order not found');
    if (!CANCELLABLE.includes(o.status)) fail(409, `An order that is ${o.status} cannot be cancelled`);
    await releaseStock(o, actorId, session);
    o.status = 'cancelled';
    if (o.payment.status === 'paid') o.payment.status = 'refund-due';
    o.history.push({ status: 'cancelled', by: actorId, note: reason });
    await o.save({ session });
    if (o.prescription) {
      await Prescription.updateOne(
        { _id: o.prescription, status: 'sent' }, { status: 'pending', $unset: { pharmacy: 1 } }, { session },
      );
    }
    return o;
  });
  const body = `Order ${order.number} was cancelled${reason ? `: ${reason}` : ''}`;
  if (String(order.patient) !== String(actorId)) await notify(order.patient, 'Order cancelled', body, '/dashboard/prescriptions');
  if (String(order.pharmacy) !== String(actorId)) await notify(order.pharmacy, 'Order cancelled', body, '/pharmacy-dashboard/orders');
  return order;
}

export async function freeSlots(doctor, date) {
  const { slotMinutes } = await getSettings();
  const a = doctor.availability;
  if (!a.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || a.leaves.includes(date)) return [];
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const taken = new Set((await Appointment.find({ doctor: doctor._id, date, status: 'scheduled' })).map((x) => x.time));
  const slots = [];
  for (let m = mins(a.start); m + slotMinutes <= mins(a.end); m += slotMinutes) {
    const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    if (!taken.has(time) && toDate(date, time) > new Date()) slots.push(time);
  }
  return slots;
}

/** Cancel everything still open for an account that is being suspended. */
export async function closeOpenWork(user, adminId, reason = 'Account suspended by the administrator') {
  if (user.role === 'patient' || user.role === 'doctor') {
    const appts = await Appointment.find({ [user.role]: user._id, status: 'scheduled' });
    for (const a of appts) {
      a.status = 'cancelled';
      a.cancelReason = reason;
      await a.save();
      appointmentMail(a, 'cancelled');
      const other = user.role === 'patient' ? a.doctor : a.patient;
      await notify(other, 'Appointment cancelled', `${a.date} at ${a.time} was cancelled`,
        user.role === 'patient' ? '/doctor-dashboard/appointments' : '/dashboard/appointments');
    }
  }
  if (user.role === 'patient' || user.role === 'pharmacy') {
    const orders = await Order.find({ [user.role]: user._id, status: { $in: CANCELLABLE } });
    for (const o of orders) await cancelOrder(o._id, adminId, reason);
  }
  if (user.role === 'patient' || user.role === 'doctor') {
    await LabOrder.updateMany({ [user.role]: user._id, status: { $in: ['ordered', 'sent'] }, 'payment.status': 'unpaid' }, { status: 'cancelled' });
  }
  if (user.role === 'lab') {
    // Unfinished tests go back to the patient to send elsewhere.
    for (const o of await LabOrder.find({ lab: user._id, status: { $in: ['sent', 'collected'] } })) {
      returnToPatient(o);
      await o.save();
      await notify(o.patient, 'Choose another laboratory', `${o.code} can no longer be done there`, '/dashboard/lab-tests');
    }
  }
  await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
}

/** Booking is allowed from today to 60 days ahead. */
export async function bookableSlots(doctor, date) {
  const today = localDate();
  return date < today || date > addDays(today, 60) ? [] : freeSlots(doctor, date);
}

export async function assertSlot(doctor, date, time) {
  if (!(await bookableSlots(doctor, date)).includes(time)) fail(409, 'That time is no longer available. Please pick another slot.');
}

/** The unique indexes are the final guard when two people book at once. */
export const slotClash = (err) => {
  if (err.code === 11000) fail(409, 'The patient or the doctor already has an appointment at that time');
  throw err;
};
