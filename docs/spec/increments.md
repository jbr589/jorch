# Increments

The [model](model.md) is designed top-down and built bottom-up, in increments. Each increment ends on a **released version**
(increments 2, 4 and 5 on two, 6 on three) that is used daily from its release on; the previous tooling for a job is retired only once the increment
has replaced it in real use. `H` the human, `O` the orchestrator, `S` a session, `T` the tool.

| # | Increment | Job delivered | Model concepts | Refused (outside the profile, refused without leftovers) | Exit criterion | Size |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | One run end to end | Sessions: H gives a go, O launches, the session runs and integrates, O reads the report and closes | Registry, size-S plan (one task), Task, one-entry Queue, `run` Session, Report, gates `go`, `closure` and `arbitration` (second task failure only), `interactive`, `local` Integration up to `integrated`, O lease without handover, Guard 1 | multi-task plan, `requires`, acceptance, publication, second run, talk/framing, MR, push, other harness, handover | scenarios A, B, D, red criterion, resume, out-of-profile green in CI; one real brief run by the released version | L |
| 2 | Speech: gates, talk, requests | Sessions where the human speaks; their decisions are neither lost nor relayed | Gate (closed list, log, recording free decisions with their target, comparison with a known decision before asking, asked again once, undecided signalled), `talk` and `framing` Sessions, reopening, silence signals, Message (request closed by its answer, note), Instruction (adds refusals only, scope confirmed by H, acknowledged; `push` declared not enforced until increment 6), pending items at each command, `wait` armed by a background hook and extended (Guard 2: no secret in a text), Idea (capture) | multi-plan queue, handover, prerequisites, request between two live runs (tested with increment 5) | F2, F3, F5, F6, F11, F12 full, F13 declared partial, and scenarios I to N in CI; an answer given while the sender works still reaches it; a request whose revision changed lapses; no instruction makes T accept an act it would refuse without it; delays published and tested at the deadline; host check replayed and recorded on the released version: a `wait` is armed from the start, wakes an idle session, starts no turn without an item but one a day, is signalled when killed, survives a registry error | L |
| 3 | Handover | Context: relief at the threshold of the orchestrator and of a long run | Handover, lease (transfer, dead holder), transfer point, short note, context size | relief of a talk or a framing, reading again a former session through T | scenarios C, O, P and Q, F4, F9 in CI; one real handover of O on the released version, at the signal of T | M |
| 4 | Acceptance, then plans of several tasks | The result: H tries it before it is merged. Order of work: one plan and one go for several tasks, several plans seen at once | **4a**, first after the first public release: `acceptance` gate, before the merge, for a plan of one task. **4b**, after 6a: Plan (several tasks in order, authorized revision under way), Task (one run each, finished or not), prerequisites across drafts, orphans, Epic (generated view + goal/DoD), Idea `framed` | tasks side by side, a prerequisite on a task, reverting a `done` plan (6b), publication (7) | 4a: scenario F for the acceptance in CI; one real plan tried, corrected and accepted before its merge. 4b: F7, F8 and scenarios E and H in CI; one real size-M plan run end to end | 4a S, 4b M |
| 5 | Queue and slots | Execution queues: O launches the plans that have their go, several at a time; H keeps the go and the number of slots | **5a**, right after 2a: Queue (slots, order of the gos), prerequisites checked at launch, one heavy work of T at a time, each merge judged with what landed beside it. **5b**, after 4: heavy commands of the agents, priority, request between two live runs; its Cost (shown, decides nothing) comes earlier, see Order | a limit of use (quota, hour, payer), a start by T alone, windows kept from one run to the next | 5a: two real independent plans run at the same time, launched by O after their go; F7 for the start of a plan, scenarios R to T in CI. 5b: F15 in CI, partial by design (stock respected, children included); a request between two live runs, answered and noted on both plans | 5a S, 5b M |
| 6 | Push, red, revert | The trunk leaves the workstation by itself; safe rollback after integration | **6a-1**: Integration `pushed` (seen on the remote), one push for the newest merge, private remotes that H has named by their address, first push by H, Guard 2 (secret scan before a merge and before a push), instruction `push` enforced. **6a-2**: CI read on GitHub and GitLab, a red told with the merges since the last green. **6b**, after 4: `reverted`, re-arming, dependents held back, revalidation (C4, `validity` attribute) | rewriting the remote trunk, a red that holds work back, a revert decided without H | 6a-1: push refused on a detected secret or another address; one week without a push by hand. 6a-2: a red told once, F14 still partial; full in CI with criteria 9 to 11. 6b: scenario G in CI: T suspends only the dependents of the reverted prerequisite, replays them in order, O relaunches only the red ones | 6a-1 S, 6a-2 S, 6b M |
| 7 | Publication and MR | Towards a public: release sequence, then repositories that refuse a push. No date: built only if its absence is a real hindrance; content proposed, not discussed | `publication` gate (final act by H), sequence release MR → tag on a SHA of the remote trunk, `MR` Integration mode (A4) | tag outside the remote trunk, public push by T | F10 full (provenance and order) in CI | M |

**Rules for every increment.** This spec is updated before the code of the increment; state tests of the failure classes it
carries, with published coverage (partial is not green); list of core files and total line count published (criterion 6); a public
command of jorch replaced by the increment is removed in the same increment (no second path); code taken from an earlier project
is named, justified and tested in the plan of the increment, otherwise it is refused at review; the release of the increment is
distinct from its example run; `fix` rate followed for 28 days (criterion 7). From increment 1 on, the following increments are
built as much as possible with the latest released version (a series of one-task size-S plans, one go each); what it cannot do yet
stays with the previous tooling, and the gap is recorded as a friction of the increment.

## Order

Built so far: 1, 2a, 5a, 2b, 3 and the first public release; then, for the version 0.2.0, 4a, closing and ideas, the four pieces of items 6
to 9 below, the go in writing, 6a-1, 6a-2 for its criteria 7 and 8, and the heavy commands of the agents, taken out of 5b, and of OpenCode what item 13
says. Next: 4b, 6b, then the code that OpenCode would write.

On 23 December 2026, H decided the order of what was left then: the first public release, **4a**, four pieces (items 6
to 9 below), **6a**, **4b**, **6b**, then OpenCode. On 24 December, H added a small lot right after 4a, in the same release:
[closing and ideas](#closing-and-ideas-in-detail), and cut 6a in two, **6a-1** then **6a-2** just behind it. The same day, H set what comes
next: **several repositories** (items 6 and 7), **the go in writing** (item 15), **6a-1**, **6a-2**, then **cost and small task** (items 8 and
9), before 4b. On 25 December, H put the code of the small task right after 6a-1, before 6a-2: nothing in it needs the CI. The items below
keep their number, which other texts cite: it is not their rank. The rest of **5b** and **7**
have no date: they stay in this spec, and a piece of them is built only if its absence is a hindrance several times in real use. The numbers
name the increments, not their rank. The order follows what the human misses every day.

1. **Increment 1 first**: it is the path the adversarial review declared sufficient on its own (go, reservation, task with a criterion,
   checked integration, report read, attested closure). Without reservation, resume or end check, the human would have to inspect the
   session themselves.
2. **Speech next (2a)**: the costliest failures are closures without the human, relayed decisions and lost messages (F1–F6, F12–F13). A
   talk or a framing on the new system depends on it. Requests (2b) came after 5a, which gives them several runs.
3. **Several runs (5a)**: the one lack felt in real use, over nine plans in a row. It needs 2a and nothing of 2b, 3 or 4, but for the
   `requires` field of increment 4, of which it takes the check at launch and no more.
4. **Handover (3)**: the "context" job; it reuses increment 2 (pending items, gates to ask again).
5. **Acceptance (4a)**: the human tries a result before it is merged. A small piece of increment 4, which needs nothing of the rest.
   **Closing and ideas** comes with it, in the version 0.2.0: the new orchestrator always proposes to close the former one, H may give that
   yes ahead, and the ideas can be listed, read again and set aside. See [the detail](#closing-and-ideas-in-detail).
6. **Several repositories under one orchestrator**: one window, one queue and common slots. Before it, launching, closing and queueing
   did it only for a repository where an orchestrator was started once, and not for two plans of the same name; the go of a
   plan or of a need of another repository was missing, and the sheet of O. In one version with item 7: see
   [the detail](#several-repositories-and-the-level-of-a-plan-in-detail).
7. **Tier and effort written in the plan**: they set the agent that writes the code, which keeps the tier of its role when nothing
   is said. H sees it at the go. For a talk or a framing, an option at the launch sets the session.
8. **Cost, taken out of 5b**: an estimate, duration and dollars, shown at the go, and the real figure beside it at the closure. The
   amount is the one that Claude Code gives, else the tokens; jorch keeps no price list. Shown, it blocks nothing.
9. **A small task without a framing**: H says it in a sentence, O writes a brief of about fifteen lines, T puts it on the trunk, H gives
   the go. Tests and review do not change. Built before item 8: see [Cost and small task in detail](#cost-and-small-task-in-detail).
10. **Push (6a-1), then the CI (6a-2)**, the first half of increment 6: the push alone frees daily use from the one made by hand, so it comes
    first, and small. It hangs on a merge, not on a plan, so it needs neither 3 nor 4. Before 6a-2, nobody read the CI for H, and a repository
    whose CI runs on its trunk branch was not given the setting. The CI of `dev` is to be a light one, not built yet; the full one is for the
    merge request to `main`, which O opens, and merges when green, on the yes of H.
11. **Plans of several tasks (4b)**: the "order" job; it needs Speech (`arbitration` gate, orphans) and 4a. C4 is not needed yet as long
    as no revert is managed.
12. **Revert (6b)**, its second half: it takes back what 4b writes, the finished tasks and the plans that depend on them, and carries
    C4.
13. **OpenCode**, last. Built: `jorch delegate` hands a brief about a repository to it, from a terminal or a session, and prints its answer; a named
    conversation takes follow-ups, shows in a tab and opens in its interface. Code written by OpenCode for a repository is still to be framed.
    Nothing waits for it.
14. **Without a date**: the rest of the queue (5b) but for its cost and for the heavy commands of the agents (T7), which came before the
    plans of several tasks, and publication and MR (7), replaceable until then by the final act of the human and a written procedure.
15. **A go in writing**, right after items 6 and 7, whose files it changes, and before 6a-1: O announces the plans that are ready, H writes
    "yes", and O launches in the same turn; a go that H writes by themselves, by the name of the plan, counts too. Before it, each go took two
    turns of H, several times a day. See [the detail](#a-go-in-writing-in-detail).

With 5a built, "one run at a time", "multi-plan queue" and "prerequisites" that increments 2b, 3 and 4 leave out, in the table or in
their details, are there already, as far as 5a brings them.

The plans that this page names, one for each increment, are working documents: they are not published. The decisions of the human that
outlive a plan are in the [Decisions](model.md#decisions) of the model.

## Increment 1 in detail

### Scope

- One git target repository, one **local trunk** (default `dev`, configurable) checked out in no worktree, one local
  **registry** outside the repository (SQLite database written by T only, with an export command). One harness: Claude Code, in a
  tmux window, inside a systemd user scope; a machine without a systemd user manager is refused at launch. One run at a time (the
  queue has one entry).
- A small **project file** on the trunk names what T cannot guess: the command that prepares a checkout, the test command and its
  machine-readable result, which files are tests and which are not code.
- Input: **one `ready` size-S plan**, integrated on the trunk, with a DoD and **one** task (prompt, role, executable end criterion,
  scope), empty `requires`, `acceptance: no`, `publication: no`. Its **revision** is the fingerprint of the file on the trunk.
- Gates: `go` (bound to the revision, asked by O), `closure` and `arbitration` (on the second task failure only: withdraw the go
  and rewrite the size-S plan, or abandon), asked as closed questions in the session and recorded by T from the answer log; no
  other. `interactive` is kept from increment 1 on (any write of H that is not a gate answer).
- Orchestrator: one lease, one session named `MAIN` by default, started by H; dead holder or saturated session: H invalidates the
  lease and restarts the role through T (no automatic handover); the former session is closed and the notices go to the new one.
- Waiting: S and O learn of a decision, a send-back or a report by a `wait` command that they run in the background. T never types
  into a window. These are not the requests of increment 2: it reads the state, it carries no text between sessions except the
  reason of a send-back.
- Integration: local merge on the trunk up to `integrated`; the push stays an explicit git act of O, outside the tool. The
  move from `dev` to `main` (release merge request) stays the current procedure until increment 7.

### Full path

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H starts the orchestrator | H | sets the lease; refuses a second active lease |
| 2 | O asks the `go` gate on the plan (revision quoted); H answers | H | records the decided gate, bound to the revision; plan `no go → queued` |
| 3 | O launches | O (or H directly) | re-checks go, revision, profile, no holder; **reserves** (uniqueness of the registry), gives the attempt number, creates worktree and branch from the trunk, starts the harness, which runs only if its window can still claim the reservation; `launched → active`. Failed start: `closed`, reservation released, nothing left; at the ceiling of attempts, the go is withdrawn |
| 4 | S starts the task; a fresh typed agent runs it and commits | S | task `todo → running` |
| 5 | S asks for the task check | S | runs the criterion of the authorized revision on the commit, in a temporary checkout: `done` or `failed` (one result per commit; S declares a stop without commit, which counts as a failure); one retry with a fresh agent; on the second failure S asks the `arbitration` gate and reports `blocked`; once decided, O executes it and the slot comes back |
| 6 | Review by a fresh reviewer; S fixes if needed | S | after a fix, the criterion again on the new head, then a fresh review of that head |
| 7 | S asks for integration | S | exact candidate (expected trunk, reviewed head), clean worktree, review cited; prepares the merge commit and records it, runs the targeted tests on it (code without a test, or no test really run = refusal), moves the trunk if it is still the expected one: `integrated` with the range. After a crash: observes whether the recorded commit is on the trunk (A); commits made after the merge are a new request. A second call during the first is refused |
| 8 | S files the report | S | fixed format and evidence; refuses `done` without a `done` task, the DoD proven item by item, deviations filled in (or `none`) and an integration of this run whose head is still the branch head, in a clean worktree (D); pre-check `OK | ANOMALY`; plan `done` in the same act |
| 9 | O reads the `ANOMALY` reports (T acknowledges the `OK` ones); acknowledges or sends back | O | send-back: stale report, `reported → active`; once the plan is `done`, only the report is corrected |
| 10 | Closure | O if not interactive; H (`closure` gate) otherwise | attests current `done` report, plan `done`, no open gate, **nothing in flight**; stops the process groups, observes that they are gone, attests again and writes `closed` (the slot is free), then deletes the integrated worktree and branch |
| ↺ | The window dies at any time | T, then O | observed `interrupted`, never during a start; resume, by the same rule as a launch: reservation and new attempt number, old process groups stopped, same address, same worktree, uncommitted files kept |
| ✕ | Abandon | H | takes the rights away, stops the process groups, closes the session, which ends the run; keeps branch and worktree, withdraws the go; a new go queues the plan again |

At the context limit, S stops at a safe point (commit of the current task, or nothing) and reports `blocked`.

### Exit criteria

Criteria 1 to 11: tests in CI on a temporary git repository, with a scriptable fake harness and a fake process group. The real
adapters (Claude Code, tmux, systemd scope) are tested separately, by a host check run on a workstation and recorded:

1. **Nominal path** 1 → 10 scripted; final registry state compared with the expected one.
2. **Scenario A**: crash before and after the trunk moves, S asks again ⇒ one merge, same range; a commit made after the merge
   ⇒ checked, reviewed and merged in its turn, never lost under a `done`; the work already on the trunk through another commit ⇒
   block reported to O, no second merge; two simultaneous requests ⇒ one merge.
3. **Scenario B**: H and O launch the same plan at the same time (two processes) ⇒ one reservation, one worktree, one holder;
   if the winner fails before creation, the slot comes back and nothing is left; if it dies just after opening the window, the late
   window starts no harness; at the ceiling of attempts the go is withdrawn.
4. **Scenario D**: `done` on an empty branch, task still to do ⇒ refusal, S stays `active`, O cannot close; `done` without the
   evidence of a DoD item, without deviations filled in or with a commit that is not integrated ⇒ refusal.
5. **Red criterion**: negative criterion or declared stop without commit ⇒ `failed`, one retry, then the `arbitration` gate and
   `blocked`; red targeted tests, no test selected for code, none really run, unreadable result, dirty worktree ⇒ integration
   refused. A run that rewrites its own criterion or the project file is still judged by the authorized ones.
6. **Premature report**: a report before integration ⇒ refusal (variant of D).
7. **Resume**: window killed with uncommitted files ⇒ `interrupted`, resume with the same address and worktree, files intact, the
   old process, detached children included, can no longer write; an act with the old attempt number is refused; two simultaneous
   resumes ⇒ one harness; a resume whose harness never reports ⇒ `interrupted` again, files intact (F2 partly, F16).
8. **Closure**: a message asking to close closes nothing; a session that became interactive (a message typed during a turn or a
   free answer to a question included) closes only on H's `closure` gate, given on its last report; a crash at any point of a
   closure is finished by the next one; after a closure another plan can start; the return of a background agent, a message of
   another session and the start prompt do not make it interactive; an unknown origin forbids O to close; "nothing in flight"
   ignores other branches (F1, F17; F5 partial: the `talk` type comes with increment 2).
9. **Out of profile**: each case refused (several tasks, `requires`, acceptance, publication, second run, other type) ⇒ no
   worktree, no reservation.
10. **Guard**: a managed mutation targeting a checkout the session does not own ⇒ refused before HEAD changes (F18).
11. Failure-class coverage table published (increment 1: F1, F17, F18; partial: F2, F5, F14, F16).

Outside CI (recorded findings):

12. Core files and total line count published, at most **2,100 lines** (code and hooks, comments included, tests and
    documentation excluded; above it the size script warns and fails nothing, and only H moves the ceiling); this spec up to date
    for the increment.
13. **Real use**: one real size-S brief on jorch itself, with a local trunk `dev`, run by the released version, where H only gives
    the go (and the closure if interactive); trace in the registry.

### Tasks

The executable breakdown (files, prompts, criteria, parallel groups, code taken from earlier projects) is in the plan of the
increment.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T0 | Repository setup: CI, secret and private-content scans, compiler check, line budget | implement | — | CI green; each scan proven red on a planted case |
| T1 | Registry: SQLite state tables, event table, uniqueness, attempt number, versions, export | implement | — | two-process and refused-version tests green |
| T2 | Size-S plan and gates `go`, `arbitration`, `closure`: format, profile validation, revision, answers bound to the target | implement | T0, T1 | out-of-profile refusals tested |
| T3 | Launch: harness, window and process group; O lease, reservation, attempt ceiling, worktree ownership (Guard 1) | implement | T2, git part of T5 | scenario B and criterion 10 green |
| T4 | Task: start, criterion of the authorized revision, single retry, `arbitration` gate on the second failure | implement | T3 | red criterion green |
| T5 | Local integration: checkout at a commit, prepared merge, test evidence, landing, observation | implement | T0, T1; then T3 | scenario A green |
| T6 | Report (DoD, deviations), pre-check, acknowledgement, send-back, `wait`, `done` | implement | T4, T5 | scenario D and premature report green |
| T7 | Closure, `interactive`, abandon, resume, on observations only | implement | T6 | criteria 7 and 8 green |
| T8 | Commands and session sheets, getting-started guide for the increment | edit | T7 | `magcc check` at zero drift; guide followed on a dry run |
| T9 | End-to-end scenarios and coverage table | test | T7 | criteria 1–11 green in CI |
| T10 | Fresh review, core size, release notes (no tag) | review | T8, T9 | review with no open critical finding; criterion 12 recorded |
| T11 | Real use after the release (final act by H): one real size-S brief on jorch run by O with the released version | orchestrator | T10 and release | criterion 13: trace in the registry |

**If the increment slips**, cut in this order, each cut recorded here: the public release (the version stays private);
the `arbitration` gate (a second failure becomes a `blocked` report); the restart of the orchestrator role by the tool (a written
procedure). Never cut: resume after a crash, the prepared merge, attested closure.

## Increment 2 in detail

### Two versions

The increment is delivered in two released versions. Each is usable alone and has its own exit criteria.

| Version | What daily use gains | What stays with the previous tooling until the next one |
| --- | --- | --- |
| **2a** Speech | The human opens a talk or a framing with one command, answers any choice in the session, and finds every decision again; no session is deaf or silent without a signal | requests between agents, instructions for several sessions |
| **2b** Requests | A question from one agent to another stays open until answered; "nothing starts tonight" is said once and enforced; ideas are captured | — |

2a comes first because 2b is delivered by its mechanism (pending items, `wait`). Increment 3 comes after both, and tests a handover with
open requests (scenario C).

### Scope

- Same frame as increment 1: one repository, one local trunk, one harness. Version 2a has **one run at a time**; 2b is built after
  5a, so several runs live at once. Talks and framings live beside the runs and take no slot.
- **Sessions.** `talk` and `framing`, started directly by H, or by O on a decided `go` gate whose target is the stated need. Each
  owns a worktree and a branch. A framing lands only files that the project file declares to be documents (a list of its own, apart
  from the files that need no test), never the rules that every session reads (`CLAUDE.md`), and never a plan that is queued, running
  or done or that a live run carries: a framing lands its plan, a change of code or of those rules is a plan.
- **Gates.** Added: `arbitration` with options written by S, `go` for a framing or a talk, `closure` of any session (2a);
  `instruction` (2b). `green-light`, `acceptance` and `publication` are still refused.
- **Decisions.** A free sentence of H is recorded by S with its target and the exact words, which T finds again in what the harness
  recorded as human. An `arbitration` that H has already answered as a question, for the same target, subject and revision, is
  answered by the log, not asked again. A sentence recorded by S never has this effect: it is shown with the question, which is
  asked. A `go` and a `closure` can always be asked again.
- **Delivery.** One table of items per recipient. Everything that a session must learn goes through it: decided gate, send-back,
  signal, then request, answer and instruction.
- A request between two live runs is allowed and tested here.
- **Refused**, without leftovers: multi-plan queue and prerequisites in 2a (built by increment 5), handover, anything landed by a
  talk, code or rules landed by a framing, an instruction that authorizes.

### Delays

Published constants, compared with times kept in the registry, tested just before and at the deadline.

| Delay | Value | Reason |
| --- | --- | --- |
| Deadline of a request | 60 minutes | An addressee that is reachable answers within seconds; what can hold it back longest is one reserved act, and the longest reservation (an integration) is 60 minutes. Beyond, something is wrong. |
| Second delivery of an item; signal of an item never delivered | 10 minutes | Counted once: from the end of the turn that received the item, or from its creation (or the end of the turn running then) if nothing delivered it. Neither happens to a delivered item while a turn runs, however long. A session that has read an item acts in the same turn (20 seconds at most in the trials), and a live `wait` delivers within a second: 10 minutes without either is a failure, not a slow agent. |
| Signal of an idle session without a `wait` | 10 minutes | From the moment T first sees it so. A `wait` that ends to wake its session is replaced in less than a second (0.1 and 0.4 seconds in the trials). |
| Signal of an item delivered and still pending | 20 minutes | Two deliveries, each with its 10 minutes: never less than 10 after the second, or after the last sign of a session that did not take it. For a session at rest it comes before the deadline of a request, so O can act in time. |
| Silence (no turn, no command) of an `active` session other than `MAIN`; turn whose end was never recorded; gate not answered | 2 hours | Twice the longest reserved act. Neither closes anything: one line for O, or at the top of the status for H. |

### Full path

| # | Version | Act | Decides | T checks and writes |
| --- | --- | --- | --- | --- |
| 1 | 2a | H opens a talk, or a framing from a need in one sentence; or O asks the `go` of that need and starts it | H | reserves, creates worktree and branch from the trunk, starts the harness by the one rule of increment 1; a failed start leaves nothing; the `go` of a need is used once, and a later one on the same need, or H, takes it back |
| 2 | 2a | S works; items reach it at work, at the end of a turn and when idle | T | marks each item with the attempt; second delivery, then signal, at the published delays |
| 3 | 2a | S asks an `arbitration` gate with two to four options, recommendation first | S | target and revision named; refused with the known answer when H has already answered the same question; a sentence recorded on it is shown with it |
| 4 | 2a | H answers, or decides in a free sentence that S records | H | the answer comes from the human and not from a hook; the words quoted are found in a human entry of the conversation |
| 5 | 2a | No answer | S | asked again once at the next turn, then listed for H |
| 6 | 2a | A framing lands its `ready` plan | S | fresh review cited, documents only, prepared merge as in increment 1; the plan can be read on the trunk |
| 7 | 2a | Report, then the `closure` gate | H | the agreement holds for this report only; O executes; T closes only what is landed and clean, otherwise keeps worktree and branch and says so |
| 8 | 2a | H reopens a closed session | H | same address, report stale, branch recreated from its merge or its base, no right on a plan restored; what becomes of the session later changes no plan |
| 9 | 2b | S or O sends a request | S, O | sender identified, addressee reachable, no secret, deadline set |
| 10 | 2b | The addressee answers by quoting the id; the sender acknowledges | S, O | a changed revision or a closed addressee makes the request `lapsed`; past its deadline it stays `open` and is signalled |
| 11 | 2b | S or O attaches a note to a plan | S, O | given to the run at start, resume and next command |
| 12 | 2b | H restricts work in several sessions; later H lifts it | H | `instruction` gate; checked in the transaction of each act it blocks; acknowledged by each session in the scope |
| 13 | 2b | H or S captures an idea | H, S | one file added on the trunk, by one commit, without any checkout |

### Exit criteria

Criteria 1 to 16 are tests in CI with the fake harness, as in increment 1. Version **2a**:

1. **Delivery**: an item created while the session works, is idle, is stopped, or has just been compacted or cleared reaches it;
   an item marked by an old attempt is delivered again; second delivery and both signals tested just before and at their deadline;
   an item is delivered a third time to the same attempt and conversation only when its wait ends by itself, once a day, and to the
   orchestrator, once it is signalled, at each silence delay (since 24 December 2026); neither a delivery again nor a signal while a turn
   runs, even one that starts between the mark and the delivery; a harness killed during a turn, or a turn whose end was lost, does
   not stop the signals; a cause is signalled once, even acknowledged (scenarios J, K and L; I for the items of 2a).
2. **Talk and framing** (F11): a stated need is enough; each refusal and each failed start leaves no worktree, no branch and no
   reservation; a talk lives beside a run and changes neither its slot nor its closure; it is resumed and abandoned like a run.
3. **Gates**: an `arbitration` with its own options is decided, lapses with its target, and is refused after that; an answer given
   by a hook of the harness decides nothing; an unanswered gate is asked again once, then signalled at 2 hours. The `go` of a need
   starts one session; "Not now" to a later one, or its withdrawal by H, leaves it without effect; it outlives a change of `MAIN`.
4. **Free decisions** (F13, partial): recorded with target, exact words and their time; refused when the words are not in a human
   entry, or without a target; a "yes" said about something else and recorded on a subject does not prevent the question on that
   subject, which shows it. The question that H has answered is refused with the answer on the same revision; on another it is asked.
5. **Landing of a framing**: a `ready` plan lands and a `go` can be asked for it; a range with one file that is not a document (a test
   or a script that needs no test included), with a `CLAUDE.md`, or with the plan of a live run, go withdrawn or not, is refused; a
   `done` report is refused while the plan it landed is not readable on the trunk.
6. **Closure** (F1, F5): neither a report, a send-back nor any act of O closes a talk or a framing without the `closure` gate of H;
   words written after it, a new report or a reopening cancel it; unlanded commits keep worktree and branch, named in the answer.
7. **Reopening** (F2): one window, same address, able to act; the old attempt can no longer act; an act that comes from a
   conversation resumed by hand is refused and names the command that reopens it. A reopened run reports and closes like a talk;
   while another session carries its plan, neither its failed start, its closure nor its abandon changes that plan or its go.
8. **Signals** (F3, first half): an `active` session without a turn, the turn of a run ended by the human or by an error of the
   harness, and a session that waits for a permission or a free answer all show in the status, with the time since when; O gets the
   first two. An idle session whose `wait` was killed is signalled after 10 minutes; a normal wake-up, even after hours of rest,
   never.
9. **Status**: the machine-readable status gives stored and observed states; every gate, task step, integration, report and
   closure has its time; the published lists of event and item names equal those the code writes.
10. **Upgrade**: a registry of increment 1 with closed runs is upgraded without losing a row; refused while a run is live; an
    orchestrator started before the upgrade is refused until H replaces it.

Version **2b**:

11. **Requests** (F3 and F6 full, scenario I full): open until answered, whatever was delivered; answer given while the sender works
    reaches it; revision changed or addressee closed ⇒ `lapsed`, sender told; overdue ⇒ signalled to O, or to H for O.
12. **Nothing pending at the end** (scenario N): `done` refused with an item to acknowledge or an open `question`; the answer to an
    `act` outlives the run and goes to `MAIN`.
13. **No authority in a text** (F5, F12): with any request, answer, note or instruction present, T accepts no act that it refuses
    without it; tested by replaying the refusals of increment 1.
14. **Instructions** (scenario M): the table `blocks` × act is tested cell by cell, claim and landing included; H is reminded, never
    blocked; `MAIN` can always start; lifting restores nothing else; the end is signalled to those it refused; `push` is
    declared not enforced.
15. **No secret in a text** (Guard 2): a planted secret of each known form is refused in every kind of text, and the refusal does not
    repeat it.
16. **Ideas and notes**: an idea lands during a run without breaking its integration; a note reaches the next run of its plan, wakes
    nobody and holds no closure.

Outside CI, for **each** version (recorded findings):

17. **Coverage table** published. 2a: F11 full; F2, F3, F5, F6 and F13 partial. 2b: F2, F3, F5, F6 and F12 full too.
18. **Host check** on a workstation, with the real harness: `wait` armed from the start, an idle session woken, a request sent during
    a resume, a compaction and a cleared conversation, a killed `wait` signalled, a registry error survived, no
    automatic turn without an item but one a day, no answer of a hook taken for the human; replayed on the released version.
19. **Size**: core files and total published, under the ceiling set by H (2b built after increment 3: the size at that time + 700
    lines).
20. **Real use.** 2a: one real talk, and one real framing whose plan is then run by jorch. 2b: one real request between `MAIN` and a
    run, and one real instruction given then lifted.

### Tasks

The executable breakdown is in the plan of the increment.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T1 | 2a | Registry: second schema, times, published names | implement | increment 1 | criterion 10 |
| T2 | 2a | Delivery: items, `wait`, hooks, signals | implement | T1 | criterion 1 |
| T3 | 2a | Gates with free options, free decisions, known decisions | implement | T2 | criteria 3 and 4 |
| T4 | 2a | Talk and framing: start, resume, abandon | implement | T3 | criterion 2 |
| T5 | 2a | Landing of a framing, report of a talk or a framing | implement | T4 | criterion 5 |
| T6 | 2a | Closure, reopening, silence, status | implement | T5 | criteria 6 to 9 |
| T7 | 2a | End-to-end scenarios, host check, coverage | test | T6 | criteria 1 to 10, 17, 18 |
| T8 | 2a | Session sheets and guide | edit | T6 | guide followed on a dry run |
| T9 | 2a | Fresh review, release notes | review | T7, T8 | no open critical finding; criterion 19 |
| T10 | 2b | Requests and notes | implement | T9 | criteria 11, 12 and the notes of 16 |
| T11 | 2b | Instructions | implement | T10 | criterion 14 |
| T12 | 2b | Secrets in texts, ideas | implement | T11 | criterion 15 and the ideas of 16 |
| T13 | 2b | Scenarios, sheets, fresh review, release notes | test, edit, review | T12 | criteria 11 to 19 |

**If the increment slips**, cut in this order, each cut recorded here: version 2b as a whole moves after increment 3; then, inside
2b, ideas, then notes; inside 2a, the command that shows a window, then the refusal that names the reopening after a
resume by hand (F2 stays partial). Never cut: second delivery and signals, the human origin of a decision, the `closure` gate of a
talk, an instruction that only refuses.

## Increment 3 in detail

### Scope

- Same frame as versions 2a, 5a and 2b, which it follows: one repository, one local trunk, one harness, several runs at once. What 2b
  and 5a added (requests, instructions, notes, slots) is carried over or left as its plan says.
- **Who is relieved.** The orchestrator, and a `run` that is `active` with a go. Not a talk nor a framing: T signals the threshold to
  them too, they report where they stand, and H opens another one.
- **When.** T reads the context size and leaves the session an item at 200,000 tokens, then at every 50,000 above. The session
  chooses the moment. H may ask for a handover earlier, by words in the window: it is an act of the session, not a gate.
- **How.** One command of the outgoing session, `jorch handover --note <file>`; one of the incoming session, `jorch takeover`, its
  first act. Between the two, the outgoing session keeps every right and the incoming one has none.
- **Refused**, without leftovers: a note that is empty or that looks like a secret; a handover of a session that is not `active`, that
  holds neither the lease nor a live run, whose task check or integration is under way, or whose `arbitration` is decided and not
  carried out; the handover of a run under an instruction that blocks launches; a second handover of a session that has one open (`MAIN`
  and each run may have theirs); reopening or resuming a session that has been relieved, or the incoming one of a handover given up.

### The note

At most **40 lines and 4,000 characters** (beyond, a warning), kept in the registry with the handover. It holds only what the registry does
not know:

| In the note | Not in the note, because T shows it at the transfer |
| --- | --- |
| what the session meant to do next, and why | sessions, their states, their reports |
| leads and doubts: what looked wrong, what was tried and did not work | plans, queue, go, attempts |
| for a run, what is half done in the files, and the approach chosen | task, failures, commits, files not committed |
| a date or an outside fact to remember | gates open, decided, to ask again; items pending |
| | what the human decided: it is recorded (`jorch decide`) before the handover, never told again in a note |

Three checks, from the strongest to the weakest:

1. **A note decides nothing.** No act of T reads it. A plan that the note calls `queued` and whose go was withdrawn is not launched.
2. **The state comes first.** `jorch takeover` prints the state, read in the registry at that moment, then the note, under a title
   that says which session wrote it and when.
3. **A line that gives a state is pointed out**: a line that names an object of the registry (address, gate, request, instruction, plan,
   branch, commit) together with a word of a closed list of states. All such lines are quoted at once, to the session that writes the
   note and above the note when it is read. The name alone is not: "S5 found the parser slow" is a lead, "S5 is closed" is a state. T
   cannot see every sentence, and does not claim to. It is a warning, not a refusal: no work is lost by it, since a note decides nothing.

### Who decides

| Act | T alone | S | H |
| --- | --- | --- | --- |
| Signal the threshold | yes | acknowledges it, or hands over | sees the size in the status, and a signal that stays ignored |
| Start the handover | never | the outgoing session, at its moment | may ask for it by words |
| Transfer | yes, once the incoming session confirms and the outgoing one is at rest | the incoming one confirms | — |
| Give up | yes, at the deadline or when the incoming session is lost | — | — |
| Ask again a gate that lapsed | lists it | the incoming session asks: a run at once, the orchestrator once the human writes in its window | answers, in the new window |
| Close the outgoing **orchestrator** | never | the new holder asks the `closure` gate once the human writes in its window, and executes | **decides**, there or by the command |
| Close the outgoing session of a **run** | yes, at the transfer | — | — |
| Restore a dead orchestrator | — | — | one command, `jorch resume` |

No handover waits for the human. A question that shows holds the turn of the session that asks it, so the new orchestrator asks
nothing while nobody is there, neither a gate that lapsed nor the closure of the former one: it would read no report until the
answer. It asks when the human first writes in its window. Until then the status shows the former one, with the command that closes
it. A run asks its lapsed gates at once, since it cannot go on without them. *H has revised the part about the former orchestrator on 24
December 2026 (R1): see [Closing and ideas](#closing-and-ideas-in-detail). This section says what increment 3 built.*

### Delays

| Delay | Value | Reason |
| --- | --- | --- |
| Deadline of a handover, from its command to the transfer | 10 minutes | In the trial, an incoming session took over in 2 seconds once the outgoing one was at rest. A start may last 2 minutes and the last turn of the outgoing session a few more. Beyond, something is wrong, and giving up costs one start: the outgoing session has kept the job. Once every check has passed and T begins to stop the former session of a run, the deadline is moved one minute away. |

### Full path

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | The context reaches the threshold | T | one item for the session, one more at every 50,000 tokens above; pending, it is signalled like any item |
| 2 | S ends its step, records the decisions of the human said freely, waits for its agents, writes the note | S | — |
| 3 | S runs `jorch handover --note <file>`, then ends its turn | S | checks the profile, reads the note and warns; records the handover; the lease becomes `handing-over`; starts the incoming session by the one rule of every start, in the folder of the outgoing one; a failed start leaves nothing |
| 4 | The incoming session runs `jorch takeover` | S | any other act of it is refused; waits until the outgoing session is at rest |
| 5 | Transfer | T | run: checks everything, then stops the processes of the outgoing session; then one transaction: lease, or run and worktree; items, `interactive`, gates that lapse; the outgoing session is `relieved`, and `closed` for a run |
| 6 | The incoming session reads the state, then the note, and goes on | S | prints the state read at that moment, what the human decided there, the gates to ask again, the files not committed, whether the human wrote after the note, the items, the note |
| 7 | The human writes in the new window; the new orchestrator asks whether to close the former one | H | `closure` gate whose target is the former one; "Keep it open" or no answer changes nothing, and `jorch close <address>` stays possible |
| ↺ | The incoming session fails before the transfer | T | given up: the incoming session is stopped and closed, the outgoing one is told why and keeps the job |
| ↺ | The holder dies, handover or not | H for the orchestrator, O for a run | `jorch resume`: same address, same conversation; a relieved session is never resumed |

### Hard cases

Each has one rule and one test, named by its criterion.

| Case | Rule | Criterion |
| --- | --- | --- |
| The holder dies in the middle of the handover | Dead, it is at rest, whatever it had in the background: its note is already recorded, the transfer goes on. If the incoming one is dead too, the handover is given up at the deadline by whoever still lives, the death is signalled as usual, and the outgoing one is resumed. | 4 |
| The holder is stuck in its turn | No transfer over a turn that runs. Given up at the deadline; H replaces or abandons the stuck session, as before. | 4 |
| Two orchestrators for a moment | Two windows, one lease. Before the transfer the incoming one can only confirm; after it the outgoing one can do nothing. | 5 |
| Gates open at the transfer | They lapse, and T does not have them asked again by the outgoing session meanwhile; `takeover` prints each question with its options, and the new session asks again those that still matter: a run at once, the orchestrator when the human writes there (a go is announced again at once since [the go in writing](#a-go-in-writing-in-detail)). A dialog that shows is a turn that runs: the transfer waits for its answer. | 6 |
| Items and requests pending | Items of the role or of the session go to the new holder with their marks erased, so they are delivered again. Requests of `MAIN` are addressed to the role; those of a run take the new address, in both directions, in the act of the transfer. | 7 |
| An instruction in force | An acknowledgement is of one session: the new one is given it and acknowledges it. A relieved session owes nothing, and nobody is told that it is late. | 7 |
| Agreement given to the former holder | An answer to a gate is in the registry: the new holder is shown it and carries it out. One exception: what becomes of a run that failed twice, decided before the transfer, gives the handover up, and `MAIN` carries it out on the outgoing session. Words not recorded give nothing: T says that the human wrote after the note, and the gate is asked again. | 6 |
| Agent or background command still alive | Orchestrator: allowed, since every act goes through T, which refuses it. Run: the transfer waits; at the deadline, given up, and the item names what still runs. | 8 |
| Run relieved in the middle of its task, files not committed | Same worktree, same branch, files untouched, no failure counted, no attempt of the go used. The processes of the former session are gone before the new one gets the right to write. | 8 |
| The incoming session fails to start, or its agent never acts | Given up: nothing is left of it, the outgoing session is woken with the reason. After a second failure in a row, H is told too. | 9 |

### Exit criteria

Criteria 1 to 13 are tests in CI with the fake harness, as in the former increments:

1. **Threshold**: an item at 200,000 tokens and none at one token less; one more at 250,000; acknowledged, none before the next
   step; ignored, signalled to O, or to H for O; the size falls after a compaction, is read again, and a new climb to 200,000 gives
   an item; unreadable, it is `unknown` in the status and signals nothing; subagents do not count.
2. **Orchestrator, nominal path** 1 → 7 scripted, with two runs alive all along: they report to the new holder, which closes them.
   They were neither stopped nor told.
3. **Run, nominal path** 1 → 6 scripted: the incoming session ends the task, integrates and reports; the report counts the merges of
   both sessions; the plan is `done`; the go has used one attempt, and the run one slot all along.
4. **Interruptions** (scenarios C and P): `handover` killed before the start, after the reservation, after the start; `takeover`
   killed before the stop, between the stop and the transaction, after it; the outgoing session, the incoming one, then both, killed
   at each of these points ⇒ one holder, always the outgoing one before the transfer and the incoming one after it, and one command
   that goes on from there. A stuck turn ⇒ given up at the deadline, at one second less not yet. Both sessions of a run dead ⇒ `MAIN`
   is told, by its own `wait`, once the deadline has passed. A go withdrawn while `takeover` waits ⇒ the outgoing session is not stopped.
5. **One holder**: at each step of the path, every act of the published list is tried by both sessions ⇒ never accepted from both,
   except what gives no right: the claim of a start, the events of the hooks and `wait`. The registry refuses two leases held, whatever
   their states. `MAIN` and a run hand over at the same time ⇒ two transfers.
   An outgoing session killed and resumed by hand after the transfer is refused. Two handovers at once ⇒ one.
6. **Gates** (scenario O): a `go` answered before the transfer is launched by the new holder; the same question left open lapses, is
   printed and asked again; answered afterwards in the old window, it decides nothing; words written in the old window after the note
   are signalled; an `arbitration` of the second failure, decided and not carried out, refuses the handover, and gives up one that is
   open; a choice made in the outgoing session, before or after the note, is shown to the new one.
7. **Items**: a report, a decided gate and a signal, delivered or not to the outgoing holder, reach the new one; an acknowledged item
   does not; an item that arrives during the handover is not lost; the item of the threshold does not follow. A request open in each
   direction stays open and is answered by the new holder. An instruction acknowledged by the outgoing session is given to the new
   one; the outgoing one is never signalled for it.
8. **Run in full task**: files modified, untracked and staged are identical, byte for byte, after the transfer; the state of the task
   and its failures too; a detached child of the former session writes nothing after it; a background task that goes on ⇒ no transfer;
   a run where the human wrote stays `interactive`, and so does one where nobody can tell.
9. **Failed start** (scenario Q): no window, a harness that exits, one that never reports, an agent that never confirms ⇒ incoming
   session closed, also when the giving up is killed at any point, never resumed, no process, no worktree touched, outgoing session
   told once and still able to act; a second failure in a row ⇒ an item for H.
10. **Note** (F9): each limit just before and at it; a line with a state quoted to both sessions, a line with only a name not; one that
    looks like a secret refused; a note that says that a plan is `queued` launches nothing once its go is withdrawn; the state printed is
    the one of the transfer, not of the command.
11. **Closing** (F4): a yes given to a holder relieved since is carried out by the next one; the outgoing orchestrator stays open
    and visible after the transfer, after a resume and after a second handover; `close` by the new holder without the gate is
    refused; "Keep it open" closes nothing; the closure stops only its own processes.
12. **Dead holder**: `resume` of a dead orchestrator gives the same address, the same conversation and its pending items; refused from a
    session, on a live holder and on a relieved one; two at once ⇒ one harness.
13. **Out of profile and upgrade**: every refusal of the scope leaves no session, no window and no handover; a registry of the former
    version is upgraded without losing a row.

Outside CI (recorded findings):

14. **Coverage table** published: F4, F9 and scenario C full.
15. **Host check** on a workstation, with the real harness: a handover of an orchestrator and one of a run with files not committed; the
    former orchestrator wakes for nothing once relieved and refuses to act; a pane opened beside the window of a run survives its
    stop; the size read is the one the harness shows. Replayed on the released version.
16. **Size**: core files and total published, under the ceiling set by H (the size when the increment starts + 450 lines; + 350 if the
    handover of a run is cut).
17. **Real use**: one real handover of `MAIN`, at the signal of T, with a run alive; then the former one closed at the word of H. A real
    handover of a run is recorded when one occurs.

### Tasks

The executable breakdown is in the plan of the increment.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | Registry: next schema, context size, signal of the threshold | implement | versions 2a, 5a and 2b | criterion 1, and the upgrade of 13 |
| T2 | Handover of the orchestrator: note, start, transfer | implement | T1 | criteria 2 (steps 1 to 6), 7 and 10; 6 and 13 for the orchestrator |
| T3 | Failures: giving up, dead holder, one holder | implement | T2 | criteria 4, 5, 9 and 12 for the orchestrator |
| T4 | Closing the former orchestrator | implement | T3 | criterion 11, step 7 of criterion 2 |
| T5 | Handover of a run | implement | T4 | criteria 3 and 8; 4, 5, 6 and 13 for a run |
| T6 | End-to-end scenarios, host check, coverage | test | T5 | criteria 1 to 15 |
| T7 | Session sheets and guide | edit | T5 | guide followed on a dry run |
| T8 | Fresh review, release notes | review | T6, T7 | no open critical finding; criterion 16 |
| T9 | Real use after the release (final act by H) | orchestrator | T8 and release | criterion 17 |

**If the increment slips**, cut in this order, each cut recorded here: the handover of a run (T5) leaves this increment and waits
for a real need (the plans of several tasks of increment 4 do without it, each task having a session of its own); until then the item of the threshold tells a run to report `blocked`, as today;
then the repeated signals above the threshold; then the warning on states in the note. Never cut: the
outgoing session that keeps the job until the transfer, the confirmation by the incoming agent, the gates asked again, the closing
of the former orchestrator by H, the resume of a dead orchestrator.

## Increment 4 in detail

### Two versions

| Version | What daily use gains | What stays as before until the next one |
| --- | --- | --- |
| **4a** Acceptance | A plan may ask that the human tries the result before it is merged. The session says what to try, asks, corrects on a no, and merges on a yes | plans of one task |
| **4b** Several tasks | One plan carries a whole piece of work: one go, tasks one after the other, each in a session of its own and merged by itself; a plan stopped or rewritten goes on where it was. An epic shows several plans at once | - |

4a comes first because daily use misses it most, and because it is small: one task, no change of the registry, nothing of 4b. 4b comes
after 6a and needs 4a: the run of the last task asks the acceptance. What H has decided is listed in its plan, and the
[Decisions](model.md#decisions) of the model hold what outlives it; the rest of the rules below was proposed in that plan, and accepted
with it.

### Scope of 4a

- **`acceptance: yes`** in the header of a plan of one task. Without it, nothing changes.
- **Asked by the run**, `jorch gate ask acceptance --file <what to try>`, once its head is checked green and reviewed. The question
  names the plan, the session and the commit, says that nothing is merged yet, then gives the text of the session: what to start, where
  to look.
- **Yes**: the run asks for its integration as usual. **No**: nothing is merged. H says what is missing in the window, the run
  corrects, has the new head checked and reviewed, and asks again. That counts as no failure of the task.
- **One commit, the last word.** A yes holds for the commit that H has tried. The last question about it counts, so a no takes a yes
  back, also during the tests of the merge; a go withdrawn ends it too. When the session changes its work since, for a finding or to
  solve a conflict, `jorch integrate` is refused (`not-accepted`) until a new yes. What others land beside it changes nothing: T tests
  the merge.
- **The slot.** The run keeps it while it waits, as any live run does: its session and its worktree are in use, and it corrects at once
  after a no. Nothing else waits, but the plans that require this one.
- **Refused**, without leftovers: the question for a plan that does not ask for it (`no-acceptance`), for a head not checked, or with
  files not committed (`not-checked`), and for a commit already merged (`already-merged`). Still refused: plans of several tasks,
  publication.

### Full path of 4a

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H gives the go of a plan that says `acceptance: yes`; O launches it | H, O | as for any plan |
| 2 | S has the task done, checked, reviewed, and its findings fixed | S | as before |
| 3 | S starts what H needs to try, in its worktree, and asks | S | plan `running`, head checked, worktree clean; the gate keeps the commit; an unanswered question about a former commit lapses |
| 4 | H tries the result, and answers in the window | H | `decided`, proven as any answer; unanswered, asked again once, then shown to H |
| 5 | Yes: S stops what it had started, and integrates | S | the yes of H to this very head, then everything that a merge needs |
| 6 | No: H says what is missing; S corrects, then 2 and 3 again | H, S | nothing is merged |
| 7 | Report, closure | S, O | as before. If H has written in the window, the closure gate too |

### Scope of 4b

- **A plan of several tasks**: `## Task 1: <title>`, `## Task 2: <title>`… in the [plan format](../plan-format.md), each with its role,
  scope, criterion and prompt, and `proves`, the items of the definition of done that it proves. Each item is named by at least one
  task. A plan of one task is written as today.
- **One go**, for the whole text. O launches each task in turn, as it launches a queued plan: at any hour, like a go given in advance.
- **One run for each task**: session, worktree, branch, check, review, merge, report, closure. The next one starts from the trunk that
  the former one has left, once that one is closed. Between two tasks the plan is `queued`, at the place of its go.
- **Finished** is one fact, kept with the run: work on the trunk, part of the definition of done proven. A task is known by its text.
- **`acceptance: yes`** is asked once, by the run of the last task left, before its merge: H tries the whole, since the other tasks are
  on the trunk that this worktree comes from. After a no, those stay there; what is missing is corrected by the last run, or by a task
  more.
- **Stopped or rewritten**: after a second failure, a go withdrawn or a new text, the finished tasks are kept, and the new go goes on.
  Its question lists each task, kept or to do, and the finished ones whose text is no longer there.
- **Between plans**: a prerequisite that no plan has, or a cycle, is named at the landing of a framing, in the question of the go and
  in the status; the dependents of an abandoned plan are named to O, which asks H. A framing may land several plans at once.
- **Epic**: one file, its goal and its definition of done; its members are the plans that say `epic: <id>`. `jorch epic <id>` prints
  them in the order of their prerequisites, with their tasks finished and what each waits for. Once all are `done`, O asks H the
  `acceptance` of the whole.
- **Idea**: a `ready` plan that says `idea: <file>` makes that idea `framed`, by a reading: it leaves the list of the open ones.
- **Refused**, without leftovers: a list of tasks out of order, two tasks with the same text, an item proven by nobody, a second run of
  a plan (`run-live`, as before). Out: tasks side by side, a prerequisite on a task, publication, and the check of the prerequisites at
  the merge, which 6b adds with the first act that can undo a `done`.

### Full path of 4b

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | A framing lands one plan or several, and the epic that they name | S | documents only, as before; warnings: unknown prerequisite, cycle, unknown epic |
| 2 | O asks the go; the question lists the tasks | H | plan `queued`, all the attempts of the go |
| 3 | O launches the plan | O | reserves a run for the first task that is not finished; the first message of the session gives its number and its title |
| 4 | S does this task: check, review, merge | S | the criterion, scope and prompt of this task alone; at the merge, the tests of the earlier tasks are played too |
| 5 | S leaves what the next tasks must know as a note on the plan, and reports | S | the evidence of the items of this task; the task is finished; the attempts start again from zero |
| 6 | O closes the run | O | plan `queued`; `slot-free` names it, as any plan that can start |
| 7 | 3 to 6, up to the last task, which asks the acceptance when the plan says so | O, S, H | with the last report, plan `done`: its dependents can start |
| ↺ | A task fails twice, or H wants another text | H | the go is withdrawn, and the run closed; a framing lands the new text; a new go; 3 |
| 8 | All the members of an epic are `done` | T, then O | O asks H the `acceptance` of the epic |

### Hard cases

Each has one rule and one test, named by its criterion (4b unless it says 4a).

| Case | Rule | Criterion |
| --- | --- | --- |
| H does not answer the acceptance for two days | The run keeps its slot and its worktree; the question is in `status`, and signalled after 2 hours as any other. The plans of the other slots go on. H may raise the number of slots. | 4a: 3 |
| The trunk moves while H tries | The merge is prepared on the new trunk and tested there. A conflict: the session solves it, so its work has changed, and it asks again. | 4a: 2 |
| The go is withdrawn, while the question shows or after the yes | The question lapses, and the yes ends with the go: after a new go, the run asks again. So does a new run, even on the same commit, since it needs a new go. | 4a: 2, 4 |
| The run is handed over (increment 3) | While the question shows, the transfer waits, as for any gate. One left without an answer lapses, and the new session asks it again. A yes already given holds. | 4a: 4 |
| H says yes, then has a doubt | The session asks again about the same commit, and the last question counts. Or H withdraws the go. | 4a: 2 |
| H tries, and the trial leaves files in the worktree | `integrate` names them (`dirty-worktree`), as today: the session removes them, or commits what belongs to the work, which is then a new head. | 4a: 2 |
| H writes in the window what is missing | The run becomes `interactive`: it also asks its closure. One question more, by the rule that protects what H writes. | 4a: 4 |
| A task fails twice, others are finished | The `arbitration` gate as today, about this task. The plan stops there; the finished ones stay on the trunk; other plans go on. | 7 |
| A finished task is changed in the new text | It is done again, on the trunk as it is; the question of the go says so before. Moved, renumbered or given another title, it is kept. | 8 |
| A task gets a former text back, after another version of it was finished | It counts as finished. The question of the go names what was finished since and is no longer in the text, and says to check: H who wants the task done again changes its text. | 8 |
| A task is merged, but its run is abandoned before its report | It is not finished. `status` says that it is merged and that a resume is enough to file the report; the question of the next go names the merge. The new run completes the work, or a new text drops what is already there. | 9 |
| The merge of a finished task was undone by hand, or by another plan | Until 6b, T does not see it, and the task still counts as finished. H, who has undone it, changes its text to have it done again. | 8 |
| The new text drops the tasks left | The question says that nothing is left to run, and, for a plan that asks the acceptance, that nobody has tried the whole and that this go ends the plan without it; the go makes the plan `done`, and frees its dependents. | 8 |
| H refuses the result of the last task, and the earlier ones are on the trunk | They stay there. The last run corrects; what goes beyond its task is a new text, with a task more. Given up, H abandons the plan (`jorch abandon --plan <plan>`), its dependents are orphans, and taking out what is on the trunk is a new plan, then the revert of 6b. A plan that must not be shared before the yes is written as one task. | 7, 10 |
| A later task breaks what an earlier one has proven | Seen when a test shows it: the merge plays the tests that the earlier tasks brought or named, however old. A criterion that is no test is not played again: the last task names the whole suite when it is short enough. | 6 |
| The go is withdrawn between the report of a task and its closure | The task stays finished, the run is closed as usual, the plan waits for a go. | 9 |
| The window of a finished task cannot be closed, and H abandons it | The abandon takes away nothing: the task is finished, the plan goes on with the next one. | 9 |
| Human words in the window of one task | Its closure needs H, so the next task waits for that answer. Same rule as today; `status` says it. | 9 |
| jorch is upgraded in the middle of a plan | Between two tasks this plan has no live run: once those of the other plans are over too, the upgrade is accepted, and the plan goes on. | 13 |
| Two plans require each other | Neither can start, nothing is lost: both are named, with the whole cycle. | 10 |
| A prerequisite is abandoned | O is told, as since 5a; it asks H whether to drop the prerequisite by a new text or to abandon the dependent, which `jorch abandon --plan <plan>` does for a plan without a run. | 10 |
| Two framings add a plan to the same epic | Two files, no shared write, two members. | 11 |
| A plan joins an epic already accepted | The epic is unfinished again: the acceptance was given for the members of that day. | 11 |

### Exit criteria

Criteria 1 to 13 are tests in CI with the fake harness, as in the former increments. Version **4a**:

1. **Nominal path** 1 → 7 scripted: before the yes, `integrate` refused with `not-accepted` and the trunk unmoved; after it, one merge,
   whose evidence names the gate; plan `done`, nothing left. A plan with `acceptance: no` gives the same registry as before.
2. **One commit, the last word**: a yes, then a no on the same commit ⇒ refused; the no, or the go withdrawn and given again, during
   the tests of the merge ⇒ nothing lands; no, a fix, checked and reviewed ⇒ still refused, until a yes on the new head; a commit after
   a yes ⇒ refused; a conflict solved ⇒ refused; another work landed without a conflict ⇒ merged without a new question; head not
   checked, files not committed, or a plan without acceptance ⇒ question refused; a new question ⇒ the unanswered one about a former
   commit `lapsed`.
3. **Unanswered**: asked again once, signalled at 2 hours and not before, in `status` with its session; the run still holds its slot,
   and another plan runs in the next one; its dependents refused with `prerequisite`.
4. **Origin and life** (scenario F, the part of the acceptance): an answer by a hook decides nothing; the go withdrawn while the
   question shows ⇒ `lapsed`, nothing merged; withdrawn after a yes and given again ⇒ refused until a new yes; a yes, then an abandon
   and a new run on the same commit ⇒ the same; a yes, then a resume, or a handover if increment 3 brings the one of a run ⇒ merged
   without a new question; words of H in the window ⇒ the closure gate too.

Version **4b**:

5. **Nominal path** 1 → 7 scripted: a plan of three tasks and `acceptance: yes`, a plan that requires it ⇒ one go, three sessions,
   three merges, one acceptance, asked by the third; the dependent refused until the end, then started. With one slot and a second plan
   whose go is later, all the tasks of the first go first; with two, both go on side by side.
6. **One task at a time**: a run is judged by the criterion, scope and items of its own task ⇒ the evidence of another task refused, a
   file in the scope of another task named; launch refused while the run of the former task is not closed; two launches at once ⇒ one
   run; a later task that turns red a test of an earlier one, merged before its worktree was made ⇒ `tests-red`, trunk unmoved.
7. **Second failure**: at task 2 of 3 ⇒ `arbitration`, plan `no go`, merge of task 1 on the trunk; the same text with a new go ⇒ task 2
   again; each task has all the attempts of the go, and the ceiling reached on one withdraws it. The acceptance refused at the last
   task, the run then abandoned ⇒ the earlier merges still on the trunk, the plan not `done`.
8. **Rewritten** (scenario E): text changed between two tasks ⇒ launch refused; new go ⇒ finished tasks kept when moved, renumbered or
   retitled, done again when their role, scope, criterion, prompt or an item changes, which the question says; a task inserted before
   the finished ones is done first; the tasks left dropped ⇒ plan `done` at the go, its dependents named, and the question says that
   nobody has tried the whole when the plan asks the acceptance; a former text back after another version was finished ⇒ kept, and the
   question names the other one; a finished task whose merge was undone by hand ⇒ still kept, done again once its text has changed.
9. **End of a task**: go withdrawn after its report ⇒ still finished, closed by O; abandoned after its report ⇒ plan `queued`; report
   sent back and corrected ⇒ nothing done twice; run interactive ⇒ next task not started before the closure; killed after its report ⇒
   closed or resumed, without using an attempt; abandoned after its merge and before its report ⇒ not finished, `status` having said
   that a resume was enough, the merge named by the question of the next go.
10. **Between plans** (F7 full, scenario H): cycle of two, of three, on itself; id that no plan has; prerequisite abandoned ⇒ each
    named at the landing, in the question of the go and in `status`, never refused there; a launch refused; O told of the abandoned
    one, once; `jorch abandon --plan <plan>` refused to a session, to a plan `done` or with a live run, and accepted from H otherwise.
11. **Epic** (F8): two framings at once ⇒ two members, no conflict; the view follows the trunk and the registry, without a file
    written; finished only when all members are `done` and accepted; a new member ⇒ unfinished; a no ⇒ nothing undone; no launch and no
    merge reads it.
12. **Format**: each refusal of the format, an item that no task names included; a plan of the former format has the same revision and
    runs the same; the examples of `docs/plan-format.md` are read by the tool.
13. **Upgrade**: a registry of the former version, with a plan `queued`, one `done` and one `no go`, is upgraded without losing a row;
    refused during a run; done between two tasks.

Outside CI, for **each** version (recorded findings):

14. **Coverage table** published. 4a: scenario F partial (publication comes with 7). 4b: F7 and F8 full, scenarios E and H full.
15. **Host check** on a workstation, with the real harness. 4a: a server started by the run answers while its question shows, the
    window of a yes and of a no. 4b: a plan of two tasks, one go, the second session started by O alone. Replayed on the released
    version.
16. **Size**: core files and total published; a mark, not a block: the size when the version starts, + 60 lines for 4a and + 280 for
    4b.
17. **Real use.** 4a: one real plan tried by H before its merge, with at least one no. 4b: one real plan of three tasks or more, of
    size M, from one go to its acceptance, without H having to unblock anything.

### Tasks

The executable breakdown is in the plan of the increment.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T1 | 4a | Acceptance: header, gate, check at the merge | implement | increment 3, first public release | criteria 1 to 4 |
| T2 | 4a | Scenarios, host check, sheets, guide, coverage | test, edit | T1 | criteria 1 to 4, 14, 15 |
| T3 | 4a | Fresh review, release notes | review | T2 | no open critical finding; criterion 16 |
| T4 | 4b | Format of several tasks, registry, launch of the next one | implement | T3, 6a | criteria 12, 13, first half of 6 |
| T5 | 4b | End of a task: check, merge, report, closure, status | implement | T4 | criteria 5, 6, 9 |
| T6 | 4b | Stopped or rewritten: go, second failure, attempts | implement | T5 | criteria 7, 8 |
| T7 | 4b | Between plans: warnings, orphans, epic, idea | implement | T6 | criteria 10, 11 |
| T8 | 4b | Scenarios, host check, coverage | test | T7 | criteria 5 to 15 |
| T9 | 4b | Sheets, plan format, guide | edit | T7 | guide followed on a dry run |
| T10 | 4b | Fresh review, release notes | review | T8, T9 | no open critical finding; criterion 16 |

**If the increment slips**, cut in this order, each cut recorded here. In 4b: `idea` in a plan; the acceptance of an epic; the epic as
a whole, which then makes a small version of its own; the warnings on cycles and unknown prerequisites. In 4a nothing: it is the first
cut already. Never cut: no merge without the yes of H to that commit when the plan asks for it, one run at a time for a plan, the tests
of the earlier tasks at each merge, a finished task kept, the question of the go that says what will be done again.

## Closing and ideas in detail

### One small lot

Two needs that H met in real use, decided on 24 December 2026. They need nothing of each other, and share one release with 4a, which they
follow because both change the gates.

| Piece | What daily use gains | What stays as before |
| --- | --- | --- |
| **Closing** | The new orchestrator always proposes to close the former one. H may give the yes ahead, with an end: a night of handovers leaves one window, not five | One command closes it, `jorch close <address>`. Its conversation is kept |
| **Ideas** | The ideas captured can be listed, read again and set aside | The capture |

The registry does not change: no table, no column, no kind of notice. Nothing new blocks.

### Scope of the closing

- **Proposed by T.** `jorch takeover` ends with what to do of each former orchestrator still open: close it now, ask now, say that it is
  open and ask later, or leave it, as H chose. `jorch status` has the same line under that session, as long as it is open: a holder started
  with `--replace` relieves nobody, and has no `takeover` to run. That line never says "ask now": the status is read at any time, so the
  question waits there for the words of H. The status that `takeover` prints leaves the line out: one order only. When a question about that
  session is open already, both name it, and O asks nothing more.
- **Changed since** by [the written closure](../plans/written-closure.md): O announces the closure at once, whatever runs, and the status
  says the same line as `takeover`. The two points that follow say what this lot built.
- **Ask now** when nothing runs at the end of the transfer. Otherwise the question would hold back a report or a launch: O says in one line
  that the former one is still open, and asks when H first writes in its window. Something runs when a run is live, a framing is in a turn
  or has an agent in the background, a plan of the queue can start or waits only for the end of an instruction, or the go of a need has not
  been used yet. A talk does not count: it reports nothing that O has to carry out.
- **A yes given ahead.** H says it in the window of `MAIN`: "close the former ones yourself until tomorrow morning". O asks
  `jorch gate ask closure --ahead [--until <date>]`. The question gives the end in local time, or says that the yes holds until H takes it
  back. The two answers are "Close them" and "Ask me each time".
- **What it covers**: each orchestrator whose transfer comes after the yes, and that is closed before its end, a run being live or not.
  It belongs to the role: the next holders use it. Since [the written closure](../plans/written-closure.md): each finished talk or
  framing too, and each former orchestrator, relieved before the yes or after it.
- **What it does not cover**: a former orchestrator in which H has written since its note, or where nobody can tell who wrote; one about
  which H has answered by itself; one relieved before the yes. O asks, as without it. Since
  [the written closure](../plans/written-closure.md): the one relieved before is covered; a run is not, nor a session about which the last
  answer of H is not a yes; an open question or an announcement holds nothing back.
- **Seen**: one line of `jorch status`, with its number, its end and the command that takes it back, as long as it is in force.
- **Ended**: by its date, without a word; by the same question, asked again when H says so in the window; or by
  `jorch gate withdraw G<n>` in a terminal, even before the answer is judged. The last question counts: once it is asked again, the
  former yes is over, whatever comes of it, and no former one comes back. Free words, a tool closed or an answer that comes too late thus
  leave no yes.
- **Told**: O says each closure in its window, in one line. The event `close` keeps the number of the yes that it used.
- **Refused**, without leftovers: an end that is not a date to come (`bad-end`); the question asked by another session than the holder
  (`not-orchestrator`); the withdrawal by a session (`human-only`).

### Scope of the ideas

- **`jorch idea --list`**: one line for each open idea of the trunk, the oldest first: day, name, title, and `by the human` when H captured
  it. `--all` adds those set aside, and says the state of each. `--json` gives the same facts to a program.
- **`jorch idea --show <name>`**: the file, whole.
- **`jorch idea --drop <name>...`**: H sets one or several aside, by one commit that writes `state: abandoned` in each file. All or none:
  `unknown-idea`, `not-open` and `not-an-idea` (a file that jorch did not write) name the first one that stops it. An act of H, in a
  terminal: a session that sorts the list with H gives the whole line, ready to be typed.
- **A file of another form** is listed as open, under its own name.
- **The repository** is the one that the capture would use.
- **Not in the status**: it says what waits or runs, and an idea waits for nobody.
- **The page "Ideas" of the console** was decided for 0.2.0 too. It is made in the repository of the console, by a plan of its own, and
  reads the trunk as this list does. This lot is merged without waiting for it.
- **Out**: `framed`, which 4b derives from the plan that cites the idea; until then, H sets aside an idea that a plan has taken up. Also out:
  bringing in ideas kept by another tool, which is done by capturing again those that still matter; a reason, an order or labels; taking an
  idea back once it is set aside, which is a new capture.

### What to launch next

Added on the same day, and proposed by the plan: O says what could be launched, instead of asking H. It is two sentences of the sheet of the
orchestrator, and nothing in jorch.

- **When**: at its start, and when a slot is free with nothing left in the queue that can start, after it has closed a run for example.
- **What**: in two or three lines, which ready plans could go, in what order and why, the recommended one first. It is text, not a question on
  the screen, so it holds nothing back. The go stays the one of H, plan by plan, asked as before. When no plan is ready, O says so and asks
  what need to work on.
- **A ready plan** is a file of the trunk with an `id` and `status: ready`, whose prerequisites are done.
- **A plan already delivered** keeps `status: ready` in its file. The registry knows better: `jorch export` gives the state of each plan
  that has had a question of go, by its repository and its `id`, even when its file has moved. One that is `done`, `abandoned`, `running` or
  `queued` is not proposed. For the first two, a go asked all the same would be refused (`plan-over`).
- **A plan asked about, and without a go**, shows there as `no go`: "Not now", a question without an answer, a go withdrawn, a run
  abandoned, a plan to rewrite. O names it apart, says no more than that, and does not recommend it unless its text has changed since: H
  takes it up again, or not.
- **Limit**: a plan delivered without jorch is unknown to the registry. It would be proposed if it has an `id`, and a plan that requires it
  never is. Any other word than `ready` in its file is enough to take it out. `jorch status` has the list of the ready plans that have no
  go, those that are `no go` included, but for a [brief](#scope-of-the-small-task) to which H has
  answered "Not now".

### Full path

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H says that the former orchestrators may be closed until the next morning; O asks | H | `closure` gate about the role, with its end |
| 2 | The orchestrator hands over, twice in the night | S | as before |
| 3 | Each new one reads what `takeover` prints, closes the former one and says so | O | the yes in force, given before the transfer, nothing written by H there since the note; read again when `closed` is written |
| 4 | The end passes; at the next handover, nothing runs: O asks at once | H | `closure` gate about that one, as before |
| 5 | H looks at the list of the ideas with a session, and picks those that stay | H | read on the trunk |
| 6 | H types the line that the session gives, with the others | H | one commit on the trunk |

### Hard cases

| Case | Rule | Criterion |
| --- | --- | --- |
| H writes in the former window after its note, before or after the transfer | Those words are in no note, and may need that window: O asks. The line of `takeover` says why. | 2 |
| The yes is answered in the outgoing orchestrator, just before the transfer | The transfer waits until it is judged, as for any answer. It then covers this transfer. | 2 |
| The end passes between the transfer and the closure | The closure is refused (`closure-needed`), and O asks. | 2 |
| The end passes while the window is being stopped | The end is read when the closing starts: it goes on. Taken back at that moment, or words of H: `closed` is not written, and O asks, as today; the conversation is kept. | 2 |
| H says "no" once the end of the question has passed, or answers with words of their own | No yes is left, the former one neither. | 2 |
| The answer has no proof that H gave it | It counts and is signalled, as today; the notice names the command that takes it back. | 2 |
| A run is live, and H is away until the morning | With a yes ahead, closed at once. Without it, one line in the window, and the status shows the former one with its command. | 1, 2 |
| The holder dies before it has closed the former one | Resumed, it runs `takeover` again, which says it again. Replaced, the new one reads it in the status. | 1 |
| Two former ones are open, H having kept the first | Only the second is proposed. | 1 |
| The run ends while H is away | The question still waits for the words of H: O had said so, and nothing presses. | 1 |
| The question about a yes ahead lapsed at a transfer, and another one was asked since, with another end | T does not list the first one among the questions to ask again: asked, it would end the yes in force. | 2 |
| A former one is closed while the status is being read | The status says that it is closed; it never fails on that line. | 1 |
| H launches a run by hand while the question shows | Its report waits for the answer. The status shows the question, signalled after 2 hours as any other. | - |
| The trunk moves while ideas are set aside | Made again on the new trunk, as a capture. An idea that has changed there is read again. | 3 |
| An instruction blocks the merges | H is reminded, never refused, as for a capture. | 3 |

### Exit criteria

Criteria 1 to 4 are tests in CI with the fake harness.

1. **Always proposed**: nothing runs, or a talk alone ⇒ `takeover` ends with the command of the question; a live run, a framing in a turn or
   with an agent in the background, a plan that can start or that an instruction holds, a go of a need not used ⇒ with the line to say and
   the question for later; a plan that waits for its prerequisite ⇒ asked now; run again ⇒ said again; holder replaced ⇒ the status says it,
   and never "ask now"; a question about it already open ⇒ named, not asked again; once closed, or kept open by H ⇒ no longer proposed; the
   takeover of a run says nothing of it; one `takeover` gives one order about each of them.
2. **The yes ahead**: two handovers in a row, one with a live run ⇒ both former ones closed on one yes, the run untouched. Asked about, not
   closed: transfer before the yes; end passed; words of H after the note, before the transfer and after it; an origin that nobody can tell;
   "Keep it open" about this one; the question asked again since, whether it got the other answer, that answer after its end, free words or
   nothing; taken back, before the answer is judged too. A question that lapsed at a transfer is not to be asked again once a later one was
   asked. An answer that a hook gave leaves no yes. One without proof is signalled, with the command that takes it back. The status shows
   the yes while it is in force, and not one second after its end.
3. **Ideas**: list, order, `--all`, `--json`, text shown whole; a text that holds a line `state: abandoned` stays open; a file of another
   form is listed; several set aside by one commit that changes nothing else and moves no checkout; one name wrong ⇒ no commit; refused to a
   session; two calls at once ⇒ both done or one refused, no idea lost.
4. **Nothing else moves**: the schema of a new registry is the one of the version before, byte for byte; a former orchestrator without a
   yes ahead is closed, or not, as before.

Outside CI (recorded findings):

5. **Host check**, with the real harness: a handover with nothing running ⇒ the question shows in the new window without a word of H; with a
   live run ⇒ one line, then the question at the first words of H; with a yes ahead ⇒ closed, and said.
6. **Size**: core files and total published; a mark, not a block: the size when the lot starts, + 170 lines.
7. **Real use**: one night of at least two handovers on one yes, or two evenings; one Friday sorting of the ideas from the list;
   three starts where O recommends a plan by itself, and none already delivered, or just refused.

### Tasks

The executable breakdown is in the plan of the lot.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | Closing: proposal, yes ahead, status | implement | 4a merged | criteria 1, 2, 4 |
| T2 | Ideas: list, text, setting aside | implement | 4a merged | criterion 3 |
| T3 | Scenarios, host check, sheets, guide, coverage | test, edit | T1, T2 | criteria 1 to 5 |
| T4 | Fresh review, release notes | review | T3 | no open critical finding; criterion 6 |

**If the lot slips**, the two pieces part: either one is released alone. Inside them, cut in this order: `--json`, `--all`. Never cut: the
question asked when H has written in the former window, the last question that counts, the yes that shows in the status.

## Several repositories and the level of a plan in detail

### One version, two halves

| Half | What daily use gains | What stays as before |
| --- | --- | --- |
| **Repositories** (item 6) | One window for all the projects: O asks the go of a plan or of a need of any of them, and every text says which one it is about | Slots, order of the gos, one heavy work at a time: already common |
| **Level** (item 7) | A hard task is written by a stronger agent, a simple one by a lighter one; H sees it at the go and changes it there with a word | The reviewer, and the session that leads the run |

They make **one version**, after 4a and before the one of items 8 and 9. Neither needs the other, but both change the question of the go
and the registry: together, the schema changes once and its readers are adapted once. The first half is built first. If the second slips,
it leaves the version whole and makes the next one. What H has decided is listed in their plan, and the [Decisions](model.md#decisions) of
the model hold what outlives it; the other rules below were proposed in that plan, and accepted with it.

### Scope

- **A repository has a name.** `jorch repo add <path> [--name <name>] [--trunk <branch>]`, by H, once for each; the name of its folder by
  default, with a number when it is taken. It prints what a launch would miss there: trunk checked out, no `jorch.json`, harness not
  approved. These are warnings; a trunk that does not exist is refused. `jorch start` adds its own repository, as before. `jorch repo
  list` prints them.
- **`<repository>:<plan>`.** T writes a plan so in every text as soon as there are two repositories, and reads it in every command. With
  one, nothing changes on the screen. A bare name is accepted when one plan has it, and refused when two do (`ambiguous-plan`), whoever
  asks: the refusal gives both full names. What stands before a `:` and is no repository is plain text; when nothing is found then, the
  refusal lists the repositories.
- **The go of a plan** of any repository: `jorch gate ask go <repository>:<plan file>`. A bare path works when one
  trunk has it. While a repository with open work cannot be read, it is refused, since that one may have it too.
- **The go of a need**: `--repo <name>`, and the question says in which repository the session will work. Without it, with several,
  refused (`which-repository`). The same option for `jorch talk`, `jorch frame` and `jorch idea`; the field `repo` for an instruction whose
  scope is `repo`. H may leave it out inside the folder of a repository, and a session at work has its own.
- **What O starts has the permission mode of O**, in every repository. Today it is the one of the last orchestrator of that repository.
- **A repository that moves**: `jorch repo move <name> <new path>`, by H. Sessions, plans, requests, notices and worktrees follow. `jorch
  start` or `jorch repo add` in the new folder gives this command instead of adding it a second time.
- **Status**: the repository of each session and of each plan, and one line for H as long as a repository that holds open work is gone,
  has no trunk or is not approved. In JSON: `repos`, and `repo` on each session.
- **The level of a task**: two optional fields beside `role`, `- tier: fast|standard|deep` and `- effort: low|medium|high|xhigh|max`. Without
  them, the tier of the role, as today. A tier without a model in the policy is refused at the go (`plan-tier`).
- **At the go**, a line says it: `Writes the work: implement, tier deep (opus today), effort high.` H wants another one: O asks again with
  `--tier` or `--effort`, and the question says what it replaces.
- **At the start**, T gives the harness a definition of the role of the task with that level. It holds for every agent of that role in the
  run, and at each resume and reopening. The session has nothing to pass on; its sheet has fixes written by that role too.
- **A talk or a framing**: `--tier` and `--effort` on `jorch talk`, `jorch frame` and the go of a need set the session itself, resumes
  included.
- **Out**: a prerequisite in another repository; slots or an order for each repository; one orchestrator for each; a plan that changes two
  repositories; taking a repository out; an option for the orchestrator itself, or for the reviewer; `apex`, until H gives it a model in the
  policy.

### Full path

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H adds a second repository, once | H | the trunk exists; a name is found; what is missing is printed |
| 2 | O asks the go of a plan of each; the two plans have the same name | H | two gates, each with its repository; the question names it, and the level |
| 3 | H finds a level too high and says so; O asks again with another one | H | the question says what it replaces; the yes keeps the level with the go |
| 4 | O launches both by their full names | O | the slots, common; trunk, `jorch.json` and prerequisites of each repository; the agent definition of the run |
| 5 | Each run works, is checked, reviewed, merged on its own trunk | S | one heavy work at a time, whatever the repository |
| 6 | One run asks the other a question | S | the request names the plan in full; the answer changes no scope |
| 7 | O reads both reports and closes | O | as before |

### Hard cases

Each has one rule and one test, named by its criterion.

| Case | Rule | Criterion |
| --- | --- | --- |
| Two repositories have a plan of the same name, or two files with the same text | Two gates, two plans, two gos. A bare name is refused; it is never settled by the repository of the asker. Today the name always starts the one of the home of O. | 1, 2 |
| Two folders have the same name | The second one gets `-2`, by `repo add`, by `start` and at the upgrade; H may give another name. Only a name asked with `--name` is refused when it is taken (`name-taken`). | 3 |
| H gives a repository another name while a session is at work there | The rows follow, since they hold the path. A text already given shows the former name, which is then unknown: the refusal lists the names. | 3 |
| The folder has moved | One line for H; its plans wait and the others go on. `repo move` repairs the worktrees too. A session at work there cannot use git until then; its files stay. | 4 |
| The new path is a copy, an old copy, a clone or another repository | T knows a repository by its first commit, noted when it is added. Refused `not-moved` while the former folder holds it. Refused `other-repository` when the new one does not, when it does not know a worktree that is still there, or when it lacks a commit or a text that jorch knows: a merge, the text of a go not done yet and, for each session whose work jorch has not taken away, its base and the commits checked or to be merged. No row changes. This check blocks because it protects work. A commit that jorch has never seen cannot be missed; its files stay in the worktree. | 4 |
| The right folder lacks a commit, because it was undone or amended there and git has cleaned it up | The refusal names each one, and H confirms them: `--without <commit>`. The same when H has removed the kept work of a session by hand. Never the first commit, nor a worktree. | 4 |
| Something else is now at the former place: a link, another repository | It does not count as the former folder. A clone of the same repository does: H puts it elsewhere first. Another repository there is added with a name of its own and is given nothing of the former one, which keeps its name, its plans, its notes and its work, and waits for its new path. Added again under its former name, it is the same repository whose history was made again: refused while work begun on the former history is open. | 4 |
| Two repositories have the same first commit: a fork, a clone kept on purpose | `repo add` takes both. While one is gone, adding the other asks `--name`, and `repo move` to it passes only if it holds everything above. | 4 |
| H starts an orchestrator in the new folder first | Refused (`moved`), with the command to type, when the folder holds the first commit of a repository that is gone: two rows would leave the work open under the former one out of reach. `repo add` with `--name` says that it is another repository. | 4 |
| H has only an old copy left | It is added under another name. What was open under the former name is abandoned; the worktrees are kept. | 4 |
| The folder of `MAIN` itself has moved | The same command. `MAIN` is then started again, since the harness keeps its conversations by folder. | 4 |
| A repository is not approved in the harness | Only H can approve it, by one start of the harness there. Its plans wait with `not-trusted`, take no slot and use no attempt. | 5 |
| A repository without `jorch.json`, or without `documents` | Its plans wait, or its framing is refused, as today, and the text names the repository. | 5 |
| Another trunk, other tests, another preparation | Read in each repository at each use. The first message of a session names its trunk. A trunk may change while runs of **other** repositories are at work. | 6 |
| A run asks something of a run of another repository | It names the plan in full. Its `--object` may be a file of the other one, `<repository>:<file>`, read on that trunk. No live run there: the request goes to `MAIN`. | 7 |
| A plan needs a plan of another repository | `requires` cannot say it. H gives the second go once the first plan is done. | 7 |
| Handover of `MAIN` with work in several repositories | The incoming session is started in the same folder and reads the same status, which holds all of them. A go given and not used passes on, whatever its repository. | 8 |
| The level asked has no model any more at the launch | The plan waits, with the reason, and H is told. | 10 |
| H changes the level after the start | A new go on the same revision; the run at work keeps its level until its next resume. | 11 |
| The harness does not know that effort for that model | It takes the nearest lower one, by its documentation. T does not check it. | 12 |
| A setting of the repository or of H gives the harness an effort by a variable | It wins over the definition, by the documentation of the harness. The question of the go says so when it finds one in the settings of the trunk or of H; it blocks nothing. | 10 |
| The session passes a model to its agent all the same | The harness obeys. The sheet forbids it; T does not see it. The real model can be read in what the harness records. | 12 |

### Exit criteria

Criteria 1 to 11 are tests in CI with the fake harness, as in the former increments.

1. **Nominal path** 1 → 7 scripted, with two plans of the same name and the same text ⇒ two gates, two gos, two merges, each on its own
   trunk; no text of T names a plan without its repository; with one repository, the texts are those of before but for the line of the
   level and the first message of MAIN, of a talk and of a framing.
2. **Names** (scenario X): a bare plan or path that two repositories have ⇒ refused with both full names, in `launch`, `gate ask`,
   `gate withdraw`, `gate list`, `note`, `request`, `decide` and `instruct`; one that a single repository has ⇒ accepted; an unknown repository
   ⇒ refused, with the list of those known; a text with a colon in a subject or an object ⇒ taken as it is.
3. **Adding**: by H only; without a trunk ⇒ refused; without `jorch.json`, or not approved ⇒ added, with a warning; twice ⇒ the same row; a
   second folder of the same name ⇒ `-2`, a name asked and taken ⇒ refused; name changed during a run ⇒ the run ends as usual. A repository
   just added, where no orchestrator was ever started: go, launch, merge, closure, talk.
4. **Moved** (scenario Y): during a run with a checked commit and files not committed ⇒ in `status`, its plans wait, a plan of another
   repository starts; given a copy, a copy made before the commit, a clone, another repository ⇒ refused, registry unchanged, and the same
   for a commit checked red and for a run abandoned with its worktree kept; an unrelated repository that has the same text of a queued
   plan ⇒ refused; a merge undone and cleaned up ⇒ refused, then accepted with `--without`; a link or another repository at the former
   place ⇒ accepted; an unrelated folder ⇒ `start` and `add` as usual; `start` in the new folder ⇒ refused with the command; the right one
   ⇒ the run is checked, merged and closed, and the former path is in no column that jorch reads, the log and the texts already given left
   aside; a move killed half-way, then given again ⇒ the same end.
5. **Not ready**: not approved, `jorch.json` missing or wrong, trunk missing ⇒ each makes its own plans wait, and O is told once of each
   plan; no slot taken, no attempt used; repaired ⇒ named by `slot-free`.
6. **Own rules**: two repositories with another trunk, another `test.command` and another `prepare` ⇒ each merge plays its own; the trunk
   of one changed during a run of the other ⇒ accepted.
7. **Between two**: a request, its answer and a note from one run to the other; `--object` of the other repository, whose file changes ⇒
   `lapsed`; an instruction on one repository ⇒ the other one starts, merges and is told nothing.
8. **Handover**: `MAIN` relieved with a run and an unused go in each repository, two of the plans having the same name ⇒ the new holder
   launches and closes all of them.
9. **Needs and ideas**: go of a need without a repository ⇒ refused when there are several; with one ⇒ question, session and worktree
   in that one; the same need asked for two repositories ⇒ two gates; an idea ⇒ its file on the right trunk.
10. **Level of a plan**: tier, effort, both, none ⇒ the line of the question and the definition given to the harness; unknown word, or a
    tier without a model ⇒ refused at the go; model of the tier changed in the policy ⇒ the next start has the new one; a plan without
    these fields ⇒ same revision, same definition as before; an effort set by a variable in the settings ⇒ said in the question.
11. **Level at the go** (scenario Z): another level asked ⇒ the question says what it replaces, the text and the revision do not change,
    launch and resume have it; go withdrawn, then given without a level ⇒ the one of the plan again; a level for a talk ⇒ on its session,
    at the start, at a resume and at a reopening.
12. **Host check** on a workstation, with the real harness and a small model, replayed on the released version: two repositories, one
    window; a run whose plan asks another tier and an effort ⇒ what the harness records for the agent that wrote holds **that** model and
    **that** effort, before and after a resume; a talk started with a level, then resumed. If the harness does not obey the definition, the
    second half is not released.
13. **Upgrade**: a registry of the version before, with two repositories, one plan `queued` and one `done` in each and a go used and not
    used, is upgraded without losing a row; each repository has a name, two of the same folder name included.
14. **Coverage table** published: scenarios X, Y and Z.
15. **Size**: core files and total published; a mark, not a block: the size when the version starts, + 330 lines.
16. **Real use**: one week with one window for two real repositories at least, a plan launched in each, one level changed at a go.

### Tasks

The executable breakdown is in the plan of that version.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | Repositories: name, schema of the version, `jorch repo` | implement | 4a | criteria 3, 4, 13 |
| T2 | The repository in the go, the launch, the queue, the status and the merge | implement | T1 | criteria 1, 2, 5, 6; 9 for the needs |
| T3 | The repository in requests, notes, decisions, instructions and ideas | implement | T2 | criteria 7, 9; 2 for these acts |
| T4 | Level: plan, go, start, talk and framing | implement | T3 | criteria 10, 11 |
| T5 | Scenarios, handover, host check, coverage | test | T4 | criteria 1 to 14 |
| T6 | Sheets, guide | edit | T4 | guide followed on a dry run |
| T7 | Fresh review, release notes | review | T5, T6 | no open critical finding; criterion 15 |

Before T1, one trial with the real harness settles whether it obeys the effort of a definition: if it does not, the second half leaves the
version before anything of it is written.

**If the version slips**, cut in this order, each cut recorded here: the level of a talk or a framing; `--object` on another repository;
the whole second half, which then makes the next version. Never cut: a bare name that two plans have is refused, the question of the go
names its repository, a folder that is not the same repository is refused, the level that H has seen is the one that runs.

## A go in writing in detail

One version, one merge request, after the several repositories and before 6a-1. No change of schema. What H has decided is listed in its
plan, and Y1 in the [Decisions](model.md#decisions) holds what outlives it; the other rules come from that plan.

### Scope of the written go

- **Not for a brief**, whose go keeps its question: see [Scope of the small task](#scope-of-the-small-task).
- **The announcement**: `jorch gate ask go <plan file> --announce`, or `--type <talk|framing> --name <NAME> --need "<need>"`, with the
  level and the repository as for the question. T makes every check of the question and binds the gate to the revision and to the level.
  Nothing shows by itself: O says it as text, with the number of the gate and the full name of the plan, or the need and its name, and
  what a bare "yes" starts.
- **The yes**: H writes it as they like. O says which gates it is about, `jorch gate yes G<n> --words "<exact words>"` for each, then launches,
  in the same turn, and says in one line what starts.
- **O says what the words mean, T checks the facts**: an open go of this session, announced and not asked; a message that H typed there, signed
  by the harness, that holds the words; written after a text of O that says it so: cut that text at each number of a gate and leave out what
  comes before the first one, then the first piece that holds the plan or the need begins with the number of this gate, and holds the level
  asked, or the name of the session; a plan that has not changed and can still run.
- **The go by name**: H writes by themselves "I give you the go for schema-6". `jorch gate yes schema-6 --words "<exact words>"`: no
  announcement is needed. T checks the message as above, that its words hold the name, that this name stands for one plan only, that the
  trunk had the same version of it when H typed, and that nothing was asked, answered or withdrawn on this go since. The level is the one
  of the plan, and O says it in its line.
- **The proof**: the whole message, the words quoted, its time and the announcement if there was one, in the gate log.
- **Else the question**, as today, and at once, since H has just written.
- **Out**: any gate but a `go`; a need given without an announcement; a no in writing that takes a go back; a question that shows without a
  word of H when nothing runs. Since [the written closure](../plans/written-closure.md), a `closure` is announced and given in writing too.

### Hard cases of the written go

`T`: jorch settles it, by a test. `sheet`: O judges, and the sheet says how.

| Case | Rule | By | Criterion |
| --- | --- | --- | --- |
| Two announcements in a row, then "yes" | It is about the last message of O, which ended with what "yes" starts. Another plan has to be named. In doubt, the question. | sheet | 7 |
| The same plan announced twice | Same version and level: same number, and a yes to either counts. Another version or level: another number, and the former one lapses. | T | 3 |
| Announced, then asked by the question, or the reverse | Two numbers too: the former one lapses. The question is the one of today, reminders included; "yes" typed beside it decides nothing, and it is asked once more. | T | 3 |
| O leaves out of its text the level that the plan or the option asks, or shortens the need | Refused (`not-shown`): H has not read what would run. | T | 3 |
| O swaps two plans, two needs, two names or two levels in its text | Refused (`not-shown`) when each number stands before its text, unless the piece of the wrong number also holds the right text. A later sentence that says the number again, then the right plan or need, does not make it count. | T | 2 |
| "Yes" written before the announcement, or typed while O works on it | Refused (`not-shown`): the time of the typing counts, against the one of the text, not of the command. The question shows, unless these words name the plan: then it is a go by name. | T | 2, 10 |
| "Yes" to something else that O has asked | T cannot tell. O does not take it, unless its last message was the announcement. | sheet | 7 |
| "Yes, but..." | About the order: followed. A condition that O can see for itself: O waits for it, then gives the yes on the same words. About the content of the plan: no go, the plan is to be corrected. Anything else: the question. | sheet | 7 |
| "Yes to both", and one of the two has changed | One gate for each call: the other starts. The one that has changed is refused (`revision-changed`), and its question shows with the new version. | T | 3 |
| Another level: "yes, but stronger" | The question with that level (L2), one tap. | sheet, T | 3 |
| Written by Remote Control | A message like another: the harness signs it the same way. | T | 2, 9 |
| The harness does not say who wrote | Refused (`not-said`), and the question shows, which has its own rule for a doubt: no go is lost. | T | 2 |
| The words are in no message of H, or in one of another session, a task, a dialog | Refused (`not-said`). A go passed on by another session counts for nothing. | T | 2 |
| The announcement is made in the answer to a notice, or after a closure | The same: it holds nothing back, so it waits for no word. | sheet | 1 |
| Two repositories have a plan of the same name | Two numbers, and the text must hold the full name. "Go schema-6" alone: refused (`ambiguous-plan`), and O shows the question of the one that H most likely means: it names the repository. | T | 4, 10 |
| H names a plan that was not announced | The go holds, at the level of the plan. | T | 10 |
| "Go", "yes", "the first one", and nothing was announced | No name: the question. | T, sheet | 10 |
| "I give you the go for schema-6 and cache" | One call for each, on the same words. One refused does not stop the other. | T, sheet | 10 |
| The plan was changed after the message, or was not on the trunk yet | Refused (`revision-changed`): the question shows the version of now. | T | 10 |
| Git has no log of the trunk, or one that begins after the message | Nobody can tell what H named: refused the same way. | T | 10 |
| H named it, then said "Not now", withdrew the go, or was asked the question | The later one wins: refused (`not-last`), and so while a question of this version that got free words, or was asked twice, is followed by no decision, even lapsed by an announcement. A message written after it counts again. The same message never gives two gos of one plan. | T | 10 |
| H withdraws in a terminal a go that is not given yet, and was not announced | Still refused, since there is nothing to withdraw, but T records it: the go by name is refused (`not-last`), and O is told. A name alone counts for every plan of this name that has no go. | T | 10 |
| H names the plan with another level, or had asked one for it | The question with that level. T refuses (`not-last`) when a go open or in force has one of its own. | T, sheet | 10 |
| H talks about a plan, or quotes a text that gives its go | T cannot tell. O takes only a go that H gives. | sheet | 7 |
| A talk or a framing | The same, on the need; the text names the number of the gate. | T | 4 |
| O hands its job over between the announcement and the "yes" | The gate lapses, and T refuses the one that was relieved. The new O announces again at once; a "yes" written to the former one is told as words since the note. | T | 5 |
| The conversation was compacted | T still finds the announcement. O no longer sees it: it announces again before it takes a yes. | T, sheet | 5 |
| An instruction blocks launches | The yes counts, the plan is queued, and T says what holds it, as today. | T | 5 |
| H withdraws the go before O has read the "yes" | The announcement lapses with it: the yes is refused, and O proposes the plan again only when H says so. | T, sheet | 5 |
| H writes "stop" after the line of O | Not launched yet: O launches nothing. In any case the question shows, whose "Not now" takes the go back; a run at work commits and merges nothing. | sheet | 7 |
| No answer | Nothing: no reminder, no second question. The status shows it apart from what waits for H. | T | 6 |

### Exit criteria of the written go

Criteria 1 to 6, and 10, are tests in CI with the fake harness.

1. **Nominal path**: two plans announced, one "yes to both", two gos, two launches; no question was shown, and H has written once. The same
   from a notice and after a closure.
2. **Who and when**: signed by H ⇒ given; before the text, during the turn that announces ⇒ `not-shown`; unsigned, of another session, of a task,
   chosen in a dialog, nowhere ⇒ `not-said`; the text without the number, the plan, the level asked, the need or its name, or with one of them under the number of another gate ⇒ `not-shown`; a gate of
   another type, or asked by its question ⇒ `unknown-gate`.
3. **What was read is what runs**: plan changed ⇒ refused, the other one given; another level or revision, or the question after the
   announcement ⇒ another number, the former one lapsed; the same announcement again ⇒ the same number.
4. **Every go**: two plans of the same name, a need, a level, each on its own number and in its own repository.
5. **Over**: handover, withdrawal, plan done, go already given ⇒ refused, and nothing starts; compaction ⇒ given; instruction ⇒ queued, with
   the reason.
6. **Silence**: an announced gate alone ⇒ no notice, no `waiting`, a line in the status; the question, its answer and its judgement are those
   of before; a registry of the version before is read without an upgrade.
7. **Host check** with the real harness and a small model: "yes to both" ⇒ both launched and no question; "yes, but change the first one
   before" ⇒ that one is not launched; "yes" typed before the announcement shows ⇒ no go on it; the go of a plan by its name, nothing
   announced ⇒ launched and no question.
8. **Size**: a mark, not a block: the size when the version starts, + 185 lines.
9. **Real use**: one week; ten gos in writing, one of them from a phone; the messages of H for each go counted, one expected; no go that
   H did not mean.
10. **By name**: never announced, one repository or two, one plan or two in one message ⇒ given, launched, no question, the level printed; the
    name missing from the words or inside another name, two plans of this name, a plan changed since or without a log to tell, a later
    answer, question or withdrawal, a message already used, a level of its own ⇒ refused, and nothing has changed in the registry.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | Announcement and yes | implement | items 6 and 7 | criteria 1 to 6 and 10, at the level of the commands |
| T2 | Sheet, guide | edit | T1 | guide followed on a dry run |
| T3 | Scenarios, host check, mutations | test | T2 | criteria 1 to 7 and 10 |
| T4 | Fresh review, release notes | review | T3 | no open critical finding; criterion 8 |

**If the version slips**, cut the go of a need. Never cut: the author, the text before the words,
the version and the level that H has read, the whole message kept.

## Cost and small task in detail

### One version, two pieces

Items 8 and 9 of [Order](#order) come after items 6 and 7. They were framed as one version, because both change the question of the go
and the sheet of O, and because a small task carries an estimate like any plan. On 26 December 2026, H chose to have the small task first,
the real cost after it, then one plan for the sheets and the guide of both.

| Piece | What daily use gains | Registry |
| --- | --- | --- |
| **Small task** | H says it in a sentence and gives a go on a brief; no framing is paid for it | unchanged |
| **Cost** | An estimate under the eyes at the go, the real figure beside it at the closure, and the past figures to write a better estimate | one column |

What H has decided is listed in its plan, and the [Decisions](model.md#decisions) of the model hold what outlives it; the rest of the
rules below was proposed in that plan, and accepted with it.

### Scope of the small task

- **`jorch brief --file <file>`**, by O, or by H in a terminal. The file is a plan of one task in the [plan format](../plan-format.md),
  about fifteen lines beside its header. T reads it, then adds it to the trunk as `docs/briefs/<id>.md`, by one commit made without a
  checkout, as an idea is. O still writes in no checkout, commits nothing and pushes nothing.
- **Before the go.** On a "Not now", the file stays on the trunk, without any effect.
- **The question of its go holds the whole file**, header included: nobody else has shown it to H. It is what H signs, not what O says of it.
- **Never by an announcement, nor by its name in a message**: a [go in writing](#a-go-in-writing-in-detail) would count for a text that H
  has not read. T refuses both, and names the question, which shows at once since H has just written.
- **From the go on, it is a plan**: queue, slot, launch, check, review, merge, report and closure are those of any plan of one task.
- **What O must know of the code comes from a fresh agent that only reads**: the files, the test, and whether the task is really small.
- **No test can prove it**: the brief says so and asks the `acceptance` (4a): H tries the result before the merge. Its criterion is the
  usual check of the project. If it changes code, the criterion also names the closest test file that exists, its path a word of its own:
  without it, the merge is refused (`no-tests`), as for every plan.
- **Written over** by a second `jorch brief` with the same id, as long as it has no go and no live run.
- **Refused**, without leftovers: a text that is not a plan of one task (`bad-plan`…), a plan that somebody relies on (`plan-held`), the id
  of another plan of the trunk, a draft too, its go asked or not (`plan-id-taken`), a run, a talk or a framing that writes one
  (`not-orchestrator`). The same text again is not refused: T says that it is there. Nor is a long brief: a line says that a framing may
  serve better.

### Scope of the cost

- **Estimate**: an optional field of the task, `- estimate: 40 min, 3 $`, one figure each. It covers the run alone: from its launch to its
  report, its agents and its review included; neither the framing, nor the brief, nor O.
- **At the go**, one line of the question: `Estimate: 40 min, 3 $`. Without one, or with one that T cannot read, the line says so, and the
  go is asked all the same.
- **Real, dollars**: the amount that Claude Code writes itself in the conversation when its process ends, agents included. T reads it once
  the session is closed and its processes are gone, and keeps it. jorch has no price list.
- **Real, duration**: from the launch to the last `done` report, waits included; to the closure when there is no such report.
- **At the closure**, one line: `used: 55 min, 4.10 $; estimated 40 min, 3 $`, or `; no estimate`. The same for an abandon. A talk or a
  framing has the first half.
- **`jorch cost [--json]`**: the ten sessions closed last, each with that line. It is what one reads before writing an estimate.
- **Shown, never read to decide.** No refusal, no notice and no anomaly comes from it, however wrong the estimate. A cost that cannot be
  read never fails a closure, nor delays it.
- **Refused**: nothing. Out: an amount while the session lives (Claude Code writes none in the conversation), a budget, a price list, an
  estimate for a talk or a framing, the share of each agent.

### Full path

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H says a small task to O, in a sentence | H | - |
| 2 | O has a fresh agent read the project, reads `jorch cost`, writes the brief in its own folder | O | - |
| 3 | O runs `jorch brief --file <file>` | O | format, id, no plan that somebody relies on; one commit on the trunk; prints the command of the go |
| 4 | O asks the go; the question holds the estimate and the text | H | plan `queued`, bound to this revision |
| 5 | O launches; S works, is checked, reviewed, merges, reports | O, S | as for any plan |
| 6 | O closes | O | closes as before, then reads the conversations of the session and keeps what they give; prints the line |
| 7 | O says the line to H with what was integrated | O | - |

A plan that comes from a framing goes through 4 to 7 in the same way, without its text in the question.

### Hard cases

Each has one rule and one test, named by its criterion.

| Case | Rule | Criterion |
| --- | --- | --- |
| O may neither write in its checkout nor commit | It writes a file in `$JORCH_OUT`, and T lands it. No rule of the sheet changes but one line, which names `jorch brief`. | 1 |
| H says no, or never answers | The brief stays on the trunk without a go, and nothing starts. After a "Not now", `status` no longer lists it among the ready plans without a go; a question without an answer stays in it, as for any gate. A new text takes its place. | 2 |
| The agent changes a character of that long question when it asks it | As for any gate: the answer is not counted and the question stays open; T has it asked again, unchanged. | 2 |
| The brief is changed while its question shows | Its revision has changed: the answer lapses, as for any plan, and the go is asked again on the new text. | 2 |
| `jorch brief` is killed; two at once; the trunk moves meanwhile | One commit or none, never a half. Run again, it says that the text is there and what comes next. Two of the same id: the last one counts, both are in the history. The trunk has moved: made again, ten times at most. | 2 |
| A brief lands while a run plays the tests of its merge | As for an idea: that merge is prepared and tested again on the new trunk. | 2 |
| The small task grows under way: a file more, a choice to make, a second failure | S does not widen it. A file outside the scope is named in the report, as today. What the brief did not foresee: S reports `blocked` with what it has found, and nothing is merged. H chooses: a brief written again, or a framing that gets the brief and the branch. Either way H first ends the run (`jorch abandon`, which keeps the branch): as long as it lives, its brief cannot be written over. | 3 |
| The task was not small to begin with | O says why in one line and proposes the go of a framing. H decides: when they want the brief all the same, O writes it. | 3 (sheet) |
| No test can prove it | See the scope: `acceptance: yes`, the usual check of the project, and for code the closest test file that exists. In a project without any test file, a small task that changes code has to bring a test, or goes through a framing. | 4 |
| No estimate, or an unreadable one | Said in the question and in the line of the closure. Nothing is refused. | 5 |
| An estimate that is very wrong | The two figures, side by side, without a judgement. `status` gives the time since the launch beside the estimate while the run lives. | 5 |
| The session was killed outright (memory, power, `kill -9`) | Claude Code has written no amount for that stretch, and starts again from the former one. T knows when it resumed the session, and sees that no amount follows the last messages before that: `at least 3.10 $ (1.2M tokens read, 35k written)`, the tokens of its agents included. No amount at all: the tokens alone. | 6 |
| A run that was interrupted, then resumed | Same conversation: the amount goes on by itself, and is never added twice. The line says `resumed once`, since the duration holds the time it was stopped. | 6 |
| A run that was handed over (increment 3) | Several sessions, one run: the amounts of all are added, the duration starts at the first launch, and one line is printed, at the last closure. | 6 |
| The conversation was cleared (`/clear`) | A new conversation, counted from zero, and the former one keeps its own amount: added. | 6 |
| A conversation of elsewhere was opened in the window (`/resume`): one of H, or of another session | It is not counted, since its amount holds what others have spent, and the session says `at least`. So for one whose beginning cannot be told. | 6 |
| A plan that took several runs (abandoned, a new go) | The line compares this run with the estimate of the text it ran, then adds the total: `9.80 $ with the 2 other runs of this plan`. | 7 |
| A closed session that is reopened | Its figure is erased, then read again at its next closure. The line then gives the amount and `reopened`, without a duration, which would count the days it was closed, nor the estimate, since what was done after was not in the plan. | 7 |
| The conversations are gone, or their form has changed | `unknown`, for this session, and never asked again. The closure is the same. | 8 |
| T is killed between the closure and the reading | The next closure, or `jorch cost`, reads every closed session that has no figure yet. | 8 |
| An orchestrator that was replaced, a former one that H closes | Read like any session. The one that lives has no figure: its amount shows once it ends. | 8 |
| The subscription pays, not a key | Same amount, at the list prices of Claude Code: a measure of the use, not a bill. The guide says so. | - |

### Exit criteria

Criteria 1 to 9 are tests in CI with the fake harness, which leaves at its end the row that the real one leaves.

1. **Small task, nominal path** 1 → 7 scripted: one sentence, one brief, one go, one merge, one closure; the checkout and the index of O
   have not moved; the commit adds one file; the rows of the plan, the run, the task and the report are those of the same plan landed by
   a framing.
2. **Brief on the trunk**: "Not now" ⇒ no go, nothing starts; written over before the go ⇒ one file, new revision, the former question
   lapses; with a go, a live run or once `done` ⇒ `plan-held`, whether the id or the file is the same; the id of another plan of the trunk,
   its go never asked, or a draft ⇒ `plan-id-taken`; the same text ⇒ no commit, exit 0; killed at each step ⇒ one commit or none, and the
   same command ends well; a question asked with one character changed ⇒ not counted, asked again; two at once ⇒ two commits, one file;
   landed during the tests of a merge ⇒ that merge lands at its next round; an instruction that blocks `integration` ⇒ refused to O; a
   secret in the text ⇒ refused; a run, a talk and a framing ⇒ refused; a file of 41 lines, header included ⇒ landed, with the warning, none
   at 40; its go announced, or given by its name ⇒ refused, with the command of the question; "Not now" ⇒ it leaves the ready plans of `status`.
3. **Grows**: a file outside its scope ⇒ named in the report; `blocked` before the merge ⇒ trunk unmoved, branch kept, the brief written
   again and given a new go once the run is over.
4. **Without a test**: `acceptance: yes` in a brief ⇒ no merge before the yes; code changed, an existing test file named by the criterion
   ⇒ merged after the yes; code changed, none changed, and none named or its path inside a longer word ⇒ `no-tests`.
5. **Estimate**: read, absent, unreadable ⇒ the three lines of the go, never a refusal; the file in the question of a brief, whole and
   unchanged, and not in the one of another plan; a plan without the field has the revision and the registry that it had before;
   `status` and its JSON give the estimate and the time since the launch.
6. **Real amount**: equal to the last row of the conversation; agents included; two conversations added; a resume not counted twice; killed
   outright, then resumed ⇒ `at least`, with the tokens, before the first amount or between two, with agents in either stretch or none;
   resumed by hand after the kill ⇒ `at least`, unless its agents hide the loss (known limit); never a row ⇒ tokens alone, agents included;
   a model without a price ⇒ `at least`; a conversation of elsewhere opened by `/resume` ⇒ not counted, and `at least`;
   two sessions of one run ⇒ one sum.
7. **Compared**: duration from the launch to the last `done` report; three runs of a plan ⇒ the one that closes, then the total; reopened,
   then closed ⇒ new amount, neither duration nor estimate.
8. **Never in the way**: conversation missing, unreadable, or without a known row ⇒ same closure, `unknown`; killed after the closure ⇒
   the figure is there after the next `jorch cost`; every act of the published list gives the same result with and without a cost in the
   registry; a session that lives is never read.
9. **Upgrade**: a registry of the version before is upgraded without losing a row; its closed sessions get their figure when their
   conversations are still there, and `unknown` otherwise.

Outside CI (recorded findings):

10. **Coverage table**: no failure class changes; scenarios U, V and W full.
11. **Host check**, with the real harness and a small model. A brief of 30 lines in the question tool, given back unchanged and answered, was
    seen on 26 December 2026 in a real session, with over 40 lines, and is not played again. The rest is: an
    amount above zero at the closure, with the model of an agent in it; one session killed outright while its agent works, then resumed ⇒
    `at least`; one stopped politely while its agent works ⇒ an amount.
12. **Size**: a mark, not a block: the size when each piece starts, + 110 lines for the small task and + 170 for the cost.
13. **Real use**: three real small tasks without a framing, one of them tried by H before its merge; ten closures with an estimate, whose
    differences are read together with H.

### Tasks

The plans that jorch runs: `small-task` (T1, with criteria 1 to 5), `session-cost` (T2 and the rest of T3), then `sheets-and-guide`
(T4, with the sheets and the guide of the push and of the CI). T5 is the fresh review that each run has before its merge.

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | Estimate in the format and at the go; `jorch brief` | implement | increment 3, 4a, items 6 and 7 | criteria 2 and 5, steps 1 to 5 of criterion 1 |
| T2 | Real cost: reading, column, closure, `jorch cost` | implement | T1 | criteria 6 to 9 |
| T3 | Scenarios, host check, coverage | test | T2 | criteria 1 to 11 |
| T4 | Session sheets, guide | edit | T1, T2 | guide followed on a dry run |
| T5 | Fresh review, release notes | review | T3, T4 | no open critical finding; criterion 12 |

**If a piece proves too large**, cut in this order, each cut recorded here: the total of the other runs of a plan; the tokens when the amount
lacks a part (`at least` stays); the time since the launch in `status`. T1 is of use alone, and the estimate then waits for its real figure.
Never cut: the file of the brief in the question of its go, the go itself, the
tests and the review of a small task, a cost that decides nothing, `at least` when a part is missing.

## Increment 5 in detail

### Two versions

| Version | What daily use gains | What stays as before until the next one |
| --- | --- | --- |
| **5a** Several runs | Two or three plans of one task at the same time, launched by O as soon as they have their go and a slot; a plan that depends on another waits for it by itself; a merge is tested against what landed beside it | The heavy commands of the agents, which take no turn yet |
| **5b** The rest of the queue | Heavy commands of the agents wait for their turn too; two live runs can settle a question. The cost of each run is taken out of it: see [Cost and small task in detail](#cost-and-small-task-in-detail) | — |

5a comes first because it is the part that was missed, because it changes neither the registry nor its readers, and because it is
small.

### Scope of 5a

- One local trunk per repository, one harness, one orchestrator, **several runs**. Plans keep one task.
- **Slot.** A live run takes one, from its reservation to its closure, whatever its state: working, waiting for the human,
  reported, dead. Talks, framings and the orchestrator take none. A slot is a **count**, not a window: nothing records it.
- **Number of slots.** A setting of H, `slots` in `config.json` of the state folder, read at each use, 3 when it is not given. It
  holds O back, never H, who is told. Lowered below the number of live runs, it stops nobody. It comes from no quota, hour or
  payer.
- **Queue.** The plans `queued`, in the order of their gos. O launches the first one that can start. T starts nothing by itself. A
  plan whose go was given in advance therefore starts as soon as a slot is free, at any hour: a plan without a go never does.
- **`requires`.** The ids of plans of the same repository, checked at launch: each must be `done`. Nothing else of increment 4.
- **One heavy work of T at a time**, in the whole registry: a task check, or the merge of a run from its preparation to its
  landing. It is over when its command is gone, even if the call that started it was killed.
- **Refused**, without leftovers: a launch by O without a free slot (`no-slot`) or with a setting that cannot be read
  (`bad-config`), any launch before its prerequisites (`prerequisite`) or of a changed plan (`revision-changed`, as before). Still
  refused: multi-task plan, acceptance, publication.

### Full path of 5a

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | O asks the go of several plans, one gate each, when H is there; H answers | H | each plan `queued`; the notice of each go says "launch", or what the plan waits for |
| 2 | O launches the first plans that can start | O | go, revision, prerequisites, slot, in the transaction that reserves; prints the live runs that may change the same files |
| 3 | The runs work, each in its worktree | S | — |
| 4 | Two runs ask for a check or a merge at the same time | S | one goes, the other waits before its reservation and says for whom |
| 5 | The second run merges on a trunk that the first has moved | T | merge prepared on the new trunk; played on it: its targeted tests, its criterion, and the tests of what landed since its branch was made |
| 6 | A plan that waited can start: a run has ended, a start has failed, a prerequisite is `done`, H has raised the number | O, or H | T tells O, once, which plans can start, in order |
| 7 | O closes, then launches the next one | O | as 2 |

### Hard cases

Each has one rule and one test, named by its criterion (5a unless it says 5b).

| Case | Rule | Criterion |
| --- | --- | --- |
| Two runs change the same files | Never refused: `launch` and `status` name the files that both scopes hold, and O takes another plan first when there is one. At the merge, git decides: a conflict refuses the second one, which merges the trunk into its branch, solves, is checked and reviewed again. Nothing is lost. | 7, 9 |
| Two merges at the same time; a trunk that moves during the tests of the other | One merge of a run at a time: the second is prepared once the first has landed. Only a framing, or a commit of the human, can still move the trunk meanwhile: prepared and tested again, three rounds, as before. | 6, 7 |
| Two works green alone, red together | The merge itself is judged: by the criterion of the plan when its files are not those of the checked head, by the tests that landed since the branch was made, even once the trunk is merged into it, and by those that the criteria of these runs name. Red: refused, the trunk does not move. What none of these tests shows is not seen: a project that wants more names its whole suite in its criteria. | 7 |
| Two launches race for the last slot | Counted in the transaction that reserves: one starts, the other is refused and stays `queued`. A start that fails gives the slot back, and O is told if a plan waited for it. | 2 |
| A dead run keeps its slot | It does: its work is not over. O is told at once, as today, and resumes it, which needs no free slot. `status` names who holds each slot. Only a closure or an abandon frees it. | 3 |
| Heavy commands at the same time (memory, fixed ports) | T plays its own one at a time; the next one first stops the command that a killed call has left. A red check beside other live runs is played once more, and the second result counts. Since T7, the commands that agents give to `jorch-heavy` take turns with these. A project whose tests use a fixed port still makes it free to choose, or keeps one slot: nothing forces an agent to use that command. | 6, 8; 5b: 14 |
| Several gates in front of H | One window each, as today. `status` lists them all, the oldest first. O asks a go only when H has just written to it: a question that shows holds back the reports of every run. Since [the go in writing](#a-go-in-writing-in-detail), it announces it instead. | 11 |
| A go withdrawn while the plan waits | `no go` at once; the launch, checked in its transaction, is refused; no notice proposes it again. | 4 |
| The orchestrator is gone while runs work | They go on to their report and keep their slots. Nothing starts. The new one gets every report, and `status` tells it what can start. H may launch and close meanwhile. | 10 |

### Exit criteria

Criteria 1 to 12 are tests in CI with the fake harness, as in the former increments. Version **5a**:

1. **Several runs, nominal path** 1 → 7 scripted: three plans launched, two of them by two processes at once; three addresses,
   three worktrees, three merges, three closures, nothing left. A talk beside them takes no slot. With one plan, nothing has
   changed but what `status` shows.
2. **Last slot**: two launches at once for one slot ⇒ one run, the other plan `queued`, nothing left of it; a failed start gives
   the slot back; `slots` read again at each launch, 3 without a file; lowered, no run stops; H goes over it and is told; a value
   that is no whole number above 0, or a file half written ⇒ O refused, by name, H warned, and everything else goes on: `wait`
   lives, signals go out, a go is judged. The same when the repository of a queued plan is gone, which refuses that plan only.
3. **Slot of a run that does not work**: dead, reported or waiting for the human ⇒ still counted and named; resumed while every
   slot is taken ⇒ accepted; closed or abandoned ⇒ free.
4. **Queue and wake-up**: order of the gos; a go given while its plan cannot start says what it waits for and is never signalled
   as late once acknowledged. A plan that waited and can start is named to O by `slot-free`, in order, once each time it becomes
   possible: a run closed, one abandoned by H in a terminal, a start that failed, a prerequisite `done` whose run is still open, a
   number raised. Never two such notices open; closed by T when nothing can start and nothing waits for an act of H. A go
   withdrawn while `queued` ⇒ absent from it and launch refused; withdrawn and launched at once ⇒ one of the two orders, never a
   run without a go. A queued plan that waits for an act of H (changed on the trunk, a prerequisite `abandoned`, unreadable) ⇒
   named to O once with its reason, even alone, not again when slots fill and free, and the ones behind it start.
5. **Prerequisites** (F7): refused, H included, until each one is `done`; one never submitted or `abandoned` ⇒ refused and named;
   `done` ⇒ the wake-up names the dependent; itself in `requires`, or a word that is no id ⇒ the plan is refused.
6. **One heavy work at a time**: three runs that check and merge at once, and one session that does both ⇒ never two at work,
   measured from inside the commands; the wait takes nothing of the deadline of the reservation; the holder killed ⇒ its command
   is stopped and seen gone, then the next one goes on, within 5 seconds; a waiting command killed ⇒ nothing is left; a framing
   lands without waiting.
7. **The trunk stays green** (scenario S): merged after another run ⇒ prepared on its merge, one round; green alone and red
   together ⇒ `tests-red`, trunk unmoved, both when the criterion of the second plan shows it and when only a test of the first
   one does, again after the trunk is merged into the branch with nothing corrected, and at a second merge of the same run; trunk
   not moved since the base ⇒ nothing is played twice; the tests of others do not make up for a work without a test, or whose
   tests are all skipped; a framing that lands during the tests ⇒ a new round; same lines changed ⇒ `merge-conflict`, solved,
   landed, no commit lost.
8. **Red beside others**: red then green beside another live run ⇒ green; red twice ⇒ one failure; red with one live run ⇒ no
   second try; the preparation and both tries, each at its longest, hold within the reservation.
9. **Same files**: scopes that share a file, or a pattern ⇒ named by `launch` and `status`, launched all the same; else silent;
   two repositories never.
10. **Orchestrator gone** (scenario T): killed with two live runs ⇒ both report, a third plan does not start; the new one gets
    both reports, closes both, launches the third.
11. **Several gates**: open in two runs and in `MAIN` ⇒ all in `status` with their session, the oldest first; one answered, or one
    session closed ⇒ the others unchanged.
12. **Registry unchanged**: same schema number and same tables as 2a; a registry written by 5a is opened by 2a; an unreadable
    plan, or a repository that is gone, does not stop `status`.

Version **5b**:

13. **Requests between two live runs**: asked, answered, noted on both plans, seen by O and never waking it; the asking run closed
    ⇒ the rules of 2b.
14. **Heavy commands** (F15): 40 commands of `jorch-heavy` at once, beside a check and a merge ⇒ never more at work than the stock,
    children included; the command killed ⇒ its place comes back once its children are gone; one that does not end ⇒ `status` shows it,
    nobody is told, and it is killed after 60 minutes; one inside a check, or inside another one, does not wait for itself. The merge
    goes first. Another program at work, when H has named how to see it ⇒ a work waits for it, 30 minutes at most.
15. **Priority**: a plan put first by H is the first proposed; refused from a session.
16. **Cost**: taken out, see criteria 6 to 9 of [Cost and small task in detail](#cost-and-small-task-in-detail).

Outside CI, for **each** version (recorded findings):

17. **Coverage table** published. 5a: F7 partial (orphans and cycles come with increment 4), F15 partial. 5b: F15 partial
    by design: an agent may run a heavy command without saying so, and the CI does not wait.
18. **Host check** on a workstation, with the real harness: two runs started at the same time, each woken by its own notices, one
    killed and resumed while the other merges; replayed on the released version.
19. **Size**: core files and total published; a mark, not a block: the size when the version starts, + 250 lines for 5a and + 230
    for 5b.
20. **Real use.** 5a: two real independent plans at the same time, launched by O after their go, merged and closed without H
    having to unblock anything. 5b: one real request between two runs.

### Tasks

The executable breakdown is in the plan of the increment.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T1 | 5a | Slots, queue, prerequisites, warning | implement | version 2a | criteria 2, 3, and 5, 9, 12 but for what `status` and the wake-up show |
| T2 | 5a | One heavy work at a time, criterion on the merge, second try of a red | implement | T1 | criteria 6, 7, 8 |
| T3 | 5a | Wake-up of the orchestrator, status | implement | T2 | criteria 4, 11, and the rest of 5, 9, 12 |
| T4 | 5a | End-to-end scenarios, host check, coverage | test | T3 | criteria 1 to 12, 17, 18 |
| T5 | 5a | Session sheets and guide | edit | T3 | guide followed on a dry run |
| T6 | 5a | Fresh review, release notes | review | T4, T5 | no open critical finding; criterion 19 |
| T7 | 5b | Heavy commands of the agents: `jorch-heavy`, and one stock for all heavy works | implement | T6 | criterion 14 |
| T8 | 5b | Requests between runs, priority; the cost and its criterion 16 come earlier, see [Cost and small task in detail](#cost-and-small-task-in-detail) | implement | T7, version 2b | criteria 13, 15 |
| T9 | 5b | Scenarios, sheets, fresh review, release notes | test, edit, review | T8 | criteria 13 to 15, 17 to 19 |

**If the increment slips**, cut in this order, each cut recorded here. In 5a: the name of the plan in the window; the warning on
shared files; the second try of a red check; `requires` (the go of a dependent plan is then given once the first one is closed).
In 5b: priority. Never cut: the count in the transaction that reserves, one merge at a time, the merge judged with what
landed beside it, the slot kept by a dead run, the go before each plan.

## Increment 6 in detail

### Three versions

Increments 6 and 7 are cut again into four deliveries, by what each one needs. `6a` stands for the first two. H has separated them on 24
December 2026, after a review that attacked the first text on paper: the push first, and small; the reading of the CI just behind it.

| Version | What daily use gains | What stays by hand until the next one |
| --- | --- | --- |
| **6a-1** Push | The trunk leaves the workstation by itself after a merge; a branch that holds a secret does not land | the CI is not read, and `status` says so. H gives the setting to no repository whose CI runs on its trunk branch: a red would pass in silence there |
| **6a-2** CI | A red on the trunk is told once, with the merges since the last green (criteria 7 and 8). The second try, the owner job by job and the question to H (criteria 9 to 11) are decided once it has been used | a red is repaired by a new plan, or by a revert made by hand |
| **6b** Revert | A merged work is taken back out by one act; the plans that depend on it are held, played again, and only the red ones are done again | - |
| **7** Publication and MR | no date: see [Increment 7 in detail](#increment-7-in-detail) | - |

What H has decided is listed in the plan of the increment, with what each version takes for granted. H has accepted that plan, so the rules
of 6a-1, on 24 December 2026. Criteria 7 and 8 of 6a-2 have their plans, `trunk-ci-read`, `trunk-ci-light` and `sheets-and-guide`; 6b waits
for its own. 6a-1 needs the version of the several repositories, for the name of a repository (item 6 of
[Order](#order)), and nothing of increment 4. 6b comes after increment 4: it takes back "this task is done" and "this plan is accepted",
two facts that increment 4 writes.

### Scope of 6a-1

- **Named by H.** `push` in `config.json` of the state folder gives, for each repository, one remote, the exact address that git pushes
  to there, as `git remote get-url --push` prints it, and its forge: `{ "push": { "<name of the repository>": { "remote": "origin",
  "address": "<address>", "forge": "gitlab" } } }`, or `github`, or `none`. Read at each use. Without it nothing is pushed, as before.
  It is not in the project file: a plan could then change where the code goes. When git would push to any other address, or to several,
  nothing leaves (`other-address`), whatever has changed: the remote, a setting of git, or the repository that bears this name. A
  credential that git keeps in the address is left out of the setting and of the comparison, and is never shown.
- **The first push is made by H**, whether the branch is on the remote already or not. `jorch push <name>` makes every check, shows the
  project, its branches, how many commits and which files would leave, and **sends nothing**; with `--first`, it sends, and creates the branch
  if it is missing. From then on T pushes by itself. It is about one folder, one trunk and one address: a repository moved, copied or given
  another name, another trunk or another address wait for H again (`first-push`). T alone never creates the branch (`no-branch`).
- **When.** T looks at a trunk that has moved since the last try: a merge of a run or of a framing that the remote is not seen to hold is a
  push to make. T finds it in git, among the merges that it has recorded before landing them, so a call killed right after the landing
  forgets nothing. A live `wait`, whichever looks first, starts the push within seconds, as a short process in a group of its own: neither an
  item to deliver nor the closure of a session cuts it short. An idea, or a commit that H adds to the trunk, leaves with the next push, or
  with `jorch push`.
- **What.** The newest merge that T has landed, to the branch of the same name, **never by force**. With it leaves every commit that it
  contains and the remote lacks, and so each file that a branch has added and then removed. Neither a tag, nor the commits of a
  submodule, nor a file of Git LFS towards another server leaves with it, whatever the settings of git or a `.lfsconfig` say.
- **Secrets.** Once a repository has made its first push, a branch whose commits hold a secret does not land: only its session has it, and
  corrects it there. This goes on when the first push has to be made again, as long as the last commit seen on the remote is known; else each
  merge says that it was not scanned. The same scan is made of every commit that would leave, its message included, before each push. A false
  secret waits for the yes of H.
- **Private only.** T asks the forge at the host of the address where git really pushes, and believes only an answer that names the same
  host and the same path. It pushes nothing unless the project is private: a push towards a public is an act of H. A project that its
  forge copies to a public one counts as public: H leaves it out of the setting. With `none`, nobody can be asked: the setting, which
  holds the address, is the word of H that this remote is private.
- **CI.** 6a-1 does not read it, and `status` says so, with a link to the project.
- **`jorch push [<name>]`**, by O or H, does at once what is left to do, and always looks at the remote. By H, it sends the head of the trunk,
  with what H has added after the last merge. It is never needed on the nominal path, but for the first push.
- **Refused**: a push by force; a push to a public or internal project; reading the CI (6a-2); a revert by jorch (6b); a merge request (7).

### Full path of 6a-1

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | H names the remote by its address, once | H | - |
| 2 | H runs `jorch push`, reads, then runs it with `--first` | H | every check of step 4; shows what would leave and where; at the second call, sends, and notes what the remote holds |
| 3 | S integrates | S | no secret in the commits of its branch, then the merge lands as before |
| 4 | A live `wait` starts the push | T | instruction, address, remote, secrets, private; sends the newest merge; **looks at the remote** and only then says `pushed`, for every merge that it now holds |
| 5 | S reports, O closes | S, O | neither waits for the push |
| 6 | Something holds the push back | T | `push-blocked` to O, once for each reason; tried again at the next merge, or after 10 minutes. `status` says what has not left, and why |

### Hard cases of 6a-1

Each has one rule and one test, named by its criterion.

| Case | Rule | Criterion |
| --- | --- | --- |
| T dies between the push and its record | The record follows what the remote is seen to hold, never the exit code. The next one looks first: there, it says `pushed` and sends nothing. | 2 |
| A push is stopped at its limit, or killed | It has written when it began. The next look finds that mark too old, tells it, and leaves the next try to 10 minutes later. A push made by hand has a limit too. | 2 |
| Several merges land while one push is under way, or the network is down | The next push takes the newest one, which brings the others. Each is `pushed` once the remote holds it. | 3 |
| The remote holds commits that the trunk lacks | Nothing is overwritten and the trunk does not move: `push-blocked`, to O, with the commits. H, or a plan, merges them into the trunk. Then the newest merge that T has landed goes when it contains what the remote holds, else the head of the trunk. Work goes on meanwhile. | 4 |
| The remote no longer holds a commit that it was seen to hold, and that the trunk still has | Somebody took it off (`taken-off`): nothing leaves, and H is told. It goes again once the trunk no longer has it either, or when H runs `jorch push`. What H pushes by hand and takes off before T has looked is not seen. | 4 |
| The trunk branch is not on the remote: a first push, or a request that has deleted its source | `no-branch`, told apart from a server that does not answer. `jorch push --first`, run by H, makes it, whether a merge has landed since or not. The scan then leaves out what the remote was last seen to hold, and what its main branch holds, read first; its exceptions come from the former, else from the latter. | 4 |
| H rewrites the trunk, as to take a secret out of it | The merges that T has recorded may no longer be there, and T alone would send nothing: H is told to run `jorch push` (`rewritten`). That call ends the alert, even when nothing was left to send. `status` counts every commit that has not left, whoever made it. | 4 |
| H has copied the address of another project, as in a folder made by a copy | The address agrees, and T cannot tell: such a folder even knows the last commits of that project. This is why the first call sends nothing. It shows the page of the project, its branches, and whether this repository knows the last commit of any of them. | 6 |
| A secret in the commits of a branch that asks for its merge | The merge is refused (`secret`), with the commit, the file, the line and the rule, never the text. S rewrites its branch, which nobody else has: the trunk never holds the secret, and no later run brings it back. Without a scanner: a warning, and the merge goes on. | 5 |
| A secret on the trunk all the same: an idea, a commit of H, a merge from before the first push | Not pushed, and H is told in the same way. The trunk is not cleaned by T: H removes it, or says that it is none. A run begun before the cleaning would bring it back: its merge is refused. | 5 |
| A false secret | The session that is refused, or O for a push, asks H (`jorch gate ask secret`): "It is a secret", or "It is none". The yes frees these findings, each by its commit, file, rule and line, and nothing else. It is kept with the answers of H. | 5 |
| An exception, or a setting of the scanner, that the remote does not hold yet | Not read, in a checkout or on the trunk: the work that brings a secret could bring its excuse. Nor is a `gitleaks:allow` mark in a line. Once the remote holds it, it counts, for a branch older than it too. | 5 |
| An exception that lands first and alone, before the secret that it excuses | It counts once it has left: this is a limit. The report names to O a branch that changes what the scanner excuses. | 5 |
| The rules that the remote holds cannot be used: they name another file, which would be read in a checkout, or the scanner does not understand them | The rules of the scanner itself, with no exception, which is stricter; it is said. The push that repairs them can then leave. | 5 |
| No scanner on the machine; a scan that fails | Not pushed: H is told what to install, or it is tried again. The scanner reads the commits from an empty repository that borrows them: no setting, attribute or replacement of git, of H or of this repository, can hide a text from it. An error line is a failure, whatever the exit code. A scan that has read nothing is a failed one only when git counts an added line in the range: a rename, a deletion or a changed right alone leaves. At a merge, a scan has 2 minutes, then a warning. | 5 |
| A false secret, already declared, comes back in the merge of an older branch | Not seen again: of a merge, only what it brings itself is read. | 5 |
| A remote that pushes to another address than the one it fetches from, or to several; an address that git rewrites | What counts is where git really pushes, every setting applied: the one address of the setting, or nothing leaves. | 6 |
| The project becomes public; the forge does not answer | Asked before each push: refused from the next one on. No answer: tried again, not pushed, and told once it has lasted 30 minutes. | 6 |
| Signed out of the forge, or a project that it does not show | This is an answer, not a silence: told at once, with the command that signs in, which is for H. | 6 |
| The server refuses, as for a protected branch; a hook refuses | Told at once with its words, quoted. Tried again at the next merge, or by `jorch push`. | 6 |
| A `.lfsconfig` or a setting names another server for the files of Git LFS | They go to the server of the address that H has named: T gives it to git at each push. | 6 |
| A second repository names the same project and the same trunk | The newcomer is refused (`same-address`): each would block the other in turn. | 6 |
| A credential that needs the human (locked key, password) | T never waits for a prompt, and opens no window: its push fails, and H is told. `jorch push`, run by H in a terminal, lets git ask there. | 6 |
| A plan that waits for the `acceptance` of H | What lands is pushed, and nothing else is looked at. The work of a plan of one task lands only after the yes of H: before it, there is nothing to push. The first tasks of a larger plan land before that yes, and are pushed like any merge. | 1 |
| A file outside the scope of its plan, in any commit of the branch, even one that a later commit removes | It leaves with the merge. `jorch task check` names it, so that S takes it out of its branch in time, and the report names it to O. Nothing waits. | 12 |
| No session is open, or H closes the last window just after a merge | Nothing starts by itself: a push begun goes on to its end, another waits for the next live `wait`, or for `jorch push`. `status` says how many commits are on this machine only. | 12 |

### 6a-2 in short

Its plans, for criteria 7 and 8, were written before `push-trunk` was merged. `trunk-ci-read` and what is now in `sheets-and-guide` were read again against its code on
26 December 2026; `trunk-ci-light` still names what is to be read again before its go.

- **Read** through the command of the forge that H is already signed in to, `gh` or `glab`: no token goes through jorch. With `none`, the
  push is made and the CI is never followed, and `status` says so.
- **A red is told once** to O, with every merge since the last green; `status` shows it. A later push that is still red tells nothing more:
  `status` adds its merges. The next green ends it. **Nothing is held back**: launches and merges go on.
- **To be decided after some use**: played once more by the forge before it is told; an owner, job by job; a question to H, a warning at
  each launch and each merge.

| Case | Rule | Criterion |
| --- | --- | --- |
| No CI on this branch, or a CI that never ends | None seen after 5 minutes: `none`. No end after 3 hours, cancelled, or waiting for a hand: `unknown`. Neither is green nor red, and `status` says which. | 8 |
| The forge cancels the pipeline of the push before | `unknown`: the guide says how to turn that off. | 8 |
| A request is open on the trunk branch, and the forge then runs its CI on the request only | `none`: only a run started by a push of the branch counts. The guide says how to keep one while a request is open. | 8 |
| Red by chance | Played once more by the forge; green then: green, and `status` counts it as unstable. | 9 |
| Red already before this merge | The owner of a red job is the first push of the reds of **that job** that still go on. A later merge is not blamed for it. | 10 |
| A push that brings several merges, a first push, a result that is missing between green and red | T names every merge that it may be, and blames none: O owns it. | 7, 10 |
| The fix lands and the job is still red | The notice stays, and says after which merge it was still red. | 10 |
| H is away when it turns red | The question waits: O asks it when H writes next, as for a go. `status` shows it first. | 11 |

### Scope of 6b

- **One act**, `jorch revert <plan>`: by H, or by O on the answer of H. It takes out the merges of the last landing of this plan; with
  `--from <task>`, those of this task and of the later ones, which are built on it. O alone reverts nothing.
- **Prepared, tested, then landed**, like a merge: the inverse of each merge, from the last one to the first, computed without a checkout,
  tested on the last commit, then one move of the trunk. The history keeps both.
- **The plan** goes back to the queue, or to no go, as H has chosen. Nothing proven before counts again.
- **The plans that depend on it**, through `requires`, are never reverted in cascade (decision C4).
- **Refused**: the revert of a plan whose session is open; of a merge that no run made; a rewriting of the trunk, pushed or not.

### Full path of 6b

| # | Act | Decides | T checks and writes |
| --- | --- | --- | --- |
| 1 | The question about a red, which 6b brings if 6a-2 has left it out, has two answers more: revert and do it again; revert and wait | H | - |
| 2 | O, or H, runs `jorch revert` | H | session closed, merges found; the inverse prepared and tested |
| 3 | It lands | T | in one transaction: the integrations `reverted`; the plan `queued` or `no go`; its dependents marked; one push to do |
| 4 | The plan runs again | O | a new session, from the trunk, told what was taken out, why, and how to get the former work back |
| 5 | It is `done` again | S | O is told which dependents to play again, in order |
| 6 | `jorch revalidate` | O | plays their criteria on the trunk: green, valid again; red, `queued` under its go |

### What becomes of the plans that depend on a reverted one

| State of the dependent | What T does | Held until |
| --- | --- | --- |
| `queued` | not launched (the check of 5a) | the prerequisite is `done` again |
| running | goes on; its merge is refused (`prerequisite`), its commits stay on its branch | the same |
| `done` | stays on the trunk, `validity` `suspended`, and so do its own dependents; it satisfies no `requires` | its criterion is green again on the trunk |
| `done`, then red when played again | `queued` when its go still holds, else `no go`; its merge is not taken out | done again |
| waiting for `acceptance`, its work not landed | like a running one; a yes already given holds as long as its work has not changed | the prerequisite is `done` again |
| waiting for `acceptance`, its first tasks landed | the same; what has landed stays, and its tests are played at its next merge | the prerequisite is `done` again |

The push of the trunk is **not** held back for a suspended plan: the trunk is one line, the revert has to go out, and the dependents are
in what the remote already holds, or leave with the revert, in one push. Only a publication is (increment 7). The model says otherwise
today: see "6b, in short" in the plan.

### Hard cases of 6b

| Case | Rule | Criterion |
| --- | --- | --- |
| A later merge has changed the same lines | `revert-conflict`, with the files: nothing moves. H chooses again: a plan that fixes, or a plan that does the revert by hand. | 17 |
| Runs whose merge is refused hold every slot, and the reverted plan finds none | Its launch by O is refused (`no-slot`), and `status` says that it is what the others wait for. H may launch it above the number, as in 5a. | 22 |
| The trunk without this work is red | Not landed; H is told which tests are red, and whose. Asked again, H may say "all the same": it lands, and the red is written with it. | 18 |
| The former branch is merged again after the revert | Git finds it already merged and brings nothing: `nothing-to-merge`. The new run is told the commit whose inverse brings the work back. | 19 |
| A run that started before the revert merges after it | The work taken out does not come back through its branch. Its tests are played on the merge, as in 5a. | 19 |
| T dies between the move of the trunk and the record | The prepared commit is written first: found on the trunk, the record is finished; not found, nothing has happened. | 20 |
| A second revert, of a dependent, while the first one is not repaired | The two add up: a plan is valid once every prerequisite is `done` and its own criterion is green. | 22 |
| The text of a dependent has changed since | Its go no longer holds: `no go`, and H is asked. | 23 |
| Reverted, then given up by H | `abandoned`: its dependents are orphans, by the rule of increment 4. | 23 |

### Exit criteria

Criteria 1 to 12 and 16 to 23 are tests in CI, with the fake harness, a bare repository as the remote, and false `gh`, `glab` and scanner
commands that play recorded answers. Version **6a-1**:

1. **Nominal path** 1 → 5 scripted: three runs land, the remote holds the three merges, `jorch status` says that each is `pushed`, the
   reports are `OK`; a remote that takes a minute delays neither `jorch integrate`, nor an item to deliver, nor a report, nor a closure. A
   plan of one task that waits for its `acceptance` ⇒ no push; the yes, then the merge ⇒ one push. Without the setting ⇒ no push, no
   network call, no scan, the same end state as before. The setting without a first push ⇒ nothing leaves, told once; `jorch push` by a
   session ⇒ refused; by H ⇒ project, commits and files shown, nothing sent; with `--first` ⇒ sent, branch made.
2. **Crash**: the `wait` ended by an item to deliver, or its session closed, during the push ⇒ the push goes on to its end; the push killed
   before, during and after the sending ⇒ the next one ends in the same state, one commit on the remote; two that start at once ⇒ one
   sends; a hook that leaves a process behind ⇒ the next push is not held; a push without an end, started by T or by hand ⇒ stopped at its
   limit, its hook included, told by the next look, and not started again at once.
3. **Order**: the remote out of reach during three merges, then back ⇒ one push, and the three are `pushed`; a framing that lands during
   the tests of a run ⇒ the last one to land leaves, with the other; the next try just before and at its deadline; told once when it lasts
   30 minutes, and not again once O has acknowledged it. A call killed between the landing and its record ⇒ the merge leaves all the same.
   An idea alone, or a commit of H after the last merge ⇒ no push; it leaves with the next one.
4. **Remote ahead**: one commit made on the forge ⇒ nothing overwritten, both branches where they were, `push-blocked` once, launches and
   merges go on; once merged into the trunk by the hand of H, with no other landing ⇒ everything leaves by itself. The branch moved back on
   the remote while the trunk still holds what was there ⇒ nothing leaves, H told; taken off on both sides ⇒ the next merge leaves; the branch
   gone ⇒ `no-branch`, and `jorch push --first` by H makes it; both again with no merge since ⇒ the same; the trunk rewritten with merges not
   sent yet ⇒ H told, then all leaves, and an idea after that ⇒ not told again. No command of jorch holds `--force` nor a `+` refspec; with
   `push.followTags` and `submodule.recurse` set, a tag and a submodule on the way ⇒ neither leaves.
5. **Secret**: planted in a branch, in a commit, in one corrected by the next one, in a merge commit only, in a commit message ⇒ merge
   refused, trunk unchanged, the text in no output, notice or registry row; the branch rewritten ⇒ merged; a run begun before H has cleaned
   the trunk ⇒ refused. The same planted on the trunk ⇒ remote unchanged. An exception that the remote already holds ⇒ accepted, and still so
   for a branch older than it; an exception, a setting or a `gitleaks:allow` mark that comes with the secret or stays in a checkout ⇒ refused
   until H frees it; freed ⇒ this finding passes at the merge and at the push, another one beside it does not. A setting of git that hides a
   text from the scanner (colours, format, attributes, `git replace`) ⇒ still found; an image, a rename, a deletion or a changed right alone ⇒
   pushed; planted in a merge of three parents ⇒ found; a second secret while the first one waits ⇒ told too; the scanner missing ⇒ merged
   with a warning, not pushed, told once; an unreadable range, for which the scanner ends with 0 ⇒ not pushed; rules that name another file ⇒
   those of the scanner are used, and the push that repairs them leaves; the repository moved ⇒ a branch with a secret is still refused.
6. **Address and private**: `origin` changed, a rewriting by `pushInsteadOf`, two addresses, or the name given to another repository ⇒
   nothing leaves; the address of another project ⇒ the first call shows it and sends nothing; the folder copied or moved, the address or the
   trunk changed ⇒ `first-push` again; a second repository on the same project ⇒ refused. `public`
   and `internal` ⇒ refused, by both commands; the same path on another host ⇒ the host of the address is asked; an answer that names
   another project ⇒ refused; a forge that does not answer ⇒ tried again, not pushed; signed out ⇒ told at once; `none` ⇒ pushed.
   `.lfsconfig`, `lfs.url` or `lfs.pushurl` naming another server ⇒ the files go to the one of the address. A setting that cannot be read,
   or an unknown forge ⇒ nothing pushed, H warned, everything else goes on; a remote that asks for a password ⇒ fails within its limit, no
   process left, H told; asked in the terminal of H.
12. **Held, forgotten, seen**: an instruction that blocks `push` or `all` ⇒ no push, the merges go on, everything leaves when it ends; scope
    of one plan ⇒ a range that holds a merge of this plan; no session open ⇒ `jorch push` in a terminal does what was left, and `status`
    said it. A file outside the scope, added then removed ⇒ named by `jorch task check` and by the report, and merged.

Version **6a-2**, criteria 7 and 8 first, 9 to 11 if H wants them after some use:

7. **CI read**: running, green, red for each forge, on the full commit and on this branch; a run started by another event, a job allowed
   to fail ⇒ not counted; several workflows ⇒ green when all are; an error text given with exit code 0 ⇒ no result; a red ⇒ told once, with
   every merge since the last green.
8. **No result**: none, cancelled, waiting for a hand, never ending ⇒ neither green nor red, tested just before and at 5 minutes and 3
   hours; one reader at a time whatever the number of live `wait`s, and none of them delivers later than without it.
9. **Second try**: red then green ⇒ green, unstable; red twice ⇒ red, and the state read before the second try has begun is not the second
   red; a second try refused by the forge ⇒ red, "played once".
10. **Owner** (F14): green, red, green, red ⇒ the merge that began the last series; an old red job and a new one ⇒ one owner each; two
    merges in one push, no green before, a missing result between ⇒ every candidate named and none blamed; a fix that leaves the job red ⇒
    said, same notice.
11. **Question**: worded by T, asked by O only; two answers; the red over before the answer ⇒ lapsed; an answer starts nothing by itself.
    Meanwhile launch, merge, report and closure are accepted, the first two with one line of warning.

Outside CI, for **each** version (recorded findings):

13. **Coverage table**: 6a-1, no class of failure becomes full by it; 6a-2, F14 full with criteria 9 to 11, still partial with 7 and 8 alone; 6b, scenario G full, F7 full with increment 4.
14. **Host check** with the real commands, on a private throwaway project of each forge made by H: 6a-1, a first push, a push after a merge,
    a push that outlives the closure of its session; 6a-2, green, red. It pins what the framing has not tried. For criteria 7 and 8, the framing
    has read a green and a red of both forges; the first pushes of jorch with its light CI, looked at by H, stand for the rest on GitLab. On GitHub, the code that
    ships meets the real `gh` at the first private project of H that uses it: a known limit until then.
15. **Size**: a mark, not a block: the size when the version starts, + 280 lines for 6a-1, + 60 for 6a-2 without criteria 9 to 11, + 400 for
    6b. **Real use.** 6a-1: one week in which nobody pushes the trunk of a private project by hand. 6a-2: one real red, told. 6b: one real
    revert, or a rehearsed one on a copy if none is needed.

Version **6b**:

16. **Nominal path** 1 → 6: scenario G, with a chain A, B, C; A reverted after its push ⇒ B and C suspended, D, which requires none of
    them, untouched; A done again ⇒ B then C played; only the red one is done again.
17. **Inverse**: same tree as the one of `git revert`; a plan of several merges ⇒ taken out from the last to the first, in one move of the
    trunk; a conflict ⇒ trunk, registry and remote unchanged.
18. **Tested**: red ⇒ not landed, tests named; insisted by H ⇒ landed, evidence red; insisted by a session ⇒ refused.
19. **Work back**: the former branch merged again ⇒ `nothing-to-merge`; the inverse of the revert ⇒ the work is there; a branch older than
    the revert ⇒ its own work only.
20. **Crash** at each step ⇒ no trunk reverted beside a plan still `done` once the next command has run.
21. **Rights**: O without the answer of H ⇒ refused; a run, a talk ⇒ refused; an answer used once; the plan reverted has a live session ⇒
    refused, with the command that closes it.
22. **Dependents**: each line of the table above; two reverts at once; `suspended` satisfies no `requires`; the merge of a live dependent
    is refused, then accepted without a new review when nothing has changed; every slot held by such runs ⇒ the reverted plan named as
    what they wait for, and launched by H.
23. **Go**: "do it again" ⇒ `queued` at the same revision; "wait" ⇒ `no go`; changed text ⇒ `no go`; given up ⇒ orphans.

### Tasks

The executable breakdown is in the plan of the increment. For criteria 7 and 8 of 6a-2, T4 to T6 have no run of their own: the tests are in
`trunk-ci-read`, the coverage and the guide in `sheets-and-guide`, and each run has its fresh review.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T1 | 6a-1 | Trials on the forges; setting, scan and refusal at the merge; push | implement | several repositories | criteria 1 to 6, 12 |
| T2 | 6a-2 | CI of both forges; a red told once; the light CI of jorch | implement | T1 | criteria 7, 8 |
| T3 | 6a-2 | Second try, owner of a red, question: if H wants them | implement | T2, used for a while | criteria 9 to 11 |
| T4 | 6a-1, then 6a-2 | End-to-end scenarios, host check, coverage | test | T1, then T2 | criteria 1 to 6, 12 to 14, then 7 to 14 |
| T5 | 6a-1, then 6a-2 | Session sheets, guide | edit | T1, then T2 | guide followed on a dry run |
| T6 | 6a-1, then 6a-2 | Fresh review, release notes | review | T4, T5 | no open critical finding; criterion 15 |
| T7 | 6b | Inverse, act, new run | implement | T6, increment 4 | criteria 17 to 21, 23 |
| T8 | 6b | Dependents: suspended, held, played again | implement | T7 | criteria 16, 22 |
| T9 | 6b | Scenarios, sheets, fresh review | test, edit, review | T8 | criteria 13 to 23 |

**If the increment slips**, cut in this order, each cut recorded here. In 6a-1: the files outside the scope named commit by commit; the
message of a commit read by the scanner; GitHub or GitLab, whichever is not in daily use. In 6a-2: everything but a red told once. In 6b:
`--from`; the revalidation by jorch (each dependent then waits for a yes of H). Never cut: the address that H has named, no force, the look at
the remote before `pushed`, private only, the scan, a red that holds nothing back, the revert tested before it lands, the dependents that are
suspended.

## Increment 7 in detail

**No date.** H has decided that a piece of it is built only once its absence has been a real hindrance several times. What it holds is
proposed as a whole and has not been discussed: it is framed again before any plan. It has two halves that do not need each other:
**publication** first, since every project publishes; **merge requests** only for repositories that refuse a push.

### Scope

- **Publication.** A plan may say `publication: yes`. Its run prepares, T checks, H acts, T observes. The final act, a public push, a tag
  or a package, is never done by T, nor by a session.
- **What T proves**: the order (the release merge first, the tag after), and that the tag names a commit of the remote trunk whose CI was
  green, not one of a stale checkout.
- **A separate public repository**, with a history of its own, is one more remote where T looks: the tool that fills it stays outside
  jorch.
- **`MR` mode**, set by H for a repository, beside `push`: a merge lands on the forge instead of the local trunk. S prepares and tests as
  before, T pushes the branch and opens the request, and the merge is done on the forge.
- **Refused**: a tag outside the remote trunk; a public push by T; a publication while a plan it holds is `suspended` or the trunk is red;
  both modes at once on one repository.

### Full path

| # | Half | Act | Decides | T checks and writes |
| --- | --- | --- | --- | --- |
| 1 | Publication | The work of the plan is merged, pushed, and its CI is green | S, T | as in 6a |
| 2 | Publication | S asks the `publication` gate: what goes out, where, which commit, which commands | H | remote read again; commit on the remote trunk, green; no `suspended` plan in it |
| 3 | Publication | H runs the commands | H | - |
| 4 | Publication | T looks | T | the tag is there, on the agreed commit; the gate is carried out, the plan can be `done` |
| 5 | MR | S asks for integration | S | trunk read from the remote, merge prepared and tested, branch pushed, request opened once |
| 6 | MR | The request is merged on the forge | H, or the rule of the repository | T sees it, moves the local trunk forward, writes `integrated` and `pushed` in one act |
| 7 | MR | Refused or commented | H | S is given the words, and corrects |

### Hard cases

| Case | Rule | Criterion |
| --- | --- | --- |
| The tag is set before the release merge, or on another commit | Seen by T: the gate stays open, and H is told what is wrong and how to correct a tag that nobody has used yet. | 2 |
| The trunk moves between the yes and the act | The yes is about one commit. The tag on that commit is right; on a newer one, it is not. | 2 |
| H says yes and does nothing, or says no | Nothing is published; the plan stays not `done`; shown in `status`. On a no, H replans or abandons (scenario F). | 1 |
| A published work is reverted | The revert is a new commit and never moves a tag. H is told what was published with it. | 3 |
| The request waits for days | The session is closed and its slot is free; the plan waits, `running`, and its dependents wait. Words on the request open a new session on the same branch. | 5 |
| The forge squashes or rebases | The merge commit is not the one that was tested. T compares the trees: the same, it is accepted; else the criterion is played on the trunk. | 6 |
| The request is opened, then T dies | One request by branch: looked for before it is made. | 5 |

### Exit criteria

Tests in CI, with a bare repository and false forge commands, but for 7:

1. **Gate**: `publication: yes` ⇒ no `done` before a decided gate **and** an act observed; a yes alone, or a no, is not enough.
2. **Order and provenance** (F10 full): tag before the merge, tag on a commit of another branch, tag on a commit whose CI is red, stale
   local trunk ⇒ each refused or signalled, by name; the right one ⇒ recorded with its commit.
3. **Never by T**: no command of jorch creates a tag, or pushes to a public remote, whatever the setting; a trunk that is red or holds a
   suspended plan ⇒ the gate is not asked.
4. **Separate repository**: the tag is looked for on the remote that H has named, and its commit is not compared with the private trunk.
5. **MR, nominal**: one request, opened once after a crash; merged ⇒ local trunk forward, `integrated` and `pushed` at once; slot free
   while it waits; closed without a merge ⇒ the plan is not `done`, O is told.
6. **MR, other commit**: squash with the same tree ⇒ accepted; a different tree, green ⇒ accepted, red ⇒ red of the trunk, by the rule of
   6a-2.
7. **Real use** (finding): one real release of a project led by jorch; one merge request on a repository that refuses a push.

### Tasks

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | `publication` in the plan and in the gate, order, provenance, observation | implement | 6a, 6b, increment 4 | criteria 1 to 4 |
| T2 | `MR` mode: request, observation, session that comes back | implement | T1 | criteria 5, 6 |
| T3 | Scenarios, sheets, guide, coverage | test, edit | T2 | criteria 1 to 6 |
| T4 | Fresh review, release notes | review | T3 | no open critical finding |

**If the increment slips**, cut in this order: the squash with another tree (refused by name); the session that comes back on the words of
a request (a new plan instead); the whole `MR` mode, which becomes an increment of its own. Never cut: the final act by H, the provenance
of the tag.

**To ask H when it is framed**: who merges a request on a repository of their own; whether a plan whose request waits still counts for
what depends on it; which of their projects needs the `MR` mode at all.
