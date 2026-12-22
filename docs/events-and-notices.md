# Events and notices

What the registry records of the past, and what the sessions are told. Both lists are closed: a value that is not here does not exist in
this version. `jorch export` prints the registry, one JSON object per line:

```sh
jorch export | grep '"table":"event"'
jorch export | grep '"table":"notice"'
```

## Events

One row for each act that was accepted, written with its effect: `at` (milliseconds), `actor` (`H` for the human, `T` for the tool, or the
address of a session), `attempt`, `act`, `object` and `detail`. Nothing reads an event to decide. A refused act usually leaves none.

| `act` | What happened |
| --- | --- |
| `start` | an orchestrator is reserved |
| `launch` | a run is reserved |
| `resume` | an interrupted run is reserved again |
| `opening` | the folder is ready, the window is about to open |
| `claim` | the window takes the start over, just before it runs the agent |
| `release` | a start is looked at for its removal; `detail.failed` says whether it had failed |
| `released` | a failed start is over: what it had created is removed, or kept when it cannot be |
| `SessionStart` | the agent has started, or its conversation was cleared |
| `UserPromptSubmit` | a turn begins |
| `Stop` | a turn ends |
| `StopFailure` | a turn ends on an error of the model |
| `PostToolUse` | the question tool has been used |
| `gate-ask` | a gate is asked, or asked again |
| `gate-answer` | the human has answered or closed the question; `detail` says what came of each gate |
| `withdraw` | the human withdraws a go, or a run is abandoned because the human chose to rewrite its plan |
| `abandon` | a run is abandoned: its rights are taken away |
| `abandoned` | its processes are gone, its session is closed |
| `task-start` | a try of the task begins |
| `task-check` | a check is asked on a commit |
| `task-checked` | its result, or the error that prevented it |
| `task-failed` | a try is given up without a commit |
| `integrate` | an integration is asked |
| `prepared` | the merge is recorded, then a second time once its tests are green |
| `integrated` | the merge is on the trunk |
| `integration-refused` | the integration stops; `detail.code` says why |
| `report` | a report is filed |
| `ack` | a report is acknowledged, or sent back when `detail.reason` is there |
| `handled` | a session has dealt with a notice |
| `observed` | a waiting orchestrator has seen a run that no longer runs |
| `interactive` | the human is seen to have written in a session |
| `closure-needed` | a closure is refused because only the human can agree to it |
| `ceiling` | a go is withdrawn: its attempts are used up |
| `close` | a session is closed |
| `removed` | its worktree and its branch are removed |

## Notices

A notice is what `jorch wait` prints: `kind`, `object`, then a text that ends with what to do next. It comes back until it is handled. The
recipient `S0` is the orchestrator, whichever session holds the role.

| `kind` | To | Meaning |
| --- | --- | --- |
| `report` | orchestrator | a run has filed a report |
| `gate-decided` | orchestrator | the human has decided a gate |
| `gate-lapsed` | the session that asked, the orchestrator for a `go` | an answer came too late, and decides nothing |
| `go-withdrawn` | orchestrator, and the live run | a plan has lost its go |
| `integration-blocked` | orchestrator | a run cannot integrate, and cannot settle it alone |
| `worktree-kept` | orchestrator | a failed start left a worktree that only the human removes |
| `turn-failed` | orchestrator | a turn of a run ended on an error of the model |
| `interrupted` | orchestrator | the agent of a run is gone |
| `failed-start` | orchestrator | a launch was cut before its agent had started |
| `sent-back` | the run | the orchestrator sends its report back |
| `closure-needed` | the run | it must ask the human to close it |
