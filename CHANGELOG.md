# Changes

Each entry names its part of the guide, `docs/getting-started.md`, unless it names another document.

## [0.3.0]

This version waits for you less, and stops more by itself. You try a work with one command, before its merge or after it, and one standing yes
closes all that is finished. A talk lands the work that you accept in it, and another agent, OpenCode, can give an opinion or write the code of a
plan. jorch now holds a merge whose review has a serious finding, asks you before a day uses up your week, and hides the secrets that it knows
in the output of your commands.

### When you upgrade

- **The way.** From 0.2.0, `jorch update` stops no session, and none has to be resumed. Those that are open get their limits of memory, their
  temporary folder and `/jorch:status` at their next resume. They read the Claude quota only from then on too: until one is resumed, or a new one
  started, and has ended a turn, the ceiling of the day holds nothing, and a launch only gives a `warning:`. See "Update jorch" in the guide,
  `docs/getting-started.md`, and, from 0.1.0, "From a version without the command".
- **The registry goes from schema 7 to schema 10.** jorch copies it first, and that copy is the only way back: what was done since is then
  forgotten. See "Going back".
- **The console first.** A program that reads the registry must know schema 10 before jorch changes it. With jorch-console, install its 0.3.0,
  then this version.
- **What 0.2.0 refuses.** The keys `texts` and `suite` of `jorch.json`, and `acceptance: after` in a plan, are errors for an older version. Update
  jorch wherever the repository is used before you write them, and take them out before you go back.
- **`notCode` means more.** It said which files need no test. It now also says which ones a talk may land on your yes alone, without a review.
  Read your list again if it holds programs. See "Land what a talk has made".
- **A yes given ahead covers runs too,** from the update on if one is in force. See "A night of handovers".
- **You try before you are asked.** With `acceptance: yes`, the question comes only once you have run `jorch try <session>`, or said in the
  window of the run that you have tried. See "Try the work before it is merged".
- **A ceiling of the day** holds the plans that the orchestrator launches, when a subscription pays. `"quota": "none"` in `config.json` takes it
  out. See "The ceiling of the day".
- **Limits of memory** hold without any setting: 40% of the memory of the machine for a session, 60% for all, without swap. They need systemd 253:
  below, a warning says that there are none. `"memory": { "session": "none", "total": "none" }` in `config.json` takes them out. See "The memory
  of the sessions".
- **Chrome only when you ask for it,** with `--chrome`, for a talk or a framing. No session takes it from the setting of `/chrome` any more. See
  "A talk with Chrome".
- **A conversation that jorch has not started no longer acts for you.** A Claude Code that you open by yourself may read, record an idea and
  bring the orchestrator back. The rest is refused (`human-only`), a command typed there with `!` included: use a terminal. See "From a
  conversation of Claude Code".
- **A new command, `jorch-mutate`,** asks for `npm link` once more in the folder of jorch, or for a link made by hand. See "Install jorch".
- **git 2.41** is needed to have OpenCode write the code of a plan. The rest still takes git 2.38.
- **The share of your OpenAI quota is shown only if you ask for it,** with `"quota": true` in the key `opencode` of `config.json`. The `quota` at
  the top of that file is the ceiling of the day. See "The OpenAI quota".

### New

- **Try a work with one command.** The run says what to look at, and `jorch try <session>` starts it on your terminal. The question then says how
  and when you tried, and recommends no answer. `jorch status` and `jorch eta` show what waits to be tried. See "Try the work before it is
  merged".
- **A trial can wait.** With `acceptance: after`, a run merges without you, and the trial stays in a list until you say good, bad or drop. A trial
  before the merge can be put off with `jorch try <session> --later`: the run holds no slot while nothing works there, and you may have it
  merged untried, which its report says. `--trial` changes the moment for one go. A program that counts the slots by itself has to leave such a
  run out, or it shows more slots held than there are: jorch-console 0.3.0 does not leave it out, and `jorch status` has the true count. See "Put a
  trial off" and "Try after the merge".
- **One standing yes closes each finished session.** Say `close the finished ones yourself`: each talk, framing and run that has reported `done`,
  with all its work on the trunk and nothing written there since, closes without a question. For one that is left out, jorch says why and what
  comes next. `leave S3 open` keeps a run too. See "Close finished talks and framings" and "A night of handovers".
- **A talk lands the work that you accept in it.** It commits what you want to keep, has its code reviewed and tested, and asks you one question
  about one commit, which your yes merges. No brief and no run are needed any more. See "Land what a talk has made".
- **OpenCode can write the code of a plan.** The go then says so, with the model and what leaves for its provider. The work comes back as one
  commit, reviewed and checked as any other. `jorch cost` says who wrote. See "The level of a plan", and `docs/opencode.md`.
- **Ask another model.** `jorch delegate` gives OpenCode a brief about a commit of a repository that you have listed, and prints its answer. It
  works on a throwaway copy, where its commands have no network, and a session sends nothing before your yes. The question says what `gitleaks`
  found in what leaves. You can name a conversation, go on with it and watch it in a tab. OpenCode can look at the pictures that it makes, and
  use the programs that you give it. It needs OpenCode and `bwrap`. See "Ask another model", and `docs/opencode.md`.
- **See when each session should end.** `jorch eta` gives a range of clock times for each session at work, the share of your Claude quota that is
  used, and what holds each plan of the queue. `/jorch:status` shows the same inside a session, on a tablet too, without a turn. See "See when it
  should end: `jorch eta`".
- **A day no longer uses up your week unseen.** At the ceiling of the day, computed from what is left of the week, the orchestrator asks you:
  launch until midnight, or wait. Tell it `60% tomorrow` to set the figure of one day. Your own launches and the sessions at work are never held.
  See "The ceiling of the day" and "Correct the ceiling of one day".
- **A serious finding holds the merge.** The work of a run or of a framing whose review has a critical or major finding is refused, until it is
  corrected or you say yes to deliver it as it is. After a second such review, the session asks you: go on, deliver, or cut the plan. See
  "Follow the run".
- **Your whole suite on every merge.** Name it in `jorch.json`, `suite`: it is played last, on what would be merged. Red, nothing lands. See "Your
  own project".
- **The tests have names.** A red check names its failed tests and the file of the whole output, and a merge says which tests it has played. See
  "Follow the run".
- **What cannot pass is said before your yes.** The question of an acceptance waits until no test is missing and no conflict is left. A brief too
  long to be shown whole is refused before it lands. A quick command of yours, `texts` in `jorch.json`, can check documents and briefs. The go of
  a plan with 10 points or more says that it is large. See "A small task", "Your own project" and "Give the go".
- **Answer in your own words.** After words typed in `Type something else`, the session talks with you, and no dialog comes back until that is
  settled. Several questions that wait may come in one dialog. See "Give the go".
- **Read a session, closed or open.** `jorch read <session>` prints what was said, and `--full` what the tools gave too. See "Read a closed session".
- **One command brings the orchestrator back.** `jorch resume` needs no address. Typed in a terminal, `jorch start`, `resume`, `reopen`, `talk` and
  `frame` end in the window of the session. See "Start the orchestrator".
- **The tabs say more.** A letter tells a run (`R`), a framing (`F`) and a talk (`T`). A tab that waits for you is orange beside its `?`, the sign of a
  session that works beats, and the bar counts the tabs that it cannot show. The mouse of tmux, which changes tabs and scrolls, now also
  copies: the text that you select goes to the clipboard of your terminal, if the terminal takes it. A program on screen can then replace what
  is there. See "Start the orchestrator".
- **What overflows is stopped alone.** A command that goes over the memory of its session is killed, and the session goes on. See "The memory of
  the sessions".
- **A heavy work can wait for free memory.** With `"free": "8G"` in `heavy`, beside `"places": 4`, a heavy work goes beside another one only
  when that much memory is free, and not within 20 seconds of the last start. The first one never waits, and nobody passes one that waits. See
  "Heavy commands take turns".
- **Why a heavy work waited is kept.** The events of the commands of `jorch-heavy`, of the checks and of the merges now say how long each cause
  has held them back, the free memory and the load as they began, and the processor time that they used. Nothing shows it yet: it is there for
  a later analysis. See "The turn of a heavy work" in `docs/registry.md`.
- **Heavy works give way** to the agents and to applications such as your browser: they have the lowest CPU priority. See "Heavy commands take
  turns".
- **Less is left behind.** Each session has a temporary folder, removed at its closure. A file to keep goes in `$JORCH_OUT`. `jorch leftovers` lists
  what remains elsewhere, and removes nothing. See "Temporary files" and "What the sessions leave behind".
- **Learn from past sessions.** `jorch lessons` counts the frictions, the findings and the refusals of a period. See "Learn from past sessions".
- **New entries of a `CHANGELOG.md`** that two works put at the top of the same section no longer conflict: jorch keeps both. See "Which plans
  gain".
- **An agent that reads for less.** A session can send `jorch:scout`, read-only and of the cheapest tier, through long logs and diffs. See
  `docs/concepts/typed-agent.md`.
- **No limit on the size of the core any more.** `scripts/core-size.mjs`, which only warned, is gone. A test takes its place, and refuses a circle
  of imports between the modules of `src/`, so that one can be read without those that use it. Counted in the same way, comments included, the
  core had 9,507 lines in 0.2.0 and has 16,082 now.
- **Fewer breaks of the code.** The agents now break the code once for each behaviour that they add or test, and each condition only in the
  serious parts: secrets, backup, deletion, merge, sending, money, rights. The reviewer makes a few breaks of its own, in a copy. A plan or a
  brief names another part with `Serious part: <which>, <why>.` See `docs/plan-format.md`, "Body".
- **Mutations several at once.** `jorch-mutate <list>` plays a list of mutations in copies of the working tree, 4 at once, and says for
  each whether the tests see it. Each run of the tests starts from a copy that no run has used. It takes its turn as one heavy work.
  The agents use it in place of scripts of their own, and the reviewer in place of a copy made by hand. See "Mutations, several at once".
- **To work on jorch,** `npm run check` plays the tests tied to your change, and `npm run check:all` plays all of them, as `check` did. The sheets and
  the agents are written by hand in `.claude/`, without a compiler. `docs/events-and-notices.md` is now part of `docs/registry.md`. See "Work on
  jorch" in the README.

### Fixed

- **Secrets in outputs.** The output of a red test or criterion was kept as it was, with any secret in it. A line of a known form is now replaced
  by the name of that form. What was kept before stays. More forms are known, such as the tokens of Hugging Face and OpenRouter, and a secret
  that a colour or another terminal sequence touches or cuts is seen. See "Follow the run".
- **A yes that was none.** A written go or closure could be read in a text that you had pasted or quoted, or beside a refusal. Only what you type
  counts now, and a word such as `no` or `wait` brings the question instead. See "Give the go".
- **A closure asked for nothing.** A line that Claude Code queues without its text, when an agent hands its work back, was taken for yours: the run
  then asked you to close it. See "The end".
- **Conversations left in the lists.** One that begins with a notice of Claude Code was neither archived nor counted. `jorch close <address>`
  repairs a session already closed. See "Closed conversations leave the lists".
- **Reports.** Minor findings alone no longer make a report an `ANOMALY`, and one that is says why. A question that `jorch gate withdraw` cannot
  take back says what ends it. See "Follow the run" and "When something goes wrong".
- **Two starts at once.** With no session open yet, the second of two that started together was refused with `no-window`. Both start now. See
  "Several plans at once".
- **Control characters.** `jorch status` and `jorch gate list` no longer let one through from a quoted text. See "See what waits: `jorch status`".

## [0.2.0]

Each entry names its part of the guide, `docs/getting-started.md`.

- **Your word is enough.** The orchestrator announces the ready plans as text, in the order that it recommends and why, and your `yes` in its
  window is the go: it launches in the same turn. `I give you the go for` and the name of a plan works without an announcement. jorch checks
  that you typed it there, and that the message you answer gave each number with its plan first. A question still shows when your words are
  not enough. New: `jorch gate ask go ... --announce` and `jorch gate yes`. See "Give the go".
- **Closing costs nothing.** A talk or a framing that has reported `done` waits for your yes alone. The orchestrator announces all of them at
  once, with the former orchestrators, whatever runs: `yes` closes them without waking them, "yes, but not S3" and "leave S3 open" keep one,
  "close S98" closes the one that you name. You can also say yes ahead, until an hour or until you take it back: it covers every finished
  session but a run, and none that you have kept or written in. `jorch close <address>` in a terminal does it too. New:
  `jorch gate ask closure --all|--session <addresses>|--ahead`, with `--announce`, and `jorch gate keep`. See "Close finished talks and framings".
- **A small task without a framing.** Say it to the orchestrator in a sentence: it writes a brief, `jorch brief` adds it to the trunk in
  `docs/briefs/`, and you read it whole in the question of its go, the only way to give it. See "A small task".
- **Several repositories, one orchestrator.** `jorch repo add` gives a repository a name, once, and `jorch repo move` follows its folder. Every
  text then writes a plan `<repository>:<plan>`. See "A second repository".
- **The trunk leaves by itself.** For a private project that you set up in `config.json`, the trunk is pushed after each merge, never by
  force, once `gitleaks` has read it. The first push is yours: `jorch push <name>` shows it, `--first` sends it. From then on, a merge that
  holds a secret is refused; when `gitleaks` is missing or fails, the merge goes on with a `warning:` and the push does not leave. An
  instruction can block `push`. See "The push of the trunk".
- **The CI of the trunk is read,** on GitLab and GitHub. A red is told once, with every merge since the last green, and holds nothing back.
  `jorch status` says what the CI gives. See "The CI of the trunk".
- **One heavy work at a time on the machine.** `jorch-heavy <command>` waits for its turn, then runs a whole test suite, a build or anything
  heavy. It shares its turns with the checks and merges of jorch, for all repositories, and can wait for a job of your CI on the same
  machine. The agents are told to use it, and so can you. See "Heavy commands take turns".
- **An update while your sessions work.** `jorch update <tag or commit>` installs another version of jorch and stops no session. The
  orchestrator can do it, on your yes to that commit. jorch copies the registry before it changes its schema. To come from 0.1.0, which has
  not this command, the runs end first. See "Update jorch".
- **Try before the merge.** A plan may say `acceptance: yes`: its run says what to try, and merges only after your yes to that very commit. See
  "Try the work before it is merged".
- **A level and an estimate.** A plan may ask a `tier` and an `effort` for the agent that does its work, and give an `estimate` such as
  `40 min, 3 $`. The go says them, and you change the level there. A closure prints what the session has cost beside the estimate, and `jorch
  cost` shows the sessions closed last. See "The level of a plan" and "What it takes: estimate and cost".
- **A tab for each session.** A bar at the top of tmux shows them, the orchestrator first, with a sign: `●` works, `?` waits for you, `✓` has
  finished. It says which is a `run`, a `frame` or a `talk`, as `jorch status` does. Click on a tab to go to it. See "Start the orchestrator".
- **The orchestrator is woken only to act,** and proposes what to launch next. A go that waits for a slot is told once it can start. `jorch
  status` lists the ready plans without a go, and what you decided in each open session that starts no act.
- **Fewer review rounds.** A run no longer sends its work back for minor findings alone: they are in its report. After a fix of tests,
  documentation or comments alone, the reviewer reads that fix only.
- **Closed conversations leave the lists** of `claude --resume` and of Claude Desktop. No file is moved, and a reopening brings them back. For a
  session closed before this version, `jorch close <address>`.
- **Ideas are sorted.** `jorch idea --list` lists the open ones, `--show` prints one, and `--drop` sets several aside.
- **Smaller ones.** The orchestrator is named `JORCH`, no longer `MAIN`. The session of a need bears a name, given with `--name`. `jorch note`
  accepts a plan that has no go yet. `jorch start` warns when Claude Code is newer than the last version tested. A framing lands no ready plan
  that jorch could not run. A check or a merge ends all that it has started, even what had left its process group. A check may take 55
  minutes, no longer 45.

Fixed:

- **Work that disappeared.** A run or a framing that merges the trunk into its branch could take out what others had just merged, in silence:
  its reviewer is now given what the merge will change on the trunk, and its report names the files.
- **Files deleted at a closure.** A file that a mark (`assume-unchanged`, `skip-worktree`) or a setting of git hides from its status, and a
  repository made with `git init` in a tracked folder, went with the worktree. They now hold back the check, the merge and the closure, and
  are named.
- **Red passed for green.** The tests of a merge ran after the criterion of the plan, and saw what it had built: they now run before it. A red
  check beside other runs is played again in a new checkout, no longer in the one that it had changed. An empty suite of the test runner of
  Node is no test. A `done` report is refused when the trunk has lost the merge.
- **Closures.** One cut in the middle ends at the next closure or reopening. An older tag of a submodule, or a shallow copy of it, no longer
  passes for a lost commit. A conversation without any input no longer passes for one in which you wrote nothing: jorch asks you.
- **Wake-ups.** A notice left open was given twice to the orchestrator, then never again: it now comes back every two hours. A talk left open no
  longer wakes it.
- **Stops.** A go withdrawn while the worktree is being made stops the launch. After `Esc` in a run that hands over, the agents that it had left
  in the background are waited for.
- **Names and settings.** A plan named like a session, a gate or the orchestrator is no longer taken for it: the command is refused and says
  what to type. A run whose `jorch.json` cannot be read is refused at its merge, and stops nothing else.

When you upgrade:

- The schema of the registry is number 7, and no way leads back but a copy. A program that reads the registry, such as the console, is updated
  first. jorch leaves a copy of the registry in the state folder; make your own too if you care for it.
- End the runs first: from 0.1.0, the registry is not upgraded while one is live. The part "From a version without the command" says each step.
- Run `npm link` once more in the folder of jorch, for `jorch-heavy`, or make the second link by hand.
- In `jorch.json`, a pattern that starts with `!` (but for `!(`), `./` or `/`, or ends with `/`, is now refused: it protected nothing. Correct it
  on the trunk by hand: until then no plan of that repository starts, and nothing is merged there.
- A plan whose `jorch.json` is missing or wrong now waits, instead of being refused at the launch.
- A test that needs a build is refused at every merge, since the tests now run before the criterion: make the build in `prepare`.
- A bare name of a plan that two repositories have is refused (`ambiguous-plan`): write it with its repository.
- A repository is known by its first commit. One whose history you make again is refused (`moved`) until you add it again under its name:
  `jorch repo add <path> --name <name>`.
- An instruction on one repository no longer holds back a launch in another one.
- `jorch request MAIN` still asks the orchestrator. While a plan named `JORCH` or `MAIN` runs, that word alone is refused.
- `jorch gate ask go --type <talk|framing>` now asks `--name <NAME>`.
- In tmux, the mouse is now for the tabs: hold `Shift` to select text.
- To go back, 0.1.0 refuses a plan that has `acceptance: yes`, an `estimate`, a `tier` or an `effort`.

The core, `src/`, has 9,507 lines, comments included, for a mark of 8,038 that only warns.

## [0.1.0]

First public version. jorch manages several sessions of Claude Code side by side on a repository, checks their work and merges it into a
local branch.

- **Runs.** A plan of one task, launched with your go, is done by an agent in its own worktree, checked by the command that the plan names,
  reviewed by a fresh agent, merged into the trunk once the tests of the change are green, reported and closed.
- **Several at once.** Three runs by default, a queue in the order of your gos, and plans that wait for others.
- **Talks and framings.** A session to ask and explore, and one to turn a need into a plan.
- **Your decisions stay yours.** Only your answer in the dialog of Claude Code counts. A restriction that you say once holds for several
  sessions.
- **Nothing is lost between sessions.** Requests stay open until they are answered, notes and ideas are kept, a session is resumed after a
  crash and can be reopened once closed.
- **Handover.** `jorch status` shows the size of the context of each session. At 200,000 tokens, the orchestrator or a run hands
  its job over to a fresh session, and keeps it until that one has taken over. A dead orchestrator is resumed with its
  conversation.
- **Your choice of who pays.** Claude Code as it is set up, or an API key that you name at the start. jorch sets no limit of use.
- **A record.** `jorch status` for the present, `jorch export` for the whole history, `jorch version` for a report of a problem.

It needs Linux with a systemd user manager, tmux, git 2.38, Node 24.15 and Claude Code. The README says what this version refuses, and its
known limits. The schema of the registry is number 5. The core, `src/`, has 5,138 lines, comments included, for a mark of 4,883 that only
warns; the whole package is about 2.4 MB, tests and documents included.
