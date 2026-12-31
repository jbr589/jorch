# Coverage of the failure classes

The [scenarios](spec/scenarios.md) list 18 classes of failure. This version carries the sixteen below. **Full**: the tests show
the whole expected outcome, for the acts that go through jorch. **Partial**: the rest comes with a later
[increment](spec/increments.md), or stays out by design. The test suite fails if a test named here is missing, skipped or
red.

| Class | Failure | Coverage | Tests | Missing |
| --- | --- | --- | --- | --- |
| F1 | A session closes while the human still works in it | full | `test/lifecycle.test.mjs: who wrote decides who closes: the machine leaves it to the orchestrator, all else needs the human`, `test/lifecycle.test.mjs: a new report ends the agreement given on the former one, and the session is told to ask again`, `test/lifecycle.test.mjs: the agreement of the human ends as soon as anybody but the machine writes`, `test/e2e/reopen.test.mjs: a talk closes on an agreement that its last report has, keeps what is not merged, and is reopened as it was`, `test/e2e/framing.test.mjs: a need is framed, its plan landed, run and closed, while a talk lives beside it and closes on its own gate`, `test/e2e/finished.test.mjs: words written before the question, between it and the yes, or after the yes keep that session from the yes`, `test/e2e/finished.test.mjs: a new report after the question keeps its session from that yes, and the next question is a new one`, `test/e2e/finished.test.mjs: words written after the report of a framing send it back to work at its next landing, whatever the orchestrator was answered`, `test/e2e/finished.test.mjs: an anomaly not acknowledged yet is the reason given for a session that is not closed, which is not woken for it`, `test/e2e/finished.test.mjs: free words to a later question that names a session hold its former yes back, and no other`, `test/e2e/finished.test.mjs: a later question that is open, closed without a choice or lapsed without an answer cancels no yes`, `test/e2e/finished.test.mjs: free words still hold a yes back once their question has lapsed`, `test/e2e/finished.test.mjs: a hook that answers a question after free words leaves them the last answer`, `test/e2e/finished.test.mjs: free words elsewhere do not end the choice to keep a session open`, `test/e2e/finished.test.mjs: the command of the human does not close on a yes of its own window that a later choice has ended`, `test/e2e/finished.test.mjs: the command of the human closes a done session on their yes there, which free words elsewhere hold back`, `test/e2e/finished.test.mjs: words typed while the closure stops one of the two keep it from the yes, and the other closes on it`, `test/e2e/finished.test.mjs: a new done report ends the closure-needed notice of its session, which is not woken for nothing`, `test/e2e/written-closure.test.mjs: a session that has reported since the announcement is not closed by its yes`, `test/e2e/written-closure.test.mjs: a yes ahead: words written in a talk before the closure, or while its window is stopped, and its end, stop it` | nothing |
| F2 | A session resumed by hand is lost for the others | full | `test/e2e/resume.test.mjs: killed with files not committed: resumed at the same address and place, nothing lost, the old one is silent`, `test/e2e/reopen.test.mjs: a talk closes on an agreement that its last report has, keeps what is not merged, and is reopened as it was`, `test/e2e/reopen.test.mjs: a closed run is made again from its merge, and reports and closes like a talk`, `test/e2e/reopen.test.mjs: a reopened run whose plan another session carries changes neither that plan nor its go`, `test/e2e/requests.test.mjs: a reopened run can ask again under its new attempt, and a talk asked to close stays open` | nothing |
| F3 | A finished session is never closed because it never reported | full | `test/e2e/delivery.test.mjs: a permission, a failed turn, a silence, a killed wait and a question left open are shown and signalled`, `test/e2e/requests.test.mjs: a finished run that never reported is signalled, asked for its report by a request, and reports` | nothing |
| F4 | The outgoing session of a handover is closed automatically and the human loses their window layout | full | `test/e2e/handover-main.test.mjs: a relieved orchestrator stays open until the human says yes, through another handover, a resume and a replacement`, `test/e2e/handover-run.test.mjs: a run relieved in the middle of its task: the files are as they were, and the new one ends it, merges and reports`, `test/e2e/closing.test.mjs: one yes ahead closes both former orchestrators of a night, and the live run beside them is not touched`, `test/e2e/closing.test.mjs: a yes ahead covers who was relieved before it, not who the human has answered about`, `test/e2e/closing.test.mjs: words of the human in the former window since its note, or of nobody knows who: asked about, not closed`, `test/e2e/closing.test.mjs: taken back, or words of the human, while the window is being stopped: not closed, and the human is asked`, `test/e2e/written-closure.test.mjs: words written in a former orchestrator after its note, then a close by name to the present one: closed on that yes` | nothing |
| F5 | A talk closes on a relayed request | full | `test/lifecycle.test.mjs: who wrote decides who closes: the machine leaves it to the orchestrator, all else needs the human`, `test/e2e/reopen.test.mjs: a talk closes on an agreement that its last report has, keeps what is not merged, and is reopened as it was`, `test/e2e/requests.test.mjs: a reopened run can ask again under its new attempt, and a talk asked to close stays open`, `test/e2e/finished.test.mjs: two finished sessions are closed on one yes, with no turn, no notice and no prompt in either`, `test/e2e/finished.test.mjs: a refusal to close them, free words or no answer close nothing and change neither state nor report`, `test/e2e/written-closure.test.mjs: an announced closure: no question, nothing waits, and a bare yes typed after its text closes each`, `test/e2e/written-closure.test.mjs: by name, the words hold the address whole, typed by the human in this window` | nothing |
| F6 | A message or a report never reaches the orchestrator, or a question is missed | full | `test/e2e/delivery.test.mjs: an item is given at work, again 10 minutes after the turn, never a third time, and signalled once`, `test/e2e/delivery.test.mjs: two turns of the orchestrator end on an error: the report comes back once the outage is over, and is never called nothing`, `test/e2e/delivery.test.mjs: an idle session is woken with the text, again after a compaction, a clear and a resume of its dead harness`, `test/e2e/delivery.test.mjs: a permission, a failed turn, a silence, a killed wait and a question left open are shown and signalled`, `test/e2e/requests.test.mjs: a request stays open whatever was delivered, its answer reaches the sender at work, and past its deadline it is signalled`, `test/e2e/requests.test.mjs: the orchestrator dies before answering: the human sees what waits, and the next one finds the report and the open requests` | nothing |
| F7 | Runs are launched before their prerequisites are done | partial | `test/e2e/parallel.test.mjs: a dead run keeps its slot; a plan waits for its prerequisite, then is named; a changed one waits for the human`, `test/slots.test.mjs: a plan waits until each plan that it requires is done, for the human too` | `requires` is checked at launch only, among the plans of the same repository: orphans and cycles are not looked for, and come with a later increment, as does the check again at the merge once a done plan can be undone. A dependency that no plan writes in `requires` is not seen |
| F9 | A handover relays a stale queue copied from a note | full | `test/e2e/scenario-c.test.mjs: scenario C: cut before the transfer the job stays, cut after it only the new holder is resumed, and nothing asked is lost`, `test/e2e/handover-main.test.mjs: the orchestrator hands over at its threshold with two runs alive: nothing is lost, and the open question is asked again` | nothing |
| F11 | A framing needs a plan that does not exist yet, and the refusal leaves a worktree | full | `test/e2e/framing.test.mjs: a need is framed, its plan landed, run and closed, while a talk lives beside it and closes on its own gate`, `test/sessions.test.mjs: the go of a need starts one session, even after its orchestrator was replaced` | nothing |
| F12 | An instruction relayed by the orchestrator widens the scope of a running framing | full | `test/e2e/authority.test.mjs: a framing that is asked, and told by the human, to change code still lands documents only`, `test/e2e/authority.test.mjs: a launch, a run, its integration, its report and its closure: a text that allows it changes no refusal` | nothing |
| F13 | The orchestrator relays, or waits for, a decision the human already took | partial | `test/e2e/framing.test.mjs: a choice is answered once, a free decision is recorded beside it, and the orchestrator finds both`, `test/decide.test.mjs: after an answer to a question, the refusal gives it with what was recorded since` | by design, a free sentence that the session has not recorded cannot be found, and recorded words answer no question: they only end the open choice of the session that records them |
| F14 | A red trunk without an owner, or a red test that reaches it | partial | `test/integrate.test.mjs: no proof, no merge: each refusal lands nothing, is recorded, and blocks no later request`, `test/integrate.test.mjs: dirty, on another branch, in conflict, with the trunk checked out, or not checked: refused`, `test/ci.test.mjs: D4: a red is told once, with the merges since the last green, and a green of it or of a later commit ends it`, `test/e2e/trunk-red.test.mjs: under a red trunk, a run is launched, merged, reported and closed, its merge leaves, and the red stays open` | a pushed trunk that its CI finds red is told, and has no owner and no revert; a trunk that no CI reads, already red, is not found. With another tool than the test runner of Node, an empty test suite can pass for a test: see Integration below |
| F15 | A sub-agent starts many heavy commands and the memory runs out | partial | `test/e2e/scenario-s.test.mjs: three runs that check and merge at once, after a killed check: never two commands at work`, `test/turn.test.mjs: the holder killed: its command is stopped and seen gone, then the next one begins, within 5 seconds`, `test/turn.test.mjs: 40 commands at once, each with two children, beside a check and a merge: never more than 1 at work`, `test/turn.test.mjs: 40 commands at once, each with two children, beside a check and a merge: never more than 2 at work`, `test/heavy.test.mjs: with heavy.free, the first place never waits, and another one waits until that much is free, and says so once`, `test/mutate.test.mjs: without jorch-heavy it takes its turn as one heavy work, and inside one it takes no second place` | by design, a heavy command that an agent runs without `jorch-heavy` takes no turn, and a job of the CI may begin beside a heavy work: see Several runs below. The limits of memory are played on a workstation only, by `test/host/memory.test.mjs`, free no file kept in memory, and no test plays the real Claude Code with the file that it runs before each Bash command |
| F16 | A session dies with much work not committed | partial | `test/e2e/resume.test.mjs: killed with files not committed: resumed at the same address and place, nothing lost, the old one is silent` | by design, no limit on the number of files not committed, and no prediction of a short quota. A session that a quota has stopped cannot hand its job over, since that takes a turn of its own: it is resumed once it can go on |
| F17 | The work of other sessions blocks a closure | full | `test/lifecycle.test.mjs: the orchestrator closes only what is over: each condition alone forbids it, and changes nothing`, `test/git.test.mjs: in flight: the files and the commits of this branch only` | nothing |
| F18 | An act moves the HEAD of a checkout that belongs to somebody else | full | `test/e2e/guard.test.mjs: a checkout that the session does not own: every act is refused before any HEAD changes`, `test/launch.test.mjs: nothing is done to a checkout that jorch does not own`, `test/launch.test.mjs: a trunk checked out somewhere is refused at the launch, not once the work is done` | nothing |

F18 is about the acts of jorch. An agent that runs git by itself in a checkout of somebody else is not stopped.

The tests of F4 that CI runs have no panes. That a pane which the human has opened beside the window of a run survives its stop is
checked on a workstation only, with tmux, by `npm run check:host` (`test/host/handover.test.mjs`).

A former orchestrator is closed without a question only on a yes that the human has given ahead. That a real model then does what
`jorch takeover` tells it of each former one, closing it on the yes given ahead, or announcing its closure and closing it on the
written yes, is checked in the same way (`test/host/closing.test.mjs`).

## Scenarios

Eight of the adversarial [scenarios](spec/scenarios.md), of interrupted or concurrent acts, are followed here as the classes are.

| Scenario | Case | Coverage | Tests | Missing |
| --- | --- | --- | --- | --- |
| C | The incoming session starts, then the handover is interrupted just before or just after the transfer | full | `test/e2e/scenario-c.test.mjs: scenario C: cut before the transfer the job stays, cut after it only the new holder is resumed, and nothing asked is lost`, `test/e2e/handover-main.test.mjs: the orchestrator hands over at its threshold with two runs alive: nothing is lost, and the open question is asked again` | nothing |
| F | Two gates are required: the acceptance is refused, the publication not done | partial | `test/e2e/scenario-f.test.mjs: a yes that a hook gives merges nothing: the run is asked again, and only the yes of the human merges`, `test/e2e/scenario-f.test.mjs: the go withdrawn while the question shows, or after a yes: it lapses, and after a new go the human is asked again`, `test/e2e/scenario-f.test.mjs: a yes outlives a resume of its run: merged without a new question`, `test/e2e/scenario-f.test.mjs: a yes does not pass to a new run on the same commit, launched after an abandon`, `test/e2e/scenario-f.test.mjs: a handover while the question shows waits for the answer, and the new session merges on that yes`, `test/e2e/scenario-f.test.mjs: a question left unanswered lapses at the handover: the new session asks it again before it merges`, `test/e2e/acceptance.test.mjs: a yes holds for one commit and the last question counts; what others land without a conflict asks nothing`, `test/e2e/acceptance.test.mjs: a no while the merge is tested takes the yes back: nothing lands`, `test/e2e/acceptance.test.mjs: the go withdrawn and given again while the merge is tested takes the yes back: nothing lands`, `test/trial.test.mjs: from the go to the merge by jorch try: not tried yet, tried again, accepted`, `test/trial-later.test.mjs: a yes to merge without a trial holds no more for another commit, nor after a go given since`, `test/trial-later.test.mjs: words of the human put a trial off, and what they choose holds for that commit alone` | publication, the second gate, comes with a later increment: the yes to the acceptance is the only one that a merge asks |
| U | A session is killed outright, resumed, then closed | full | `test/e2e/scenario-u.test.mjs: scenario U: killed outright, resumed, then closed, a run says at least, with its tokens, and closes as any other` | nothing |
| V | A small task proves larger than its brief while its run works | full | `test/e2e/scenario-v.test.mjs: scenario V: the run reports blocked, the trunk stays where it was; abandoned, the brief is written over and has a new go` | nothing |
| W | The orchestrator writes a brief over while the question of its go shows | full | `test/e2e/scenario-w.test.mjs: scenario W: the answer given to the former text lapses and starts nothing; asked again, the question has the new one`, `test/brief.test.mjs: before its go a brief is written over: one file, another revision, and an answer about the former text starts nothing` | nothing |
| X | Two repositories have a plan of the same name and the same text; both gos are asked, one slot is free | full | `test/e2e/scenario-x.test.mjs: scenario X: two gos for the same name, one slot free: the plan named in full runs, the other waits for the slot`, `test/e2e/scenario-x.test.mjs: each command that names a plan: a bare name of two is refused with both, one of a single repository is accepted` | nothing |
| Y | The folder of a repository is moved while one of its runs works, then another folder is given in its place | full | `test/e2e/scenario-y.test.mjs: scenario Y: the status says that it is gone, its plans wait, the others go on; no copy takes its place`, `test/e2e/scenario-y.test.mjs: scenario Y, the right folder: rows and worktrees follow, the work not committed is there, the run ends`, `test/repo.test.mjs: all that is missing is named at once, and the human confirms each commit`, `test/repo.test.mjs: a merge undone and cleaned up is refused, then accepted once the human says so` | nothing |
| Z | The human gives a go, then wants another level; the first question may still show, or the run may have started | full | `test/e2e/scenario-z.test.mjs: scenario Z: the last go answered gives the level of the next start; a go withdrawn takes its level with it`, `test/e2e/scenario-z.test.mjs: the level of a talk is the one of its session at its start, at a resume and at a reopening`, `test/handover-run.test.mjs: the session that relieves a run writes at the level of the last go, before and after its transfer` | nothing |

## Several runs

- **Nothing forces an agent to take its turn.** The checks and merges of jorch, the commands of `jorch-heavy` and `jorch-mutate` share one stock
  for the whole machine. The session sheets and the typed agents say what to run with that command. What they run without it starts at once,
  beside the rest, and counts for nothing.
- **A list of mutations is one heavy work,** though it runs up to half of the cores at once, each run with its memory. Its copies of the
  working tree can still lead back to it by an absolute path, and a mutation is then "not seen" wrongly. Tests that cannot run beside
  themselves are found before the first mutation, but two sets that share a port, or a collision that comes only sometimes, give a "seen"
  wrongly: `--jobs 1` plays them alone. No test plays a reflink, the copies that another user has left, nor `make` and other build tools
  themselves.
- **Giving way is a priority, not a limit.** Nice 19 counts within one CPU group, and the sessions of jorch are one. A `jorch-heavy`
  that you type in a terminal of yours is in the group of that terminal, gives way there only, and has no part of the weight of jorch.
  This weight counts only against the other groups of `app.slice`, such as a browser or a terminal: the shell of the desktop and the
  sound server are in `session.slice`, which weighs as much as the whole of `app.slice`, so against them it changes nothing.
  Without systemd, Linux may group processes by terminal session (autogroup), and nice then counts little between them. The git that a
  check or a merge runs itself, to make its checkout for instance, keeps the usual priority. The tests see the priorities and the call
  to systemd; what these leave to others was measured by hand on one workstation, and depends on what else jorch does meanwhile.
- **Free memory counts only before a work begins.** With `heavy.free`, a heavy work goes beside another one only with that much memory
  free, and not within 20 seconds of its start. What grows later, or runs without `jorch-heavy`, can still fill the memory. A program
  installed as a snap leaves the slice of the sessions: no limit of memory holds it, and only the figure of the machine sees it. No test
  fills the memory: the tests give the two figures in files of their own.
- **The CI never waits.** With `heavy.busy`, a heavy work waits for a job that runs here, 30 minutes at most. A job that begins during a
  heavy work plays beside it.
- **What has left both its process group and its mark.** A heavy work ends all that is in the process groups of its commands, and each
  process whose environment carries its mark. One that has dropped both, such as `setsid env -i <command>`, is not looked for: it
  goes on after the place is given back, until its session is stopped.
- **Without `heavy.db`.** When this file cannot be opened, or when another process, stopped for instance, keeps it locked for 30
  seconds, a heavy work says so in one `warning:` line and goes without a turn. More than the stock can then be at work.
- **A fixed port.** Where the tests listen on a fixed port, two commands that run them cannot both be green: a command of an
  agent that takes no turn can hold the port while jorch plays a check or a merge. A red check beside another live run is played once more, in a
  new checkout; a red merge is not. Such a project makes the port free to choose, or keeps one slot.
- **Red together, seen by the tests that are played only.** A merge is judged by the tests of the work, those that its
  criterion names, the test files that the trunk has changed since the worktree of the run was made, those that the criteria
  of the runs landed there name, and by the criterion itself when the merge holds other files than the checked head. With a
  `suite` in `jorch.json`, the merge of a run is judged by the whole suite in place of the test files of others. What none of
  these shows lands. A project that wants more names its whole suite in `suite`.

## Known limits

None of these merges work twice. Four of them can lose work: they say so.

**Launch**

- A launcher killed while git creates the worktree: git goes on alone. If it ends after the next launch has cleared the
  failed start, a folder and a branch stay that jorch no longer knows. Nothing runs there. Remove them by hand, with
  `git worktree remove <path>`, then `git branch -D <Sn>`. Never so for a session that was reopened: its branch may hold
  commits that never landed. `jorch reopen` is refused as long as that git fills the folder. If it was killed too, the
  folder is only a part of the work: `git worktree remove -f -f <path>`, and the reopening makes it again.
- `jorch` and git killed together while git creates the worktree: git may leave the folder locked, and jorch cannot remove
  it. The orchestrator is told that it is kept, and `git worktree remove -f -f <path>` removes it.
- A plan delivered without jorch, whose file has an `id` and says `status: ready`, is listed as ready, and a plan that requires it
  never starts. Any other word than `ready` takes it off the list.
- A run whose trial is put off frees its slot, and takes one again as soon as it works: more runs than slots may then be at work.

**Conversation**

- Words typed at the very moment when the harness dies, before it writes them, are lost, and do not stop a closure.
- A new conversation in the same window is not seen if every one of its hooks is lost. Each hook waits 25 seconds for the
  registry.
- If the hook that tells of a turn ended by an error is lost, the orchestrator is only told after two hours that the session
  stays silent.
- The OpenAI quota is read with a false login and a false `fetch`. The true address was called once by hand: OpenAI does not document
  it, and no test would see it change or close. The login of another version of OpenCode than the tested one is not read either.
- What an outage of the server, or a quota that is used up, does to the orchestrator is played with a false harness only. Its notices
  come back every two hours once the human has been told, those of any other session only when its wait ends, once a day; that a real
  Claude Code whose quota has come back takes them, in the terminal or by Remote Control, has not been tried. A signal (`silent`,
  `deaf`, `late`, `request-overdue`) is given twice, then only when the wait of its session ends, once a day.
- A permission or a question that still waits may be hidden by what a call made in parallel writes in the conversation: it is
  then no longer shown as waiting.
- **The acts of the human.** The guard catches a mistake, not malice. A conversation of Claude Code is known by
  `CLAUDE_CODE_SESSION_ID` alone: an agent that takes it out of the environment of a command passes for the human, and so does an agent
  of another harness, which does not set it. A tmux server that was started from a conversation gives it to all its windows: a true
  terminal there is refused.

**Gates**

A go given in writing is judged by facts, not by meaning.

- jorch cannot tell what words mean. The orchestrator says which plans the words are about, the whole message is kept with the gate, and
  the orchestrator says in one line what it launches.
- The closed list of words of refusal, in French and in English, stops a mistake and does not understand a sentence: "hello can sleep"
  passes, and so does "no, do not close them, S3 is still useful" given with `--keep S3`. Neither "but", "mais", "if" nor "si" is on it.
- A short paste is not marked by Claude Code: jorch cannot tell it from what is typed, and reads it as their words.
- In a line with ` -> `, a refusal typed before the first arrow is not seen: "G145 non, G146 -> oui" passes.
- A line that begins with "-> " answers a text on the lines above, which are not taken out: they count as typed.
- An arrow in a sentence of your own, as in "Rename foo -> bar everywhere", takes the words before it out, for a written yes, `jorch gate
  keep`, `jorch decide` and `jorch instruct` alike: they are refused `not-said`.
- Only a message that Claude Code signs as typed by you counts. One that it does not sign brings the question back.
- A level is looked for in the announcement only when the plan or the go asks one. One said wrongly for a plan that asks none is not seen.
  So is the moment of the trial, only when the go gives one, changes that of the go in force, or follows a `before` of an earlier go.
- The announcement is cut at each number of a gate, and the first piece that holds the plan or the need is judged. A swap is not seen in a
  message that writes each number after its text, "more (G1), hello (G2)", nor where the piece of the wrong number also holds the right
  text: "G1 `cache`, which needs `schema`"; a need whose text is inside that of the other; a name or a level that is a word of the need,
  or of a sentence after the last number, "the deep one goes first".
- For a go given by the name of a plan, git says what the trunk had when you wrote, from the date of each of its moves. A move made with a
  forced date (`GIT_COMMITTER_DATE`) makes this wrong. When git has no log of the trunk, or one that begins after your message, the go
  by name is refused (`revision-changed`): the question is the way.
- By number, an announcement that takes back a level chosen at a former go shows the standard level in the text of jorch, which does not
  check that the orchestrator said so.
- A repository name given to another repository after your message counts for the new one.

That a real model then gives a go on the words that say yes, at once and without a question, gives none on a "yes, but" about the
first plan, and that words typed while it announces give nothing, is checked on a workstation only, by `npm run check:host`
(`test/host/written-go.test.mjs`).

An answer to a gate is judged on the source that the conversation gives it, in the row written after the answer. Only a source
`hook` refuses it, in the terminal as by Remote Control: this was a choice of the human, so that no go is lost for want of a
proof.

- The answer of a hook would be counted when the conversation cannot say who answered: a Claude Code that writes no source, a
  conversation file that is gone or unreadable, or one that holds no row of the answer once a turn of the session that asked is
  over. The same holds for a source that is neither `hook` nor `user_temporary`. `jorch status` then shows the answer as not
  proven, and the report of the session has to be read. A closure answered after that report is shown in the status only.
- An answer takes effect once its row is read: at the next command or hook of jorch, or within a second while a `jorch wait`
  lives. When no row can be found, that is at the end of the turn: until then a command that needs the decision is refused.
- A closure counted without proof closes nothing when the conversation itself cannot be read: the conversation then reads as
  newer than every yes, so no yes is enough, as said under **Closure**.
- An orchestrator that `jorch start` replaces loses an answer that is not judged yet, because it died between the answer and
  its row, or because its conversation cannot be read before the end of its turn: the gate lapses with it, and the go is asked
  again. A handover does not lose it: the answer is judged before the transfer.

**Temporary files**

- What a command writes elsewhere than in the temporary folder of its session, straight in `/tmp` for example, is not removed.
- The folder is looked for under the `TMPDIR` of whoever closes, or starts: another one than at the start of the session, and it
  stays.
- A session reopened at the very moment of the removal, or whose removal was killed, may leave a folder `<address>.gone`: it goes
  once the session is closed again.
- The folder of a closed session stays while a process of it runs, without a word, or while jorch cannot tell what runs or cannot
  remove it, with a `warning:` line. Each later closure or start looks again.

**Task**

- The criterion is the authorized one, but a script of the repository that it calls is the one of the branch: a run can
  change it. The review has to see it.
- The second try of a red criterion has a checkout of its own. What the first one has left elsewhere, in `/tmp` or in a database, is
  still there.
- A preparation, a criterion, a suite or a test run that does not end is killed by jorch: the preparation after 10 minutes, the others
  after 15 for each command. A criterion or a suite is then red; a preparation or the tests of an integration are refused. A
  command that needs more cannot be run in this version.
- A `jorch task check` or `jorch integrate` that is itself killed leaves its command running, without this limit, until the
  next heavy work, of any session: that one first kills the process group of the command and every process that carries the state
  folder of its checkout, sees them gone and removes the checkout. If none comes, the command runs until its session is stopped.
- A process that has left both the process group of its command and that environment is not reached: it lives on until its session is
  stopped.

**Integration**

- When the work is already on the trunk by another commit, `jorch integrate` answers `conflict` if the commits of the run
  are there, and `nothing-to-merge` if only their changes are, after a squash or a cherry-pick. The run cannot be done from
  there: either it adds a commit that brings something new, or the human ends it (`jorch abandon`, or the `closure` gate).
- An empty test suite of the work is no test, but in the results of a tool other than the test runner of Node, where it may be counted
  as one that ran. The review has to see it.
- The tests of a merge, then its criterion when something has landed beside the run, then the `suite` when the project names one,
  are played in the same checkout: each finds there what the former ones have left. The criterion has judged the head of the
  branch in a checkout of its own.
- The command of `suite` is the one of the trunk, but a script of the repository that it calls is the one of the merge: a run can
  weaken that script. The review has to see it.
- Work of others that a merge takes out is said in the report, once it is on the trunk: nothing refuses it. jorch compares lines. One
  that others have removed and that comes back is not seen, nor is one that the merge adds or leaves elsewhere in the files that it
  changes, or that others had only moved. A line rewritten for a good reason is named too: the report has to say why. Above 32 MB of
  changes, jorch does not compare, and says `unknown`.
- The merge is held on the grades that jorch reads in a file that the session has copied: it does not know who wrote it, nor how
  much of the diff the reviewer was given.
- A `jorch.json` that can be read, but whose `prepare` fails, still lands: the next check or merge of any run is refused
  (`prepare-failed`), until it is corrected on the trunk by hand.
- A pattern of `jorch.json` that matches nothing for another reason than its first or last character is not pointed out.
- A trunk moved back by hand after a merge is noticed by the `done` report and by `jorch close`, which refuse. `jorch integrate` still
  says that the merge is integrated, and a trunk moved back after the report leaves the plan done. A `git revert` is not noticed: the
  commits are still there.
- A test result of more than 64 million characters is cut, and refused as unreadable. A criterion with such an output is
  judged on its exit code alone. What is kept of such an output ends before the line that the cut would split, or, of one without any
  line end, before its last white space: of one without any of these, nothing.
- A word of the criterion selects no test if it holds `..` or two `{`, or if it has about 1,000 characters or more.

**Acceptance**

- The yes is about a commit. `jorch try` plays the command of a run in its worktree, at that commit: jorch does not see what
  files ignored by git add to it. In a talk, or when the human says that they have tried, it does not see what ran either.
- After the merge, `jorch try` plays the command on the tip of the trunk, with what was merged since.
- In a talk, a `suite` that is red, a secret or a conflict born after the yes costs another yes: what is corrected is another commit.
- A talk reviews and tests what no pattern of `notCode` matches. jorch cannot tell a script that only draws a picture from other code:
  to have it land without a review, its folder goes into `notCode`, by a plan, and its files need no test either.
- The lists of `notCode` were written for tests alone, and some hold programs that no test can play: in a talk, they land on the yes
  alone. The question names them among the files, not apart.
- After a handover, `jorch takeover` does not list the last answer, yes or no: `jorch gate list --about <plan>` does.
- After a **Not as it is** without a word, the run ends its turn to wait for what the human has to say, and `jorch status` does
  not show that it waits for them. Two hours later, the orchestrator is told that the run stays silent.
- While a run corrects after words written in the place of an answer, `jorch status` still says that the former question waits for
  your answer.
- `jorch integrate` killed after the trunk has moved and before the registry has recorded it: until it is run again, the question
  can still be asked, and says "Nothing is merged yet". The evidence of that merge may name a yes that a later one had replaced.

**Report**

- `jorch ack` accepts the current report, even if the session has filed it after you read the former one. Compare the version
  that it prints.

**Framing**

- A framing is kept from the rules by their paths only. A file that `CLAUDE.md` imports, or that a link of the trunk reaches
  from such a path (`CLAUDE.md` itself, or `.claude/skills`, as a link to a folder of `docs/`), is landed like any document
  when `documents` lists it. The review has to see it.
- Of a plan that a framing lands, jorch checks the format, and only when its header says `status: ready` and gives an `id`: not whether its
  scope or its criterion exist.
- A framing lands without any test. Where a test of the project reads its documents, a framing can turn the trunk red, and only
  the next run of the whole suite shows it.

**Requests, instructions and texts**

- A request to a run that is still starting is accepted. If that start fails, the request lapses and its sender is told.
- The guard against secrets catches a mistake, not malice. It knows a short list of forms: an unknown or a disguised secret
  passes. It reads what a command is given to record, and what jorch keeps or shows of the output of a command of the project, where
  the whole line is hidden. It does not read what a hook gives (a free answer in the dialog of a gate, the command of a background
  task), what a command run by `jorch-heavy` prints as it goes, nor the error lines of OpenCode. A token that a test writes in two
  lines, or with its colour codes spelled out in its name, passes. A file of output written before this version stays as it was.
  Of an output that was not read to its end, or was cut without any line end, what follows its last white space alone is taken out: a
  token that a terminal sequence with a space in it cuts in two may keep its first part there.
  A bearer token passes when its header is not on its line or is written another way than `Authorization: Bearer` (in code, with
  escaped quotes), when it is shorter than 16 characters, holds no 8 letters and digits in a row that mix both, or is cut or masked
  (`...`, `***`, `xxxx`). A long placeholder or a plain name behind a known prefix may be refused, or hidden. Hugging Face and Google
  give no length for their secrets: one of another length than those seen may pass.
- The lists of `jorch status` and `jorch gate list` print no control character. When a session runs them, what waits for it follows
  on the error stream as it is, control characters included.

- Only a line of a handover note that names an object of jorch together with a word of state is pointed out. A state told in
  other words passes: it changes no act of jorch, which reads no note to decide, but the new session may believe it.

**Push**

- The scanner knows a list of forms: what it does not see leaves. What the remote already holds excuses a secret that comes after it: an
  exception that lands before the secret that it excuses counts.
- Three things are not read by the scan, at the merge as at the push, and nothing says so:
  - a text in UTF-16;
  - a file that the default rules of the scanner leave out by its name, such as a `.png`, a `.bin` or a `package-lock.json`;
  - what a file of Git LFS holds. Only its pointer is read: the content leaves unread.
- Of a commit, the scan reads the message and each text that a person can write in its headers. It does not read the signatures of the
  commit, nor the armored part of one in a tag that a merge copies.
- A commit taken off the remote is known by its identifier: the same change brought back by a rebase or a cherry-pick is not seen as
  `taken-off`. Where git has pruned the last commit seen on the remote before a try has seen it taken off, the older ones taken off with it
  are not known. Another folder, trunk or address forgets them all, and so does a `push/<name>.json` that is lost.
- What you push by hand, then take off the remote before jorch has looked, is not seen as `taken-off`.
- Only the project that the address names is asked about. One that its forge copies to a public project is pushed to.
- The limits of the [scan](registry.md#the-settings-and-the-secrets-of-a-branch) and of [Git LFS](registry.md#the-push-of-a-trunk) hold.
  Two more: a custom transfer agent (`lfs.standalonetransferagent`) is not looked for, and nor are the attributes that only earlier commits
  of what leaves hold.
- A `403` of the forge is read as no answer: it is told after 30 minutes only.
- On a forge whose pages are at an http address, jorch keeps no `page`: it cannot tell that it has seen a run of the newest commit once a
  full page no longer holds one, and says then `none`.
- A merge with a lower number that lands after a push and is then taken out by a rewriting is not seen as `rewritten`.
- For a plan with an acceptance, the scan comes after the yes of the human: a secret found then costs a second yes.
- A temporary folder that is really mounted `noexec`, and another git than 2.53, were not tried.
- The push towards a real GitLab and a real GitHub (`test/host/push-forges.test.mjs`), and the one that outlives its session
  (`test/host/push-session.test.mjs`), are played on a workstation only, when `HOST_CHECK_REMOTES` names a private throwaway project on
  each forge. CI plays neither.
- In both files the test writes the merges in the registry: no `jorch integrate` lands them.
- Not shown towards a real forge: an https address, a project that is not private, a signed out or refused login, a refusal of the server,
  Git LFS, a remote that has moved, a long history.
- Not shown with a real session: more than one remote (GitLab alone, without its private check), a slow server (a hook of this machine
  makes the push slow), the closure of a run or of a framing (a talk is closed), and a model other than the smallest.
- A push that `wait` or a session starts is given neither a display, nor a terminal, nor the socket of the agent of ssh: a locked key or an
  absent credential fails instead of asking. Not seen: a credential helper or a keyring that opens a window by its own means, without the
  display that it is refused. The machine of the checks has none: its helpers are those of git, and the one of `glab` for one host.

**Delegate**

- The look for secrets of `jorch delegate` does not read what the preparation of the commit adds to the copy, nor what a push does not read:
  a text in UTF-16, a file that the default rules of the scanner leave out by its name, what a file of Git LFS holds. Of these, the line of
  the question names only the files left out by their name.
- It reads what git has recorded, and the copy that leaves is a checkout of your repository. What a filter of git writes there, such as the
  decryption of git-crypt, and what `git replace` puts in the place of an object, leave unread.
- A finding, or a scan that cannot be made, stops no first turn: the human reads one line. A `--send` typed in a terminal without looking
  first shows no line at all.
- Of the base, a finding counts when the diff shows one of its lines. A secret of several lines that the diff shows in part is found only if
  the scanner finds it in the whole file of the base.
- A finding in a file of the base whose name jorch cannot match with git's, one that is not UTF-8, counts even where the diff does not
  show it.
- A follow-up compares findings, not contents: a secret that the scanner does not know leaves in it as in a first turn.
- The tool `jorch_look` is played with a false `opencode`, and the true one is asked once to name the colour of a picture
  (`test/host/opencode.test.mjs`). What OpenCode says to a model that takes no picture was tried by hand only.
- `jorch_look` reads the first bytes and the end of a picture, not the rest: a damaged one that has both is shown, and a provider may refuse it.

**Closure**

- Work can be lost here: the files that git ignores in the worktree of a run, a talk or a framing are removed with it,
  without a word. A worktree
  nested in an ignored folder, in `.claude/worktrees/` for example, goes that way with its files not committed.
- A message that Claude Code queues without its text is told from yours by a row signed as the machine's, sent within 100 ms of
  it: a form seen on real conversations, not documented. A version that signs or times it otherwise leaves it `unknown`, and the
  session asks for its closure.
- A yes given ahead closes a run in which you wrote before its report: what you wrote there and the report does not mention is not
  read again by anybody.
- A `jorch wait` reads no conversation: of a live run that only its own open question holds back, the orchestrator is told it is
  over only where jorch already knows that you wrote there, or where a command has said `nothing now` of it.
- Without a yes given ahead, a run that you keep open and that has a question open is told `nothing now`, and nothing follows:
  `jorch status` says what comes next.
- A line of a conversation that cannot be read, cut by the death of the harness for example, or a conversation whose file
  is gone, counts as newer than any agreement: no closure is accepted, and the refusal sends the human to `jorch abandon <Sn>`.
  A plan that is done stays done, and the worktree is kept.
- Work can be lost here: where `core.fileMode` is `false`, a change of nothing but the mode of a file is not seen, and it is removed with
  the worktree. So is what a `clean` filter of git takes out of a file: git compares what is left.
- Work can be lost here: a repository made with `git init` in a tracked folder holds the removal back, but not where the name of that folder
  is not valid UTF-8.
- A removal stopped once a `.gitignore` that is not tracked is gone, as the one of a folder that ignores itself (`.venv/`), is not finished
  by jorch: the refusal names the folder. Delete it by hand, then run `jorch close <Sn>` again.
- A removal stopped inside a submodule, once its `.git` is gone, is not finished by jorch. The same holds for a removal that
  failed after git had forgotten the worktree. Delete the folder by hand, then run `jorch close <Sn>` again.
- Work can be lost here: a commit made in a submodule under a tag, or in a shallow copy, is taken for one of the remote when it is
  older than the worktree. The session makes one only with a false date, or after its clock was set back. Another session may have
  landed one without pushing it: once the folder of that session is deleted by hand, this one may be the last to have it.
  A folder copied without its dates does not make the worktree younger, unless git has also dropped the first lines of its log, after 90
  days. Without a file of that log (`core.logAllRefUpdates` at `false`), nothing counts as older: the removal is held back, and nothing is lost.
- A commit of a submodule that is on no branch of its remote still holds back the removal when it has no tag, or when it is younger than
  the worktree: a release made since, or a shallow copy that the run has moved to a newer commit. Nothing is lost.
  `git fetch --unshallow`, or `jorch abandon <Sn>`, settles it.
- If the remote of a submodule has rewritten its branch, the old commits are on no remote any more: the removal is refused,
  although nothing of the session would be lost.

**Registry**

- A program that keeps a read of the registry open, such as a database browser, blocks every write. A jorch command then
  fails after 5 seconds with `database is locked`, and what a hook had to record is lost after 25 seconds. Close that program
  and run the command again. To look at the registry, use `jorch export`.

**Update**

`test/e2e/update.test.mjs` and `test/update.test.mjs` play an update beside a run, a talk and an orchestrator, with a false harness:
`test/e2e/update.test.mjs: a step of the schema beside a live run, a talk and an orchestrator: the same processes go on, act, and are woken by their waits`,
`test/e2e/update.test.mjs: a switch that git refuses, a copy that fails and a COMMIT that fails: all as before, and the yes still holds`.
That a real Claude Code still follows a `jorch wait` that has replaced itself, and is woken by it, is checked on a workstation only, by
`npm run check:host` (`test/host/update.test.mjs`).

- A command that starts in the instant when git writes the files of the new version can load files of both. It fails, or it upgrades the
  registry by itself when no run is live. A command is run again; a hook of that instant is lost.
- The new sheet of a session is outside its worktree. In the modes `manual` and `acceptEdits`, Claude Code 2.1.358 asks the human before it reads it, once
  for each session: the check above says yes for the mode `manual`. In `auto` it did not ask.
- A `jorch wait` started by a version without `jorch update` does not know how to go on with the new code. It goes when it has delivered
  something, after 23 hours, or when its session is started again, not at the next turn: a new wait is refused while it lives. If the schema
  or the version goes up before that, it ends in silence, and an idle session is told as `deaf`.
- An update killed between the move of the folder and the end of its transaction leaves the new code on the former registry. Beside a live run,
  every command is then refused with `live-run` until `jorch update HEAD`. A wait goes on. A hook waits about 25 seconds, and what it had
  to record is then lost.
- Nothing holds new checks, merges or pushes back while an update waits. With several runs it may give up after 60 minutes.
- A check that waits for its turn of heavy work during an update that raises the schema is refused once its turn comes: nothing was
  done, and the same command is run again.
- A session that has reported is not told that its sheet has changed. A run sent back later goes on with its former one.
- An update that is run again after it was cut tells every session at work, since nothing says which sheets have changed.
- `jorch wait` tries for one minute to go on with the new code. When the folder of jorch stays older than its registry for longer, it ends as
  before.

**Several repositories**

- After a `jorch repo move`, the submodules inside a worktree are not repaired: `git worktree repair` leaves them, and git
  cannot read them there. Nothing is lost: their commits follow the folder, and jorch refuses to remove such a worktree.
- `jorch repo move` cannot see that the new folder lacks a commit that jorch has never seen, such as one not checked yet.
- `jorch repo move` does not check the ideas that jorch has landed or set aside: the log does not say in which repository. An
  old copy that lacks only that is accepted as the true folder.
- A repository that is lost for good stays in `jorch repo list`: no command forgets one. `jorch gate withdraw` and `jorch abandon` end
  what is open there. The same holds for a history made again in place and added under another name by mistake: it stays another
  repository, and the former name stays taken.
- While a repository is gone, a question about one of its plans can neither be answered, "Not now" included, nor withdrawn: it
  waits until the repository is back, or until `jorch start --replace`. A closed session whose removal had stopped half-way
  stays in the status as long.
- A repository whose folder could not be read at the upgrade is known by its folder alone, whatever stands there, until `jorch repo
  add` is given again on it.

**Cost**

- A session killed, then resumed by hand outside jorch: when its agents hide the gap, the amount passes for whole, without `at least`.

**Chrome**

- No test plays the real Chrome, nor a real Claude Code started with `--chrome` or `--no-chrome`: the tests read the arguments of the start.
- `no-chrome` knows only the key of `--api-key-file`. A key or another provider set in the settings of Claude Code is not seen: the
  session starts, and has no Chrome.
- The words `Claude in Chrome` are looked for in the whole announcement of a go: a need that holds them already satisfies it.

**Level**

- A harness that does not know an effort for a model takes the nearest lower one. jorch does not check it.
- A session may give its agent a model all the same, and the harness obeys: the sheet forbids it, jorch does not see it. The
  real model can be read in what the harness records.
- A run at work keeps its level until its next resume, though a later go has given another one.
- An effort that a variable imposes is said in the question of a go only, not by `jorch talk` or `jorch frame` typed by the
  human, and `settings.local.json` is not read.
