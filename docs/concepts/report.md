# Report

A report is what a session hands in to say how its job went and what shows it.

## What it is for

A [session](session.md), one agent working on one job, can produce pages of text. You should not have to read them to
know what happened. A report has the same short layout every time.

It gives a **verdict**, the short answer to how it went. It says which changes were added to the shared code, what is
still open and what got in the way. It also points to the **evidence**, the things that show the work is sound, such as
the tests that ran and the review it got. A longer account is kept alongside for when you want it.

## Example

A small museum sells tickets online. A session was asked to add a reduced price for students.

Its report says `done`. It names the changes, the tests that ran and the reviewer's remarks. Under open points it notes
that the printed leaflet still shows the old prices. You learn that in a few lines, without opening the code.

## Kinds

The kinds of report are its three verdicts.

### `done`

The session says the job is finished.

### `blocked`

The session could not go on. The report says what stands in the way and what is expected next.

### `question`

The session stops on something that needs an answer. The report says what it is.

## In the model

[Report, in the model](../spec/model.md#report)
