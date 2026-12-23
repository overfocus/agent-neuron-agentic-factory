// Jobs that fail, and a rerun after one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tasks } from '../lib/engine.mjs';
import { person, world } from './world.mjs';

test('a job that failed, was only partly done, or built something red ends the task', async () => {
  for (const [script, why] of [
    [{ plan: { end: 'FAILED' } }, /-plan-.* failed: .*Workflow execution failed/],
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
  const w = world({ plan: { end: 'FAILED' } });
  await w.run([w.task], { person: person() });
  w.script({});
  assert.equal(tasks((await w.run([w.task], { person: person() })).result)['T-1'].outcome, 'merged');
});
