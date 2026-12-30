# Changes

## [Unreleased]

Each entry names its part of the guide, `docs/getting-started.md`.

- **The orchestrator is told when a finished session is held back no more.** With a yes given ahead, a session held back by a
  question to you, or by something that waits, is no longer tried again in the background every minute or every ten, which cost
  quota and was lost with the session that started it. jorch says `nothing now`, and tells the orchestrator once with a
  `may-close` notice. See "A night of handovers".
- **A minor finding no longer makes a report an `ANOMALY`.** A `done` report whose reviews hold minor findings only is `OK`, and
  their verdicts are shown apart. A report that is an `ANOMALY` says why, when it is filed and when a closure waits for it to be
  read. `jorch gate withdraw G<n>` on a question that it never withdraws is refused with `not-withdrawable`, which says what ends the
  question, as does a closure refused with `gate-open`. See "Follow the run" and "When something goes wrong".
- **OpenCode can look at the pictures that it makes.** Beside its shell, it has the tool `jorch_look`, which shows its model a PNG, JPEG,
  WebP or GIF file of 5 MiB at most, so that it renders, looks and corrects in one turn. The pictures that are only to be looked at go in the
  new folder `/pictures` of the box of its commands, which `jorch task write` does not bring back; a `folder` of `opencode.programs` can no
  longer be it. A picture shown leaves for the provider of the model. See "Show it a picture" in `docs/opencode.md`.
- **One standing yes closes each finished session, runs too.** The yes given ahead now covers a run, reopened or not, those in
  which you have written included: each talk, framing or run that has reported `done`, with all its work on the trunk and nothing
  written there since that report. It asks no question, and open points hold nothing back. A yes in force at the update covers the
  runs from then on. It no longer closes a talk or a framing whose work is not all on the trunk, which you are asked about, nor one
  with something waiting for it, closed once that is over. For a session that it leaves out, jorch says why and what comes next. `leave S3
  open` works for a run too, which then does not close by itself, with or without that yes. See "Close finished talks and framings"
  and "A night of handovers".
- **A trial can wait.** `acceptance` of a plan may be `after`: its run merges without you, and the trial stays in a list until you
  try it on the trunk and say good, bad or drop; the question of a go says when you try, and `--trial` changes it. `jorch try <session>
  --later`, or your words in the window of the run, put a trial off: the run gives its slot back, and you may have it merge without
  trying, which the report and the list say. The registry keeps its schema; a program that counts slots itself, such as the console,
  must count as `jorch status` does. See "Try the work before it is merged".
- **Three gaps of the search for secrets are closed.** A token cut by the reset of tmux, screen or the Linux console, `ESC[m` followed
  by SI, is now refused or hidden. In "Failed tests:", a line of a private key is no longer shown. Of an output of more than 64 million
  characters without any line end, what is before its last white space is kept, and jorch says that it was cut. Of an output that was
  not read to its end, at the time limit or 2 seconds after the exit of the command, the last word is no longer shown, and jorch says so.
  A follow-up of `jorch delegate` is refused with `not-scanned` when the `.gitleaks.toml` of the trunk can no longer be used. See "Follow
  the run" and "Ask another model", and `docs/opencode.md`.
- **A message queued without its text no longer makes jorch ask you to close a session.** When an agent hands its work back, Claude
  Code queues a line without its text, and jorch could not tell who wrote it. It now reads it as the machine's when a message that
  Claude Code signs as the machine's was sent at the same moment. So a run in which nobody has written closes on criteria. See
  "The end".
- **A framing writes a first draft at half of its context.** At 100,000 tokens, it stops reading and writes the plan with what is known,
  and what is not known yet as open points. It also no longer advises a criterion that runs the whole suite to a project with `suite`.
  See `.claude/commands/frame.md`.
- **A run knows what to do when the suite is red once merged and no failed test is named.** When the output shows no cause in its work,
  it reports `blocked`. When the output says what is wrong in the work, it has it corrected. See `.claude/commands/run.md`.
- **OpenCode can have the programs that a repository needs.** The key `opencode` of `config.json` takes `programs`: a program installed
  outside the system, such as a snap, is then in the box of its commands, read only, with the NVIDIA card when you ask for it. What
  `jorch delegate` shows and asks, and the question of a go with a writer, say so in one line. jorch first tries the box with them: a wrong
  value, or a program that the box does not start with or does not find, is `bad-config`, a program or a card that is not on this machine
  `no-program`. Without the key, nothing changes. See "Ask another model", and
  `docs/opencode.md`.
- **See how much of your OpenAI quota is used, if you ask for it.** It is off by default: add `"quota": true` to the key `opencode` of
  `config.json` (the `quota` at its top is another setting). Then, when OpenCode asks a model of `openai/`, `jorch eta`, and so
  `/jorch:status`, shows it under the Claude one, and the question of `jorch delegate` has it as its second line, as what it shows without
  `--send`: the share of the week and of the 5 hours, and when each is reset. To read it, jorch reads the login that OpenCode keeps,
  never changes it, and sends its token and the number of the account to `https://chatgpt.com/backend-api/wham/usage`, which OpenAI does
  not document, at most once every 5 minutes; `jorch eta` so writes `openai-usage.json` in the state folder. Nothing is held back for it.
  With the line, a first brief from a session has 200 characters less room. Without the key, no login is read and no call is made. See
  "The OpenAI quota".
- **You try a work before you are asked about it.** A run that asks for your acceptance now gives you one command, `jorch try <session>`,
  with what to look at, and runs it on your terminal. The question comes once you have tried, says how and when, and has no
  recommended answer; a new one, "Not tried yet", merges nothing. `jorch status` and `jorch eta` show a trial that waits. The schema of the
  registry is number 10, and no way leads back but a copy: a program that reads the registry, such as the console, must know it first.
  See "Try the work before it is merged".
- **A brief for OpenCode that is too long for its question is refused at once.** In a session, `jorch delegate` accepted 3,000 characters,
  then `jorch gate ask` refused the question, which holds 1,990 at most, brief included. `jorch delegate` now refuses such a brief with
  `brief-too-long`, and says how many characters to take off. A terminal and a follow-up keep 3,000. The sheets also say to publish a page
  from the scratchpad of the session, and to keep a copy in `$JORCH_OUT`. See "Ask another model".
- **A talk lands the work that you accept in it.** Once you say that a work made there is to be kept, the talk commits it, has its code
  reviewed and tested, and asks you one question about one commit: the files, the review, the tests, and whether the trunk leaves. On
  your yes, `jorch integrate` merges that very commit. Pictures, models and texts, by the `notCode` of `jorch.json`, land on your yes
  alone: `notCode` now also means "no review in a talk". No brief and no run are needed any more to take over what a talk has made.
  See "Land what a talk has made".
- **OpenCode can write the code of a plan.** `jorch gate ask go <plan> --writer <provider/model[#variant]>` asks a go whose question says
  that OpenCode writes, with which model, and what leaves for its provider. The run then has it do the task with `jorch task write`, which
  brings its work back as one commit; Claude leads and reviews, and the controls before a merge do not change. `jorch cost` says who wrote,
  in how many calls, how long and with how many tokens. It needs git 2.41. The schema of the registry is number 9, and no way leads back but
  a copy: a program that reads the registry, such as the console, must know it first. See "The level of a plan".
- **Heavy works give way.** Once its turn has come, a command of `jorch-heavy`, and all that a check or a merge runs, has the lowest
  CPU priority, nice 19. All the sessions together also have a CPU weight of 20 against 100 for an application beside them, such as a
  browser or a terminal, which gets most of a full processor. Against the shell of the desktop and the sound server, this weight changes
  nothing. Idle processors are used as before. See "Heavy commands take turns" and "The memory of the sessions".
- **A conversation that begins with a notice of Claude Code is archived, and its cost is read.** A session that jorch closed could
  stay in the lists, with `amount unknown`. `jorch close <address>` on a session already closed now repairs both: it archives the
  conversation, and reads again a cost that could not be read. See "Closed conversations leave the lists" and
  "What it takes: estimate and cost".
- **Answer in your own words, and talk.** After words typed in `Type something else`, the session answers in text, and no dialog nor
  reminder comes back. A choice that a session has worded is settled by your words, unless its yes opens an act: the session records
  them, and the question is over. The other questions are asked again once the talk is settled. Several questions that wait may come in
  one dialog. After a handover, the new session goes on with the talk. See "Give the go".
- **A serious finding holds the merge, and a merge says which tests it has played.** `jorch integrate`, of a run or of a framing, is
  refused with `serious-findings` when the review of the commit holds a critical or major finding, until it is corrected or you
  say yes to "Deliver as it is", for that commit alone: the report names that yes. A review whose findings cannot be counted is
  refused too. Under the range, a run now prints how many tests ran, in which files, and whether the criterion was played again.
  See "Follow the run".
- **The question to send code to OpenCode says what a look for secrets found.** `jorch delegate` now runs `gitleaks` on the files of the
  commit, as git has recorded them, and on the diff of `--since`, and puts one line in what it shows: nothing found, the findings by file,
  line and rule, or that nothing was scanned, and why. It refuses nothing on a first turn. A follow-up with a new finding is refused. See
  "Ask another model".
- **More forms of secrets are known.** A key of OpenRouter, a token of Hugging Face, a token of GitLab with any prefix of its
  documentation, a client secret of Google OAuth and a header `Authorization: Bearer` with a token are refused where a text is
  recorded, and hidden by `jorch read`. A placeholder such as `$TOKEN` or `<token>` still passes. See "Read a closed session".
- **The lists print no control character.** In `jorch status` and `jorch gate list`, a quoted text shows most of them as JSON does
  (`\u001b`, `\t`). Any left raw, or a mark that reverses a line, is shown as `U+FFFD`. `jorch status --json` writes them
  escaped. See "See what waits: `jorch status`".
- **In the repository of jorch, `npm run check` now plays only the tests tied to your change**, and `npm run check:all` plays every test,
  as `check` did. When you take one fix without the rest, check it with `check:all`. Where npm knows no `check:all`, run `npm ci`, then
  `npm run check`. See "One fix without the rest".
- **A conversation that jorch has not started no longer acts for you.** A conversation of Claude Code that you opened by yourself could set
  an idea aside, withdraw a go, abandon a session, start an orchestrator, update jorch or make a first push. It may now only read, record
  an idea and bring the orchestrator back with `jorch resume`, without an address. Everything else is refused with `human-only`, or with
  `no-session` for `jorch delegate --send` and `--forget`, a command typed there with `!` included: type it in a terminal. See "From a
  conversation of Claude Code".
- **A written yes is read in what you type, and never beside a no.** A text that you paste or quote no longer counts as your words, for a
  go, a closure, a decision or an instruction. A written go or closure is now refused (`maybe-no`) when your message holds a word of
  refusal, such as `no`, `not`, `wait` or `pas`: the question shows instead. `yes, but not S3` still closes the others. See "Give the go".
- **Have your whole suite played on every merge.** A project may name it in `jorch.json`, `suite`: every merge of a run plays it last, on
  what would be merged, in place of the test files of others. Red, nothing lands. A plan can then keep its criterion to the tests of its
  change. A version of jorch without this key refuses it: update jorch before you add it. See "Your own project".
- **No secret kept from the output of your commands.** When a test or a criterion was red, its output went into the registry, the
  answer and the file of the whole output as it was. A line that looks like it holds a secret is now replaced by the name of its form,
  as are the lines of a private key, there and in what a failed preparation, `texts` or `heavy.busy` quotes. Green or red does not
  change. What was kept before stays. See "Follow the run".
- **A coloured secret is seen.** A secret that directly follows a terminal sequence, such as a colour, or that one cuts, passed the
  scanner. It is now refused where a text is recorded, and hidden by `jorch read --full`, like the private key whose first or last line
  holds a sequence. See "Read a closed session".
- **Correct the ceiling of one day.** Tell the orchestrator "60% tomorrow": it asks you to confirm, with
  `jorch gate ask usage --day <date> --to <percent>`, for today or up to 7 days ahead. Your figure then takes the place of the computed
  one on that day; 100 takes the ceiling out. See "Correct the ceiling of one day".
- **jorch asks you before a day uses up your week.** A ceiling of the day, computed from what is left of your week, now holds the
  orchestrator back: above it, it asks you, with `jorch gate ask usage`, whether to launch until midnight or to wait until tomorrow.
  Your own launches, talks, framings, resumes and the sessions at work are never held, and a quota that cannot be read only gives a
  warning. `"quota": "none"` in `config.json` takes it out. See "The ceiling of the day".
- **See how much of your Claude quota is used.** `jorch eta`, and so `/jorch:status`, now shows, between the sessions and the queue, the
  share of the week used, the part of it used today, when it is reset and when it was read, and the window of 5 hours when there is one. The
  sessions give these figures after their turns, from their next start or resume, without any call of jorch to the network. See "See when
  it should end".
- **A text that cannot pass is refused before your go.** A question, a label or a description longer than Claude Code shows, 1,990
  characters, is now refused with `question-too-long`, which says how many to take off. `jorch brief` refuses such a brief, and one whose
  tier has no model, before it lands, and `jorch brief --check` says it without landing anything, which a framing now does. A project may
  name in `jorch.json` a quick command, `texts`, played on a brief and on the documents of a framing: red there and green on the trunk,
  nothing lands. A version of jorch without this key refuses it: update jorch before you add it. See "A small task" and "Your own
  project".
- **Read what was said, closed sessions included.** `jorch read <session>` prints its conversations, with one line for each tool call, and
  `--full` their inputs and results. In a terminal the text opens in `less`. It starts nothing, spends nothing and writes nothing. `jorch show`
  on a closed session now names it. See "Read a closed session".
- **A scout for what is long to read.** The sessions can now start `jorch:scout`, a read-only agent on the cheapest tier, to sort and sum
  up logs, long reports and large diffs. It judges nothing and no plan can name it. See [Typed agent](docs/concepts/typed-agent.md).
- **The tab of who waits stands out.** A tab that waits for you, with its `?`, now has an orange background; the tab that you look at, with
  its `▶`, a white one; the others have grey text, or violet with their `◆`. The sign of a session that works beats, `●` then `○`. The help of
  the shortcuts is gone from the bar. With many sessions, the tabs get narrower, and the end of the second line counts those that are still
  not shown, such as `+3`. A window that closes leaves no hole. A tmux server that runs already gets all this when the next session opens.
  See "Start the orchestrator".
- **A command that overflows is stopped alone.** Each session, push and tab of OpenCode now has a limit of memory, and all of them together
  a second one, without swap: 40% of the memory of the machine for one, 60% for all. They hold without any setting, from the next start or
  resume; `"memory": { "session": "none", "total": "none" }` in `config.json` takes them out. They need systemd 253. See "The memory of the
  sessions".
- **See what the sessions leave behind.** `jorch leftovers` lists what closed sessions have left, the other worktrees and branches of your
  repositories and what fills the temporary folder of the machine, with what a removal would lose. It removes nothing. From each Friday on, the
  orchestrator shows it to you, if something is worth it. See "What the sessions leave behind".
- **A closed session leaves no temporary files.** Each session now has a temporary folder of its own, in `$TMPDIR`, which jorch removes
  when the session is closed: on many machines `/tmp` is in memory. A file to keep goes in `$JORCH_OUT`. What a command writes elsewhere
  in `/tmp` is not removed. See "Temporary files".
- **One command brings the orchestrator back, and takes you to it.** `jorch resume` needs no address: it resumes the session that holds
  the job, or, if that one runs already, only takes you to its window. Typed in a terminal, `jorch start`, `resume`, `reopen`, `talk` and
  `frame` now end in the window of the session; `Ctrl-b d` leaves it. Piped or run by a script, they do as before. From the tmux of jorch,
  they and `jorch show` change the tab and nest nothing. See "Start the orchestrator" and "When something goes wrong".
- **Chrome only when you ask for it.** `jorch talk` and `jorch frame` take `--chrome`, and so does the go of a need that the orchestrator
  asks. Every other session now starts without Claude in Chrome: a run no longer gets it from the setting of `/chrome`. The schema of the
  registry changes to 8: a program that reads the registry, such as the console, is updated first. See "A talk with Chrome".
- **Learn from past sessions.** `jorch lessons` counts the frictions, the findings of reviews and the refusals of a period, past sessions
  included, and lists each. A talk that you ask to look back groups them by cause with you. Every refused command of jorch is now recorded,
  but those that the guide names. See "Learn from past sessions".
- **Go on with a conversation of OpenCode, and watch it.** `--name <NAME>` names a conversation, and `jorch delegate --to <NAME>` sends it what
  follows, on a fresh copy, with one yes for up to 5 follow-ups. `--window` shows it in a tab, where Enter opens the interface of OpenCode in the
  same boxes, and `q` closes it. `--forget <NAME>` frees the name. The session sheets say when a session uses it. See "Ask another model".
- **Hand a task to OpenCode.** `jorch delegate --file <brief>` shows what would leave for another model: a commit of a repository that you have
  listed, a diff with `--since`, and the brief. With `--send`, from your terminal or from a session once you have said yes to that very question,
  OpenCode reads a throwaway copy and runs commands there, without network, and its answer is printed. It is a text to read: it never stands for
  the review of a merge. It needs OpenCode and `bwrap`. See `docs/opencode.md`.
- **See when each session should end.** `jorch eta` shows one row for each session at work, with its step and a range of clock times, or
  the time left after your answer, then the queue with what holds each plan. `/jorch:status` shows the same text inside a session, on
  your tablet too, without a turn. See "See when it should end".
- **One yes for the same work, and a red that names its tests.** `jorch task check` warns when the merge would refuse the commit for
  missing tests or a conflict, and the question of an acceptance waits until it would not. That question names the files outside the
  scope. A red check, or a criterion red once merged, names the failed tests and gives the path of the whole output. See "Try the work
  before it is merged" and "Follow the run".
- **Two new entries of a changelog no longer block a merge.** When only files named `CHANGELOG.md` are in conflict, none renamed, and a
  run has done nothing to them but add entries at the top of one section, jorch puts them there above those of the trunk, and
  lands: nothing is checked, reviewed or accepted again. No setting is needed. Any other conflict is refused as before. See "Which plans gain".
- **Large work is said, and hard work asks you.** The go of a plan with 10 points or more in its definition of done says that it is
  large. A framing says first whether your need is small, medium or large: for a small one it offers a brief, for a large one a cut into
  several plans. After a second review with a critical or major finding, a run or a framing corrects nothing and asks you: go on,
  deliver as it is, or cut the plan. See "Give the go", "A first framing" and "Follow the run".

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
  finished. A letter says which is a run (`R`), a framing (`F`) or a talk (`T`). Click on a tab to go to it. See "Start the orchestrator".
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
- In tmux, the mouse is now for the tabs and to scroll. Text that you select with it goes to the clipboard of your terminal, if the
  terminal takes it (OSC 52), and a program in the window on screen can then replace what the clipboard holds. See "Start the
  orchestrator".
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
