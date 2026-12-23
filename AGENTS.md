# agent-neuron-agentic-factory

An agent-neuron network that decides over agentic_factory jobs. Read
[README.md](README.md) first.

- Run `npm run check` before you finish. It needs `neuron-engine` and git, and
  no Temporal, no model and no money: `test/fake-af.mjs` stands in for `af`.
- Everything about agentic_factory stays in `network/af.mjs`, and only through
  its command line. When you move the commit in `AGENTIC_FACTORY`, read its
  `cli/` again and keep the fake's sharp edges in step.
- A change to a route changes the network file, `stage.mjs` and the test that
  pins the route, together.
- This network never pushes.
- Use made-up data in tasks, tests and examples.
