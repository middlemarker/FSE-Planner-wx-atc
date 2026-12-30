import test from 'node:test';
import assert from 'node:assert/strict';
import { applyScoreShare, scoreShares } from '../src/Environment/scoreWeights.mjs';

test('score shares add up to 100 and follow the weights in a straight proportion', () => {
  assert.deepEqual(scoreShares([50, 50]), [50, 50]);
  assert.deepEqual(scoreShares([30, 30, 40]), [30, 30, 40]);
  assert.deepEqual(scoreShares([1, 1, 1]), [34, 33, 33]);
  assert.equal(scoreShares([30, 30, 40, 50]).reduce((sum, share) => sum + share, 0), 100);
  assert.deepEqual(scoreShares([0, 0, 0]), [34, 33, 33]);
});

test('moving one slider changes its share by the same amount and keeps the total at 100', () => {
  const start = [25, 25, 50];
  const raised = applyScoreShare(start, 0, 40);
  assert.deepEqual(raised, [40, 20, 40]);
  assert.equal(raised.reduce((sum, share) => sum + share, 0), 100);
  const lowered = applyScoreShare(start, 2, 10);
  assert.deepEqual(lowered, [45, 45, 10]);
  assert.deepEqual(applyScoreShare(start, 0, 100), [100, 0, 0]);
  assert.deepEqual(applyScoreShare([100, 0, 0], 0, 40), [40, 30, 30]);
  const edited = applyScoreShare(start, 1, 33);
  assert.equal(edited[1], 33);
  assert.equal(edited.reduce((sum, share) => sum + share, 0), 100);
  assert.deepEqual(scoreShares(edited), edited);
});
