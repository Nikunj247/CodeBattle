import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from './config/db.js';
import { createApp } from './app.js';
import User from './models/User.js';
import Match from './models/Match.js';

if (!process.env.MONGO_URI || !process.env.JWT_SECRET?.trim()) {
  console.error('Set MONGO_URI and JWT_SECRET before starting CodeBattle.');
  process.exit(1);
}
try {
  await connectDB();
  await Promise.all([User.init(), Match.init()]);
  const { httpServer, close } = createApp();
  const port = Number(process.env.PORT || 5000);
  httpServer.listen(port, process.env.HOST || undefined, () =>
    console.log('CodeBattle API listening on port', port),
  );
  const shutdown = async () => {
    await close();
    await mongoose.disconnect();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
} catch {
  await mongoose.disconnect();
  console.error('API startup failed. Check database availability and configuration.');
  process.exit(1);
}
