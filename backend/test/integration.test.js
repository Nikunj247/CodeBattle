import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { createApp } from '../app.js';
import { startReplica } from './replica.js';
import User from '../models/User.js';
import Problem from '../models/Problem.js';
import Match from '../models/Match.js';
import { recordRanked } from '../services/results.js';

const event = (socket, name) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing ' + name)), 8000);
    socket.once(name, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

test('Isolated replica, HTTP and live sockets', { timeout: 90000 }, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.CLIENT_ORIGINS = 'http://localhost:5173';
  const replica = await startReplica();
  t.after(replica.stop);
  await mongoose.connect(replica.uri);
  await Promise.all([User.init(), Problem.init(), Match.init()]);
  let verdict = 3;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const app = createApp({
    judge: async (options) => {
      assert.equal(options.maxRedirects, 0);
      if (options.data.language_id === 62) {
        started.resolve();
        await release.promise;
      }
      if (!verdict) throw new Error('Synthetic upstream error');
      return { data: { status: { id: verdict }, time: '0.1', memory: 1024 } };
    },
  });
  app.httpServer.listen(0, '127.0.0.1');
  await once(app.httpServer, 'listening');
  const url = 'http://127.0.0.1:' + app.httpServer.address().port;
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.disconnect();
    await app.close();
  });
  await t.test('Readiness succeeds with the local replica connected', async () => {
    const response = await fetch(url + '/healthz');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });
  async function api(path, token, body, expected = 200, headers = {}) {
    const r = await fetch(url + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
        ...headers,
      },
    });
    assert.equal(r.status, expected, path + ' status ' + r.status);
    return r.json();
  }
  const password = randomBytes(14).toString('hex');
  const register = (username, status = 201) =>
    api('auth/register', null, { username, password, email: username + '@example.test' }, status);
  const logs = [];
  const old = console.log;
  let a, b, c;
  try {
    console.log = (...args) => logs.push(JSON.stringify(args));
    [a, b, c] = await Promise.all(['alpha', 'bravo', 'charlie'].map((name) => register(name)));
  } finally {
    console.log = old;
  }
  await t.test(
    'Credentials stay out of logs and responses, duplicate and malformed signups fail',
    async () => {
      assert(!logs.join('').includes(password));
      assert(!('password' in a));
      assert.notEqual((await User.findById(a._id).select('+password')).password, password);
      await register('alpha', 409);
      await api('auth/register', null, { username: [], password: '' }, 400);
      await api('auth/login', null, { username: 'alpha', password });
      await api('auth/login', null, { username: 'alpha', password: 'different' }, 401);
    },
  );
  await t.test('Session, origin, identity and empty states', async () => {
    await api('problems', null, null, 401);
    const expired = jwt.sign({ userId: a._id }, process.env.JWT_SECRET, { expiresIn: -1 });
    await api('problems', expired, null, 401);
    await api('problems', a.token, null, 403, { Origin: 'https://example.invalid' });
    assert.deepEqual(await api('problems', a.token), []);
    await api('matches/' + b._id, a.token, null, 403);
    await api('users/' + b._id, a.token, null, 403);
    await api('matches/invalid', a.token, null, 400);
    await api('problems?ids=bad', a.token, null, 400);
    await api('execute', a.token, { sourceCode: 'x'.repeat(100000) }, 413);
    const removed = await register('obsolete');
    await User.deleteOne({ _id: removed._id });
    await api('problems', removed.token, null, 401);
    assert.equal((await api('users/leaderboard', a.token)).length, 3);
  });
  const code = { cpp: 'stub', java: 'stub' };
  const p = await Problem.create({
    title: 'Fixture',
    difficulty: 'Easy',
    topic: 'Array',
    description: 'Fixture',
    starterCode: code,
    driverCode: code,
    testCases: [{ input: 'sample', expectedOutput: 'private-result' }],
  });
  const submission = { problemId: p.id, sourceCode: 'fixture', language: 'cpp', isSubmit: true };
  await t.test('Catalog projection, invalid submission and unavailable judge', async () => {
    const [catalog] = await api('problems', a.token);
    assert(!catalog.testCases && !catalog.driverCode);
    await api('execute', c.token, { ...submission, sourceCode: '' }, 400);
    verdict = 0;
    const failure = await api('execute', b.token, submission, 502);
    assert(!failure.output.includes('Synthetic'));
    await api('execute', b.token, submission, 429);
    verdict = 4;
    const wrong = await api('execute', a.token, submission);
    assert.equal(wrong.success, false);
    assert(!JSON.stringify(wrong).includes('private-result'));
    verdict = 3;
  });
  const connect = (token) => {
    const s = io(url, { forceNew: true, transports: ['websocket'], reconnection: false, auth: { token } });
    sockets.push(s);
    return s;
  };
  const prefs = { topic: 'All', questionCount: 1 };
  const first = connect(a.token),
    second = connect(b.token),
    observer = connect(c.token);
  await Promise.all([first, second, observer].map((s) => event(s, 'connect')));
  await t.test('Private invitation, owner-only cancellation, room isolation and reconnect', async () => {
    await event(connect(null), 'connect_error');
    first.emit('create_private_duel', prefs);
    const invite = await event(first, 'private_duel_created');
    observer.emit('cancel_private_duel', invite);
    second.emit('join_private_duel', invite);
    const { roomId } = await event(first, 'match_found');
    observer.emit('join_room', roomId);
    await event(observer, 'match_error');
    first.emit('send_chat', { roomId, message: 'Hi', senderName: 'changed' });
    assert.equal((await event(second, 'receive_chat')).senderName, 'alpha');
    second.disconnect();
    await event(first, 'battle_alert');
    const back = connect(b.token);
    await event(back, 'connect');
    back.emit('join_room', roomId);
    assert.equal((await event(back, 'match_state')).isPrivate, true);
    back.emit('forfeit_match', { roomId });
    assert.equal((await event(first, 'game_over')).winnerGain, 0);
    assert.equal(await Match.countDocuments(), 0);
    back.disconnect();
  });
  await t.test('Ranked judge acceptance, owner attribution, single settlement and history', async () => {
    const rival = connect(b.token);
    await event(rival, 'connect');
    first.emit('join_queue', prefs);
    rival.emit('join_queue', prefs);
    const { roomId } = await event(first, 'match_found');
    await wait(5100);
    // Hold the second player's verdict until after the first player finishes.
    const delayed = api('execute', b.token, { ...submission, language: 'java', roomId, mode: 'ranked' }, 409);
    await started.promise;
    const over = event(rival, 'game_over');
    const response = await api('execute', a.token, { ...submission, roomId, mode: 'ranked', userId: b._id });
    assert(response.success);
    assert.equal((await over).winnerGain, 16);
    release.resolve();
    assert.equal((await delayed).success, false);
    rival.emit('forfeit_match', { roomId });
    assert.equal(await Match.countDocuments(), 1);
    assert.deepEqual(await api('matches/' + a._id + '/solved', a.token), [p.id]);
    assert.deepEqual(await api('matches/' + b._id + '/solved', b.token), []);
    const [match] = await api('matches/' + a._id, a.token);
    assert.equal(match.winner.username, 'alpha');
    assert.equal((await User.findById(b._id)).eloRating, 984);
  });
  await t.test(
    'Concurrent duplicate transaction is rolled back, recent limit does not truncate lifetime stats',
    async () => {
      const save = () =>
        recordRanked({ id: 'duplicate', problemIds: [p.id] }, { userId: a._id }, { userId: b._id });
      const results = await Promise.allSettled([save(), save()]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(await Match.countDocuments(), 2);
      assert.equal((await User.findById(a._id)).eloRating + (await User.findById(b._id)).eloRating, 2000);
      await Match.insertMany(
        Array.from({ length: 10 }, () => ({
          players: [a._id, b._id],
          winner: a._id,
          loser: b._id,
          eloChanges: { winnerGain: 1, loserLoss: -1 },
        })),
      );
      assert.equal((await api('users/' + a._id, a.token)).currentStreak, 12);
      assert.equal((await api('matches/' + a._id, a.token)).length, 10);
    },
  );
});
