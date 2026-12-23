# agent-neuron-agentic-factory

An [agent-neuron](https://github.com/overfocus/agent-neuron) network that decides,
over [agentic_factory](https://github.com/sermakarevich/agentic_factory) jobs that last.

agentic_factory runs headless coding agents (Claude Code, OpenCode, Codex,
Antigravity) as Temporal workflows: a job survives a crash, waits out a rate
limit and resumes its own session. agent-neuron holds the rules about them: who
must agree, what a person decides, what is stale, how much may be started.

**Status: never run against a real agentic_factory.** The tests run the real
engine and real git over a made-up `af`, written from agentic_factory's source at
the commit in [`AGENTIC_FACTORY`](AGENTIC_FACTORY).

```
task ─▶ start-plan ─▶ plan ─▶ you ─▶ start-build ─▶ build ─▶ start-reviews ─┬▶ review-0 ─┐
             ▲                 │                                            ├▶ review-1 ─┼▶ tally ─▶ you ─▶ merge
             └── "change this" ┘                                            └▶ review-2 ─┘  (2 of 3)
```

Any step that fails, or a person who says stop, ends at `stopped` with the reason.

## Who does what

| | |
|---|---|
| Plan, reviews | `af run job`, with a JSON schema for the answer |
| Build | `af run autocode`: tests first, proven red and locked, then the code, on a branch `autocode/...` |
| Retries, rate limits, stalled coders | agentic_factory and Temporal |
| Two of three reviews, two decisions by a person | [`network/factory.network.json`](network/factory.network.json) |
| How much may be started | `budget`: 3 plans, 1 build, 3 reviews per task. It counts jobs, not dollars; the dollars agentic_factory reports are added up on the task and shown at the merge |
| Merge | A local `git merge --no-ff` of the exact commit that was reviewed. Nothing is ever pushed |

## What the adapter takes care of

[`network/af.mjs`](network/af.mjs) uses the `af` command line and nothing else.

- **Long jobs.** A neuron's call lasts an hour at most. One neuron submits
  (`--detach`) and the next waits, hands back before the hour and is retried, for
  about a day.
- **A crash.** A workflow's id is made from the request, so the same request is
  the same workflow. Run the same task again and it finds the jobs that are still
  running or done. The approvals are asked again: the desk's answers end with the run.
- **Stale work.** A newer version of a task cancels the older one's workflow
  (`af cancel`). An engine that shuts down cancels nothing.
- **False success.** `af` exits 0 for a job whose every try failed. The adapter
  reads the failure, the verdict and the final gate.

## Run it

```sh
npm run check      # needs Node 22, git and neuron-engine; no Temporal, no model
```

A real run needs agentic_factory installed and running (its README: `just db`,
`just temporal`, `just runners`, `just coders`), with `af` on the PATH or named in
`AF_BIN`, and Temporal at 127.0.0.1:7233.

```sh
npm run ask -- "Add a greeting to the home page" --repo ../some-clone --id T-1
```

- **Use a clone.** autocode needs a clean checkout and works in it: it switches
  the branch, and leaves it switched if the task stops.
- **Coders** are in [`network/coders.json`](network/coders.json); `AF_CODERS` names
  another file. Codex has no worker until you add `[providers.codex]` to
  agentic_factory's settings. A review that cannot start is a vote against.
- **After a crash**, give the same `--id`, words and coders, and `--base`, since the
  checkout is on autocode's branch by then.

## Limits

- Coders run with agentic_factory's permissions, not this network's. Only
  Claude is held to a read-only tool list for the plan and the review; the others
  are asked not to change files. `may` in the network file covers the adapter, not
  the coders.
- On the desk, use the Stop choice or write `stop`. The desk's own *No* button
  answers nothing, and the run then waits up to a day.
- The person's edit of a plan is an instruction for the next plan, not the plan.
