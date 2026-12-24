import 'dotenv/config';
import { once } from 'node:events';
import mongoose from 'mongoose';
import connectDB, { databaseFailure } from './config/db.js';

if (!process.env.MONGO_URI?.trim() || !process.env.JWT_SECRET?.trim()) {
  console.error('Set MONGO_URI and JWT_SECRET before starting CodeBattle.');
  process.exit(1);
}

let stage = 'database connection';
try {
  await connectDB();
  // Register models after retries so index initialization cannot time out while offline.
  stage = 'database indexes';
  const { default: User } = await import('./models/User.js');
  const { default: Match } = await import('./models/Match.js');
  await Promise.all([User.init(), Match.init()]);
  stage = 'application setup';
  const { createApp } = await import('./app.js');
  const { httpServer, close } = createApp();
  stage = 'HTTP listener';
  const port = Number(process.env.PORT || 5000);
  const host = process.env.RENDER === 'true' ? '0.0.0.0' : process.env.HOST || undefined;
  httpServer.listen(port, host);
  await once(httpServer, 'listening');
  console.log('CodeBattle API listening on port', httpServer.address().port);
  const shutdown = async () => {
    await close();
    await mongoose.disconnect();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
} catch (error) {
  const reason = stage.startsWith('database')
    ? databaseFailure(error).reason
    : stage === 'HTTP listener'
      ? 'Check PORT and HOST availability.'
      : 'Check application configuration.';
  console.error('API startup failed during', stage + '.', reason);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
}
