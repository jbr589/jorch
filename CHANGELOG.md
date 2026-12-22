# Changes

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
