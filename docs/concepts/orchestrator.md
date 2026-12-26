# Orchestrator

The orchestrator is the session that looks after the others, so that you do not have to.

## What it is for

With several agents at work, somebody has to start them, follow them and close them. That is the orchestrator's job. It
is itself a [session](session.md), an agent working in its own window.

It takes plans from the [queue](queue.md), starts a session for each and reads their [reports](report.md). It answers
their questions about the running of things, such as two jobs getting in each other's way. It works from what they
report, not from their code.

The plans of all your projects wait in the same queue, and one orchestrator is meant to serve them all. Not built yet:
today it serves one project at a time, and you can move it to another one.

Whoever holds the job can be reached at the address `S0`.

## Example

A language school has two jobs waiting: reminders for lessons and a new page for teachers.

The orchestrator starts a session for each. Later the reminders session reports that it is finished. The orchestrator
reads the report, sees the tests that ran and closes the session. The teachers' page session has a question about who
may edit the page, and it asks you in its own window.

## States

One record says which session holds the job right now. It is called the **lease**, and the states below are those of
the lease.

The words `active`, `relieved` and `closed` are also states of a session. Here they mean something else: where the
orchestrator's job stands, not what the session is doing.

### `active`

This session is the orchestrator. It holds the job, even while it waits for an answer.

### `handing-over`

The session's working memory is getting full, and a fresh one is starting to take the job. The current one still
holds it, and keeps it if the fresh one fails to start.

### `relieved`

A fresh session now holds the job, after a [handover](handover.md). The old one starts no more work, and stays open
until you agree to close it, when it is proposed or ahead.

### `closed`

This turn at the job is over, and so is the session that had it.

## In the model

[Orchestrator, in the model](../spec/model.md#orchestrator)
