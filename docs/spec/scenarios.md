# Scenarios: failure classes and adversarial cases

The [model](model.md) was tested on paper, before any code, against two sets of cases. Each case becomes a state test in the
increment that carries its concept ([`increments.md`](increments.md)): the test sets up the state, performs the act, and asserts
the decider, the place of state and the outcome below. "Partial" means the rule covers the managed acts but not the whole
failure: the CI results must say so even when the narrower assertions pass.

## Failure classes (F1–F18)

Classes of failure observed in the previous tooling, stated generically. Criterion 3 of the model requires one state test per
class.

| # | Failure class | Model rule | Expected observation | Coverage |
| --- | --- | --- | --- | --- |
| F1 | A report verdict is taken as a closure decision; a session closes while the human is still working in it. | Session: the verdict is a fact; talk, framing and interactive sessions close only on the human's `closure` gate, given on the current report. | A write of the human, or a new report, received before closure means O can no longer close without a new local yes. | full |
| F2 | A session resumed by hand after closure cannot send; the registry still points to the old window. | Session: `closed → launched` by H, through the tool; a conversation resumed by hand is refused and sent to the command that reopens it. | One window, same address, able to send; the old process can no longer act. The plan that the session once ran, and the session that runs it now, are left alone. | full |
| F3 | A finished session is never closed because it never reported. | Session: silence signal to O, which asks for the report. | After the delay, O asks for the report by a request, which stays open and visible until it is answered. No invented verdict. | full |
| F4 | The outgoing session of a handover is closed automatically and the human loses their window layout. | Handover: closing the outgoing orchestrator is H's; T stops the outgoing session of a run, whose files change hands. | The outgoing orchestrator stays visible until the human's yes, and never becomes holder again after a crash, nor is it stopped by a later start of the role. For a run, only its own pane closes: a pane that the human opened beside it stays, and so does the conversation. | full |
| F5 | A talk session is closed on a relayed request, without the human's direct yes. | Gate: a message is never an answer. | A request to close leaves the talk open. | full |
| F6 | A message and a report never reach the orchestrator; its watcher stopped and missed a question. | Message: a request stays open until answered, whatever was displayed, and its deadline is signalled; Gate: undecided gates signalled to H. | After a stop, O finds the report and every open request; H sees the late gate and what O has not been handed. | full |
| F7 | Runs are launched before their prerequisites are done (the dependency lived in one file, not in another). | Plan and Queue: one source (`requires`), T refuses. | T refuses the start, even on a direct launch, then allows it after the prerequisites are `done` in the registry. | full |
| F8 | Parallel framings of the same epic conflict on a shared epic file. | Epic: generated view. | Two distinct plans give two members, with no shared write and no gate on the drawing. | full |
| F9 | A handover relays a stale queue copied from a note. | Handover and Queue: state read in the registry, never copied. | An entry removed between reading and start launches nothing. A line of a note that repeats a state is pointed out to the session that reads it, and changes no act of T. | full |
| F10 | Acts performed from an outdated checkout; a release tag placed before the release merge. | Orchestrator: up-to-date trunk; Gate: publication by H. | T refuses a stale base; the release order and the tag provenance are proven by the publication increment. | partial until increment 7 |
| F11 | Launching a framing session requires a plan that does not exist yet; the refusal leaves a worktree behind. | Session and Queue: no type requires a missing object; a refusal leaves nothing. | A stated need is enough for a framing with a go; a refusal leaves no resource. | full |
| F12 | An instruction relayed by the orchestrator widens the scope of a running framing. | Gate: a scope change is an `arbitration` gate in the session; Instruction: it only adds refusals. | Neither a request from `S0` nor a confirmed instruction widens a scope or makes T accept an act it would refuse without it. | full |
| F13 | The orchestrator relays, or waits for, decisions the human already took in a session. | Gate: decisions recorded by S, log read by O first and compared with a known decision before asking; only an answer to a question refuses the same question. | O finds a recorded decision. Words recorded on the wrong subject close nothing: the question is asked, and shows them. A free sentence the session failed to record cannot be detected by the log alone. | partial by design |
| F14 | A red trunk is blamed on the last merge, an old red has no owner, a red test reaches the trunk because no targeted test ran. | Integration: first merge of the red series, owner O otherwise, refusal without tests. | T refuses code without a test or dirty work; on green–red–green–red, the merge that started the latest red run is blamed; O owns the undetermined. | full from increment 6 |
| F15 | A sub-agent starts dozens of heavy commands in parallel; memory is exhausted and other services are killed. | Queue: heavy commands take from one shared stock and wait. | With many simultaneous declared calls, live loads never exceed the stock, children included. Include the original command in the tested configuration. | full |
| F16 | A session killed by a quota leaves a large amount of uncommitted work. | Task and Session: a task ends with a commit; `interrupted`, resume in the same worktree. | The kept work is resumed without losing earlier commits. No file ceiling and no prediction of a short quota. | partial by design |
| F17 | "Can this session close?" counts the work of other sessions as its own. | Session: nothing in flight is computed on the session's worktree and branch only. | Another dirty branch does not change the result; an untracked file of the session does. | full |
| F18 | A branch checkout in a shared checkout steals the HEAD of another session. | Guards: one owner per worktree, explicit target, ownership checked by T. | T refuses the managed mutation on a shared checkout before HEAD changes. Outside the tool, the hook alone guarantees nothing. | full |

## Adversarial scenarios (A–W)

Interrupted or concurrent acts, added by the adversarial review, then by the framing of each increment.

| Case | Interrupted or concurrent act | Decider, state read and expected outcome |
| --- | --- | --- |
| A | Crash after the merge, before T answers; S asks again. | T compares the merge commit recorded in the registry before landing with the trunk: there, same range and one merge, and later commits of the branch are a new request; not there, it lands or is recomputed. The work on the trunk through another commit: O alerted, no blind second attempt. |
| B | H and O launch the same free plan at the same time. | The uniqueness constraint of the registry accepts one reservation: one worktree, one holder. If the winner fails before creation, the slot comes back. A window that opens after its launch lost the reservation starts no harness; a resume follows the same rule. |
| C | The incoming session starts, then the handover is interrupted just before or just after the transfer. | T reads the lease and its attempt number: before, the outgoing session has never lost it, and the incoming one is stopped; after, resume the incoming one only. An open request stays open for the new holder, even if it was handed to the outgoing session; an old late answer to a gate is refused. |
| D | Non-interactive run, empty and clean branch, task still to do, verdict `done`. | T refuses the report given the attempt in the registry; S stays active. O does not close. |
| E | After the go, the plan changes target; the launcher keeps the old reading. | T compares the integrated definition with the authorized revision and blocks the start, also between two tasks; H gives a new go, which keeps the finished tasks. |
| F | Two gates are required; acceptance refused, publication not done. | T merges nothing without the yes of H to this very commit: S corrects and asks again, or H replans or abandons. A yes to the first gate does not stand for the second: T does not deduce `done` from it. |
| G | A and B are `done`, B requires A; O reverts A after push. | T re-arms A without reusing its evidence; B is revalidated (decision C4): validity suspended, distribution held back, criteria replayed after A is `done` again, only failures redone. |
| H | Two framings each add the reverse dependency between existing plans. | T reads the graph at the landing of each framing: the second one is told of the cycle, which the question of the go and the status name too. It lands all the same; neither plan can start until S corrects.  (Before the plan of increment 4, a refusal.) |
| I | O is handed a request, then dies before answering. | The request is still `open`; the marks of the old attempt do not count; T hands it to the resumed O, or to the new holder. An answer already recorded is not repeated. |
| J | A `wait` hands over a request and ends; the hook arms the next one before the session answers. | The new `wait` does not return the marked request: it stays armed, and a later item wakes the session. |
| K | A turn ends by a stop of the human or an error of the harness, then a request arrives. | The hook of the stop records the end of the turn; if the harness was killed or the hook lost, T sees that no turn runs any more. A live `wait` still wakes the session; if the item stays pending, T signals it to O (to H for O), but not while the turn that received it runs. The request stays `open` until answered. |
| L | A `wait` is killed from outside while the session is idle. | T starts no turn for it: after the delay, counted from the moment T sees it, it signals the session to O (to H for O), and the next turn arms another one. A `wait` that ends to wake its session signals nothing. An error met by `wait` itself ends nothing: it keeps trying. |
| M | An instruction that blocks launches is confirmed between the reservation and the claim of a start. | T refuses the claim: no harness starts, the slot comes back, nothing is left. When the instruction ends, T signals it to O. |
| N | A run has asked a question; the answer arrives while it prepares its report. | T refuses the `done` report until the answer is acknowledged. |
| O | The human answers a question of the outgoing session, or writes there, around the transfer. | T transfers only between two turns: an answer given before is recorded, and carried out by the new holder. A question without an answer lapses and is asked again. Words written after the note are signalled to the incoming session. After the transfer, T refuses every act of the outgoing one, which says who holds the job. |
| P | The outgoing session dies, or stays stuck in its turn, during the handover. | Dead: it is at rest, the transfer goes on. Stuck: at the deadline T gives the handover up, and the outgoing session keeps the job until H replaces or abandons it. |
| Q | The incoming session starts, but its agent never acts (quota, error, permission not given). | T transfers nothing: at the deadline it stops the incoming session, and tells the outgoing one, which goes on. |
| R | Two launches, two free plans, one free slot. | T counts the live runs in the transaction that reserves: one starts; the other is refused, stays `queued` and leaves nothing. T tells O when it can start, however the slot was freed. |
| S | Two runs work from the same base; each is green alone, and the two together are red. | The first lands. The merge of the second is prepared on the moved trunk; its criterion and the tests of the first are played on that merge: red, T refuses it and the trunk stays green. S merges the trunk into its branch, corrects, has it checked and reviewed again. |
| T | The orchestrator dies while several runs work. | Each run goes on to its report and keeps its slot; no plan starts. The new holder gets every report, and the status tells it what can start. |
| U | A session is killed outright, resumed, then closed. | The harness has recorded nothing for the first stretch, and counts again from the former amount. T knows when it resumed the session: no amount follows the last messages before that, so it says `at least`, with the tokens. The closure is the same. |
| V | A small task proves larger than its brief while its run works. | S widens nothing: it reports `blocked`, with what it has found. Nothing is merged and the branch is kept. H chooses another brief, with a new go, or a framing. |
| W | O writes a brief over while the question of its go shows. | The revision has changed: the answer given to the former text lapses and starts nothing. The question is asked again, with the new text. |

## Remaining limits

- F10, F13 and F16 are partial (see the table). F13 and F16 stay partial by design; F10 becomes full with the publication increment.
- Every delay N (silence, request deadline, item not handed over, gate reminder) is a published configuration
  value, tested just before and at the deadline with a controlled clock.
- Criteria 6 and 7 of the model can be gamed (moving code into a helper, naming a fix `refactor`): helpers are counted, counts
  are published, and the `fix` rate measures declared fixes, not all defects.
