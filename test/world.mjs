// What the tests share: a git repository, a made-up `af` (fake-af.mjs) with its
// own folder, and a person for the desk. Each world is its own, so the test
// files run at the same time.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ROOT, runTasks } from '../lib/engine.mjs';

export function world(script = {}) {
  const at = mkdtempSync(join(tmpdir(), 'af-'));
  const repo = join(at, 'repo');
  const af = join(at, 'af');
  mkdirSync(repo);
  mkdirSync(af);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  writeFileSync(join(af, 'script.json'), JSON.stringify(script));
  // A neuron's environment is only the names the file lists, so the fake's folder is in the command itself.
  const bin = join(at, 'af.sh');
  writeFileSync(bin, `#!/bin/sh\nFAKE_AF_DIR='${af}' exec '${process.execPath}' '${join(ROOT, 'test', 'fake-af.mjs')}' "$@"\n`, { mode: 0o755 });
  let runs = 0;
  return {
    af,
    repo,
    git,
    task: { id: 'T-1', ask: 'Add a greeting', repo, base: 'main' },
    run: (all, { env, ...opts } = {}) => runTasks(all, { dir: join(at, `run-${runs++}`), env: { AF_BIN: bin, ...env }, ...opts }),
    script: (s) => writeFileSync(join(af, 'script.json'), JSON.stringify(s)),
    calls: (name) => readFileSync(join(af, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((a) => a[0] === name),
    flows: () => readdirSync(af).filter((f) => f.startsWith('wf-')).map((f) => JSON.parse(readFileSync(join(af, f), 'utf8'))),
  };
}

export const person = (script = {}) => {
  const left = { 'ask-plan': [{ kind: 'approve' }], 'ask-merge': ['merge'], ...script };
  return (item) => left[item.neuron]?.shift() ?? null;
};
export const until = async (what, ok) => {
  for (const end = Date.now() + 15000; Date.now() < end; await sleep(20)) if (ok()) return;
  assert.fail(`${what}: never`);
};
