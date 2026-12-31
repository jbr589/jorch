# Getting started

From an empty machine to a first change merged by an agent, on a tiny example. You need to know git and [Claude
Code](https://code.claude.com/docs/en/overview), nothing else.

Four words are enough to begin:

- a **session** is one conversation of Claude Code, in a window of its own;
- a **plan** is a file that describes one piece of work;
- a **run** is a session that does the work of one plan, in its own copy of the code;
- the **orchestrator** is a session that looks after the others: it tells you which plans could start, launches the run of those that you
  allow, reads what the run reports and closes it.

The other words are explained when they come. Each one also has its page in the [concepts](concepts/README.md).

**What will it cost, and how long will it take?** Two sessions work in this example, plus the agents that they start. On 24 December 2026, on
a new machine, it took 2 minutes from the go to the end and cost 0.74 $ at API prices: 0.27 $ for the orchestrator, and 0.47 $ for the run
and its agents. This is about the smallest change there is. One small real change, two days before, took 15 minutes and cost 2.33 $. The two
sessions of the example ran on the model that Claude Code took by default there, Opus 5.6. The agent that wrote the change ran on
Sonnet, the one that reviewed it on Opus.

With a subscription, it counts in your usage instead. Once a session is closed, jorch says [what it has cost](#what-it-takes-estimate-and-cost).
While it lives, `/usage`, typed in its window, shows its own; a run in which you type may then wait for your answer to close, unless
a [standing yes](#close-finished-talks-and-framings) covers it. A session that
waits costs nothing, but for one short turn a day.

## 1. What the machine needs

| Needed | Check | Why |
| --- | --- | --- |
| Linux with a systemd user manager, WSL2 included | `systemctl --user show --property=Version` prints a version | it is what stops a session with everything it started |
| tmux 3.2 or later | `tmux -V` | each session runs in a tmux window |
| `setpriv`, of util-linux | `setpriv --version` | when jorch is stopped, the git command that it runs stops with it |
| Node 24.15 or later | `node --version` | jorch is written for it |
| git 2.38 or later, with your name and e-mail set | `git --version`, `git config user.name`, `git config user.email` | the merge is prepared without touching a checkout |
| Claude Code, logged in or with an API key | `claude --version`, which does not say whether you are logged in | it is the agent |

- **The [limits of memory](#the-memory-of-the-sessions)** need systemd 253 or later, and its user manager must have the memory
  controller. Without, sessions start all the same, with no limit, and one `warning:` line says so.
- **git, tmux or curl missing**: on Ubuntu or Debian, `sudo apt update && sudo apt install curl git tmux`. The installers of Claude Code and
  nvm, below, use `curl`.
- **git too old**, as on Ubuntu 22.04: `sudo apt install software-properties-common`, then `sudo add-apt-repository ppa:git-core/ppa`, then
  `sudo apt install git`.
- **No name or e-mail in git**: `git config --global user.name "Your Name"` and `git config --global user.email you@example.com`.
- **No Claude Code**: [install it](https://code.claude.com/docs/en/setup), and do what its installer says at the end about your `PATH`. No
  need to log in if an API key is to pay.
- **Node missing or too old**, as in most distributions: install [nvm](https://github.com/nvm-sh/nvm), open a new terminal, then
  `nvm install 24`. If nvm already has another default, run `nvm alias default 24` too: the command `jorch` belongs to the Node that installs
  it.
- **Claude Code newer than 2.1.358**, the last version tested: go on, and [say so](https://github.com/jbr589/jorch/issues) if something
  breaks. `jorch start` says it too, on the error stream, then goes on: `warning: Claude Code <installed> is newer than <tested>, the last
  version tested`.
- **No systemd answer in WSL2**: [turn it on](https://learn.microsoft.com/en-us/windows/wsl/systemd). In a shell opened by `su` or
  `docker exec`, it does not answer either: log in as that user instead.

There is no fallback: without systemd or tmux, jorch refuses to start a session.

## 2. Install jorch

Already done from the README? Go on with [Who pays](#who-pays). jorch is not on npm. Take the version `v0.3.0` from its repository, then
link the command:

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/jbr589/jorch.git
cd jorch
npm link
```

git says that you are in a `detached HEAD` state, and may warn that the tag `is not a commit!`: this is normal with a tag. Keep this folder: the command runs from it. Then, from any
folder:

```sh
jorch version
jorch status
```

The first prints `jorch 0.3.0` and the number of its **schema**, the format of its database. The second answers `no session is open`. It
also creates the **state folder**, `~/.local/state/jorch`, where jorch keeps its database, called the **registry**, and the working copies
of the sessions. To put it elsewhere, set `JORCH_STATE_DIR` in every terminal where you use jorch. If you set `XDG_STATE_HOME`, it is the
folder `jorch` in there. This guide always writes the usual place.

`npm link` also installs `jorch-heavy`, for the commands that [take turns](#heavy-commands-take-turns), and `jorch-mutate`, for
[mutations](#mutations-several-at-once).

### If `npm link` is refused

`EACCES` means that the global folder of npm belongs to root. No need for `sudo`: make the links yourself, from the folder of jorch.

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/src/cli.mjs" ~/.local/bin/jorch
ln -s "$PWD/src/heavy-cli.mjs" ~/.local/bin/jorch-heavy
ln -s "$PWD/src/mutate-cli.mjs" ~/.local/bin/jorch-mutate
```

Then open a new terminal. If `jorch` is still not found there, add `export PATH="$HOME/.local/bin:$PATH"` at the end of `~/.bashrc`, and
open another one. The sessions run `jorch` themselves, with the `PATH` of the terminal from which you start them.

### Who pays

Your sessions are paid as Claude Code is set up on your machine, by your subscription for example. If that is what you want, there is
nothing to do. Above [a ceiling of the day](#the-ceiling-of-the-day) of your subscription, jorch asks you before it launches a plan;
it sets no other limit: you answer for your use.

To pay with an API key instead, or if Claude Code was never logged in here, do steps 1 to 3 of [Pay with an API key](#pay-with-an-api-key)
now, then come back here. The key changes two commands of this guide, `claude` and `jorch start`: each place gives both forms.

**The sessions do not get the variables of your terminal**, but for a few such as `PATH`, `HOME` and `LANG`:

- a key that is only in the `ANTHROPIC_API_KEY` of your terminal does not count. One set under `env` in `~/.claude/settings.json` does
  reach them: see [What to know about the key](#what-to-know-about-the-key);
- write a proxy or a certificate, `HTTPS_PROXY` or `NODE_EXTRA_CA_CERTS`, under `env` in `~/.claude/settings.json`;
- `CLAUDE_CONFIG_DIR` is not supported: the sessions use `~/.claude`. If you set it, log in and answer the question of the next part with
  `env -u CLAUDE_CONFIG_DIR claude`.

## 3. Prepare a repository

For a first try, make a new one. [Your own project](#your-own-project) comes after. The example is a greeting that does not know your name
yet.

```sh
mkdir ~/greetings
cd ~/greetings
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

`jorch.json`, at the root, says what jorch cannot guess. All its keys but `documents`, [`texts`](#your-own-project) and [`suite`](#your-own-project)
are required.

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

It names the command that makes a fresh copy ready (`prepare`, here nothing to do), the command that runs the tests, which files are tests,
which are not code, and which documents a session may write. [Your own project](#your-own-project) explains each key.

### The plan

One file, one task. The **definition of done** says what must be true at the end, `scope` which files may change, and the text under the
task is what the agent reads. The `criterion` is the command that proves that the work is done: jorch runs it itself, and believes its exit
code, not the agent. Leave the other lines as they are for now: the [plan format](plan-format.md) explains each one, and
`acceptance: yes` lets you [try the work before it is merged](#try-the-work-before-it-is-merged).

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

jorch merges into a local branch, the **trunk**, named `dev` unless you give another one with `--trunk` at the start. It must exist, and be
checked out **nowhere**: jorch moves it without touching any checkout, and one that was on it would go stale. So stay on another branch,
here `main`.

```sh
git add .
git commit -m "Start"
git branch dev
```

### Trust

Claude Code asks once whether you trust this repository, even if you trust the folder above it. Answer it here, in the repository. The
working copies of the sessions are linked to it, and inherit your answer, wherever they are. Run **one** of these two commands.

If Claude Code is logged in on this machine, even when a key is to pay:

```sh
claude
```

If it was never logged in, with the file made in step 3 of [Pay with an API key](#pay-with-an-api-key):

```sh
claude --settings ~/.config/jorch/key-settings.json
```

The first time, it asks for a theme and shows security notes. Then comes the question, `Trust this folder?`. The choice shown first is to
leave: choose `Yes, I trust this folder`, then type `/exit`. If the question does not come, you have answered it already.

## 4. Start the orchestrator

Run **one** of these two commands. If your sessions are paid as Claude Code is set up:

```sh
jorch start . --permission-mode auto
```

If the key of [Pay with an API key](#pay-with-an-api-key) pays:

```sh
jorch start . --permission-mode auto --api-key-file ~/.config/jorch/api-key
```

It takes a few seconds, then prints for example:

```
S1 is the orchestrator. See it with: tmux -L jorch-1a2b3c4d attach
```

With a key, a second line says that this key pays from now on, and that the agents can read its file.

Typed in a terminal, the command then takes you to the window of the session, and you read this text again once you leave it: press
`Ctrl-b`, release, then press `d`, which stops nothing. `jorch resume`, `jorch reopen`, `jorch talk` and `jorch frame` do the same. From a
terminal that is inside the tmux of jorch, they only change the tab, and nothing is nested. A command that is piped, or run by a script,
shows no window, and nor does one that a session runs, or `jorch launch`. When the window cannot be shown, what you asked is done all the
same, and a `warning:` line gives the `jorch show` command to run.

`S1` is the **address** of the session: the first one is `S1`, the next one `S2`, and no address is used twice. To see its window again, run
the `tmux` command that you got, or `jorch show S1` from any terminal. Keep a second terminal open for the other commands of this guide.

At the top, a bar shows one tab for each session, the orchestrator first. `▶` and a white background mark the tab that you look at. Among
the others, `◆` marks an orchestrator, in violet text, and the other tabs have grey text. A tab that waits for you, and that you do not look
at, has an orange background with black bold text, beside its `?`. Between its address and its name, each tab of a session that is no
orchestrator says what its session is, `R` for a run, `F` for a framing or `T` for a talk, as in `S4 F GROUPS`.

A tab is 31 characters wide as long as two lines hold them all. With more, all the tabs get narrower, down to 20, and cut a long name sooner,
with `…`. When even that is not enough, the end of the second line says how many are not shown, such as `+3`; when one of these waits for
you, it says `? +3`, on an orange background. The tab that you look at may be one of them.

Before the address of each tab, one sign says where its session stands:

| Sign | Its session | When |
| --- | --- | --- |
| `●` then `○`, a second each | works | a turn runs or the session is starting; or something that it has left in the background is still at work, such as a command or an agent; or it is a run between two turns, which goes on without you; or a request that it has sent is still open |
| `?` | waits for you | a question or a permission is open in its window, or a trial waits for you; or its last turn ended on an error, or you stopped it; or it has reported `blocked` or `question`; or you have written there since its `done` report, or jorch cannot tell who has; or it is a talk, a framing or a reopened run that has ended its turn |
| `✓` | has finished | it has reported `done`; or it is an orchestrator that has ended its turn and asks nothing; or it has handed its job over |

Where several of these hold at once, the first of this list wins: it has handed its job over (`✓`); a question or a permission is open
(`?`); a turn runs or it is starting (`●`, `○`); its last turn ended on an error or was stopped (`?`); something in its background is still
at work (`●`, `○`); then its report, or what an idle session is. A tab that has just opened has no sign for a moment.

An orchestrator that has **announced** a go or a closure in its message and ended its turn shows `✓`: an announcement waits for your
words, but no question is open. `jorch status` lists it.

The signs follow within about two seconds. They are written by the `jorch wait` that each session runs in the background, so they can be
late:

- up to a minute, when tmux has just failed to answer, or when two `jorch wait` wrote the same tab at the same instant;
- up to 30 seconds, while a `jorch wait` closes a handover that was given up;
- for as long as no session that is open runs a `jorch wait`;
- a window that you have renamed keeps its last sign.

A turn that gives no sign of life for two hours shows as if it were over. A tmux server of jorch that was running before an update gets
the new bar and its signs when the next session opens.

- **To change tabs**, click on one, or turn the wheel on the bar. With the keyboard, press `Ctrl-b`, release, then press `n` for the next
  one, `p` for the previous one, or `w` for a list.
- **To leave**, press `Ctrl-b`, release, then press `d`. Every session goes on, and the same command brings you back. Do not type `/exit` to
  leave: it stops the session of that tab.
- **To copy text**, select it with the mouse: it goes to the clipboard of your terminal, if your terminal lets a program write there
  (OSC 52), which not every one does. So a program that runs in the window on screen can replace what your clipboard holds.

If you were in another tmux already, press `Ctrl-b` twice instead of once. From a terminal that is inside the tmux of jorch, `jorch show`
changes the tab and attaches nothing: once is enough.

The orchestrator starts to work by itself: it reads its instructions, looks at what is open, then says in one message which plans
are ready to run, in what order and why: here, `greet-by-name`. When no plan is ready, it asks what you need. It starts nothing
without your go.

The **permission mode**, required, is the one of Claude Code. It says what an agent may do without asking you, in the orchestrator and in
the sessions started after it:

| Mode | What happens |
| --- | --- |
| `auto` | Claude Code judges each action by itself. A run can go to its end without you. Where [this mode is not available](https://code.claude.com/docs/en/permission-modes), Claude Code starts in `manual` instead |
| `acceptEdits` | files are edited freely, most commands wait for your approval in the window |
| `manual` | edits and commands wait for your approval |
| `plan` | the session may only read: enough to look around, not for a run |

`bypassPermissions` and `dontAsk` are refused. In `acceptEdits` and `manual`, a run waits in its window until you approve. To be asked less,
commit rules in `.claude/settings.json`, such as `{ "permissions": { "allow": ["Bash(jorch:*)"] } }`. The runs read those [of the
trunk](#the-next-plan), the orchestrator those of the branch that you are on.

## 5. Give the go

Nothing starts without your **go**, your yes to one plan. A go allows this plan, at this exact version of the file, to be launched and
then merged into `dev` once it is green.

The orchestrator has **announced** the plan in its message. It gave it a number, such as `G1`, a name and a level, and said what a bare
`yes` starts, for example:

```
Ready: G1 greet-by-name (implement, tier standard, no estimate). Trial: none. "Yes" starts it.
```

`Trial:` says when you [try the work](#try-the-work-before-it-is-merged): before the merge, after it or not at all. When that
differs from the go already in force, or when an earlier go of this plan asked for a trial before the merge and this one does not,
your `yes` counts only if the message said it, and you cannot give that go by the plan's name alone.

`jorch` has noted the version of the file that this announcement is about. Nothing shows as a dialog, and nothing starts by itself. To give
the go, type in the window of the orchestrator:

```text
yes
```

It then launches the run in the same turn, and says in one line what starts and that you may stop it. Write it as you like: `yes to both`,
`go greet-by-name`. The orchestrator says which plans your words are about. `jorch` checks the rest: that you typed them in that window,
after the announcement, and that the plan has not changed. It keeps your whole message with the go: `jorch gate list` shows it.

**Your words are what you type.** A text that you paste, a line that begins with `>`, a comment `<!-- ... -->` and, in a line that holds
` -> `, what is before the last arrow hold no words of yours: this goes for a go, a closure, a decision and an instruction. Claude Code
does not mark a short paste, which `jorch` takes as typed.

**A no brings the question back.** When what you typed in the message holds a word of refusal, such as `no`, `not`, `wait`, `pas` or
`plus tard`, wherever it is, `jorch` takes no written yes from it, for a go or a closure. So `yes for G1, not for G2` goes by the
questions. Only a closure still takes it when the orchestrator names what stays open, as for `yes, but not S4`. In a line with ` -> `, the
word is looked for after the first arrow. This stops a mistake, and does not understand a sentence: see [coverage](coverage.md#known-limits).

You can also give the go **by the name of the plan**, announced or not:

```text
I give you the go for greet-by-name
```

The name is the `id` of its file, written whole, with its repository if several have it: `web:greet-by-name`. A file or a title is no name.
The go then holds at the level written in the plan, which the orchestrator says. It is refused when the plan has changed since you wrote, or
when this go was already asked, answered or withdrawn since that message, or when its trial would come at another moment than
before.

**The question** shows instead when your words are not enough: you say `go` and nothing was announced, you give a file and no name, your
words can be read two ways, you say "yes, but" about the plan, you want another level, or `jorch` refuses the written go. The orchestrator
asks it at once, in the dialog where Claude Code asks its own:

- **Give the go** allows this plan, as above;
- **Not now** starts nothing, and takes back a go that this plan already had;
- `Type something else`, which Claude Code adds to every question, decides nothing: the question stays open. The orchestrator answers
  you in text, without the dialog and without a reminder, and you talk. It asks again once that is settled, unless your written yes is
  enough.

Answer this question in its dialog, in the terminal or by Remote Control: words typed beside it decide nothing. Only a go and
[a closure](#close-finished-talks-and-framings) can be written. An answer that a hook gives in your place is refused. When Claude Code
does not say who answered, the answer is counted, and `jorch status` tells you that nothing proves it is yours.

The other questions of jorch, such as the acceptance of a result, are the same: words bring a talk in text, not the dialog again, and the
session asks once more when the talk is settled, since only an answer counts. A **choice** that a session has worded itself is
different: your words can settle it. The session records them, goes on, and does not ask again, unless its yes opens an act, such as a
commit to deliver or a merge on a forge. With no answer at all, a question is asked once more.

Several questions that wait, and do not depend on each other, may come together in one dialog, four at most: each answer counts on its
own.

The announcement and the question also say who writes the work, at which [level](#the-level-of-a-plan), and what
[estimate](#what-it-takes-estimate-and-cost) the plan has. A plan with 10 points or more in its definition of done is large. The
announcement says it beside the estimate, as `large, 12 points`, and the question after the `Trial:` line:

```
Large plan: 12 points in its definition of done. From 10 on, it may be better cut into several plans.
```

Nothing is refused. One kind of plan is apart: a [brief](#a-small-task) has its go by its question only,
neither announced nor given by its name.

The orchestrator then launches the run, `S2`, in a new window named `S2 GREET-BY-NAME`. What jorch tells a session shows in its window under
`Stop hook feedback`: it is not an error, and you have nothing to do. Nor is a grey text in the input line, a suggestion of Claude Code that
is not sent.

## 6. Follow the run

You have nothing to do, unless it asks you something. jorch sends no notification: look from time to time, from any terminal. This first plan
may be over in a minute or two: to see the run at work, look at once.

```sh
jorch status
```

```
S1 JORCH: active
  context: 24310
S2 run GREET-BY-NAME: active
  context: 31250; plan greet-by-name: running, 1 of 5 attempts, launched 1 min ago; interactive: no
  in flight: turn running, background unknown, files 2, commits 0
  closure: refused: not-reported: S2 has no current report
slots: 1 of 3, held by S2 (greet-by-name)
```

When a key pays, each session also says `paid by a key`. What waits for you comes first, when there is something. A question that is open,
for example, takes two lines there: one for its number, such as `G2`, and one for `AskUserQuestion`, its dialog. The lines under `S2` say:

- how full its conversation is, in tokens (`context`): see [When a conversation is full](#when-a-conversation-is-full);
- where its plan is, how long ago it was launched, and its estimate when it has one. An **attempt** is one start of the session: this one may be started again four times, after a crash for example;
- what is not finished yet (`in flight`). `turn over` with `background 1` is work too: the run waits for an agent, a check or a merge that it
  has started. `background unknown` is normal until the first turn of the session ends;
- why it cannot be closed now. `refused` is normal here: it has not reported yet. After the report, this line may name a command,
  `jorch ack S2` or `jorch close S2`: it is for the orchestrator, which runs it by itself. With a [yes given
  ahead](#close-finished-talks-and-framings), it may say what the orchestrator does next, such as `nothing now, jorch tells you once S2 is held back no more`,
  then why. When it says `the human`, it is your turn: a
  question to answer in the window of `S2` or, as a last resort, `jorch abandon S2`.

A **slot** is the place that a run takes: [three at a time](#slots), unless you say otherwise.

Meanwhile, the run:

1. gives the task to a fresh agent, which commits;
2. has the commit checked by the criterion of the plan, in a clean checkout. Red twice, it asks you what to do;
3. has it reviewed by another fresh agent;
4. if the plan says `acceptance: yes`, which this one does not, [has you try it](#try-the-work-before-it-is-merged), then asks you;
5. asks jorch for the merge. jorch prepares it, runs the tests of the change on the merged result, and only then moves `dev`.
   It then says which tests it has played, such as `tests: 1 ran in 1 file: test/greet.test.mjs.`, and whether it played the
   criterion again;
6. files its **report**, with one piece of evidence for each item of the definition of done.

**A red check names its failed tests**, when it finds them in the output, then shows the end of it and the path of a file that
holds it whole. So does a merge that is refused because the criterion, or the [`suite`](#your-own-project), is red. In all that
jorch keeps or shows of the output of a command of your project, a line that looks like it holds a secret is replaced by the name of
its form, and so is each line of a private key. jorch knows a few forms only.

**After a second review with a serious finding**, critical or major, the run corrects nothing and asks you in its window what to do,
and again after each later review that holds one. The question says what each finding would do to a user. A framing does the same
with the reviews of its plan.

- **Go on**: it has the findings fixed, then reviewed again.
- **Deliver as it is**: what was reviewed is merged with its findings, which the report lists. A plan with `acceptance: yes` still
  has you try it first. Your yes covers that commit and those findings: after a new commit, a serious finding asks again, even
  one that you knew.
- **Cut the plan**: a run merges nothing, keeps its branch and reports `blocked`, with the cut that it proposes. End it with
  `jorch abandon <session>`, then have the cut [framed](#a-first-framing). A framing cuts its plan into several.

Until you answer, the run waits.

jorch holds the merge itself, of a run as of a framing: as long as the review of what is to be merged holds a critical or major
finding, `jorch integrate` is refused with `serious-findings`, unless you have said yes to deliver it. Minor findings hold
nothing: they do not make a report an `ANOMALY`, which the orchestrator has to read before the closure, and it is shown their
verdicts. Where jorch says `ANOMALY` or `not-acknowledged` to a session, it says why. A review whose `Verdict:` line does not count
the lines that begin with a grade is refused too (`not-reviewed`).

Look at its window as much as you like, but **what you write there makes the session yours**: it is then `interactive`, and only your answer
to its closure question closes it, or a [yes given ahead](#close-finished-talks-and-framings), which covers what you wrote before
its report. To keep it open whatever it reports, tell the orchestrator `leave S2 open`. Approving an action does not count as writing, as long as you add no words; refusing one does.

## 7. The end

When the report holds, the orchestrator closes a run in which you have not written, and that you have not said to keep open, without a question, and says so in its window, with the line
[`used:`](#what-it-takes-estimate-and-cost). jorch removes the worktree and the
branch of the run, which are merged. The window of `S2` closes too, and `jorch status` no longer shows it. This can take a minute after the
report: a closure asked before the run has quite ended its turn is refused, and the orchestrator tries again by itself.

The work is on the trunk. In a terminal of your own, not in the window of a session:

```sh
cd ~/greetings
git log --oneline dev
git show dev:src/greet.mjs
```

jorch pushes nothing unless you [set it up](#the-push-of-the-trunk), and leaves your other branches alone. To take the work into the branch that you are on:

```sh
git merge dev
```

The orchestrator stays open and waits for the next plan. You can leave its window: the sessions live in tmux, not in your terminal. But on
WSL2, Windows may stop the whole machine once its last terminal is closed, and a server may stop your sessions when you log out. Nothing is
lost then: see [the machine has restarted](#when-something-goes-wrong).

To stop the orchestrator, type `/exit` in its window. `jorch resume` brings it back, with its conversation, and takes you to it. You need
no address: it is the session that holds the job. While it runs, the same command starts nothing and takes you to its window.

### Temporary files

Each session has a temporary folder of its own, `jorch-<id>/<address>` in that of the machine: `/tmp/jorch-1a2b3c4d/S2` for
example. Only you can read it. Its agents are told to write there, by `$TMPDIR`, and Claude Code puts its own temporary files
there too. A resume finds what was left. Once the session is closed, whatever the way, jorch stops its processes, then removes the
folder: on many machines `/tmp` is in memory. A file that you want to keep goes in `$JORCH_OUT`, the folder of the session in the
state folder, which stays.

What a command writes elsewhere in `/tmp` is not removed. A session started by an earlier version gets its folder at its next
resume. A folder that cannot be made or removed gives one `warning:` line, and the session starts or is closed all the same. When a
command is killed before the removal, the next closure or start does it. jorch looks for the folder under the `TMPDIR` of whoever
closes: started and closed from terminals that set another `TMPDIR`, a folder stays.

### Closed conversations leave the lists

When jorch closes a session, it marks its conversation as archived, so that it leaves the lists of `claude --resume` and of Claude
Desktop. No file is moved. In `claude --resume`, `Ctrl+S` shows the archived ones and `Ctrl+E` brings one back; in Desktop,
"Unarchive" does. Claude Code hides them only where its list offers `Ctrl+E`. One that you bring back stays in the lists until the
next closure of its session, or `jorch close <address>`, which also archives a session closed before this version. On a session
already closed, it also repairs one whose conversation begins with a notice of Claude Code, which an earlier version left in the
lists: it archives it, and reads [its cost](#what-it-takes-estimate-and-cost).

What stays in the lists: a conversation that you began with `/clear` in the window of a session, which you archive yourself with
`Ctrl+E`; and maybe one that you opened there with `/resume`. jorch never marks a conversation of yours. One of another session of jorch
is marked by the closure of the session that began it only: if that one is closed already, run `jorch close` on it again.
[Reopening](#reopen-a-session) a session brings back its last conversation only. To
[read one](#read-a-closed-session), bring nothing back.

## A first talk

A **talk** is a session to ask and explore. Start it from your own terminal, in any folder, with a name in capitals, and a need if you have
one. It opens on your repository. With [several](#a-second-repository), start it in the folder of one, or add `--repo <name>`:

```sh
jorch talk IDEAS "How should greet treat a list of names?"
```

```
S3 is a talk. See it with: tmux -L jorch-1a2b3c4d attach
```

It has its own working copy, and lives beside the runs. From a terminal, the command takes you to its window: talk with it there. A choice
that it asks you is a question with two to four answers. jorch records each question under a number, `G1`, `G2` and so on, and calls it a
**gate**. A decision that you write in your own words is recorded with those words. `jorch gate list` shows them all.

You may answer a choice in your own words, with `Type something else`: the session leaves the dialog and talks with you, and no reminder
comes. Once your words settle the matter, it records them and the question is over. Several questions that wait may come in one dialog.

When you are done, say so. It reports, says where to close it, and ends its turn. The orchestrator then tells you, in its own window,
[which finished sessions it can close](#close-finished-talks-and-framings). Without an orchestrator, close it yourself with
`jorch close S3`. Of its work, only what you [accept](#land-what-a-talk-has-made) reaches the trunk, beside the
[ideas](#notes-and-ideas) that it captures. What it wrote and did not merge, if anything, is kept in its working copy. A need that is
not made there goes through [a framing](#a-first-framing) or, when it is small, through [a small task](#a-small-task) of the
orchestrator.

### Land what a talk has made

A talk often makes things: a model, a picture, a sketch of a screen, a small piece of code. When you want one of them kept, say so. The
talk commits it, and takes out of its commits what you have refused. When code changes, it writes the test, or names the one that covers
the work, and has a fresh agent review the whole change. Then it asks you, once:

```
Merge the work of S3 into dev? Commit 73bf3aedd696. Nothing is merged yet.
Files: 3, of which code: src/greet.mjs, test/greet.test.mjs; others: README.md.
Review: no critical or major finding, 1 minor.
Tests: test/greet.test.mjs.
Then dev stays on this machine: jorch does not push this repository. To have it do so: docs/getting-started.md, "The push of the trunk"
```

Below, after an empty line, the talk says what you accept. The last line says where the trunk goes from there. The answers are:

- **Merge it**: the talk runs `jorch integrate`, which merges that very commit, and tells you whether it leaves.
- **Not as it is**: nothing is merged. Say what is missing.

Your yes holds for one commit. A new commit asks for another one, and so does a talk closed then reopened. The talk goes on after a
landing, and may land again. After its report, it lands only once you have written in its window.

When you no longer want the work, say so in words, in the place of an answer: the question then ends with the `done` report of the talk.
So does one whose commit the talk has taken out. A question closed without an answer stays, and the talk cannot be closed (`gate-open`):
write in its window, and it asks you again.

What is code is what no pattern of `notCode` matches in [the project file](#the-project-file). The rest, such as pictures, models or
texts, needs no review and no test: it lands on your yes alone, and the question says so. So `notCode` also means "no review in a
talk". jorch cannot tell a script that only draws a picture from other code: to have one land without a review, add its folder to
`notCode` by a plan, and its files need no test either. A list written for tests alone may hold programs too: they then land on your yes
alone, and the question names them among the other files, so read it.

The question shows only once the merge would take that commit. When something is in the way, the talk settles it first:

| Code | What is in the way |
| --- | --- |
| `reported` | the talk has reported, and you have not written in its window since |
| `dirty-worktree` | files are not committed |
| `nothing-to-merge`, `already-merged` | the branch holds nothing that the trunk lacks |
| `trunk-checked-out` | the trunk is checked out somewhere |
| `merge-conflict` | what others have merged meanwhile conflicts |
| `no-tests` | code changes without a test, or a test that it names does not exist |
| `not-reviewed`, `serious-findings` | code changes without a review of this very commit, or the review holds a critical or major finding that you have not said to deliver |
| `rules-file`, `plan-held`, `plan-in-talk` | it would change `jorch.json` or the rules of the sessions, or a plan or a brief: a talk never lands these |
| `not-accepted` | at the merge only: you have not said yes to this commit |

After your yes, the merge can still be refused: a red test, `suite` or `texts`, a secret, a conflict born meanwhile. Once corrected, the
commit is another one, and you are asked again.

### A talk with Chrome

A talk, or a framing, can act in your browser with [Claude in Chrome](https://code.claude.com/docs/en/chrome), when you ask it at its start:

```sh
jorch talk LOOK --chrome "see why the signup page fails"
```

It needs Chrome open with the extension, signed in, and a login of Claude Code by subscription: when an API key pays for the session, the
option is refused. Run `claude --chrome` once by hand first: at its first start with Chrome, Claude Code shows a dialog, which could make
the start by jorch fail.

The session acts in your real browser, with the accounts signed in there. In the mode `auto`, most of these actions ask nothing: add
`--permission-mode manual` if you want to be asked.

Every other session starts without Chrome, whatever `/chrome` says. The option is chosen at the start and kept by a resume and a
reopening: an open session does not get Chrome later, so open another one. You can also ask the orchestrator for one: its go says
`Claude in Chrome`.

## Close finished talks and framings

A talk or a framing that has reported `done` can be closed. It asks nothing more, so closing it costs nothing.

**Not to be asked**, give one standing yes: tell the orchestrator `close the finished ones yourself`. It stands until you take it
back, through every handover; add an end if you want one, as in `until 8 tomorrow`. It covers talks, framings, former
orchestrators and runs, reopened or not, those in which you have written too: each one that has reported `done`, with all its work on
the trunk, and nothing written there since that report. This is [the yes given ahead](#a-night-of-handovers). A talk then closes
soon after its last report, while you may still be reading it: its conversation is kept, and `jorch reopen <address>` brings it
back.

Without it, the orchestrator says
all of them in one message, whatever runs, with what each one did and left open:

```
G5: S3 MAIN-IDEAS is done, S4 GROUPS has framed its plan. "Yes" closes both.
```

Type `yes` in its window: each one closes, without a word from it, and no question shows. What it did not merge is kept in its
working copy. You can also write:

- `yes, but not S4`: S4 stays open;
- `no`, or `leave S4 open`: nothing closes, or S4 does not, and you are not asked about it again before a new report;
- `close S3`: that one closes, announced or not.

When your words are not enough, the orchestrator asks a question instead: **Close them** or **Keep them open**.

Your yes does not close a session in which you have written since its report. Write there if you want it to go on: it answers, and
reports again when you are done. You can also close one yourself, from a terminal, with `jorch close S3`.

## A first framing

A **framing** is a session that turns a need into a plan, or several, with you:

```sh
jorch frame GROUPS "greet welcomes a group of people"
```

From a terminal, the command takes you to its window: work with it there. Before it writes anything, it says in one line how large the need
is:

- **small**: one result, no choice of design left to you, a few files. It asks whether a brief is enough, as for [a small
  task](#a-small-task), or whether you want a plan all the same. It cannot add a brief to the trunk itself: it writes its text, checks it
  with `jorch brief --check`, and reports `blocked`, and the orchestrator adds it;
- **medium**: one plan. This one is medium, since how a group is welcomed is yours to choose;
- **large**: 10 points or more in the definition of done. It proposes to cut it into several plans, each with a result that can be
  merged alone, or to write one plan all the same.

Then it writes the plan, or the plans, has them reviewed by a fresh agent, merges them into `dev`, then reports. It
merges without asking you, since a plan is only a text: nothing runs before your go. It can merge documents only, those that `documents` of
`jorch.json` lists, and no ready plan that jorch could not run. Close it, as a talk, find the name of the plan, then read it with `git show dev:plans/<name>.md`:

```sh
git ls-tree -r --name-only dev plans
```

The file is on `dev`, not in your folder, and that is where jorch reads every plan. To run it, answer the announcement of the orchestrator,
or write `I give you the go for <id>` in its window, with the `id` of the plan, as [for the first one](#5-give-the-go).

The orchestrator can also start a talk or a framing for you: say in its window what you need. It announces or asks a go of that need, which
starts one session. It gives that session a short name, such as `READ-CI`, that the question or the announcement says. A `yes` to an
announced need still goes by its number, or `yes` alone, not by this name.

## A small task

Some changes are too small for a framing: one result, no choice of design left to you, a few files. Say it to the orchestrator in a
sentence, in its window:

```text
greet should trim the spaces around the name
```

The orchestrator does not read your code: a fresh agent looks, and you may be asked one question. Then it writes a **brief**, a plan of one
task and about fifteen lines, and `jorch brief` adds it to the trunk in `docs/briefs/`, by one commit, without touching your checkout:

```
docs/briefs/trim-the-name.md is on dev of <repository>, commit <commit>
Next: jorch gate ask go docs/briefs/trim-the-name.md
```

When the change is not small, it says why and proposes a [framing](#a-first-framing). You decide: ask for the brief all the same, and it
writes it. A framing that finds its need small, and that you ask for a brief, writes the brief itself: the orchestrator adds it without
reading your code.

Nobody but you has read the brief, so its go is a question that shows the whole file, and only this question gives it: a brief is never
announced, and its name gives no go. It shows as soon as the brief is there, or, for the brief of a framing, when you next write in the
window of the orchestrator. It begins like this, then goes on with the file:

```
Give the go to plan trim-the-name (docs/briefs/trim-the-name.md, revision c863957a5f5b)?
Writes the work: implement, tier standard (sonnet today), usual effort.
Estimate: 10 min, 1 $.
Trial: none.

---
id: trim-the-name
status: ready
```

**Not now** starts nothing, and the brief leaves the [ready plans](#see-what-waits-jorch-status) until its text changes.

After your yes it runs as any plan: launched, checked, reviewed, merged, reported. `jorch status` shows, under the run:

```
  context: 31250; plan trim-the-name: running, 1 of 5 attempts, launched 3 min ago (estimate: 10 min, 1 $); interactive: no
```

Then the orchestrator closes it, says what was integrated, and gives you the line that the closure printed:

```
S2 is closed
used: 6 min, 0.80 $; estimated 10 min, 1 $
```

A brief that no test can prove says so, and has `acceptance: yes`: you [try the work](#try-the-work-before-it-is-merged) before the merge.

**If it proves larger** than the brief, the run reports `blocked`: nothing is merged, and its branch is kept. The orchestrator tells you, and
proposes a framing or another brief. Either way, first end the run, in your own terminal: `jorch abandon S2`. Until then the brief cannot
be written over.

**A text that cannot pass is refused before your go.** The question of the go shows the whole file, and Claude Code shows none above 1,990
characters: a longer one is refused with `question-too-long`, which says how many characters to take off, and nothing lands. The same holds
for any question that jorch asks you. In a project with [`texts`](#your-own-project), a brief that turns that command red is refused too.
The orchestrator then corrects its brief and adds it again.

You can also write a brief yourself, in the [plan format](plan-format.md#briefs), and add it with `jorch brief --file <file>`.
`jorch brief --check --file <file>` only says what would refuse it, or what it would warn of: it adds nothing.

## What it takes: estimate and cost

An **estimate** says what a plan should take, on a line under `## Task`: `- estimate: 40 min, 3 $`, whole minutes, then dollars. It covers the
run alone, with its agents: not the framing, not the brief, not the orchestrator. The go says `Estimate: 40 min, 3 $.`, or `Estimate: none
given.` Nothing is stopped by it: none, a wrong one or one that was far off holds back no go, no launch and no merge.

At a closure, `jorch close` and `jorch abandon` print what the session used, beside the estimate:

```
used: 6 min, at least 3.10 $ (210k tokens read, 5k written), resumed once; estimated 40 min, 3 $
```

- **The time** goes from the first launch to the last `done` report, waits included, or to the closure without such a report. A run that was
  handed over has one line, for all its sessions. A reopened session has `reopened` in the place of its time and of its estimate.
- **The dollars** are those that Claude Code records, agents included, at its list prices. If you pay a subscription, this is not your bill:
  it is a measure to compare one piece of work with another.
- **`at least`** means that a part is missing, for example when the session was killed outright, since Claude Code writes the amount when its
  process ends. The tokens read and written then follow. A conversation that the session did not begin, such as one of yours that you open in
  its window with `/resume`, is not counted either: its amount would hold what others have spent.
- **Tokens alone**, `at least 210k tokens read, 5k written`, mean that the conversations were read and hold no amount. **`amount unknown`**
  means that none could be read: `jorch close <address>` on that session, already closed, reads it again. `jorch cost` does not.
- A session that lives has no figure: it has not ended.

A talk, a framing or an orchestrator has the first half of the line alone, and a plan without an estimate says `no estimate`. A plan that had
other runs ends with the total, such as `9.80 $ with the 2 other runs of this plan`.

`jorch cost` prints the line of the ten sessions closed last, of every repository, the latest first. Read it before you estimate:

```
S3 CHAT: used: 2 min, 0.40 $
S2 TRIM-THE-NAME: used: 6 min, 0.80 $; estimated 10 min, 1 $
```

A run whose work [OpenCode wrote](opencode.md#let-opencode-write-the-code-of-a-plan) ends with who wrote, in how many calls, how long and
with how many tokens, such as `written by OpenCode with openai/gpt-6-luna: 2 calls, 14.5 min, 120k tokens read, 9k written, 300k from the
cache`, then `, then by Claude` when you had Claude finish.

`jorch cost --json` gives the same facts to a program: see [the registry](registry.md).

## Learn from past sessions

Each session leaves what got in its way, what its reviews found, and what jorch refused. To look back on it, when you want to, open a talk
and say so:

```sh
jorch talk LOOK-BACK "look back on the sessions of the last two weeks, and what to change"
```

Its sheet has it gather these, group them by cause, and go through the causes with you, the costliest first. What you choose to keep becomes
an idea, and nothing else does.

You can read them yourself. `jorch lessons` counts them over a period:

```
since 2026-03-10: 78 sessions
frictions: 41 sessions name one. See: jorch lessons frictions --since 2026-03-10
findings: 3 critical, 24 major, 131 minor in 90 reviews, 6 to read whole; 12 sessions had two reviews or more with a critical or major one. See: jorch lessons findings --since 2026-03-10
refusals: 80, recorded since 2026-03-14: turn-running 17, unknown-plan 15, bad-report 7. See: jorch lessons refusals --since 2026-03-10
```

- `jorch lessons frictions`, `findings` or `refusals` prints that list. It only reads: nothing is written.
- **The period** begins at midnight of the day that `--since` gives, as `2026-03-10`, or of the day seven days ago. `--repo <name>` keeps
  one repository; the refusals of your own commands, which name no session, are then left out.
- **The sessions** are those whose last report was filed in the period, and those closed in it without any, such as an abandoned run.
- **The findings** are read in the files of the output folder of each session whose name holds `review`: the lines that begin with
  `critical`, `major` or `minor`. A review whose `Verdict:` line does not count as many, gives no number or is not there is named `to read
  whole`: its lines are shown, not counted.

Its limits:

- Refusals are recorded from this version on. Before, only those of integrations are there, with their code alone, and `jorch lessons` says
  so.
- None is recorded for a push that jorch starts by itself, nor for `jorch-heavy`, `jorch-mutate`, `jorch wait`, `export`, `version`, `update`, `eta`, `usage`,
  `lessons`, `leftovers`, `read` or a hook, nor while the registry still waits for its upgrade.
- A session that is still open and has not reported is not counted yet.
- A review written over by a later one of the same name is lost, and so are all of them without the output folders, `out/` in the state
  folder of jorch: keep them.
- A finding that two reviews of a session give is counted twice.

## What the sessions leave behind

A closure keeps what holds work that is not on the trunk, says it once, then forgets it. This lists what is left, with what a removal would
lose:

```sh
jorch leftovers
```

```
left by closed sessions of jorch:
S183 (web): worktree <state folder>/worktrees/S183, 388 MB; branch S183
  would be lost: 1 commit missing from dev: d16509f Open the README with the whale (the same change is on dev)
S185 (web): worktree <state folder>/worktrees/S185, 390 MB; branch S185
  would be lost: 1 file not committed: notes.md
S193 (api): worktree <state folder>/worktrees/S193, 322 MB; branch S193
  nothing would be lost but ignored files: node_modules/, dist/

other worktrees and branches:
web: worktree <folder>/web-old, 1.5 GB, at f35d39f, on no branch
  would be lost: 3 files not committed: a.txt, b.txt, c.txt
web: 36 branches wholly on dev, 4 pushed but not on dev, 1 with commits that are only here
  only here: feat/old, 1 commit, last on 2026-03-10

temporary folder /tmp: 7.3 GB in 4612 entries
6.2 GB  claude-1000, changed on 2026-03-10
120 MB  jorch-test-*, 304 entries, changed on 2026-03-10
40 MB in 28 other families

As it is now. jorch removes none of it.
```

It has three parts: what closed sessions of jorch have left, worktree, branch and temporary folder; the other worktrees and branches of each
repository; and the temporary folder of the machine, its twelve largest families first. It shows no command, removes nothing and writes
nothing. "The same change is on dev" means that the commit was copied there as another one. Where a folder or a file cannot be
read, or the folder of a worktree now holds another repository, it says that what would be lost cannot be told.

From each Friday on, the orchestrator that is open tells you once, by giving you this list, if something is worth it: anything left by a
closed session, another worktree, a branch wholly on the trunk or only here, or 1 GB or more in the temporary folder. There is no timer: an
orchestrator opened on Monday tells you then.

Its limits:

- It is as of now.
- It knows only the repositories that `jorch repo list` prints, and no remote branch is listed.
- In the temporary folder, nothing says whether a living program still uses an entry: look before you remove it. Only your own entries are
  counted.
- Under "nothing would be lost", an ignored folder may still hold a repository of its own, and a commit left behind by a change of branch,
  which only the log of HEAD of the worktree still names, is not counted. Neither is a rebase or another operation under way inside a
  submodule.
- The output folders, `out/` in the state folder of jorch, are kept on purpose and are not there.

## Your own project

To go from the example to a project of yours, do the steps below there, then [add it](#a-second-repository) to the orchestrator
that you have.

### 1. The project file

Write `jorch.json` at the root, as in the example. All its keys are required, but for `documents`, without which a framing can merge nothing,
`texts` and `suite`.

| Key | Meaning |
| --- | --- |
| `prepare` | the command that makes a fresh checkout ready, `["npm", "ci"]` for example. With nothing to do: `["true"]` |
| `test.command` | the command that runs tests. jorch adds the test files at its end |
| `test.match` | which files are tests |
| `notCode` | which files need no test: documentation, plans. In a [talk](#land-what-a-talk-has-made), they need no review either |
| `documents` | which files a framing may merge: documentation and plans, never scripts or tests |
| `texts` | a quick command that checks texts, `["node", "scripts/check-content.mjs"]` for example. Before a merge, it is played on a [brief](#a-small-task), on the documents of a framing and, without a `suite`, on what a talk lands without code |
| `suite` | the command that runs your whole test suite, `["npm", "test"]` for example. It is played on every merge of a run or of a talk |

- The commands are lists of words, run without a shell, on a fresh checkout. **What git ignores is not there**, a `.env` for example, and
  the variables of your terminal are not passed, but for a few such as `PATH` and `HOME`: `prepare` has to make what your tests need,
  a build for example. What a criterion makes does not count: before a merge, the tests run first. A `suite` makes what it needs itself
  too: it runs after the tests and, when the merge plays it, the criterion, which is not always.
- A file that neither `test.match` nor `notCode` lists is code, and **code that changes without a test is not merged**: the run must change
  a test, or the criterion of the plan must name one.
- **Without `suite`, jorch does not run your whole suite.** Before a merge, it runs the test files that the work changed, those that the
  criterion names, and those that other runs have merged meanwhile, these last in a second command.
- With `suite`, a criterion can play only what is tied to the change, and the whole suite runs once, before the merge. It is the last
  command of a merge of a run, on what would be merged, also when nothing else has landed. The test files of others are then not run apart,
  since it holds them: it must hold every test. A red one is refused with `tests-red`, and nothing is merged: asked again, the merge
  plays it again. It is read on the trunk, so a run that changes it is judged by the former one. A framing does not play it.
- Its price: one merge at a time on the machine, each as long as the suite. When something else is merged meanwhile, it is played again,
  three times at most for one `jorch integrate`, which is then refused (`trunk-moved`).
- `prepare` is killed after 10 minutes; a criterion, a `suite`, and each command of the tests of a merge, after 15.
- `texts` is read on the trunk and runs on a fresh checkout of what would be merged, **without `prepare`**: it needs nothing that git
  ignores, and ends within a minute. A text that turns it red, while it is green on the trunk, is refused with `texts-red`, and nothing is
  merged. Red on both, or without a result, since it cannot start or does not end in time, a `warning:` line says so and the text is
  merged. A run does not play it: its criterion judges its work.
- Whatever `documents` says, a framing never merges `jorch.json`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` or `.claude/**`.
- Write each pattern from the root, `docs/**`. One that starts with `!`, `./` or `/`, or ends with `/`, would match nothing, and is refused
  (`bad-project-file`): name what you want. A `!` leaves something out only as in `!(vendor)/**`.
- `*` and `**` do not match a name that starts with a dot. For such files, write the dot: `.gitignore`, `.github/**`.

### 2. The result of the tests

`test.command` must print a JUnit result, alone, on its standard output, where each test names its `file`. `node --test` does it. Most other
runners write it to a file: put a small script in the repository, `junit.sh` for example, and name it in `test.command`, as
`["sh", "junit.sh"]`. Here for pytest:

```sh
cat > junit.sh <<'END'
#!/bin/sh
python3 -m pytest -o junit_family=xunit1 --junitxml=.junit.xml "$@" >&2
code=$?
cat .junit.xml
exit $code
END
```

Add `.junit.xml` to `.gitignore`: a file that is not committed holds back the work of a run. For another runner, change the second line of
the script:

- **Vitest**: `npx vitest run --outputFile=.junit.xml "$@" >&2`, with `reporters: ['default', ['junit', { addFileAttribute: true }]]` under
  `test` in its configuration;
- **Jest**, with the package `jest-junit`:
  `JEST_JUNIT_OUTPUT_FILE=.junit.xml JEST_JUNIT_ADD_FILE_ATTRIBUTE=true npx jest --reporters=jest-junit --ci "$@" >&2`.

Try it before you pay for a run: `sh junit.sh <a test file>` must print XML and nothing else on its standard output, with a `file` on each
test or on the suite that holds it.

The merge is refused (`tests-not-run`) when the result does not name one of the test files, or when no test really ran in those that the
work changed or that the criterion names. A file whose tests are all skipped passes unseen beside another one that ran. A file is not named
when a shared helper registers its tests, when it is a link, or with a name such as `test/[id].test.mjs`.

### 3. The trunk

Commit `jorch.json` first, with `junit.sh` and `.gitignore` if you changed them, on `main` for example. Then make the trunk from
it: `git branch dev`. If you have a `dev` already, make another branch, and give its name with `--trunk <branch>` when you add the
repository: jorch remembers it. **Then put that name in place of `dev`** in every command of this guide. `git worktree list` shows
whether a checkout holds the trunk, and `git switch --detach` sets it free.

You and your colleagues go on with `main`. When it has moved, take it into the trunk:

```sh
git switch --detach dev
git merge --no-ff main
git push . HEAD:dev
```

`git push .` pushes to your own repository, nowhere else. If it is refused, a run was merged meanwhile: run the three commands again, from
the first. Keep `--no-ff`: jorch finds what the runs have merged by following the trunk, and a trunk that has simply moved to `main` hides
it. Once the push has gone through, come back with `git switch main`. In the other direction, `git merge dev` brings the work of jorch into
`main`, and you push it as usual.

### 4. The first plan

Answer the trust question in this repository, [add it](#a-second-repository), then let a [framing](#a-first-framing) write the
first plan with you. It is easier than from an empty file.

## A second repository

One orchestrator looks after all your repositories, in one window. Their plans share the [slots](#slots) and one queue. Add each
repository once, from your own terminal. It needs what [the first one](#3-prepare-a-repository) has: a project file, a trunk that
is checked out nowhere, and your trust.

For a try, make one beside the example, with the same project file:

```sh
mkdir ~/farewells
cd ~/farewells
git init -b main
mkdir src test plans
cp ~/greetings/jorch.json .
cat > src/bye.mjs <<'END'
export const bye = () => 'Bye';
END
cat > test/bye.test.mjs <<'END'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bye } from '../src/bye.mjs';

test('it says bye', () => assert.match(bye(), /^Bye/));
END
cat > plans/bye-by-name.md <<'END'
---
id: bye-by-name
status: ready
size: S
requires:
acceptance: no
publication: no
---

# Say bye by name

## Definition of done

- D1: `bye("Ada")` returns "Bye Ada".
- D2: a test covers an empty name, which gives "Bye".

## Task

- role: implement
- scope: ["src/bye.mjs", "test/bye.test.mjs"]
- criterion: ["node", "--test", "test/bye.test.mjs"]

Add the name to the farewell, as the users asked.
END
git add .
git commit -m "Start"
git branch dev
```

Answer the [trust question](#trust) in this folder, then add it:

```sh
jorch repo add ~/farewells
```

It prints the name, the folder and the trunk:

```
farewells: <your home>/farewells, trunk dev
```

The name is the one of the folder; give another with `--name`, and another trunk with `--trunk`. When the name of a folder is taken,
the second one gets `-2`; only a name asked with `--name` is refused (`name-taken`). `jorch repo add` again on the same folder, with
`--name` or `--trunk`, changes them, the trunk not while a run of that repository is live (`run-live`). A line that starts with
`warning:` says what a launch would miss there. `jorch repo list` prints them all.

From then on, jorch writes a plan `<repository>:<plan>` in its texts, and `jorch status` puts the repository after each session:
`S3 run BYE-BY-NAME (farewells): active`. In the window of the orchestrator, type:

```text
I give you the go for farewells:bye-by-name
```

It runs as the first plan did. Once it is closed, the work is on the trunk of `farewells`:

```sh
git -C ~/farewells log --oneline dev
git -C ~/farewells show dev:src/bye.mjs
```

A name or a path without its repository works when a single one has it. Refused `ambiguous-plan` otherwise, and the reason gives
the full names. Each repository has its own [ideas](#notes-and-ideas): to capture, list, show or set some aside from your terminal
outside a repository, add `--repo <name>`.

A plan changes one repository, and `requires` only names plans of the same one: give the go of the second plan once the first one
is done.

If you move a folder, tell jorch where it is. Its sessions, plans and worktrees follow:

```sh
mkdir -p ~/code
mv ~/farewells ~/code/farewells
jorch repo move farewells ~/code/farewells
```

As long as a repository with work open is gone, has no trunk, or is not approved by Claude Code, `jorch status` shows it in
`waits for you`. Its plans wait, and the others go on. Only you can approve a repository: start Claude Code once in it.

## The level of a plan

A plan may ask a level for the agent that writes its work: a **tier**, which names the model, and an **effort**, which says how
long it thinks. Two optional lines under `## Task`, beside `role`:

```
- tier: deep
- effort: high
```

The tiers are `fast`, `standard` and `deep`, and the file `setup/model-policy.toml` of jorch gives a model to each. The efforts
are `low`, `medium`, `high`, `xhigh` and `max`. Without them, the tier of the role. Most plans need none. They change neither the
reviewer nor the session that leads the run.

The text of a go, announced or asked, has a line that says the level, where `<model>` is the name of the model of the tier that day:

```
Writes the work: implement, tier deep (<model> today), effort high.
```

If it does not suit you, say so in the window of the orchestrator, for example `Use the tier fast for this one`. It asks the go
again, as a question, which says what it replaces:

```
Writes the work: implement, tier fast (<model> today), effort high, instead of tier deep (<model> today), effort high.
```

Your yes keeps that level with the go, and the plan file does not change. A go taken back takes it away. Changed after the start
of a run, it holds from the next resume of that run.

A talk or a framing has a level too, for the session itself: `jorch talk IDEAS "..." --tier deep --effort high`. The same options
go with `jorch frame`, and with a go of a need that the orchestrator asks.

A setting of the trunk or of yours may set the effort by the variable `CLAUDE_CODE_EFFORT_LEVEL`, which wins over the plan. The
text of the go that jorch prints then says so.

You may also have [OpenCode](opencode.md#let-opencode-write-the-code-of-a-plan), another agent, write the work of a plan, with a model of
another provider: say so in the window of the orchestrator. It asks the go with `--writer <provider/model[#variant]>`, and the question says,
in place of the level, that OpenCode writes, with which model, and what leaves for its provider. Without it, Claude writes. The text of a plan
never names a writer.

## Try the work before it is merged

Some results you want to see or to handle: a screen, the output of a command. The `acceptance` of the header of a plan says when,
and a framing proposes it, in one line:

- `yes`, before the merge: for what you see or handle every day, or what is hard to take back. The run is checked and reviewed as
  any other, then **nothing is merged until you say yes**;
- `after`, once merged and when you want: for what is worth a look and easy to correct. See [after the merge](#try-after-the-merge);
- `no`: the tests say it all.

The question of the go says it in one line, `Trial: you try it before the merge.`, `Trial: after the merge, when you want.` or
`Trial: none.`. To change it for one go, say so in the window of the orchestrator, which asks it with `--trial <before|after|none>`;
a run at work is told, and a question about the trial still open lapses. You can still answer it: **Not as it is**, **Keep it
waiting** and **Not tried yet** count, while a yes does not. No change of moment merges a commit that you have answered **Not as
it is** to: the run has it corrected first. To have that very commit merged all the same, give the go with `--trial before`, try
it and accept it. After one of the two others, given to such a question, nothing is merged until you give a go again. The plan
file does not change. What follows is about `yes`.

First you try it, then you are asked. The run writes a command that shows you the work, and says in its window:

```
To try, S2 (greet-by-name):

    jorch try S2

- http://localhost:4321/ greets by name.
- An empty name is refused.
Not done: the translation.
It runs: node /path/of/the/run/try.mjs
```

Type `jorch try S2` in a terminal of your own, never in a session, not even with `!`: it is refused there (`human-only`). It shows
what to look at, then runs the command in the working copy of the run, on your terminal, with no time limit and with an empty jorch
state folder of its own. Ctrl+C stops it. Once it has ended, the trial is recorded and the run is told. `jorch try`, without an
address, lists the trials that wait and those left in the list. A command that cannot start records nothing: the run is told, corrects it and shows it again.
You may also say in the window of the run that you have tried: your words then count, when you have typed them there since the
trial was shown.

What a trial is refused with:

| Code | What it means, and what you do |
| --- | --- |
| `not-tried` | the run asks you nothing before this very commit is tried: type the `jorch try` of its message, or say in its window that you have tried. If you have no message for this commit, ask the run there to show it |
| `no-trial` | of your `jorch try`: nothing is to be tried at that address. Nothing was shown there, or it is judged already, or the branch has moved on, the go is withdrawn or the run has ended, or the trial comes after the merge, which has not landed yet. The reason says which and lists the trials that wait. A run that has moved on shows its new commit once checked; a withdrawn go is given again |
| `merge-conflict`, `no-tests` | of your `jorch try`, before the merge: what others have landed since means that your yes would be lost. Nothing runs, the putting off ends, and the run is told to bring its branch up to date and show the trial again |
| `dirty-worktree` | of your `jorch try`: files are not committed in the working copy of the run, so you would not try what gets merged. Say so in its window, with the files that the reason names: the run commits or removes them, then tells you what to type |
| `bad-trial` | the file of `jorch trial`, written by the run, has a wrong form: the run corrects it, and you have nothing to do |

Then the run asks you:

```
Accept the work of plan greet-by-name, commit 73bf3aedd696 of S2? Nothing is merged yet.
Tried: jorch try S2, over since 14:02, exit code 0.
```

When the work changes files outside the `scope` of the plan, or what the scanner of secrets excuses, a line says so, with five
files of each at most. It refuses nothing:

```
Outside the scope of the plan, in the commits of the branch: docs/a.md, private.txt.
```

The trial and the question only show once the merge would refuse neither missing tests (`no-tests`) nor a conflict with what others
have landed (`merge-conflict`): the run corrects these first, so that your yes is not lost. A conflict born after your yes still
asks for another one. The three answers, none recommended, are:

- **Accept it**: "This commit, and no other, may be merged into the trunk once green there." The run merges, and goes on to its
  report.
- **Not as it is**: "Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again." Write what
  is missing. The run has it corrected, checked and reviewed, shows you a new trial, then asks again. This is no failed attempt.
  Since you wrote there, the session is [yours](#6-follow-the-run): at the end, it asks you to close it, unless a
  [yes given ahead](#close-finished-talks-and-framings) covers it.
- **Not tried yet**: "Nothing is merged. The trial stays in the list, and you are asked again once you have tried." It puts the
  trial off, as below.

Words typed in `Type something else` decide nothing. Words that say what is missing count as **Not as it is**. A question about the
work is answered in text, and the run asks again once you have talked it through.

While a trial waits for you, `jorch status` shows it, and the run counts as `waiting`, not silent:

```
waits for you, S2: to try (greet-by-name): jorch try S2 since <time>
```

Once the question is asked, it shows:

```
waits for you, S2: G2 (acceptance) waits for your answer since <time>
```

Go to its window with `jorch show S2`. If you close the question without an answer, it is asked once more, then the run ends its
turn and waits. To be asked again, say so in that window. After 2 hours without an answer, `jorch status` says so once more, in a
notice addressed to you; none comes once you have answered in words.

Your yes holds for **that commit only**. When the run changes its work after it, for a conflict to solve for example, or when the
plan gets a new go, you are asked again. What other runs merge meanwhile asks nothing: the merge is tested with it.

A trial holds for one commit too: another commit or the end of the run ends it. A withdrawn go suspends it until the go comes back
on the same revision: then it counts again, though a new yes is needed. A run that hands over keeps it,
and `jorch try` with the former address finds it.

To take a yes back before the merge has landed, say so in the window of the run: it asks again, and you answer **Not as it is**.
Or withdraw the go, from your own terminal: `jorch gate withdraw greet-by-name`. Then nothing more is merged, and the plan needs a
new go. Once merged, the work stays on the trunk.

A talk asks a question of the same kind to [land what it has made](#land-what-a-talk-has-made), without a plan.

The run keeps its [slot](#slots) while it waits, since it corrects at once after a no. The other runs go on, but a plan that
`requires` this one waits. A trial that you put off gives the slot back.

### Put a trial off

Away from the machine, or not in the mood? Type `jorch try S2 --later "I am on the tablet"` in your terminal, the reason being
optional, or say so in the window of the run. The terminal runs nothing and does not wake the run. It also takes back a
**Merge it, I try it later** that has not landed yet, a merge under way included, since your last word is to wait. It does not take
back an **Accept it**: the command is then refused and the merge goes on, unless the run has shown the trial again since. It is
refused `already-tried` once you have tried the work, `already-merged` once it is on the trunk, `no-trial` when the trial comes
after the merge, and `unknown` when git cannot tell. In the window, the run puts the trial off at once, with your words as the
reason, and asks you one question:

```
The trial of plan greet-by-name is put off: "I am on the tablet". What of commit 73bf3aedd696 of S2? Nobody has tried it.
```

- **Keep it waiting**: "Nothing is merged. Its slot is free for another work, and the plans that need it wait."
- **Merge it, I try it later**: "This commit, and no other, may be merged into the trunk once green there, without a trial. The
  trial stays in your list." This yes holds for that commit only, and `jorch integrate`, its evidence, the report and the list say
  that nobody has tried it.

While it waits, the run holds no [slot](#slots) as soon as nothing works there: its window is closed, or its turn is over with
nothing in the background. It takes one again as soon as it works, even above the number. Plans that `requires` this one still
wait. `jorch status` names it after the slots, and shows it in a line of its own:

```
slots: 0 of 3
without a slot, their trial is put off: S2 (greet-by-name)
to try when you want: jorch try S2 (greet-by-name), not merged, put off on <date>: "I am on the tablet"
```

Trying it (`jorch try S2`), a new trial, or your answer to a question about the work ends the putting off. A dead run whose trial is
put off is told only once it ends.

### Try after the merge

With `after`, and after "Merge it, I try it later", nobody waits: the trial stays in the list, `jorch status` and `jorch try`
without an address, even once the run is closed. The run writes the trial, `jorch integrate` is refused `no-trial` without it, then
merges. `jorch try S2` then plays the command on the tip of the trunk, not on the merge alone, in a checkout of its own that it
prepares and removes, after Ctrl+C too. Ctrl+C while it is prepared stops that, and your command does not start
(`interrupted`). On a terminal it then asks `good, bad, drop or later?`, with a word of reason if you like:
`bad the name is cut`. Good, bad and drop end the trial; anything else keeps it. Without a terminal, it keeps it and says how to
end it. You may also say in the window of the orchestrator that it is good, bad or to be dropped. A bad one reverts nothing: the
orchestrator is told, and proposes a correction. A second merge of the same run replaces the trial of the first.

## See what waits: `jorch status`

`jorch status` shows first what waits for you, with the time since when. A question may take two lines, one for its gate and one that says
`AskUserQuestion`, for its dialog:

```
waits for you, S1: G5 (closure) waits for your answer since <time>
S1 JORCH: active, waiting since <time>
  context: 58020
S4 framing GROUPS: reported
  context: 40115; interactive: no
  in flight: turn over since <time>, background 0, files 0, commits 0
  closure: refused: closure-needed: S4 waits for the yes of the human: jorch gate ask closure --all --announce, or the human runs jorch close S4
```

Then comes each open session, with its type between its address and its name, `run`, `framing` or `talk`, none for the orchestrator,
and with what forbids its closure. `waiting` means that a question or a permission is open in its window, or that a trial waits for you:
`jorch show S1` opens it. `no wait` means that jorch cannot wake that session. For a few seconds after a start or a resume, this is normal.
If it stays, on a session that does nothing, type something in its window. Below come the slots, and the plans that have their go and wait.

A talk, a framing or a run may also have a line `decided there: G2 cut "This cut"`: the answers that you gave there and that
start nothing, such as a choice of design or a no, and your yes to "Deliver as it is", which allows a merge. The orchestrator is not told of them. `jorch gate list` shows every decision.

A go or a closure that was announced and not answered waits for nobody. It has a line of its own, further down, such as
`announced, still open: G4 farewells:bye-by-name` or `announced, still open: G5 (to close S3, S4)`.

A trial has its line at each moment. Before the merge, one that waits for you is among the first lines, `to try (greet-by-name):
jorch try S2`. One that you have put off, or one left after its merge, presses nobody: it has a line after the queue, with your
reason if you gave one:

```
to try when you want: jorch try S2 (greet-by-name), merged on <date>, not tried
to try when you want: jorch try S3 (farewell), not merged, put off on <date>: "I am on the tablet"
```

A trial that comes after the merge shows nowhere until the merge has landed. After the slots, `without a slot, their trial is put
off: S3 (farewell)` names the runs that hold none meanwhile. See [Try the work before it is merged](#try-the-work-before-it-is-merged).

A plan that is ready and has no go has a line too, after these: `ready, no go: farewells:bye-by-name (plans/bye-by-name.md)`, with its
name and its file on the trunk, for every repository. It is ready when its file on the trunk says `status: ready`, its prerequisites are
done, and jorch has it neither `queued`, `running`, `done` nor `abandoned`. A [brief](#a-small-task) to which you answered **Not now** has no
such line. A repository whose trunk cannot be read adds no such line.

With [the push](#the-push-of-the-trunk) set up, one line for each of these repositories says what has not left, and what the CI says.

## See when it should end: `jorch eta`

`jorch status` says in which state things are. `jorch eta` says where the sessions stand and when each should end, then how much of your Claude
quota is used, with [the one of OpenAI](#the-openai-quota) under it if you have turned it on, then the queue:

```
sessions at work, at 14:25

| Session            | Since | Ends                        | Step                             | Why                                                |
| ------------------ | ----- | --------------------------- | -------------------------------- | -------------------------------------------------- |
| S6 run BYE-BY-NAME | 12:33 | 14:30-15:35                 | writes the change                | its estimate, 120 min; you try it before the merge |
| S7 run GREET-LIST  | 12:44 | 10-35 min after your answer | waits for you: G12 (acceptance)  | 23 past runs; you try it before the merge          |
| S8 framing GROUPS  | 14:10 | 14:30-14:50                 | frames the plan                  | 31 past framings                                   |
| S9 talk IDEAS      | 14:11 | when you say                | talks with you                   |                                                    |

finished, or stopped by a report: S4: see jorch status

Claude quota, read at 14:21: 35% of the week used, 4 points of it today; reset Thu 31 Dec at 12:00; today's ceiling: 51%. 5 hours: 12% used; reset at 15:00
OpenAI quota, read at 14:25: 19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: 74% used; reset at 18:39

queue, in the order of your gos: 3 of 3 slots taken

|   | Plan         | Held by                                      |
| - | ------------ | -------------------------------------------- |
| 1 | know-to-stop | waits for a slot                             |
| 2 | push-notes   | waits for know-to-stop                       |
| 3 | old-plan     | waits for you: it changed, it needs a new go |

ready, wait for your go: easy-resume, lessons
```

- **Ends** is a range of clock times. It comes from the last 50 sessions of the same type that reported `done`, or, for a run that has
  not checked its task yet, from the `estimate` of its plan. The true end is in the range about one time in two, later one time in five
  or less. With fewer than 5 past sessions to go by, it says `no estimate`, and **Why** says so.
- A session that waits for you has no clock time: it says what is left once you have answered. The time it waits for you counts nowhere.
- **Held by** begins with `waits for you` when only you can end the wait. A plan that is ready and has no go has no rank: only a go
  gives one.
- The command takes no option and decides nothing. It changes nothing of jorch; with [the OpenAI quota](#the-openai-quota) turned on and
  a model of OpenAI for OpenCode, it writes what it has read of it, and may call an address of OpenAI for it.

The paragraph between the sessions and the queue begins with the Claude quota of your subscription, with [the ceiling of the
day](#the-ceiling-of-the-day). It then says whether the ceiling is passed, and what you have said today: [the ceiling that you have
set](#correct-the-ceiling-of-one-day), to go on until midnight, or to wait, with the number of the question.

- **The figures** are the ones that Claude Code gives to its status line, in whole numbers, and always what is used, never what is left:
  the share of the week, the part of it used since midnight, when the week is reset, when jorch read this, and the window of 5 hours when
  there is one.
- **Each session that jorch started gives them** after a turn, once it was started or resumed since the update. jorch calls no address, reads
  no token and costs no turn for it. A session paid with an API key has no such figures: it gives none, and leaves the last ones.
- **When the line cannot say it all**, it says why: `not read yet`; `unknown`, with what is wrong with `usage.json` in the state folder, which
  the next new figure replaces; the week `was reset` since the reading, with no figure until the next one. `not read since` means that sessions
  without an API key have ended turns more than an hour after the reading: the figure is the old one, and the part of today is left out
  when it was read on a former day. A figure that is old because nobody has worked is right, and says nothing more.

In a session that jorch started, type `/jorch:status`: it shows the same text, without a turn of the agent and at no cost. It works on a
tablet too, by Remote Control. Typed while a turn runs, it is answered at the end of that turn. A session has it from its first start or
resume after the update. The `/status` of Claude Code stays what it is.

### The OpenAI quota

jorch can say how much of the quota of your OpenAI subscription is used. **It is off by default**: jorch then reads no login, calls no
address and shows no line. To turn it on, add `"quota": true` to the key `opencode` of `config.json`, in the state folder, and keep its
other keys:

```json
{
  "opencode": { "model": "openai/gpt-6-luna", "repos": ["greetings"], "quota": true }
}
```

The `quota` at the top of `config.json` is another setting, [the ceiling of the day](#the-ceiling-of-the-day) of your Claude quota: it
turns nothing on here. A `quota` in `opencode` that is not `true` or `false` is `bad-config` for `jorch delegate`, `jorch task write` and
a go with a writer, and `jorch eta` leaves the line out.

Once it is on, and when `model`, in the same key, is one of `openai/`, `jorch eta` shows it in a second line:

```
OpenAI quota, read at 21:07: 19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: 74% used; reset tomorrow at 00:39
```

With the same setting, the line is in [the question of `jorch delegate`](#ask-another-model) when the model that it asks, by `--model`
too, is one of `openai/`.

- **OpenCode gives these figures nowhere**, so jorch asks them itself: it reads the login that OpenCode keeps, in its database
  `opencode/opencode.db` of your data folder (`~/.local/share`, or `XDG_DATA_HOME`), and sends its token and the number of the account
  to `https://chatgpt.com/backend-api/wham/usage`, to this address alone. OpenAI does not document it: it may change or close.
- **The login is read, never changed nor renewed**, and jorch keeps none of it: neither the token nor the number of the account is in a
  file, an output or the arguments of a process. An expired one is not sent: OpenCode renews it at its next call.
- **Asked once every 5 minutes at most**, after a success or a failure. Two readings made at once, or a state folder that cannot be
  written or is locked, may ask once more.
- **When it cannot be read, the line says why**, such as `unknown: OpenCode has no login for OpenAI with a subscription` (an API key is
  none), with the last figures and their time while their window runs: `not read since 20:34, OpenAI gave no answer: ...`. Nothing is
  held back for it, there is no ceiling, and the reading takes 7 seconds at most. A window whose reset has passed gives no figure.

## Ask another model

`jorch delegate` gives a brief about one of your repositories to [OpenCode](https://opencode.ai), another coding agent, and prints its answer: a
review by another model, a question. It works in a throwaway copy, and nothing but its answer comes back, which gives no right: it never stands for the review of a merge. You
list the repositories that may leave, and a session sends nothing before your yes. Its question says in one line what `gitleaks` found in the
files of the commit and in the diff, [not all of what would leave](opencode.md#the-look-for-secrets). If you have turned on
[the OpenAI quota](#the-openai-quota), off by default, its second line says for a model of `openai/` how much of it is used: this reads
the login of OpenCode and calls an address of OpenAI, before your yes, with nothing of the repository. With `--name`, you can send follow-ups
to the same conversation with `--to`, and `--window` shows it in a tab. A session uses it when you ask for it, or agree to it. See [Hand a task to OpenCode](opencode.md).
To have OpenCode write the code of a plan, see [the level of a plan](#the-level-of-a-plan).

## Requests between sessions

Sessions ask each other for things by themselves, and you have nothing to do. Such a **request** stays open until it is answered.
`jorch status` shows each open one, and `jorch request --list` prints them all, with their texts and answers:

```
request Q1 (question) from greet-by-name (S2) to JORCH: open since <time>
```

`JORCH` is the orchestrator. After 60 minutes, a request says `overdue`. If it was for the orchestrator, `jorch status` tells you: ask it, in
its window, to answer. A request never gives anybody a right: what only you can decide is still a question to you.

## Restrict several sessions

Say it once, in the window of any session, in your own words:

```text
Nothing starts tonight
```

The session asks you to confirm it, with your words, whom it applies to (every session, one repository, or named plans), what it blocks and
when it ends. Confirmed, it is an **instruction**. It only adds refusals: it never allows anything.

| Blocks | What jorch then refuses in its scope |
| --- | --- |
| `launch` | every start and resume of a session |
| `integration` | every merge into the trunk, ideas and briefs included |
| `push` | every push of the trunk by jorch: nothing leaves while it stands |
| `all` | all of the above, the start of a task and its writing by OpenCode |
| `none` | nothing: it is only to be read |

The orchestrator can always be started, and what you do yourself is never refused: you are reminded. Each session in the scope gets the
words from jorch and acknowledges them. Until it does, jorch refuses its new work, and after 20 minutes `jorch status` tells you. In the
status:

```
instruction I1 (blocks launch, scope all): "Nothing starts tonight"
```

To lift it, say so in any session: you get a question again. It removes the refusals of that instruction, and nothing else.

## Notes and ideas

A **note** is a fact about a plan. Nobody answers it, and it holds nothing back: the run of the plan reads it when it starts, or at its next
command. Sessions write them, and so can you, even before the go of the plan is asked:

```sh
jorch note greet-by-name --file note.txt
```

An **idea** is a need heard in passing, kept for later without analysis. A session captures it, or you do:

```sh
jorch idea "greet in other languages"
```

It adds `docs/ideas/greet-in-other-languages.md` to the trunk, by one commit, without any checkout. Like a merge, it needs a trunk that is
checked out nowhere.

Ideas wait for nobody, and `jorch status` does not show them. List the open ones when you want to, the oldest first:

```sh
jorch idea --list
```

```
2030-01-29  greet-in-other-languages  greet in other languages  by the human
2030-01-30  colour-the-greeting  colour the greeting
```

Each line gives the day, the name and the title. `by the human` marks those that you captured. `jorch idea --show <name>` prints
the whole file, and `jorch idea --list --all` adds those set aside, with the state of each.

To sort a long list, ask a session, in a talk or in the window of the orchestrator: `Let us sort the ideas`. It goes through them
with you, a few at a time. An idea that deserves to be built needs a [framing](#a-first-framing), which makes it a plan, or a [brief](#a-small-task)
when it is small. jorch
does not see that a plan has taken an idea up, so set that idea aside too. For those to set aside, the session gives you one line,
and you type it in your own terminal:

```sh
jorch idea --drop greet-in-other-languages colour-the-greeting
```

```
set aside on dev of <repository>, commit <commit>: greet-in-other-languages, colour-the-greeting
```

One commit changes the state of each file, and the files stay on the trunk. It is all or none: a wrong name, or an idea set aside
already, stops the whole line. A session cannot run it. `--drop` also refuses a file that jorch did not write, which the list shows all
the same: change its state by hand. An idea set aside is not taken back: capture it again.

jorch refuses to record a text that looks like it holds a secret, and names the line and the form. It is a guard against a mistake, not
against malice.

## Read a closed session

To see what was said in a session, closed or open, without starting anything:

```sh
jorch read S3
jorch read S3 --full
```

It prints every conversation that jorch knows for the session, in the order in which they came:

```
S7 LOAN-REMINDERS, talk, library: closed

you, 2026-03-10 09:12
  Should late borrowers get the email too?

Claude, 2026-03-10 09:12
  I look at how the loans are stored.
  - Bash: List the loan files
  - Agent: Review the reminder
```

- **A heading** stands at the start of a line, and says who speaks and when, in the time of this machine: `you`, `jorch` for a prompt that
  jorch sent, `Claude`, `a hook` for a question that a hook answered, or `unknown` when it cannot be told. All that comes from the
  conversation is indented.
- **Shown:** your messages and the answers of Claude, whole, a branch that a rewind has left included; each question with the names of
  its options, and your answer; the words that you added when you refused or approved a tool; one line for each tool call, and one in
  parentheses for what nobody typed, such as a notice or the end of a background task.
- **Left out:** the thinking of Claude, the input and the result of the tools, the output of a command that you typed with `!` or `/`,
  and the conversations of the agents that the session started.
- **`--full`** adds the whole input and result of each call, and the output of those commands. The last answer of an agent is the result of
  its call. A result that Claude Code found too long stays as Claude was given it: its beginning, and the file that holds the rest.
- **In a terminal** the text opens in `less`: `/` then a word searches it, `n` goes to the next one, `q` leaves. A text that fits on the
  screen is just printed. Without `less`, or piped, or run by a session, it is printed plainly.
- **Hidden:** a line that looks like it holds a secret. jorch knows a few forms of secret only: read what you
  show to others. No control character of a conversation reaches the terminal.

Nothing is started, spent or written: the session stays as it is, and so does an archived conversation. What cannot be read is said.
Claude Code deletes old conversations by itself after the days of its setting `cleanupPeriodDays`: jorch keeps no copy of them.

## Reopen a session

A closed talk, framing or run can be opened again, at the same address and with its conversation. To only
[read it](#read-a-closed-session), use `jorch read`:

```sh
jorch reopen S3
```

From a terminal, the command takes you to its window.

This is for a session that was closed. One that stopped by accident is `interrupted`: the orchestrator resumes it by itself, within seconds
when it is idle. If nothing has moved after a few minutes, do it yourself with `jorch resume S3`.

A reopened run has no plan any more, and merges nothing. A reopened session closes on your yes only, after a new report: on your
answer, or on a [yes given ahead](#close-finished-talks-and-framings) that covers it.

## The next plan

The orchestrator stays there: give it the next plan file. As no checkout may hold the trunk, add the file from a detached one. If your trunk
is not `dev`, put its name in these commands:

```sh
git switch --detach dev
```

Write the plan in `plans/`, like the [first one](#the-plan): the [plan format](plan-format.md) says what each line accepts. Its `id` must be
new; name the file as you like. Then:

```sh
git add plans
git commit -m "Plan the next change"
git push . HEAD:dev
```

`git push .` pushes to your own repository, nowhere else, and only moves `dev` forward. **If it is refused**, a run was merged meanwhile:
stay where you are, run `git rebase dev`, then the same push again. Once it has gone through, come back to your branch with
`git switch main`. The new file is no longer in your folder: it is on `dev`, where jorch reads every plan.

When a slot is free and no plan that has its go can start, the orchestrator says which ready plans could go, the one that it
recommends first. You do not have to look for them.

Then answer `yes` to the announcement, or write `I give you the go for <id>` in the window of the orchestrator, as for the first plan.

To correct a plan that already has its go, commit the new text in the same way. The go was given to the former text, so a new one is needed.

## Several plans at once

The orchestrator announces the ready plans in one message: `yes` starts those that its last sentence says. You can also name several: `I
give you the go for greet-by-name and farewell`. Each plan has its own go. A question of go only shows just after you have written, in the
cases [above](#5-give-the-go). A plan with its go starts as soon as it can, at any hour: the orchestrator launches it, and jorch starts
nothing by itself. A plan without a go never starts.

### Slots

Each live run holds one **slot**, until it is closed. There are 3 by default. Talks, framings and the orchestrator hold none. To change the
number, at any time, edit `config.json` in the state folder: change `slots` there, and keep its other keys, such as `push` and `heavy`. If
the file is not there yet, and only then, this makes it:

```sh
echo '{ "slots": 2 }' > "${JORCH_STATE_DIR:-$HOME/.local/state/jorch}/config.json"
```

Choose it from three things:

- memory: [heavy commands take turns](#heavy-commands-take-turns), but each run also has its agents and their quick tests, and all
  sessions share [one limit](#the-memory-of-the-sessions);
- fixed ports: if your tests use one, make it free to choose, or keep one slot;
- you: how many conversations can you follow?

Lowered, the number stops no run. You can also launch a plan that has its go yourself, with `jorch launch <plan>`: it goes over the number,
with a warning.

### The ceiling of the day

Beside the slots, a ceiling keeps one day from using up the week of your subscription. jorch computes it at each look, on the scale of
the share used: what was used when the day began, plus what was left then, spread over the hours until the week is reset, up to the
next midnight. With 31% used on Monday at 0:00 and a reset on Thursday at 12:00, the ceiling of Monday is 51%. What a day leaves is
spread over the next ones. On the day of the reset it is 100% until the reset.

At the ceiling or above, the orchestrator launches no plan: the queue says `waits for you`, and it asks you, as soon as you write in
its window:

- **Launch until midnight**: every plan with its go may start until midnight, without another question.
- **Wait until tomorrow**: nothing starts, what runs goes on, and nothing asks you again that day unless you speak of it.

Either way the queue goes on by itself after midnight, and a no also ends once the week is reset. An answer given after its day, or
after a reset of the week, counts for nothing, and a question left unanswered is void at midnight.

**Never held**: a launch that you type, a talk, a framing, a resume, a session at work, a merge. Above the ceiling, your own launch of
a plan, and the orchestrator's start of a talk or a framing, print a warning. When the quota cannot be known (`usage.json` missing or
wrong, a reading out of date, a week reset since), nothing is held and a `warning:` line says why; your no still holds. A session paid
with an API key has no ceiling.

The share used is the one that Claude gives: when the offer of your account changes, it may jump at once, and the ceiling of that day
may be passed without any work.

To take the ceiling out, add `"quota": "none"` to `config.json` in the state folder, keeping its other keys. The share used is still
shown.

#### Correct the ceiling of one day

Tell the orchestrator, for example "60% tomorrow". It asks you to confirm, with
`jorch gate ask usage --day <date> --to <percent>`: the date is written as year, month and day, today or up to 7 days ahead, and the
percentage is a number from 0 to 100, on the scale of the share used. With 60, plans start on that day as long as less than 60% of
the week is used. With 100, there is no ceiling on that day, even with the whole week used.

- **Set it**: this figure takes the place of the computed one on that day, in `jorch launch`, in the queue and in `jorch eta`, which
  names the question.
- **Keep the computed one**: a former correction of that day is taken back.

It holds from the midnight that begins its day, or from your answer when that day has begun, to the next midnight. A reset of the week
during that time ends it sooner, since your figure was meant for the former week; a reset before its day changes nothing. The other
days are computed as before, from what is then left. An answer given after the end of its day counts for nothing, as does one given
after a reset of the week that came, since the question, during its day.

Beside your other answers of the same day:

- A correction set after your yes or your no takes its place. Above it, the orchestrator may then ask you once more.
- A yes or a no given after a correction counts, as without it.
- **Keep the computed one** leaves a yes or a no of that day in force.

When what is used is unknown, a correction holds nothing back either.

### Which plans gain

Plans that share no file. Two that do are both launched, and jorch names the files: the second merge may conflict, and its run solves it. A
plan that builds on another one names it in `requires`, and waits until it is done.

Not for new entries at the top of a section of a `CHANGELOG.md`: jorch puts both there, the latest to land first, and the head is not
checked, reviewed or accepted again. Where the run does anything else to that file, a rename by either side included, or
another file is in conflict, the run solves it.

Checks and merges [take turns](#heavy-commands-take-turns), for all runs: the others wait. A merge is also judged with what was merged since the branch was made,
so two works that are green alone and red together are refused when one of the tests that ran shows it: with a
[`suite`](#your-own-project), every test of it.

### Heavy commands take turns

A whole test suite, browser tests, a production build: two of them at once can fill the memory, and turn a good work red. So one heavy work
is played at a time on the machine, for all repositories. The checks and the merges of jorch are such works. The agents are told to start
theirs with a second command, and you can do the same in a terminal:

```sh
jorch-heavy npm run check
```

It waits for its turn, saying for what (`waiting for the check of S4`), then runs the command where you are, and ends with its code. A
merge goes first, then the others, in the order in which they came. A command that lasts more than 60 minutes is killed, and the code is
then 124: do not start a server this way. Several commands in one turn: `jorch-heavy sh -c 'npm run build && npm test'`. What the command
leaves in the background is killed at its end. Only a process that has left both its process group and the environment that it was given
goes on.

**It gives way.** Once its turn has come, a heavy work runs at the lowest CPU priority, nice 19: the command of `jorch-heavy`, and all
that a check or a merge runs, its criterion and its tests. When they want the same processor, the agents and their quick commands go
first; an idle processor the heavy work takes whole. While it waits, it has the usual priority. Nothing is set, and a priority that
cannot be set only gives a `warning:` line. What such a command starts has this priority too, and never loses it: do not put behind
`jorch-heavy` what should outlive it, such as `jorch launch`.

**To allow more**, set `places` in the `config.json` of the state folder, beside `slots`. **To wait for another program** too, name a
command in `busy`: when it prints something and ends with 0, that program is at work and takes one place. This one sees the jobs of a GitLab
runner that runs them in Docker on the same machine:

```json
{ "slots": 4, "heavy": { "places": 1, "busy": ["docker", "ps", "-q", "--filter", "label=com.gitlab.gitlab-runner.type=build"] } }
```

It prints nothing when no job runs: the container of the runner itself has no such label. A heavy work waits for a job 30 minutes at most,
then goes beside it, and says so. The job never waits: one that comes during a heavy work plays beside it. With 2 places or more, the job
takes one of them, and a heavy work may go beside it. When this command fails, or takes more than 5 seconds, it counts as a no, and a
`warning:` line says why.

**To allow more only when there is memory for it,** add `free`. Here up to 4 heavy works are at work at once, and one goes beside another
only when at least 8 GB of memory are free:

```json
{ "slots": 4, "heavy": { "places": 4, "free": "8G" } }
```

`free` is a percentage of the memory of the machine from `1%` to `100%`, a size in `G` or `M`, or `"none"`, as `memory.total`: 1 GB at
least. A wrong one is named by a `warning:` line and counts as left out. Without it, nothing of what follows holds.

- **The first place never waits for memory,** so the works always go on.
- **What is free** is the smaller of two figures: the memory that the machine has available, and, when the
  [total of the sessions](#the-memory-of-the-sessions) is limited, what is left under that limit. The cache of files that is not in use
  counts as free.
- **After a work has begun,** no other one goes beside it for 20 seconds: what it runs, a render for instance, takes its memory only after
  some seconds.
- **Nobody passes one that waits** for memory, or for those 20 seconds: those behind it in the line wait with it. A merge still goes first.
  One that gives no sign of life is passed, and a merge that waits only for another merge holds nobody back. A merge that a heavy command
  runs takes no place, and never waits for memory.
- Whoever waits so says it once, `waiting for memory: 5.2 GB free, 8.0 GB asked, and none starts within 20 seconds of another`, and
  `jorch status` says `for memory` on its line of heavy works.
- When the free memory cannot be read, a work goes as without `free`, and a `warning:` line says so.

This is no guarantee. A work that grows after its first 20 seconds is not held back, so 8 GB may be too little beside a large render. Nor
is a program that you start without `jorch-heavy`. Both can still fill the memory: keep the [limits of memory](#the-memory-of-the-sessions),
which do not hold a program installed as a snap.

**Permissions.** The rule `Bash(jorch:*)` does not match `jorch-heavy`, which can run anything. Allow one command at a time, such as
`Bash(jorch-heavy npm run check:*)`. A rule that denies a command does not see it behind `jorch-heavy`.

Nothing forces an agent to use this command, and what it starts without it is not held back. When the file `heavy.db` of the state folder
cannot be opened, or when another process keeps it locked for 30 seconds, a heavy work goes without a turn, and a `warning:` line says so.

### Mutations, several at once

To see that the tests notice a mistake, one breaks the code on purpose: a **mutation**. It is **seen** when a test turns red.
`jorch-mutate` plays a list of mutations several at once, in copies of your files. The agents use it. So can you, on any repository:

```sh
jorch-mutate mutations.json
```

```json
{ "command": ["node", "--test"],
  "mutations": [
    { "name": "no limit", "file": "src/page.mjs", "old": "size > 100", "new": "false", "tests": ["test/page.test.mjs"] } ] }
```

Each mutation has a `name`, a `file`, the text to change (`old`), the new one (`new`) and its `tests`, a list of words that follow the
`command`. Without `command`, it is `node --test`. The command runs without a shell: for one, write `["sh", "-c", "...", "sh"]`. Paths are
relative, to the folder where you call it.

**The copies.** Each worker has its own copy of the working tree, the folder that holds `.git`, or without one the folder where you are. It
has the tree as it is: changes not committed, new files and ignored ones, such as `node_modules`, with `.git` left out, so tests that need
the repository itself fail there. Your tree is only read, even when `jorch-mutate` is killed. The copies go in `$TMPDIR`, or in the folder
that `--where <folder>` names, and are removed at the end, after `Ctrl-C` and after `SIGTERM`. A call that is killed outright leaves them,
and so does one behind `jorch-heavy` that is stopped, since `jorch-heavy` ends a work with `SIGKILL`: the next call removes them, from
`$TMPDIR` and from its own `--where`.

What a run leaves in its copy, even a run that ends with 0, could make the next one fail, and give a false "seen". So each run starts from a
copy that no run has used: before the next run of a worker, its copy is made again, from one more copy, made at the start, that no test runs
in: it shows your tree as it was then, even if you have changed it since. There is thus one copy more than workers. Each run but the first of
a worker costs one more copy of your tree, and finds nothing that an earlier run has built: what your tests build beyond what your tree had
at the start is built again each time. What a test leaves outside its copy, in your home folder or a database, stays.

The folder of the copies must be outside any git repository: when it, or a folder above it, once links are resolved, holds a `.git`,
nothing is copied. Else git in a copy would find that repository, and a test could change it. So that git finds yours in no other way, the
tests are not given `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_SHALLOW_FILE` nor
`GIT_CONFIG`, as a git hook sets some of them.

- A copy can still lead back to your files by an absolute path, as a Python `.venv` whose `.pth` names the tree does. A mutation is then
  "not seen" wrongly.
- Where `/tmp` is in memory, the copies count there. On a filesystem that can, a copy takes no room until it changes (reflink).
- Some tests refuse to run under `/tmp`, such as those of the box of OpenCode: name another folder with `--where`, outside any repository.
- A mutated file is dated after the present second, so that a build by date, such as `make`, builds it again, even one that your tree had
  already built. It may warn that the date is in the future.
- A copy adds about 30 characters to the paths, and a Unix socket takes 107 at most: tests that make one in their temporary folder may need a
  shorter folder.

**What it says.** It first plays the tests of the list without any change, each set of them as many times at once as its mutations will
play it. When one fails, it mutates nothing, says which one and ends with 1. Tests that fail only when played at once, such as on a fixed
port or one database, would give a false "seen": `--jobs 1` plays them alone. This check cannot see everything, two sets of tests that
share a port or a collision that comes only sometimes: for such tests, use `--jobs 1` too. Then it prints each verdict as it comes:

- `seen: <name>`: the command ended with another code than 0, for any reason, a syntax error too;
- `not seen: <name>`: it ended with 0;
- `not played: <name>: <why>`: the text is not there exactly once, the tests went over their time limit, 15 minutes unless
  `--timeout <seconds>` says otherwise, they were killed (a signal, or code 137, most often for lack of memory), or the file is not in the
  copy.

A last line counts them. It ends with 0 only when all are seen, with 1 otherwise, with 2 for a wrong list or option or a folder of the
copies in a repository, with 3 for a word that holds a secret, and with 128 and the number of the signal when one has stopped it.

**How many at once.** 4, or `--jobs <n>`, never more than half of the cores (1 at least), and never more than mutations. Each one is a whole run of its
tests, with its memory.

**Its turn.** It is one [heavy work](#heavy-commands-take-turns): it waits for its turn by itself, and the others wait for it. Behind
`jorch-heavy`, it takes no second place. It gives way as the other heavy works do, and is killed after 60 minutes, with code 124 when it
had no `jorch-heavy` around it: the verdicts already printed stay. Its command is what the list says: a permission rule for it lets
anything run, as one for `jorch-heavy`.

**Memory.** Measured on 12 mutations of `src/status.mjs` of jorch with `test/status.test.mjs`, on a machine of 20 cores that was busy with
other work, by adding up the memory (PSS) of `jorch-mutate` and all its processes every 0.1 s, plus the size of the copies, which were in
memory:

| At once | Time | Memory of the processes | Copies | Highest of the two together |
| --- | --- | --- | --- | --- |
| 1 | 259 s | 130 MB | 17 MB | 147 MB |
| 4 | 85 s | 386 MB | 42 MB | 428 MB |
| 6 | 62 s | 561 MB | 63 MB | 620 MB |

The verdicts were the same. The tree counted here is small, 8 MB: each copy costs what your tree weighs, `node_modules` included, and each
run costs what your tests take, so a large test suite takes much more. With 300 MB more of ignored files, 20,000 of them, the copies took
1.6 GB with 4 at once, and each copy made again added about 3 s to its mutation. The table dates from before the copy was made again for each
run: each run but the first of a worker now adds the time of one copy, which grows with the tree.

### The memory of the sessions

A command that overflows can take the whole machine, the desktop first. So the group of each session, of each push and of each tab of
OpenCode has a limit of memory, and all the groups together have a second one. None of them may use the swap. Without any setting, the
limit is 40% of the memory of the machine for a session, and 60% for all of them, never less than 1 GB. To change them, add `memory` to
the `config.json` of the state folder, beside `slots`:

```json
{ "slots": 3, "memory": { "session": "12G", "total": "70%" } }
```

Each is a percentage from `1%` to `100%`, a size in `G` or `M`, or `"none"`, which takes that limit out; the swap stays closed as long as
one of the two is there. A value that gives less than 1 GB, or of another form, is named by a `warning:` line and counts as left out.
Both are read at each start and resume. A session already open keeps its former limit, or none, until its next resume, and stays out of
the total if it had none. A new total is set at the next start, resume, push or tab, and then holds at once for all the sessions under
one: lowered below what is in use, it stops commands.

**What you see.** A command that goes over a limit is killed at once: it ends with 137, or `Killed`. The agents and their other commands
go on. The system kills the largest process among the commands, one after the other until there is room: that may be another command than
the one that asked for too much. `jorch-heavy`, `jorch task check` and `jorch integrate` then say so in one `warning:` line. An agent of
Claude Code is taken after its commands, unless it is larger than each of their processes by more than 30% of the limit that was
reached. When the system kills the agent itself, the session is `interrupted`: the orchestrator is told that it was most likely for lack
of memory, and resumes it. The orchestrator itself is brought back by `jorch resume`. A tab of OpenCode may end with its command.

- Two heavy works at once share the total. To hold one back while little is free, set `free` for the
  [heavy works](#heavy-commands-take-turns).
- A program installed as a snap, such as Blender from the Snap Store, leaves the group of its session: neither `memory.session` nor
  `memory.total` holds it, and the figures of the group of all sessions leave it out.
- Files in a `/tmp` that is in memory count until they are removed, whatever is killed. A session that has filled its memory so may end:
  remove them from another terminal, in its [temporary folder](#temporary-files), then it is resumed.
- `systemd-oomd`, where it runs, may still end a whole session under a long pressure.

**The processor.** The groups of all sessions are under one, `app-jorch.slice`, which jorch gives a CPU weight of 20, where another
application has 100. When jorch and applications of `app.slice`, such as a browser or a terminal, want the same processors, these get
most of them; what they leave, jorch takes whole. Against the shell of your desktop and the sound server, which are in `session.slice`,
this weight changes nothing. It is set with the limits of memory, at each start, resume, push or tab, and lasts until the machine
restarts. When it cannot be set, a `warning:` line says so, and all starts the same. It is not a setting of `config.json`, and it is
not set where no limit of memory can be.

### What you see

With three runs: three windows, each named after its plan, and the questions of each in its own window. `jorch status` lists every question
that waits for you, the oldest first, then each session, the slots and the queue:

```
slots: 3 of 3, held by S2 (greet-by-name), S3 (farewell), S4 (shout)
plan whisper has its go and waits: no slot is free, 3 taken of 3, by S2 (greet-by-name), S3 (farewell), S4 (shout)
```

A run that is dead, has reported or waits for your answer keeps its slot: its work is not over. The exception is a run whose trial
you have [put off](#put-a-trial-off), while nothing works there.

When something heavy works or waits, one more line says so, in the order in which they will go:

```
heavy works: 1 of 1, at work the command of S2 "npm run check" since <time>, waiting the merge of S3 since <time>; the check of S4 since <time>
```

One that waits for the other program of `busy`, or for [memory](#heavy-commands-take-turns), says so after its time: `, for memory`.

### Stop the queue

Withdraw the go of each plan that waits, from your own terminal: `jorch gate withdraw <plan>`. The runs that work go on. `jorch abandon`
ends one of them.

## The push of the trunk

jorch pushes nothing until you set it up for a repository. Then know what it means: **after a merge, the trunk leaves without asking you**, by
the next live session. The push takes the trunk up to the last merge of jorch, with every commit under it: ideas, briefs, your own commits,
and also a file that a later commit has removed. An idea alone makes no push. `jorch push <name>` by hand sends the whole trunk.

So set it up for **a private project only, and not one that its forge copies to a public one**: jorch cannot see such a copy. To publish
stays your act.

### Before you set it up

- Install [`gitleaks`](https://github.com/gitleaks/gitleaks), which reads what would leave: without it, nothing leaves.
- Install `glab`, for GitLab, or `gh`, for GitHub, and sign in: jorch asks the forge by it whether the project is private. With the forge
  `none`, no forge is asked.
- Know what the scanner does not see. It knows a list of forms of secrets. It does not read a text in UTF-16, a file that its default rules
  leave out by its name, such as a `.png` or a `package-lock.json`, nor what a file of Git LFS holds.
- Protect the trunk branch on the forge, in a way that still lets you push it.

### The setting

The key `push` of `config.json`, in the state folder (`~/.local/state/jorch/config.json`), names each repository by the name that `jorch repo
list` shows. Keep the other keys of the file.

```json
{
  "push": {
    "greetings": { "remote": "origin", "address": "git@gitlab.example.com:ada/greetings.git", "forge": "gitlab" }
  }
}
```

- `remote`: the name that git has for it;
- `address`: what `git remote get-url --push origin` prints, with the name of your remote. With a forge, it is ssh, or https on port 443;
- `forge`: `gitlab`, `github` or `none`. With `none`, no forge can say whether the project is private: the setting is your word
  that the remote is private.

### The first push

The first push is yours, in two calls, from your own terminal. The first one shows and sends nothing:

```sh
cd ~/greetings
jorch push greetings
```

```
project: https://gitlab.example.com/ada/greetings
its branches: none
would leave, to dev, which would be made: 2 commits, up to <commit>
files: jorch.json, src/greet.mjs, test/greet.test.mjs
Nothing was sent. If this is the right project, and all of it may leave: jorch push greetings --first
```

Read the three: is this the project, private and copied to no public one; are its branches the ones that you expect; may all these files and
commits leave. The line `its branches:` says, for each branch of the remote, whether this repository knows its last commit: a clue
that the address is the right one, which proves nothing in a folder made by a copy. What has left cannot be taken back. Then:

```sh
jorch push greetings --first
```

```
greetings: the remote holds <commit>, 2 commits were sent
```

A line that starts with `warning: no rules in .gitleaks.toml` says that the project has no rules of its own for the scanner: its default rules
are used. Another folder, trunk or address asks for a first push again.

### What you see, and what waits for you

`jorch status` has one line for the repository:

```
push greetings: pushed, nothing is left here only; CI green on ae7f921c since <time>
push greetings: 2 commits have not left, with 1 merge: the next live session sends them, or jorch push; CI never read: config.json gives the forge "none"
```

When a push is refused, the line says why, with a code. jorch tries again at the next merge, and every 10 minutes; `jorch push greetings`
tries at once. The orchestrator is told too, and tells you what is yours. These reasons are also in `waits for you`:

| Reason | What to do |
| --- | --- |
| `first-push` | make the first push, as above |
| `no-access` | a key or a password needs you: run `jorch push greetings` in a terminal, where git can ask |
| `signed-out` | sign in: `glab auth login --hostname <host>`, or `gh auth login --hostname <host>` |
| `no-scanner`, `no-command` | install `gitleaks`, `glab` or `gh` |
| `not-private` | jorch pushes to a private project only: take the setting out |
| `bad-config`, `other-address`, `same-address` | the setting and git do not agree, or two repositories push to one trunk: correct the one that is wrong |
| `no-branch` | the branch is gone from the remote: `jorch push greetings --first` makes it again |
| `rewritten` | the trunk has lost merges: read it, then `jorch push greetings` |
| `taken-off` | the remote no longer holds a commit that your trunk still has: take it off the trunk too, or give it again with `jorch push greetings` |

The [registry](registry.md#the-push-of-a-trunk) gives all the codes.

### The remote has moved

Somebody else has pushed to the branch. jorch never overwrites it, and says `remote-moved`:

```
push greetings: 2 commits have not left, with 1 merge: remote-moved: dev of greetings lacks 1 commit of its remote, <commit>: to be merged into it by hand or by a plan, never overwritten, since <time>; ...
```

Merge these commits into the trunk, from your own terminal, or let a plan do it:

```sh
git switch --detach dev
git fetch origin
git merge --no-ff origin/dev
git push . HEAD:dev
git switch main
```

Keep `--no-ff`, and **never a rebase**: jorch finds its merges by their commits, and a rebase makes other ones. This is not the case of [The
next plan](#the-next-plan), where `git rebase dev` moves only the commits that you have made and the trunk of this machine lacks.

### A secret

The scanner reads what would leave, and, once the first push was made, each merge of a run, of a talk or of a framing before it lands. A refusal
`secret` names each finding as `<commit>:<file>:<rule>:<line>`, never the text. At a merge, the session rewrites its own branch: the trunk
has none of it yet. When `gitleaks` is missing or fails, the merge goes on with a line that begins with `warning:`, and the push does not
leave.

**A false one.** Say so in the window of the session that is stopped, or of the orchestrator for a push. It asks you `Is this a secret?`, with
**It is a secret** or **It is none**. **It is none** lets these findings through in this repository, and the push or the merge goes on.

**A true one on the trunk that has not left.** With no run at work, rewrite the trunk from that commit on:

```sh
git switch --detach dev
old=$(git rev-parse HEAD)
git rebase -i --rebase-merges <commit>^
git update-ref refs/heads/dev HEAD "$old"
git switch main
```

In the editor, on the line of that commit, change `pick` to `drop` to lose the commit, or to `edit` to take out the secret alone: then edit
the file, `git add <file>`, `git commit --amend --no-edit` and `git rebase --continue`. A new commit on top does not do, since the former one
would leave too. `git update-ref` refuses if the trunk has moved meanwhile: start again. When merges of jorch were rewritten, it says
`rewritten` and waits: read the trunk, then `jorch push greetings`.

**A true one that has left.** Change the secret itself first, where it was made: what has left cannot be taken back. To take it out of the
history too, rewrite the trunk as above, then push it yourself, by force, which your forge may forbid on a protected branch:

```sh
git push --force-with-lease origin dev
```

Until then jorch says `remote-moved`, and it never forces. After it, `jorch push greetings` finds nothing left to send.

### Hold the push, or stop it

To hold it for a while, say it in a session, `Nothing leaves tonight`, as an [instruction](#restrict-several-sessions) that blocks `push`:

```
push greetings: 2 commits have not left, with 1 merge: instructed: instruction I1 blocks every push: "Nothing leaves tonight", since <time>; ...
```

Your own `jorch push` still goes, with a `reminder:`. To stop it, take the repository out of `push` in `config.json`.

### The CI of the trunk

With the forge `gitlab` or `github`, jorch also reads the CI of what the remote holds: the runs that a push of the trunk branch has started.
With `none`, it reads nothing.

```
push greetings: pushed, nothing is left here only; CI green on ae7f921c since <time>
push greetings: CI red on a342858d since <time>: <page of the run>, merges since the last green: greet-by-name (a342858d); pushed, nothing is left here only
```

- **green**: all that ran has passed; **red**: something failed; **running**: not over;
- **none**: no run at all, 5 minutes after the push; **unknown**: canceled, skipped or waiting for somebody, or not over after 3 hours.
  Neither is green nor red. The word of the forge follows `unknown`.

A CI that jorch cannot read, signed out for example, is said on the same line, with the reason.

A red is told once: the orchestrator tells you, with the page of the run and every merge since the last green, none of them blamed, and
proposes a plan that repairs it. When no green was seen yet, the red may be older than all of them. It is not told again until a green.
jorch does not play it a second time, names no owner, asks no question and reverts nothing; launches and merges go on.

For jorch to read it, your CI:

- runs at a push of the trunk branch, also while a request is open on that branch;
- on GitLab, has `workflow:auto_cancel:on_new_commit: none` for that branch, since the default may cancel the pipeline of the push before;
- on GitHub, has no `concurrency` group on that branch, which cancels a run that waits, nor one with `cancel-in-progress`;
- is better light.

When you want the work of the trunk in your main branch, ask the orchestrator: on a private project, it opens the request from the trunk to
the main branch, and merges it on your yes once its CI is green.

## Pay with an API key

With `--api-key-file`, an API key of Anthropic pays for every session that jorch starts from then on: the orchestrator, the runs, the talks,
the framings, and the agents that they start.

**Warning: the agents can read the file of the key.** They run as you do. So make a key for jorch alone, in a workspace that has a [limit of
spending](https://platform.claude.com/docs/en/manage-claude/workspaces#setting-workspace-limits), and delete it when you are done.

The key needs **purchased credit** on its account, unless its organization is invoiced. The monthly API credits that come with some
subscriptions [do not cover Claude Code](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers), so they do not pay
for these sessions.

1. Make the key in the [Console of Anthropic](https://platform.claude.com/settings/keys).
2. Make a file that only you can read, open it in your editor, and put the key there, alone. This way, the key is not in the history of your
   terminal.

   ```sh
   mkdir -p ~/.config/jorch
   touch ~/.config/jorch/api-key
   chmod 600 ~/.config/jorch/api-key
   ```

3. Only if **Claude Code was never logged in** on this machine: a key alone is enough, but plain `claude` would stop at the choice of a
   login. Make a second file, which tells it where the key is:

   ```sh
   cat > ~/.config/jorch/key-settings.json <<END
   { "apiKeyHelper": "cat '$HOME/.config/jorch/api-key'" }
   END
   ```

   You need it for your first [question of trust](#trust). After that, plain `claude` is enough in the other repositories.
4. **Sent here by [Who pays](#who-pays)? Go back there now**: the guide starts the orchestrator later. Otherwise, in a repository that is
   ready and [trusted](#trust), start it with the key. Add `--replace` if there is one already. The path must be absolute; your shell
   makes it so from `~`.

   ```sh
   jorch start . --permission-mode auto --api-key-file ~/.config/jorch/api-key
   ```

   A second line says who pays: `the key of <path> pays for this session and for those started from now on. The agents can read this file.`
   If a line that starts with `warning: ` comes before, read it first: another account may pay, or others can read the file.

### What to know about the key

- **A settings file of Claude Code can win over it**: your own `~/.claude/settings.json`, or the `.claude/settings.json` or
  `.claude/settings.local.json` of a repository. This is what was seen with each variable set under `env` in one of them:
  - `ANTHROPIC_BASE_URL`, the address that Claude Code calls: everything goes to that address, **your key included**.
  - `CLAUDE_CODE_USE_BEDROCK`: your key is not sent, and your AWS account pays. The variables that choose another provider, such as
    `CLAUDE_CODE_USE_VERTEX`, were not tried.
  - `ANTHROPIC_AUTH_TOKEN`: this token is sent beside your key. Who pays was not tried.
  - `ANTHROPIC_API_KEY`: Claude Code asks once, `Do you want to use this API key?`. After **No**, the default, your key alone is sent.
    After **Yes**, both are, and in the one try that was made, the other key paid.
- **`jorch start` warns you** when one of these three files sets such a variable, and starts all the same. It names the variable and the
  file. It does not see the settings that an organization manages, those that are only on the trunk, which the runs read, nor those of
  another repository where you open a talk or a framing.
- **To let your key pay**, take the variable out of `env`, on the trunk too if the repository sets it, then start the orchestrator again
  with `--replace`. If your company wants its own address there, keep it only if this address may have your key.
- **A start that waits, then fails after 2 minutes** (`start-failed`), may be this question about `ANTHROPIC_API_KEY`, left without an
  answer in the window. Run the command of [Trust](#trust) once more in the repository, answer, type `/exit`, and start again.
- **A session keeps its payer** until its end, even resumed or reopened, and the one that takes over from it pays the same way. To
  change the payer of the next sessions, start the orchestrator again with `--replace`, with the option or without it. The
  commands that jorch gives you repeat the option.
- **Missing, empty or unreadable**, the file is refused (`no-key`), and nothing is started.
- **No Chrome.** A key does not go with [Claude in Chrome](#a-talk-with-chrome), which needs a subscription: `--chrome` is refused
  (`no-chrome`).
- **Removing the file does not stop an open session**: it goes on with the key that it has read. It only prevents starts and resumes. To
  stop a session, see [Stop everything now](#stop-everything-now).
- **Refused by Anthropic**, the key makes the turn fail after 4 to 5 minutes, during which `jorch status` shows a turn under way. Without
  credit, it fails at once. Your subscription never pays instead. `jorch status` then says `paid by the key of <path>` and what to check.
  Once this is settled, type `go on` in the window of the session: a run in which you wrote is then closed on your yes only, given
  then or ahead.
- jorch keeps the path of the file, and shows it in the commands and the notices of `jorch status`. It never keeps, prints or logs the key.
- A key that is deleted, or that reaches its limit, while a session works was not tried.

## When a conversation is full

The conversation of a session has a limited size, its **context**. When it is nearly full, Claude Code replaces it by a summary,
and details are lost. Before that, the orchestrator, or a run, hands its job over to a fresh session: a
[**handover**](concepts/handover.md).

`jorch status` shows the size of each conversation, in tokens: `context: 212345`, or `unknown` when jorch cannot read it, just
after the start or a compaction for example. At 200,000 tokens, and again at every 50,000 more, jorch tells the session, which
chooses its moment. To have it done earlier, say so in its window: `Hand over`. With a model whose window is not well above
200,000 tokens, Claude Code compacts before that size is reached, and only you or the session start a handover.

The session writes a short note of what jorch does not record, such as what it meant to do next, and starts its successor in a new
window. It keeps the job until the successor has taken it over. You have nothing to do.

**The orchestrator.** The runs go on and report to the new one. The former one stays open, and can do nothing more:

```
S2 run GREET-BY-NAME: active
  context: 31250; plan greet-by-name: running, 1 of 5 attempts, launched 40 min ago; interactive: no
  in flight: turn running, background 0, files 2, commits 0
  closure: refused: not-reported: S2 has no current report
S3 JORCH: active
  context: 24800
S1 JORCH: relieved by S3
  context: 212345
  closure: jorch close S1
  next, for the orchestrator: announce its closure. Why: the human has not agreed to close S1: jorch gate ask closure --session S1 --announce, or the human runs jorch close S1
slots: 1 of 3, held by S2 (greet-by-name)
```

The new orchestrator always proposes to close the former one. It says so in its window at once, whatever runs, and you answer `yes`,
or `leave it open`. Kept open, it is not proposed again. A question shows only when your words are not enough.

A question that was open in the former window lapses: an answer given there decides nothing any more. The new orchestrator asks
again what still matters, once you have written in its window. A choice that you had answered in your own words is not asked again,
unless its yes opens an act: the new one goes on with the talk. You can also close the former one yourself, at any time. Its
conversation is kept either way.

```sh
jorch close S1
```

**A run** hands over in the same working copy and on the same branch. Its files stay as they are, committed or not, and no attempt
of the go is used. The former session is stopped and closed at once. The new one asks again the questions that it cannot go on
without, but not a choice that you have answered in your own words, unless its yes opens an act. The branch and the folder keep the name of the first session, `S2` here, although the run now has another address. A run
cannot hand over under an instruction that blocks `launch`: it says in its report if it cannot go on.

**A talk or a framing** is not handed over: it says where it stands, and you start another one.

**If a handover fails**, because the new session does not start or has not taken over after 10 minutes, the former one keeps the
job and is told why. After a second failure in a row, `jorch status` tells you too.

### A night of handovers

Over a long night, the orchestrator may hand its job over several times. To find one window in the morning, not five, give your
yes ahead. Say it in the window of the orchestrator, with an end if you want one:

```text
Close the finished ones yourself until tomorrow at eight
```

The orchestrator records your words with that end, with no question, and says what it covers, what it leaves out and how to take it
back. Given without an end, it stands until you take it back, through every handover. It covers each finished talk, framing, run
and former orchestrator, those finished before your yes too, and the ones finished later. A talk, a framing or a run, reopened or
not, is covered once it has reported `done`, with its turn over, nothing in its background, no question open or waiting for it, all
its work on the trunk, and nothing written there since that report: what you wrote before does not count. From then on, each closure is said in one line, with what the report left open, even while a run is
live. `jorch status` shows the yes as long as it is in force, with its end in UTC:

```
yes given ahead G3: each finished talk, framing and run whose work is all on the trunk, and each former orchestrator, may be closed without a question, until 2030-01-31T08:00:00.000Z: jorch gate withdraw G3 takes it back
```

**It ends** at the hour that you gave, without a word. **To take it back** before that, either:

- say so in the window of the orchestrator. It asks you the question of the yes ahead, and the former yes is over as soon as it
  asks, whatever you answer. Answer **Ask me each time**;
- or run `jorch gate withdraw G3` in your own terminal, with the number that `jorch status` gives.

**Nothing is closed this way**, and you are asked or told:

- a session in which you have written since its report or its note, since those words are not in it, or where jorch cannot tell who
  wrote;
- a session that you have said to keep open, even once it has reported again, or about which you answered in words of your own. A
  run that you keep open, or one that you answered **Keep it open**, asks its own question even when you have not written there;
- a report `blocked` or `question`: the session asks you;
- work that is not on the trunk. The orchestrator asks you about such a talk or framing, and a yes keeps its working copy;
- a session with something waiting for it: jorch tells the orchestrator once it is over, and it closes then. A run in which you have not written is sent back to it
  instead, as without any yes;
- a session with a question on your screen, its closure question included: your answer decides.

`leave S3 open` works for a run too, before its report or after it, and follows it through a handover.

## From a conversation of Claude Code

You may open Claude Code by yourself, in any folder, and ask it about your work, from a tablet for example. jorch has not started such a
conversation, and lets it do three things only:

- **read**: `jorch status`, `read`, `show`, `export`, `version`, `eta`, `cost`, `lessons`, `leftovers`, `gate list`, `repo list`,
  `request --list`, `brief --check`, and `jorch delegate` [without `--send`](#ask-another-model) or `--forget`;
- **record an idea**: `jorch idea "<title>"`. The list says `by the human`, since jorch cannot tell who has typed.
  `jorch idea --list` and `jorch idea --show` are open there too;
- **bring the orchestrator back**: `jorch resume`, without an address. When it is gone, `jorch status` prints `jorch resume S1`, or the
  number that it has: leave that address out there. The second command that it prints, `jorch start`, is for a terminal.

Every other command is refused with `human-only`, and `jorch delegate --send` and `--forget` with `no-session`: type them in a terminal.
A command that you type there with `!` is refused too: it runs in the same environment, and nothing can tell the two apart. A
conversation of a session that you resume by hand is another matter: jorch refuses it every command but `jorch version`, with
`resumed-by-hand`.

jorch knows such a conversation by the variable `CLAUDE_CODE_SESSION_ID`. A tmux server that was started from a conversation gives it to
all its windows, and a terminal there is refused like the conversation. `echo $CLAUDE_CODE_SESSION_ID` then prints something: open another
terminal, outside that tmux.

## Stop everything now

Each session runs in a group of systemd, with all that it has started. This lists the groups:

```sh
systemctl --user --no-pager list-units 'jorch-*'
```

Their names begin with that of your tmux server, `jorch-1a2b3c4d` for example. Put yours, and this stops all the sessions at once, in the
middle of what they do:

```sh
systemctl --user stop 'jorch-1a2b3c4d-*'
```

The command prints nothing, even when the name is wrong. So check with `jorch status`: every session must say `interrupted`. The windows are
closed. Nothing is lost: files, branches and gos stay. To go on, bring the orchestrator back: `jorch resume`. From a terminal, this takes
you to its window. The orchestrator then resumes the others by itself.

To end one session for good instead, use `jorch abandon <session>`: it stops at once, and its files are kept. Do not stop the group of a run
for that: the orchestrator would resume it within seconds. To let the runs finish and start nothing more, see [Stop the
queue](#stop-the-queue).

## When something goes wrong

A refusal is one line, `refused: <code>: <reason>`. What you asked was not done, and the reason says what to do.

| What you see | What to do |
| --- | --- |
| `which-repository` | add `--repo <name>`, or run the command from the folder of a repository |
| `ambiguous-plan` | write the plan with its repository, as the reason gives it |
| `moved` | the folder of a repository is gone: `jorch repo move <name> <new path>`. Until then a session at work there cannot use git, and its files stay. If another repository stands in the former folder now, add it under a name of its own: `jorch repo add <path> --name <its name>` |
| `not-moved` | the former folder still holds the repository: move it, or put it elsewhere first |
| `other-repository` | the new folder is another repository, a copy or a clone, or it lacks commits that jorch knows: give the true folder. If a commit that the reason names was undone there, add `--without <commit>` to `jorch repo move`, once for each |
| `plan-tier` | the policy gives no model to that tier: ask one that it names, or give it one |
| `unknown-model` | the go names a model that OpenCode does not list: give one of those that the reason names |
| `not-listed` | list the repository under `opencode` in `config.json`, if it may leave |
| `no-program` | a program or a card that `config.json` gives to OpenCode is not on this machine: see [its programs](opencode.md#the-programs-of-a-repository) |
| `no-writer`, `nothing-to-say`, `prompt-too-long` | of `jorch task write`: no go names a writer or Claude finishes; nothing to ask without `--file`; shorten the text of `--file` |
| `git-too-old` | OpenCode writes with git 2.41 or later: update git, or give the go without `--writer` |
| `no-identity`, `converted-files` | of `jorch task write`, before anything is sent: see [the writer](opencode.md#when-it-is-refused) |
| `head-moved`, `merge-failed` | the work is in the commit that the reason names: see [the writer](opencode.md#when-it-is-refused) before merging it |
| `question-too-long` | Claude Code would not show that question: take off the characters that the reason counts |
| `texts-red` | the command `texts` of `jorch.json` is red on this text alone: correct what its output names |
| `not-trusted` | run `claude` once in the repository itself, and accept: to trust the folder above it is not enough. If you set `CLAUDE_CONFIG_DIR`, run `env -u CLAUDE_CONFIG_DIR claude`. With a key, the reason gives [another command](#trust) |
| `no-key` | the file of the key is missing, empty or unreadable: correct it, then run the same command again |
| `no-chrome` | an API key pays for the session, and Chrome needs a subscription: start it without `--chrome`. For a go already given, ask it again without |
| `instructed` | an instruction of yours forbids it: lift it, or wait for its end. `jorch status` shows it |
| `secret` | of a text that you give to jorch: take the secret out, or write a placeholder such as `<password>` in its place. Of a merge or a push: see [a secret](#a-secret) |
| `trunk-checked-out` | `git switch --detach` in the checkout that it names |
| `prerequisite` | a plan that it `requires` is not done: run that one first |
| a plan does not start | `jorch status` says on its line what it waits for |
| a command ends with 137 or `Killed`, or `warning: the system has killed a process of this session for lack of memory` | it has most likely gone over a [limit of memory](#the-memory-of-the-sessions): make it smaller, or raise the limit |
| `waiting for the check of S4`, `for the merge of S4`, `for the command of S4` | no refusal: a [heavy work](#heavy-commands-take-turns) waits for its turn. `jorch status` shows them all |
| `waiting for memory: ... GB free, ... GB asked` | no refusal: a heavy work waits for its turn until [enough memory is free](#heavy-commands-take-turns). If it lasts, close what takes the memory, or lower `heavy.free` |
| `warning: the free memory cannot be read` | the work goes on, as without `heavy.free`. The line names what cannot be read |
| `reservation-lost` | a check or a merge has lost its place to another one, after 2 minutes past its limit, as when it was stopped by `Ctrl-Z` or when the machine slept: run the same command again |
| `warning: ... heavy.db cannot be used` | the work goes on, without a turn. If it stays, look at the right to write in the state folder and at the free space, or remove `heavy.db`, and the files whose name begins the same, when nothing heavy runs |
| `jorch-heavy` is not found | in the folder of jorch, `npm link` once more, or the second link [made by hand](#if-npm-link-is-refused) |
| `jorch-mutate` is not found | the same, for `jorch-mutate`. Until then, the agents break the code by hand, and say so |
| `live-run` | the folder of jorch is newer than the registry, as after an update that was cut: `jorch update HEAD` finishes it, and ends no run |
| `newer-registry`, `newer-run` | jorch was perhaps updated while the command ran: run it again. If it stays, the version of the folder of jorch, or the one given to `jorch update`, is older than the registry or than a live run. `newer-run`: end the runs that the newer one started, then `jorch update <tag>` again, and put no copy of the registry back. `newer-registry`: see [Going back](#going-back) |
| `old-hooks` | that session was started before a version that needs new hooks: close its window, then run the command that the reason gives |
| `no-copy` | the registry could not be copied, so nothing was upgraded: look at the free space and at the right to write in the state folder |
| `bad-config` | correct `config.json` of the state folder: the orchestrator launches nothing until then |
| `no-user-manager` | systemd does not answer: see [what the machine needs](#1-what-the-machine-needs) |
| `not-withdrawable` | `jorch gate withdraw G<n>` takes back only the go of a need or the yes given ahead. The reason says what the question `G<n>` is and what ends it, such as its answer or the withdrawal of a plan, or that it is over |
| `gate-open` | a session cannot be closed while a question of it waits: the reason says which, where, and what ends it |
| `human-only` | the command is yours: type it in a terminal. From a [conversation of Claude Code](#from-a-conversation-of-claude-code) that jorch has not started, most commands are |
| `lease-held` | an orchestrator is already recorded. If its window is gone, `jorch resume`. If that fails, or if you want a fresh one, add `--replace` to `jorch start`, with `--api-key-file` again if a key pays |
| the orchestrator is gone | `jorch resume` brings it back with its conversation. If that fails: `jorch start . --permission-mode auto --replace`, with `--api-key-file` if a key pays |
| the orchestrator forgets what you said or repeats itself | say `Hand over` in its window. If it cannot, start a new one with that `--replace` command. The plans, the gos, the runs and their questions are in the registry; only a question of the former one itself is lost: name that plan again |
| `not-orchestrator: nobody holds the job` | there is no orchestrator to resume: run the `jorch start` command that the reason gives |
| `warning: tmux has failed to show the window of S1` | what you asked is done: try `jorch show S1`. A session that is still being started has no window yet |
| `relieved` | that session has handed its job over: go to the one that the reason names |
| `start-failed` | the agent ended before it was ready. The reason gives its exit code and the last lines of its window. When its command was missing, as during an update, jorch has already waited 10 seconds, and no attempt of the go is used: try again. After a wait of 2 minutes, with a key, see [What to know about the key](#what-to-know-about-the-key) |
| the machine has restarted | `jorch resume`: the orchestrator finds the other sessions `interrupted`, and resumes them with their files. If the resume fails, start it again with `--replace`: `jorch status` gives both commands |
| `waiting` in `jorch status` | a question or a permission is open in the window of that session: `jorch show S1`. Or a [trial](#try-the-work-before-it-is-merged) waits for you: `jorch try S1`, or `jorch try S1 --later` to [put it off](#put-a-trial-off) |
| `not-tried` | the run cannot ask for your yes yet: run the `jorch try` of its message, or say in its window that you have [tried](#try-the-work-before-it-is-merged) |
| `no-trial` | of `jorch integrate`: the run writes its trial first, then merges, and you have nothing to do. Of `jorch try`: nothing is to be tried at that address: `jorch try` lists the trials that wait. After a change of the work, wait for the run to show it again; after `jorch gate withdraw`, give the go again |
| `dirty-worktree` from `jorch try` | files are not committed in the working copy of the run: say so in its window, with the files that the reason names |
| `bad-trial` | nothing: the run has written a wrong file for `jorch trial`, and corrects it |
| the orchestrator says that a turn ended on an error | go to the window of the run and type `go on`. It is then closed on your yes only, given then or ahead |
| a run whose work is merged cannot be closed, even after a resume | `jorch abandon S2`. Its plan stays done, its worktree is kept |
| a report `blocked` because the plan is wrong | `jorch abandon S2`, correct the plan on the trunk, give a new go |
| you changed your mind | `jorch gate withdraw greet-by-name`: nothing more is started or merged. For the go of a need, `jorch gate withdraw G<n>` |
| `ambiguous-name`, `ambiguous-addressee` | a plan is named like a question (`G1`), like a session (`S2`), `JORCH` or `MAIN`: the reason says what to type instead |

`jorch try`, `jorch start`, `jorch talk`, `jorch frame`, `jorch update`, `jorch repo add`, `jorch repo move`, the first `jorch push`,
`jorch gate withdraw`, `jorch idea --drop`, `jorch reopen`, `jorch abandon` and the `jorch resume` of the orchestrator are yours: run them in a terminal
of your own. jorch refuses them to a session, except `jorch update` and `jorch abandon`, to carry out what you have decided in a
question. To a [conversation of Claude Code](#from-a-conversation-of-claude-code) that it has not started, it refuses more.

An abandoned run keeps its worktree and its branch, merged or not. `jorch abandon` prints the path. Once you no longer need them
(after a handover, the branch has the address of the first session):

```sh
git worktree remove --force <path>
git branch -D S2
```

`jorch export` prints the whole registry as text, history included: see [the registry](registry.md).

## Limits worth knowing

What jorch does not do is in the [README](../README.md#known-limits). These are smaller, and can surprise:

- A file that git ignores is deleted with the working copy of a closed run, without a word. A changed file that a
  mark (`assume-unchanged`, `skip-worktree`) or a setting of git hides from your `git status` is not: jorch names it, and waits.
  [Two exceptions](coverage.md#known-limits) go without a word too: a change of mode where `core.fileMode` is `false`, and what a `clean`
  filter takes out.
- An agent that starts a heavy command without `jorch-heavy` takes no turn. Nor does the CI
  wait: one of its jobs may begin beside a heavy work.
- Two changes that are green alone and wrong together are seen only by the tests that run at the merge.
- After a task that failed twice, a new go on the same text gives that run no third try: abandon it, and launch the plan again.
- Work that reached the trunk through another commit, by a cherry-pick of yours for example, cannot be merged again: abandon the run.
- When jorch cannot read the conversation of a session, it cannot tell whether you wrote in it, and does not close it: abandon it.
- A framing is kept from your rules by their paths only. A file that `CLAUDE.md` imports is merged like any document when `documents` lists
  it.

The [coverage table](coverage.md) says which failures the tests of jorch cover, and which only partly.

## Update jorch

As long as the version is `0.y.z`, `y` goes up when the registry, a command, `jorch.json` or the plan format changes, and `z` for the rest.
`jorch update` installs a version while your sessions work: none is stopped, no window changes, and the next command of each session runs
the new code. From 0.1.0, which has not this command, see [below](#from-a-version-without-the-command).

In a terminal of your own, with the folder that you cloned and the tag that you want, here `v0.3.0`:

```sh
git -C <folder of jorch> fetch --depth 1 origin tag v0.3.0
jorch update v0.3.0
```

Keep the first command whole: in a clone made as this guide says, `git fetch` alone does not bring a new tag. Only if you cloned without
`--depth 1`, leave it out here too: it would cut the history of your clone. jorch itself fetches nothing.
You can also ask the orchestrator: it shows what the version brings and changes, and your yes installs that very commit, once.

What the update does, all or nothing:

- it waits for each start, check, merge, removal of a worktree and push that is under way, and for what OpenCode writes for a plan. It says
  for which one. After 60 minutes it gives up (`in-progress`), with nothing done: run it again when less is at work;
- when the registry has to change, it first copies it beside itself, as `registry-<schema>-<date>.db` in the state folder, readable by you
  alone. It prints the path. No copy is ever removed: delete the old ones yourself;
- it moves the folder of jorch to the commit. git then says `detached HEAD` there: this is normal;
- it tells each session at work whose instructions have changed where to read the new ones. They are in the folder of jorch: in the modes
  `manual` and `acceptEdits`, Claude Code asks you first in the window of that session, so say yes there. In `auto` it does not ask.

Read what it prints. It names each session to resume, if the version needs new hooks in Claude Code: until its window is closed and it is
resumed, such a session can do nothing (`old-hooks`). Most versions need none. It also says when to run `npm link` once more, for a new command;
if you made the links by hand, make the new one [the same way](#if-npm-link-is-refused). For the orchestrator, `jorch resume` without the
address does too.

If it was cut, by a power failure for instance, commands may be refused with `live-run`: type `jorch update HEAD`, which finishes it. If
it says that files are changed in the folder of jorch (`changed-files`), it names them, with the command that puts them back. When git does
not see the change, the command only makes it visible: type it, then the update again, which gives the next one. The one that puts files back
leaves the files that the new version adds, if git had written some: the next `jorch update` then fails (`update-failed`), and git names
them as untracked. Remove them, and run it again.

### One fix without the rest

To take one commit of jorch and leave the others, make a branch at the commit that is installed, in a worktree apart. **Never work in the folder of jorch itself**: every
session runs its code.

```sh
git -C <folder of jorch> fetch origin <the branch that has the fix>
git -C <folder of jorch> worktree add -b one-fix ../jorch-one-fix "$(git -C <folder of jorch> rev-parse HEAD)"
cd <folder of jorch>/../jorch-one-fix
git cherry-pick <commit of the fix>
npm run check:all
```

When npm answers `Missing script: "check:all"`, the commit is older than that script: run `npm ci`, then `npm run check`, which played
every test then. Once the check is green, install the fix:

```sh
jorch update one-fix
```

Once it is installed, and before any other update, remove the worktree and the branch, whose name the next fix takes again. The folder of
jorch stays on that commit, without a branch:

```sh
git -C <folder of jorch> worktree remove ../jorch-one-fix
git -C <folder of jorch> branch -d one-fix
```

The next update takes a tag or the trunk, as usual. Do not take alone a fix that changes the registry, that is one with a new step in
`SCHEMAS`: the next version could give the same number to another step.

### From a version without the command

`jorch version` of 0.1.0 prints no `hooks`, and `jorch update` does not exist there. This update is the last one that needs the runs ended:

1. End every run, by its closure or by `jorch abandon`: the registry is not upgraded while one is live (`live-run`).
2. Close each former orchestrator that is still open, with `jorch close <address>`. Then type `/exit` in the window of the
   orchestrator, and of each talk and framing.
3. In the folder of jorch, take the tag of the new version, here `v0.3.0`. Without `--depth 1` if you cloned without it:

   ```sh
   git fetch --depth 1 origin tag v0.3.0
   git switch --detach v0.3.0
   ```

   Then `npm link` once more: a new version may bring a new command, as this one brings `jorch-heavy` and
   `jorch-mutate`. If you made the link by hand, make the new ones [the same way](#if-npm-link-is-refused).

4. Bring the orchestrator back, with its address. It keeps its conversation and its payer. This first command upgrades the registry, and
   leaves the copy of before in the state folder:

   ```sh
   jorch resume S1
   ```

   If that fails, start a new one in your repository, with `--api-key-file` if a key pays:
   `jorch start . --permission-mode auto --replace`.

5. The orchestrator resumes the talks and the framings that you left open. If `jorch status` still says `interrupted` for one, resume it
   yourself, by its address: `jorch resume S3`.

### Going back

When both versions print the same schema (`jorch version`), the registry stays as it is: put no copy back. End the live runs that the newer one
started, by their closure or by `jorch abandon`, since the former one refuses them (`newer-run`), then give the former tag to `jorch update`.

When the schemas differ, the former version refuses the registry (`newer-registry`): do steps 1 and 2 above again, take its tag with
`git switch --detach`, and put the copy back in place of `registry.db`, in the state folder:

```sh
cp ~/.local/state/jorch/registry-<schema>-<date>.db ~/.local/state/jorch/registry.db
```

What was done since is forgotten, but the working copies and the branches of the sessions started since are still there, and their addresses
will be given again: jorch then refuses to start (`worktree-conflict`). Look first for work that you want to keep, then remove them with the
two commands for [an abandoned run](#when-something-goes-wrong).

## Remove jorch

1. `jorch status` shows what is open. End each run, talk and framing with `jorch abandon <session>`, close a former orchestrator
   with `jorch close <address>`, then type `/exit` in the window of the orchestrator. `jorch status` still shows it, as
   `interrupted`: this is fine.
2. Remove the command, then the state folder. **It holds the working copies of the sessions**: look first for files that you want to keep.

   ```sh
   npm rm --global jorch
   rm -r ~/.local/state/jorch
   ```

   If you made the links yourself: `rm ~/.local/bin/jorch ~/.local/bin/jorch-heavy ~/.local/bin/jorch-mutate`.
3. In each repository where you used it, let git forget these copies, then look at the branches of the sessions that were not merged. They
   are named `S1`, `S2` and so on:

   ```sh
   git worktree prune
   git branch --list 'S[0-9]*'
   ```

   `git branch -D <branch>` deletes one. The trunk, `jorch.json` and the plans are yours.
4. Delete the folder `jorch-<id>` of `/tmp`, or of your `TMPDIR`, which holds the temporary files of the orchestrator.
5. Delete the folder of jorch and, if a key paid, `~/.config/jorch`, then the key itself in the Console of Anthropic.

Claude Code keeps the conversations of the sessions in its own folder, `~/.claude`, like all the others.
