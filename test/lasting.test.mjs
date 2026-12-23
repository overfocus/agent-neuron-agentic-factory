// Jobs that outlast one wait, and the engine itself.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tasks } from '../lib/engine.mjs';
import { person, until, world } from './world.mjs';

test('a job longer than one wait is waited for again, and started once', async () => {
  const w = world({ plan: { ms: 1500 } });
  const { result } = await w.run([w.task], { person: person({ 'ask-plan': [{ kind: 'edit', text: 'stop' }] }), env: { AF_WAIT_MS: '600' } });
  assert.equal(tasks(result)['T-1'].why, 'a person stopped it');
  assert.ok(w.calls('result').length >= 2);
  assert.equal(w.calls('run').length, 1);
  assert.equal(w.calls('cancel').length, 0);
});

test('the engine stopped mid-build leaves the build running; a rerun picks it up', async () => {
  const w = world({ build: { ms: 4000 } });
  let engine;
  const first = w.run([w.task], { person: person(), onChild: (c) => (engine = c) });
  await until('the build is waited for', () => existsSync(join(w.af, 'calls.jsonl')) && w.calls('result').length === 2);
  engine.kill('SIGTERM');
  await first;
  assert.equal(w.calls('cancel').length, 0);
  const { result } = await w.run([w.task], { person: person() });
  assert.equal(tasks(result)['T-1'].outcome, 'merged');
  // One plan, one build, three reviews: nothing paid for twice.
  assert.equal(w.calls('run').length, 5);
});
