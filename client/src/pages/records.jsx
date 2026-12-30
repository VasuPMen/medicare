import { Activity, Droplet, HeartPulse, Printer, Thermometer } from 'lucide-react';
import { fmtDate, fmtDateTime, fmtTime, money } from '../api';
import { Button, Modal } from '../ui';

export function VitalsGrid({ vitals }) {
  const rows = [
    ['Heart rate', vitals.heartRate, 'bpm', HeartPulse],
    ['Temperature', vitals.temperature, '°C', Thermometer],
    ['Blood pressure', vitals.bloodPressure, 'mmHg', Activity],
    ['Glucose', vitals.glucose, 'mg/dL', Droplet],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {rows.map(([label, value, unit, Icon]) => (
        <div key={label} className="rounded-xl bg-slate-50 p-3">
          <dt className="flex items-center gap-1.5 text-xs text-slate-500"><Icon size={14} className="text-brand-600" />{label}</dt>
          <dd className="mt-1 text-lg font-bold">{value ?? '—'} {value != null && <span className="text-xs font-normal text-slate-500">{unit}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

const PAID_LABEL = { paid: 'Paid', 'refund-due': 'Refund due', refunded: 'Refunded' };

/** A printable receipt for a paid order. */
export function ReceiptSheet({ order: o, pharmacy, onClose }) {
  const Row = ({ label, value, strong }) => (
    <p className={strong ? 'flex justify-between gap-3 text-base font-bold' : 'flex justify-between gap-3'}><span>{label}</span><span>{value}</span></p>
  );
  return (
    <Modal title="Receipt" onClose={onClose}>
      <div className="printable space-y-3 bg-white p-1 text-sm">
        <div className="border-b-2 border-brand-700 pb-3 text-center">
          <p className="text-xl font-extrabold break-words text-brand-800">{pharmacy?.pharmacyName}</p>
          {pharmacy?.address && <p>{pharmacy.address}</p>}
          <p className="text-slate-500">{[pharmacy?.phone && `Phone ${pharmacy.phone}`, pharmacy?.licenseNumber && `Licence ${pharmacy.licenseNumber}`].filter(Boolean).join(' · ')}</p>
        </div>
        <div>
          <Row label="Receipt no." value={o.number} />
          <Row label="Date" value={fmtDateTime(o.payment.paidAt)} />
          <Row label="Customer" value={o.customerName} />
          {o.prescription?.code && <Row label="Prescription" value={o.prescription.code} />}
        </div>
        <table className="w-full text-left">
          <thead><tr className="border-y border-slate-300"><th scope="col" className="py-1.5">Item</th><th scope="col" className="text-right">Qty</th><th scope="col" className="text-right">Price</th><th scope="col" className="text-right">Amount</th></tr></thead>
          <tbody>
            {o.items.map((i) => <tr key={i.medicine} className="border-b border-slate-100"><td className="py-1.5 pr-2">{i.name}</td><td className="text-right">{i.qty}</td><td className="pl-2 text-right">{money(i.price)}</td><td className="pl-2 text-right">{money(i.price * i.qty)}</td></tr>)}
          </tbody>
        </table>
        <div>
          <Row label="Subtotal" value={money(o.subtotal)} />
          <Row label={`Tax (${o.taxRate}%)`} value={money(o.tax)} />
          <Row label="Total" value={money(o.total)} strong />
        </div>
        <div className="border-t border-slate-300 pt-2">
          <Row label="Payment" value={`${PAID_LABEL[o.payment.status]} · ${o.payment.method}`} />
          {o.payment.method === 'cash' && o.payment.received != null && <Row label="Cash received" value={money(o.payment.received)} />}
          {o.payment.change > 0 && <Row label="Change" value={money(o.payment.change)} />}
        </div>
        <p className="text-center text-xs text-slate-500">Thank you.</p>
      </div>
      <Button className="no-print mt-4 w-full" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</Button>
    </Modal>
  );
}

/** A printable receipt for a paid consultation. */
export function VisitReceipt({ visit: a, doctor, patientName, onClose }) {
  const rows = [
    ['Receipt no.', a.bill.number], ['Paid on', fmtDateTime(a.bill.paidAt)], ['Patient', patientName],
    ['Doctor', `Dr. ${doctor.name}`], ['Visit', `${fmtDate(a.date)} at ${fmtTime(a.time)}`], ['Payment method', a.bill.method],
  ];
  return (
    <Modal title="Receipt" onClose={onClose}>
      <div className="printable space-y-3 bg-white p-1 text-sm">
        <div className="border-b-2 border-brand-700 pb-3 text-center">
          <p className="text-xl font-extrabold text-brand-800">MediCare</p>
          <p>Consultation receipt{doctor.specialization && ` · ${doctor.specialization}`}</p>
        </div>
        {rows.map(([label, value]) => <p key={label} className="flex justify-between gap-3"><span>{label}</span><span className="text-right">{value}</span></p>)}
        <p className="flex justify-between border-t border-slate-300 pt-2 text-base font-bold"><span>Total paid</span><span>{money(a.bill.amount)}</span></p>
        {a.bill.method?.includes('demo') && <p className="text-center text-xs font-semibold text-amber-700">Demo payment. No money was collected.</p>}
      </div>
      <Button className="no-print mt-4 w-full" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</Button>
    </Modal>
  );
}

export function PrescriptionSheet({ rx, patientName, onClose }) {
  return (
    <Modal title="Prescription" onClose={onClose} wide>
      <div className="printable space-y-4 bg-white p-1">
        <div className="flex justify-between gap-3 border-b-2 border-brand-700 pb-3">
          <div><p className="text-xl font-extrabold text-brand-800">MediCare</p><p className="text-sm">Dr. {rx.doctor?.name} · {rx.doctor?.specialization}</p></div>
          <div className="text-right text-sm"><p className="font-bold">{rx.code}</p><p>{fmtDate(rx.createdAt)}</p></div>
        </div>
        <p className="text-sm">Patient: <b>{patientName}</b></p>
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-slate-300"><th scope="col" className="py-2">Medicine</th><th scope="col">Dosage</th><th scope="col">Frequency</th><th scope="col">Duration</th><th scope="col" className="text-right">Qty</th></tr></thead>
          <tbody>
            {rx.items.map((i) => <tr key={i.medicine} className="border-b border-slate-100"><td className="py-2 pr-2 font-medium">{i.name}</td><td>{i.dosage}</td><td>{i.frequency}</td><td>{i.duration}</td><td className="text-right">{i.quantity}</td></tr>)}
          </tbody>
        </table>
        {rx.instructions && <p className="text-sm">Instructions: {rx.instructions}</p>}
        <p className="text-xs text-slate-500">Valid until {fmtDate(rx.expiresAt)}.</p>
      </div>
      <Button className="no-print mt-4 w-full" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</Button>
    </Modal>
  );
}
