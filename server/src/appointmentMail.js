// Emails the patient and doctor about a booking. Reasons and medical details are left out.
import { User } from './models.js';
import { config } from './config.js';
import { sendMail } from './mail.js';

const SUBJECT = { booked: 'Appointment confirmed', rescheduled: 'Appointment moved', cancelled: 'Appointment cancelled' };

export async function appointmentMail(appointment, change) {
  try {
    const [patient, doctor] = await Promise.all([appointment.patient, appointment.doctor].map((x) => User.findById(x._id ?? x)));
    const when = `${new Date(`${appointment.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} at ${appointment.time}`;
    const verb = { booked: 'is booked for', rescheduled: 'has moved to', cancelled: 'has been cancelled. It was on' }[change];
    for (const [to, other, path] of [[patient, `Dr. ${doctor.name}`, '/dashboard/appointments'], [doctor, patient.name, '/doctor-dashboard/appointments']]) {
      if (!to || to.status === 'removed') continue;
      sendMail({
        to: to.email,
        name: to.name,
        subject: `MediCare: ${SUBJECT[change]}`,
        lines: [`Your appointment with ${other} ${verb} ${when}.`],
        button: { label: 'View appointments', link: `${config.clientUrl}${path}` },
      });
    }
  } catch (e) {
    console.error('Appointment email failed:', e.message);
  }
}
