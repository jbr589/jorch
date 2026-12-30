# Orchestration model

This is the specification of jorch, the orchestrator built in this repository: concepts, relations, states, transitions and
the decider of every transition. Where the commands, guides or comments of jorch disagree with it, this file wins. It contains
no code. It was tested on paper against a set of real failures and an adversarial review
([`scenarios.md`](scenarios.md)); it is built in increments, and [`increments.md`](increments.md) has the order and the detail of what
is left.

**Purpose.** Take four jobs away from the human who runs the agents: managing **sessions** (launch, follow, close), managing
**context** (hand over at the threshold), managing the **order of work** (prerequisites) and managing **execution queues**
(slots). The human keeps only the **gates**.

**Deciders** (the letter in front of each transition): **H** the human, in the session where the question is asked; **O** the
orchestrator; **S** the session concerned; **T** a tool, on a written mechanical criterion. A transition without a named
decider does not exist. **Deciding** and **writing** are distinct: the registry is written only by T, on the decider's act.

## Concepts

| Concept | Kind | Short definition | State lives in | Decides | Writes |
| --- | --- | --- | --- | --- | --- |
| Orchestrator | session role | Holds the queue, launches and closes, reads the reports. | registry (lease) | H, S, T | T |
| Idea | object | Unstructured need, captured without analysis. | repository | S or H capture; H decides | T |
| Plan | object | Tasks, definition of done (DoD), prerequisites. A single task is a size-S plan. | repository (text) + registry (execution) | S (framing), O (brief), H, T | S (repository), T (registry; repository for a brief) |
| Task | part of a plan | One step, done in a session of its own by a fresh typed agent, with a verifiable end criterion. | definition: repository; state: registry | S, T | S, T |
| Queue | registry view | Authorized plans, their order, the execution slots. | registry | H (go, priority, number of slots), O | T |
| Session | object | Harness + worktree + branch + an address never reused. | registry | O, S, H, T | T |
| Report | part of a session | Fixed-format output, with its evidence. | registry | S | T |
| Gate | object | Closed question asked to the human in a session; the only form of their decision. | registry (gate log) | H | T |
| Message | object | A request, open until it is answered, or a note attached to a plan. | registry (single log) | sender; addressee (answer) | T |
| Instruction | object | Decision of the human that restricts or stops work in several sessions. | registry (single log) | H | T |
| Handover | transition | Relief of a session (the orchestrator included) at the context threshold. | registry + short note | outgoing S, H | T |
| Integration | object | The work returns to the trunk, with its evidence. | repository (merge) + registry | S, T, O | T |
| Typed agent | reference | Role → tier, unless the go says another; never a concrete model. | tier policy (repository) | H | H |
| Epic | **view** | Goal + DoD; members are the plans that declare `epic`. | goal/DoD file (repository); the rest generated | H | S (framing) |
| Cost | attribute | What a session has used, in dollars and in time, beside the estimate of its plan; shown, never read to decide. | estimate: repository; real: registry | S or O (estimate) | S or O (estimate), T (real) |
| Guards | invariants | Isolation, explicit target, secret scan. | tools, doubled by hooks | — | — |

**Two places of state, no more.** The **repository** (versioned, reviewed) holds what is **written**: ideas, plans (text, tasks,
prerequisites, drafting status), epic file, tier policy. The **registry** (one local SQLite database, written by T only) holds
what **moves**: sessions, queue, execution status of plans and tasks, gates, requests, notes, instructions, integrations, costs.
State tables hold the current state; an append-only event table holds its history, written in the same transaction and never read
to decide. An export command prints the registry as text. Any other copy (epic graph, cost log inside a plan, queue in markdown,
a handover note that copies state) is a generated **view**, never read to decide.

**Common rule for every act.** T decides and writes in one registry transaction, which re-checks the holder, the attempt number,
the targeted version, the authorizations and the conditions. Uniqueness is carried by the database, not by a lock of ours: one
live run per plan, one lease holder, one owner per worktree. The second of two concurrent callers gets a refusal. A refusal
before any effect releases the reservation; after a partial creation, T removes only its own empty resources.

**Observe, do not list the recoveries.** For an external effect (worktree and branch, process, trunk…), T first writes the wanted
state in the row of the object: that row **is** the intention, there is no separate one. Each kind of effect has **one**
observation function, which looks at the outside world and answers `absent`, `done`, `conflict` or `unknown`. Every command first
plays the observations of the objects it touches: `done` is recorded once, `absent` is done again or released, `conflict` and
`unknown` block the act and are reported to O, who has the missing fact established. No object has a recovery path of its own. The
repository is authoritative for commits, the registry for rights.

**Reservation.** An effect still being made is not `absent`. The act that makes it (a start, a task check, an integration) holds a
reservation in the row of the object: its process and a deadline. The reservation **holds** while that process lives and the
deadline has not passed; until then any other caller is refused, after that any caller may take it. An act checks that the
reservation is still its own before and after each effect; when another caller has taken it, it removes what it created and stops.
Long work (criterion, tests) runs outside the transaction, under its reservation; its result is accepted only while the
reservation is its own, for the attempt that started it. A process is known by its number, its start time in the kernel's clock
and the boot id, never by a wall-clock date.

**Attempt number.** Each run and each role (the orchestrator lease) carries an integer, increased by T at every start, resume or
transfer, and whenever T takes the rights of a session away (release, abandon, replacement), and given to the process that holds
it. Every act of a session presents it; T refuses an act whose number is not the current one. An old window, an old holder or an
old run therefore has no right left, whatever it believes. A go covers a bounded number of attempts (configured), and a start
whose harness command is missing is none; above it, T withdraws the go and warns O, and only a new `go` gate starts the plan
again. The number protects the registry and the trunk, not the files: for those, T stops the old process (see Session). Two rules are not covered by it and stay explicit: a closure
agreement expires when the human writes or the session files a new report (one given ahead, at its end too), and a late answer is
refused when its target has changed.

**Versions frozen during a run.** What judges a run is read where the run cannot change it: the end criterion in the **authorized
revision** of the plan, the test configuration in the trunk commit the merge starts from, never in the worktree. The version of T is not
frozen. The registry records its schema version, and each run the version of the tool that started it; T refuses a registry or a run
written by a newer version than itself. H, or O on the yes of H to one commit, installs that commit of T while sessions work: in one
transaction, T waits for what is under way, copies the registry, upgrades its schema and moves its own code, or leaves all as it was. No
other command upgrades the schema while a run is live. Each live session goes on with the new code at its next command, and is told
where to read its sheet when it has changed. Only a version that needs other hooks in the harness stops a live session from acting: H
knows it before the yes, and the session is replaced or resumed first.

## Relations

```text
Idea ──framing (session)──▶ Plan ──contains──▶ Task, in order ──one run each──▶ Typed agent (inside the session)
                             │  ├─requires──▶ Plan (prerequisite)
                             │  └─epic──▶ Epic (view: members and graph generated)
                             ▼
        Gate "go" (H) ──▶ Queue ──launch (O, T checks)──▶ Session ──reports──▶ Report ──▶ Orchestrator
                                                             │  ├─asks──▶ Gate (H decides in the session)
                                                             │  ├─writes/reads──▶ Request, Note (single log)
                                                             │  └─requests──▶ Integration ──▶ trunk ──verified push──▶ forge
                                                             └─is relieved by──▶ Handover ──▶ incoming session (same role or plan)
```

## Orchestrator

- **Definition.** A session of type `orchestrator`: holds the queue, launches sessions when the queue allows it, reads the
  reports (scope, evidence, never the code), closes according to the Session rules, answers the **system** questions of the
  sessions (resource, prerequisite, conflict). **Substantive** questions go to the human in the session that has them.
- **Attributes.** `S0` is an alias of the lease holder; each holder keeps its own address `Sn`. The session is named `JORCH` by
  default: in capitals it is the session, in small letters `jorch` is the tool. `MAIN` is its former name, still accepted by
  `jorch request`, which the older plans use. Slots belong to the Queue.
- **Repositories.** One orchestrator looks after every repository that jorch leads, in one window, with one queue and common slots
  (decision N1).
  - Each has a **name**, unique, that **H** gives once by adding it (`jorch repo add`); the start of an orchestrator adds the one it is
    started in. Its trunk, its checks and its list of documents are its own, and are read there at each use.
  - A plan is named `<repository>:<plan>` as soon as there are several repositories. A bare name stands for the only plan that has it;
    when two have it, or when one with open work cannot be read and may have it, T refuses and says how to write it. It never guesses from
    who asks or from the folder of `JORCH`. An item handed over names the repository of its session or gate, and the plan in its
    command, as they are named now: its text may have been written before.
  - The folder where `JORCH` runs gives it no right and no preference. An act that needs a repository and names none is refused, except in
    a session at work, whose own one it is, and for H, who may type it inside the folder.
  - A repository that is absent, has no trunk or is not approved in the harness makes its own plans wait; the status shows it to H as long
    as work is open there, and O is told of the plans that wait, as of any wait. The others go on.
  - A repository is known by its **first commit**. When its folder has moved, **H** says where (`jorch repo move`). T accepts it when the
    repository is no longer at the former place, and the new one is that repository and holds what the registry knows of it: the
    merges, the authorized texts, the commits of each session whose work is kept, and its worktree. A copy or a clone would
    lose work. H may confirm that a commit was undone there, never that the repository or a worktree is another one. Then every row
    and every worktree follows.
  - When another repository stands in the former folder of one that has moved, H adds it under a name of its own: the former one keeps
    its work and waits for its new path. Added again under its former name, it is the same repository with its history made again,
    which T refuses while work begun on the former history is open. With an old copy only, H adds it under another name, abandons what
    was open under the former one, and the worktrees are kept.
  - Two repositories with the same first commit are both accepted. While one is gone, adding the other asks for `--name`, and a start
    there is refused with `moved`.
- **Lease** (one holder, one attempt number; independent of the session's waiting state). `active` → `handing-over` → `relieved` →
  `closed`.
  - start: **H** (first start) or outgoing **S** (handover); **T** sets the lease.
  - `active → handing-over`: **S** (the orchestrator), once **T** has signalled the threshold (200k tokens), by the one command
    that starts the incoming session. It still holds the lease, with all its rights.
  - `handing-over → active`: **T**, when the handover is given up (see Handover).
  - `handing-over → relieved`: **T** transfers the lease when the incoming session confirms; the outgoing one launches nothing
    more.
  - `relieved → closed`: **H**, by the `closure` gate that the new holder announces or asks about it, by a written yes that names it or
    one given ahead (see Gate), or by giving the command.
  - Dead holder: **T** restores the same session from the registry after stopping the old process, at the command of **H**, since
    no agent is left to give it; if impossible, **H** restarts the role through T after invalidating the old lease, which closes
    the former holder. Both increase the attempt number of the lease and follow "Starting a harness" (see Session). What was
    addressed to the role goes to its new holder.
- **Invariants.** One active lease. It acts only from the registry and an up-to-date trunk, never from a working checkout. It
  never relays a decision of the human (see Gate). It does not read the code.
- **Out of model.** Watch modes, wake-up breakdowns, dashboards. Waking up on an event is a **means** (read the registry when it
  changes), not a concept.

## Idea

- **Attributes.** Title, text, `source` (human | session | friction), abandonment written by T; link and `framed` status are
  derived by T from the first integrated move to `ready` of a plan citing the open idea, without rewriting the file.
- **States.** `open` → `framed` | `abandoned`.
  - capture: **S** or **H** (no analysis); T writes it, by one commit that adds one file to the trunk.
  - `open → framed`: **T**, when a plan citing it becomes `ready`.
  - `open → abandoned`: **H**, by a command that takes several at once. T writes it in the files, by one commit; their text stays. The
    triage is proposed by **O**, or by the **S** in which H looks at the list.
- **Read.** T lists the open ideas of the trunk, the oldest first, and shows the text of one. The list is read in the repository each
  time, and kept nowhere. A file of another form counts as open, under its own name: nothing is hidden. An idea waits for nobody, so the
  status does not speak of it.

## Plan (and single task)

- **Definition.** A list of tasks, done **one after the other** in its order, a DoD, prerequisites on other plans. Work that can go on
  side by side is several plans.
  **A single task is a size-S plan with one task**: same cycle, same queue, framing reduced to the brief (decision A1).
- **Size of a need.** Before it writes, a framing classes the need and says it to H: **small** (one result, no choice of design left
  to H, a few files: a brief is enough, or a plan if H wants one), **medium** (one plan) or **large** (10 points or more in the DoD:
  it proposes a cut into several plans, each with a result that can be merged alone, or one plan all the same). This is not the
  attribute `size` below. A plan of 10 points or more is large however it came: the question of its go says so, and nothing is refused.
- **Brief.** A small task that H says to O needs no framing session: **O** writes it in the format of a plan, about fifteen
  lines (a framing that has classed its need as small writes it instead, lands nothing, and O gives it to T), and **T** adds it to
  the trunk by one commit, without a checkout, as it adds an idea. It is then a `ready` plan like any other, without a go. No plan review: H reads the whole file in the question of its go. O learns what it must know of the
  code from a fresh agent that only reads. What could not pass is refused before it lands: a question of its go longer than the harness
  shows, and a red of the command of the texts (see Integration). H, O and a framing can ask for these refusals alone, which lands
  nothing. A brief that no test can prove says so, and asks the `acceptance`; the rule on code
  without a test does not change. T never writes over a plan that has a go, a live run or that is `done`. What goes beyond the
  brief under way is not added to it: S reports `blocked`, and H chooses between another brief and a framing.
- **Attributes (repository).** Id, unique in its repository, which is the target; size S/M/L; DoD, each item proven by one or several
  tasks; tasks; `requires`
  (prerequisite plans, never a task of one); `epic` (optional); `acceptance` (`yes`, `after` or `no`: the human tries the result before its last merge, once merged, or not at all; the last `go` on the revision may say otherwise);
  `publication` (yes/no); originating idea; drafting status. The plan's log points to the
  gates and to the report's deviations in the registry.
- **Drafting (repository).** `draft` → `ready`.
  - `→ draft`: framing **S** (creation).
  - `→ ready`: **O** or **H**, for a brief, which has no draft.
  - `draft → ready`: framing **S**, after a fresh plan review; **H** decides the open arbitrations through gates.
  - `ready → draft` (replan): **H** first withdraws the go; the framing S rewrites. A `done` plan is never rewritten.
  - T reads the prerequisites on the trunk and names, at the landing of a framing, in the question of the go and in the status, an id
    that no plan has and a cycle. These are warnings: such a plan can never start, since its prerequisites are never `done`, and
    nothing is lost. A referenced draft does not satisfy a prerequisite.
- **Execution (registry, per revision of the integrated definition).** `no go` by default, even when `ready`.
  - `no go → queued`: **H** (gate `go` on `ready`). The go covers launch and integration on green for this definition only.
    T blocks any divergence until replanning; a change unrelated to the plan does not change its revision.
  - `no go → running`: **H** (new `go` gate on the same revision) when the run of this revision is still **live**: that run gets
    the right to go on, no second run starts; it is resumed only if it is observed `interrupted`. A run is live from its
    reservation until its session is closed, abandon included; after that, a new go gives `queued`. While a run is live, T refuses
    a go on another revision of its plan.
  - `queued → running`: **O** (or **H** on a direct launch), once T has reserved the run of its **next task**, the first one that is not
    finished (see Task). A handover keeps the execution.
  - `running → queued`: **T**, at the closure of a run whose task is finished while others are left. The go holds for them too: the plan
    keeps its place in the queue, by the date of its go, and each task has all the attempts of the go.
  - `running → queued`: **T** if the start failed without work, as long as the go has attempts left (at the ceiling:
    `→ no go`, O warned); otherwise the same work is resumed. Also when a run is abandoned while the human gives the go again. T
    moves only a plan that is still `running` when the run ends: a go withdrawn meanwhile stays withdrawn.
  - `queued | running → no go`: **H** withdraws the go, directly or by the negative answer to a new `go` gate; T tells O and the
    session of the live run. **H** may also move any non-`done` state to `abandoned` (terminal).
    Without a go, T refuses to start, resume or integrate, preserves the work and warns S; withdrawing a go does not change the
    attempt number, so the session may still report, and be closed by H. No withdrawal erases a merge; its fate is handled
    explicitly with O. Abandoning the session holding an unfinished run ends that run and withdraws the go of its revision, unless
    H also abandons the plan. A plan already `done` stays `done`.
  - `running → done`: **T**, with the report of its last task, when all tasks are finished, the DoD is verified (one piece of evidence
    per item), prerequisites are still `done`, every integration is effective (`integrated` or `pushed`, not reverted), deviations are
    filled in (or `none`), **every** required gate is positive for this result, and publication is done if requested. On refusal, S
    asks H to correct by replanning or abandoning.
  - `no go → done`: **T**, on a new go for a text whose tasks are all finished: the question has said that nothing is left to run
    and, when the plan asks an `acceptance`, that nobody has tried the whole and that this go ends the plan without it.
  - **Rewritten under way.** The finished tasks stay so, on the trunk, and the new go starts again at the first one that is not. A
    task is known by its text (role, scope, criterion, prompt, items of the DoD that it proves), not by its number or its title: one
    whose text has changed is done again. The question of the go names what is kept, what is left and what is done again.
  - `running | done → queued`: **T** on an effective revert, or a red revalidation (C4), with a valid go. New attempt, tasks to
    redo, old evidence and result gates kept as history (see Integration).
- **Invariants.** A prerequisite is satisfied only when the prerequisite plan is `done`; T refuses the launch until then, H included.
  Prerequisites have **one** source: the `requires` field. It names plans of the same repository: the name of another one belongs to the
  registry of a workstation, not to a text that is shared.
  An `abandoned` prerequisite makes its dependents **orphans**: **T** reports them to **O**, which asks H an
  `arbitration` gate (remove the prerequisite by replanning, or abandon the dependent).
- **Out of model.** Human-oriented view (on request only), public rendering, migrators.

## Task

- **Attributes.** Definition (repository, inside the plan): title; prompt (why + expected result); typed agent (role), with its
  **level** when the role does not suit: a tier, an effort, or both (see Typed agent); end criterion
  **verifiable by a tool** (command, expected file, test); scope (expected files); items of the DoD that it proves (all
  of them for a single task); estimate of its run, optional (see Cost). Real state and cost: registry.
- **One run each.** A task has a session, a worktree and a branch of its own, made from the trunk that the former task has left. It is
  checked, reviewed, merged and reported by itself. It is **finished** once T has accepted the `done` report of its run: its work is on
  the trunk and its part of the DoD is proven. That fact is kept with the run until its merge
  is reverted, even when the go is withdrawn or the plan rewritten. The state `done` below only says that its criterion is green.
- **States.** `todo` → `running` → `done` | `failed`.
  - `todo → running`: **S** (starts a fresh typed agent, or calls OpenCode when the go names a writer; the tasks before it are finished,
    or T would not have started this run).
  - `running → done`: **T** runs the criterion of the authorized revision on the commit itself, in a temporary checkout; the task
    ends with **one commit** in the session's worktree. With the result, green or red, T warns when the merge would refuse this commit
    now for missing tests or for a conflict. A red one names the failed tests that T finds in the output, and keeps it whole in a file
    of the session.
  - `running → failed`: **T** on a negative criterion, or on a stop without result (no new commit) declared by S. One commit has one
    result: checking it again returns that result and counts nothing. A checkout that cannot be prepared judges nothing: no
    failure is counted, and the check is played again on the same commit. Beside other live runs, a red criterion is played once more,
    and the second result counts: the machine is shared. It is played in a new checkout, prepared again: what the first try has left must
    not turn the second one green.
  - `failed → running`: **S**, with a fresh agent, once; on the second failure **S** asks H an `arbitration` gate (replan or
    abandon). A `done` task whose branch receives a new commit (review fix) is checked again on the new head, then that head gets a
    fresh review, of the fix or of the whole diff (see Typed agent): green, the evidence moves to that head; red, it stays on the old
    one and T refuses the integration until S corrects. After an interruption T observes the commit and its criterion before counting a
    failure.
- **Invariants.** One fresh agent per task, compact handoff. Ceiling: a task fits under 200k tokens of context, otherwise the
  plan splits it. S serializes writes and commits in a worktree; independent reads may overlap. Heavy commands take a token
  (see Queue).
- **Out of model.** The concrete model: a plan says a role and, at most, a tier and an effort.

## Queue

- **Definition.** The set of `queued` plans, with their priority, and the execution **slots**.
- **Attributes.** Entries (plan, timestamped go, priority), whatever their repository; number of slots, common to all; stock of heavy
  commands.
- **Slot.** A place for one live run, taken from its reservation to its closure whatever its state: a run that is dead, reported or
  waiting for H keeps it, since its work is not over. Except a run whose trial H has put off and that is not merged, while nothing
  works there (harness gone, or turn over with nothing in the background): it holds one again as soon as it works, even above the
  number, and the plans that require it still wait. A talk, a framing and an orchestrator take none. A slot is a count, read in the
  live runs: it is neither a row nor a window, and each run has a process, a window and a worktree of its own.
- **Number of slots.** Set by **H** in the configuration, read at each use. It says how much work the machine and H can follow. It
  comes from no measure of use: that is the ceiling of the day. It holds **O** back. **H** may launch above it, and T says so.
  Lowered, it stops no run.
- **Ceiling of the day.** A share of the week of the Claude quota, on the scale of the share used, computed from the last reading:
  what was used when the day began, plus what was left then times the part of the hours until the reset that ends at the next
  midnight, or at the reset if it comes first. So what a day leaves is spread over the next ones, and on the day of the reset the
  ceiling is 100% until then. The window of 5 hours does not count. At the ceiling or above, **T** refuses a launch of a plan by
  **O** (`over-quota`), and the plan waits for H, its go kept. **O** asks H a question that T words, an `arbitration` whose subject
  is `usage` and whose target begins with the day: a yes lets every plan of the queue start until midnight, a no holds the queue
  until midnight and nothing asks again that day unless H speaks of it. A no also ends once the week is reset after it. The last
  decided question about the day counts. It comes too late, and decides nothing, after the day of its target, or after a reset of
  the week later than the question; unanswered, it is void once its day is over. A new one lapses the former ones still open.
  **T** holds nothing back for what it cannot know (no reading, a file that cannot be read, a reading that is out of date, a week
  reset since): it warns. A no of H wins over such a failure. Nothing holds H, a talk, a framing, a resume, a session at work or a
  merge: above the ceiling, T warns H at a launch, and **O** at the start of a talk or a framing. H takes it out by a setting; a
  session paid with an API key knows none. The payer is the one of the session to start.
- **Correction of one day.** H may set the ceiling of today or of one of the 7 days after it, from 0 to 100; 100 takes it out, even
  with the whole share used. **O** asks H, by an `arbitration` that T words, whose subject is `usage` and whose target is `<date>`
  then the percentage: H confirms, or keeps the computed one. Confirmed, it takes the place of the computed ceiling on that day, from
  its midnight, or from the answer when the day has begun, until the next midnight, or a reset of the week later than both. The other
  days are computed as before. It comes too late after the end of its day, or after a reset later than both the question and the
  beginning of the day. It takes the place of a yes or a no given before it on that day; one given after it counts. Keeping the
  computed one only takes back a former correction. A new one lapses the former open ones about the same day. What T cannot know, it
  does not hold back.
- **What T refuses to everybody.** No go; for a run, a revision that is not the authorized one, a prerequisite not `done`, a competing
  holder or reservation on the plan; an active instruction that blocks the launch.
- **Heavy commands.** A heavy command waits for its turn; it is never refused, and it has a limit of time. The check of a task
  and the merge of a run, from its preparation to its landing, are heavy, and their wait comes before the reservation. So is a
  command that anybody, sub-agents included, gives to T as heavy: no list says which ones are, and nothing forces an agent to do it.
  All take from one bounded stock for the whole machine, 1 unless **H** sets more, and T gives a place back only after the associated
  processes have stopped, also when the command or the call of T dies: the next one stops what is left before it goes on. Of those
  that wait, a merge goes first, then the others in the order in which they came. A work inside a heavy command takes no place of its
  own. Once it has its turn, what it runs has the lowest CPU priority of the system; while it waits, it has the usual one. A priority
  that cannot be set refuses nothing. When H names a command that says whether another program works on the machine, such as the CI, that program counts for one
  place, 30 minutes at most for each work that waits. It never waits itself.
- **Launch rule.** **O** launches the first plan that can start, by priority; **T** checks. Priority: **H** (by default, the
  order of the gos). When a plan that waited can start, whatever the cause, or when it needs an act of H first, T tells O. What
  cannot be read, a plan, its repository or the setting, is a reason for that plan to wait: it stops nothing else. T starts none
  by itself. The human who wants nothing more to start gives no go, or withdraws it.
- **Same files.** T names to O the live runs whose scope holds files of the plan to launch. It is a warning: the merge tells what really
  conflicts.
- **Invariants.** A call of OpenCode takes no token of heavy work. The queue is registry data; neither markdown nor a handover copies it. A refused launch leaves nothing behind
  (no worktree created).

## Session

- **Definition.** A harness running in a worktree it **owns**, on its branch, with an address `Sn` never reused.
- **Types.** `framing` (input: an idea or a stated need; output: a `ready` plan, several when H has it cut, or the text of a brief);
  `run` (input: one task of a plan; output: its integration);
  `talk` (exchange with the human, no formal input; output: the integrations of the work that H accepts in it, none at all when
  nothing is kept); `orchestrator`. No type requires an object that does not exist yet.
- **Type on screen.** Between address and name, a tab says `R` (run), `F` (framing) or `T` (talk), and the text of the status `run`,
  `framing` or `talk`; neither says anything for an orchestrator. The names of the window and of the session do not hold the type.
- **Reaching a window.** Without an address, `resume` is about the holder of the lease, never the latest orchestrator, and for **H** it
  only shows one that is not gone. When **H** has a terminal, `start`, `resume`, `reopen`, `talk` and `frame` end in the window of the
  session, which changes no state; `launch` never does.
- **Clipboard.** What the program of the window on screen copies (OSC 52) goes to the clipboard of the terminal of **H**, if that
  terminal takes it. So any program that runs there can replace what the clipboard holds.
- **Attributes.** Name (`UPPERCASE-WITH-HYPHENS`); address; type; harness; repository; worktree, branch, **base SHA**; plan or
  idea; window; harness id; payer; context size (read in what the harness records, not stored); open gates; last report;
  attempt number; `interactive` (true as soon as the human has written in the session other than to answer gates); for a talk or a
  framing, the level asked at its start (tier, effort) and whether it has Claude in Chrome, both kept by a resume and a reopening.
- **Chrome.** A talk or a framing has Claude in Chrome only when it was asked at its start, by **H** or on a `go` of its need; every
  other session starts without it, whatever the harness is set to. It is refused, before anything is reserved or used, when an API key
  would pay for the session.
- **Who pays.** The **payer** is an attribute of a session, set at its start and never changed: the harness as the machine has it
  set up, or an API key that **H** names at the start of the orchestrator, by the path of the file that holds it. T keeps the path,
  never the key, and reads the file only to know that it is there and holds something. A key pays for every session: a new one
  takes the payer of the last orchestrator, of whatever repository, while a resume and a reopening keep that of the session,
  whatever the orchestrator has since. An orchestrator whose start failed does not count, unless there was no other. A start, a resume or a reopening whose key file is missing, empty, unreadable or not a
  regular file is refused before the reservation: the session could only fail at once, and would use an attempt of the go. An
  orchestrator started with another payer than the former one is not refused: T tells **H**. Nor is one whose key the settings of the
  harness may set aside or send elsewhere: T warns **H** before the start, naming the setting and its file, never its value. It looks
  at the file of the user and at those of the checkout, not at the trunk nor at what an organization manages. A command that T proposes to
  start the orchestrator again names its key file. The agents can read that file.
- **Stored states**: `launched`, `active`, `reported`, `relieved`, `closed`. **Observed states**, computed at each reading and
  never stored: `waiting` (a blocking gate is open, an identified answer is missing, the harness shows the human a permission or a question outside any gate, or a trial waits for H, one that is not put off nor after the merge) and `interrupted` (the session is
  `active` or `reported`, no start is in progress, and either its **harness process** is gone, whether or not descendants survive
  it, or its last start was never reported and its reservation no longer holds, or its rights were taken away and nobody has
  closed it yet). An observed state hides the stored one without
  replacing it.
- **Sign in the tab.** A display only, computed at each look and never stored: nothing decides on it. For a session whose harness
  lives, the first that holds: relieved, **finished**; observed `waiting`, **waits for H**, even while something else of it runs
  (an announced go or closure is no open gate); a turn runs, or its start is not over, **works**; its last turn ended on an error
  or H stopped it, **waits**, whatever its background says; its background holds something, **works**; it has reported,
  **finished** when the verdict is `done` and nobody but the machine has written there since, else **waits**; an idle orchestrator has
  **finished**, an idle session with a live run or with an open request of its own **works**, any other idle one **waits**. Every
  `wait` writes the signs of all the sessions, so that one that nothing reaches has its own too; the hooks write none. A change
  shows within about two seconds, but up to a minute after tmux has failed to answer or two `wait` wrote one tab at once, and up to
  30 seconds while a `wait` closes a handover that was given up. A relieved session runs no `wait`, and a window that somebody has
  renamed keeps its last sign.
- **Transitions.**

  | Transition | Decider | Condition |
  | --- | --- | --- |
  | `→ launched` | **O** on a go; **H** on a direct start | T reserves on an up-to-date trunk and checks the applicable limits; handover and role start follow their own rules |
  | `launched → closed` | **T** | still `launched` in the transaction that releases, reservation no longer holds; no work, or a reopening that failed: only what it recreated is removed; T releases, nobody resumes |
  | `launched → active` | **T** | the harness reports its start: its start hook, or any later hook or act that presents the current attempt number |
  | `active → reported` | **S** (T validates format and evidence) | report filed |
  | `reported → active` | **H** (answer, new words or the refusal of a closure that S asked about itself) or **O** (reasoned send-back, block lifted) | T marks the report stale (for new words in a framing: at the next landing that S asks; words alone leave it `reported`, and those that H wrote before answering its `closure` gate count no more); no new right on the plan: once its task is finished, only the report is corrected, a code fix is a new task or a new plan |
  | `reported → closed` | see "Closure" | — |
  | resume (stored state unchanged) | **O**, or **H** for a talk or a framing (for O: the lease rule) | observed `interrupted`, go of a run not withdrawn; T follows "Starting a harness" with the same address and worktree, hands over the pending events |
  | `active → relieved` | **T** (Handover) | confirmed transfer |
  | `relieved → closed` | **H** for an orchestrator, each time or ahead; **T** for a run, in the act of the transfer | deletes neither worktree nor branch (they belong to the incoming session); the processes of a run are stopped before the transfer |
  | incoming session of a handover given up `→ closed` | **T** | it never had a right; T takes its attempt away, stops its processes, then closes it; nobody resumes it |
  | working session neither relieved nor closed `→ closed` (abandon) | **H**, directly or by a decided `arbitration` gate that **O** executes | keep branch and worktree; apply the withdrawal of the Plan section if holder; T names to O a merge of the run that may be on the trunk |
  | `closed → launched` (reopen, not an outgoing one) | **H**, through the tool; T recognizes by its harness id a conversation resumed by hand, refuses its acts and names the command that reopens it in its own window | same address, stale report, branch recreated from the merge or the kept base if needed; no execution right restored: a reopened run no longer has a plan, see below; an agreement to close not carried out is over; T follows "Starting a harness" |
  | `closed → relieved` (former outgoing session) | **H** | read only, no branch recreated |

- **Reopened run.** Its run ended with the closure, and another session may carry the plan since. T treats it as a talk, but for the merge:
  it reports a verdict and its open points, lands nothing, is resumed without a go and closes on H's `closure` gate, or on a yes given
  ahead that covers it: then, its harness gone, it is not told as `interrupted`. Its failed start, its closure and its abandon change
  neither the plan nor its go.
- **Starting a harness.** One rule for a launch, a resume, a reopening and the start of the orchestrator; nothing else starts a
  harness.
  1. *Reserve.* One transaction checks the condition of the act (the launch of a run: no live run of this
     plan, its prerequisites `done`, and a free slot when O launches; a resume: `interrupted`; a reopening: `closed`),
     refuses if a start is in progress, that is, if the reservation of the session holds, increases the
     attempt number and takes the reservation.
  2. *Clear.* T stops every process group of the session and observes that they are gone; then it creates what is missing and
     opens the window. For the role of orchestrator, it also stops those of the former holders that are closed, never those of the
     outgoing session of a handover nor of a `relieved` one: they have no right left, or keep theirs until the transfer.
  3. *Claim.* The window, once inside its process group and **before** it runs the harness, takes over the reservation and records
     itself as the harness process, in one transaction. If the reservation no longer holds or the attempt is not the current one,
     T refuses: the window exits and no harness starts. The claim hands the reservation on: for the act that opened the window, a
     start is lost when its attempt number has changed, not when it is claimed.

  A command that is missing, as during its update, is tried again by the window for a short published time. The refusal of a start
  whose harness has ended gives the reason that the window left: its exit code and its last lines, or the error of its launch.

  The start is over when the harness reports it. If the deadline passes first, a launch or a reopening is released; a resume is **never**
  released: the stored state and the worktree stay, and the session is `interrupted` again, whether or not the caller of the
  resume still lives. The next resume takes a new attempt number and stops the silent harness first, as always. Whoever
  releases, abandons or replaces a session first takes its rights away in the registry (new attempt number, no reservation),
  then stops its groups, and writes `closed` only if the attempt number is still the one it set: otherwise somebody has resumed
  the session, and it changes nothing more. That last transaction leaves the go as the human has set it meanwhile (see Plan). A
  replaced orchestrator is closed at once, with its lease: it owns no worktree. A late window has therefore either claimed
  before, and sits in a group that gets stopped, or can no longer claim.
- **Stopping a process.** T starts each harness in a named group held by the operating system (a systemd user scope, one per
  registry, session and attempt), which contains every descendant, even detached. Stopping a session is stopping that group and
  observing that it is gone; closing the window is not enough, a detached child survives it. T starts nothing in its place before
  that observation. Not covered: a process that left the group on purpose (a service, a container, a terminal server already
  running). Where the operating system offers no such group, T refuses the launch rather than promise an exclusion.
  A preparation, a criterion and a test run each have a process group of their own, killed as soon as the command ends: what they
  leave behind does not survive it, and delays the result only until it is seen gone, for 10 seconds at most. A command that does
  not end is killed with its group while the reservation of its caller still holds. A child that left this group on purpose does not
  delay the end of its command. If it kept the environment that it was given, its mark, it is stopped before its checkout is removed;
  if it left both, it is not looked for, and ends with the group of the session that asked.
- **Memory.** The named group of a harness, as that of a push or of a tab of another agent, has a limit of memory, and all those of a
  registry have a second one together, without swap for any, set by **H** in the
  configuration and read at each start. A process over a limit is killed alone: the group goes on. The commands of an agent of
  Claude Code are taken before it, unless it is far larger than each of their processes. Where the operating system cannot limit a
  group, T starts it without a limit and says so: unlike the stop, this is no reason to refuse a launch.
- **Processor.** The groups of all registries are under one, whose CPU weight is a fifth of that of another application, set where the
  memory is; no group below it has a CPU setting, so that the priority of the heavy works counts among all sessions. It counts only
  against the groups beside it: against the shell of the desktop and the sound server, it changes nothing. It is no limit: an idle
  processor is taken whole. One that cannot be set is said, and refuses nothing.
- **Who wrote.** `interactive` is established from the **origin** that the harness records for each input, wherever it records
  it (a message typed during a turn and an answer to a question that decided no gate included), never from the mere submission
  of a prompt: the return of a background agent and a message of another session submit prompts too. Origins: the human; the
  machine (background agent, other session, reminder of the harness, and the start or resume prompt sent by T, recognized once
  by its recorded fingerprint); anything else is `unknown`. Every event of the harness names its conversation, so that one whose
  start was not recorded is read too; a session of which no conversation is known is `unknown`, and so is one with a conversation that holds no input at all: an
  empty file proves nothing. A message seen only in the queue
  of the harness has no origin: it is the machine if it carries the mark that the harness gives to machine messages, or is the
  prompt sent by T, else `unknown`. One queued without its text is the machine when a row sent within 100 ms of it holds a prompt
  of T, or is signed by the harness as the machine's and accounts for no line queued with its text. `unknown` does not make a session interactive, but forbids closing it on criteria: only H
  closes it then. T never types into a window: the harness would record it as the human. A session learns of a decision by a waiting command that T keeps running in the background.
- **Closure** (decision A3). The report's **verdict** (`done | blocked | question`) is a reported **fact**, not a closure
  decision. Who closes:
  - **H**, by a direct yes, for any `talk`, `framing` or `interactive` session. **O** executes. The `S0` holder and outgoing
    sessions follow the lease and handover rules. After a `blocked` or `question` report, a reopened or `interactive` run, or a
    refusal of T that tells it to, **S** asks the `closure` gate itself, unless a yes given ahead covers it, and stays
    `reported`; H may also ask for it spontaneously in the session.
  - **A finished talk or framing** costs nothing more: its `done` report means that it can be closed, and it asks nothing. It can
    be closed when that report is current, and acknowledged if it was an anomaly, its turn is over, nothing runs in its background,
    no gate of it is open, and nobody but the machine has written there since that report. **O** announces to H, whatever runs,
    the closure of every such session, of every repository, or of those that it names, and asks it as a question only when the
    words of H are not enough (see Gate). H may also give the yes ahead, or by their own command, `jorch close`, with or without
    an orchestrator. Without a yes, T refuses the closure of such a session and tells it nothing. That yes counts for a session
    only if it was announced or asked after its current report, or given ahead, and nobody but the machine has written there
    since the **report**. About one session the last answer counts, by the time it was given, whichever window it was given in.
    Free words to a question of O that names it are an answer: they hold back a yes given before them, not one given after, and
    H's own command still closes on the yes given in the session. An announcement, or a question still open, closed without a
    choice or lapsed without an answer is none: it changes nothing. A session that H keeps open (named apart by O, any session
    of a question answered by a no, or written by H) is not proposed again before a new report, or the words of H. When the
    human writes
    after the report, S answers, and reports again: the same text is then a new report. A session that can be closed and
    whose harness is gone is not told as `interrupted`, unless H has kept it open: its closure needs no resume.
  - **The yes given ahead** (see Gate) covers a talk, a framing and a run, reopened or not: its current report is `done`, and
    acknowledged if it was an anomaly, the plan of a live run is `done`, its turn is over, nothing runs in its background, nobody
    but the machine has written there since that report, no gate of it is open, nothing is pending for it and no question of its own
    is open, all its work is on the trunk, and the last answer of H about it is no refusal. What H wrote before the report does
    not count. A session so covered asks nothing: T refuses its `closure` gate with `nothing-to-ask`. A talk or a framing whose
    harness is gone reads nothing any more, so what waits for it does not hold it back. A session that it leaves out is never
    named without what **O** does next: **T** gives that act with the reason at the report, at the acknowledgement, at the refusal
    of the closure and in the status. It is a send-back, an announcement, a word to H, nothing for now, or nothing when the run is to
    ask its own gate, which **T** then tells it (see `docs/registry.md`). The status only shows: **O** closes such a run once, and
    the refusal tells it.
  - **Held back for a while.** Under a yes ahead, a session that is finished may be held back by what ends by itself: a question
    of it to H, something that waits for it, or its own question to another session. **T** then tells **O** nothing to do, and
    tells it once the session is held back no more, or once the yes is over, by one notice, `may-close`, held until then (see
    `docs/registry.md`). It follows the state of the registry, not the act that met the obstacle, and belongs to the role.
  - **O** otherwise (non-interactive `run` that H does not keep open), only if **T** attests at closing time: current `done` report checked, task finished by
    this run (whatever the attempt that merged), no open gate, nothing pending for it (see Message), **nothing in flight**.
  - A `blocked` or `question` run is not closed on criteria: it goes back to `active` (send-back or answer) or H abandons it.
    Closing a run before its task is finished, by a direct yes, follows the session-abandon rule, and the question says so; T refuses it once H
    has decided an `arbitration` gate that O has not carried out yet. After a revert, T reports to H the old run
    still open for this output, without withdrawing the go of the new attempt.
  - Once a write of the human that is not a gate answer is received, `interactive` stays true and any earlier closure agreement
    expires; a write of `unknown` origin newer than the agreement ends it too. So does a **new report**, which H had not read
    when they agreed: T then tells S to ask again. A closure question still open lapses with it. The same report filed again is
    no new one, unless it was sent back, or it is the `done` of a talk or a framing and H, or nobody can tell who, has written since.
  - T attests, stops the process groups, and only then, when nobody can write any more, reads the origins and attests again in
    the transaction that writes `closed`. A write that arrived in between refuses the closure: the session keeps its stored
    state, is observed `interrupted` and is resumed. A turn that began is never taken as over because the harness is gone: T itself may have
    stopped it. A harness that is gone and has told nothing since its last start has no turn, and what it left running is stopped
    with the group. A run that is over can therefore be closed even if its harness no longer starts: O tries a resume first when
    a turn had begun; if no resume settles it, H abandons the session, whose task stays finished. A session whose rights were taken
    away is one where H may have written: what its harness told since then was refused. The deletions come after `closed`: only resources T still owns, integrated and
    clean. A crash before `closed` leaves a session to close or resume; after it, the next closure only finishes the deletions,
    with no new attestation: a file that is only missing was deleted by the removal that stopped, a tracked
    `.gitignore` that is missing is put back first, a changed or new file still refuses, and so does a submodule that git can no longer read. A relieved former holder only regains read access, even if reopened.
- **Archive.** Once a closure is recorded and the harness stopped, T marks the conversation of the session as archived in the
  harness, which takes it out of its lists and takes the mark off itself when the conversation goes on. It holds for every closure,
  an abandon, a replaced or relieved session and a failed start included. Only a conversation that T began for that very session is
  marked: its first input is a prompt that T sent to it, so never one of H, of another session, or one begun by a clear. Nothing
  else is written, and no file is moved. A mark that cannot be written is a warning: the closure stands. The close command on a
  session already closed sets it again; nothing else does.
- **Read.** `jorch read` gives the conversations of a session, closed or open, as a text. It only reads: it is no act on the session,
  writes nothing, starts nothing, and leaves the archive mark. What it shows gives no right to whoever reads it: words quoted there are
  no yes, go nor decision of **H**.
- **Temporary folder.** Each start, a resume and a reopening included, gives the session a folder `jorch-<registry id>/<address>`
  in the temporary folder of the machine, that only its user reads, as `TMPDIR` and `CLAUDE_CODE_TMPDIR`. Once a closure is
  recorded and the processes of the session are seen gone, T removes it; the next closure or start does what a killed command has
  left. T builds its path from the registry and the address, goes through no link, touches nothing of another user, and says in a
  `warning:` what it cannot make or remove: the start and the closure stand. What T starts from a session and may outlive it, a push
  or a tmux server, gets the folder of the machine. What is written elsewhere is not removed; `$JORCH_OUT` stays.
- **Nothing in flight** (computed by T): no agent, command or act running (its own `wait` excepted), no modified or untracked file in the worktree
  (ignored files excluded, whatever the settings of git say of the others), no repository made in a tracked folder, no commit of the branch missing from the trunk, and no commit in a
  submodule of the worktree that no remote has: its repository goes with the worktree, while the trunk only holds the number of
  the commit. A commit there under a tag, or anywhere in a shallow copy, came from the remote if it is older than the worktree: it is
  not work of the session. When this cannot be told, nothing is removed. Never computed over all branches of the
  repository. What the harness does not say is `unknown`, and `unknown` is not "nothing".
- **Silence signals (T).** A turn of a run that ends on an error of the model is signalled to **O** at once: the turn is over, and
  the session does not go on by itself. When a key pays such a turn, the signal names the key file and says what to check, and
  guesses no cause; outside a live run (orchestrator, talk, framing, reopened run), it goes to **H**, which without a key gets
  none. It ends as soon as a turn begins. An `active` session other than the orchestrator, with no turn and no command for N hours and no report, is signalled to **O**, which
  asks a run for its report, and tells H. A session without a live run waits for H: O only tells them, since a request would only make
  it speak, then be silent again. A session `waiting` on a gate for N hours is signalled to **H** (see Gate). No session closes by itself; a
  `relieved` session is not signalled.
- **Invariants.** A worktree has **one** owning session at a time; ownership changes only by handover. No session writes in a
  shared checkout. Every resume goes through the tool, after stopping the old process and
  checking ownership, before any send or mutation; the address belongs to the session, not to the window. The environment of a
  harness, of a criterion and of a test run is minimal and explicit: nothing inherited from the terminal, and for the last two
  nothing of the session that asked.
- **Out of model.** Closure aliases and variants (one exit verb), dashboards.

## Report

- **Fixed format.** Verdict; Integration (range); SHA; Open points; Detail (file); Frictions; `Review:`; `Tests:`. S fills in the
  deviations in the detail kept in the registry, and cites there the instructions received. One version per result, duplicates
  ignored; after a send-back, S replaces it with a new version. `blocked` and `question` are possible before merge (reason and
  expected follow-up); fields that do not apply are explicitly marked not applicable, including for a talk. A question to H
  always requires its local gate. For a run, T accepts `done` only with the end evidence of its task, a clean worktree and a branch
  head equal to the last head this run integrated, which the trunk still holds: a commit made after the merge is integrated too, or
  dropped by S; a trunk moved back is for H to settle. Recording
  the deviations and the plan's `done` may happen in the same act. On refusal S stays active and corrects.
- **Deciders.** Write: **S**. Validate the format and the presence of evidence: **T** (refusal otherwise). Check scope,
  sensitive paths, evidence, the verdict of each review merged and what each merge takes out of the
  work of others: a line that they landed since the worktree was made, and that is gone. **T** first (pre-check
  `OK | ANOMALY`, recorded in the registry); **O** reads only the
  `ANOMALY` ones, which it justifies and acknowledges or sends back to S before a closure on criteria. T acknowledges the `OK` ones
  for the role. An anomaly is what T finds, or a verdict other than `done`. A review is one when it holds a critical or major finding,
  which the line gives with the gate of the yes to deliver it, when its merge holds no count by grade and its verdict is not exactly
  `no finding`, or when it is not recorded. Minor findings alone are none: the notice of the report quotes their verdicts apart. The
  causes of an `ANOMALY` are said wherever the mark asks for something: by the report to S, and by each refusal that waits for O to
  read them. The deviations and the open points that S declares are
  none: O is shown them in full with the report, the closure says them again, and they hold no closure back. A `done` report of a framing
  names its plan: T refuses it until that plan can be read on the trunk, something that the session has landed touches it, and
  nothing is left to land.
- **Looked back on.** `jorch lessons` gathers the frictions of the last reports, the findings of reviews and the refusals of jorch over a
  period, for a talk that draws the lessons with H; it writes nothing, and nothing decides on them.
- **Left behind.** `jorch leftovers` lists what closed sessions have left, the other worktrees and branches of the known repositories, and the
  temporary folder of the machine, with what a removal would lose. It writes nothing, removes nothing and shows no command. From each Friday
  on, T tells **O**, once for the week and when something is worth it, to give that list to H. Only the `wait` of O looks: no timer, and no
  session started for it. Removing any of it is an act of H.

## Gate

- **Closed list.** `go` (permission to launch: a plan enters the queue; a framing or a talk starts directly); `arbitration`
  (design or scope choice, whether what the scanner has found is a secret, whether to deliver a commit with its findings, or whether to launch above the ceiling of the day, or what that ceiling is on one day); `acceptance` (of the work of a plan before its last merge, of the work of a talk before each of its merges, or of an epic's DoD);
  `publication` (any act towards a public: tag, release, public push); `closure` (talk, framing or interactive session, orchestrator
  that has been relieved, or ahead, each finished one of these);
  `instruction` (restrict or stop work in several sessions, or lift that). Nothing else waits for the human: `done` on criteria,
  merge on green and launch from the queue are **T**/**O** transitions.
- **Attributes.** Type; session; repository and target; question; options, recommendation first; answer; timestamp; for a `go`, the level
  that H has chosen, if it is not the one of the plan, or the writer, and for that of a need, whether its session has Claude in Chrome.
- **States.** `asked` → `decided` | `lapsed`.
  - `→ asked`: **S** (the session concerned; **O** for the gates that target it: `go` of a queued plan,
    orphans, epic acceptance, `closure` of the orchestrator it has relieved, or of finished talks and framings, one question for
    several).
  - `asked → decided`: **H**, in the session that asked it, by the dialog of the harness, shown in its terminal or by Remote
    Control. A hook of the user or of the repository can answer in the place of H: T decides nothing before the conversation
    says who answered, and when it was a hook the gate stays `asked`. When nothing there can be read about it, the answer is
    counted and H is told, in the status and in the report of the session.
    T also compares the question and its options with what it recorded: the session must have changed nothing.
  - `asked → lapsed`: **T**, on closure, handover, abandonment or change of target. T refuses a late answer. A negative answer
    never authorizes the act, and the one to a `go` withdraws a go already given (see Plan). Every answer stays bound to the
    target and its revision. A **choice** that a session has worded (an `arbitration` whose options allow no act but delivering a
    commit, the question of a brief for OpenCode apart) also ends `lapsed` when that session records the words of H about its target
    and subject, under `review-<n>` also the choice to deliver a commit, or files a `done` report after H answered it in free words.
    So ends the `acceptance` of a talk at its `done` report, once H has answered it in free words or its commit is no more the head.
    T gives such an end its time and no notice, leaves alone an answer not judged yet, and ends no other gate so.
  - **What ends a question.** By its number, `gate withdraw` takes back the go of a need and the yes given ahead. For any other gate
    it is refused, to S as to H (`not-withdrawable`), with the kind of question it is and what ends it, or that it is over. A closure
    refused for an open question (`gate-open`) says the same. T names no act that it would refuse to who it names.
  - **A go in writing.** O may announce a plan or a need, as text, instead of showing its question. The gate is `asked`, bound to the
    revision and the level, and holds nothing back: no dialog, no reminder, and it makes no session `waiting`. H answers in free words. O
    says which gates they are about and quotes them; T decides `go` when a message that H typed in this session holds these words,
    when it comes after a text of O that says the number of the gate first, then the plan and the level asked, with the moment of its
    trial when the go gives one, differs in it from the go in force, or follows a go of the plan that asked for one before the
    merge, or the need and the name of its session, before the number of another gate, the plan or the need being named under no other
    number before, and when all that the question would check still holds. What H pasted or quoted in a message holds no words of H: a pasted block, a line
    that begins with `>`, a comment, and in a line with ` -> ` what is before the last arrow. And T takes no written yes from a message
    whose typed part, after the first arrow of each line, holds a word of refusal of its closed list, whatever words O quotes: the
    question shows. T cannot tell what words mean: it keeps the whole message with the gate, and O
    says in one line what it launches. Words that the
    harness does not sign as typed by H, those of another session included, never count. A plan that H names by themselves in such a
    message, announced or not, has its go too, at the level of its text: T checks that this name stands for one plan, that the trunk had the
    same revision of it when H wrote, that no question, answer or withdrawal of this go came since,
    and that no moment of the trial would have to be shown. Unclear words, another level, or a refusal of T: the question shows, as
    another gate. A go that the same session announces again at the same revision and level keeps its number. Another revision or level, or the question after the announcement, gives another number, and so does, for the go of a need,
    Claude in Chrome added or taken out: the former one lapses and takes no yes. No other type of gate is given in writing but a `closure`, nor is the go of a
    **brief**: H has not read its text, which only its question holds, so T refuses to announce it or to take its name for a go.
  - **A closure in writing.** It goes the way of a go. O announces the sessions as text: T decides `close` on words typed after a text
    that says the number of the gate first, then the address of each session listed or kept, none of them named earlier under another
    number. The yes may keep some of the list open, which narrows this yes and no other: so O first records the same words to
    keep those sessions, as below. A yes that so names at least one session to keep open is not refused for a word of refusal. An announcement that another one or another list has
    replaced still takes the yes typed after its text, so that a report never costs a second yes. A session about which H has answered
    since that text is left out. A session that H names by themselves ("close S98"), announced or not, is closed on that message,
    unless it has filed a report since, or its closure was answered then or since. A run is never closed this way. H also **keeps**
    sessions open in writing, those of an announcement by its number, or those that they name, runs included, before or after their
    report: this gives no right, so T only checks
    that H typed the words. Words so recorded win over the yes to an announcement, made before or after them, whichever O
    records first: the session leaves the list of that yes and what it orders. Announced again once they are recorded, it takes a new
    yes. A session with a later yes by its name, or to a question on screen, that no later choice to keep it follows, is left out, and
    said so; T refuses the words (`not-last`) when none is left to keep.
  - The `closure` of finished talks and framings is one gate, whose target is their addresses: each is named with its name, type
    and repository, and the question says what goes. Asked again with another list, or once one of them has a new report, it is a
    new question, and the former one, without an answer, lapses; it lapses too once no session of its list is open. One that can
    no longer be closed holds back neither the yes nor the closure of the others.
  - The question of the `go` of a plan names the repository when there are several, and says at which level the work will be written: role,
    tier with the model that it stands for that day, effort. When H wants another one, O asks the same go again with it: the question says
    what it replaces, the yes covers it, and the text of the plan does not change. That choice ends with this go. With a writer, the question
    says in place of the level that OpenCode writes, with which model, and what leaves for its provider, and under it the programs that
    `config.json` gives to the box of its commands, when there are some; the text of an announced go must hold that line too.
  - The question of the `go` of a plan gives its estimate, or says that there is none; for a plan of 10 points or more, it says that
    it is large; for a brief, it holds the whole file.
  - The harness shows no question, label nor description above a length, a constant of its adapter: T refuses one, whoever has worded
    it, and keeps nothing of it. An announcement shows none, and is not refused for it.
  - The `go` of a framing or a talk is about a need, which has no state of its own: it holds until it is used once. When its session is
    to have Claude in Chrome, the question says so, and an announcement holds these words for a yes to count. It belongs to the
    role, so a new holder may use it. A later `go` gate on the same need, once answered, yes or no, replaces it; **H** withdraws it by
    its number.
  - The `acceptance` of a plan is asked by **S**, the run of its last task, once this task is checked green and reviewed, and **before**
    the merge. S first shows a **trial**: a command of at most a few words that shows the work in the worktree of the run, and what to
    look at. H runs it with `jorch try`, or says in the window of S that the work was tried; T refuses the question until this commit
    is tried. The question says how and when it was tried, and offers to accept it, not as it is, or not tried yet, which merges
    nothing and leaves the trial to make. A trial counts for one commit while its run is live and its plan running: another commit or
    the end of the run ends it, a withdrawn go suspends it. H may put it off, by `jorch try --later` or by words in the window of S,
    which S turns into one question: keep it waiting, or merge that commit and try it later. With `acceptance: after`, or on that
    second answer, nobody waits: the trial is written, the commit is merged, and the trial stays in the list until H says it good,
    bad or dropped, at the end of `jorch try` on the trunk or by words to the orchestrator. A bad one reverts nothing. The question names the files of the commits
    that are outside the scope or change what the scanner excuses, and T refuses to ask it as long as the merge would refuse that
    commit for missing tests or for a conflict. It is about one commit; the last
    question about it counts, and a yes ends with the go. A
    `jorch try --later` of H before the merge has landed ends a yes to merge without a trial, and one to the tried work only if
    the trial was shown again since. A go that changes the moment of the trial lapses the question not answered yet, and merges
    no commit that H has answered not as it is. An answer given to the question so lapsed still counts when it gives no yes, and not tried yet or keep it waiting then holds the merge back until a later go. Yes:
    S asks for the integration. No: nothing is merged, H says what is missing, and S corrects, has it checked and reviewed, then asks
    again; what goes beyond the plan is a replan. A no counts as no failure of the task. The run keeps its slot meanwhile, unless H has
    put the trial off.
  - The `acceptance` of a talk is asked by the talk, to merge the head of its branch. It is about no plan: its target is the address
    of the talk, its subject that commit, then the tests that the talk names. Its yes stands for the go, its files for the scope and
    its tests for the criterion: H is asked once, after the tests and the review. jorch words what it knows by itself: the files that
    the merge would change, the code apart, the review, the tests, and whether the trunk leaves; then comes the text of the talk. T
    refuses the question for all that would lose a yes: a report that H has not answered in writing, files not committed, nothing to
    merge, a trunk checked out, missing tests, a conflict, code without its review, a serious finding without a yes to deliver it,
    what a framing may never land, and a plan or a brief. A yes holds for one commit and ends with the closure of the talk. The last
    question about that commit counts, and another question of the same talk, on other tests for one, replaces the former, answered
    or not. It is never announced nor given in writing.
  - An `arbitration` of the session may let a commit be **delivered with its findings**. T takes the option that the session marks,
    sets the subject from the head and a digest of the critical and major lines of its review, and says in the question what the
    option lets through. The last question on that subject counts; a decision recorded in writing is none. No other choice allows
    an act.
  - The question about a **secret** is worded by T and asked by the session whose merge it stops, or by O for a push. It names each finding
    by its commit, file, rule and line, never the text. "It is none" frees these findings in this repository, whoever asked, and nothing
    else; any other answer frees nothing.
  - The `closure` may be given **ahead**, for every finished session: each talk, framing or run that it covers (see "Closure"),
    and each former orchestrator where nobody but the machine has written since its note, finished before the yes or after it. H says so in the window
    of O, which gives it with their words, or asks it as a question; both give its end, a date or until H takes it back. It belongs to
    the role, so every later holder may use it, as long as its end has not passed when the closing starts. It does not cover
    a session about which the last answer of H, whichever window it was given in, is not a yes: a choice to keep it, free words to a
    question of O, an answer not judged yet, or words that keep it, before or after the yes, and whatever it has reported since. Such a
    talk or framing is announced after its next report, and such a run asks its own gate: T tells it at its report, or when O
    acknowledges it, as it does for a run in which H has written since its report. A run that H keeps open, or answered "Keep it
    open", does not close on criteria either, and what H said of a former session of the run counts for the one that carries it
    now. A yes ahead never closes a run whose plan is not `done`. One message never gives it twice, nor after it was asked or taken back. The last
    question or written yes counts: asked again, it ends the former yes at once, whatever comes of it, a "no", free words, or nothing.
    **H** also takes it back by its number. The status shows it while it is in force.
  - Unanswered (tool closed without a choice): asked again **once** by **S** on the next turn, then it stays the turn's output.
  - **Free words** instead of a choice are no lack of answer: S answers in text, without the dialog. T signals neither the reminder to S
    nor the one to H for that gate, and closes the latter. The gate stays `asked`, so S is `waiting` and not silent. S asks it again once
    the talk is settled, but for a choice that it has worded and whose yes opens no act, which S records instead.
  - Several gates that already wait, and depend on no answer of each other, may be shown in one call of the dialog, four at most: each
    is settled alone.
  - **T** keeps the list of undecided gates and signals it to **H** (beyond N hours, at the top of the orchestrator's view).
- **Invariants.** A gate is decided only by **H**, in the session that asked it: in its dialog or, for a `go` or a `closure`, announced,
  by the name of its plan or session, or ahead, by the words that T finds there. A message (even from `S0`) is never an answer and never changes a session's scope: a scope
  change is an `arbitration` gate asked in the session. A confirmed instruction may only restrict it. A decision the human writes freely in
  a session is **recorded by S** as a decided gate, quoting the human and naming its target, otherwise it does not exist for the system;
  when the target is not clear, S asks the gate. T cannot tell what the words were about: such a decision is shown with the next question on
  its subject, and never replaces that question, a `go` given in writing apart; but it ends an open choice that the same session has worded
  about the same target and subject. Only an answer to a question refuses the same question
  again, in two cases. An `arbitration` whose options the session wrote is refused for the same target, subject and revision; on another
  revision it is asked. The one that T words after a second failure is refused as long as the decision is not carried out. No answer ever
  stops a `go` or a `closure` from being asked again. T refuses a free decision whose words are in no
  entry of the human in that session, dialog answers included, what is pasted or quoted in a typed one apart, as for a go in writing;
  a word of refusal does not stop it. **O** reads the gate log before asking or relaying a question.
  Publication: the final act is executed by **H**.

## Message

State is read, never announced: a merge, a blocked run or a new address is a row of the registry, not a message. Besides the
report and the reason of a send-back, only two things are written from one agent to another: a **request**, which somebody must
close, and a **note**, which nobody has to answer. What the human decides for several sessions at once is an instruction (see
Instruction), not a message between agents.

### Request

- **Attributes.** Id; sender and addressee, each the role `JORCH`, a plan (its current run), or the address of a session that is
  not a run; type (`question` | `act`); text, never truncated; object concerned, with its revision only when the answer holds for
  that revision alone; `follows` (an earlier request, optional); deadline (set by T from a published value); answer.
- **States.** `open` → `answered` | `withdrawn` | `lapsed`.
  - `→ open`: **S** or **O**; **T** identifies the sender and refuses a closed or reported addressee and a plan without a live
    run (the request goes to `JORCH`, a fact goes in a note).
  - `open → answered`: the **addressee**, by an answer that quotes the id. Being displayed or read closes nothing, and silence is
    never an agreement. A request that only the human can decide is answered by saying so; the sender asks the gate.
  - `open → withdrawn`: the **sender**; or **T**, for a `question` only, when the sending run ends. An `act` outlives the run,
    whoever has to answer it.
  - `open → lapsed`: **T**, when the revision given has changed or the run or session addressed is closed; **O**, on an overdue
    request, with a reason. The sender is told.
  - Past its deadline, a request stays `open`: T signals it to **O**, and to **H** when O is the addressee.
  - Closing a relieved session withdraws and lapses nothing: its requests follow the role or the plan, in both directions.
- **Between two runs.** Allowed without going through O, which sees the request in its view and is not woken by it. The run that
  answers records an agreement as a note on both plans.

### Note

- A fact attached to one or several plans: id, author, text, timestamp. Written by **S** or **O**; no addressee, no state, no
  answer; never edited, a later note corrects it. T hands the notes of a plan to its run at start, resume and handover, and at
  its next command when a note is added meanwhile. A note wakes nobody and blocks no closure.

### Pending items

**Pending** for a session: the open requests addressed to it, the instructions it must acknowledge and, until it acknowledges
them by an explicit act, the answers and lapses of its own requests, its send-backs, the end of an instruction that it
acknowledged or that refused it and, for O, the signals of T. While its `done` report is current, a session owes no
acknowledgement for an instruction or its end, nor for the answer or lapse of an `act`: that answer or lapse is then pending for
`JORCH`, which asks the gate itself if one is needed.

A decision of the human that leaves nothing to carry out is no item: its notice is written closed, unless the session that asked has a
current `done` report, whose closure may wait for that answer. An answer given in the window of the session that is to be told is not
handed to it by a `wait` during the turn of that answer, nor in the 5 seconds after it, and never for more than 10 minutes after the
answer while that turn has no recorded end; a command hands it at once.

T marks each item that it hands to a session. The mark avoids repeating, it proves nothing and closes nothing. It belongs to one
attempt, only the current attempt writes it, and T erases it when the conversation is compacted or cleared. An item still pending a
published delay after its mark is handed over once more; two delays after its first mark, it is signalled to **O** (to **H** for O),
once the second delivery has had its own delay or nobody has come to take it, and at the latest once the silence delay has passed.
For O only, an item signalled and still pending is handed over again each time the silence delay has passed since its last mark: two
turns that an outage or a quota ends on an error must not be the last ones, since nobody else goes on. It is not signalled again.
The delays of a delivered item start at the end of the turn running at its mark, or of the turn that its delivery started; those of
an item never delivered start at its creation, or at the end of the turn running then. A later turn never moves them, but while a
turn runs, T neither hands over a marked item again nor signals it. A turn **runs** from its start to its recorded end, as long as
its harness lives and has given a sign of life (a hook or a command) within the silence delay, or shows the human a dialog that
still waits: the end of a turn can be lost, and a killed harness records none. Closure keeps its own, stricter reading. A cause is
signalled once, even if its signal is acknowledged while it lasts. The go of a plan that cannot start is not late: its delay
starts when the plan can. A signal is itself never signalled: H sees at the top of the status, once, an orchestrator that is
dead or that nothing reaches. After a start, a resume, a compaction or a clear, T also gives a session every active instruction
in its scope, acknowledged or not.

1. **At work**: every command of T run by a session hands over what is not marked yet, but `jorch eta`, whose text nobody reads for that, and `jorch usage`, which a hook runs.
2. **At a start, at each prompt and at the end of a turn**: a background hook of T starts a `wait` if none lives for the current
   attempt. T asks nothing of the session, and a hook never holds back the end of a turn.
3. **Idle, or during a turn**: `wait` returns at once for a pending item not marked yet, then on a new one, between two turns on one
   whose delay since its mark has passed, a decided gate, or the state changes that concern its session; never on every
   event. Its end gives the text to the session and starts a turn if none runs, so it never ends on an error of its own: it keeps
   trying. It ends by itself before the harness would end it in silence: it then gives every item still pending, and says that nothing
   is only when there is none. It is **armed** when the process
   that recorded itself for the current attempt lives. An idle session without one for a published delay is signalled to O (to H for
   O). The delay starts when T first sees the session without one, not at its last turn: a `wait` that has just ended to wake its
   session is no fault.
4. **After a stop**: a turn stopped by the human or by an error of the harness is recorded by the hook that the harness runs then. An
   item not marked after a published delay is signalled to O (to H for O), whatever the hooks did. T evaluates the delays at each
   command and in every live `wait`. After a stop by the human, a session may be woken and still leave a request `open` until the
   human writes: its deadline signals it.

- **Invariants.** One log: requests, notes and instructions live in the registry, state events in its event table. No message
  carries a decision of the human. No answer changes a scope or a go. No secret in a text (Guard 2). T accepts a `done` report
  only when nothing is pending for the session and no `question` it sent is open: S answers, acknowledges or withdraws first. A
  closure by H or an abandon is never held back, but one on a yes given ahead, by what waits for the session: it closes the items of
  the session, withdraws the questions it asked and lapses
  what was addressed to it, except for a relieved session. An `act` that it asked stays open.

## Instruction

- **Definition.** A decision of the human that **restricts or stops** work beyond one session: "no delegation to that harness",
  "stop after the current task". It only adds refusals: its text never removes a check, a review, a test or a gate, and never
  authorizes a go, a publication, a closure or a wider scope.
- **Attributes.** Id; exact words of the human; scope (every session, `JORCH` included; a repository, by its name; named plans); `blocks`,
  the acts T refuses (closed list: `launch` | `integration` | `push` | `all` | `none`); end (a date, or until lifted); session where it
  was confirmed; acknowledgements.
- **States.** `active` → `lifted` | `expired`.
  - `→ active`: **H**, by the `instruction` gate. **S** or **O** asks it in the session where the words were written; it states
    the text, the scope, `blocks` and what T cannot enforce.
  - `active → lifted`: **H**, by the same gate, in any session. Lifting removes these refusals and nothing else: other active
    instructions still apply, a go withdrawn meanwhile stays withdrawn.
  - `active → expired`: **T**, at the end date.
  - A free sentence never creates or lifts an instruction: the gate is asked, and T checks the human origin both times.
- **What `blocks` refuses.** An act whose actor **or** target is in the scope; when the scope is a repository, an act of `JORCH` that
  has a target counts by that target alone, wherever `JORCH` runs. `launch` covers a resume; `all` covers every act that starts,
  changes or lands work, the start of a task included, but not the commit and the check of a task already running. T checks it in
  the transaction of each act, the claim of a start and the move of the trunk included. Never refused: an acknowledgement, a
  request, an answer, a gate, a report, a closure, the start or resume of the role `JORCH`, and an act of H, whom T reminds of the
  instruction.
- **Who receives it.** Every session in the scope, whenever it is or becomes `active`, receives the text from T, not from another
  agent, and acknowledges it by an explicit act. Until then T refuses its new acts, except those that `blocks` never refuses.
  Past a delay without acknowledgement, T signals the session to **H**. Once lifted or expired, an instruction owes no
  acknowledgement; T signals its end to O, which may be waiting to launch, and to every live session that acknowledged it or that
  it refused.

## Handover

- **Definition.** Relief of a session at the context threshold, for the orchestrator as for a long `run`. A talk or a framing is not
  relieved: T signals the threshold to it too, it reports where it stands, and H opens another one.
- **Threshold.** T reads the size of the context in what the harness records. At 200k tokens, and again at every 50k above, it
  leaves the session an item. Its sub-agents do not count. S chooses the moment, or acknowledges the item when its work is about to end. Left pending, it is
  signalled like any other item.
- **Content.** The incoming session **reads** the state in the registry (sessions, queue, open gates, open requests, notes, active
  instructions); the outgoing one writes only a **short note** of what is nowhere else (intentions, leads), never a copy of state.
  T warns both sessions of a note that is too long, and of a line that gives the state of an object of the registry. It refuses neither:
  what protects is that a note is never read to decide, and that T shows the state itself, read at the transfer, before it. A file
  that the note names is in `$JORCH_OUT`: the temporary folder of the former session goes with it.
- **Transitions.** Trigger: **T** signals (200k), the outgoing **S** chooses the moment; start the incoming session: outgoing
  **S**, **one** command, which records the note; confirm: the incoming **S**, by its first act, which shows that its agent works
  and not only its harness; transfer the lease (orchestrator) or the ownership of the worktree and plan (`run`): **T**, the
  outgoing session becomes `relieved`; close the outgoing session: **H** for an orchestrator, each time or ahead, **T** for a run,
  deleting nothing.
- **Transfer point.** S suspends writes and waits for its agents to stop, then ends its turn. The incoming session starts without the
  right to act: until the transfer, T accepts only its confirmation. T transfers in one act, once the outgoing session is **at rest**: its
  turn is over, and for a run nothing works in the background. A dead harness is at rest: the note is already in the registry, and the
  transfer goes on. When a turn ends on an error, the harness says nothing of the background: the stop below settles it. Nor does it when
  the human stops a turn: what the last turn that ended by itself had left there still counts,
  even if it is over since, until a turn ends by itself. A question shown
  to the human is a turn that runs: their answer is recorded first, under the outgoing session. T keeps `interactive`, hands over
  everything pending, whatever the outgoing session was already given, shows what the human decided there, tells whether they have written
  there since the note, and has the incoming session ask again the gates still needed that lapsed, without relaying any answer. A choice that H answered in
  free words is shown apart, to be talked about and not asked again, unless its yes opens an act. What was
  decided stays decided, and what is still to be carried out goes to the new holder.
- **The former orchestrator.** The new one always proposes to close it. T says how at the end of the transfer, and in the status as
  long as the former one is open. With a yes given ahead, or a yes about it, O closes it and says so in its window. Else O announces its
  closure at once, whatever runs: an announcement holds nothing back. A gate already open is named, not opened again. The gates that
  lapsed always wait for the words of H, but for a `go`, which O announces again at once unless it is the one of a brief. A lapsed
  question about the yes given ahead is not to be asked again once a later one was: it would end the yes in force. Once H has
  chosen to keep it open, T says that it is their choice, and O does not ask again.
- **A run.** Its files are not protected by the attempt number, so T stops the processes of the outgoing session, and observes that
  they are gone, before the transfer. Everything that could refuse the transfer is checked before that stop, never first after it:
  a go withdrawn once the stop has begun reaches the new session, which commits and reports `blocked`. Files that are not committed
  stay as they are; so do the state of the task and its failures. The handover is no new attempt of the go. To begin,
  it needs a go that is not withdrawn, like a resume.
- **Giving up.** The outgoing session keeps the job until the transfer. T gives a handover up when the incoming session fails to
  start, dies or has not taken over at a published deadline, or when the outgoing one has meanwhile reported, been resumed,
  replaced or abandoned, been told by the human what becomes of a run that failed twice, or, alive and before T began to stop it,
  has lost its go. It stops the incoming session, closes it, and tells the outgoing one why (resume if dead), unless it has
  reported. Past the deadline, any live `wait`, `jorch status` or command of a handover does it, and the usual signals speak again:
  a handover never hides a dead session for longer. After the transfer, only the incoming one resumes.
- **Invariant.** After the transfer, the outgoing session no longer acts (read only); one session holds a role, a plan or a
  worktree at a time.

## Integration

- **Attributes.** Session; range `old..merge`; trunk (`dev`); evidence (fresh review cited, targeted tests and result); mode
  `local` (merge on the local trunk, verified push) or `MR` (third-party or public repositories; not in increment 1; decision A4).
- **States.** `requested` → `refused` | `prepared`; `prepared` → `refused` | `integrated` → `pushed`; `integrated | pushed` →
  `reverted`.
  - request: **S**, while it is `active`: once it is `reported`, T merges nothing more before a send-back (new words of H after the report of a framing count as one, but not those written before H answered its `closure` gate, which that answer settles), and only repeats the answer about a merge already recorded.
    A framing has no run: it lands only files that the project declares to be **documents**, with the review cited, and no plan `ready` that T
    could not run.
    That is not the list of files that need no test, which may hold scripts and tests. Never landed so, whatever the project
    declares: the project file, the rules that a harness reads in every session (`CLAUDE.md` and the like), which go through a plan,
    and a plan that is `queued`, `running` or `done` or that a live run carries. No plan `go` and no test evidence apply.
    A talk has no run either. It lands the head that H has accepted (`not-accepted` without that yes), and may do so several times;
    after its report, only once H has written there, as a framing. Its code is reviewed and tested as that of a run; what `notCode`
    of the project file holds needs neither, so a picture, a model or a text lands on the yes alone. It never lands what a framing
    may not land either, nor any plan or brief. A need that is not made in the talk goes through a framing, or a small task of O.
  - **The command of the texts.** A project may name in its project file, `texts`, a quick command. T reads it on the trunk and plays
    it on what a framing or a brief would land, without preparation nor turn, a minute at most. Red there and green on the trunk:
    refused, and nothing lands. Any other end that is not green: T warns, and the text lands. A run plays none: its criterion judges
    it. An idea plays none either. The merge of a talk plays it when no code changes and the project names no `suite`.
  - `→ refused | prepared | integrated`: **T** on the exact candidate (expected trunk and reviewed head), valid holder and go,
    prerequisites re-checked for a run, `acceptance` given by H to this very head when the trial is before the merge and this is its last
    task, or the trial of that head written when it is after,
    targeted tests selected and green (code without a test = refusal), review cited and countable (`not-reviewed`), without a
    critical or major finding unless H has said to deliver this head with them (`serious-findings`), clean worktree and, in a
    repository whose trunk T pushes, no secret in the commits of the branch, but one that **H** has said to be none. Base change:
    T starts again from the observation, recomputes and retests; work change: new check, then new review, then a new `acceptance`.
    After a refusal S corrects and asks again.
  - **One at a time.** The merge of a run, and that of a talk, waits until no other one is under way, then is prepared on the trunk that this one leaves.
    The landing of a framing, which runs no test, waits for nobody: a run whose tests it overtakes is prepared and tested again. So do an
    idea and a brief, which land without waiting for the turn of a merge. T prepares and tests a merge three times at most, and tries to
    land an idea or a brief ten times, then refuses with `trunk-moved`.
  - **Prepared, tested, then landed.** T computes the merge without touching any checkout, creates the merge commit with the run (or
    the session, for a framing or a talk) and attempt numbers in its message, and records that commit (`prepared`). It runs the tests on that
    very commit, in a temporary checkout, then moves the trunk to it in one act that fails if the trunk is no longer the expected
    one. After a crash, the observation compares the recorded commit with the trunk: there, the merge is `done`; not there, it is
    `absent`; the work on the trunk through another commit is a `conflict`. A merge found `done` answers the request only if the
    head it merged is still the head of the branch; otherwise the later commits are a new request, with a merge of their own.
    Presence in the history says that the merge landed, not that its work is still there: `reverted` is read in the registry.
  - **New entries of a changelog.** When only files named `CHANGELOG.md` are in conflict, none renamed, and the head does nothing to each
    but add entries at the top of one section, T puts them at the top of the same section of the trunk, which has changed nothing above them
    and still has an entry there, and refuses any other conflict.
  - **Green together.** The criterion has judged the head of the branch, not what landed beside it since. T plays on the merge
    commit the criterion too, when its files are not those of that head, and, without a `suite`, in every case the tests that
    others landed since the worktree was made, and those that the criteria of these runs name. The tests come first: they see
    what the preparation makes, not what the criterion does. The tests of the earlier tasks of the same plan count among them,
    however old. So do, for a talk, those that its earlier landings have changed or named, which never stand for the test that new
    code needs; a talk has no criterion. The tests that a talk has named count for the later merges as those of the criterion of a
    run. Red, it refuses, and S merges the trunk into its branch and corrects.
  - **Whole suite.** When the project file of the expected trunk names a `suite`, T plays it last on the merge commit, in every
    case, in place of the tests of others, which it holds; the tests of the work and the criterion are played as above. Red, it
    refuses: asked again on the same head, T plays it again, and the check, the review and the yes to that head still hold.
  - **Project file.** The one of the expected trunk judges the merge. The one that the merge brings must be readable too, else a refusal:
    on the trunk, it would stop every start of a plan and every merge of its repository.
  - **Work of others.** A review of the whole diff judges the work against the merge base of the trunk and the head, so that it shows
    what a merge of the trunk into the branch, badly solved, takes out: after such a merge, the review is a whole one. T looks at
    it too, and says it in the report, after the merge: it refuses nothing.
  - **Test evidence.** At least one selected test really ran, one of the work itself when it brings test files, and all are
    green. No test selected for code, none executed, only skipped ones, or an unreadable result: refusal.
  - **Evidence.** T keeps the review, with the number of findings of each grade and the gate of the yes to deliver, the
    `acceptance`, and the tests that it played, which it says when it answers. A merge of a talk that changed no code holds no
    review, and that is no anomaly of its report.
  - Reservation, go, `acceptance`, the yes to deliver, revision, holder, attempt and active instructions are checked again in the
    transaction that lands the merge: a go withdrawn or a yes taken back during the tests, or a second call that took the
    reservation, lands nothing. Nor does a yes to other tests than those played, given by a talk meanwhile.
  - The trunk is checked out in no worktree, otherwise that checkout would go stale: T refuses to integrate, and already refuses
    to launch.
  - `integrated → pushed`: **T** on a SHA verified green, the newest merge that it has landed, unless an instruction blocks it, for a
    private destination that **H** has named by its address and where **H** has made the first push; towards a public one **H** alone
    executes after the gate and verification, T records. Moving the trunk forward does not extend the evidence: what H adds after that
    merge waits for the next one, or for a push by H. One push may bring several merges, never by force. `pushed` is said of a merge that
    the remote is seen to hold, whoever has sent it. A remote that holds commits the trunk lacks is left as it is: T pushes nothing and
    tells O. One that has lost a commit that the trunk still has is not given it back: T tells H.
  - Red: each push has its own result of the CI. **T** has a red played once more; still red, it compares with the results before, job by
    job: the **first merge of the red series still going on** owns it. A push that brought several merges, or a series older than what T
    has seen: owned by **O**. Red, then green when played again: no series. **H** chooses what follows, at an `arbitration` gate that O
    asks. A red holds nothing back: launches and merges go on, with a warning.
  - `integrated → reverted` (before push) and `pushed → reverted` (after push): **O**, by a `revert` of the designated merge,
    never by rewriting the remote trunk. T records the effective revert before re-arming the plan as in Plan; on a conflict, O
    keeps the incident and has the conflict resolved. The fix is a **new** `run` session launched by **O** from the trunk.
  - Dependents already launched of a reverted plan: **T** reports them to **O**; they go on, but **T** refuses their integration
    until the prerequisite is `done` again. Dependents already integrated (decision C4): **revalidated**, never reverted in
    cascade. **T** suspends their validity and that of their own dependents, holds back the starts and the distribution (push,
    publication) that depend on them; once the prerequisite is `done` again, **T** replays their criteria in prerequisite order.
    Green ones regain their validity; **O** has only the failures redone, by a new `run` session. Their validity is never
    deduced from the old `done` alone. For this, a `done` plan carries a registry attribute `validity` (`valid | suspended`,
    written by **T**); a `suspended` plan satisfies no prerequisite; on a red revalidation, **T** moves it `done → queued`
    under a valid go (a new attempt, as after a revert).
- **Invariants.** The remote trunk is never rewritten. Sessions watch neither pipeline nor push, with one exception: in a private project, **O** reads the CI of the request from the trunk to the main branch, and merges it at the commit that is green, on a yes of **H** to that very commit. The trunk is kept.

## Typed agent

- Roles: implement, test, edit, review, scout. A plan gives its task to `implement`, `test` or `edit` only: `scout`, like the
  reviewer, is started by a session and commits nothing. A scout reads in volume, read-only. Tier: closed vocabulary `fast |
  standard | deep | apex | inherit`, set by the policy (**H**), which also says the model of each tier. The plan picks the role
  (framing **S**); never a concrete model in a plan or a prompt.
- **Level.** The role gives the tier. A task may ask another one, among those to which the policy gives a model, and an effort (`low |
  medium | high | xhigh | max`). It is the level of the role of the task in this run, and the agents of that role write everything there,
  a second try and a fix included. It applies neither to the session that leads the run, nor to the reviewer, nor to a scout. H sees it
  at the go and may change it there (see Gate). T sets it when it starts the harness: no session has to pass it on.
- **Writer.** At a go, H may have OpenCode write the task in place of the typed agent, with a model of another provider
  (`jorch gate ask go <plan> --writer`); a plan never says it. The session still leads, and the reviewer is still Claude's. S calls
  `jorch task write`, which holds the reservation of the task: T gives the box of its commands the programs that `config.json` names for
  the repository, sends the authorized text, what S asks to correct and the output of a red
  to the provider, has OpenCode work in a copy of the head, and brings what it changes back as one commit on the branch. The go is the yes
  of H to send. A try has one conversation. A call that ends early is a cut, no failed try; at the second one of a try, H chooses that Claude
  finishes, waits, or stops.
- Review: always a fresh agent that did not write the work. In a run, critical and major findings are fixed before the merge. Minor
  ones alone never send the work back: it is integrated, and each one left, of an earlier review too, is under the open points of the
  report. After a fix that changes only tests, documentation or comments, the check is played, then a fresh reviewer reads that fix
  only. After any other fix, once the trunk was merged into the branch, or in a doubt, the whole diff is reviewed again. So it is
  for any new head made while a critical or major finding stays uncorrected, a yes to "deliver as it is" included: a review of a
  fix alone says nothing of it. A framing always gives the whole diff. A text that a program or an agent follows is code here.
- **Reviews are kept.** A review stays in the output folder of its session, where `jorch lessons` counts its findings by grade, and names
  one that it cannot count to be read whole.
- **Two reviews with a serious finding.** From the second review of a session with a critical or major finding on, in a run or a
  framing, the session corrects nothing and asks H first, by an `arbitration` of its own, at each such review: go on, deliver as it is,
  or cut the plan. "Deliver as it is" is the only exception to the fix before the merge: it holds for that commit and its findings,
  and a run lists them in its report. T counts no review and does not check when H is asked: at the integration it reads the
  commit of the verdict and the grades, and holds the merge on a serious finding (see Integration).

## Epic (view)

- **Decision A2.** The epic is **not** a state object. In the repository, a small file written at creation (goal, overall DoD);
  its **members** are the plans that declare `epic`; the list and the graph are **generated** from the `epic` and `requires`
  fields. No file that two parallel framings modify; no integration gate depends on it.
- **End.** An epic is finished when all its members are `done` and **H** has accepted the `acceptance` of the DoD for these
  members and results (gate log), which **O** asks; this is a reading (**T**), not a stored status. It holds nothing back. A no undoes
  nothing: what is missing is a new plan, and a new member makes the epic unfinished again.

## Cost (attribute)

- **Estimate.** One duration and one amount in dollars, written in the task by who writes the plan. It covers the run of this task, agents
  and review included; neither the framing, nor the brief, nor the orchestrator. Absent or unreadable, T says so and refuses nothing.
- **Real.** Per session, so per task: one run each. The amount is the one that the harness itself gives, agents included, at its list
  prices, whoever pays; jorch has no price list. **T** reads it in what the harness has recorded, once the session is closed and its
  processes are gone: a session that lives has none. A part that the harness could not record, since it was killed outright, is
  said (`at least`), with the tokens; so is a conversation begun elsewhere and opened in its window, which is not counted. The duration goes from the launch to the last `done` report, waits included.
- **Compared.** T shows both at the closure, and for the sessions closed last. Resumed, a run is one session and one amount; handed over,
  the amounts of its sessions are added; a plan that took several runs also shows their total. The orchestrator is a session like the
  others, whose figure comes when it ends.
- T shows them and decides nothing on them: no refusal, no signal, no anomaly. What cannot be read never holds a closure back.
- Out of model: any quota on the cost of a session (the share of the Claude quota is in Queue), short windows, coverage, one-off
  measures, a second store, a budget, a price list.

## ETA (view)

- `jorch eta` shows the sessions at work, each with its step and when it should end, then the queue: what holds each plan that has its
  go, and whether that is H. `/jorch:status` shows the same text inside a session, without a turn: the model never reads it.
- Between the sessions and the queue, it gives the share of the Claude quota that is used: of the week, the part of it used since midnight, its
  reset, when it was read, and the window of 5 hours when there is one. The sessions that T started give it the figures of the harness after
  their turns; T keeps the last reading beside the registry, not in it. A session paid with an API key gives none and takes none away. None, a file that cannot be
  read, a week reset since, or turns ended well after the reading are said in place of what is not known. With it comes the ceiling of
  the day (see Queue), corrected by H if so, whether it is passed, and what H has said of the day.
- Under it, only when H has asked for it (`"quota": true` in the key `opencode` of `config.json`, off by default, and not the `quota` of
  the ceiling of the day) and the model that H has set for OpenCode is one of OpenAI, the share of the OpenAI quota that is used: of the
  week and of the window of 5 hours. Before the text is made, T asks them at one address of OpenAI
  (`https://chatgpt.com/backend-api/wham/usage`), to which it sends the token and the account of the login that OpenCode keeps in its
  database, which T reads, never changes nor renews, and keeps nowhere. T keeps the figures and
  the last try beside the registry, and asks at most once every 5 minutes. When they cannot be read, the line says why. The same line is
  in the question of a brief for a model of OpenAI, when H has asked for it. It informs: no ceiling, nothing held back, and a figure that moves does not undo the
  yes of H to that question.
- The estimate of a plan stays one figure (K1): the range is **computed** at each call, from the sessions of the past or from that
  estimate, and never written. A session that waits for H has no clock time, only what is left after their answer, and the time spent
  waiting for H counts nowhere. Too little to go by gives no range, and says so.
- T decides nothing on this view. The command writes nothing in the registry, starts and stops nothing, and, unlike most
  commands of a session, hands over none of its notices: nobody would read them there. `jorch usage` hands over none either.

## Guards (cross-cutting invariants)

1. A session writes only in the worktree it owns; every git mutation names its target (`-C <absolute path>`). T checks
   ownership and branch at every managed mutation, agents included; an explicit but shared target is refused.
2. No secret in the repository, or in a request, a note, an instruction or a report; secret scan before any push and, where T pushes the
   trunk, before any merge. What excuses a secret never comes with it: the remote holds it already, or H says it.
3. An act reserved to H (start or replace the orchestrator, withdraw a go or a yes given ahead, abandon, set an idea aside) is refused from
   a session that T started, unless it executes a decided gate. A conversation of the harness that T has not started may only read,
   capture an idea and bring the orchestrator back (`resume` without an address): every other command is refused to it, one added
   later too. This stops a mistake, not a malicious agent.
4. A guard hook is best-effort: it doubles an invariant of the model, it does not replace it.

## Out of model (explicitly)

Memory and doctrine outside this spec (the spec **is** the doctrine); dashboards and views; delegation to another harness as a
separate concept (a harness is a session attribute); the publication sequence (release merge request,
tag), carried by the increment that publishes.

## Mapping to the four jobs

| Job taken from the human | Concepts that carry it | What the human keeps |
| --- | --- | --- |
| Sessions | Session (launch, resume, close), Report, Message, Instruction | closing the sessions they talk in; abandoning |
| Context | Handover, Task (ceiling, fresh agent) | closing the outgoing orchestrator, each time or ahead |
| Order of work | Plan (`requires`, order of its tasks), Epic (view) | the go, the priority, the orphans |
| Execution queues | Queue (slots, order, heavy commands), Orchestrator | the go, the number of slots |

## Decisions

- **A1** A single task is a size-S plan with one task (rejected: a distinct queue object).
- **A2** The epic is a generated view + a small goal/DoD file (rejected: a full object).
- **A3** Closure: H for talk, framing or interactive sessions; O on criteria attested by T for a run (rejected: always H;
  criteria alone).
- **A4** Integration through merge requests stays a mode, outside increment 1 (rejected: dropping it).
- **C4** An already integrated dependent of a reverted prerequisite is **revalidated** (validity suspended, starts and distribution
  held back, criteria replayed in order after the fix, only failures redone) (rejected: reverting in cascade and redoing every
  dependent).
- **T1** to **T4** and the moment of the `acceptance` were asked of H one by one. The other rules on plans of several tasks, on cycles, on the end of an epic, on how long a yes
  holds and on the slot of a run that waits were proposed by the
  plan of increment 4, and accepted with it.
- **T1** Each task of a plan lands on the trunk by itself (rejected: the tasks gathered on a branch of the plan, landed at
  its end).
- **T2** The tasks of a plan go one after the other (rejected: side by side when the plan says so; that is several plans).
- **T3** A plan stopped or rewritten keeps its finished tasks (rejected: a new plan for the rest; everything done again).
- **T4** H accepts a plan once, before its last merge (rejected: after the merge; also between two tasks).
- **M1** Two writings between agents: the request, open until answered, and the note, attached to a plan (rejected: no message at
  all; a full log with read marks).
- **M2** An idle session is woken by a `wait` that the tool arms and watches (rejected: a `wait` that the session arms when the tool
  asks; the messaging of the harness; a reminder at commands only).
- **M3** A decision for several sessions is an instruction, said once, with a scope confirmed by H; it restricts or stops, never
  authorizes (rejected: an instruction that authorizes; one question per session).
- **M4** Two live runs may send each other a request directly, visible to O; silence is never an agreement (rejected: everything
  through O; everything settled at framing).
- **Q1** A slot is a count of live runs; each run has a new window (rejected: permanent windows, reused from one run to the next).
- **Q2** jorch has no limit of use: the number of slots is the only setting, and it holds back O, not H (rejected: a quota threshold,
  a `green-light` gate to exceed it). **Revised by H on 28 December 2026**: a ceiling of the day, computed from what is left of the
  week, holds back O, not H, and O asks H, by an `arbitration`, before it launches above it; what cannot be read warns and holds
  nothing.
- **Q3** One merge of a run at a time, tested on the trunk it will join (rejected: tests side by side, thrown away when the trunk moves).
- **Q4** One heavy work at a time on the machine, whoever starts it, with a setting to allow more. It waits for a job of the CI that runs
  there, 30 minutes at most; the CI never waits (rejected: a list of heavy commands kept by H, which would miss what costs most).
- **P1** T pushes the trunk after a merge, once H has named the remote and made the first push (rejected: a command of O, when it sees fit;
  a yes of H each time). **Revised by H on 24 December 2026**, before it was built, with P4 to P6: until then T pushed by itself from the
  setting on, and each merge had its own push.
- **P2** The trunk is pushed directly, and the CI read on GitHub and GitLab (rejected: a merge request for each plan; GitLab alone).
- **P3** A red CI is played once more, then T names the merge and H chooses (rejected: a revert by O alone; a warning and nothing else).
- **P4** In a repository whose trunk is pushed, a branch that holds a secret does not land; a false one stops its run until the yes of H
  (rejected: a warning; found at the push only, when the trunk has to be rewritten and an older run can bring the secret back).
- **P5** The push comes first, the reading of the CI after it, in a version of its own (rejected: both at once). Until then, H gives the
  setting to no repository whose CI runs on its trunk branch. P3 is kept, or changed by H, once a few reds have been seen.
- **P6** One push may bring several merges, in a short process apart (rejected: one push for each merge; the push inside a `wait`).
- **N1** One orchestrator for all the repositories, one queue, common slots (rejected: one orchestrator for each repository).
- **L1** The level of the agent that writes is in the plan, shown at the go (rejected: the role alone; a level given at the launch).
- **L2** H changes a level at the go, which is asked again with it (rejected: a corrected plan, then another go).
- **L3** A plan may only ask a tier to which the policy gives a model: today `fast`, `standard` and `deep` (rejected: `apex` opened now).
- N1 and L1 to L3 are decisions of H. The other rules on names, on a repository that is absent or has moved and on what a level covers
  were proposed by the plan of several repositories, and accepted with it.
- **Y1** A `go` that was announced may be given in writing: O says what the words mean, T checks who wrote them, when, and that nothing has
  changed. So may the `go` of a plan that H names, without an announcement (rejected: the dialog for each go, which takes two turns of H; a
  question that shows without a word of H, which holds the reports back). Decided by H on 24 December 2026. The other rules of "A go in
  writing" were proposed by its plan, and accepted with it, the exception of a brief included. **Revised by H on 28 December 2026**: with a
  word of refusal in the message, T takes no written yes, and the question shows; pasted and quoted texts are not the words of H.
- **W1** A framing classes a need first, small, medium or large, and large starts at 10 points of the definition of done. Decided by H
  on 27 December 2026.
- **W2** After two reviews with a serious finding, runs and framings ask H, wait with nothing corrected, and ask again after each
  later one. Decided by H on 27 December 2026. The other rules on a large plan and on this question were proposed by their plan, and
  accepted with it.
- **W3** A critical or a major finding holds the merge, of a framing as of a run, until it is corrected or H says yes to deliver
  as it is, for that commit alone (rejected: critical ones only; never hold). Decided by H on 28 December 2026.
- **W4** A project may name its whole suite, which T plays on every merge of a run, and on no check (rejected: the whole suite at
  the check; once for several merges, which would leave the trunk red). Decided by H on 28 December 2026.
- **K1** An estimate is one figure for the time and one for the dollars (rejected: a range; a size without a figure).
- **B1** A brief is on the trunk before its go, like an idea (rejected: only after the yes).
- **B2** H tries a small task that no test can prove, before its merge (rejected: such a task goes through a framing; the review alone).
- **B3** A fresh agent reads the code for a brief, and O still does not (rejected: O reads it; nobody does before the go).
  K1 and B1 to B3 were asked of H one by one. The rest of Cost and Brief was proposed by the
  plan of that version, and accepted with it.
- **R1** H closes an orchestrator that has been relieved. The new one always proposes it, and H may give the yes ahead, with an end
  (rejected: closed without a word of H). **Revised by H on 24 December 2026**, after the first real handover: the new orchestrator had
  asked which plan to launch, without saying that the former one was still open; and over a night of several handovers, H had wanted to
  give the yes once. Until then the question waited in every case until H was there, and no yes could be given ahead. The rest is a
  proposal of the plan of that lot, which H accepts with it: how that yes is worded, shown and taken back, which orchestrators it covers,
  what "nothing runs" means, and that one kept open is not proposed again. **Revised by H on 26 December 2026**: a closure is
  announced and given in writing, as a go, and a yes ahead covers every finished session. "Nothing runs" no longer matters.
  **Revised by H on 29 December 2026**: that yes covers the runs too, those in which H has written and the reopened ones, when all
  their work is on the trunk, and open points hold no closure back.
- **R2** T stops the former session of a run at the transfer, since its files change hands (rejected: it stays open, its tools refused by a
  hook).
- **E1** A command of its own, `jorch eta` (rejected: more lines in `jorch status`, which stays as it is).
- **E2** The end is a range of clock times (rejected: one hour).
- **E3** A table (rejected: short lines), its columns in this order, the first ones being those that a tablet shows without scrolling:
  the session, since when, the end, the step, why. E1 to E3 were chosen by H on 27 December 2026.

- **L1** A talk lands the work that H accepts in it, on one yes at the end, after the tests and the review (rejected: a brief and a
  run to take over what is made; a yes before the review and another one after). Decided by H on 29 December 2026.
- **L2** The review by another agent stays as soon as code changes; pictures, models and texts land on the yes alone. Code without a
  test is refused, as for a run, and what leaves for the forge is what leaves after a run. Decided by H on 29 December 2026.

## "Working and maintainable" criteria

Working:
1. **New workstation in 1 hour**: the public guide followed on a clean machine, timed.
2. **The four jobs covered**, each shown by a scripted end-to-end scenario (launch → report → close; handover at the threshold;
   a prerequisite that holds back a launch; a full queue that waits for a slot).
3. **Green tests** in public CI, including **one state test per historical failure class** (F1–F18 in
   [`scenarios.md`](scenarios.md); F13 and F16 stay partial by design).
4. **One week of daily use** without going back to the previous tooling.

Maintainable:
5. **One fact, one place**: each concept has a single writer and a single place of state (checkable by reading this spec).
6. **Readable**: no circle of imports in `src/`, held by a test, so that a module can be read without those that use it; this spec
   read in one sitting.
7. **Healthy churn**: under 20 % `fix` commits over the four weeks after each increment.

**Measurement protocol** (thresholds as above).

1. Record version, clean machine and declared prerequisites; from the first step of the guide to O reading the first example
   report, installation included, without outside help, at most 60 minutes.
2. Keep before/after traces of the four scenarios: one authorized closure, one holder after handover, zero premature start then
   one start after satisfaction or release, without override.
3. Map each failure class to an assertion observed on the tested version; absent, skipped or partial does not count as green for
   the whole class. Intermediate increments state their coverage; the final assessment requires all 18: 16 full, F13 and F16
   within their declared partial coverage.
4. A dated log over seven consecutive days: real use every day and a daily statement of any use of the previous tooling for the
   replaced jobs. A missing day means the period is not shown.
5. Check per fact (definition, decision, execution, evidence) its writer, its place and its views; two writable sources of the
   same fact invalidate the criterion.
6. The test of the imports is green on the tested version: it reads the static imports of `src/`, `export ... from` included. Record
   date, duration and end of a complete reading of this spec by H in one sitting.
7. For 28 days after each release, on the public trunk, count the non-merge commits touching the scope declared at the start;
   numerator: `fix` subjects (scope optional), denominator: all these commits. Publish both numbers; no commit: not measurable;
   before the end: provisional. A follow-up indicator, not an observable condition at the end of an increment.

## Smallest usable slice (increment 1)

One local repository, one O role, one run at a time, one reviewed size-S brief already `ready`, without prerequisite,
acceptance or publication. H gives the go on this version; T reserves, O launches, S has one bounded and verifiable task run,
commits and gets a fresh review, T checks and integrates locally. S reports, O reads the result of the check and closes on
attestation (local yes of H if interactive). The registry is enough for the go, the reservation, the resume, the report and its
acknowledgement; no general thread, multi-plan scheduler or framing interface is needed. The queue has one entry.

Exercise also the double start, the red criterion, the resume after merge and the premature report. Refuse requests outside the
profile explicitly; at the context limit, stop at a safe point and report the block. Neither automatic handover nor dependency
management is claimed at this stage. Prove the path in real use on the released version before retiring its predecessor; the
release of the increment is distinct from the example run.
