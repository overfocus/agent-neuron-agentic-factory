// Jobs that fail, and a rerun after one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tasks } from '../lib/engine.mjs';
import { person, world } from './world.mjs';

test('a job that failed is a failure, though af exits 0 for it', async () => {
  for (const [script, why] of [
    [{ plan: { fail: 'RateLimited: every try' } }, /RateLimited/],
    [{ plan: { verdict: 'partial' } }, /verdict is partial/],
    [{ build: { green: false } }, /gate is red/],
    [{ build: { end: 'FAILED' } }, /failed: .*Workflow execution failed/],
  ]) {
    const w = world(script);
    const t = tasks((await w.run([w.task], { person: person() })).result)['T-1'];
    assert.equal(t.outcome, 'stopped');
    assert.match(t.why, why);
  }
});

test('a rerun starts a failed job again', async () => {
  const w = world({ plan: { fail: 'NetworkError' } });
  await w.run([w.task], { person: person() });
  w.script({});
  assert.equal(tasks((await w.run([w.task], { person: person() })).result)['T-1'].outcome, 'merged');
});
