# Message

A message is a request or a note that one session writes for others, kept on record.

## What it is for

Sessions work at different times and cannot see each other's windows. A message lets one tell another something without
you carrying it across.

A **request** needs an answer. It stays open until the answer is written down, so nobody has to remember it. A **note** is
a fact pinned to a [plan](plan.md). Whoever works on that plan reads it, and nobody has to reply.

Messages pass between sessions. Your own decisions go through [gates](gate.md).

## Example

A bookshop has two sessions at work. One changes how books are stored, the other builds a page of new arrivals.

The second sends the first a request: "Can each book have a date of arrival?" The first is busy and answers a little later:
"Yes, from today." The request closes. The first also pins a note to both plans, so that whoever takes over will know.

## States

A state says whether a request still needs someone. Notes have no state.

### `open`

The request has no answer yet. Being read does not close it.

### `answered`

The session that was asked has replied, and the reply is kept with the request.

### `withdrawn`

The one who asked no longer needs an answer.

### `lapsed`

The request went out of date, for example because the work it was about has changed. The one who asked is told.

## Kinds

The kind says what a request asks for.

### `question`

It asks for something to be explained or agreed.

### `act`

It asks for something to be done.

## In the model

[Message, in the model](../spec/model.md#message)
