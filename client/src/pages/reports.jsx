import { useState } from 'react';
import { Download, FileText, Trash2, Upload } from 'lucide-react';
import { api, downloadFile, fmtDate, uploadFile } from '../api';
import { useAuth } from '../auth';
import { Button, Confirm, Empty, Form, Input, Load, PageHeader, Submit, useData, useToast } from '../ui';

const MAX_BYTES = 5 * 1024 * 1024;
const size = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Upload, download and delete the reports and scans of one patient. */
export function ReportsPanel({ patientId }) {
  const { user } = useAuth();
  const toast = useToast();
  const who = patientId ? `?patient=${patientId}` : '';
  const state = useData(`/reports${who}`);
  const [removing, setRemoving] = useState(null);

  async function upload(d, form) {
    const file = form.elements.file.files[0];
    if (file.size > MAX_BYTES) throw new Error('The file is too large. The limit is 5 MB.');
    await uploadFile(`/reports?${new URLSearchParams({ title: d.title, ...(patientId && { patient: patientId }) })}`, file);
    form.reset();
    toast('File uploaded');
    await state.reload();
  }

  const download = (r) => downloadFile(`/reports/${r._id}/file`, `${r.title}.${r.extension}`).catch((e) => toast(e.message, 'error'));

  return (
    <section className="card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-semibold"><FileText size={18} className="text-brand-700" />Reports and scans</h3>
      <Form onSubmit={upload}>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Input label="Title" name="title" required maxLength={120} placeholder="Blood test, chest X-ray" />
          <Input label="File" name="file" type="file" required accept="application/pdf,image/jpeg,image/png" hint="PDF, JPG or PNG, up to 5 MB." />
        </div>
        <Submit><Upload size={16} />Upload</Submit>
      </Form>
      <div className="mt-4">
        <Load state={state}>{({ reports }) => (!reports.length ? <Empty title="No files yet" /> : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {reports.map((r) => (
              <li key={r._id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="mr-auto min-w-0">
                  <p className="font-medium break-words">{r.title}</p>
                  <p className="text-xs text-slate-500">{fmtDate(r.createdAt)} · {r.extension.toUpperCase()} · {size(r.size)} · added by {r.uploadedBy?.role === 'doctor' ? `Dr. ${r.uploadedBy.name}` : r.uploadedBy?.labName || r.uploadedBy?.name}</p>
                </div>
                <Button small variant="secondary" onClick={() => download(r)}><Download size={14} />Download</Button>
                {r.uploadedBy?._id === user.id && <Button small variant="danger" aria-label={`Delete ${r.title}`} onClick={() => setRemoving(r)}><Trash2 size={14} /></Button>}
              </li>
            ))}
          </ul>
        ))}</Load>
      </div>
      {removing && (
        <Confirm title={`Delete ${removing.title}?`} message="The file is permanently deleted." confirmLabel="Delete" onClose={() => setRemoving(null)}
          onConfirm={async () => { await api(`/reports/${removing._id}`, { method: 'DELETE' }); toast('File deleted'); await state.reload(); }} />
      )}
    </section>
  );
}

export function PatientReports() {
  return (
    <>
      <PageHeader title="Reports" subtitle="Share test results and scans with your doctors." />
      <ReportsPanel />
    </>
  );
}
