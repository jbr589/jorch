# Session

A session is one coding agent working on one job, in its own copy of the code and under its own address.

## What it is for

A **coding agent** is a program, driven by a language model, that reads and changes code. The program that runs it on
your machine is the **harness**. You usually see it as a window you can type in.

Agents that share one folder get in each other's way. So each session has its own **worktree**, a separate folder with
its own copy of the code. It also has its own **branch**, a separate line of changes that can later join the others.

A session has a name in capitals, such as `LOAN-REMINDERS`, and an **address**, a short label such as `S7`. The address
is how you and the other sessions tell who said what.

A session is paid for as your harness is set up, or by an API key if you named one when you started the
[orchestrator](orchestrator.md). It keeps the same payer for its whole life, even when it is started again.
Other settings of your harness can still win over that key: jorch warns you of those that it sees when you start the
orchestrator.

## Example

A neighbourhood tool library lends drills and ladders. You want borrowers to get an email before their loan ends.

Session `S7`, named `LOAN-REMINDERS`, starts in its own worktree. It writes the code that finds the loans ending soon.
Then it needs to know whether the email should also go to people who are already late. It asks you, and shows as
`waiting`. You answer, it finishes the work and files its **report**, a short account of what it did. After that the
session is closed.

## States

A state says where a session stands right now. Two of them, `waiting` and `interrupted`, are not written down: jorch
works them out each time you look, and shows them in place of the state underneath.

### `launched`

The session has just been started. Its agent has not yet shown that it is up.

### `active`

The session is under way. The agent is up and the job is not finished.

### `reported`

The session has filed its report and is still open. You can read what it did and reply to it.

### `relieved`

A fresh session has taken over the job, in a [handover](handover.md). This one does no more work.

### `closed`

The session is over. No agent is working in it.

### `waiting`

The session needs an answer, or your permission for something, before it can go further. Look here first: it may be
waiting for you.

### `interrupted`

The program that ran the session has stopped while the session was still open, for instance after your machine
restarted, or it was started again and never said that it was ready. Nothing moves until the session is resumed,
or closed if its work was over.

## Kinds

The kind of a session says what sort of job it was started for.

### `framing`

It takes an idea or a request and turns it into a [plan](plan.md) that is ready to run. It adds the reviewed plan to
the project, but neither code nor the rules that every session follows.

### `run`

It carries out a plan and brings the finished work back into the shared code.

### `talk`

It is a conversation with no plan: what you accept of it is merged. Like a framing, it can start with a stronger or lighter model.

### `orchestrator`

It looks after the [queue](queue.md), the list of work waiting to start. It starts other sessions and reads their
reports.

## In the model

[Session, in the model](../spec/model.md#session)
