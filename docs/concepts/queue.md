# Queue

The queue is the list of plans that have your go and wait to start.

## What it is for

You can approve more work than can run at once. The queue holds it, so that you do not have to remember what to start
next or watch for a free moment.

There is one queue for all your projects. Each place where work can run is called a **slot**. You choose how many there
are. A piece of work keeps its slot until its session is closed, even while it waits for your answer. A work whose trial you have
put off gives it back while nothing works there. The plans in the queue have a **priority**, an order in
which they are meant to start. Today it is the order in which you gave your go: another one is not built yet. A plan can also name
others that must be finished first, and it waits for them.

A plan that waits because every slot is taken is not late. A start that fails because the agent's program is missing,
for instance during its update, is not counted against your go.

jorch never holds work back because of the hour. Above a ceiling of the day of your Claude subscription, a plan waits for
the next day or for your yes. If you want nothing more to start, do not give your go.

Some commands are heavy, such as a full test run that uses much of your machine's memory. They take turns: one runs at a time, unless you
allow more, and the others wait. This holds for the checks and merges of jorch, and for what an agent, or you, starts with `jorch-heavy`.
Once at work, they also run at a low priority, so that the quick commands of the sessions, and applications such as your
browser, are served first. Where you allow more than one, you can also ask that one starts beside another only when enough
memory is free.

## Example

A podcast team keeps its website in one project. On Monday you give your go to three [plans](plan.md): a new episode
page, a search box and a fix for the audio player.

The fix gets the first go because listeners are complaining. There is room for two pieces of work, so the fix and the
episode page start. The search box waits in the queue and starts when a slot comes free.

## In the model

[Queue, in the model](../spec/model.md#queue)
