# Integration

Integration is the adding of a session's finished work to the shared code, with proof that it holds up.

## What it is for

Each [session](session.md) works on its own copy of the code. At some point the work has to join the **trunk**, the
shared main line of the code. Joining the two is called a **merge**.

Several merges made carelessly can break the trunk, and then nobody knows which one did it. With integration, jorch
checks the merged result before the trunk moves, with tests when it holds code, and keeps a note of what went in and
what showed it was sound. The work made in a talk goes this way too, once you have said yes to it. When several sessions finish together, their work joins the trunk one after the other.

Where you have set it up, jorch then sends the trunk to a server, and on GitLab or GitHub reads the **CI** of what is
there, the checks that the server runs. A red one is told to you once, with every merge since the last green. jorch
blames none of them, plays nothing again, reverts nothing and holds nothing back.

## Example

A cycling club's website lists its Sunday rides. A session has added a map to each ride.

It asks for integration. The work was reviewed, and jorch runs the tests on the trunk with the map added. One test
fails, because another change had renamed the list of rides. The request is `refused`. The session fixes the name, asks
again, and this time the map lands in the trunk.

## States

A state says how far the work has travelled towards the shared code.

### `requested`

The session has asked for its work to be added. The trunk has not changed.

### `refused`

The work was not added, and the reason is given. The trunk is as it was.

### `prepared`

The merged result has been built and set aside to be tested. The trunk has not moved yet.

### `integrated`

The work is now part of the trunk.

### `pushed`

The trunk holding the work has been sent to a server, a machine that keeps a shared copy of the project, and is seen
there: the present version says so of the trunk, not of each work. Sending it is called a **push**: jorch does it where you have set it up, and elsewhere you do.

### `reverted`

Not built yet: the work has been taken back out of the trunk by a new change that undoes it. The history still shows both.

## In the model

[Integration, in the model](../spec/model.md#integration)
