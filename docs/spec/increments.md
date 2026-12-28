# Increments

The [model](model.md) is designed top-down and built bottom-up, in increments. Each increment ends on a **released version**
(increments 2, 4 and 5 on two, 6 on three) that is used daily from its release on; the previous tooling for a job is retired only once the increment
has replaced it in real use. `H` the human, `O` the orchestrator, `S` a session, `T` the tool.

What is built is described in the [model](model.md), the [registry](../registry.md), the [guide](../getting-started.md) and the
[coverage](../coverage.md). This page has the order and the detail of what is left. A test comment such as "Criterion 7 of increment 5" gives
the number that this page had in version 0.2.0, where the detail of what was built can be read.

| # | Increment | Job delivered | Model concepts | Refused (outside the profile, refused without leftovers) | Exit criterion | Size |
| --- | --- | --- | --- | --- | --- | --- |
| 4b | Plans of several tasks | Order of work: one plan and one go for several tasks, several plans seen at once | Plan (several tasks in order, authorized revision under way), Task (one run each, finished or not), prerequisites across drafts, orphans, Epic (generated view + goal/DoD), Idea `framed` | tasks side by side, a prerequisite on a task, reverting a `done` plan (6b), publication (7) | F7, F8 and scenarios E and H in CI; one real size-M plan run end to end | M |
| 5b | The rest of the queue | Execution queues: H puts a plan first | priority | a limit of use (quota, hour, payer), a start by T alone, windows kept from one run to the next | criterion 15 | M for the whole of 5b |
| 6a-2 | The rest of the CI | A red of the trunk has an owner; the trunk branch has a light CI | the second try of a red, its owner job by job, the question to H; the light CI of the trunk branch | a red that holds work back | F14 full in CI with criteria 9 to 11 | S |
| 6b | Revert | Safe rollback after integration | `reverted`, re-arming, dependents held back, revalidation (C4, `validity` attribute) | rewriting the remote trunk, a red that holds work back, a revert decided without H | scenario G in CI: T suspends only the dependents of the reverted prerequisite, replays them in order, O relaunches only the red ones | M |
| 7 | Publication and MR | Towards a public: release sequence, then repositories that refuse a push. No date: built only if its absence is a real hindrance; content proposed, not discussed | `publication` gate (final act by H), sequence release MR → tag on a SHA of the remote trunk, `MR` Integration mode (A4) | tag outside the remote trunk, public push by T | F10 full (provenance and order) in CI | M |

What is built. Other texts use these names.

| Name | What it brought |
| --- | --- |
| **1** | one run end to end: go, launch, check, merge, report, closure |
| **2a** | speech: gates, talk and framing, silence signals |
| **5a** | several runs at a time, in slots, with `requires` checked at launch |
| **2b** | requests between sessions, instructions, capture of ideas |
| **3** | the handover |
| **4a** | the acceptance: H tries a result before its merge |
| **closing and ideas** | the former orchestrator proposed for closure, a yes given ahead, the ideas listed, read and set aside |
| **several repositories and the level** | one orchestrator for all repositories; the tier and effort of a plan |
| **the go in writing** | a go or a closure that H writes, without a question |
| **6a-1** | the push of the trunk, with its scan for secrets |
| **the small task** | a brief on the trunk, without a framing |
| **the cost** | the estimate of a plan, and what a closed session has used |
| **6a-2**, criteria 7 and 8 | the CI of the trunk, read; a red told once |
| **the heavy commands of 5b** | heavy works take turns, `jorch-heavy` included |
| **`jorch delegate`** | a brief about a repository handed to OpenCode |

**Rules for every increment.** This spec is updated before the code of the increment; state tests of the failure classes it
carries, with published coverage (partial is not green); list of core files and total line count published (criterion 6); a public
command of jorch replaced by the increment is removed in the same increment (no second path); code taken from an earlier project
is named, justified and tested in the plan of the increment, otherwise it is refused at review; the release of the increment is
distinct from its example run; `fix` rate followed for 28 days (criterion 7). From increment 1 on, the following increments are
built as much as possible with the latest released version (a series of one-task size-S plans, one go each); what it cannot do yet
stays with the previous tooling, and the gap is recorded as a friction of the increment.

## Order

Next: 4b, 6b, then the code that OpenCode would write. Then, without a date: the rest of 5b, criteria 9 to 11 of 6a-2, and 7. The light
CI of the trunk branch, of 6a-2 too, is not built.

The items below keep their number, which other texts cite: it is not their rank. The rest of **5b** and **7** stay in this spec, and a piece
of them is built only if its absence is a hindrance several times in real use. The order follows what the human misses every day.

10. **The CI (6a-2)**, what is left. The CI of `dev` is to be a light one, not built yet; the full one is for the
    merge request to `main`, which O opens, and merges when green, on the yes of H. The second try of a red, its owner and the question
    to H are [decided after some use](#6a-2-what-is-left).
11. **Plans of several tasks (4b)**: the "order" job; it needs Speech (`arbitration` gate, orphans) and 4a. C4 is not needed yet as long
    as no revert is managed.
12. **Revert (6b)**, the second half of increment 6: it takes back what 4b writes, the finished tasks and the plans that depend on them,
    and carries C4.
13. **OpenCode**, last. Code written by OpenCode for a repository is still to be framed. Nothing waits for it.
14. **Without a date**: the rest of the queue (5b), and publication and MR (7), replaceable until then by the final act of the human and a
    written procedure.

The plans of the increments are working documents: they are not published. The decisions of the human that
outlive a plan are in the [Decisions](model.md#decisions) of the model.

## 4b in detail

| Version | What daily use gains |
| --- | --- |
| **4b** Several tasks | One plan carries a whole piece of work: one go, tasks one after the other, each in a session of its own and merged by itself; a plan stopped or rewritten goes on where it was. An epic shows several plans at once |

4b needs 4a, which is built: the run of the last task asks the acceptance. What H has decided is listed in its plan, and the
[Decisions](model.md#decisions) of the model hold what outlives it; the rest of the rules below was proposed in that plan, and accepted
with it.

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

### Hard cases of 4b

Each has one rule and one test, named by its criterion.

| Case | Rule | Criterion |
| --- | --- | --- |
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

### Exit criteria of 4b

Criteria 5 to 13 are tests in CI with the fake harness, as for what is built.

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

Outside CI (recorded findings):

14. **Coverage table** published. F7 and F8 full, scenarios E and H full.
15. **Host check** on a workstation, with the real harness: a plan of two tasks, one go, the second session started by O alone. Replayed on
    the released version.
16. **Size**: core files and total published; a mark, not a block: the size when the version starts, + 280 lines.
17. **Real use**: one real plan of three tasks or more, of size M, from one go to its acceptance, without H having to unblock anything.

### Tasks of 4b

The executable breakdown is in the plan of the increment.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T4 | 4b | Format of several tasks, registry, launch of the next one | implement | 4a, 6a-1, 6a-2 (criteria 7 and 8) | criteria 12, 13, first half of 6 |
| T5 | 4b | End of a task: check, merge, report, closure, status | implement | T4 | criteria 5, 6, 9 |
| T6 | 4b | Stopped or rewritten: go, second failure, attempts | implement | T5 | criteria 7, 8 |
| T7 | 4b | Between plans: warnings, orphans, epic, idea | implement | T6 | criteria 10, 11 |
| T8 | 4b | Scenarios, host check, coverage | test | T7 | criteria 5 to 15 |
| T9 | 4b | Sheets, plan format, guide | edit | T7 | guide followed on a dry run |
| T10 | 4b | Fresh review, release notes | review | T8, T9 | no open critical finding; criterion 16 |

**If the increment slips**, cut in this order, each cut recorded here. In 4b: `idea` in a plan; the acceptance of an epic; the epic as
a whole, which then makes a small version of its own; the warnings on cycles and unknown prerequisites. Never cut: no merge without the yes
of H to that commit when the plan asks for it, one run at a time for a plan, the tests of the earlier tasks at each merge, a finished task
kept, the question of the go that says what will be done again.

## 5b, what is left

Built: requests between two live runs, by 2b, and the heavy commands. Left: the priority that H gives to a plan.

15. **Priority**: a plan put first by H is the first proposed; refused from a session.

## 6a-2, what is left

**The light CI of the trunk branch**: see item 10 of [Order](#order).

**The rest of a red.** What is built is in [the CI of a trunk](../registry.md#the-ci-of-a-trunk).

- **To be decided after some use**: played once more by the forge before it is told; an owner, job by job; a question to H, a warning at
  each launch and each merge.

| Case | Rule | Criterion |
| --- | --- | --- |
| Red by chance | Played once more by the forge; green then: green, and `status` counts it as unstable. | 9 |
| Red already before this merge | The owner of a red job is the first push of the reds of **that job** that still go on. A later merge is not blamed for it. | 10 |
| A push that brings several merges, a first push, a result that is missing between green and red | T names every merge that it may be, and blames none: O owns it. | 7, 10 |
| The fix lands and the job is still red | The notice stays, and says after which merge it was still red. | 10 |
| H is away when it turns red | The question waits: O asks it when H writes next, as for a go. `status` shows it first. | 11 |

Criteria 9 to 11, tests in CI with the fake harness, a bare repository as the remote, and false `gh` and `glab` commands that play recorded
answers, if H wants them after some use:

9. **Second try**: red then green ⇒ green, unstable; red twice ⇒ red, and the state read before the second try has begun is not the second
   red; a second try refused by the forge ⇒ red, "played once".
10. **Owner** (F14): green, red, green, red ⇒ the merge that began the last series; an old red job and a new one ⇒ one owner each; two
    merges in one push, no green before, a missing result between ⇒ every candidate named and none blamed; a fix that leaves the job red ⇒
    said, same notice.
11. **Question**: worded by T, asked by O only; two answers; the red over before the answer ⇒ lapsed; an answer starts nothing by itself.
    Meanwhile launch, merge, report and closure are accepted, the first two with one line of warning.

Outside CI (recorded findings):

13. **Coverage table**: F14 full with criteria 9 to 11.
14. **Host check** with the real commands, on a private throwaway project of each forge made by H: green, red.
15. **Real use**: one real red, told.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T2 | 6a-2 | The light CI of jorch | implement | 6a-1 | - |
| T3 | 6a-2 | Second try, owner of a red, question: if H wants them | implement | criteria 7 and 8, used for a while | criteria 9 to 11 |

Never cut: a red that holds nothing back.

## 6b in detail

| Version | What daily use gains | What stays by hand until the next one |
| --- | --- | --- |
| **6b** Revert | A merged work is taken back out by one act; the plans that depend on it are held, played again, and only the red ones are done again | - |

What H has decided is listed in the plan of the increment. 6b waits for its own plan. It comes after increment 4: it takes back "this task
is done" and "this plan is accepted", two facts that increment 4 writes.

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
| `queued` | not launched (the check at launch of the [Queue](model.md#queue)) | the prerequisite is `done` again |
| running | goes on; its merge is refused (`prerequisite`), its commits stay on its branch | the same |
| `done` | stays on the trunk, `validity` `suspended`, and so do its own dependents; it satisfies no `requires` | its criterion is green again on the trunk |
| `done`, then red when played again | `queued` when its go still holds, else `no go`; its merge is not taken out | done again |
| waiting for `acceptance`, its work not landed | like a running one; a yes already given holds as long as its work has not changed | the prerequisite is `done` again |
| waiting for `acceptance`, its first tasks landed | the same; what has landed stays, and its tests are played at its next merge | the prerequisite is `done` again |

The push of the trunk is **not** held back for a suspended plan: the trunk is one line, the revert has to go out, and the dependents are
in what the remote already holds, or leave with the revert, in one push. Only a publication is (increment 7). The
[model](model.md#integration) says otherwise today: it holds back the push too, until the dependents are valid again.

### Hard cases of 6b

| Case | Rule | Criterion |
| --- | --- | --- |
| A later merge has changed the same lines | `revert-conflict`, with the files: nothing moves. H chooses again: a plan that fixes, or a plan that does the revert by hand. | 17 |
| Runs whose merge is refused hold every slot, and the reverted plan finds none | Its launch by O is refused (`no-slot`), and `status` says that it is what the others wait for. H may launch it above the number, as the [Queue](model.md#queue) allows. | 22 |
| The trunk without this work is red | Not landed; H is told which tests are red, and whose. Asked again, H may say "all the same": it lands, and the red is written with it. | 18 |
| The former branch is merged again after the revert | Git finds it already merged and brings nothing: `nothing-to-merge`. The new run is told the commit whose inverse brings the work back. | 19 |
| A run that started before the revert merges after it | The work taken out does not come back through its branch. Its tests are played on the merge, as at every [merge](model.md#integration). | 19 |
| T dies between the move of the trunk and the record | The prepared commit is written first: found on the trunk, the record is finished; not found, nothing has happened. | 20 |
| A second revert, of a dependent, while the first one is not repaired | The two add up: a plan is valid once every prerequisite is `done` and its own criterion is green. | 22 |
| The text of a dependent has changed since | Its go no longer holds: `no go`, and H is asked. | 23 |
| Reverted, then given up by H | `abandoned`: its dependents are orphans, by the rule of 4b. | 23 |

### Exit criteria of 6b

Criteria 16 to 23 are tests in CI, with the fake harness, a bare repository as the remote, and false `gh`, `glab` and scanner commands that
play recorded answers.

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

Outside CI (recorded findings):

13. **Coverage table**: scenario G full, F7 full with increment 4.
14. **Host check** with the real commands, on a private throwaway project of each forge made by H.
15. **Size**: a mark, not a block: the size when the version starts, + 400 lines. **Real use**: one real revert, or a rehearsed one on a copy
    if none is needed.

### Tasks of 6b

The executable breakdown is in the plan of the increment.

| # | Version | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- | --- |
| T7 | 6b | Inverse, act, new run | implement | 6a-2 (criteria 7 and 8), 4b | criteria 17 to 21, 23 |
| T8 | 6b | Dependents: suspended, held, played again | implement | T7 | criteria 16, 22 |
| T9 | 6b | Scenarios, sheets, fresh review | test, edit, review | T8 | criteria 13 to 23 |

**If the increment slips**, cut in this order, each cut recorded here: `--from`; the revalidation by jorch (each dependent then waits
for a yes of H). Never cut: the revert tested before it lands, the dependents that are suspended.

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
| 1 | Publication | The work of the plan is merged, pushed, and its CI is green | S, T | as in [the push](../registry.md#the-push-of-a-trunk) and [the CI](../registry.md#the-ci-of-a-trunk) |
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
   [the CI of a trunk](../registry.md#the-ci-of-a-trunk).
7. **Real use** (finding): one real release of a project led by jorch; one merge request on a repository that refuses a push.

### Tasks

| # | Task | Role | Depends on | End criterion |
| --- | --- | --- | --- | --- |
| T1 | `publication` in the plan and in the gate, order, provenance, observation | implement | 6a-1, 6a-2, 6b, 4b | criteria 1 to 4 |
| T2 | `MR` mode: request, observation, session that comes back | implement | T1 | criteria 5, 6 |
| T3 | Scenarios, sheets, guide, coverage | test, edit | T2 | criteria 1 to 6 |
| T4 | Fresh review, release notes | review | T3 | no open critical finding |

**If the increment slips**, cut in this order: the squash with another tree (refused by name); the session that comes back on the words of
a request (a new plan instead); the whole `MR` mode, which becomes an increment of its own. Never cut: the final act by H, the provenance
of the tag.

**To ask H when it is framed**: who merges a request on a repository of their own; whether a plan whose request waits still counts for
what depends on it; which of their projects needs the `MR` mode at all.
