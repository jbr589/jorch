# Events and notices

What the registry records of the past, and what the sessions are told. Both lists are closed: a value that is not here does not exist in
this version. `jorch export` prints the registry, one JSON object per line:

```sh
jorch export | grep '"table":"event"'
jorch export | grep '"table":"notice"'
```

## Events

One row for each act that was accepted, written with its effect: `at` (milliseconds), `actor` (`H` for the human, `T` for the tool, or the
address of a session), `attempt`, `act`, `object` and `detail`. Nothing reads an event to decide. A refused act leaves no event of its
own, but `refused` says it when a command of jorch was refused.

Every `act` is listed in [the registry](registry.md#acts-eventact).

## Notices

A notice has a `kind`, an `object`, then a text that ends with what to do next. A session gets it on the error stream after any `jorch`
command, or is woken by it. It is given a second time when it stays pending, and to the orchestrator every two hours after that, once the
human has been told that it is late, until the act that settles it or `jorch ack <notice>`. The recipient `S0` is the orchestrator,
whichever session holds the role; `H` is the human, who sees it in `jorch status`.
`jorch status` says of each notice that it shows to whom it is addressed and what closes it. Nobody closes the notice of another:
`jorch ack` refuses with `not-yours`.

After an [update of jorch](registry.md#the-update-of-jorch), `updated` tells a session at work that its sheet has changed, and which file to
read. One that has reported is not told: it would be woken for nothing.

Every `kind`, and who receives it, is listed in [the registry](registry.md#kinds-of-notice-noticekind).
