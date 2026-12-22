# Cost

Cost is what a piece of work used up, in tokens and in time.

## What it is for

Agents are not free. A **token** is the unit in which a model's reading and writing is counted, a few characters of
text. Your subscription allows a certain amount of use over time, called your **quota**.

jorch records the tokens and the time for each [task](task.md) and each [session](session.md). You can see which kinds
of work are expensive, and how much goes into the [orchestrator](orchestrator.md), the session that looks after the
others. The [queue](queue.md), the list of work waiting to start, also looks at the quota.

## Example

A small charity has you keep its donation page. You ran two plans this week: a new thank-you email and a change of
colours.

The record shows that the email took far more tokens than expected. Most of them went into one task, where an agent read
the whole project to find where emails are sent. Next time, the plan says where to look.

## In the model

[Cost, in the model](../spec/model.md#cost-attribute)
