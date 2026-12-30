import { Activity, Droplet, HeartPulse, Printer, Thermometer } from 'lucide-react';
import { fmtDate } from '../api';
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
