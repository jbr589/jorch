# Typed agent

A typed agent is an agent given a set role, with a strength of model that suits it.

## What it is for

Not every job needs the same skill. Fixing a typo with the strongest **model**, the program that does the thinking,
wastes money. Designing a large change with a weak one wastes time.

So each agent has a **role**:

- implement: write the code
- test: write and run tests
- edit: write and correct documentation
- review: look for faults in work it did not write
- scout: read in volume, sort and sum up, changing nothing

A plan gives its task to `implement`, `test` or `edit` only. A `scout`, like the reviewer, is started by a session and commits
nothing.

Each role is matched to a **tier**, a level of model strength. The match is kept in one place, in jorch itself. Plans name
roles and never a particular model, so they stay valid when models change.

A task can ask for another tier than the usual one, or for more **effort**, the time a model spends thinking. You see it
when you are asked for your go, and you can choose another. It changes who writes the work, not who reviews it.

You can also have the work written by another agent, OpenCode, with a model of another company, when you are asked for your go. The plan,
the files of the project and what is to be corrected then leave for that company. The one who leads the run and the reviewer do not change.

## Example

A parents' association has an app for its school fair. A plan adds a sign-up sheet for stall helpers.

The plan asks for an agent in the implement role to build the sheet. Then a fresh agent in the review role reads the
work and notices that two people can take the same time slot.

## In the model

[Typed agent, in the model](../spec/model.md#typed-agent)
