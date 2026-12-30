// Outgoing email. Set either BREVO_API_KEY (sent over HTTPS, which works on hosts
// that block mail ports) or SMTP_USER and SMTP_PASS (Gmail by default).
import nodemailer from 'nodemailer';
import { config } from './config.js';

const env = () => process.env;
export const mailReady = () => !!(env().BREVO_API_KEY ? env().MAIL_FROM : env().SMTP_USER && env().SMTP_PASS);

/** Tests collect messages here instead of sending them. */
export const outbox = [];

// Demo and placeholder addresses would only bounce back to the sender.
const deliverable = (to) => !/\.(test|invalid|example|localhost)$/i.test(to);

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function deliver({ to, subject, text, html }) {
  if (env().BREVO_API_KEY) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env().BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { name: 'MediCare', email: env().MAIL_FROM }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Email service answered ${res.status}`);
    return;
  }
  const port = Number(env().SMTP_PORT) || 465;
  const transport = nodemailer.createTransport({
    host: env().SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465,
    auth: { user: env().SMTP_USER, pass: env().SMTP_PASS },
    connectionTimeout: 15000,
  });
  await transport.sendMail({ from: { name: 'MediCare', address: env().MAIL_FROM || env().SMTP_USER }, to, subject, text, html });
}

/** Never throws and is not awaited by requests: a mail problem must not fail the action. */
export function sendMail({ to, name, subject, lines, button }) {
  const message = {
    to,
    subject,
    text: [`Hello ${name},`, ...lines, button && `${button.label}: ${button.link}`].filter(Boolean).join('\n\n'),
    html: [`<p>Hello ${escapeHtml(name)},</p>`, ...lines.map((l) => `<p>${escapeHtml(l)}</p>`), button && `<p><a href="${escapeHtml(button.link)}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#fff;border-radius:8px;text-decoration:none">${escapeHtml(button.label)}</a></p>`].filter(Boolean).join(''),
  };
  if (config.isTest) {
    outbox.push(message);
    return;
  }
  if (!mailReady() || !deliverable(to)) return;
  deliver(message).catch((e) => console.error(`Email "${subject}" failed:`, e.message));
}
