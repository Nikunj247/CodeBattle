import mongoose from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';

// Driver messages can include credentials, hostnames or duplicate user data.
export function databaseFailure(error) {
  const causes = [error, error?.cause];
  for (const server of error?.reason?.servers?.values?.() ?? []) {
    causes.push(server.error, server.error?.cause);
  }
  const codes = new Set(causes.map((cause) => cause?.code));
  const has = (...items) => items.some((item) => codes.has(item));
  if (has(18, 8000)) return { reason: 'Check database authentication and Atlas permissions.' };
  if (has(13)) return { reason: 'Insufficient database permissions.' };
  if (has(11000)) return { reason: 'Duplicate values prevent a unique index.' };
  if (has(85, 86)) return { reason: 'An existing index conflicts with the schema.' };
  if (error?.name === 'MongoParseError') return { reason: 'Invalid MONGO_URI format.' };
  if (has('ENOTFOUND', 'ENODATA', 'EAI_AGAIN', 'ESERVFAIL', 'EREFUSED')) {
    return { reason: 'DNS lookup failed. Check Atlas cluster status and MONGO_URI hostname.', retry: true };
  }
  if (
    has('ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT') ||
    ['MongoNetworkError', 'MongoServerSelectionError', 'MongooseServerSelectionError'].includes(error?.name)
  ) {
    return { reason: 'Database unreachable. Check network access and cluster availability.', retry: true };
  }
  return { reason: 'Unexpected database error.' };
}

export default async function connectDB({
  connect = mongoose.connect.bind(mongoose),
  wait = sleep,
  warn = console.warn,
} = {}) {
  const delays = [2000, 5000, 10000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await connect(process.env.MONGO_URI?.trim(), { serverSelectionTimeoutMS: 8000 });
    } catch (error) {
      const { reason, retry } = databaseFailure(error);
      if (!retry || attempt >= delays.length) throw error;
      warn('Database connection failed.', reason, 'Retrying in', delays[attempt] / 1000, 'seconds.');
      await wait(delays[attempt]);
    }
  }
}
