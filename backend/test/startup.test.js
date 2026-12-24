import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import connectDB, { databaseFailure } from '../config/db.js';
import { createApp } from '../app.js';

test('SRV lookup can recover and retry logs omit connection details', async () => {
  const delays = [];
  const logs = [];
  let attempts = 0;
  const result = await connectDB({
    connect: async () => {
      if (++attempts === 1) throw Object.assign(new Error('querySrv private.example'), { code: 'ENOTFOUND' });
      return 'connected';
    },
    wait: (ms) => delays.push(ms),
    warn: (...args) => logs.push(args.join(' ')),
  });
  assert.equal(result, 'connected');
  assert.deepEqual(delays, [2000]);
  assert.match(logs[0], /DNS/);
  assert.doesNotMatch(logs[0], /private/);
});

test('Persistent DNS failure is bounded and authentication errors fail immediately', async () => {
  for (const [code, expected] of [
    ['ENOTFOUND', 4],
    [18, 1],
    [11000, 1],
  ]) {
    let attempts = 0;
    const error = Object.assign(new Error('private'), { code });
    await assert.rejects(
      connectDB({
        connect: async () => {
          attempts++;
          throw error;
        },
        warn: () => {},
        wait: () => {},
      }),
      { code },
    );
    assert.equal(attempts, expected);
    assert.doesNotMatch(databaseFailure(error).reason, /private/);
  }
});

test('Readiness fails without a connected database', async (t) => {
  const app = createApp();
  t.after(app.close);
  app.httpServer.listen(0, '127.0.0.1');
  await once(app.httpServer, 'listening');
  const response = await fetch('http://127.0.0.1:' + app.httpServer.address().port + '/healthz');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'unavailable' });
});
