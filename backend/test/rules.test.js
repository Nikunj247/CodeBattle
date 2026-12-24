import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, timeoutWinner, validPreferences } from '../services/matching.js';
import { ratingChange } from '../services/results.js';
import { compose } from '../controllers/executeController.js';

const a = { userId: 'a', questionCount: 1, topic: 'All', joinTime: 0, eloRating: 1000 };
const b = { ...a, userId: 'b', topic: 'Tree', joinTime: 1000, eloRating: 1055 };
test('Both players must wait for the rating window to expand', () => {
  assert.equal(compatible(a, b, 1999), false);
  assert.equal(compatible(a, b, 2000), true);
  assert.equal(compatible(a, { ...b, eloRating: 1401 }, 200000), false);
});
test('Topic, count and identity are enforced', () => {
  assert(!compatible(a, a, 0));
  assert(!compatible({ ...a, topic: 'Math' }, b, 3000));
  assert(!compatible(a, { ...b, questionCount: 2 }, 3000));
  assert(validPreferences(b));
  for (const input of [null, {}, { ...b, questionCount: 4 }, { ...b, topic: [] }])
    assert(!validPreferences(input));
});
test('Timeout compares score, then earliest last solve, and allows a draw', () => {
  const p = { score: 100, lastSolveTime: 20 };
  assert.equal(timeoutWinner(p, { ...p, lastSolveTime: 21 }), p);
  assert.equal(timeoutWinner(p, { ...p }), null);
  assert.equal(timeoutWinner(p, { score: 300, lastSolveTime: 30 }).score, 300);
});
test('Elo rewards upsets and rounds to at least one', () => {
  assert.equal(ratingChange(1000, 1000), 16);
  assert(ratingChange(900, 1300) > 16);
  assert.equal(ratingChange(3000, 1000), 1);
});
test('Both language drivers deduplicate imports and preserve literal source', () => {
  for (const [language, header] of [
    ['cpp', '#include <vector>'],
    ['java', 'import java.util.*;'],
  ]) {
    const source = header + '\n// $&';
    const merged = compose({ driverCode: { [language]: header + '\n// {{USER_CODE}}' } }, language, source);
    assert.equal(merged.split(header).length, 2);
    assert(merged.endsWith('// $&'));
  }
});
