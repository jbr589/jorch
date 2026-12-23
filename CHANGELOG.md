# Changes

## Unreleased

Several plans run at the same time, and the next one starts as soon as a slot is free. What one agent asks of another stays open until
it is answered, and what you restrict once holds for several sessions.

### Requests, instructions and ideas

- **Requests.** `jorch request` asks another session, or `MAIN`, a question or an act; `jorch answer` closes it. It stays open
  whatever was delivered, lapses when what it is about changes, and is signalled when it is overdue, after 60 minutes. Between two
  live runs too. A `done` report is refused while the session owes something or waits for an answer to its question.
- **Notes.** `jorch note` attaches a fact to plans. The run of a plan reads it at its start or next command. It wakes nobody.
- **Instructions.** A restriction that you write in a session is confirmed by you, then jorch enforces it: on starts and resumes, on
  merges, or on all work. Every session in its scope acknowledges it. It only adds refusals. `push` is not enforced.
- **Ideas.** `jorch idea` adds a need to `docs/ideas/` on the trunk, without any checkout.
- **No secret in a text.** A text that looks like a secret of a known form is refused and not recorded. It guards against a mistake,
  not against malice.
- A program that reads the status: `requests` and `instructions` are new, and `waits.code` of a plan may be `instructed`.

### Several runs

- **Slots.** Each live run holds one, from its launch to its closure, whatever it does: dead, reported or waiting for you. The
  number is `slots` of `config.json` in the state folder, 3 without it, read at each use. It holds back the orchestrator, not you:
  you are warned. Talks, framings and the orchestrator take none.
- **A queue.** Plans with their go start in the order of their gos, launched by the orchestrator, at any hour. jorch starts nothing
  by itself. The new notice `slot-free` tells the orchestrator which plans can start, or wait for you.
- **Prerequisites.** `requires` of a plan is read: it is launched once each of those plans is done.
- **One check or merge at a time**, for all runs: the others wait, and say for whom. A check that is red beside another live run is
  played once more.
- **The trunk stays green.** A merge made beside what others landed is also judged by the criterion of the plan, and by the tests
  that landed since its branch was made.
- **`jorch status`** shows the slots, the queue with what each plan waits for, and the files that it shares with a live run. The
  window of a session carries its address and the name of its plan.
- A program that reads the status: `slots` is new, `{ used, total }`, as are `waits` and `shares` of each plan; `next` is `null`
  while the plan cannot start. See [the registry](docs/registry.md).

### For a registry made by the second version

- **Close every live run before you install this version**, with `jorch close` or `jorch abandon` of the former one. The new version
  refuses to upgrade a registry while a run is live (`live-run`).
- The registry is then upgraded in place to schema 3, on the first command. The former version can no longer use it.
- Start the orchestrator again with `jorch start <repository> --permission-mode <mode> --replace`. Until then it is refused
  (`old-hooks`).
- For each talk and framing that is still open, close its window, then run `jorch resume <session>`: the same refusal holds until then.
- A program that reads the registry must follow schema 3: new tables `request`, `note`, `note_plan`, `instruction` and
  `acknowledgement`, a gate of type `instruction`, the column `session.noted`, and new acts and kinds of notice. See
  [the registry](docs/registry.md).

### What it refuses

Still: plans of several tasks, acceptance and publication; push, merge requests and releases; another agent than Claude Code; the
handover of a session whose context is full.

### Known limits

- A heavy command that an agent starts by itself is not counted: only the checks and merges of jorch are played one at a time.
  A project whose tests use a fixed port needs that port made free to choose, or one slot.
- Two works that are green alone and red together are seen only by the tests that are played at the merge.
- A plan that waits can be named again when the start of another one fails. Nothing is lost: a start that fails frees its slot.
- A launch refused for its repository (`trunk-checked-out`, a wrong `jorch.json`) is not foreseen: the status still gives its command.
- Two repositories that each have a plan of the same name: `jorch launch <plan>` takes the one of the last orchestrator.

### Size

The core (`src/`, comments included) is 4,348 lines. It had 3,525 when the part of requests and instructions started, for a mark of
4,225, which warns and blocks nothing.

### Corrections since the second version

- **A go given by Remote Control counts.** It was kept without a decision, and the launch was then refused with `no-go`. Who
  answered a gate is now read from the conversation, where it is written after the answer: the gate is decided then. An answer
  of a hook is refused, even one that writes what the dialog writes. When the conversation does not say who answered, the answer
  counts, `jorch status` shows it, and the report of the session has to be read.
- **What a session declares is no anomaly.** Deviations and open points are shown in full to the orchestrator with the report, which
  is `OK` and closes without `jorch ack`; `jorch close` prints them again. A review with findings, a
  file outside the scope, an answer without proof and a verdict other than `done` still make it an `ANOMALY`.
- **The ceiling of the core is a warning.** `scripts/core-size.mjs` prints it and fails nothing.
- **A go given in advance is not late.** While its plan cannot start, nobody can launch it, and the human was told that the
  orchestrator was late. The delay now starts when it can.
- **A run that is closed is no longer told as interrupted.** `jorch close` stops the agent first, and the orchestrator was told in
  between that the session "no longer runs". An agent that dies before its work is over is told as
  before, and one whose closure does not come is told after 10 minutes.
- **A notice says whose it is.** `jorch status` tells to whom each notice that it shows is addressed and what closes it, and `jorch ack`
  refuses the notice of another with `not-yours`, where it said `unknown-notice`.
- **A failed start says why.** `start-failed` gives the exit code of the agent and the last lines of its window, or the error of its
  launch. When the command of the agent is missing, as during its update, the window tries again for 10 seconds; if it is still
  missing, the start fails without using an attempt of the go.
- A program that reads the registry: a gate may be `asked` with an `answer` for a moment, the event `gate-answer` says
  `answered` where it said `decided`, and `gate-unproven` is a new kind of notice.

## Second version

You can talk with an agent, turn a need into a plan, and nothing that a session has to know is lost.

### What is new

- **Talk and framing**: `jorch talk` and `jorch frame`, or the go of a need asked by the orchestrator. Each has its own worktree and
  lives beside a run. A talk lands nothing. A framing lands its plan and documents after a fresh review, with no go: only the files that
  `documents` of `jorch.json` lists, never `jorch.json`, `CLAUDE.md`, `AGENTS.md` or `.claude/**`, nor a plan that is queued, running,
  done or carried by a run.
- **Notices reach their session by themselves.** A hook of Claude Code waits for them: a session is woken when it is idle, and told on
  the error stream after its next `jorch` command otherwise. A notice not dealt with is given a second time, then signalled. A session
  that stays silent, or that nothing can reach, is signalled too.
- **Questions of their own.** A session asks a choice with two to four answers. A decision that you write in your own words is recorded
  with those words, and grants no right. `jorch gate list` shows what is decided, and an answered question is not asked again without a
  reason.
- **Closure of any session, on your answer.** A new report cancels the agreement already given.
- **`jorch reopen`** opens a closed session again, `jorch show` shows its window, and `jorch status` lists first what waits for you.
  `jorch status --json` gives the same facts to a program.
- Two more session sheets, `talk` and `frame`.

### For a registry made by the first version

- **Close the live run before you install this version**, with `jorch close` or `jorch abandon` of the former one. The new version
  refuses to upgrade a registry while a run is live, so every command of it that would upgrade, `jorch status` included, is refused with
  `live-run`.
- The registry is then upgraded in place, on the first command. The former version can no longer use it.
- The orchestrator started before is refused (`old-hooks`) until you run
  `jorch start <repository> --permission-mode <mode> --replace`.
- A program that reads the registry must follow schema 2: see [the registry](docs/registry.md).
- Add `documents` to `jorch.json` only once this version is installed: the former one refuses a key that it does not know. Without it, a
  framing lands nothing.

### What it refuses

Still: plans of several tasks, prerequisites, acceptance and publication; a second run at the same time; push, merge requests and
releases; another agent than Claude Code; the handover of a session whose context is full. Also: requests between sessions and
instructions for several of them.

### Known limits

- A framing is kept from the rules by their paths only. A file that `CLAUDE.md` imports, or that `CLAUDE.md` or a link in `.claude`
  points to, is landed like any document when `documents` lists it.

### Size

The core (`src/`, comments included) is 3,000 lines, for a ceiling of 3,000. The first version had 2,100.

## First version

One run, end to end: a plan of one task, launched with your go, checked, reviewed, merged into a local trunk, reported and closed.

### What it does

- **One orchestrator**, started by you with `jorch start`, that asks the go, launches, reads the reports and closes.
- **Gates.** The go, the closure of a session in which you wrote, and the choice after a task that failed twice are closed questions.
  Only your answer in the dialog of Claude Code decides them.
- **A run in its own worktree**, in a process group that is stopped with everything it started, detached processes included.
- **A task judged from outside.** Its criterion comes from the plan as you authorized it, and runs in a clean checkout of the commit. One
  retry, by a fresh agent.
- **A merge that is tested before it lands.** jorch prepares it, runs the tests on it, and moves the trunk only if it has not moved. Asked
  twice, or stopped halfway, it merges once.
- **A report that is checked** against the registry, item by item. The orchestrator reads only those that hold an anomaly.
- **A closure that looks before it removes**: refused while a turn, a background command, a file not committed or a commit not merged
  remains. The known limits name what it does not see. A run that you close before its plan is done keeps its worktree and its branch.
- **Resume** after a crash or a restart: same session, same worktree, same files. The former processes are stopped first.
- **A trace**: `jorch status` for the present, `jorch export` for the whole registry with its history.
- Two session sheets (`orchestrate`, `run`) and four typed agents (`implement`, `test`, `edit`, `reviewer`), given to the sessions by
  a plugin folder: nothing is installed in your repository.

### What it needs

Linux with a systemd user manager, tmux, git 2.38, Node 24.15, Claude Code. See [getting started](docs/getting-started.md).

### What it refuses

Plans of several tasks, prerequisites, acceptance and publication; a second run at the same time; push, merge requests and releases; another
agent than Claude Code; the handover of a session whose context is full. They come with the next
[increments](docs/spec/increments.md).

### Known limits

- `jorch ack` accepts the current report of a session, even if it was replaced since you read it: compare the version it prints.
- A file that git ignores, or one marked `assume-unchanged` or `skip-worktree`, in the worktree of a run is deleted with it, without a
  word.
- A conversation that cannot be read forbids every closure: the run ends by an abandon.
- A commit whose work is already on the trunk through another commit cannot be integrated: the run ends by an abandon.
- After a task that failed twice, a new go on the same plan text gives that run no third try: it is abandoned, and the plan launched again.
- A preparation is killed after 10 minutes; a criterion, and the tests of an integration, after 15.
- The failure classes that are only partly covered are in the [coverage table](docs/coverage.md).

### Size

The core (`src/`, comments included) is 2,100 lines, the ceiling of this version. `node scripts/core-size.mjs` gives it file by file.
