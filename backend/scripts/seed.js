import 'dotenv/config';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import Problem from '../models/Problem.js';

// Deliberately restrict this helper to a named developer database.
if (
  !/^mongodb:\/\/127\.0\.0\.1:\d+\/codebattle_local(?:\?replicaSet=rs0)?$/.test(process.env.MONGO_URI || '')
) {
  throw new Error('Seed requires 127.0.0.1 and codebattle_local. See README.');
}
const rows = JSON.parse(await readFile(new URL('../data/season1_problems.json', import.meta.url)));
const unique = new Map();
for (const row of rows) {
  if (unique.has(row.title) || !row.testCases?.length) continue;
  try {
    await new Problem(row).validate();
  } catch (error) {
    if (error.name === 'ValidationError') continue;
    throw error;
  }
  unique.set(row.title, row);
}
try {
  await mongoose.connect(process.env.MONGO_URI, { directConnection: true, serverSelectionTimeoutMS: 5000 });
  await Problem.init();
  const result = await Problem.bulkWrite(
    [...unique.values()].map((row) => ({
      updateOne: {
        filter: { title: row.title },
        update: { $setOnInsert: row },
        upsert: true,
        timestamps: false,
      },
    })),
  );
  console.log(
    'Eligible:',
    unique.size,
    'Inserted:',
    result.upsertedCount,
    'Skipped duplicate or incomplete:',
    rows.length - unique.size,
  );
} catch {
  console.error('Local seed failed. Check MongoDB and the replica set.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
