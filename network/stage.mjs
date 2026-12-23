#!/usr/bin/env node
// One neuron of factory.network.json: `node stage.mjs <stage>`. The protocol is
// serve.mjs's, agentic_factory is af.mjs's; every route is here.
//
// The task rides in the payload:
//   { id, ask, repo, base, route: [...], jobs: {stage: workflow id}, costUsd, costKnown, ...what stages add }
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, submit } from './af.mjs';
import { serve } from './serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const coders = JSON.parse(readFileSync(process.env.AF_CODERS || join(HERE, 'coders.json'), 'utf8'));

const str = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const PLAN = obj({ summary: str, spec: str });
const REVIEW = obj({ approve: { type: 'boolean' }, findings: { type: 'array', items: str } });

/** Only claude enforces a tool list; codex and agy refuse one and opencode ignores it. */
const READ_ONLY = ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)'];
const readOnly = (coder) => (coder.provider === 'claude' ? { tools: READ_ONLY } : {});

function git(repo, ...args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** The task as it leaves a stage: its route extended, the desk's fields dropped. */
function on(task, stage, add = {}) {
  const { title, notes, options, draft, proposal, ...rest } = task;
  return { ...rest, ...add, route: [...(task.route ?? []), stage] };
}

const spent = (t, r) => ({
  costUsd: Math.round(((t.costUsd ?? 0) + (r.costUsd ?? 0)) * 1e4) / 1e4,
  costKnown: (t.costKnown ?? true) && (r.costKnown ?? false),
});
const stopped = (t, why) => ({ payload: { ...t, why }, to: ['stopped'] });

/** The task goes to a person as a choice and, held, to the gate that joins it. */
function checkpoint(t, name, title, notes, options) {
  return {
    payload: { ...t, title, notes, options: options.map(([id, label]) => ({ id, label, text: id })), proposal: options[0][0] },
    to: [`ask-${name}`, `gate-${name}`],
  };
}

const planPrompt = (t) => `Write the plan for this change to the repository you are in. Change no file.

The change: ${t.ask}
${t.revise ? `\nAn earlier plan was sent back. That plan:\n${t.spec}\n\nWhat the person said: ${t.revise}\n` : ''}
\`spec\` is what the builder works from, so state the behaviour and how to tell it is right, not the code.
\`summary\` is two or three sentences for the person who approves it.`;

const reviewPrompt = (t) => `Review a change in the repository you are in. Change no file and make no commit.

Read it with: git diff ${t.base}...${t.head}

What it was meant to do:
${t.spec}

Approve only if it does that and breaks nothing. Each finding names a file and says what goes wrong.`;

const STAGES = {
  async 'start-plan'(task, { signal }) {
    const job = await submit({ task: task.id, stage: 'plan', kind: 'job', prompt: planPrompt(task), schema: PLAN, repo: task.repo, ...coders.plan, ...readOnly(coders.plan) }, signal);
    return { payload: on(task, 'start-plan', { jobs: { ...task.jobs, plan: job.id } }) };
  },

  async plan(task, { signal }) {
    const r = await collect(task.jobs.plan, signal);
    const t = on(task, 'plan', spent(task, r));
    if (r.failed) return stopped(t, r.failed);
    const { summary, spec } = r.result.output;
    // No options here: the desk has a text box only without them. Approve sends the
    // proposal back; a plan made again is shown as a diff against the one before.
    const notes = [summary, 'Approve builds this plan. To send it back, write what to change. To end the task, write: stop'];
    return { payload: { ...t, spec, title: `Plan for ${task.id}`, notes, draft: task.spec ?? '', proposal: spec }, to: ['ask-plan', 'gate-plan'] };
  },

  async 'start-build'(task, { signal }) {
    const job = await submit({ task: task.id, stage: 'build', kind: 'autocode', spec: task.spec, repo: task.repo, ...coders.build }, signal);
    return { payload: on(task, 'start-build', { jobs: { ...task.jobs, build: job.id } }) };
  },

  async build(task, { signal }) {
    const r = await collect(task.jobs.build, signal);
    const t = on(task, 'build', spent(task, r));
    if (r.failed) return stopped(t, r.failed);
    const { branch, test_findings } = r.result;
    // The reviewers read this commit, and only this commit is merged.
    return { payload: { ...t, branch, head: git(task.repo, 'rev-parse', branch), testFindings: test_findings.map((f) => `${f.file}: ${f.problem}`) }, to: ['start-reviews'] };
  },

  /** Three reviews at once. One that cannot start is a vote against, not the end of the others. */
  async 'start-reviews'(task, { signal }) {
    const reviews = await Promise.all(
      coders.reviews.map((coder, i) =>
        submit({ task: task.id, stage: `review-${i}`, kind: 'job', prompt: reviewPrompt(task), schema: REVIEW, repo: task.repo, ...coder, ...readOnly(coder) }, signal)
          .then(({ id }) => ({ id }), (e) => ({ failed: e.message })),
      ),
    );
    return { payload: on(task, 'start-reviews', { jobs: { ...task.jobs, reviews } }) };
  },

  /** One vote, always cast: a review that did not finish is a vote against, so the tally always closes. */
  async review(task, { neuron, signal }) {
    const i = Number(neuron.split('-').at(-1));
    const job = task.jobs.reviews[i];
    const r = job.failed ? job : await collect(job.id, signal);
    const vote = r.failed ? { approve: false, findings: [`no review: ${r.failed}`] } : r.result.output;
    return { payload: { ...task, vote: { by: coders.reviews[i].provider, ...vote, costUsd: r.costUsd ?? 0, costKnown: r.costKnown ?? false } } };
  },

  tally(votes) {
    const { vote: _, ...task } = votes[0];
    const cast = votes.map((v) => v.vote);
    const t = on({ ...task, ...cast.reduce(spent, task) }, 'tally', { votes: cast.map(({ by, approve, findings }) => ({ by, approve, findings })) });
    const yes = cast.filter((v) => v.approve).length;
    if (yes < 2) return stopped(t, `${yes} of ${cast.length} reviews approve`);
    const cost = `$${t.costUsd.toFixed(2)}${t.costKnown ? '' : ' or more: a job did not report its usage'}`;
    return checkpoint(t, 'merge', `Merge ${task.id} into ${task.base}?`, [
      `${yes} of ${cast.length} reviews approve; ${task.branch} at ${task.head.slice(0, 7)}; ${cost}`,
      ...cast.flatMap((v) => v.findings.map((f) => `${v.by}: ${f}`)),
      ...task.testFindings.map((f) => `autocode, about a test: ${f}`),
    ], [['merge', 'Merge it here (nothing is pushed)'], ['stop', 'Stop']]);
  },

  /** A local merge of the commit that was reviewed. Never pushes. */
  merge(task) {
    const { repo, base, branch, head } = task;
    const now = git(repo, 'rev-parse', branch);
    if (now !== head) throw new Error(`${branch} moved since it was reviewed: ${head.slice(0, 7)} -> ${now.slice(0, 7)}`);
    if (git(repo, 'status', '--porcelain')) throw new Error(`${repo} has uncommitted changes`);
    git(repo, 'checkout', '-q', base);
    git(repo, 'merge', '--no-ff', '-q', '-m', `Merge ${branch}: ${task.id}`, head);
    return { payload: on(task, 'merge', { outcome: 'merged', commit: git(repo, 'rev-parse', 'HEAD') }) };
  },

  stopped: (task) => ({ payload: on(task, 'stopped', { outcome: 'stopped' }) }),
};

/** A gate joins the held task with the person's words. The plan's own text approves it, any other sends it back. */
const GATES = {
  'gate-plan': (t, said) => (said === t.spec.trim() ? { payload: t, to: ['start-build'] } : { payload: { ...t, revise: said }, to: ['start-plan'] }),
  'gate-merge': (t, said) => (said === 'merge' ? { payload: t, to: ['merge'] } : stopped(t, `at the merge a person said: ${said}`)),
};

const stage = process.argv[2];
if (!(stage in STAGES) && !(stage in GATES)) throw new Error(`no stage named ${stage}`);

serve((payload, inputs, call) => {
  if (stage === 'tally') return STAGES.tally(inputs);
  if (!(stage in GATES)) return STAGES[stage](payload, call);
  const task = inputs.find((v) => typeof v === 'object');
  const said = inputs.find((v) => typeof v === 'string').trim();
  const t = on(task, stage);
  return said === 'stop' ? stopped(t, 'a person stopped it') : GATES[stage](t, said);
});
