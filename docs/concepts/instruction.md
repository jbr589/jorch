# Instruction

An instruction is a limit you set for several sessions at once.

## What it is for

Sometimes you want to hold back more than one piece of work. You say it once, in the session where you are. A
[gate](gate.md) shows you the words and which sessions they reach, and you confirm.

jorch then gives your words to each of those sessions, so no agent repeats them in its own way. It also refuses the
kinds of work that you chose to block.

An instruction can only hold work back. It never gives permission for anything.

## Example

A museum is about to show its ticket website to visitors. You write: "No new work starts before Monday."

The gate asks whether this holds for every session, and you say yes. Work already under way goes on, and nothing new starts.
On Monday the limit ends by itself, and the [queue](queue.md) moves again.

## States

A state says whether the limit still holds.

### `active`

The limit holds. Every session it reaches has to confirm that it has received it.

### `lifted`

You have ended the limit yourself.

### `expired`

The end date you gave has passed.

## In the model

[Instruction, in the model](../spec/model.md#instruction)
