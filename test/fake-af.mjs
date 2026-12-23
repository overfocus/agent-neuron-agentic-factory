#!/usr/bin/env node
// A made-up `af`: the commands network/af.mjs uses, with files for Temporal.
// No model, no network. FAKE_AF_DIR holds one file per workflow, calls.jsonl
// (every command), and script.json, what each stage does:
//
//   { "<stage>": { "ms": 0, "fail": "...", "verdict": "done", "output": {...}, "refuse": "..." } }
//
// It keeps the real one's sharp edges (agentic_factory at the commit in AGENTIC_FACTORY):
//   - `run` with the id of a running workflow is an error; with a closed one's it starts over
//   - a job asked for structured output whose every try failed is FAILED, and `result` says only
//     "Workflow execution failed"; one whose coder says `partial` is COMPLETED
//   - codex refuses a tool list
//   - autocode leaves the checkout on its branch
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.env.FAKE_AF_DIR;
const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (why) => {
  console.error(`af: error: ${why}`);
  process.exit(1);
};
const file = (id) => join(DIR, `wf-${id}.json`);
const save = (w) => writeFileSync(file(w.id), JSON.stringify(w));
const load = (id) => {
  if (!existsSync(file(id))) return null;
  const w = JSON.parse(readFileSync(file(id), 'utf8'));
  if (w.status === 'RUNNING' && Date.now() >= w.doneAt) save(Object.assign(w, { status: w.end }));
  return w;
};
appendFileSync(join(DIR, 'calls.jsonl'), `${JSON.stringify(args)}\n`);
const script = JSON.parse(readFileSync(join(DIR, 'script.json'), 'utf8'));
if (script.down && existsSync(join(DIR, 'down'))) fail('Connection refused');

if (args[0] === 'list') {
  const w = load(opt('query').match(/^WorkflowId = '(.+)'$/)[1]);
  if (w) console.log(JSON.stringify({ workflow_id: w.id, status: w.status }));
} else if (args[0] === 'run') {
  const id = opt('workflow-id');
  if (!args.includes('--detach')) fail('the adapter must detach');
  if (load(id)?.status === 'RUNNING') fail('Workflow execution already started');
  const auto = args[1] === 'autocode';
  const stage = auto ? 'build' : opt('name');
  const s = { ms: 0, verdict: 'done', ...script[stage] };
  if (s.refuse) fail(s.refuse);
  if (opt('provider') === 'codex' && opt('tools')) fail('codex harness takes no tool allow-list');
  let result;
  if (auto) {
    const git = (...a) => execFileSync('git', ['-C', opt('repo'), ...a], { encoding: 'utf8' }).trim();
    const branch = `autocode/${opt('feature')}`;
    const there = git('branch', '--list', branch);
    git('checkout', '-q', ...(there ? [] : ['-b']), branch);
    if (!there) {
      writeFileSync(join(opt('repo'), 'feature.txt'), `${opt('spec')}\n`);
      git('add', '-A');
      git('commit', '-q', '-m', 'the feature');
    }
    result = { branch, commits: [], test_findings: [], spend: { cost_usd: 2, unknown: 0 }, gate: { green: s.green ?? true } };
  } else {
    const output = s.output ?? (stage === 'plan' ? { summary: 'a plan', spec: `spec of: ${args.at(-1).match(/The change: (.*)/)[1]}` } : { approve: true, findings: [] });
    if (!opt('structured-output')) fail('the adapter must ask for structured output');
    result = { session_id: 's', result: { cost_usd: 0.5, usage_known: s.usageKnown ?? true }, failure: '', report: { verdict: s.verdict, not_done: [] }, output };
  }
  save({ id, status: 'RUNNING', end: s.end ?? 'COMPLETED', doneAt: Date.now() + s.ms, result });
  console.log(id);
} else if (args[0] === 'result') {
  let w = load(args[1]);
  if (!w) fail('workflow not found');
  for (; w.status === 'RUNNING'; w = load(args[1])) await new Promise((r) => setTimeout(r, 20));
  if (w.status !== 'COMPLETED') fail('Workflow execution failed');
  console.log(JSON.stringify(w.result, null, 2));
} else if (args[0] === 'cancel') {
  const w = load(args[1]);
  if (w?.status !== 'RUNNING') fail('workflow execution already completed');
  save({ ...w, status: 'CANCELED' });
} else fail(`unknown command ${args[0]}`);
