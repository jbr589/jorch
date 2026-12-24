# Changes

## [Unreleased]

- **Try before the merge.** A plan may say `acceptance: yes`. Its run says what to try and asks you, and merges only after your
  yes to that very commit. After a no, it corrects and asks again. It keeps its slot meanwhile.
- The schema of the registry does not change. The version before refuses to read a plan that says `acceptance: yes`
  (`plan-acceptance`).
- The core, `src/`, has 5,197 lines, comments included, for a mark of 5,198 that only warns.

## [0.1.0]

First public version. jorch manages several sessions of Claude Code side by side on a repository, checks their work and merges it into a
local branch.

- **Runs.** A plan of one task, launched with your go, is done by an agent in its own worktree, checked by the command that the plan names,
  reviewed by a fresh agent, merged into the trunk once the tests of the change are green, reported and closed.
- **Several at once.** Three runs by default, a queue in the order of your gos, and plans that wait for others.
- **Talks and framings.** A session to ask and explore, and one to turn a need into a plan.
- **Your decisions stay yours.** Only your answer in the dialog of Claude Code counts. A restriction that you say once holds for several
  sessions.
- **Nothing is lost between sessions.** Requests stay open until they are answered, notes and ideas are kept, a session is resumed after a
  crash and can be reopened once closed.
- **Handover.** `jorch status` shows the size of the context of each session. At 200,000 tokens, the orchestrator or a run hands
  its job over to a fresh session, and keeps it until that one has taken over. A dead orchestrator is resumed with its
  conversation.
- **Your choice of who pays.** Claude Code as it is set up, or an API key that you name at the start. jorch sets no limit of use.
- **A record.** `jorch status` for the present, `jorch export` for the whole history, `jorch version` for a report of a problem.

It needs Linux with a systemd user manager, tmux, git 2.38, Node 24.15 and Claude Code. The README says what this version refuses, and its
known limits. The schema of the registry is number 5. The core, `src/`, has 5,138 lines, comments included, for a mark of 4,883 that only
warns; the whole package is about 2.4 MB, tests and documents included.
