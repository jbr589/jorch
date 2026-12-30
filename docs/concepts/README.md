# jorch concepts

jorch is a tool that manages coding agents for you, so that you can spend your time on the decisions.

## The problem

A **coding agent** is a program, driven by a language model, that reads and changes code. One agent is easy to follow.
Several at once are not.

- You lose track of which one is working, which one is stuck and which one has finished.
- Each agent has a limited **context**, its working memory. Work has to be cut to fit in it, and its state kept elsewhere.
- Some pieces of work need others to be finished first. It is easy to start them in the wrong order.
- When one agent has finished, the next piece of work should start. Somebody has to be there to start it.

jorch helps with these four problems. You keep the decisions, and the bill: jorch asks you before it launches a plan above a
ceiling of the day of your subscription, and stops no agent at work. The number of runs at the same time is yours to set.

## A story, from go to close

A small bakery takes orders on its website. You want customers to be able to pick a pickup time.

1. You start a **session**, one agent working on one job, and say what you want. Together you turn it into a **plan**:
   a list of steps, called **tasks**, and a description of what "done" means.
2. You then get a **gate**, a closed question: may this plan start? You answer yes. That yes is the **go**.
3. The plan waits in the **queue**, the list of work that has your go.
4. The **orchestrator**, a session that looks after the others, starts a new session for the first task, storing the
   pickup time. That session gets its own copy of the code, so it disturbs nobody.
5. The session hands the task to a fresh agent, and the result is checked.
6. The session asks for **integration**: its work is added to the **trunk**, the shared main line of the code.
7. The session files a **report**. It says what was done and what shows that it works.
8. The orchestrator reads the report, and the session is closed. The next task, adding the time to the order form, starts
   in a new one.

Not built yet: a plan with several tasks. Today the pickup time and the order form are two plans, each with its go, and the
second waits for the first.

## Who does what

- **You** say what you want, answer gates and can drop a piece of work.
- **Sessions** do the work. They write plans, change code, ask you questions and report.
- **The orchestrator** is one of the sessions. It looks after the queue, starts sessions and reads their reports.
- **jorch**, the tool itself, checks each step and writes down what happened.

## Where the state lives

The **state** is what exists and where each thing stands. It lives in two places.

- The **repository** is the folder of project files, with the history of their changes. It holds what is written: ideas
  and plans.
- The **registry** is a small database on your machine. It holds what moves: which sessions exist, what waits in the
  queue, which questions are open.

## The pages

Read them in this order.

1. [Session](session.md): one agent working on one job.
2. [Plan](plan.md): a piece of work, cut into tasks.
3. [Task](task.md): one step of a plan.
4. [Gate](gate.md): a closed question put to you.
5. [Report](report.md): what a session says it did.
6. [Queue](queue.md): the work that waits to start.
7. [Orchestrator](orchestrator.md): the session that looks after the others.
8. [Integration](integration.md): adding finished work to the shared code.
9. [Message](message.md): a request or a note from one session to another.
10. [Instruction](instruction.md): a limit you set for several sessions at once.
11. [Handover](handover.md): a fresh session taking over a job.
12. [Idea](idea.md): a wish written down for later.
13. [Epic](epic.md): several plans with one goal, not built yet.
14. [Typed agent](typed-agent.md): an agent with a set role.
15. [Cost](cost.md): what the work uses up.
16. [Guards](guards.md): protections that hold everywhere.

## About these pages

These pages explain. The rules, such as who decides each step and on what conditions, are in the specification of
jorch, called [the model](../spec/model.md). If a page and the model disagree, **the model wins**.

The pages describe the whole model, including parts that do not exist yet. What the present version does not do is in
[the README](../../README.md#known-limits), and the order in which the rest gets built in
[the increments](../spec/increments.md).
