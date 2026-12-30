# Gate

A gate is a closed question put to you, so that your decision is written down where jorch can find it.

## What it is for

Agents do a lot on their own, but some choices are yours. A **closed question** comes with a short list of answers to
pick from, with the recommended one first. A choice that a session words itself, and that you answer in your own words, is
not asked again, unless its yes opens an act such as a merge: it stays `asked` while you talk, and ends as `lapsed` once
your words are recorded.

The question appears in a **session**, which is one agent working on one job in its own window. You answer in that
window. The question and your answer go into the **gate log**, the record of everything you have been asked. Later, you
and the agents can look up what was decided instead of guessing.

## Example

A hiking club has a website where members sign up for walks. A session is adding a limit on the number of places.

It asks you: "What happens when a walk is full?" There are two answers, "Open a waiting list (recommended)" and "Close
the signup". You pick the waiting list, and the session carries on. A month later someone asks why full walks still
accept names. The gate log has the question, your answer and the time.

## States

A state says whether a question still needs you.

### `asked`

The question is open and has no answer yet. It is waiting for you.

### `decided`

You have answered. The answer is kept in the gate log, next to what the question was about.

### `lapsed`

The question went out of date before it got an answer. There is nothing left to answer, and it counts neither as a yes
nor as a no.

## Kinds

The kind says what sort of decision is asked of you.

### `go`

May this piece of work start, in this project and with an agent of this strength? Your yes, picked or typed in your own
words (not pasted or quoted, and in a message without a word such as "no" or "wait", which brings a question) once the
[orchestrator](orchestrator.md) has named the work or with the name of a [plan](plan.md), with the expected
[cost](cost.md) in view, is what people mean by "giving the go" (a [brief](plan.md) has its go in its question only, not
in your own words nor by its name), and a later "not now" takes it back: work already under way is kept, but does not
join the shared code.

### `arbitration`

Which way should it be done, or how far should it reach? You choose between designs, or between what is in and what is
out.

### `acceptance`

Is the result what you wanted? You try the work of a talk, or of a [plan](plan.md) with a command that its session gives
you, before it joins the shared code or, for a plan, later if you prefer (not built yet: the whole of
an [epic](epic.md), a group of plans with one goal).

### `publication`

Not built yet: may something be shown to the outside world, such as a new release of your software or code sent to a public server?

### `closure`

May a session be closed, or several finished ones at once, when the [orchestrator](orchestrator.md) says so in text and
your written "yes", in a message without a no unless it names what stays open, is enough, or in a question when your
words are not? Your yes is about the last report of each, so a new one asks again, but you may also say yes ahead, until a time
or until you take it back, for every finished former orchestrator, and every finished talk, framing and run whose work is all on
the trunk and where you have not written since its report, keeping some open.

### `instruction`

Should work in several sessions be restricted or stopped, or allowed again? You confirm the words and how far they reach.

## In the model

[Gate, in the model](../spec/model.md#gate)
