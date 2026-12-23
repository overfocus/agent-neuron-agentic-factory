# agent-neuron-agentic-factory

What it looks like when [agentic_factory](https://github.com/sermakarevich/agentic_factory)
runs the coding agents and an [agent-neuron](https://github.com/overfocus/agent-neuron)
network decides about them.

- **agentic_factory** makes one job reliable. A coder's run is a Temporal
  workflow: it survives a crash, waits out a rate limit, resumes its own session
  and hands back a checked answer.
- **agent-neuron** holds the rules between jobs: how many reviewers must agree,
  where a person decides, when work is stale, how much may be started. The rules
  are fields in one JSON file, and one engine enforces them.

Here a task is planned by one job, approved by a person, built by `autocode`,
reviewed by three coders, approved again and merged.

```mermaid
flowchart LR
    task(["task"]) --> sp["start-plan"] --> plan["plan<br/>af run job"]
    plan --> you1{{"a person<br/>reads the plan"}}
    you1 -->|"write what to change"| sp
    you1 -->|approve| sb["start-build"] --> build["build<br/>af run autocode"]
    build --> sr["start-reviews"]
    sr --> r0["review-0<br/>claude"] --> tally["tally<br/>2 of 3"]
    sr --> r1["review-1<br/>opencode"] --> tally
    sr --> r2["review-2<br/>codex"] --> tally
    tally --> you2{{"a person<br/>decides the merge"}} --> merge["merge<br/>local, never pushed"]
```

Anything that fails, or a person who says stop, ends the task with the reason.

> **Status: this has never run against a real agentic_factory.** The engine, the
> desk and git are real here; `af` is [a stand-in](test/fake-af.mjs) written from
> agentic_factory's source at commit `c71464f`. See
> [What I assumed about `af`](#what-i-assumed-about-af).

## Try it, free

No Temporal, no model, no account. You need git, Node 22 and a Rust toolchain:

```sh
cargo install --git https://github.com/overfocus/agent-neuron --rev e2570f65d445b8c426b32d1620feb605fcb228c3 --locked agent-neuron-engine-rs
git clone https://github.com/overfocus/agent-neuron-agentic-factory && cd agent-neuron-agentic-factory
npm run demo              # prints a local page, where you answer the plan and the merge
npm run demo -- --auto    # answers itself, in about ten seconds
```

There is nothing to `npm install`. The demo works in a temporary repository and
leaves it there for you to look at. `npm run check` runs the tests.

## If you know agentic_factory

| In agentic_factory | Here |
|---|---|
| A workflow orders steps in Python | A network file lists neurons and one-way links: [`network/factory.network.json`](network/factory.network.json). No program is in charge of the order |
| An activity | A neuron: a program that reads JSON and answers JSON. Here they are all [`network/stage.mjs`](network/stage.mjs) |
| `asyncio.gather`, then code that counts votes | `"threshold": 3` on `tally`: the engine holds the votes until three neurons have sent one |
| `ask_human`, called from inside a job | A `human` neuron between jobs, answered on a local page |
| Spend, known after a run | `budget`: 3 plans, 1 build and 3 reviews for each task, taken from the pool before a job starts. It counts jobs, not dollars |
| Cancel with `af cancel` | `replaces`: a newer version of a task makes the older one's work stale, and the adapter then calls `af cancel` |
| Temporal's history | Not here. A run of the network lives in memory, and **that is the reason to put agentic_factory underneath** |

The network never sees a coder. All it knows about agentic_factory is in one file,
[`network/af.mjs`](network/af.mjs), which uses only the `af` command line:

- **Submit, then wait.** A neuron's call may last an hour and a job may take
  longer. So one neuron submits with `--detach` and the next waits on `af result`,
  gives up before the hour and is started again, for about a day.
- **The workflow id is made from the request.** If the engine dies mid-build, the
  build goes on in Temporal. Run the same task again and the network finds it,
  running or done, and pays for nothing twice. (The approvals are asked again.)
- **Stale is not shutdown.** A newer version of a task cancels the old workflow.
  An engine that stops cancels nothing.
- **Only the reviewed commit is merged.** If the branch moved after the reviews,
  the merge refuses.

## What I assumed about `af`

Read from the source, not observed. Corrections are very welcome, as an
[issue](https://github.com/overfocus/agent-neuron-agentic-factory/issues):

1. **Reusing a `--workflow-id`.** The help calls it idempotent. `start_workflow` is
   called without a reuse or conflict policy, so by Temporal's defaults I expect an
   error while that id is running, and a new run once it has closed. The adapter
   therefore looks with `af list --json --query` before it submits.
2. **Killing `af result`** stops the waiting and not the workflow.
3. **A job with `--structured-output`** fails as a workflow when no try worked or
   nothing was submitted, and completes when the coder's verdict is `partial`. The
   network treats both as failed.
4. **`autocode`** needs a clean checkout, works in it, and leaves it on
   `autocode/<feature>`.
5. **Tool lists** are enforced for Claude, refused by Codex and agy, and ignored by
   OpenCode. So only Claude is held to read-only tools here, for the plan and its
   review. The other reviewers are asked not to change files.

## A real run

Untested, as above. With agentic_factory installed and running (`just db`,
`just temporal`, `just runners`, `just coders`), `af` on the PATH or named in
`AF_BIN`, and Temporal at 127.0.0.1:7233:

```sh
npm run ask -- "Add a greeting to the home page" --repo ../some-clone --id T-1
```

- Give it a clone, because `autocode` switches the branch of the checkout.
- The coders are in [`network/coders.json`](network/coders.json); `AF_CODERS` names
  another file. Codex needs a `[providers.codex]` table in agentic_factory's
  settings. A review that cannot start is a vote against.
- To pick a task up after a crash, give the same `--id`, words and coders, and
  `--base` with the branch to merge into.
- At the merge use *Stop*, and at the plan write `stop`. The page's own *No* button
  answers nothing, and the run then waits for up to a day.

## More

[neuron.kevinferron.com](https://neuron.kevinferron.com) has a tutorial that builds a
network a step at a time. [agent-neuron-factory](https://github.com/overfocus/agent-neuron-factory)
is a software factory of the same kind that calls Claude Code directly, with nothing
durable underneath.

MIT. agentic_factory is a separate project by its own author; nothing of it is copied here.
