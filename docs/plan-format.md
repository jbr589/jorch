# Plan format

A plan is one Markdown file of the target repository. This version runs a plan of size S: one task, no publication.
Anything else is refused, and nothing is written.

````markdown
---
id: greet-by-name
status: ready
size: S
requires:
acceptance: no
publication: no
---

# Greet by name

Why this plan exists, for the reader. The tool ignores this part.

## Definition of done

- D1: `greet("Ada")` returns "Hello Ada".
- D2: a test covers an empty name,
  which gives "Hello".

## Task

- role: implement
- scope: ["src/greet.mjs", "test/greet.test.mjs"]
- criterion: ["node", "--test", "test/greet.test.mjs"]

Add the name to the greeting. Today everybody gets the same one, and the users asked for theirs.

### Notes

Leave the other messages alone.
````

## Header

The file starts with it, between two `---` lines: one `key: value` per line, no comment. All six keys are required, each once,
and there is no other key.

| Key | Value in this version | Refusal |
| --- | --- | --- |
| `id` | letters, digits, hyphens; never used by another file | `bad-plan`, `plan-id-taken` |
| `status` | `ready` | `plan-not-ready` |
| `size` | `S` | `plan-size` |
| `requires` | empty, or the ids of other plans of the repository, separated by commas, each once | `plan-requires` |
| `acceptance` | when the human tries the result: `yes`, before the merge; `after`, once merged, when they want; `no`, not at all | `plan-acceptance` |
| `publication` | `no` | `plan-publication` |

An unknown key is refused with `plan-key`, in the header as in the task.

A framing lands no plan with an `id` and `status: ready` that this page refuses: `jorch integrate` gives the same code, with the name of the
file.

A plan is launched once every plan of its `requires` is done; until then, the launch is refused with `prerequisite`.

With `acceptance: yes`, the run has the human try its work, in its worktree, once checked green and reviewed: `jorch trial`, then
`jorch try` of the human, then the question. It is merged only after a yes to that very commit: until then, the merge is refused with
`not-accepted`. The trial and the question are refused, with `no-tests` or `merge-conflict`, as long as the merge would refuse the
commit so. They are also refused to a plan that does not ask for it (`no-acceptance`), for a head not checked or with files not
committed (`not-checked`), and for a commit already merged (`already-merged`). The question is refused with `not-tried` until the
commit has been tried. Another commit, a new `go` or a later no ends the yes, and the question is asked again. The plans that require
this one wait. The human may put the trial off, which takes back a yes to merge it without a trial that has not landed yet, and
may then have it merged without trying it. It does not take back an `Accept it`, unless the trial was shown again since.

With `acceptance: after`, the run writes its trial and merges with no question: `jorch integrate` is refused with `no-trial` until
the trial of that commit is written, and the trial stays in the list until the human ends it. The go of a plan may say another
moment than its file, with `jorch gate ask go <plan> --trial <before|after|none>`: that one counts, for that go. No moment merges a
commit that the human has answered `Not as it is` to (`not-accepted`). A go that changes the moment ends the question still open,
but an answer to it that gives no yes counts: after `Keep it waiting` or `Not tried yet`, the commit is merged only after another go.

## Body

There are two `## ` headings, `Definition of done` then `Task`, and no other: use `### ` in the prompt, code blocks included. A
second task is refused with `plan-tasks`, any other mistake of format with `bad-plan`.

- **Definition of done**: a list of `D1`, `D2`… in this order. The report gives one piece of evidence for each. A long item goes
  on over lines indented by two spaces.
- **Task**: three fields, three more if they are needed, an empty line, then the prompt.
  - `role`: the typed agent that does the work, `implement`, `test` or `edit`. Never a model.
  - `tier`, optional: `fast`, `standard` or `deep`, when the tier of the role does not suit. The policy of jorch, its file
    `setup/model-policy.toml`, gives a model to each: a tier without one is refused at the go, and by `jorch brief`, with
    `plan-tier`, and a plan whose tier has lost its model since then waits.
  - `effort`, optional: `low`, `medium`, `high`, `xhigh` or `max`; else `plan-effort`.
  - `estimate`, optional: what the task should take, as `40 min, 3 $`: whole minutes, then dollars, with or without decimals. It
    is only shown: with the `go`, in `jorch status`, and beside the real figures at the closure and in `jorch cost`. Nothing decides
    on it, and one that cannot be read is shown as such, never refused.
  - `scope`: JSON list of the files that the task may change, as glob patterns from the root of the repository. A file outside
    it is reported as an anomaly, and named in the question of an acceptance.
  - `criterion`: JSON list, a command and its arguments, run without a shell on a clean checkout of the commit. The task is done
    when it exits with 0. It is killed, and red, after 15 minutes.
  - The prompt says why and what is expected.

The agents that write, test and review break each condition of a change only in its serious parts: secrets, backup, deletion, merge,
sending, money, rights. A plan or a brief names any other serious part by one sentence of its prompt:
`Serious part: <which>, <why>.` It is no key, and nothing is refused.

The question of the `go` says at which level the work will be written. The human may want another one: `jorch gate ask go <plan
file> --tier <tier> --effort <effort>` asks the same `go` again, and the text of the plan does not change. An option left out is what
the plan says, never what a former `go` said. That level ends with that `go`. A run at work has it from its next resume.

`--writer <provider/model[#variant]>` in the place of these two options has [OpenCode write the work](opencode.md#let-opencode-write-the-code-of-a-plan),
with that model. A plan never says it: only a `go` does, and one without `--writer` gives the work back to Claude. A run at work has it from
its next call.

The line under the level gives the estimate: `Estimate: 40 min, 3 $.`, or `Estimate: none given.` The next one, `Trial:`, says when the
human tries the work.

With 10 points or more in the definition of done, the line after it says that the plan is large, and nothing is refused: `Large plan: 12
points in its definition of done. From 10 on, it may be better cut into several plans.` This is not the key `size`: `size: S` still
means one task, and is not the class, small, medium or large, that a framing gives a need.

## Briefs

A brief is the plan of a small task that needs no framing: the same format, about fifteen lines, in `docs/briefs/<id>.md`. The
orchestrator writes it, or a framing that has found its need small.
`jorch brief --file <file> [--repo <name>]`, typed by the orchestrator or by the human, adds it to the trunk by one commit, without
a checkout, and prints the command that asks its `go`. With `--check`, it lands nothing: it gives the refusals and the warnings that it
would give about this text now, and else says that it can land. A framing may run it that way, for its own repository. Above 40 lines, header included, a warning says that a framing may serve
better, and the brief lands all the same.

A brief that no test can prove says `acceptance: yes`. If it changes code, its criterion also names the closest test file that exists,
its path a word of its own: else the merge is refused with `no-tests`, as for every plan. In a project without any test file, such
a brief brings one.

It is refused, and nothing is written:

- with the code of the refusal, when this page refuses its text; with `bad-plan` when it holds a control character other than a tab
  or a line feed, or one that reverses a line;
- with `secret` when it looks like it holds one, with `not-orchestrator` to a run, a talk or a framing, a framing with `--check` apart;
- with `plan-tier` when its tier has no model;
- with `question-too-long` when the question of its `go`, which holds the whole file and what jorch says above it, would be above the
  1,990 characters that Claude Code shows: the reason says how many to take off;
- with `texts-red` when the command `texts` of `jorch.json` on the trunk is red on it and green on the trunk. Red on both, or without a
  result within a minute, it lands with a `warning:`;
- with `plan-id-taken` when another file of the trunk has its id in its header, in capitals or not, whatever its status, or when
  `docs/briefs/<id>.md` is there with another id;
- with `plan-held` when a plan with this id or this file has a `go` or a live run, or is `done` or `abandoned`.

Before its `go`, the same command writes the brief over: an answer to the question about the former text starts nothing. The same
text again changes nothing, at any time, and says where the plan is.

Only the human reads a brief before it runs, so the question of its `go` ends with the whole file, and it has its `go` by that
question only: `--announce` and `jorch gate yes <id>` are refused with `brief-question`. After "Not now", it leaves the plans
that `jorch status` lists as ready, until its text changes. Once it has its `go`, nothing sets it apart from any other plan.

## Revision

The revision of a plan is the git blob of its file on the trunk, so a change to another file leaves it alone. The `go` of the
human covers one revision. From then on, the tool reads the plan from that blob: a run cannot change what judges it, and a new
text needs a new `go`.
