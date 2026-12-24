import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import mongoose from 'mongoose';

// Only start a new loopback process. Never use MONGO_URI or an existing service.
export async function startReplica() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'codebattle-test-'));
  const host = '127.0.0.1:' + port;
  const child = spawn(
    process.env.MONGOD_BIN || 'mongod',
    [
      '--dbpath',
      dir,
      '--port',
      String(port),
      '--bind_ip',
      '127.0.0.1',
      '--replSet',
      'rs0',
      '--wiredTigerCacheSizeGB',
      '0.25',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const uri = 'mongodb://' + host + '/codebattle_local';
  const stop = async () => {
    await mongoose.disconnect();
    if (child.pid && child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await once(child, 'spawn');
    const admin = new mongoose.mongo.MongoClient(uri + '?directConnection=true', {
      serverSelectionTimeoutMS: 12000,
    });
    try {
      await admin.connect();
      if (child.exitCode !== null) throw new Error('Local mongod stopped');
      await admin.db('admin').command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host }] } });
      for (let i = 0; i < 100; i++) {
        if ((await admin.db('admin').command({ hello: 1 })).isWritablePrimary) {
          return { uri: uri + '?replicaSet=rs0', stop };
        }
        await wait(100);
      }
      throw new Error('Local primary unavailable');
    } finally {
      await admin.close();
    }
  } catch (error) {
    await stop();
    throw error;
  }
}
