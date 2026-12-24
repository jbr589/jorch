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
| `acceptance` | `no`, or `yes`: the human tries the result before it is merged | `plan-acceptance` |
| `publication` | `no` | `plan-publication` |

An unknown key is refused with `plan-key`, in the header as in the task.

A plan is launched once every plan of its `requires` is done; until then, the launch is refused with `prerequisite`.

With `acceptance: yes`, the run asks the human to try its work, in its worktree, once checked green and reviewed. It is merged only
after a yes to that very commit: until then, the merge is refused with `not-accepted`. Another commit, a new `go` or a later no ends
the yes, and the question is asked again. The plans that require this one wait.

## Body

There are two `## ` headings, `Definition of done` then `Task`, and no other: use `### ` in the prompt, code blocks included. A
second task is refused with `plan-tasks`, any other mistake of format with `bad-plan`.

- **Definition of done**: a list of `D1`, `D2`… in this order. The report gives one piece of evidence for each. A long item goes
  on over lines indented by two spaces.
- **Task**: three fields, two more if they are needed, an empty line, then the prompt.
  - `role`: the typed agent that does the work, `implement`, `test` or `edit`. Never a model.
  - `tier`, optional: `fast`, `standard` or `deep`, when the tier of the role does not suit. The policy of jorch, its file
    `setup/model-policy.toml`, gives a model to each: a tier without one is refused at the go with `plan-tier`, and a plan whose
    tier has lost its model since then waits.
  - `effort`, optional: `low`, `medium`, `high`, `xhigh` or `max`; else `plan-effort`.
  - `scope`: JSON list of the files that the task may change, as glob patterns from the root of the repository. A file outside
    it is reported as an anomaly.
  - `criterion`: JSON list, a command and its arguments, run without a shell on a clean checkout of the commit. The task is done
    when it exits with 0. It is killed, and red, after 15 minutes.
  - The prompt says why and what is expected.

The question of the `go` says at which level the work will be written. The human may want another one: `jorch gate ask go <plan
file> --tier <tier> --effort <effort>` asks the same `go` again, and the text of the plan does not change. An option left out is what
the plan says, never what a former `go` said. That level ends with that `go`. A run at work has it from its next resume.

## Revision

The revision of a plan is the git blob of its file on the trunk, so a change to another file leaves it alone. The `go` of the
human covers one revision. From then on, the tool reads the plan from that blob: a run cannot change what judges it, and a new
text needs a new `go`.
