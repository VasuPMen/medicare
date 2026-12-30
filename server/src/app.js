import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { getSettings, HttpError } from './lib.js';
import auth from './routes/auth.js';
import common from './routes/common.js';
import patient from './routes/patient.js';
import doctor from './routes/doctor.js';
import pharmacy from './routes/pharmacy.js';
import admin from './routes/admin.js';
import reports from './routes/reports.js';
import lab from './routes/lab.js';

export const app = express();

if (config.isProd) app.set('trust proxy', 1);
app.use(helmet());
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// CSRF protection: browsers will not let another site add this header without CORS permission.
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'medicare') {
    throw new HttpError(403, 'Request blocked');
  }
  next();
});

app.get('/api/health', (req, res) => res.json({ status: 'OK', message: 'Server is running' }));
app.get('/api/settings', async (req, res) => res.json({ settings: await getSettings(), demoPayments: config.demoPayments }));
app.use('/api/auth', auth);
app.use('/api/patient', patient);
app.use('/api/doctor', doctor);
app.use('/api/pharmacy', pharmacy);
app.use('/api/admin', admin);
app.use('/api/lab', lab);
app.use('/api', reports);
app.use('/api', common);
app.use('/api', () => { throw new HttpError(404, 'Not found'); });

// In production the API also serves the built React app.
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(dist, 'index.html')) : next()));
}

app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, fields: err.fields });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The file is too large. The limit is 5 MB.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
