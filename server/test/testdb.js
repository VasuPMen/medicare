// A throwaway database for tests and local demos.
// TEST_MONGODB_URI (a database whose name ends in "_test"), otherwise a temporary local MongoDB.
import 'dotenv/config';

export async function testDatabase() {
  const uri = process.env.TEST_MONGODB_URI;
  if (uri) {
    const name = new URL(uri).pathname.slice(1);
    if (!name.endsWith('_test')) throw new Error('TEST_MONGODB_URI must point to a database ending in "_test" (it gets erased)');
    return { uri, stop: async () => {} };
  }
  const { MongoMemoryReplSet } = await import('mongodb-memory-server-core');
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  return { uri: replSet.getUri('medicare_test'), stop: () => replSet.stop() };
}
