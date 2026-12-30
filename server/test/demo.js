// Try the app with demo data, in TEST_MONGODB_URI or a temporary local database.
// That database is erased every time this starts.
import crypto from 'node:crypto';
import { testDatabase } from './testdb.js';

const db = await testDatabase();
process.env.MONGODB_URI = db.uri;
process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');

const mongoose = (await import('mongoose')).default;
const { seed, DEMO_PASSWORD } = await import('../src/seed.js');
await mongoose.connect(db.uri);
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
await seed({ demo: true, adminEmail: 'admin@medicare.test', adminPassword: DEMO_PASSWORD });
await mongoose.disconnect();
await import('../src/index.js');
