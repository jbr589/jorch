# jorch

An orchestrator for coding agents: it manages the sessions, their context, the order of the work and the execution queue.
The human keeps only the gates.

**Status: several runs at a time.** You write a plan of one task, or have a framing write it, and give the go. jorch starts a session of
[Claude Code](https://code.claude.com) in its own worktree, checks its work, merges it into a local trunk, and closes the session once its
report holds. Several plans run at once, as many as you set, and a plan can wait for others. Beside the runs, you can open talks and
framings. Sessions send each other requests that stay open until answered, and what you restrict once holds for several of them. The
rest of the model (plans of several tasks, acceptance, handover, push) is specified and not built yet.

## Read first

- [Getting started](docs/getting-started.md): from an empty machine to a first closed run, talk and framing.
- [Concepts](docs/concepts/README.md): the ideas, explained one page at a time.
- [Plan format](docs/plan-format.md): the file that says what a run has to do.
- [Events and notices](docs/events-and-notices.md): what the registry records, and what the sessions are told.
- [Changes](CHANGELOG.md): what each version brings, and what it refuses.

## Specification

- [`model.md`](docs/spec/model.md): concepts, states, transitions and who decides each one;
- [`scenarios.md`](docs/spec/scenarios.md): the failure classes and adversarial cases it must pass;
- [`increments.md`](docs/spec/increments.md): the build order;
- [`coverage.md`](docs/coverage.md): which failure class is covered, and by which test.

## Work on jorch

It needs Node 24.15 or later, and has no runtime dependency.

```sh
npm ci
npm run check        # compiler, content, size of the core, tests
npm run check:host   # on a workstation: the real Claude Code, tmux and systemd
```

`check:host` needs `HOST_CHECK_KEY_FILE`, the absolute path of a file that holds an Anthropic API key. That key pays for its sessions, a few
cents each time, never the subscription of the person who runs it. Without it, the sessions are not started and the check is red.

The session sheets and the typed agents are written in `setup/`. `npx magcc build` compiles them to `.claude/`, which is never edited by
hand.

## License

Copyright 2026 Joffray Braga. Released under the [Apache License 2.0](LICENSE).
