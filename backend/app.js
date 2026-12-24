import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import rateLimit from 'express-rate-limit';
import problemRoutes from './routes/problemRoutes.js';
import executeRoutes from './routes/executeRoutes.js';
import authRoutes from './routes/authRoutes.js';
import matchRoutes from './routes/matchRoutes.js';
import userRoutes from './routes/userRoutes.js';
import { handleSockets } from './socket/socketHandler.js';
import { protect } from './middleware/auth.js';

export function createApp({ judge } = {}) {
  const app = express();
  const httpServer = createServer(app);
  const origins = new Set(
    (
      process.env.CLIENT_ORIGINS ||
      'http://localhost:5173,http://127.0.0.1:5173,https://mycodebattle.dev,https://www.mycodebattle.dev'
    )
      .split(',')
      .map((origin) => origin.trim()),
  );
  const allowed = (origin) => !origin || origins.has(origin);
  const io = new Server(httpServer, {
    cors: { origin: [...origins] },
    allowRequest: (req, done) => done(null, allowed(req.headers.origin)),
    maxHttpBufferSize: 65536,
  });
  app.locals.matches = handleSockets(io);
  app.locals.judge = judge;
  app.disable('x-powered-by');
  if (/^[1-9]$/.test(process.env.TRUST_PROXY_HOPS || '')) {
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  }
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    });
    if (!allowed(req.get('Origin'))) return res.status(403).json({ message: 'Origin not allowed.' });
    next();
  });
  app.use(cors({ origin: [...origins] }));
  app.get('/healthz', (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({ status: connected ? 'ok' : 'unavailable' });
  });
  app.use(express.json({ limit: '96kb' }));
  const limit = (windowMs, max, options = {}) =>
    rateLimit({
      windowMs,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      message: { message: 'Please wait before trying again.' },
      ...options,
    });
  app.use('/api/auth', limit(60000, 20), authRoutes);
  app.use('/api/problems', problemRoutes);
  app.use('/api/execute', protect, limit(5000, 1, { keyGenerator: (req) => req.user.id }), executeRoutes);
  app.use('/api/matches', matchRoutes);
  app.use('/api/users', userRoutes);
  app.get('/', (req, res) => res.send('CodeBattle API is running...'));
  app.use((req, res) => res.status(404).json({ message: 'Route not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Request too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON.' });
    console.error('Request failed', req.method, error.name);
    res.status(500).json({ message: 'Request failed. Please try again.' });
  });
  return {
    httpServer,
    io,
    close: async () => {
      app.locals.matches.close();
      await io.close();
    },
  };
}
