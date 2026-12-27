# Changes

## [Unreleased]

- **The type of each session shows.** A tab says `run`, `frame` or `talk` between address and name, as `S3 frame BYE-BY-NAME`, and
  `jorch status` and `jorch takeover` say `run`, `framing` or `talk`; nothing for an orchestrator. A tab is now 33 columns wide, no
  longer 27, so a line holds fewer of them. `--json` and the names of the windows do not change.
- **An update while your sessions work.** `jorch update <tag or commit>` installs another version of jorch, and no session is stopped: each
  goes on with the new code at its next command, and is told when its instructions have changed. It waits for the checks, merges and pushes
  under way, and when anything fails all is as before. The orchestrator can do it on your yes to that commit: `jorch gate ask update <commit>`.
  Taking this version from 0.1.0 still needs the runs ended first. See [the guide](docs/getting-started.md#update-jorch).
- **A copy before each upgrade.** jorch copies the registry in the state folder, readable by you alone, before it changes its schema.
- **A new schema alone stops no session.** Only a version that needs new hooks in Claude Code does, and it names the sessions to resume.
  `jorch version` now prints the number of the hooks too, at the end of its line.
- **The orchestrator is named `JORCH`**, no longer `MAIN`, the one that relieves a `MAIN` too. A session that exists keeps its name.
  `jorch request MAIN` still asks the orchestrator, and while a plan named `JORCH` or `MAIN` runs, that word alone is refused.
- **A sign in each tab.** Before the address, `●` says that the session works, `?` that it waits for you, `✓` that it has finished,
  whatever makes it work: a turn, a command or an agent in the background. It follows within about two seconds. See [the
  guide](docs/getting-started.md#4-start-the-orchestrator).
- **Close on a written yes.** The orchestrator now announces the closure of finished sessions as text, whatever runs, and your `yes` in
  its window closes them, as for a go: no question on screen. "Yes, but not S3" keeps one, "close S98" closes one that you name, and
  "leave S3 open" keeps it. New: `jorch gate ask closure --all|--session ... --announce`, `jorch gate yes` for a closure, and
  `jorch gate keep`. In `jorch status --json`, each item of `announced` has the new key `closes`.
- **The yes given ahead covers every finished session**: talks, framings and former orchestrators, those finished before it too, but
  not a run, nor one that you have said to keep. Say it in your own words. If `jorch status` shows a yes given ahead that an earlier
  version of the sources recorded, take it back with `jorch gate withdraw` before the update: it would now cover more.
- **A small task without a framing.** Say it to the orchestrator in a sentence: it writes a brief, `jorch brief` adds it to the trunk
  in `docs/briefs/`, and you read it whole in the question of its go, which is the only way to give it. See [the
  guide](docs/getting-started.md#a-small-task).
- **An estimate at the go.** A task may say `- estimate: 40 min, 3 $`, and the go says it. Nothing is stopped by it. A version of jorch
  before this one refuses a plan that has an estimate.
- **What a session has cost.** A closure prints `used:`, the time and the dollars beside the estimate, and `jorch cost` shows the sessions
  closed last. The registry changes: update the console before jorch. See [the
  guide](docs/getting-started.md#what-it-takes-estimate-and-cost).
- **The trunk leaves by itself.** Set `push` in `config.json` for a private project, make the first push with `jorch push <name>`, then
  `--first`: after a merge, the trunk is pushed, never by force, once `gitleaks` has read it. A merge that holds a secret is refused. An
  instruction that blocks `push` now holds it. See [the guide](docs/getting-started.md#the-push-of-the-trunk).
- **The CI of the trunk is read,** on GitLab and GitHub. A red is told once, with every merge since the last green, and `jorch status`
  says what the CI gives. Nothing is held back.
- **One heavy work at a time on the machine.** A new command, `jorch-heavy <command>`, waits for its turn, then runs a whole test suite, a
  build or anything heavy. It shares its turns with the checks and merges of jorch, for all repositories; a merge goes first. The agents
  are told to use it, and so can you. It can also wait for a job of your CI on the same machine. New key `heavy` in `config.json`, a line
  in `jorch status`, and the key `heavy` in `--json`. After the update, run `npm link` once more in the folder of jorch, or make the second
  link by hand. See [the guide](docs/getting-started.md#heavy-commands-take-turns).
- **A check or a merge ends all that it has started.** What had left its process group, with `setsid` for instance, went on after it. It is
  now stopped too, before the next one begins.
- **The orchestrator is woken only to act.** A decision that leaves nothing to do, such as a choice of design or a no, is no longer told.
  Nor is it woken during the turn in which you answered in its own window, or in the 5 seconds after it. A go that waits for a slot is
  told once it can start. `jorch launch` closes the notice of the go. `jorch status` lists, under each open talk, framing and run, what you
  decided there that starts no act: `decided there: ...`, also in `--json`, key `decided`.
- **Closed conversations leave the lists.** When jorch closes a session, it marks its conversation as archived in Claude Code, so
  that it leaves the lists of `claude --resume` and of Claude Desktop. No file is moved, and a reopening brings it back. For a
  session closed before this version, `jorch close <address>`.
- **Fewer review rounds.** A run no longer sends its work back for minor findings alone: they are in its report. After a fix of
  tests, documentation or comments alone, the reviewer reads that fix only. The agent that writes code is told what reviews find.
- **A name for the session of a need.** `jorch gate ask go --type <talk|framing>` now asks
  `--name <NAME>`: the question says it, and the session bears it.
- **A note before the go.** `jorch note` accepts a plan of a trunk for which no go was ever asked; it gives no
  right, and the plan stays `no go`.
- **The ready plans in the status.** `jorch status` lists each plan that is ready and has no go, of every repository, with its file:
  `ready, no go: <name> (<file>)`. `jorch takeover` has these lines too, and `--json` the new key `ready`.
- **An untested Claude Code is said.** `jorch start` warns when the version installed is newer than the last one tested, then goes on.
- **Finished talks and framings close without a new turn.** A `done` report now means that the session can be closed: it asks
  nothing. The orchestrator announces them all at once, and your yes closes each one without waking it. `jorch close
  <address>` in a terminal does it too. New: `jorch gate ask closure --all [--keep <addresses>]`, and `--session` takes a list.
- **A go in writing.** The orchestrator announces the ready plans as text, and your `yes` in its window is the go: it
  launches in the same turn, and says what starts. `I give you the go for` and the name of a plan works too, without an
  announcement. The question still shows when your words are not enough. New: `jorch gate ask go ... --announce` and `jorch
  gate yes`.
- **Each number with its text.** A yes to an announced go counts only when the message gave its number first, then its plan or
  need, with the name and the level asked, before the number of another gate, and named that plan or need under no other number before.
- **Several repositories, one window.** `jorch repo add` gives a repository a name, once; `jorch repo move` follows it when its
  folder moves. The orchestrator asks the go of a plan or of a need of any of them, and every text writes a plan
  `<repository>:<plan>` once there are two.
- **The level of a plan.** A plan may ask a `tier` and an `effort` for the agent that does its work. The question of the go says them,
  and you change them there. `jorch talk` and `jorch frame` take `--tier` and `--effort` too.
- **Try before the merge.** A plan may say `acceptance: yes`. Its run says what to try and asks you, and merges only after your
  yes to that very commit. After a no, it corrects and asks again. It keeps its slot meanwhile.
- **Closing the former orchestrator.** The new one always proposes it, at once, whatever runs.
  `jorch takeover` and `jorch status` say what to do of each one still open.
- **A yes given ahead.** Tell the orchestrator to close finished sessions by itself, until an hour or until you take it back.
  Each closure is said. It does not close a former orchestrator in which you wrote after its note. `jorch status` shows the yes, and
  `jorch gate withdraw G<n>` takes it back.
- **Ideas.** `jorch idea --list` lists the open ones, `--show` prints one, and you set several aside with `--drop`. With several
  repositories, `--repo` says which one.
- **A tab for each session.** The tmux of jorch shows a bar at the top, the orchestrator first. Click on a tab to go to it. The mouse is
  now for tmux: hold `Shift` to select text.
- **What to launch next.** The orchestrator says which ready plans could go, in what order and why, instead of asking you which
  plan to run.
- **Fixed: a file deleted at a closure.** With some settings of git (`core.ignoreCase`, `core.untrackedCache`, `core.ignoreStat`,
  `core.fsmonitor`, `core.trustctime`, `core.checkStat`, `sparse.expectFilesOutsideOfPatterns`), or marked `assume-unchanged` or `skip-worktree`, a new or
  a changed file was not seen, and went with the worktree. It now holds back the check, the merge and the closure, and is named.
- **Fixed: a green made by the first try.** A red check beside other runs is played once more in a new checkout, prepared again. A check
  may now take 55 minutes at most, 45 before.
- **Fixed: a plan named like something else.** `jorch gate withdraw G1`, or a request to `S2` or `MAIN`, is refused when a plan has that
  name, and says what to type: `--plan` or `--gate` after the number, or the path of the plan that runs.
- **Fixed: a run closed on an empty conversation.** Where a conversation holds no input at all, jorch no longer takes it that you wrote
  nothing: it asks you.
- **Fixed: a done without its proof.** With the test runner of Node, an empty suite no longer passes for a test: the tests of the work
  are played alone, then those of others. A `done` report is refused when the trunk was moved back and has lost the merge.
- **Fixed: work of others that disappeared.** A run or a framing that merges the trunk into its branch could take out what others had just
  merged, in silence. Its reviewer is now given what the merge will change on the trunk, and its report is an anomaly that names the files.
- **Fixed: a red test merged as green.** When something had been merged meanwhile, the tests of a merge ran after the criterion of the plan,
  and saw what it had built. They now run before it. A test that needs a build is refused every time: make the build in `prepare`.
- **Fixed: a `jorch.json` that stopped everything.** A run whose `jorch.json` cannot be read is refused at its merge.
- **Fixed: patterns that protected nothing.** In `jorch.json`, a pattern that starts with `!` (but for `!(`), `./` or `/`, or ends with
  `/`, is refused. If yours has one, correct it on the trunk by hand: until then no plan of that repository starts, and nothing is
  merged there.
- **Fixed: a run that could not be closed because of a submodule.** An older tag of its remote, or a shallow copy, no longer passes for a
  lost commit.
- **Fixed: an orchestrator that an outage left asleep.** A notice left open was given twice, then never again. Once you have been told, the
  orchestrator is now given it every two hours, and the daily wake-up no longer says that nothing is pending when something is. With
  several repositories, it says which one the session or the question is of, and its command names the plan, as they are named now.
- **Fixed: a talk left open woke the orchestrator every two hours.** For a session without a run, it only tells you.
- **Fixed: a repository deleted at a closure.** One made with `git init` in a tracked folder went with the worktree, and its commits too. It
  now holds back the check, the merge and the closure, and is named.
- **Fixed: an agent killed by a handover after `Esc`.** When you stop a turn of a run that hands over, the agents that it had left in the
  background still count: the new session waits for their end.
- **Fixed: a launch that a withdrawn go did not stop.** `jorch gate withdraw <plan>`, while the worktree is being made, now stops the start.
- **Fixed: a closure cut in the middle that no longer ended.** Once a tracked `.gitignore` was gone, what it ignored passed for files not
  committed, and a reopened session had files missing. The next closure or reopening now ends the removal.
- The page "Ideas" of the console, which is to show the same list, is made in the repository of the console. It is not there yet.
- The core, `src/`, has 8,998 lines, comments included, for a mark of 8,038 that only warns.

When you upgrade:

- The schema of the registry is number 7. A program that reads the registry, such as the console, is adapted first.
- A bare name of a plan that two repositories have is now refused (`ambiguous-plan`): write it with its repository.
- A plan whose `jorch.json` is missing or wrong now waits, instead of being refused at the launch.
- An instruction on one repository no longer holds back a launch in another one.
- A repository is known by its first commit. One whose history you make again is refused (`moved`) until you add it again under its name:
  `jorch repo add <path> --name <name>`.
- The version before refuses to read a plan that says `acceptance: yes` (`plan-acceptance`).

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
