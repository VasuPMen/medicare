export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'medicare', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('medicare:signed-out'));
    throw Object.assign(new Error(data.error || 'The server is not responding. Please try again.'), { status: res.status, fields: data.fields });
  }
  return data;
}

async function raw(path, options) {
  let res;
  try {
    res = await fetch(`/api${path}`, { credentials: 'same-origin', ...options });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The server is not responding. Please try again.');
  return res;
}

export const uploadFile = (path, file) =>
  raw(path, { method: 'POST', headers: { 'X-Requested-With': 'medicare', 'Content-Type': file.type }, body: file });

export async function downloadFile(path, name) {
  const url = URL.createObjectURL(await (await raw(path)).blob());
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

/** "?a=1&b=2" from the values that are set. */
export const query = (params) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v && v !== 1)).toString();
  return s ? `?${s}` : '';
};

export const ZONE = 'Asia/Kolkata';
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const money = (paise) => inr.format((paise || 0) / 100);
export const toPaise = (rupees) => Math.round(Number(rupees) * 100);

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: ZONE });
export const shiftDate = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const fmtDate = (value) => {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: ZONE });
};
export const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const fmtDateTime = (value) =>
  value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ZONE }) : '—';

export function downloadCsv(name, rows) {
  // Leading = + - @ would be run as a formula by spreadsheet apps.
  const cell = (v) => {
    const s = String(v ?? '');
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  };
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}
