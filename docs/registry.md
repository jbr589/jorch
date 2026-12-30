# The registry

The tables of the registry and the names written in them. The lists of acts and of kinds are closed: a name that is not here
does not exist in this version. `jorch export` prints every row, one JSON object per line. A column named `at` or ending with
`_at` is a time in milliseconds; it is empty for what was written before the registry kept it. These two commands keep the
history, and what the sessions were told:

```sh
jorch export | grep '"table":"event"'
jorch export | grep '"table":"notice"'
```

## Who types a command

jorch tells it by the environment of the command:

- with `JORCH_SESSION`, the session of that address, whatever conversation it names;
- else, with `CLAUDE_CODE_SESSION_ID`, a conversation of Claude Code. One that `transcript` holds is one of a session, resumed by hand: every
  command is refused to it with `resumed-by-hand`. One that it does not hold, jorch has not started: it may run only `status`, `read`,
  `show`, `export`, `eta`, `cost`, `lessons`, `leftovers`, `gate list`, `repo list`, `request --list`, `brief --check`, `idea` without
  `--drop`, `resume` without an address or with `S0`, and `delegate`, which refuses by itself what sends or forgets. Every other command,
  one added later included, is refused with `human-only`. What it may do there is an act of `H`;
- without either, the human, `H`.

`hook` and `version` are not looked at. Before the first start, a refusal makes no registry.

## Tables

| Table | One row for |
| --- | --- |
| `meta` | the registry itself: its id, its schema and the version that wrote it |
| `repo` | a repository: `path`, its folder; `trunk`; `label`, its name; `root`, the first commit of its trunk, by which it is known when its folder has moved, empty when it could not be read. When another repository was added in its former folder, `path` is that folder followed by `//` and its name between brackets, which is no folder, until `jorch repo move` |
| `plan` | a plan, its state and the attempts its go allows |
| `session` | a session, from its start to its closure; `noted` is the last note given to its attempt and conversation; `key_file` is the path of the file of the API key that pays it, empty when Claude Code pays as it is set up, never the key. `tier` and `effort` are the level asked for a talk or a framing, empty when none was asked. `chrome` is 1 for a talk or a framing started with Claude in Chrome, else 0. `cost` is [what it has cost](#the-cost-of-a-closed-session-jorch-cost---json), read once it is closed; empty: not read yet |
| `lease` | a holder of the role of orchestrator: `active`, or `handing-over` while its handover is open. One at most is in these two states |
| `run` | a run of a plan by a session, the present one: a handover changes it, and so the `session` of `worktree` and of `integration` |
| `transcript` | a conversation of a session, where what was written to it is read |
| `sent_prompt` | a prompt that jorch sent, so that it is not taken for the words of the human |
| `worktree` | the worktree and the branch of a session; both keep the name of the first one |
| `task` | the task of a run, its tries and their results. `writer` is empty until OpenCode is called, else the JSON that jorch decides by: `conversation` (`id`, `model`, `try`, `begun`, true once a call has ended with an answer or with a changed file), `last`, the outcome of the last call, empty while one is under way and after one that was killed, `cuts` (`try`, `n`), the calls cut in a try, `commits`, how many it has made, `text`, the text of `--file`, kept until a call ends as `written` or `nothing`, so that a call without one sends it again after a cut, and `over`, the number of the `go` whose writer has given way to Claude |
| `gate` | a question that only the human decides, or a decision the human gave; `type` may be `instruction`. The `subject` of an `acceptance` is the commit that the human tries. That of a talk has no `plan`: its `target` is the address of the talk, and under the commit, one per line, the tests that the talk names, in order and once; its yes is `executed` once the talk has been reopened. That of a run is `executed` when a go that changes the moment of its trial has lapsed it: an answer that gives no yes then opens it again, to be judged as any other, which clears the mark. The `subject` of the `go` of a need, which has no plan, is the type and the name of the session to start, `framing READ-CI`; the type alone for a go given before such a session had a name. A `closure` that the orchestrator asks about talks and framings, one or several, has for `target` their addresses, in order, separated by a space, and for `subject` those that the question names as staying open; its yes has the `decision` `close`, and `executed` stays 0. Whether it counts for a session is read from the times: asked after the current report of that session, where nobody but the machine has written since. A `closure` whose `target` is `S0` is about every former orchestrator, and every talk, framing or run that it covers, whatever its repository: its `subject` is its end, a date in UTC, or empty, and its yes has the `decision` `ahead`. It is in force as long as it is the last row of this kind and its end has not passed. A row with `source` `free` and no `decision`, one for each session that the human keeps open in writing, or the announcement itself, records that they keep it. `target` is a plan by its name alone, whose repository is `repo`: the one of its plan, for the go of a need the one where its session will work, else the one of the session that asks. `tier` and `effort` are the level that the human chose at this go, for a plan or for the session of a need; empty, each is the one of the plan, or none is asked. `writer` is the model with which OpenCode writes the work of the plan, empty when Claude does. For a plan, the last go given on its revision counts. `chrome` is 1 for the `go` of a need whose session is to have Claude in Chrome, else 0. `trial` (`before`, `after` or `none`) is when the human tries the work of the plan, chosen at this go; empty, the plan says. `asks` counts the times that its question was shown: 0 on a `go` or a `closure` announced, or given without any question, and on what the human keeps open in writing. A `go` or a `closure` given in writing has `source` `free`, `entry` the whole message of the human, `answer` the words quoted, `decided_at` the time of the message and no `tool_use`; named by the human without an announcement, its `question` is empty |
| `trial` | what a run has shown the human to try, before its merge or after it, of one commit, `head`; `what` is the file of `jorch trial`, `session` the run that holds it, moved by a handover. `state`: `open`, `good` or `bad` once the acceptance of that commit is judged, or once the human has ended a merged one, `dropped` once another file or commit has replaced it, or a go has asked for none, and for a merged one once a later merge of the same run has landed. `at` is when it was shown, or opened again by "Not tried yet"; `tried_at` and `tried` when and how it was tried, `{ "code" }` or `{ "signal" }`, with `interrupted` after Ctrl+C, or `{ "words" }`, the words of the human. Before the merge, it counts only while its run is live, its plan `running` and `head` the head of its branch: read, never written. `later_at` is when the human has put it off, and `later` their words, kept after a yes to merge without trying it. `merge`, `{ "commit", "at" }`, is written by the landing of its commit: from then on it counts whatever becomes of its run, plan and branch. One row per session may be `open` before a merge, and one after. `words` is what the human has said when ending a merged one |
| `integration` | a request to merge the work of a session into the trunk. In its `evidence`, `review` is the `file` of the review, its `verdict`, how many `critical`, `major` and `minor` findings it holds, and `gate`, the yes to deliver them, when a serious one needed it; `accepted` is the `acceptance` gate of that commit, when the plan asks for one, and always for a talk, whose `review` is `null` when no code changed; `tests` is what the merge of a run or of a talk has played: `files`, `ran`, and `criterion` and `suite` when it played them |
| `report` | a version of the report of a session; `anomalies` lists what jorch found, not what the session declares in it |
| `notice` | something that a session has to be told |
| `request` | what one agent asks of another, `open` until it is `answered`, `withdrawn` or `lapsed`. `sender` and `addressee` are `S0`, the role `JORCH`, or the address of a session. With a `revision`, `object` is a file and `repo` the repository whose trunk has it; else `object` is any text, and `repo` the one of the session that asks |
| `note` | a fact that a session, or the human, attaches to plans; never edited |
| `note_plan` | a plan that a note is attached to |
| `instruction` | a restriction that the human has confirmed for several sessions: `scope` is `all`, `repo` or `plans`, whose `targets` are the path of the repository, or the numbers of the plans; `state` is `active`, `lifted` or `expired` |
| `acknowledgement` | an instruction and a session that has acknowledged it, or was refused by it |
| `handover` | the relief of a session, `outgoing`, by a new one, `incoming`: `open`, then `transferred` or `given-up`, with its `reason`. Until it is transferred, `outgoing` keeps the job. `note` is what it wrote for the other, and decides nothing; `deadline` is when it is given up; `stopping`, when the stop of the former session of a run began; `lapsed`, the gates that its transfer has lapsed, after those that `outgoing` was itself given to ask again |
| `event` | an accepted act, or a refused command; nothing reads it to decide |

## Acts (`event.act`)

One event for each act that was accepted, written with its effect. `actor` is `H` for the human, `T` for the tool, or the
address of a session. A refused act leaves no event of its own, but `refused` says it when a command of jorch was refused.
Besides `at`, `actor` and `act`, a row has the `attempt` that the command presented, the `object` of the act and its `detail`.

An instruction refuses acts by its `blocks`: `launch` refuses `launch`, `resume`, `talk`, `frame`, `reopen`, `claim` and `handover`, but
never the resume, the claim and the handover of the orchestrator;
`integration` refuses `integrate`, `integrated`, `idea`, `idea-drop` and `brief`; `push` refuses `push`, also the
one that T starts, and one on some plans refuses it when a merge of theirs would leave; `all` refuses all of these, `task-start` and `task-write`;
`none` refuses none. Until a session has acknowledged an instruction in its scope, these acts of it are refused too, `claim` apart. An `integrate` whose
merge the trunk already holds is not refused: nothing is left to land. An instruction on one repository refuses the orchestrator what it
does there, and nothing that it does in another one, wherever it runs. No other act is ever refused. The human is reminded, never
refused.

| `act` | What happened |
| --- | --- |
| `start` | an orchestrator is reserved |
| `talk` | the human starts a talk |
| `frame` | the human starts a framing |
| `reopen` | the human reopens a closed session |
| `withdraw` | the human withdraws the go of a plan or of a need, or the yes given ahead to close the finished sessions, or a run is abandoned because they chose to rewrite its plan |
| `repo` | the human adds a repository, changes its name or its trunk, or says where its folder has moved: every row then follows; `detail` gives both paths, and the commits said to be undone there |
| `abandon` | a session is abandoned: its rights are taken away |
| `launch` | a run is reserved, or a talk or a framing on the go of a need |
| `resume` | an interrupted session is reserved again |
| `handover` | the orchestrator, or a run, hands its job over: the session that relieves it is reserved, and gets no right yet |
| `stopping` | every check of the transfer of a run has passed: the processes of the former session, the object, are about to be stopped |
| `takeover` | that session takes the job: the former one, the object, is `relieved` and can do nothing more; the one of a run is `closed` at once |
| `give-up` | a handover that can no longer be made is given up: the outgoing session, the object, keeps the job, and the incoming one loses its rights |
| `given-up` | the processes of that incoming session are gone, and it is closed |
| `opening` | the folder is ready, the window is about to open |
| `claim` | the window takes the start over, just before it runs the agent |
| `release` | a start is looked at for its removal; `detail.failed` says whether it had failed |
| `released` | a failed start is over: what it had created is removed, or kept when it cannot be. `detail.uncounted` is there when the command of the agent was missing: true if the go of a run got its attempt back |
| `close` | a session is closed; a relieved orchestrator by the human, or by the holder on its `closure` gate, or on the one given ahead, whose number is then in `detail.ahead`; a talk, a framing or a run closed on that yes has it too |
| `removing` | its worktree is being removed: the session is reserved for it, as long as the process that removes it lives |
| `removed` | its worktree and its branch are removed |
| `abandoned` | the processes of an abandoned session are gone, and it is closed |
| `ceiling` | a go is withdrawn: its attempts are used up |
| `SessionStart` | the agent has started, or its conversation was cleared; `detail.source` is what the agent says of it (`startup`, `resume`, `clear` or `compact`), `detail.conversation` the conversation that begins or goes on |
| `UserPromptSubmit` | a turn begins; `detail.typed` is true when the human has typed what begins it |
| `Stop` | a turn ends |
| `StopFailure` | a turn ends on an error of the model |
| `Interrupt` | a turn is stopped by the human |
| `PermissionRequest` | the agent shows the human a permission or a question |
| `PostToolUse` | the question tool has been used |
| `trial` | a run shows a trial; the object is its session, empty when a trial that has been tried without a failure, or put off, was shown again, unchanged, and for a trial after the merge, for which nobody waits |
| `put-off` | the human puts a trial off with `jorch try <session> --later`, which ends a yes to merge its commit, but not the `accept` of a trial that was not shown again since: the gate keeps no `decision`, or lapses when not judged yet; the object is the session |
| `put-off-over` | `jorch try` ends a putting off, or finds that the commit would no longer merge; the object is the session, empty when nothing was put off |
| `trial-end` | a merged trial ends, at the end of `jorch try` or on the words of the human to the orchestrator; the object is the session |
| `try` | the human has run `jorch try` and its command has ended, or could not start; the object is the session, empty when the trial no longer counted |
| `gate-ask` | a gate is asked, or asked again |
| `gate-answer` | the question tool has returned; `detail` says what came of each gate, and an answer is only judged once the conversation says who gave it. Also a go or a closure given in writing by `jorch gate yes`, and what `jorch gate keep` keeps open, whose `detail.words` are the words quoted |
| `decide` | a session records a decision that the human wrote freely. It ends, as `lapsed` with its `decided_at` and no notice, the choice that this session has open about the same target and subject, and under `review-<n>` the one to deliver a commit |
| `task-start` | a try of the task begins |
| `task-check` | a check is asked on a commit; `detail` is what is known of its [turn](#the-turn-of-a-heavy-work), `null` when it took none |
| `task-checked` | its result, or the error that prevented it, and `cpu` |
| `task-failed` | a try is given up without a commit |
| `task-write` | a call of OpenCode begins |
| `task-written` | it has ended. `detail`: `writer`, `try`, `call` (`first`, `correction` or `after-cut`), `conversation`, `minutes`, `outcome` (`written`, `cut` or `nothing`), `reason`, `commit`, null when none was made, `files`, their number, and the totals of the conversation, `read`, `written`, `cached` tokens and `usd`, null when they cannot be read. The `outcome` is `refused`, with `writer`, `try`, `call` and `reason` alone, when nothing was sent, and `over`, with `writer` and `try`, when the human has had Claude finish |
| `integrate` | an integration is asked; `detail` is what is known of its [turn](#the-turn-of-a-heavy-work), `null` when it took none |
| `prepared` | the merge is recorded, then a second time once its tests are green. `detail`: `expected`, `merge` and `cpu`, as for the two below |
| `integrated` | the merge is landed on the trunk |
| `merge-found` | the merge was found already on the trunk, and is recorded |
| `integration-refused` | the integration stops; `detail.code` says why, beside `cpu`. A merge that has lost its place among the heavy works leaves no such event |
| `refused` | a command of `jorch` ended refused; `actor` is `T`, the object the session that ran it, `null` for the human, and `detail` is `{ verb, code, reason }`. `reason` is the line that was printed, cut to 300 characters, and left out when it looks like it holds a secret. Not for `push --due`, `hook`, `wait`, `export`, `version`, `update`, `eta`, `usage`, `lessons`, `leftovers`, `read` nor `jorch-heavy`, nor on a registry of a former schema. Only `jorch lessons` shows it |
| `push` | every check has passed, and the trunk of the repository, the object, is about to be sent; `detail` gives the commits `from`, null when the branch is not there, and `to` |
| `pushed` | its remote is seen to hold the commit `detail.to`; `detail.from` is what it was seen to hold before |
| `push-failed` | what holds the push back is told; `detail.code` says why |
| `report` | a report is filed. A `done` one ends in the same way the choices of its session that got free words |
| `ack` | a report is acknowledged, or sent back when `detail.reason` is there |
| `handled` | a session, or the human, has dealt with a notice |
| `observed` | T has judged an answer, or has seen what somebody has to be told, a run that no longer runs, a late notice, a gate that waits, a session that is silent or deaf, a request past its deadline or whose revision has changed, or the end of one of these |
| `interactive` | the human is seen to have written in a session |
| `closure-needed` | a closure is refused because only the human can agree to it, or a run that only they can close is told so at its report or its acknowledgement |
| `listen` | a `jorch wait` of the session is now the one that listens |
| `deliver` | notices are given to a session and marked, `detail` lists them; or the notes of its plan are given |
| `request` | a session asks something of another |
| `answer` | its addressee answers it |
| `request-withdraw` | its sender takes it back |
| `request-lapse` | the orchestrator, or the human, gives up an overdue request; `detail.reason` says why |
| `note` | a note is attached to plans |
| `idea` | an idea is added to the trunk, under `docs/ideas/`, by one commit that adds one file; jorch writes its `source` as `human` or `session`, and the `friction` of the model has no command yet |
| `idea-drop` | the human sets one or several ideas aside, by one commit that writes `state: abandoned` in the head of each file; `detail.ideas` lists them |
| `brief` | the orchestrator, or the human, adds a [brief](plan-format.md#briefs) to the trunk, or writes it over, by one commit that touches this file alone. The object is its file; the same text again leaves no event |
| `cost` | what a closed session has cost was read; `detail.kept` is false when nothing was written, since the session was reopened, or read by another command, meanwhile |
| `heavy` | a command of `jorch-heavy` has its turn and starts; `detail` is the `session` that started it, `null` for the human, its `command`, and what is known of its [turn](#the-turn-of-a-heavy-work) |
| `heavy-ended` | that command is over; `detail` has the same `session`, `command` and `waited`, with how long it `lasted`, the `code` that `jorch-heavy` ends with, and `cpu`. A `jorch-heavy` that is killed leaves no such event |
| `update` | another commit of jorch is installed; the object is its full id. `detail` gives the commits `from` and `to`, and `schemas`: the schema of the registry before, then after |
| `sign` | a command of a session that changes nothing else records its sign of life, when the former one is old |

### The turn of a heavy work

For a later analysis: nothing in jorch reads these figures. One that cannot be read is left out, without a word, and the events before
0.3.0 have `waited` alone, on `heavy` and `heavy-ended`.

| Field | What it is |
| --- | --- |
| `waited` | how long the work waited for its turn, in milliseconds |
| `held` | the same time by cause, those at zero left out: `place` (another work goes first), `memory` (what `heavy.free` asks), `program` (`heavy.busy`), `other` (the time to look, or to stop what a killed work has left) |
| `beside` | how many other works had a place as this one took its own |
| `free` | the memory that could still be taken then, in bytes, as `heavy.free` counts it |
| `load` | the load of the machine then, over one minute |
| `cpu` | at the end: the processor time used since the turn, in milliseconds, by the whole group (cgroup) of the caller. In a session, its agents and its other commands count too |

A command or a check inside a heavy command, or a work that goes without a turn, has neither `held` nor `beside`. A merge inside a heavy
command can wait for another merge: it has both, and `beside` leaves out the command that it is in.

In a talk, `jorch gate ask acceptance --file <text> [--review <file>] [--test <file>]...` asks to merge its head, and is refused as the
merge would be: `reported`, `dirty-worktree`, `nothing-to-merge`, `already-merged`, `trunk-checked-out`, `merge-conflict`, `no-tests`
(also a `--test` that names no test file of the merge), `not-reviewed`, `serious-findings`, `rules-file`, `plan-held`, and `plan-in-talk`
for a plan or a brief. `--file`, `--review` and `--test` are for a talk alone (`not-a-talk`), `--words` for a run alone
(`not-a-run`). Its `jorch integrate [--review <file>]` is refused
with `not-accepted` without the yes to that commit. A run and a framing still need `--review`.
The `done` report of a talk ends that question, `lapsed` and with no notice, when the human has answered it in words or when the first
line of its `subject` is no more the head. One that nobody has answered about the head stays `asked`, as does an answer not judged yet.

A run shows its work with `jorch trial --file <json>`: `{ "run": [command, arguments...], "look": [one to three points], "note":
"one line" }`, `note` optional, anything else `bad-trial`. It is refused as the question of its acceptance is. The human runs `jorch
try <session>`, an act of theirs alone (`human-only`), refused with `no-trial` when nothing is to be tried or the branch has moved on,
with `dirty-worktree` when files are not committed, and before the merge with what the merge would refuse (`merge-conflict`,
`no-tests`); without an address it lists the trials that wait and those left after a merge. After the merge, Ctrl+C while the checkout is prepared
stops it (`interrupted`). `--later ["<why>"]` puts one off
(`already-tried`, `already-merged`, `no-trial` once the trial comes after the merge, `unknown`) and takes back a yes to merge that
commit without a trial which has not landed (an `Accept it` only if the trial was shown again since), and `jorch gate ask acceptance --later --words "<their words>"` of the run does so on the words
of the human. `jorch trial --end <session> <good|bad|dropped> --words "<their words>"` of the orchestrator ends a merged one
(`not-merged`, `no-trial`, `not-said`). With the trial after the merge, `jorch integrate` of a run is refused `no-trial` until the
trial of its head is written. Then `jorch gate ask
acceptance [--words "<their words>"]` of the run is refused with `not-tried` until this very commit has been tried: by `jorch try`, or
by words that the human has typed in the window of the run since the trial was shown.

`jorch integrate` is refused with `not-reviewed` when the lines of the review that begin with a grade are not as many as its verdict
says, and with `serious-findings` when one of them is critical or major. `jorch gate ask arbitration --file <choice> --review
<file>` asks the human whether to deliver the present commit with these findings: `about` is the session that asks, and one option
holds `"deliver": true` (`bad-question`, also for that mark without `--review`). That option has the act `deliver`. jorch sets the
`subject`, from the commit and a digest of its critical and major lines, and without one of those the question is refused with
`nothing-to-deliver`. The last question on that subject counts: answered with that option, it lifts `serious-findings`.

`jorch gate ask arbitration --file <choice> --again "<reason>"` asks a choice that is refused with `already-decided`, because the human
has answered the same question. The reason is kept in the `detail` of the `gate-ask`.

A question, or a label or a description of an option, above the 1,990 characters that Claude Code shows is refused with
`question-too-long`, whoever has worded it, `jorch instruct` and the second failure of a task included: nothing is kept but the event
`refused`, and an open gate stays as it was. An announcement shows no question, and is not refused for it.

`jorch gate withdraw G<n>` takes back the go of a need or the yes given ahead, and nothing else. The number of any other question is
refused with `not-withdrawable`, to a session as to the human, and nothing is written. The reason says what kind of question it is, in
which session it waits and what ends it, or that it is over already. A closure that is refused with `gate-open` says the same. The
go of a plan that is in force is the last decided one of a plan that is `queued` or `running`: a former one is over.

`jorch brief --check` records nothing but that `refused`. It and `jorch brief` play the command `texts` of `jorch.json`, as `jorch
integrate` of a framing does: no event of its own, and `texts-red` is recorded as any refusal.

### In a handover

Until it has taken over, the incoming session is refused every act with `not-yet`, but `claim`, `sign`, `listen`, `stopping`,
`takeover` and the events of its harness, and is given no notice. The acts of the human alone are refused to it with `human-only`,
as to any session. Once it has, a relieved orchestrator is refused every act with `relieved`, but the events of its harness, which
are recorded and give no right; a relieved run, whose processes are gone, is refused as any closed session. `takeover` is refused
with `outgoing-busy` as long as the outgoing session is in a turn or about to begin one, shows a question, or has an answer that is
not judged yet: the same command is run again.

A session has one open handover at most, but the orchestrator and each run may have theirs at the same time. A note of more than 40
lines or 4,000 characters is too long: a warning says so, and nothing is refused. While a handover is open, the outgoing session is
not told to ask an unanswered gate again: the dialog would hold the transfer back.

A handover is given up when its `deadline` has passed, when the incoming session has not started or is gone, or when the outgoing
one has reported, or been resumed, replaced or closed, never because the outgoing one is dead. Every live `jorch wait`, `jorch status`, `resume`,
`handover`, `takeover` and `start --replace` looks at it, and goes on with a giving up that was cut. `takeover` is then refused
with `given-up`. Until the deadline, neither of the two sessions is told as `interrupted` or `deaf`; `resume` of a dead outgoing
one is refused with `handing-over`. Once relieved it is never resumed (`relieved`), nor is an incoming one that never took over
(`not-orchestrator` for an orchestrator, `given-up` for a run).

A run hands over while its session is `active` and its plan `running`: once it has reported it is refused with `reported`, without
its go with `no-go`, once its plan is done with `plan-done`, during a check, a writing by OpenCode or a merge with `in-progress`, and with
`already-decided` once the human has decided what becomes of a run that failed twice. That decision gives an open handover up until
the transfer; the go withdrawn while the outgoing session lives does so until `stopping`. `outgoing-busy` also holds for a run as
long as a check, a writing by OpenCode, a merge or a background task of it is under way. Until the transfer the incoming session, of type `run`, has
neither a `run` nor a `worktree` row, though it is in the worktree of the other.

Then come two acts of the incoming session. `stopping` fills the column of that name and moves the deadline to one minute from then
at least; from there on a go withdrawn is not looked at any more, and `takeover` goes on, run again if it was cut: it then checks
the rest once more, in another `stopping`, before it stops anything. The processes of the outgoing session are stopped between the
two. `takeover` gives the incoming session, under its own address, what was under the former one: the `session` of `run`, of
`worktree` and of every `integration`; the `sender` and the `addressee` of every `request`; the `recipient` of the open notices, and
the `object` of the open `integration-blocked`. The notices about the outgoing session alone are closed instead: `context`,
`gate-unanswered`, `closure-needed`, `instruction`, `instruction-again`, and a `turn-failed` or a `handover-failed` about it. Reports, gates, acknowledgements and conversations stay with their author.
`interactive` is set when the human wrote in the former session, or when nobody can tell. The former one is `closed`, without a
`run` or a `worktree` row: its run goes on.

A talk or a framing whose current report is `done` closes on a yes of the human, with no word from it: the gate that the holder
asks with `jorch gate ask closure --all [--keep <addresses>]` or `--session <addresses>`, or `jorch close <address>` typed by the
human. `--all` names on the error stream each finished one that it leaves out, and why; `nothing-to-close` when none is left. An
address of `--session` that is one of a talk or a framing, or a list, is taken so; any other single one for a former orchestrator.
Without a yes, `close` is refused with `closure-needed`, which names the command, and the session is told nothing. Words
given to a `closure` question about other sessions, under `--keep` too, set its `decided_at`: it is then the last answer
about each session that it names, even once lapsed, and holds back a yes given before them; `close` typed by the human still
closes on their yes in the window of the session. A question without any answer holds nothing back. The report of such a
session says to the orchestrator to announce the closure, or gives `jorch close` with the number of the yes given ahead. With a yes given
ahead, `--all` asks about a talk or a framing whose work is not all on the trunk, and names what is not: a yes to it keeps its
worktree.

In a go or a closure given in writing, `not-said` means that no message that the human has typed in this session holds the quoted
words: what they chose in a dialog is none, nor what they pasted or quoted. `maybe-no` means that what they typed in that message holds
a word of refusal, in French or in English, whatever words are quoted: a `gate yes` whose `--keep` names a session is not held by it, nor
are `gate keep` and `decide`. For `gate yes`, `gate keep`, `decide` and `instruct`, whose `not-said` says so, this is what is pasted or
quoted in a typed message: a `<pasted_content id="...">` block, to the closing tag of the same id or to the end; each line that begins with `>`;
the comments `<!-- ... -->`; and in a line that holds ` -> `, what is before the last one (for `maybe-no`, before the first one). The
whole message is still what is kept, and who wrote in a session is judged on it. `not-shown` means that their message does not come after a text of the session that
announces it, so they may not have read what they say yes to. For a go, that text says the number of the gate first, then the plan and the
level asked, or the need, the name of its session, the level if one was asked and `Claude in Chrome` if the session is to have it, all
before the number of another gate; for a closure, it holds what the next paragraph gives. A go by the name of a plan is refused with
`not-last` when this go was asked, answered, withdrawn or lapsed since the message; when a question of this version of the plan, in
this session, was asked twice or got free words, and no later go of this plan was decided, in any way; and when a go of the plan,
open or in force, has a level of its own. It is refused with `gate-over` when that same message has already given this go.

The same command with `--announce` records the closure with `asks` 0 and prints a text to say: its number, then the address of each
session listed or kept, none of them earlier under another number. `jorch gate yes G<n> --words "<words>" [--keep <addresses>]`
gives it, as a go, and takes an announcement that another one or another list has replaced; a session about which the human has
answered since is left out. `jorch gate yes <address> --words` closes one that the human names by themselves, announced or not
(`not-named`, `not-last`, `ambiguous-name`; a run is `not-a-talk`). On a go, `--keep` is refused (`not-a-closure`). `jorch gate keep <G<n>|addresses> --words` records that they
keep open any open session, a run included, before its report or after it: it gives no right. It takes those sessions out of the `target` of a yes not carried out yet
(into its `subject` when the words came after it) and out of its `gate-decided` notice, which closes once nothing is left to close;
with none left in the `target`, the yes keeps no decision. These words win over the yes to an announcement, made before or after them,
whichever is recorded first; a yes to an announcement made once they are recorded closes. `--keep` alone gives less: it takes its
sessions out of that one yes, and a yes to another announcement, typed after its words, may still close them. So the orchestrator
records "yes, but not S3" with `jorch gate keep` first. A session with a later yes by its name, or
to a question on screen, is left out, also when a yes to an announcement came after that yes, but not when the human has chosen to
keep it since: the call says so with the number of that yes. With none left to keep, it is refused (`not-last`). Kept by the number of
an announcement, a session that a later one also names has a row of its own, as when it is kept by its address. Once answered, that
number still keeps each session that its text listed, but one of its `subject` that a yes closes since.

A relieved orchestrator stays open until the human closes it: `jorch close <address>` in a terminal, or a yes to the `closure` gate
that the holder asks or announces with `jorch gate ask closure --session <address> [--announce]`, or a written yes. That gate is found by its `target`, so a later holder
carries the yes out; once the human has written in the former conversation after it, the question is asked again. "Keep it open"
changes no state. A session that has been relieved, and an incoming one that never took over, are never reopened nor resumed
(`relieved`, which names who took the job over, `given-up`, or `handing-over` until then). To abandon one of the two sessions of the
open handover of a run gives it up: with the outgoing one, both end; without the incoming one, the outgoing one keeps the run. An
orchestrator is never abandoned (`no-run`).

The yes may also be given ahead: `jorch gate yes closure --ahead [--until <date>] --words`, or the question
`jorch gate ask closure --ahead [--until <date>]`. Until its end, it closes each former orchestrator where nobody but the machine
has written since its note, and each talk, framing or run, reopened or not, that it covers: its current report is `done`, and
acknowledged if it was an anomaly; the plan of a live run is `done`; its turn is over and nothing runs in its background; nobody
but the machine has written there since that report; no gate of it is open, nothing is pending for it and no question of its own
is open; all its work is on the trunk; and the last answer of the human about it is no refusal, whatever it has reported since.
For a run, that answer is the last one about any session that has held it.

A session that it covers asks nothing: `jorch gate ask closure` in it is refused with `nothing-to-ask`, which names the gate, and
`jorch report` says the same; both pass over its turn, its background and an anomaly not acknowledged yet.

For one that it leaves out, with a `done` report and a plan that is done, the notice of its report, the last line of `jorch ack`,
the refusal of `jorch close`, the `closure` line of `jorch status` and the list of `--all` give what the orchestrator does next,
then the gate and the reason. The first of these that holds gives it; for a live run, work that is not on the trunk comes just
after the gate, since it is never closed with it:

| What holds it back | Code | A live run | A reopened run | A talk or a framing |
| --- | --- | --- | --- | --- |
| an anomaly not acknowledged | `not-acknowledged` | read, then `jorch ack`, or `--send-back` | the same | the same |
| a gate of it is open | `gate-open` | nothing now | the same | the same |
| written there since the report, or nobody can tell | `closure-needed` | it asks its own gate | the same | say it to the human; `jorch close`, refused on purpose |
| the human keeps it open | `closure-needed` | it asks its own gate | the same | `gate ask closure --session`, on their words; `--all` once it has reported again |
| work not on the trunk, or git cannot tell | `in-flight`, else `closure-needed` | `jorch ack --send-back` | it asks its own gate | `gate ask closure --all` |
| something waits for it, or its question is open | `pending` | nothing now | the same | the same |

`nothing now` starts nothing: with a yes given ahead in force, jorch tells the orchestrator once the session is held back no more,
by a `may-close` notice, and the act says so. A talk or a framing that the human keeps open since its current report gets none,
nor does a run that they keep open without that yes.

While the yes of the human to its own closure question stands, the act is `jorch close` and the session is told nothing,
whatever the rows above say: only the work of a live run that is not on the trunk still holds it back.

A live run in which nobody has written, and that nobody keeps, closes on criteria: its own open question holds nothing back,
what waits for it is sent back (`jorch ack --send-back`), and it is never said to be left out. A talk or a framing whose harness
is gone is closed whatever waits for it. A report that is not `done`, or a plan that is not done, is refused as without that yes.

A run that the human keeps open, or whose own question was answered "Keep it open", does not close on criteria even without that
yes: `jorch close` by the orchestrator is refused with `closure-needed`, and the same acts are given. A run that is to ask its own
gate gets the `closure-needed` notice at its report, its `jorch ack` or the refusal of its `jorch close`, once. `jorch status`
tells it nothing. The end is compared with the time when the closing begins,
the rest is read again when `closed` is written. The last question or written yes counts: asked again, it ends the former yes,
whatever comes of it. An end that is not a date, or that has passed, is refused with `bad-end`; a written one with `not-last` when
one was asked, given or taken back since the message, or when the last question got no choice and keeps no time. The human takes
the last one back with `jorch gate withdraw G<n>`, answered or not; a former one is refused with `no-go`, which names the last. The
gate is never marked `executed`.

## The mark of an archived conversation

Once a session is `closed` and its harness stopped, jorch marks its conversations in Claude Code: for `<folder>/<id>.jsonl`, the file
`<folder>/<id>/archived.json`, written beside and renamed into place:

```json
{"archived":true,"at":"<date>","by":"sdk"}
```

Only a conversation whose first prompt has the fingerprint of a prompt of `sent_prompt` for that session is marked. That prompt is its
first row of type `user`, whatever its origin, but for the notices of Claude Code that come before it, rows of `origin.kind`
`task-notification`, and for the rows of their turns that hold results of tools alone, without a word of yours. No row further on is
looked at. The `.jsonl` is not touched. Nothing of the mark is in the registry: no table, no column and no act. `jorch close` on a
closed session writes it again.

**None of this is documented**; it was seen with Claude Code 2.1.358. There, `claude --resume <id> -- <prompt>` finds a marked
conversation and writes `"archived":false` itself, and the list of `claude --resume` follows the mark only where Claude Code shows the
key `Ctrl+E`, a switch that it reads from its servers. Claude Desktop reads and writes the same file: seen in its code, not tried. A
later version that changes this leaves a closure as good as before: only the lists keep the conversation.

## The cost of a closed session (`jorch cost --json`)

At the end of `jorch close` and `jorch abandon`, and at `jorch cost`, jorch reads what each closed session that has no figure yet has cost, once
its process group is seen gone, and keeps it in `session.cost`. A reopening empties the column. Nothing else reads a cost, nothing is
decided on it, and what fails there is a warning: the closure has ended before, and the next of these commands tries again.

The column holds JSON: `{}` when no conversation of the session could be read, which only `jorch close` on that session, already closed,
tries again, writing nothing when it is still so; else

| Key | What it is |
| --- | --- |
| `usd` | the dollars that Claude Code counted, its agents included, at its list prices; null when it wrote no amount |
| `models` | the part of each model, by its name |
| `whole` | false when a part is missing: the amount is then "at least" that |
| `read`, `written` | the tokens of the conversations and of their agents; there only when `whole` is false |

The amount of a conversation is its last row `cost-state`, a total that goes on after a resume. The amounts of the conversations are added.
A part is missing when the harness was killed before it wrote that row, when it knows no price for a model, or when a conversation cannot
be read. One that the session did not begin is not counted, and a part is then missing too: the first prompt of a conversation, found
[as for the mark](#the-mark-of-an-archived-conversation), is one of `sent_prompt` for this session, or its `SessionStart` has the
`source` `clear` in this session. Nor is a second one that begins with the same prompt, a branch: nobody can tell whether its amount holds the one of its origin. **None of these rows is documented**; they were seen with
Claude Code 2.1.358.

`jorch cost --json` prints a list, the session closed last first, ten at most. A session without any conversation is left out, and a run that was
handed over is one entry, at its last session.

| Key | What it is |
| --- | --- |
| `address`, `name`, `type`, `repo` | the session, and the name of its repository |
| `sessions` | its address, after those that its run was handed over by |
| `closedAt` | a time in milliseconds; null for one closed before the registry kept it |
| `minutes` | from its start, or the launch of the run, to its last `done` report, or to its closure without any; null when it was reopened, or when a time is missing |
| `resumed` | how many resumes ran |
| `reopened` | whether it was reopened: neither its time nor its estimate then says anything of the amount |
| `cost` | as in the column, the sessions of a run added: null when it is not read yet. `whole` is false as soon as it is false, unknown or not read for one of them. `read` and `written` are there only when each of them has them |
| `plan` | for a run: its plan |
| `writer` | for a run that OpenCode was called for, from its `task-written` events: `{ models, calls, minutes, read, written, cached, usd, whole, over }`. `calls` counts those that were sent and have ended; the tokens and dollars add the last totals of each conversation, null when none has any; `whole` is false when a conversation has none; `over` when Claude has finished. Absent without any call |
| `estimate` | for a run: `{ minutes, usd }` of the text that ran, whatever the trunk says since; null without any, the text itself when it cannot be read as an estimate. Absent when the plan cannot be read |
| `total` | for a run: `{ runs, cost }`, all the runs of the plan that began, this one included; null when it is the only one |

## The ideas (`jorch idea --list --json`)

A list of the open ideas of the trunk, the oldest first. With `--all`, those set aside are in it too.

| Key | What it is |
| --- | --- |
| `name` | the path of its file under `docs/ideas/`, without `.md` |
| `title`, `source` | what the capture wrote, `source` being `human` or `session`; both `null` for a file of another form |
| `state` | `open` or `abandoned`; a file of another form counts as open |
| `at` | when the file came to the trunk, in milliseconds |

## No secret in a text

Every text that a command records is read first: each argument (a reason, a need, a title, words), each file that it takes (a
request, an answer, a note, the note of a handover, a report, a question, an instruction, an idea, a brief), the verdict line of a review, and the whole entry
of the human that `decide` keeps with their words. One that looks like a secret is refused with `secret`, which names
the form and the line and never repeats the text: nothing of it is recorded. One that holds a NUL character is refused too, with
`no-text`: only its beginning would be kept. The forms are few: the block of a private key; a
token with a published prefix (GitHub, GitLab with each prefix of its documentation and its session cookie, an AI provider,
OpenRouter included, Hugging Face, Stripe, Slack, AWS, a Google API key or OAuth client secret, npm); the header
`Authorization: Bearer` before a token of 16 characters or more, with 8 letters and digits in a row that mix both and no `...`,
`…`, `***`, `xxxx` or `.<`; a password in a URL, unless a placeholder stands for it (`${VARIABLE}`, `<password>`, `***`). A token cut by the reset of
tmux, screen or the Linux console, `ESC[m` followed by SI (or SO), is found too, wherever jorch looks for these forms.

The output of a command of the project is read too, and there nothing is refused: a line that holds one of these forms is replaced by
`<hidden: looks like ...>`, and so is each line of a private key, in all that jorch keeps or shows of the output. That is the
criterion of a task or of a merge and the `suite` (the names of the failed tests, the end of each stream, the file of the whole
output, what is kept with the check or the integration), the names of the red tests of a merge and the end of their error stream,
a preparation that fails, the command `texts`, and the warning of `heavy.busy`. Each stream is read for itself. The line ends and
every other line stay as they were. It changes nothing of what is green or red. A failed test whose line is hidden in its stream, as
each line of a private key is, is named by what hides it. Past 16 million characters of such names in one stream, a further hidden line
is left out, with its end.

Of an output of more than 64 million characters, what is past them is not kept, nor the line that this cut would split, or, without any
line end, the word that it would split: a lone `<` ends what is left. The red of a criterion, `prepare-failed` and `tests-unreadable`
say which stream was cut. When a command is killed at its time limit, or jorch stops reading its output 2 seconds after its exit, the
last word of a stream that does not end with a line end or a white space is taken out of what is listed above, since it may be the first
part of a token, the names of the failed tests of a criterion or a `suite` included, and words say so. What the command has written is
judged as it came.

This guards against a mistake, not against malice: a secret of another form, or a disguised one, passes. Not read: what a hook of
the harness gives, which cannot be refused there (a free answer in the dialog of a gate, the command of a background task), what a
command run by `jorch-heavy` prints as it goes, the error lines of OpenCode, and the files of the repository: where jorch pushes the
trunk, the scanner reads these at the merge, as below.

## The settings and the secrets of a branch

The human writes `config.json` in the state folder. It is read at each use, and may give:

| Key | Content |
| --- | --- |
| `slots` | how many runs may live at once: a whole number above 0, 3 without it |
| `quota` | `"none"` takes out [the ceiling of the day](getting-started.md#the-ceiling-of-the-day); absent, it holds. Any other value holds nothing back: a launch then prints a `warning:` line. The `quota` of `opencode`, below, is another setting |
| `heavy` | the [heavy works](getting-started.md#heavy-commands-take-turns): `{ "places", "busy", "free" }`. `places` is how many may be at work at once, a whole number above 0, 1 without it. `busy` is a command, a list of words, that prints something and ends with 0 when another program works on the machine. `free` is the memory that must be free for a work to go beside another one, a percentage of the machine from `1%` to `100%`, a size in `G` or `M`, of 1 GB at least, or `none`, which is as without it. A wrong one is named by a `warning:` line, counts as left out, and holds nothing back |
| `memory` | the [limits of memory](getting-started.md#the-memory-of-the-sessions): `{ "session", "total" }`, each a percentage of the machine from `1%` to `100%`, a size in `G` or `M`, or `none`; 40% and 60% without it. Read at each start and resume. A wrong one is named by a `warning:` line, counts as left out, and holds nothing back |
| `opencode` | what may be sent to [OpenCode](opencode.md#the-setting), by `jorch delegate` and by [`jorch task write`](opencode.md#let-opencode-write-the-code-of-a-plan): `{ "model", "repos", "programs", "quota" }`. `model` is the one that `jorch delegate` asks unless the command names another, `<provider>/<model>[#<variant>]`; `repos` lists, by name, the repositories that may leave. `programs`, optional, gives by name the [programs](opencode.md#the-programs-of-a-repository) that the box of its commands has, `{ "run", "folder", "graphics", "repos" }`, `folder` and `graphics` optional. Without the key nothing leaves. `quota`, optional, `true` or `false`, `false` without it: with `true`, and for a model of `openai/`, jorch reads the login of OpenCode and sends it to OpenAI to ask [the OpenAI quota](getting-started.md#the-openai-quota) |
| `push` | for each repository whose trunk jorch pushes, by its name: `{ "remote", "address", "forge" }`. `address` is the one that `git remote get-url --push <remote>` prints, `forge` is `gitlab`, `github` or `none`. Where git keeps a credential in it, it is left out here. A wrong one holds the push back, and no launch |

`push` is here and not in `jorch.json`: a plan could then change where the code goes.

`delegate/`, beside it, holds the [named conversations](opencode.md#go-on-with-a-conversation) of `jorch delegate`: they are no part of the registry.
The file of one keeps what the [look for secrets](opencode.md#the-look-for-secrets) of its first turn found, `scan`: `findings`, each the file,
the rule, the line and the git id of the content, with `unusable` when the `.gitleaks.toml` of the trunk could not be used, or `unscanned`.
A follow-up is refused with `secret` or `not-scanned` by what it holds.

`heavy.db`, beside it, holds one row for each heavy work that waits or that is at work now: it is no part of the registry, and nothing
is kept there once a work is over.

`usage.json`, beside it, holds the last reading of the Claude quota that the sessions have given: it is no part of the registry, whose
schema it does not touch. [`jorch eta`](getting-started.md#see-when-it-should-end-jorch-eta) shows it, and [the ceiling of the
day](#the-ceiling-of-the-day) is computed from it.

```json
{ "five_hour": { "at": 1798459639541, "used": 12, "resets": 1798466400000 },
  "seven_day": { "at": 1798459639541, "used": 35.2, "resets": 1798714800000, "start": { "at": 1798412400000, "used": 31.4 }, "reset": 1798110000000 } }
```

Times are in milliseconds; `at` is the one of the reading, `used` a percentage, `resets` the end of the window. A window that was never
read is missing. Of the week alone, `start` is what was used when the day began, on the clock of the machine, and `reset` the last time
when the week is known to have gone back to 0, missing when none is known. It is written by `jorch usage --take <json>`, which the hook
of each session that jorch starts runs after a turn, never by hand. Two that write at once go one after the other, under the lock
`usage.lock`, and the file is written apart then renamed.

`openai-usage.json`, beside it, holds the last figures of [the OpenAI quota](getting-started.md#the-openai-quota) and the last try to
read them, mode 600. It is written only with `"quota": true` in `opencode`, which is off by default. It is no part of the registry, and
holds nothing of the login.

```json
{ "tried": 1798573038431, "why": "expired",
  "five_hour": { "at": 1798571264826, "used": 59, "resets": 1798587565000 },
  "seven_day": { "at": 1798571264826, "used": 17, "resets": 1799106977000 } }
```

`tried` is the time of the last try: within 5 minutes of it, nothing is asked again. `why` is there after a failed try only, one of
`no-login`, `database`, `login`, `expired`, `refused`, `silent`, `error` and `answer`; the figures of the last good one stay. A good
answer replaces both windows: one that it lacks goes. `jorch eta` and `jorch delegate` without `--send` write it, under the lock
`openai-usage.lock`, waited for 1 second at most, and apart then renamed. A file that is wrong counts as none. The address that is
called is `https://chatgpt.com/backend-api/wham/usage`, and the login that is read is the one of `opencode/opencode.db` in the data
folder of OpenCode.

`push/<name>.json`, beside it too, holds what the remote of a repository was last seen to hold: `commit`, with the `folder`, the `trunk`
and the `address` that it is about. The rest is about the tries and about the CI, below. One that cannot be read counts as missing.

`jorch delegate` gives what leaves for OpenCode to the same scanner, with or without a push, by the rules of the trunk: each file of the
commit, and what the diff of `--since` shows of the base, as git has recorded them:
[not all of what the copy holds](opencode.md#the-look-for-secrets). Nothing of the findings that you have let through counts there.

With both, `jorch integrate`, of a run, of a talk or of a framing, gives the commits that the trunk lacks, and their other texts, to `gitleaks`.
What it finds refuses the merge with `secret`. A finding is `<commit>:<file>:<rule>:<line>`, never the text. When it is in a text of the
commit object, read as its bytes are, whatever encoding it declares, the file is `(message)`, `(author)`, `(committer)`, `(mergetag)`,
the tag that a merge copies, or `(header)`, any other header but `tree`, `parent` and the signatures; the second of a kind in one commit is
`(mergetag 2)`, and so on. The line is the one in that text. No exception on a path excuses it. The rules are `.gitleaks.toml` and `.gitleaksignore` of
`commit`: those that the branch brings, or that only the trunk has, count for nothing, nor does a `gitleaks:allow` mark. When they name
another file, or cannot be read, the rules of the scanner itself are used, without any exception. Without a `.gitleaks.toml`, they are used
too, and `.gitleaksignore` still counts. A line that begins with `warning:`, on the error stream, says so in these cases, and also says
`not scanned` when `commit` is not known, when `gitleaks` is missing or fails, when it does not say that it has read the whole of such a text,
or after 2 minutes: the merge then goes on.

The scanner reads from an empty repository that borrows the objects, so that no setting, attribute or `git replace` hides a text from
it. An error line is a failed scan, whatever the exit code. A scan that has read nothing is a failed one only when git counts an added
line: a rename or a deletion alone passes. Of a merge, only what it brings itself is read, but one of three parents or more is read
against each.

Two limits. The scanner reads a long text of a commit in pieces: each ends at the first blank line after 100,000 bytes, or after 125,000 bytes when
there is none before. A secret that such an end without a blank line cuts in two is not found, and nothing says so. Where the temporary
folder (`TMPDIR`) runs no script, as when it is mounted `noexec`, a file of a merge that had a conflict is read as `b/<file>`, and a rule or
an exception on its path judges that name. A scan that finds nothing, where the range holds such a merge, is then a failed scan, which names
`TMPDIR`: the merge goes on with `not scanned`, and the push is refused with `scan-failed`. A scan that finds something gives its findings,
and a `warning:` line says that the folder runs no script, as it does without such a merge.

`jorch gate ask secret <finding>... [--repo <name>]` asks the human whether these findings are secrets. It is a gate of type
`arbitration`, of no plan, whose `subject` is `secret` and whose `target` is the findings, one for each line. "It is none" has the
decision `free`, is `executed` at once, and lets these findings through in this repository, whoever asks for the merge; any other answer
frees nothing. The last answer about a finding counts. What is no finding of a commit of the repository is refused with `bad-finding`.
One in a file whose name holds a control character, a tab for instance, cannot be asked about: only a rewriting of the branch ends the refusal.

`jorch task check` and the report name the files that any commit of the branch changes outside the scope of the plan, even if a later
commit takes them out again, and those that change what the scanner excuses; so does the question of an `acceptance`, five of each at
most. `jorch task check` also says when `jorch integrate` would refuse the commit now with `no-tests` or `merge-conflict`, and the
question is then refused the same way. Neither is recorded.

The result of a red check, in the `results` of the task, holds how the criterion ended, the failed tests found in its output, ten at
most, the end of its standard output and of its error output, and the path of `check-<commit>.log` in the folder of the session,
which holds both whole. A merge refused because the criterion, or the `suite` of the project, is red says the same, with
`merge-<commit>.log`.

## The update of jorch

`jorch update <commit>` is one act, `update`, in one transaction that nobody reads beside: it copies the registry, upgrades it, writes the
notices `updated`, then moves the folder that jorch runs from. It is an act of the human. A session needs their yes: `jorch gate ask update
<commit>`, for the orchestrator alone, asks a gate of type `arbitration`, of no plan, whose `subject` is `update` and whose `target` is the
full id of the commit. "Update it" has the decision `update`; the gate is `executed` once that commit is installed, by whoever it is. A later
question about an update ends a yes that is not used.

The copy, `registry-<schema>-<date>.db` in the state folder, holds the registry as it was, under its former `schema`, and its owner alone
can read it. Every upgrade makes one, also the one that the first command of a new version makes when no run is live, and no copy is made of a new
registry, nor when the schema stays the same. An upgrade whose copy fails is refused with `no-copy`.

`jorch version` prints the version, the schema and the number of the hooks. A session started with a lower number of hooks is refused
every act with `old-hooks`, but `update`, until it is resumed.

## The push of a trunk

`jorch push [<name>]` sends the trunk of a repository of the setting to the branch of the same name of its remote, never by force, with
neither a tag nor a submodule. The first one, for a folder, a trunk and an address, is for the human: it shows what would leave and where,
and sends nothing; with `--first` it sends, and makes the branch when it is missing. Then every live `jorch wait` looks every 10 seconds,
for the whole machine, and starts one push when the trunk has moved since the last try, or 10 minutes after one that failed. It sends the
newest merge that jorch has landed; the human sends the head of the trunk. Once what the remote holds is merged into the trunk by hand,
the push of `wait` still sends that newest merge if it contains what the remote holds, else the head of the trunk. When the remote already
holds the newest merge of jorch, that push sends nothing until the next one. Only what the remote is then seen to hold is `pushed`. With
nothing to send, the push of `wait` calls no network, unless the last try has failed: only the remote says whether its cause is over. Its CI
is read apart, below.

At a push, when the trunk branch is not on the remote, the [scan for secrets](#no-secret-in-a-text) leaves out what the remote was last seen
to hold and what its main branch holds. It takes `.gitleaks.toml` and `.gitleaksignore` from the former, else from the latter.

The work is done in a process group of its own, under the lock `push/<name>.lock`, within 10 minutes, one hour for a first push. In
`push/<name>.json`, `began` and `ends` are there as long as it lasts: found there past `ends`, that try was killed. `head` is the
trunk at the last try, `failed` the time of its failure, and `why` its reason: `code`, `text`, `since`, `told`, the text told last, which
a silence of the remote or of the forge leaves there, `toldCode`, the code of `told`, `toldFor`, the project that it is about (`folder`,
`trunk`, `address`, and `forge` for a code that a forge gives), and `silent`, whether that silence is told. While the silence lasts, `status`
keeps in `human` what `toldCode` says is for the human, without a time, as long as its cause is not seen to be over:

- `toldFor` is no longer the project of the setting;
- `status` sees it in the setting, in git and in the local commits: the address now suits the forge (`bad-config`), no repository known for
  longer names the project and the trunk (`same-address`), the first push is made (`first-push`), the trunk has its merges again, or has one
  that is not sent yet (`rewritten`), git pushes to the address again (`other-address`), the trunk no longer has any commit of `taken`,
  or, without it, the commit seen on the remote (`taken-off`), no forge is asked (`not-private`, `signed-out`, `no-command`);
- a try has seen it before it met the silence, and takes `toldCode` out: the command is installed (`no-scanner`, `no-command`), the remote
  has let it in (`no-access`), holds the branch (`no-branch`), holds all that the trunk has of what it was seen to hold
  (`taken-off`), or the forge has shown a private project
  (`signed-out`, `not-private`).

What nobody can see during the silence stays. A file without `toldFor` is about the project that the file names.
`last` is the number of the last `integration` landed at the last success, and `page` the one of the project. `taken` lists the commits
that the remote was seen to hold and no longer has, kept through the later successes: as long as the trunk has one of them, the push of
`wait` and of O is refused `taken-off`. Those that the remote holds again, as after a push of the human that brings them, are forgotten.

A refusal about the session that calls, such as `not-orchestrator` or `unacknowledged`, is for that session alone: it is neither told nor
written there. Nor is any error of the call of the human that only shows: it is said to them alone. What a push needs is checked in this
order. Each refusal is a code; those with a star are for the human alone, and `jorch status` shows them in `human`.

| Code | Why |
| --- | --- |
| `no-remote` | the setting does not name the repository |
| `bad-config` * | the setting is wrong, or its address is neither ssh nor https on port 443 while a forge is to be asked |
| `in-progress` | another push of this repository, or a reading of its CI, is under way |
| `no-start` | the process group or the lock cannot be made |
| `stopped` | the last try, or the reading of the CI, was stopped before its end, at its limit or by somebody. A reading so stopped is not told |
| `instructed` | an instruction holds the push |
| `moved`, `no-trunk` | the repository is no longer in its folder, or its trunk is no branch there |
| `other-address` * | git would push elsewhere than to the one address of the setting, or would send the files of Git LFS elsewhere |
| `same-address` * | a repository known for longer pushes to the same project and trunk |
| `first-push` * | the human has not made the first push |
| `rewritten` * | the trunk no longer has merges that landed since the last push |
| `no-answer` | the remote or the forge does not answer, or says nothing that is known; told once it has lasted 30 minutes |
| `no-access` * | the remote answers, and does not let this machine in |
| `remote-moved` | the remote holds commits that the trunk lacks |
| `taken-off` * | the remote no longer holds what it was seen to hold, and the trunk still has it |
| `no-branch` * | the branch is not on the remote |
| `no-scanner` *, `scan-failed` | nothing leaves without having been read |
| `secret` | the scanner finds something in what would leave, by the rules of what the remote holds |
| `no-command` * | `gh` or `glab` is missing |
| `signed-out` * | the forge refuses to show the project: signed out, token refused, or project not shown |
| `not-private` * | the project is not private, or the answer is about another one |
| `push-refused` | the remote does not hold the commit after the sending; the words of the server or of the hook are quoted |
| `push-failed` | an error that no other code names |

Git LFS is given the address of the setting at each push. Where it could send a file, `other-address` also refuses an `insteadOf` or a
`pushInsteadOf` that would rewrite that address: when the git folder holds objects of git-lfs, when an attribute `filter=lfs` is in the
commit, in `info/attributes` or in the file of the human, or when the hook `pre-push` runs git-lfs. Not seen: the attributes of the system, a
filter of another name, and a hook that runs git-lfs through another file.

## The CI of a trunk

With the forge `gitlab` or `github`, jorch reads the CI of the commits that the remote was seen to hold, on the trunk branch, by `glab` or
`gh`: one call for each reading, which lists the runs started by a push of that branch. Only those count, on the full commit: on GitLab the
newest pipeline of the commit, on GitHub the newest run of each workflow. No job is read. A commit is:

| State | GitLab, the status of the pipeline | GitHub, the status then the conclusion of the runs |
| --- | --- | --- |
| `green` | `success` | all `completed`, one `success` at least, the others `success`, `neutral` or `skipped`. Not said in the first minute |
| `red` | `failed` | one `failure`, `timed_out` or `startup_failure`, even while others run |
| `running` | `created`, `waiting_for_resource`, `preparing`, `waiting_for_callback`, `pending`, `running`, `scheduled`, `canceling` | no red, and one not `completed`, but for `waiting` |
| `none` | no pipeline, 5 minutes or more after the push; before, `running` | no run, the same |
| `unknown` | `canceled`, `skipped`, `manual`, any other word; or still running 3 hours after the push | any other case, such as `cancelled`, `action_required`, `stale`, `waiting`, or nothing but `skipped` and `neutral` |

A red commit stays red until it turns green itself, and a green one stays green. A page of 100 runs may cut those of a commit: the commit of
its oldest run keeps its state, and so does one without any run on a full page, but for the newest while no run of it was seen. One that
stays `running` this way is `unknown` 3 hours after its push.

The process of the push does the reading, under its lock. A live `wait` starts it when there is a push or a result to read: the newest commit
once a minute while it is running, every 10 minutes while it is `red`, `none` or `unknown`, and never once it is `green`, but for one reading when the
remote was taken back to it, which forgets the commits after it. Without a red that goes on, it also ends once an answer has been read 3 hours or more after the push. `jorch push` by hand reads too, once it has said what it sent,
unless it is refused; an instruction holds a push, not a reading. A call that gives no answer (signed out, no network, an error text) changes no state, tells nothing,
and is made again 10 minutes later, or at once for a commit sent since.

In `push/<name>.json`, `ci` holds it, and goes with `commit` when the folder, the trunk or the address changes: `read`, the date of the last
call, written before it; `answered`, the date of the last answer; `no`, while there is none, with `since` and `why`; `commits`, oldest first
in the history of the trunk. The first one is the last green, or else the first commit followed; then those seen on the remote after it,
each with `commit`, `seen`, `state`, `since`, the `word` of an `unknown`, and the `page` of its run. One older than 3 hours leaves once an
answer has been read, but for the newest one and, while a red goes on, the first red after the last green and all that follow it. What is no
longer in the history of the newest commit leaves too; when that is the first one, the newest is followed alone.

A red is told once, by a `trunk-red` whose `object` is `<name>:<commit>`, with every merge recorded since the last green, the 20 newest by name;
before any green, every merge that the commit holds. It is not told again while a `trunk-red` of the repository, open or closed, names a
commit of the trunk after the last green, or, before any green, the first one followed or one after it. An open one is closed when its commit
is the last green or before it, or is no longer on the trunk, and, without any call, when its repository is renamed, taken out of the setting
or given the forge `none`. Nothing is held back by a red.

## The delays

The published values. [The model](spec/model.md#pending-items) says how they are counted.

| Delay | Value | What it covers | Why this value |
| --- | --- | --- | --- |
| Delivery delay | 10 minutes | an item still pending is given again; an item never delivered is signalled; an idle session without a live `jorch wait` is `deaf` | in the trials, a session that had read an item acted in the same turn, 20 seconds at most, and a `wait` that ended to wake its session was replaced in less than a second. 10 minutes without either is a failure, not a slow agent |
| Twice the delivery delay | 20 minutes | an item given and still pending is signalled: two deliveries, each with its delay. So is an instruction that waits for its acknowledgement, given or not | for a session at rest it comes before the deadline of a request, so that the orchestrator can act in time |
| Silence delay | 2 hours | a silent session; a turn whose end was never recorded; a gate without an answer; an item signalled and given again to the orchestrator | twice the longest reserved act. It closes nothing: it is told |
| Deadline of a request | 60 minutes | a request still `open` is signalled | an addressee that is reachable answers within seconds, and what can hold it back longest is one reserved act, of 60 minutes at most |
| Deadline of a handover | 10 minutes | from its command to the transfer, after which it is given up | in the trial, an incoming session took over in 2 seconds once the outgoing one was at rest. A start may last 2 minutes and the last turn of the outgoing session a few more. Giving up costs one start: the outgoing session has kept the job |

## Kinds of notice (`notice.kind`)

The recipient `S0` is the orchestrator, whichever session holds the role, and `H` the human.

A notice has a `kind`, an `object`, then a text that ends with what to do next. A session gets it on the error stream after a `jorch`
command (not after `eta`, `export` and a few others), or is woken by it. It stays until the act that settles it, or `jorch ack
<notice>`. Still pending, it is given a second time, and to the orchestrator once more at each silence delay after it has been
signalled as late: see [the delays](#the-delays). `jorch status` says of each notice that it shows to whom it is addressed and what
closes it. Nobody closes the notice of another: `jorch ack` refuses with `not-yours`.

| `kind` | To | Meaning |
| --- | --- | --- |
| `report` | orchestrator | a session has filed a report |
| `sent-back` | the session | the orchestrator sends its report back |
| `gate-decided` | orchestrator; the session that asked, for an `acceptance`, a question about a secret or a yes to deliver | the human has decided a gate. It is written closed, and nobody is woken, when nothing is left to carry out: a choice of design, a ceiling set for a later day or one that holds the queue, a refused closure or go, a yes given ahead, an instruction, an answer taken back by a go given since, or a go that waits for a slot, a prerequisite on its way or an instruction. But not when the session that asked has a current `done` report: the text then says that it may now be closed, or, with a yes given ahead in force, gives its `jorch close`. A go that waits for an act of the human stays open, and says `tell the human what waits for them`. The launch of a plan closes the notice of its go. A `wait` keeps back the notice of a gate that its own session asked, while the turn of the answer runs, at most 10 minutes after the answer, and 5 seconds after that turn; a command gives it at once. The run is told no more of an `acceptance` once it has acknowledged it, asked the next one, or got its turn for the merge, or once the go ends. The go of a need that an instruction held back is told again once nothing holds it |
| `trial-moment` | the run | a new go has changed when its work is tried, or ends a wait that held its merge back. On a change, the `acceptance` of the run that was not answered lapses; a commit answered `Not as it is` stays refused |
| `trial-bad` | orchestrator | the human has tried a merged work and says it is bad, with their words |
| `tried` | the run | the human has run `jorch try` of its trial: how the command ended, or why it cannot start, or why it would no longer merge. Asking the acceptance, or a `jorch trial` of another file or commit, closes it, as does one of the same while it has not been tried |
| `may-close` | orchestrator | under a yes given ahead, a session with a `done` report that is acknowledged, and a plan that is done, was held back by something that ends by itself: a question of it to the human, something that waits for it (but not for a talk or a framing whose harness is gone), or its own question to a session, which holds back no live run that closes on criteria. For a session that the human keeps open, only its question to them counts, and a talk or a framing kept open since its report has none. The text is `<session> is held back no more`, or `the yes given ahead is over`, and `Next:` its `jorch close`, without judging whether it will pass. Until then it is held: `attempt` is 0 or -1, it is neither delivered nor counted late, and its delays start when it is released, as a new notice. Neither the turn nor the background of the session holds it. At most one is open for a session. jorch looks at the state after each command and each look of a `wait`, and writes it at once where it says `nothing now`. It is closed when the session has no current `done` report that is acknowledged, is closed, or becomes a talk or a framing that the human keeps open, and by a `gate-decided` that tells the orchestrator to close that session. A later obstacle closes a delivered one and holds a new one |
| `gate-lapsed` | the session that asked, the orchestrator for a `go` or a question about the ceiling of the day | an answer came too late, or was taken back before it was read, and decides nothing. Written closed too when the human takes back a yes given ahead, to keep its time |
| `go-withdrawn` | orchestrator, and the live run | a plan has lost its go. Its `object` is a key, `<plan> in <path of its repository>`; the text that is delivered gives the full name instead when there are several repositories. `jorch gate withdraw <plan>` on a go not given yet writes it too: the command is refused (`no-go`, or `unknown-plan`), and words that the human typed before give no go. A bare name counts for every plan of this name that has no go |
| `closure-needed` | the session | it must ask the human to close it: `jorch close` was refused, or, for a run, its report or its `jorch ack` left it to its own gate. Never told to a talk or a framing that can be closed |
| `integration-blocked` | orchestrator | a session cannot integrate, and cannot settle it alone |
| `push-blocked` | orchestrator | the trunk of a repository, the `object`, does not leave: the code, why, and what to do next. Told once for each text; a new one closes the former, and so does the next success. A silence, `no-answer`, closes none, and ends with the next answer |
| `trunk-red` | orchestrator | the CI of a pushed commit of the trunk is red: see [the CI of a trunk](#the-ci-of-a-trunk) for its `object`, its text and what closes it |
| `leftovers` | orchestrator | once for each week, from its Friday on, when something is worth showing: the list of `jorch leftovers` is to be given to the human, unchanged. The `object` is the date of that Friday on this machine, as year, month and day. A new one closes the former one |
| `updated` | a session at work | jorch was updated and its session sheet has changed, or may have: its text says which file to read. The object is the first 12 characters of the id of the commit, and each session is told once of each. One that has reported is not told: it would be woken for nothing. Of a session that has not acknowledged it, a `done` report is refused with `pending`. See [the update of jorch](#the-update-of-jorch) |
| `worktree-kept` | orchestrator | a failed start left a worktree that only the human removes |
| `turn-failed` | orchestrator; the human for a session without a live run that a key pays | a turn of a run ended on an error of the model, or was stopped by the human; a turn that a key pays ended on an error, and the text then names the key file. It ends as soon as a turn begins |
| `interrupted` | orchestrator | the agent of a session is gone; when it ended by `SIGKILL` within 5 seconds of a kill for lack of memory in its group, the text says that this is most likely why. When only its closure is left to do, it is told if none has come after the delivery delay. A talk or a framing that can be closed, or a reopened run that the yes given ahead covers, is not told at all, unless the human keeps it open. Nor is a run whose trial is put off |
| `failed-start` | orchestrator | a start was cut before its agent had started |
| `late` | orchestrator, the human when the orchestrator is late or for an instruction not acknowledged | a session has left a notice without delivery or without acknowledgement for too long. The go of a plan that cannot start is not late: its delay starts at the last closure of a run, or when `slot-free` named the plan |
| `gate-unanswered` | the session that asked | a turn has ended on an open gate that got neither an answer nor free words, or a hook has answered it: it is to be asked again |
| `gate-unproven` | human | an answer is counted, and nothing in the conversation proves who gave it |
| `gate-waiting` | human | a gate has waited for the silence delay without an answer nor free words. Free words given later close it |
| `silent` | orchestrator | an active session has given no sign of life for the silence delay. Not told for a run whose trial is put off |
| `deaf` | orchestrator, the human when the orchestrator is deaf | an idle session has had no live `jorch wait` for the delivery delay |
| `slot-free` | orchestrator | plans of the queue can start, or wait for an act of the human. One is open at a time; a new plan or a new reason replaces it. Its `object` lists the plans by their number, `<id>` for one that can start, `<id>:<code>` for one that waits for the human; it is kept once the notice is closed, so that a plan is named once |
| `request` | the addressee | a request waits for its answer, which closes it |
| `answer` | the sender; the orchestrator for an `act` whose sender has reported `done` or is closed | a request is answered |
| `request-lapsed` | as for `answer` | a request will not be answered, and why |
| `request-overdue` | orchestrator, the human when the orchestrator is the addressee | a request is past its deadline and stays open |
| `instruction` | a session in its scope | a restriction of the human waits for its acknowledgement; its `object` is `I<n>` |
| `instruction-again` | a session in its scope | the same, or its end, when there is nothing to acknowledge: closed once given |
| `instruction-over` | orchestrator, and who acknowledged it or was refused by it | an instruction is lifted or has expired |
| `context` | the session itself, the orchestrator included | its context has reached 200,000 tokens, or one more step of 50,000; `object` is the step. A new step closes the former one, and so does a compaction. `attempt` is erased once the size is back under 200,000: every step is then told again |
| `handover-failed` | the outgoing session, whose address is the `object`, unless it has reported; the human too from the second one in a row | its handover is given up, why, what runs in it, and what to do next: it keeps the job. It ends with its next handover, for the human with its next transfer |

## The names of repositories and plans

As long as one repository is known, a plan is written by its name alone. From the second one on, every text that jorch prints, sends or
asks writes it `<repository>:<plan>`, and its file `<repository>:<path>`, but where the full name of the plan stands just before.
Commands read both forms at any time: what stands before a `:` counts only when it is the name of a known repository, and is plain text
otherwise. A bare name or path that several plans have is refused with `ambiguous-plan`, which gives their full names. So is the
`--object` of a request that has a `--revision`, when several trunks have that file; without a revision, it is any text.

An act that needs a repository takes the one that it names (`--repo`, or the field `repo` of an instruction), else the one of the
session at work that acts, else the only one known, else, for the human, the one of the current folder. It is refused with
`which-repository` otherwise, always for the orchestrator when there are several. So is the go of a bare file while a repository that has work open cannot be read: it may have that file too.

A repository keeps all its plans waiting, with one of these codes in `waits`: `moved` (it is no longer in its folder), `no-trunk`,
`no-project-file` and `bad-project-file` (its `jorch.json`), `not-trusted` (nobody has approved it in the harness). A plan waits by
itself with `plan-tier` when the tier asked for it has no model any more in `setup/model-policy.toml` of jorch.

## The ceiling of the day

At the ceiling of the day or above, a plan waits with the code `over-quota` in `waits`, and `jorch launch` of the orchestrator is
refused with it. After a no of the human, `waits` also gives `declined`, the number of their gate. `jorch gate ask usage`, of the
orchestrator alone, asks them: a gate of type `arbitration` whose `subject` is `usage` and whose `target` begins with the day, as
year, month and day, and whose options have the acts `over` and `wait`, one of which is its `decision`. It is refused with
`nothing-held` while nothing is held. The last decided one about a day counts: `over` until midnight, `wait` until midnight or a
reset of the week after it. An answer given after that day, or after a reset of the week later than the question, lapses it
(`too-late`); unanswered, it lapses once its day is over. A new one lapses the former ones still open. The `gate-lapsed` goes to the
orchestrator.

`jorch gate ask usage --day <date> --to <percent>`, of the orchestrator alone too, asks them to [correct the ceiling of one
day](getting-started.md#correct-the-ceiling-of-one-day), whether or not anything is held: the same type and `subject`, a `target` that
is the day, a space, then the percentage, and options with the acts `set` and `keep`. Before any question it is refused with `bad-day`
for what is not a date from today to 7 days ahead, and with `bad-percent` for what is not a number from 0 to 100. The last decided one
about a day counts. A `set` holds on its day, from its answer when the day has begun, until a reset of the week later than both the
answer and the midnight that begins the day; a `keep` leaves no correction. It takes the place of an `over` or a `wait` decided before
it, which count again once no correction holds. It lapses as the other question does, but for a reset, which only lapses it when later than both
the question and that midnight. A new one lapses the former ones still open about the same day; neither question lapses the other.

## The status (`jorch status --json`)

One object. `jorch status` prints the same facts as lines. A time is in milliseconds; what cannot be told is `null`.

The lines of `jorch status` and of `jorch gate list` print no control character, nor one that reverses a line; the line feeds between
them stay. A quoted text shows those that JSON escapes as JSON does (`\u001b`, `\t`). Any left raw is shown as `U+FFFD`. The JSON
escapes them all, as `\uXXXX` or a short form such as `\t`, and holds the same data once parsed.

| Key | Content |
| --- | --- |
| `human` | what waits for the human: `{ kind, about, text, since, closes }`; `kind` is `trial` (one to try, not tried yet), `gate`, `notice` (one sent to `H`, or an open `turn-failed`), `dialog` (a permission or a question), `orchestrator` (to be resumed, or started again), `repository` (one where work is open is gone, has no trunk or is not approved, as long as it is so: `about` is its name), `push` (what only the human can settle for the trunk of a repository to leave: `about` is its name) or `setting` (`config.json` cannot be read, listed first); the others come the oldest first, what has no time last; `about` is a session, the object of the notice, or that name; `closes`, of a notice only, says to whom it is addressed and what closes it |
| `trials` | the trials before a merge that count and are not judged yet, and those left after a merge: `{ session, plan, repository, commit, command, since, tried, putOff, why, merge }`; `command` is what to type, `since` when it was shown, or opened again, `putOff` whether it is put off, `why` the words of the human, `merge` `{ commit, at }` once merged, else null |
| `repos` | every repository: `{ name, path, trunk, lacks }`; `lacks` is a list of texts, what a launch would miss there |
| `sessions` | the sessions not closed, and the closed ones whose removal is not finished |
| `plans` | the plans that have their go and wait for a launch, in the order of their gos: `{ name, tier, effort, writer, estimate, next, waits, shares }`. `tier` and `effort` are what its last go asks, else its text, `null` for what neither does. `writer` is the model with which its last go has OpenCode write, `null` for Claude. `estimate` is the one of its text: `{ minutes, usd }`, `null` without one, or its own text when it cannot be read. `waits` is `null` when the plan can start, else `{ code, reason }`, and `next`, its launch command, is then `null`. `shares` lists the live runs whose files it shares: `{ session, plan, files, more }` |
| `instructions` | the instructions in force: `{ id, words, scope, targets, blocks, ends }` |
| `requests` | the open requests, those between two runs included: `{ id, type, from, to, at, deadline, overdue }` |
| `slots` | `{ used, total }`: the live runs, but those whose trial is put off and where nothing works, and the number of slots, `null` when its setting cannot be read |
| `heavy` | `{ used, total, works }`: how many heavy works have a place, how many there may be, and each work, those that have their place first, then those that wait, in the order in which they will go: `{ session, kind, command, state, since }`. `session` is `null` for the human. `kind` is `check`, `merge` or `command`; `command` is on one line of 60 characters at most, `null` for the two others. `state` is `works`, `killed` (its process is gone, the next one stops what it has left), `waits`, `program` (it waits for the other program), `memory` (it waits for the memory that `heavy.free` asks, or for 20 seconds after the last start) or `stopped` (no sign of life for 30 seconds: the others pass it). `since` is the start of the work, or of the wait. `null` when `heavy.db` cannot be read, which `problems` then says |
| `ahead` | the yes given ahead to close the finished sessions, while it is in force: `{ gate, ends }`, the number of its gate, and its end or `null`; else `null` |
| `announced` | the gos and closures announced and still open, which wait for nobody: `{ gate, plan, session, closes }`, the number of the gate, the name of the plan, `null` for a need or a closure, who announced it, and for a closure the addresses that it would close and are still open, `null` for a go |
| `ready` | the plans that are ready and have no go, of every repository, empty when there is none: `{ name, file }`, the name of the plan and its file on the trunk. Such a file has a header with an `id` and `status: ready`, its prerequisites are `done`, and its own plan is unknown here or `no go`. A [brief](plan-format.md#briefs) leaves the list when the last question of its go, about this very text, was answered "Not now"; a new text is listed again. A repository whose trunk cannot be read adds none: `repos` says what it lacks |
| `problems` | the failed starts that could not be released, and the incoming sessions of a handover given up that could not be ended, each with its reason; and why the heavy works cannot be shown |

The sessions are in the order of their addresses, the relieved ones last. A relieved session also has `relievedBy`, the session that
took its job over, `closure`, the command that closes it, and `next`, what the orchestrator does of it: one line, which the end of
`jorch takeover` gives too, there with whether to ask at once. The incoming session of an open handover has `relieves`, the session
that still holds the job.

A session: `address`, `name`, `type`, `repo` (the name of its repository), `state`; `observed` (`waiting`, `interrupted`, `failed-start` or `null`); `since`, the time of
the gate or of the dialog that it waits for, or of the trial that waits; `noWait`, true when it is idle and no `jorch wait` of it lives; `payer`, `key` when an
API key pays it, else `claude`, which means as Claude Code is set up: jorch cannot tell a subscription from a key set there.
`payer` never holds the path of the key file, but the commands and notices written for the human do, here and in the text, as
does `jorch export`: look at them before you show them. `context` is the size of its context in tokens, read at that moment in what
the harness records and kept nowhere: `null`, `unknown` in the text, before its first answer and from a compaction to the next one.
Every session but the orchestrator and a relieved one also has `decided`, the answers of the human to its questions that start no act,
a choice of design or a no, and their yes to deliver, in the order of the answers: `{ gate, type, subject, answer }`,
`subject` being `null` but for an `arbitration`, `answer` without ` (Recommended)`, empty when there is none. For the session that holds a run,
those of the sessions that held it before are there too. In the text, `decided there: G2 cut "One"; G3 place "Two"` stands before `closure`.
Every session but the orchestrator also has `run` (`{ plan, state, attempts, ceiling, since, tier, effort, writer, estimate }` of its live run, or `null`; the level is the one of its next start, `writer` the model of its last go, also once Claude finishes, and the estimate that of its text, as in `plans`; `since` is the time of its launch, that of its first session when it was handed over, `null` when the log does not say it), `interactive` (`yes`, `no`,
`unknown`), `turn` (`over`, `running`, or `failed` while a `turn-failed` is open), `lastSign` (the time of its last sign of
life: a hook or a command of its own, or the send-back of its report), `background`, `files` and `commits` (how many are in
flight), and `closure`: the command that closes it, or why it cannot be.
