# Handover

A handover is a fresh session taking over a job from one whose memory is filling up.

## What it is for

An agent's **context** is its working memory. In a long job it fills up, and a crowded agent forgets and repeats itself.
Stopping there would leave the job half done.

With a handover, a fresh [session](session.md) carries on. It reads where things stand in the **registry**, the small
database where jorch writes down what is going on. The old session adds a short note with what is written nowhere else,
such as what it meant to try next. Until the new one has taken over, the old one keeps the job, so a failed start loses
nothing.

Then the old session stops acting. It happens to the [orchestrator](orchestrator.md), whose old window stays open until
you agree to close it. The new one offers to do so. You can also agree ahead, until tomorrow morning for example: each old
window is then closed without a question, unless you have written there or said to keep it. It also happens to a session carrying out a long
plan. That one is stopped, because its files now belong to the new session.

## Example

A session is moving a theatre's booking records to a new layout. Halfway through, its context is nearly full.

It finishes the step in hand and starts its successor. It leaves a note: "Records without a seat number look like test
entries, check before dropping them." The new session reads the registry and the note, takes over the same copy of the
code and carries on with the next step.

## In the model

[Handover, in the model](../spec/model.md#handover)
