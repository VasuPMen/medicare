// Creating a test order, shared by the visit form and the patient page.
import { LabOrder, LabTest, Counter } from './models.js';
import { fail } from './lib.js';

/** Names and prices are copied from the catalog, so later price changes do not alter old orders. */
export async function labTests(ids) {
  const found = await LabTest.find({ _id: { $in: ids }, active: true });
  if (found.length !== new Set(ids).size) fail(400, 'One of the tests is no longer available');
  return found.map((t) => ({ name: t.name, price: t.price }));
}

/** Takes a paid order away from its laboratory: it owes the money back, and the order is payable again. */
export function returnToPatient(order) {
  if (order.payment.status === 'paid') {
    order.refunds.push({ lab: order.lab, amount: order.total, method: order.payment.method });
    order.payment = { status: 'unpaid' };
  }
  Object.assign(order, { status: 'ordered', lab: undefined });
}

export async function createLabOrder({ tests, ...data }, session) {
  const c = await Counter.findOneAndUpdate({ _id: 'lab' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
  const [order] = await LabOrder.create([{
    ...data, tests, code: `LAB${1000 + c.value}`, total: tests.reduce((sum, t) => sum + t.price, 0),
  }], { session });
  return order;
}
