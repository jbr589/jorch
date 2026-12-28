# Guards

Guards are the protections that apply everywhere, whatever the job.

## What it is for

An agent can make a mistake that costs a lot, such as overwriting another agent's work or publishing a password. Guards
are there to stop the common ones.

- Each session writes only in its own **worktree**, a separate folder with its own copy of the code.
- Each command that changes the code says which copy it is meant for.
- **Secrets**, such as passwords and access keys, stay out of the project and out of what sessions write to each other.
- The code is searched for secrets before it is sent to a server.
- A session cannot, on its own, do what is yours to decide, such as taking back your go.
- A conversation of Claude Code that you open by yourself may read, note an idea and bring the orchestrator back. The rest
  you type in a terminal.

jorch checks the operations that it manages. A **hook**, a small check run by the program that hosts the agent, can
catch some of the rest. Guards are made to catch mistakes, not to hold off someone who sets out to get round them.

## Example

A volunteer fire brigade keeps its duty roster in a small app. A session is changing how shifts are shown.

It asks jorch to change the history of the code in the folder that everyone shares, not in its own copy. jorch refuses
before anything changes. The session asks again, naming its own worktree, and the other sessions never notice.

## In the model

[Guards, in the model](../spec/model.md#guards-cross-cutting-invariants)
