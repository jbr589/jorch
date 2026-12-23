# The registry

The tables of the registry and the names written in them. The lists of acts and of kinds are closed: a name that is not here
does not exist in this version. `jorch export` prints every row, one JSON object per line. A column named `at` or ending with
`_at` is a time in milliseconds; it is empty for what was written before the registry kept it.

## Tables

| Table | One row for |
| --- | --- |
| `meta` | the registry itself: its id, its schema and the version that wrote it |
| `repo` | a repository and its trunk |
| `plan` | a plan, its state and the attempts its go allows |
| `session` | a session, from its start to its closure; `noted` is the last note given to its attempt and conversation; `key_file` is the path of the file of the API key that pays it, empty when Claude Code pays as it is set up, never the key |
| `lease` | a holder of the role of orchestrator |
| `run` | a run of a plan by a session |
| `transcript` | a conversation of a session, where what was written to it is read |
| `sent_prompt` | a prompt that jorch sent, so that it is not taken for the words of the human |
| `worktree` | the worktree and the branch of a session |
| `task` | the task of a run, its tries and their results |
| `gate` | a question that only the human decides, or a decision the human gave; `type` may be `instruction` |
| `integration` | a request to merge the work of a session into the trunk |
| `report` | a version of the report of a session; `anomalies` lists what jorch found, not what the session declares in it |
| `notice` | something that a session has to be told |
| `request` | what one agent asks of another, `open` until it is `answered`, `withdrawn` or `lapsed`. `sender` and `addressee` are `S0`, the role `MAIN`, or the address of a session |
| `note` | a fact that a session, or the human, attaches to plans; never edited |
| `note_plan` | a plan that a note is attached to |
| `instruction` | a restriction that the human has confirmed for several sessions: `scope` is `all`, `repo` or `plans`, named in `targets`; `state` is `active`, `lifted` or `expired` |
| `acknowledgement` | an instruction and a session that has acknowledged it, or was refused by it |
| `event` | an accepted act; nothing reads it to decide |

## Acts (`event.act`)

One event for each act that was accepted, written with its effect. `actor` is `H` for the human, `T` for the tool, or the
address of a session. A refused act usually leaves none.

An instruction refuses acts by its `blocks`: `launch` refuses `launch`, `resume`, `talk`, `frame`, `reopen` and `claim`;
`integration` refuses `integrate`, `integrated` and `idea`; `all` refuses these and `task-start`; `push` and `none` refuse none. Until a
session has acknowledged an instruction in its scope, these acts of it are refused too, `claim` apart. An `integrate` whose
merge the trunk already holds is not refused: nothing is left to land. No other act is ever refused. The human is reminded, never
refused.

| `act` | What happened |
| --- | --- |
| `start` | an orchestrator is reserved |
| `talk` | the human starts a talk |
| `frame` | the human starts a framing |
| `reopen` | the human reopens a closed session |
| `withdraw` | the human withdraws the go of a plan or of a need, or a run is abandoned because they chose to rewrite its plan |
| `abandon` | a session is abandoned: its rights are taken away |
| `launch` | a run is reserved, or a talk or a framing on the go of a need |
| `resume` | an interrupted session is reserved again |
| `opening` | the folder is ready, the window is about to open |
| `claim` | the window takes the start over, just before it runs the agent |
| `release` | a start is looked at for its removal; `detail.failed` says whether it had failed |
| `released` | a failed start is over: what it had created is removed, or kept when it cannot be. `detail.uncounted` is there when the command of the agent was missing: true if the go of a run got its attempt back |
| `close` | a session is closed |
| `removing` | its worktree is being removed: the session is reserved for it, as long as the process that removes it lives |
| `removed` | its worktree and its branch are removed |
| `abandoned` | the processes of an abandoned session are gone, and it is closed |
| `ceiling` | a go is withdrawn: its attempts are used up |
| `SessionStart` | the agent has started, or its conversation was cleared |
| `UserPromptSubmit` | a turn begins |
| `Stop` | a turn ends |
| `StopFailure` | a turn ends on an error of the model |
| `Interrupt` | a turn is stopped by the human |
| `PermissionRequest` | the agent shows the human a permission or a question |
| `PostToolUse` | the question tool has been used |
| `gate-ask` | a gate is asked, or asked again |
| `gate-answer` | the question tool has returned; `detail` says what came of each gate, and an answer is only judged once the conversation says who gave it |
| `decide` | a session records a decision that the human wrote freely |
| `task-start` | a try of the task begins |
| `task-check` | a check is asked on a commit |
| `task-checked` | its result, or the error that prevented it |
| `task-failed` | a try is given up without a commit |
| `integrate` | an integration is asked |
| `prepared` | the merge is recorded, then a second time once its tests are green |
| `integrated` | the merge is landed on the trunk |
| `merge-found` | the merge was found already on the trunk, and is recorded |
| `integration-refused` | the integration stops; `detail.code` says why |
| `report` | a report is filed |
| `ack` | a report is acknowledged, or sent back when `detail.reason` is there |
| `handled` | a session, or the human, has dealt with a notice |
| `observed` | T has judged an answer, or has seen what somebody has to be told, a run that no longer runs, a late notice, a gate that waits, a session that is silent or deaf, a request past its deadline or whose revision has changed, or the end of one of these |
| `interactive` | the human is seen to have written in a session |
| `closure-needed` | a closure is refused because only the human can agree to it |
| `listen` | a `jorch wait` of the session is now the one that listens |
| `deliver` | notices are given to a session and marked, `detail` lists them; or the notes of its plan are given |
| `request` | a session asks something of another |
| `answer` | its addressee answers it |
| `request-withdraw` | its sender takes it back |
| `request-lapse` | the orchestrator, or the human, gives up an overdue request; `detail.reason` says why |
| `note` | a note is attached to plans |
| `idea` | an idea is added to the trunk, under `docs/ideas/`, by one commit that adds one file; jorch writes its `source` as `human` or `session`, and the `friction` of the model has no command yet |
| `sign` | a command of a session that changes nothing else records its sign of life, when the former one is old |

## No secret in a text

Every text that a command records is read first: each argument (a reason, a need, a title, words), each file that it takes (a
request, an answer, a note, a report, a question, an instruction, an idea), the verdict line of a review, and the whole entry
of the human that `decide` keeps with their words. One that looks like a secret is refused with `secret`, which names
the form and the line and never repeats the text: nothing of it is recorded. One that holds a NUL character is refused too, with
`no-text`: only its beginning would be kept. The forms are few: the block of a private key; a
token with a published prefix (GitHub, GitLab, an AI provider, Stripe, Slack, AWS, Google, npm); a password in a URL, unless a
placeholder stands for it (`${VARIABLE}`, `<password>`, `***`).

This guards against a mistake, not against malice: a secret of another form, or a disguised one, passes. Not read: what a hook of
the harness gives, which cannot be refused there (a free answer in the dialog of a gate, the command of a background task), the
output of a criterion or of tests, and the files of the repository.

## Kinds of notice (`notice.kind`)

The recipient `S0` is the orchestrator, whichever session holds the role, and `H` the human.

| `kind` | To | Meaning |
| --- | --- | --- |
| `report` | orchestrator | a session has filed a report |
| `sent-back` | the session | the orchestrator sends its report back |
| `gate-decided` | orchestrator | the human has decided a gate. The go of a need that an instruction held back is told again once nothing holds it |
| `gate-lapsed` | the session that asked, the orchestrator for a `go` | an answer came too late, or was taken back before it was read, and decides nothing |
| `go-withdrawn` | orchestrator, and the live run | a plan has lost its go |
| `closure-needed` | the run | it must ask the human to close it |
| `integration-blocked` | orchestrator | a session cannot integrate, and cannot settle it alone |
| `worktree-kept` | orchestrator | a failed start left a worktree that only the human removes |
| `turn-failed` | orchestrator; the human for a session without a live run that a key pays | a turn of a run ended on an error of the model, or was stopped by the human; a turn that a key pays ended on an error, and the text then names the key file. It ends as soon as a turn begins |
| `interrupted` | orchestrator | the agent of a session is gone; when only its closure is left to do, it is told if none has come after the delivery delay |
| `failed-start` | orchestrator | a start was cut before its agent had started |
| `late` | orchestrator, the human when the orchestrator is late | a session has left a notice without delivery or without acknowledgement for too long. The go of a plan that cannot start is not late: its delay starts at the last closure of a run, or when `slot-free` named the plan |
| `gate-unanswered` | the session that asked | a turn has ended on an open gate, or a hook has answered it: it is to be asked again |
| `gate-unproven` | human | an answer is counted, and nothing in the conversation proves who gave it |
| `gate-waiting` | human | a gate has waited for the silence delay |
| `silent` | orchestrator | an active session has given no sign of life for the silence delay |
| `deaf` | orchestrator, the human when the orchestrator is deaf | an idle session has had no live `jorch wait` for the delivery delay |
| `slot-free` | orchestrator | plans of the queue can start, or wait for an act of the human. One is open at a time; a new plan or a new reason replaces it. Its `object` lists the plans by their number, `<id>` for one that can start, `<id>:<code>` for one that waits for the human; it is kept once the notice is closed, so that a plan is named once |
| `request` | the addressee | a request waits for its answer, which closes it |
| `answer` | the sender; the orchestrator for an `act` whose sender has reported `done` or is closed | a request is answered |
| `request-lapsed` | as for `answer` | a request will not be answered, and why |
| `request-overdue` | orchestrator, the human when the orchestrator is the addressee | a request is past its deadline and stays open |
| `instruction` | a session in its scope | a restriction of the human waits for its acknowledgement; its `object` is `I<n>` |
| `instruction-again` | a session in its scope | the same, or its end, when there is nothing to acknowledge: closed once given |
| `instruction-over` | orchestrator, and who acknowledged it or was refused by it | an instruction is lifted or has expired |

## The status (`jorch status --json`)

One object. `jorch status` prints the same facts as lines. A time is in milliseconds; what cannot be told is `null`.

| Key | Content |
| --- | --- |
| `human` | what waits for the human: `{ kind, about, text, since, closes }`; `kind` is `gate`, `notice` (one sent to `H`, or an open `turn-failed`), `dialog` (a permission or a question), `orchestrator` (to be started again) or `setting` (`config.json` cannot be read, listed first); the others come the oldest first, what has no time last; `about` is a session, the object of the notice, or the name of the file; `closes`, of a notice only, says to whom it is addressed and what closes it |
| `sessions` | the sessions not closed, and the closed ones whose removal is not finished |
| `plans` | the plans that have their go and wait for a launch, in the order of their gos: `{ name, next, waits, shares }`. `waits` is `null` when the plan can start, else `{ code, reason }`, and `next`, its launch command, is then `null`. `shares` lists the live runs whose files it shares: `{ session, plan, files, more }` |
| `instructions` | the instructions in force: `{ id, words, scope, targets, blocks, ends }` |
| `requests` | the open requests, those between two runs included: `{ id, type, from, to, at, deadline, overdue }` |
| `slots` | `{ used, total }`: the live runs, and the number of slots, `null` when its setting cannot be read |
| `problems` | the failed starts that could not be released, each with its reason |

A session: `address`, `name`, `type`, `state`; `observed` (`waiting`, `interrupted`, `failed-start` or `null`); `since`, the time of
the gate or of the dialog that it waits for; `noWait`, true when it is idle and no `jorch wait` of it lives; `payer`, `key` when an
API key pays it, else `claude`, which means as Claude Code is set up: jorch cannot tell a subscription from a key set there.
`payer` never holds the path of the key file, but the commands and notices written for the human do, here and in the text, as
does `jorch export`: look at them before you show them. Every session but the
orchestrator also has `run` (`{ plan, state, attempts, ceiling }` of its live run, or `null`), `interactive` (`yes`, `no`,
`unknown`), `turn` (`over`, `running`, or `failed` while a `turn-failed` is open), `lastSign` (the time of its last sign of
life: a hook or a command of its own, or the send-back of its report), `background`, `files` and `commits` (how many are in
flight), and `closure`: the command that closes it, or why it cannot be.
