// A newer input for a task whose job is still running.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tasks } from '../lib/engine.mjs';
import { person, world } from './world.mjs';

test('a newer version of a task cancels the older one\'s job', async () => {
  const w = world({ plan: { ms: 2500 } });
  const { result } = await w.run([w.task, { ...w.task, ask: 'Add a farewell', at: 1200 }], { person: person() });
  const t = tasks(result)['T-1'];
  assert.equal(t.outcome, 'merged');
  assert.equal(t.ask, 'Add a farewell');
  const plans = w.flows().filter((f) => f.id.includes('-plan-'));
  assert.deepEqual(plans.map((f) => f.status).sort(), ['CANCELED', 'COMPLETED']);
});

test('the same task sent twice shares its job, which is not cancelled', async () => {
  const w = world({ plan: { ms: 2500 } });
  const { result } = await w.run([w.task, { ...w.task, at: 1200 }], { person: person() });
  assert.equal(tasks(result)['T-1'].outcome, 'merged');
  assert.equal(w.calls('cancel').length, 0);
  assert.equal(w.calls('run').filter((a) => a.includes('--name=plan')).length, 1);
});
