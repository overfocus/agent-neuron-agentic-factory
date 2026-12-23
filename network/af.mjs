// agentic_factory, through its `af` command line and nothing else. Two halves,
// because a job may run for hours and a call of a neuron for at most one:
//
//   submit(spec)     starts the workflow, or finds the one this same request
//                    started before; answers its id at once
//   collect(id)      waits for the workflow and answers its result; hands back
//                    with an error before the engine's timeout, and the
//                    neuron's `retry` waits again
//
// The workflow id is made from the request, so the same request is the same
// workflow. That is what lets a rerun find paid work after a crash. `af` alone
// does not do it: it starts workflows with no reuse policy, and Temporal's
// default starts a finished id over again. So submit() looks first.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const AF = () => process.env.AF_BIN || 'af';
/** How long one collect waits: under the neuron's timeout of an hour, so a `cancel` never means a timeout. */
const WAIT_MS = () => Number(process.env.AF_WAIT_MS) || 55 * 60_000;

/** Runs `af`: { code, out, err }. On `signal`, or after `ms`, the client is stopped; the workflow is not. */
function af(args, { signal, ms } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(AF(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let late = false;
    // SIGKILL on purpose: on ctrl-c `af run` cancels its workflow, and a waiting client has nothing to clean up.
    const stop = () => child.kill('SIGKILL');
    const timer = ms && setTimeout(() => ((late = true), stop()), ms);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      fail(new Error(`cannot run ${AF()}: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      done({ code, out, err: err.trim(), late });
    });
  });
}

async function must(args, opts) {
  const r = await af(args, opts);
  if (r.code !== 0) throw new Error(`af ${args[0]}: ${r.err.slice(-400) || `exit ${r.code}`}`);
  return r.out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'task';

/**
 * The command line of a request, without its workflow id. A request is
 *   { task, stage, kind: 'job', prompt, schema, repo, provider, model?, tools? }  or
 *   { task, stage, kind: 'autocode', spec, repo, provider?, model? }
 */
export function request(r) {
  const hash = createHash('sha256').update(JSON.stringify(r)).digest('hex').slice(0, 10);
  const id = `an-${slug(r.task)}-${r.stage}-${hash}`;
  const coder = [...(r.provider ? [`--provider=${r.provider}`] : []), ...(r.model ? [`--model=${r.model}`] : [])];
  if (r.kind === 'autocode') {
    // The feature names the branch, so another spec gets another branch.
    const feature = `t-${slug(r.task)}-${hash}`;
    return { id, args: ['run', 'autocode', `--repo=${r.repo}`, `--feature=${feature}`, `--spec=${r.spec}`, ...coder] };
  }
  const tools = r.tools ? [`--tools=${r.tools.join(',')}`] : [];
  return { id, args: ['run', 'job', `--name=${r.stage}`, `--workdir=${r.repo}`, ...coder, ...tools, `--structured-output=${JSON.stringify(r.schema)}`], prompt: r.prompt };
}

/** The status of the newest run of a workflow id (RUNNING, COMPLETED, ...), or null when there is none. */
async function statusOf(id) {
  // `list`, not `status`: no such workflow is an empty list, and only a real failure is an error.
  const out = await must(['list', '--json', '--limit=1', `--query=WorkflowId = '${id}'`]);
  const line = out.split('\n').find((l) => l.trim());
  return line ? String(JSON.parse(line).status).toUpperCase() : null;
}

/** The workflow of a request, started unless it is running or already ended well: { id, reused }. */
export async function submit(r, signal) {
  const { id, args, prompt } = request(r);
  const status = await statusOf(id);
  if (status === 'RUNNING') return { id, reused: true };
  if (status === 'COMPLETED' && !problem(JSON.parse(await must(['result', id])))) return { id, reused: true };
  if (signal.aborted) return { id };
  const started = await af([...args, '--detach', `--workflow-id=${id}`, ...(prompt === undefined ? [] : ['--', prompt])]);
  if (started.code !== 0) {
    // Another run of this request may have started it in between.
    if ((await statusOf(id)) === 'RUNNING') return { id, reused: true };
    throw new Error(`af run: ${started.err.slice(-400) || `exit ${started.code}`}`);
  }
  if (signal.aborted && signal.reason === 'cancel') await cancel(id);
  return { id, reused: false };
}

const collecting = new Map(); // workflow id -> how many calls of this process wait for it

/**
 * The result of a workflow: { result } when it did its work, { failed } when it
 * ended without. Throws when it is still running at WAIT_MS, or af cannot be
 * asked: those are worth another try. When the call is cancelled the
 * workflow is cancelled too, unless a newer call waits for the same one.
 */
export async function collect(id, signal) {
  collecting.set(id, (collecting.get(id) ?? 0) + 1);
  let r;
  try {
    r = await af(['result', id], { signal, ms: WAIT_MS() });
  } finally {
    collecting.set(id, collecting.get(id) - 1);
  }
  if (signal.aborted) {
    if (signal.reason === 'cancel') {
      // The newer signal that made this call stale arrives right behind the cancel.
      await sleep(200);
      if (!collecting.get(id)) await cancel(id);
    }
    throw new Error('stopped');
  }
  if (r.late) throw new Error(`${id} is still running`);
  if (r.code !== 0) {
    // A workflow that failed for good and a server that is away look the same here; the status tells.
    const status = await statusOf(id);
    if (status === null || status === 'RUNNING' || status === 'COMPLETED') throw new Error(`af result: ${r.err.slice(-400)}`);
    return { failed: `${id} ${status.toLowerCase()}: ${r.err.slice(-400)}` };
  }
  const result = JSON.parse(r.out);
  const failed = problem(result);
  return failed ? { failed: `${id}: ${failed}`, ...spend(result) } : { result, ...spend(result) };
}

async function cancel(id) {
  await must(['cancel', id, '--reason=stale: a newer input replaced it']);
}

/**
 * Why a completed workflow still did not do its work, or ''. A job whose coder
 * reports `partial` completes like any other: the verdict says so, not the exit code.
 */
export function problem(result) {
  if (result.gate) return result.gate.green ? '' : 'the final gate is red';
  if (result.failure) return result.failure;
  const verdict = result.report?.verdict ?? 'unknown';
  if (verdict !== 'done') return `the coder's verdict is ${verdict}${result.report?.not_done?.length ? `: ${result.report.not_done.join('; ')}` : ''}`;
  return result.output ? '' : 'no output was submitted';
}

/** What it cost, and whether that is all of it: a job without usage reports 0, which is not free. */
function spend(result) {
  const s = result.spend ?? { cost_usd: result.result?.cost_usd ?? 0, unknown: result.result?.usage_known ? 0 : 1 };
  return { costUsd: s.cost_usd, costKnown: s.unknown === 0 };
}
