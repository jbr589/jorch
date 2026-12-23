# Getting started

From an empty machine to a first closed run, then a first talk and a first framing, on a tiny example.

Three words are enough to begin. A **plan** is a file that describes one piece of work. A **run** is a session of Claude Code that does it,
in its own copy of the code. The **orchestrator** is another session: it asks for your go, launches the run, reads its report and
closes it. A **talk** and a **framing** are sessions in which you work with the agent: a talk lands nothing, a framing turns a need
into a plan. The other words are in the [concepts](concepts/README.md).

## 1. What the machine needs

| Needed | Check | Why |
| --- | --- | --- |
| Linux with a systemd user manager | `systemctl --user show --property=Version` prints a version | it is what stops a session with everything it started |
| tmux | `tmux -V` | each session runs in a tmux window |
| `setpriv`, of util-linux | `setpriv --version` | a removal of a worktree stops with the command that runs it |
| Node 24.15 or later | `node --version` | jorch is written for it |
| git 2.38 or later, with your name and e-mail set | `git --version` | the merge is prepared without touching a checkout |
| Claude Code, logged in | `claude --version` | it is the agent |

There is no fallback: without one of the first two, jorch refuses to start a session.

## 2. Install jorch

jorch is not on a package registry. Clone its repository, then link the command:

```sh
git clone <address of this repository> jorch
cd jorch
npm link
```

The sessions run `jorch` themselves, so it must be on the `PATH` of the terminal from which you start them:

```sh
jorch status
```

It answers `no session is open`. This also creates the state folder, `~/.local/state/jorch`: the registry, the worktrees and the reports
live there. `JORCH_STATE_DIR` names another one.

## 3. Prepare a repository

For a first try, make a new one. The example is a greeting that does not know your name yet.

```sh
mkdir greetings
cd greetings
git init -b main
mkdir src test plans
cat > src/greet.mjs <<'END'
export const greet = () => 'Hello';
END
cat > test/greet.test.mjs <<'END'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../src/greet.mjs';

test('it says hello', () => assert.match(greet(), /^Hello/));
END
```

### The project file

`jorch.json`, at the root, says what jorch cannot guess. All its keys but `documents` are required.

```sh
cat > jorch.json <<'END'
{
  "prepare": ["true"],
  "test": {
    "command": ["node", "--test", "--test-reporter=junit"],
    "match": ["test/*.test.mjs"]
  },
  "notCode": ["plans/**", "*.md"],
  "documents": ["plans/*.md", "*.md"]
}
END
```

| Key | Meaning |
| --- | --- |
| `prepare` | the command that makes a fresh checkout ready, `["npm", "ci"]` for example. With nothing to do: `["true"]` |
| `test.command` | the command that runs tests. jorch adds the test files at its end, and reads a JUnit result on its standard output, where each test names its `file` |
| `test.match` | which files are tests |
| `notCode` | which files need no test: documentation, plans |
| `documents` | which files a framing may land on the trunk: documentation and plans |

- The commands are lists of words, run without a shell, on a fresh checkout.
- Any file in neither list is code, and **code that changes without a test is not merged**: the run must change a test, or the criterion of
  the plan must name one.
- Every test file that changed must be named in the result, and one test at least must really run, else the merge is refused as
  `tests-not-run`. That is so for tests registered by a shared helper, for a test file that is a link, and for a name such as `test/[id].test.mjs`.
- `prepare` is killed after 10 minutes; a criterion, and the tests of a merge, after 15.
- List documents only in `documents`, never a pattern that takes scripts or tests: what a framing lands is reviewed, and no test runs.
  Whatever the list, a framing never lands `jorch.json`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` or `.claude/**`.
- A repository that the former version of jorch serves gets this key only once this version is installed: the former one refuses it.
- `*` and `**` do not match a name that starts with a dot. For such files, write the dot: `.gitignore`, `.github/**`.

### The plan

One file, one task. The [plan format](plan-format.md) explains each line.

```sh
cat > plans/greet-by-name.md <<'END'
---
id: greet-by-name
status: ready
size: S
requires:
acceptance: no
publication: no
---

# Greet by name

## Definition of done

- D1: `greet("Ada")` returns "Hello Ada".
- D2: a test covers an empty name, which gives "Hello".

## Task

- role: implement
- scope: ["src/greet.mjs", "test/greet.test.mjs"]
- criterion: ["node", "--test", "test/greet.test.mjs"]

Add the name to the greeting. Today everybody gets the same one, and the users asked for theirs.
END
```

### The trunk

jorch merges into a local branch, the **trunk**, named `dev` unless you say otherwise. It must exist, and be checked out **nowhere**: jorch
moves it without touching any checkout, and one that was on it would go stale. So stay on another branch, here `main`.

```sh
git add .
git commit -m "Start"
git branch dev
```

In a repository of yours, `git worktree list` shows whether a checkout holds the trunk. `git switch --detach` sets it free.

### Trust

Claude Code asks once whether you trust a folder. Answer it in the main checkout; the worktrees of the runs inherit it.

```sh
claude
```

Accept the question, then leave with `/exit`.

## 4. Start the orchestrator

```sh
jorch start . --permission-mode auto
```

It takes a few seconds, then prints for example:

```
S1 is the orchestrator. See it with: tmux -L jorch-1a2b3c4d attach
```

`S1` is the address of the session. Run the `tmux` command to see its window. In it, `Ctrl-b n` goes to the next window, and `Ctrl-b d` leaves
tmux without stopping anything.

The permission mode is the one of Claude Code, for the orchestrator and for the runs that it launches:

| Mode | What happens |
| --- | --- |
| `auto` | Claude Code judges each action by itself. A run can go to its end without you |
| `acceptEdits` | files are edited freely, most commands wait for your approval in the window |
| `manual` | edits and commands wait for your approval |
| `plan` | the session may only read: enough to look around, not for a run |

`bypassPermissions` and `dontAsk` are refused. In `acceptEdits` and `manual`, a run waits in its window until you approve. To be asked less,
commit rules on the trunk, in `.claude/settings.json`, such as `{ "permissions": { "allow": ["Bash(jorch:*)"] } }`.

## 5. Give the go

In the window of the orchestrator, type:

```text
Run plans/greet-by-name.md
```

It asks you a question with two choices. **Give the go** allows this plan, at this exact version of the file, to be launched and then merged
into `dev` once it is green. Only an answer in this dialog counts, in the terminal or by Remote Control: words typed beside it decide nothing,
and what a hook answers in your place is refused.

The orchestrator then launches the run, `S2`, in a new window named `S2 GREET-BY-NAME`.

## 6. Follow the run

You have nothing to do. From any terminal:

```sh
jorch status
```

```
S1 MAIN: active
S2 GREET-BY-NAME: active
  plan greet-by-name: running, 1 of 5 attempts; interactive: no
  in flight: turn running, background 0, files 2, commits 0
  closure: refused: not-reported: S2 has no current report
slots: 1 of 3, held by S2 (greet-by-name)
```

Meanwhile, the run:

1. gives the task to a fresh agent, which commits;
2. has the commit checked by the criterion of the plan, in a clean checkout. Red twice, it asks you what to do;
3. has it reviewed by another fresh agent;
4. asks for the merge. jorch prepares it, runs the tests on the merged result, and only then moves `dev`;
5. files its report, with one piece of evidence for each item of the definition of done.

Look at its window as much as you like, but **what you write there makes the session yours**: it is then `interactive`, and only your answer to
its closure question closes it. Approving an action does not count as writing, as long as you add no words; refusing one does.

## 7. The end

When the report holds, the orchestrator closes the run, and jorch removes its worktree and its branch, which are merged. `jorch status` no longer
shows `S2`, and the work is on the trunk:

```sh
git log --oneline dev
git show dev:src/greet.mjs
```

jorch never pushes. Publishing `dev` stays your act.

## A first talk

A talk is a session to ask and explore. Start it from your own terminal, with a name in capitals, and a need if you have one:

```sh
jorch talk IDEAS "How should greet treat a list of names?"
```

```
S3 is a talk. See it with: tmux -L jorch-1a2b3c4d attach
```

It has its own worktree, lives beside the runs and takes no slot. Talk with it in its window. A choice that it asks you is
a question with two to four answers. A decision that you write in your own words is recorded with those words, and `jorch gate list` shows it.

When you are done, say so. It reports, then asks **Close session S3?**. Answer **Close it**: the orchestrator closes it. Nothing of a talk
reaches the trunk, but an idea that it captures. What it committed, if anything, stays in its worktree and branch. If a decision
changes the project, start a framing.

## A first framing

A framing turns a need into a plan:

```sh
jorch frame GROUPS "greet takes a list of names"
```

Work with it in its window. It writes one plan, has it reviewed by a fresh agent, lands it on `dev`, reports, then asks to be closed. It
lands documents only, by the `documents` of `jorch.json` on the trunk, with no other question. Answer **Close it**, then read the plan:

```sh
jorch status
git ls-tree -r --name-only dev plans
```

To run it, give its file to the orchestrator: `Run plans/<name>.md`. You get the question of the go, as before.

The orchestrator can also start a talk or a framing for you: say in its window what you need. It asks for a go of that need, which starts
one session.

## See what waits: `jorch status`

`jorch status` shows first what waits for you, one line each, with the time since when:

```
waits for you, S4: G5 (closure) waits for your answer since <time>
S1 MAIN: active
S4 GROUPS: reported, waiting since <time>
  interactive: no
  in flight: turn running, background unknown, files 0, commits 0
  closure: refused: gate-open: G5 waits for the human in S4
```

Then comes each open session, with what forbids its closure. `waiting` means that a question or a permission is open in its window.
`no wait` means that nothing can reach an idle session. Below, the slots and the plans that have their go and wait.
`jorch show S4` opens the window of a session in your terminal.

## Requests between sessions

Sessions ask each other for things by themselves. A **request** is something owed: a question, or an act to do. It stays open until the
addressee answers it, its sender takes it back, or it lapses, when what it was about has changed or the addressee is closed. Reading it
closes nothing. `jorch status` shows each open one:

```
request Q1 (question) from greet-by-name (S2) to MAIN: open since <time>
```

`jorch request --list` prints them all, with their texts and answers. A request has 60 minutes: past them it says `overdue`, and the
orchestrator is told. When it was for the orchestrator, you are told: tell it in its window to answer. A choice that only you can make
is still a question in the window of the session that needs it: a request never gives anybody a right.

## Restrict several sessions

Say it once, in the window of any session, in your own words:

```text
Nothing starts tonight
```

The session asks you to confirm it, with your words, whom it applies to (every session, one repository, or named plans), what it blocks
and when it ends. Confirmed, it is an **instruction**. It only adds refusals: it never allows anything.

| Blocks | What jorch then refuses in its scope |
| --- | --- |
| `launch` | every start and resume of a session |
| `integration` | every merge into the trunk, ideas included |
| `all` | both, and the start of a task |
| `push` | nothing: this version does not push, and says so when you confirm |
| `none` | nothing: it is only to be read |

The orchestrator can always be started and resumed, and what you do yourself is never refused: you are reminded. Each session in the
scope gets the words from jorch and acknowledges them. Until it does, jorch refuses its new work, and after 20 minutes tells you. In the
status:

```
instruction I1 (blocks launch, scope all): "Nothing starts tonight"
```

To lift it, say so in any session: you get a question again. It removes the refusals of that instruction, and nothing else.

## Notes and ideas

A **note** is a fact about a plan. Nobody answers it, and it holds nothing back: the run of the plan reads it when it starts, or at its
next command. Sessions write them, and so can you:

```sh
jorch note greet-by-name --file note.txt
```

An **idea** is a need heard in passing, kept for later without analysis. A session captures it, or you do:

```sh
jorch idea "greet in other languages"
```

It adds `docs/ideas/greet-in-other-languages.md` to the trunk, by one commit, without any checkout. Like a merge, it needs a trunk that
is checked out nowhere.

jorch refuses to record a text that looks like it holds a secret, and names the line and the form. It is a guard against a mistake, not
against malice.

## Reopen a session

A closed talk, framing or run can be opened again, at the same address and with its conversation:

```sh
jorch reopen S3
```

A reopened run has no plan any more, and lands nothing. A reopened session closes on your answer only, after a new report.

## The next plan

The orchestrator stays there: give it the next plan file. As no checkout may hold `dev`, add the file from a detached one:

```sh
git switch --detach dev
```

Write the plan, then:

```sh
git add plans
git commit -m "Plan the next change"
git push . HEAD:dev
git switch main
```

`git push .` pushes to your own repository. It moves `dev` only forward: if a run was merged meanwhile it is refused, and nothing is lost. Then
run `git rebase dev` and push again.

To correct a plan that already has its go, commit the new text in the same way. The go was given to the former text, so a new one is needed.

## Several plans at once

Give the orchestrator several plan files. It asks one go for each, and only just after you have written to it. A plan with its go starts as
soon as it can, at any hour: the orchestrator launches it, and jorch starts nothing by itself. A plan without a go never starts.

### Slots

Each live run holds one **slot**, until it is closed. There are 3 by default. To change the number, at any time:

```sh
echo '{ "slots": 2 }' > "${JORCH_STATE_DIR:-$HOME/.local/state/jorch}/config.json"
```

Choose it from three things:

- memory: each run may play your test suite, and jorch one more. Measure one suite;
- fixed ports: if your tests use one, make it free to choose, or keep one slot;
- you: how many conversations can you follow?

Lowered, the number stops no run. A plan that you launch yourself with `jorch launch` goes over it, with a warning.

### Which plans gain

Plans that share no file. Two that do are both launched, and jorch names the files: the second merge may conflict, and its run solves it.
A plan that builds on another one names it in `requires`, and waits until it is done.

Checks and merges are played one at a time, for all runs: the others wait. A merge is also judged with what landed since the branch was
made, so two works that are green alone and red together are refused when one of the tests played shows it.

### What you see

With three runs: three windows, each named after its plan, and the questions of each in its own window. `jorch status` lists every question
that waits for you, the oldest first, then each session, the slots and the queue:

```
slots: 3 of 3, held by S2 (greet-by-name), S3 (farewell), S4 (shout)
plan whisper has its go and waits: no slot is free, 3 taken of 3, by S2 (greet-by-name), S3 (farewell), S4 (shout)
```

A run that is dead, has reported or waits for your answer keeps its slot: its work is not over.

### Stop the queue

Withdraw the go of each plan that waits, from your own terminal: `jorch gate withdraw <plan>`. The runs that work go on. `jorch abandon` ends
one of them.

## When something goes wrong

A refusal is one line, `refused: <code>: <reason>`. What you asked was not done, and the reason says what to do. Some refusals also
record something. For example, `resume` refused with `ceiling` withdraws the go, `close` refused with `closure-needed` tells the session to
ask you, and `integrate` keeps a trace of a request that it refused.

| What you see | What to do |
| --- | --- |
| `not-trusted` | run `claude` once in the main checkout, and accept |
| `instructed` | an instruction of yours forbids it: lift it, or wait for its end. `jorch status` shows it |
| `secret` | take the secret out of the text, or write a placeholder such as `<password>` in its place |
| `trunk-checked-out` | `git switch --detach` in the checkout that it names |
| `prerequisite` | a plan that it `requires` is not done: run that one first |
| a plan does not start | `jorch status` says on its line what it waits for |
| `bad-config` | correct `config.json` of the state folder: the orchestrator launches nothing until then |
| `lease-held` | an orchestrator is already recorded. If its window is gone, or if you want a fresh one, add `--replace` to `jorch start` |
| `start-failed` | the agent ended before it was ready. The reason gives its exit code and the last lines of its window. When its command was missing, as during an update, jorch has already waited 10 seconds, and no attempt of the go is used: try again |
| the machine has restarted | start the orchestrator again with `--replace`. It finds the sessions `interrupted`, and resumes them with their files |
| `waiting` in `jorch status` | a question is open in the window of that session |
| the orchestrator says that a turn ended on an error | go to the window of the run and type `go on` |
| a run whose work is merged cannot be closed, even after a resume | `jorch abandon S2`. Its plan stays done, its worktree is kept |
| a report `blocked` because the plan is wrong | `jorch abandon S2`, correct the plan on the trunk, give a new go |
| you changed your mind | `jorch gate withdraw greet-by-name`: nothing more is started or merged. For the go of a need, `jorch gate withdraw G<n>` |

`jorch start`, `jorch talk`, `jorch frame`, `jorch gate withdraw`, `jorch reopen` and `jorch abandon` are yours: run them in a terminal of your
own. jorch refuses them to a session, except to carry out what you have decided in a question.

An abandoned run keeps its worktree and its branch, since its work is merged nowhere. `jorch abandon` prints the path. Once you no longer
need them:

```sh
git worktree remove --force <path>
git branch -D S2
```

`jorch export` prints the whole registry as text, history included: see [events and notices](events-and-notices.md).

## What this version refuses

- a plan of more than one task, with an acceptance or a publication;
- a second orchestrator;
- anything landed by a talk, and code or rules landed by a framing;
- a machine without a systemd user manager, and any agent other than Claude Code;
- a push, a merge request, a release: do them yourself;
- a merge without a green criterion and a fresh review of that very commit, and, for code, tests that really ran. A change of documentation
  only, or one that only deletes tests, is merged with no test run;
- a handover: when the orchestrator has used up its context, start a fresh one with `--replace`. A run that has used up its own
  reports `blocked`.
