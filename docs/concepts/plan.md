# Plan

A plan is a piece of work written down before it starts, cut into steps, with a description of what "done" means.

## What it is for

"Add invoices" means one thing to you and maybe another to an agent. A plan settles it before any code changes. It is a
text file kept with the project, so you can read it and compare it with what was built.

The steps are called [tasks](task.md), and they are done one after the other. The **definition of done** is the list of things that must be true at the end. A
plan can also name **prerequisites**, other plans that it builds on. Each plan has a size: small, medium or large. A
single small job is simply a small plan with one task.

Not built yet: plans of several tasks, and the sizes medium and large. Today every plan is small and has one task, and a
larger piece of work is several plans that wait for one another. Each has its own go.

For such a job you need no session to prepare the plan. You say it in a sentence to the [orchestrator](orchestrator.md),
which writes a **brief**, a plan of one task and about fifteen lines, and jorch adds it to the shared code. You read it
whole in the question that asks for your go, and only that question gives it.

A plan belongs to one project. With several projects, its name is written after the project's, as in `garden:free-plots`.

## Example

A community garden rents out plots. You want gardeners to see which plots are free.

A [session](session.md) writes the plan with you. It has two tasks: record who holds each plot, then show the free ones
on a page. It is done when the page lists the free plots and the tests pass. It builds on an earlier plan that created
the list of gardeners. You read it, give your go once, and it waits for its turn.

The plan also says that you want to accept the result. So before the page joins the shared code, a [gate](gate.md) asks
you to try it. You find a wrong plot number, the session corrects it, and you say yes.

A plan says when you try the result: before it joins the shared code, as here; after, when you want, while the trial stays
in a list; or not at all. You may change this when you give your go. Before the result has joined, you may also put a trial
off: the work then waits, or you have it join the shared code and try it later.

## States

A plan has two states at once. `draft` and `ready` say how far the writing is. The others say how far the work is.

### `draft`

The plan is still being written. Expect it to change.

### `ready`

The writing is finished and the plan has been reviewed. This does not mean that it has your go.

### `no go`

The plan does not have your go. No work on it is meant to move.

### `queued`

The plan has your go and waits in the [queue](queue.md) for its next task to start.

### `running`

A session is carrying out one of its tasks.

### `done`

Every task is finished, checked and part of the shared code.

### `abandoned`

The plan has been dropped for good. It is kept, so you can see what was given up.

## In the model

[Plan, in the model](../spec/model.md#plan-and-single-task)
