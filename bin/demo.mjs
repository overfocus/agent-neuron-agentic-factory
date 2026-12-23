#!/usr/bin/env node
// npm run demo [-- --auto]
//     one task through the whole network, free: the engine, the desk and git are
//     real, and test/fake-af.mjs stands in for `af`, Temporal and the coders. You
//     answer the plan and the merge on the desk; with --auto the demo does.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tasks } from '../lib/engine.mjs';
import { person, world } from '../test/world.mjs';

const auto = process.argv.includes('--auto');
const w = world({
  plan: { ms: 1500 },
  build: { ms: 2500 },
  'review-0': { ms: 1000 },
  'review-1': { ms: 1800 },
  'review-2': { ms: 1400, output: { approve: false, findings: ['feature.txt: greets nobody by name'] } },
});
const dir = mkdtempSync(join(tmpdir(), 'af-demo-'));
const stream = join(dir, 'stream.jsonl');
let shown = 0;

/** Each neuron's answer as the engine writes it, and the workflow a start-* neuron submitted. */
function show() {
  if (!existsSync(stream)) return;
  const lines = readFileSync(stream, 'utf8').split('\n').slice(0, -1);
  for (const line of lines.slice(shown)) {
    const e = JSON.parse(line);
    if (e.type !== 'answer') continue;
    const p = e.payload?.data ?? {};
    const id = { 'start-plan': p.jobs?.plan, 'start-build': p.jobs?.build, 'start-reviews': p.jobs?.reviews?.map((r) => r.id).join(', ') }[e.from];
    const vote = p.vote && e.from.startsWith('review-') ? `${p.vote.by}: ${p.vote.approve ? 'approve' : `no (${p.vote.findings.join('; ')})`}` : '';
    console.log(`${(e.t / 1000).toFixed(1).padStart(5)}s  ${e.from.padEnd(14)} ${id ?? vote}`);
  }
  shown = lines.length;
}

console.log(`task T-1: ${w.task.ask}`);
const timer = setInterval(show, 100);
const { code, result } = await w.run([w.task], {
  dir,
  ...(auto && { person: person() }),
  onDesk: (url) => !auto && console.log(`\n  Answer the plan, then the merge, here:\n  ${url}\n`),
});
clearInterval(timer);
show();
const t = tasks(result)['T-1'];
console.log(`\n${t?.outcome ?? 'no outcome'}${t?.why ? `: ${t.why}` : ''} (made-up cost $${t?.costUsd ?? 0})\n`);
console.log(w.git('log', '--graph', '--oneline', 'main'));
console.log(`\nthe repository: ${w.repo}\nthe trace:      ${join(dir, 'trace.json')}`);
process.exit(code ?? 1);
