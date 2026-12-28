# Cost

Cost is what a piece of work used up, in dollars and in time, next to what was expected.

## What it is for

Agents are not free. Your sessions are paid as Claude Code is set up on your machine, by your subscription for example,
or by an API key that you name at the start. Above a ceiling of the day of your subscription, jorch asks
you before it launches a plan; it sets no other limit: you answer for your use.

A **token** is the unit in which a model's reading and writing is counted, a few characters of text. The program that runs
the agents turns tokens into dollars, at its public prices. If you pay a subscription, this is not your bill: it is a common
measure, good for comparing one piece of work with another.

A [plan](plan.md) can carry an **estimate**, one time and one amount. You see it when you are asked for your go. When
the [session](session.md) is closed, jorch puts the real figures next to it. It never stops work because of them, even
when the estimate was far off. Looking at past figures is how the next estimate gets better.

## Example

A small charity has you keep its donation page. You are asked for your go on a new thank-you email, estimated at 40
minutes and 3 dollars. You say yes.

At the end, you read that it took 55 minutes and a little over 4 dollars. An agent had to read the whole project to find
where emails are sent. Next time, the plan says where to look, and the estimate is closer.

## In the model

[Cost, in the model](../spec/model.md#cost-attribute)
