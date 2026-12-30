# Task

A task is one step of a plan, small enough for one agent, with a check that says when it is finished.

## What it is for

A long job done in one go fills an agent's **context**, its working memory, and mistakes creep in. So a
[plan](plan.md) is cut into tasks, and each task gets a [session](session.md) of its own that starts with a clear head.

A task says what to do and why, which [typed agent](typed-agent.md) does it and which files it should touch. When
the work is harder or simpler than usual, it can ask for a stronger or a lighter agent. It also
has an **end criterion**: a check that a tool can run, such as a test. An agent saying "I am finished" is not enough. The check
[waits for its turn](queue.md) when another heavy work is under way on the machine.

Not built yet: several tasks in one plan. A finished task joins the shared code at once, and the next one starts from there. If the plan is rewritten later, a task
already done is kept, unless its own text has changed.

## Example

A choir keeps its sheet music in a small app. One task of a plan reads: "Let members search songs by composer, so they
find a piece before rehearsal." Its end criterion is a test that searches for a composer and expects two songs.

The first agent writes the search, but the test finds only one song. A second agent looks again, sees that capital
letters were treated as different, and fixes it. The test passes and the task is `done`.

## States

A state says how far this one step has come.

### `todo`

Nobody has started the step yet. It may be waiting for the task before it.

### `running`

A fresh agent is working on the step.

### `done`

The step is finished and its check has passed.

### `failed`

The step did not pass its check, or the agent stopped with nothing to show.

## In the model

[Task, in the model](../spec/model.md#task)
