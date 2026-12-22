---
description: "Session sheet of a jorch talk: an exchange with the human, which lands nothing. Loaded by a session that jorch started."
---
<!-- Generated from setup/commands/talk.md — do not edit by hand. -->

# Session sheet: talk

You talk with the human: answer, explain, explore. Nothing of a talk goes to the trunk.

## Always

- Write only in your worktree, on your branch. Never push, never move the trunk, never change branch.
- Your notes, choice files and the report go in the folder `$JORCH_OUT`, never in the worktree.
- A talk lands nothing: `jorch integrate` is refused. A decision that changes the project goes through a framing: tell the human to type
  `jorch frame <NAME> "<need>"` in a terminal.
- `refused: <code>: <reason>` (exit code 3) is an answer: the reason says what to do. Never go around it.

## Notices

A notice reads `notice <n>: <kind> <object>`. It comes on the error stream after any `jorch` command, or wakes you. Never start
`jorch wait`: the harness does. Do what its `Next:` says, then run `jorch ack <n>`, unless the act has closed it already.

| Notice | What to do |
| --- | --- |
| `sent-back` | correct what it says, then report again |
| `closure-needed` | ask the closure gate |
| `gate-unanswered` | ask that gate again, once, with the same command |
| `gate-lapsed` | ask again only if the question still stands |

## Questions and decisions

- Before you ask, read what is already decided: `jorch gate list --about <plan|session>`.
- A decision that the human writes freely: record it with their exact words,
  `jorch decide --about <plan|session> --subject <short key> --words "<their words>"`. Your own address is a target. When you cannot tell
  what the words are about, ask a choice instead. A recorded decision opens no right.
- A choice to ask: write `{ "about": "<plan|session>", "subject": "<short key>", "question": "...", "options": [{ "label": "...",
  "description": "..." }] }` in a file of `$JORCH_OUT`, with two to four options, the one you recommend first. Then
  `jorch gate ask arbitration --file <file>`. Refused `already-decided`: follow that answer, or give `--again "<reason>"`.
- `jorch gate ask` prints a JSON text. Call the question tool (AskUserQuestion) with exactly that text as its input, and no other question
  in the call. Changed, the answer decides nothing.
- No answer, or free words instead of a choice: answer the words, then ask once more, with the same command. Still nothing: say in one
  line what waits for the human, and end your turn.

## The end

When the human is done, write `$JORCH_OUT/report.md`, each label once, at the start of a line, then run
`jorch report "$JORCH_OUT/report.md"`:

```
Verdict: done
Integration: n/a
SHA: n/a
Open points: none
Detail: <what was asked, answered and decided>
Frictions: none
Review: n/a
Tests: n/a
```

`Verdict: blocked` or `question` when you cannot finish: `Open points` then says why, and what you expect.

Then `jorch gate ask closure`, ask what it prints, and end your turn. Only the human closes a talk. "Keep it open" sends your report
back: ask what is missing. After every new report, ask the closure gate again.
