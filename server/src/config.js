import 'dotenv/config';

export const config = {
  get mongoUri() { return process.env.MONGODB_URI; },
  get jwtSecret() { return process.env.JWT_SECRET; },
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  tzOffset: process.env.TZ_OFFSET || '+05:30',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
};

export function assertConfig() {
  const missing = [];
  if (!config.mongoUri) missing.push('MONGODB_URI');
  if (!config.jwtSecret || config.jwtSecret.length < 32) missing.push('JWT_SECRET (32+ characters)');
  if (missing.length) {
    throw new Error(`Missing configuration: ${missing.join(', ')}. Copy server/.env.example to server/.env and fill it in.`);
  }
}
