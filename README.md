# jorch

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" alt="jorch" width="320">
</picture>

> **Alpha, under construction.** jorch changes often, and anything in it may still change. [Versions](#versions) says what an update
> keeps.

jorch manages several coding agents side by side on your repositories, each in its own copy of the code, and merges the work of
each one once its tests are green and a second agent has reviewed it. You say what you want and answer the questions; it starts
the agents, watches them, and keeps track of what is done, what is stuck and what waits for you.

<img src="docs/terminal.svg" width="478" alt="A terminal with two tabs, S1 JORCH in front and S2 R GREET-BY-NAME beside it. In S1, Claude Code says that the plan G1 greet-by-name is ready and that yes starts it. The word yes is typed there. Claude Code answers that greet-by-name is launching, then that it is running in session S2.">

Drawn from real sessions, with lines cut. There a script typed `yes`: you type it in the first tab, and the work starts in the second.

Claude Code by itself can run agents side by side, each in a worktree, and show which ones need you, over all your projects. jorch adds a
queue where no plan starts without your go, a merge of code only once jorch itself has run its tests and a second agent has reviewed that very
commit, and one list of the plans, the trials and the questions that wait for you in all your repositories.

jorch is built with jorch: agents write all the code, a human decides, tries and accepts. On 29 December 2026, the human tried a new
function, which shows how much of an OpenAI quota is used, and accepted it. The next day they had it done again: it is now off by default,
since it sends the login of OpenCode to an address that OpenAI does not document ([changelog](CHANGELOG.md)).

## What it needs

- **Linux**, with a systemd user manager and tmux. WSL2 is fine. macOS is not supported, nor Windows without WSL2.
- **Node 24.15 or later.** The one of your distribution is often older: [nvm](https://github.com/nvm-sh/nvm) installs a recent one, with
  `nvm install 24`.
- **git 2.38 or later**, with your name and e-mail set.
- **[Claude Code](https://code.claude.com/docs/en/setup)**, the agent that jorch drives. Last tested with version 2.1.358. A newer one
  should work, and may not; versions before 2.1.354 were never tried.

The guide says [how to check and install each one](docs/getting-started.md#1-what-the-machine-needs). On Ubuntu 24.04 or Debian 12,
and later, `sudo apt update && sudo apt install curl git tmux` brings git, tmux, and `curl`, which
the installers of nvm and Claude Code use.

## What it costs

jorch is free. The agents are not. Your sessions are paid as Claude Code is set up on your machine, by your subscription for example, or by
an API key that you name at the start. Above a ceiling of the day of your subscription, jorch asks you before it launches a plan;
it sets no other limit: you answer for your use. See the [terms of
Anthropic](https://code.claude.com/docs/en/legal-and-compliance).

One example, on 24 December 2026: the tiny change of the guide took 2 minutes from the go to the end and cost 0.74 $ at API prices, 0.47 $
for the session that did it and 0.27 $ for the one that looks after the others. A real change takes longer and costs several times more.

## Install

Once the machine [has what it needs](docs/getting-started.md#1-what-the-machine-needs):

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/jbr589/jorch.git
cd jorch
npm link
```

git says that you are in a `detached HEAD` state, and may warn that the tag `is not a commit!`: this is normal with a tag.
`jorch version` then prints a line that starts with `jorch 0.3.0`. If `npm link` ends with `EACCES`, there is
[another way](docs/getting-started.md#if-npm-link-is-refused). Keep this folder:
the command runs from it.

**Next: [Getting started](docs/getting-started.md)**, from here to a first change merged by an agent, on a tiny example.

## How it works

1. You write a **plan**: a short file that says what to do, which files may change, and which command proves that it is done. An agent can
   write it with you.
2. You open the **orchestrator**, a Claude Code session that looks after the others. It says which plans are ready, and you give your
   **go**: `yes`, or `I give you the go for` and the name of a plan.
3. It launches a **run**: another session, with its own git worktree and branch, in its own tmux window. There, one agent writes the change
   and a fresh one reviews it.
4. jorch runs the command of the plan itself, on a clean checkout, then the tests of the change on the merged result. Only if they are green
   does it merge into the **trunk**, a local branch of the repository of the plan, `dev` by default.
5. The run reports, and is closed. Its worktree and its branch are removed.

When the conversation of the orchestrator or of a run grows long, it [hands its job
over](docs/getting-started.md#when-a-conversation-is-full) to a fresh session, which goes on from there.

Several plans go at once, three unless you set another number, and a plan can wait for others. Their heavy commands, such as a whole test
suite, [take turns](docs/getting-started.md#heavy-commands-take-turns) on the machine. One orchestrator looks after
[several repositories](docs/getting-started.md#a-second-repository), and a plan may ask a
[level](docs/getting-started.md#the-level-of-a-plan) for the agent that writes it. Beside them, you can open a **talk**, to ask
and explore, and have it [land what you accept](docs/getting-started.md#land-what-a-talk-has-made) of the work made there, or a
**framing**, to turn a need into a plan. A [small task](docs/getting-started.md#a-small-task) needs neither: say it to
the orchestrator in a sentence.

The decisions that matter are yours alone: jorch takes the answer given in the dialog of Claude Code, never one that an
agent relays. A go or a closure you may also write in the window of the orchestrator: jorch then checks that you typed it there. The go of a
small task is given in its question only, which shows you the whole text. An answer that a hook of Claude Code gives is not counted.
When Claude Code does not say who answered, the answer is counted, and jorch warns you that nothing proves it is yours.

Everything that happens is kept in the **registry**, a small database on your machine. Nothing is sent anywhere, except
by Claude Code itself, and, for a repository that you set up for it, by [the push of its
trunk](docs/getting-started.md#the-push-of-the-trunk), by the calls to its forge, and to [OpenCode](docs/opencode.md), another agent: by
`jorch delegate`, which hands it a brief for a second opinion, and for a plan whose go has it write the code. jorch can also show
[how much of your OpenAI quota is used](docs/getting-started.md#the-openai-quota). This is off by default: only with `"quota": true` in
the setting of OpenCode, and for a model of OpenAI, jorch itself sends the login that OpenCode keeps to one address of OpenAI.

## What it refuses

- To start a plan without your go, or to merge code without a test that ran green and a review of that very commit. The work of a plan also
  needs a green check.
- To publish. It pushes nothing until you set it up for a private project, then only the trunk, and never by force: a public push stays your
  act. It asks GitLab or GitHub whether the project is private; with the forge `none`, nothing is asked, and you answer for it. It makes no
  release. Its agents are told never to push; the one request that they open, when you want it, goes from the trunk to the
  main branch of a private project. Only your permission rules can stop an agent that would run `git push` all the same.
- The permission modes that decide in your place without asking: `bypassPermissions` allows everything, `dontAsk` denies what is not allowed
  beforehand.
- To delete work that is not merged, committed or not, when it closes a session. Files that git ignores are the exception.

## Known limits

- **One task per plan.** A larger piece of work is several plans that wait for one another.
- **One plan changes one repository**, and waits only for plans of that one.
- **No handover for a talk or a framing.** When its conversation is full, you start another one.
- **Sessions on Claude Code only.** jorch reads files of Claude Code whose format is not documented: an update of Claude Code can break it until
  jorch follows. [OpenCode](docs/opencode.md) answers `jorch delegate`, and may write the code of a plan when its go says so: it never leads a
  session.
- **Not your whole test suite, unless the project names it.** Before a merge, jorch runs the tests that the change touches or that its plan
  names. With a [`suite`](docs/getting-started.md#your-own-project) in `jorch.json`, it runs the whole suite on every merge of a run or of
  a talk.
- **Turns that nothing enforces.** The agents are told to run what is heavy with `jorch-heavy`, which waits for its turn. One that does not
  is not held back.
- **No ceiling on cost.** Nothing stops a session that spends a lot: jorch says what it has cost once it is closed.
- **No sandbox.** The agents run with your rights, as Claude Code does. jorch keeps their work apart, not their access: its refusals stop
  mistakes, not a malicious agent.

The guide has the [smaller ones](docs/getting-started.md#limits-worth-knowing).

## Versions

As long as the version is `0.y.z`, `y` goes up when the registry, a command, `jorch.json` or the plan format changes, and `z` for the rest.
`jorch update <tag>` installs a version while your sessions work, but from 0.1.0, which has not this command. Every later version can
upgrade the registry of an earlier one, and first leaves a copy of it; none reads a newer one. [Update
jorch](docs/getting-started.md#update-jorch) says how, and how to go back. [Changes](CHANGELOG.md) says what each version brings.

## The console

[jorch-console](https://github.com/jbr589/jorch-console) shows the same state in a browser: what waits for you, what runs, the queue, and
each run from its go to its closure. It only reads. It is a separate project, and jorch does not need it.

## Read more

- [Getting started](docs/getting-started.md): the guide.
- [Plan format](docs/plan-format.md): each line of a plan.
- [Hand a task to OpenCode](docs/opencode.md): the writer of a plan, and `jorch delegate`, for a review or a question by another model, with follow-ups and a tab to
  watch it.
- [Concepts](docs/concepts/README.md): the ideas, one short page each, including some that are not built yet.
- [The registry](docs/registry.md): what is recorded, for a program or a curious reader.
- The specification: [the model](docs/spec/model.md), [the scenarios](docs/spec/scenarios.md) that it must pass, [the
  increments](docs/spec/increments.md) that are left to build, and [the coverage](docs/coverage.md) of the known failures by the tests. It
  also describes what is not built yet.

## Report a problem

Open an [issue](https://github.com/jbr589/jorch/issues) with what you did, the line that starts with `refused:` if there is one, and the
output of:

```sh
jorch version
claude --version
```

`jorch status` and `jorch export` often help too. **Read them before you attach them**: they hold paths of your machine, the names of your
plans, needs and requests as they were written, and the path of your key file if you use one. The export also holds whole reports, decisions
in your own words, and the end of the output of red tests, which may show a secret of your project. The key itself is never kept.

## Work on jorch

It has no dependency.

```sh
npm run check        # content, the tests tied to your change
npm run check:all    # content, every test
npm run check:host   # on a workstation: the real Claude Code, OpenCode, tmux and systemd
```

`check` plays the test files that your change touches, those named after a file of `src/` that it changes, and a short list that is always
played, written in `scripts/check.mjs`. It says which ones, and `npm run check -- --list` says it without playing anything. Your change is
what differs from where your branch left `dev` (else `origin/dev`, `main` or `origin/main`), committed or not. Without a change, or when it
cannot be told, everything is played. So `check` can be green while `check:all` is red: every merge of a run plays everything, or only
`check` when it changes nothing but Markdown at the root or under `docs/`.

`check` and `check:all` start no real session and cost nothing. `check:host` does: it needs `HOST_CHECK_KEY_FILE`, the absolute path of a file
that holds an Anthropic API key. That key pays for its sessions, about 0.30 $ for all the files, never the subscription of the person who runs it.
Without it, the sessions are not started and the check is red.

`test/host/opencode.test.mjs` is apart. It starts no Claude Code and needs no key, but `bwrap`, OpenCode with a login, and
`HOST_CHECK_OPENCODE_MODEL`, the model that it asks, such as `openai/gpt-6-luna`: it is skipped without this variable. It uses your true data
folder of OpenCode, for the login, and leaves its conversations there. Your OpenCode account pays for its few small questions. Its test of the tab
also needs tmux and a systemd user manager.

Each file that opens sessions of Claude Code runs with a temporary home folder of its own, so that the conversations of its sessions never
enter your `~/.claude`. When a test fails, that home is kept and the output gives its path: the conversations are in `.claude/projects` there.
When every test of the file passes, it is removed. An interrupted run leaves it in the temporary folder of the system. Each of these files ends
with what its sessions have cost, at the list prices of the API.

The session sheets are written in `.claude/commands/`, the typed agents in `.claude/agents/`. Each agent names a tier, and the model that
`setup/model-policy.toml` gives to it: `npm run check` holds the two together.

The work is done in a private repository, and a tool copies it to the public one: about one commit for each merged plan, or for a few together
when one could not be shown alone. The first one gathers the first two days of work. Each is dated at noon of its day.

## License

Copyright 2026 Joffray Braga. Released under the [Apache License 2.0](LICENSE).
