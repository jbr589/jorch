# Queue

The queue is the list of plans that have your go and wait to start.

## What it is for

You can approve more work than can run at once. The queue holds it, so that you do not have to remember what to start
next or watch for a free moment.

Each place where work can run is called a **slot**. A plan that waits because every slot is taken is not late.
A start that fails because the agent's program is missing, for instance during its update, is not counted against your go. The plans in the queue have a **priority**, an order in which they
are meant to start. Some limits are firm, and others are warnings that ask for a second look. One such warning concerns
your **quota**, the amount of use your subscription allows.

Some commands are heavy, such as a full test run that uses much of your machine's memory. Only so many of them run at
the same time, and the others wait.

## Example

A podcast team keeps its website in one project. On Monday you give your go to three [plans](plan.md): a new episode
page, a search box and a fix for the audio player.

You put the fix first because listeners are complaining. There is room for two pieces of work, so the fix and the
episode page start. The search box waits in the queue and starts when a slot comes free.

## In the model

[Queue, in the model](../spec/model.md#queue)
