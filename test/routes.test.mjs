// The routes a task can take, from the plan to a local merge.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, FACTORY, tasks } from '../lib/engine.mjs';
import { person, world } from './world.mjs';

test('the network file passes the engine check', () => {
  const r = check(FACTORY);
  assert.ok(r.ok, r.out);
});

test('a task is planned, approved, built, reviewed, approved and merged locally', async () => {
  const w = world();
  const { code, result } = await w.run([w.task], { person: person() });
  assert.equal(code, 0);
  const t = tasks(result)['T-1'];
  assert.deepEqual(t.route, ['start-plan', 'plan', 'gate-plan', 'start-build', 'build', 'start-reviews', 'tally', 'gate-merge', 'merge']);
  assert.equal(t.outcome, 'merged');
  assert.equal(t.costUsd, 4); // a plan 0.5, a build 2, three reviews 1.5
  assert.equal(t.costKnown, true);
  assert.equal(w.git('branch', '--show-current'), 'main');
  assert.equal(w.git('rev-parse', 'HEAD^2'), t.head);
  assert.equal(readFileSync(join(w.repo, 'feature.txt'), 'utf8'), 'spec of: Add a greeting\n');
  // Only claude is given a tool list: codex refuses one.
  assert.deepEqual(w.calls('run').filter((a) => a[1] === 'job').map((a) => [a.find((x) => x.startsWith('--provider')), a.some((x) => x.startsWith('--tools'))]).sort(), [
    ['--provider=claude', true], ['--provider=claude', true], ['--provider=codex', false], ['--provider=opencode', false],
  ]);
});

test('two of three reviews carry it, and a review that could not start is a vote against', async () => {
  const w = world({ 'review-2': { refuse: 'no [providers.codex] table' }, 'review-1': { usageKnown: false } });
  const { result } = await w.run([w.task], { person: person() });
  const t = tasks(result)['T-1'];
  assert.equal(t.outcome, 'merged');
  assert.equal(t.costKnown, false);
  const codex = t.votes.find((v) => v.by === 'codex');
  assert.equal(codex.approve, false);
  assert.match(codex.findings[0], /no review: .*providers\.codex/);
});

test('one approval of three stops it before a person is asked', async () => {
  const no = { output: { approve: false, findings: ['feature.txt: wrong greeting'] } };
  const w = world({ 'review-0': no, 'review-1': no });
  const { result } = await w.run([w.task], { person: person() });
  const t = tasks(result)['T-1'];
  assert.equal(t.outcome, 'stopped');
  assert.equal(t.why, '1 of 3 reviews approve');
  assert.equal(w.git('rev-list', '--count', 'main'), '1');
});

test('a plan sent back with words is planned again with them, and shown beside the first', async () => {
  const w = world();
  const seen = [];
  const answers = person({ 'ask-plan': [{ kind: 'edit', text: 'greet by name' }, { kind: 'approve' }] });
  const { result } = await w.run([w.task], {
    person: (item) => {
      seen.push(item);
      return answers(item);
    },
  });
  const t = tasks(result)['T-1'];
  assert.equal(t.outcome, 'merged');
  assert.deepEqual(t.route.slice(0, 6), ['start-plan', 'plan', 'gate-plan', 'start-plan', 'plan', 'gate-plan']);
  const plans = w.calls('run').filter((a) => a.includes('--name=plan'));
  assert.equal(plans.length, 2);
  assert.match(plans[1].at(-1), /What the person said: greet by name/);
  assert.match(JSON.stringify(seen[1]), /"draft":"spec of: Add a greeting"/);
});

test('a person ends a task by writing stop', async () => {
  const w = world();
  const { result } = await w.run([w.task], { person: person({ 'ask-plan': [{ kind: 'edit', text: 'stop' }] }) });
  assert.equal(tasks(result)['T-1'].why, 'a person stopped it');
});

test('a branch that moved after its reviews is not merged', async () => {
  const w = world();
  const answers = person();
  const { result } = await w.run([w.task], {
    person: (item) => {
      if (item.neuron === 'ask-merge') w.git('commit', '-q', '--allow-empty', '-m', 'slipped in');
      return answers(item);
    },
  });
  assert.equal(tasks(result)['T-1'], undefined);
  assert.match(JSON.stringify(result.traces[0].failures), /moved since it was reviewed/);
  assert.equal(w.git('rev-list', '--count', 'main'), '1');
});
