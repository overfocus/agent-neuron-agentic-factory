#!/usr/bin/env node
// npm run ask -- "<the change>" --repo <path> [--id T-1] [--base main]
//     runs one task. Give the same --id, words and base again after a crash and it
//     picks up the jobs that are still running or already done.
// npm run pin
//     writes the engine's commit to ENGINE
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pin, ROOT, runTasks, tasks, warnOnMismatch } from '../lib/engine.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const at = rest.indexOf(name);
  return at >= 0 ? rest.splice(at, 2)[1] : undefined;
};
const die = (why) => {
  console.error(why);
  process.exit(2);
};

if (cmd === 'pin') console.error(`ENGINE = ${pin()}`);
else if (cmd === 'ask') {
  const id = flag('--id') ?? `T-${Date.now().toString(36)}`;
  const repoArg = flag('--repo');
  const baseArg = flag('--base');
  const ask = rest.join(' ').trim();
  if (!ask || !repoArg) die('usage: npm run ask -- "<the change>" --repo <path> [--id T-1] [--base main]');
  const repo = resolve(repoArg);
  const git = (...args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  const branch = git('branch', '--show-current');
  if (branch.status !== 0) die(`${repo} is not a git checkout`);
  const base = baseArg ?? branch.stdout.trim();
  // autocode leaves the checkout on its own branch, so a rerun must not take that for the base.
  if (!base || base.startsWith('autocode/')) die(`the checkout is on ${base || 'no branch'}: name the branch to merge into with --base`);
  if (git('rev-parse', '--verify', '--quiet', `refs/heads/${base}`).status !== 0) die(`no branch ${base} in ${repo}`);
  if (spawnSync(process.env.AF_BIN || 'af', ['--help'], { stdio: 'ignore' }).error) die('no `af` on the PATH: install agentic_factory (README) or set AF_BIN');
  warnOnMismatch();
  const dir = join(ROOT, 'runs', `${new Date().toISOString().replace(/[:.]/g, '-')}-${id}`);
  console.error(`task ${id} into ${base}`);
  const { code, result } = await runTasks([{ id, ask, repo, base }], {
    dir,
    announce: `${id}: ${ask}`,
    onDesk: (url) => console.error(`desk: ${url} (answer the plan and the merge there)`),
    onLog: (line) => console.error(line),
  });
  console.log(JSON.stringify(tasks(result)[id] ?? result, null, 2));
  console.error(`trace and result: ${dir}`);
  process.exit(code ?? 1);
} else die('usage: node bin/factory.mjs ask "<the change>" --repo <path> | pin');
