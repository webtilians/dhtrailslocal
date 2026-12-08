import test from 'node:test';
import assert from 'node:assert/strict';
import {firstSteps, allDone, daysUntil} from '../first-steps.mjs';

const done = steps => Object.fromEntries(steps.map(s => [s.key, s.done]));

test('a new rider has the three steps to do', () => {
  const steps = firstSteps();
  assert.deepEqual(done(steps), {run: false, friends: false, rankings: false});
  assert.equal(steps[0].stuck, false);
  assert.equal(allDone(steps), false);
});

test('the first step is a run, not only an uploaded ride', () => {
  const stuck = firstSteps({routes: [{runs: 0}, {runs: 0}]});
  assert.equal(stuck[0].done, false);
  assert.equal(stuck[0].stuck, true);
  const ok = firstSteps({routes: [{runs: 0}, {runs: 2}]});
  assert.equal(ok[0].done, true);
  assert.equal(ok[0].stuck, false);
});

test('a friend and a look at the rankings tick the other two', () => {
  const steps = firstSteps({routes: [{runs: 1}], friends: [{id: 'a', name: 'Rider'}], rankingsSeen: '1'});
  assert.deepEqual(done(steps), {run: true, friends: true, rankings: true});
  assert.equal(allDone(steps), true);
});

test('days until a date, counted in calendar days', () => {
  const today = new Date(2026, 11, 8, 23, 30);
  assert.equal(daysUntil('2026-12-08', today), 0);
  assert.equal(daysUntil('2026-12-09', today), 1);
  assert.equal(daysUntil('2026-12-31', today), 23);
  assert.equal(daysUntil('2026-11-30', today), -8);
});
