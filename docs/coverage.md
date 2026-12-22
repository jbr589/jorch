# Coverage of the failure classes

The [scenarios](spec/scenarios.md) list 18 classes of failure. This version carries the seven below. **Full**: the tests show
the whole expected outcome, for the acts that go through jorch. **Partial**: the rest comes with a later
[increment](spec/increments.md), or stays out by design. The test suite fails if a test named here is missing, skipped or
red.

| Class | Failure | Coverage | Tests | Missing |
| --- | --- | --- | --- | --- |
| F1 | A session closes while the human still works in it | full | `test/e2e/closure.test.mjs: once the human has written, only their closure gate closes, given on the last report`, `test/e2e/closure.test.mjs: each origin that is not the machine forbids the closure, and ends the agreement given before it` | nothing |
| F2 | A session resumed by hand is lost for the others | partial | `test/e2e/resume.test.mjs: killed with files not committed: resumed at the same address and place, nothing lost, the old one is silent` | a closed session cannot be opened again, a harness resumed without jorch is not attached again, and there are no messages yet |
| F5 | A talk closes on a relayed request | partial | `test/e2e/closure.test.mjs: a message that asks to close closes nothing, and what the machine writes leaves the closure to the orchestrator` | shown on a run only: the `talk` session does not exist yet |
| F14 | A red trunk without an owner, or a red test that reaches it | partial | `test/e2e/red.test.mjs: no proof, no merge: red, without a test, with none that ran, unreadable, or not committed` | a trunk that is already red is neither found nor given an owner, and there is no revert. An empty test suite can pass for a test: see Integration below |
| F16 | A session dies with much work not committed | partial | `test/e2e/resume.test.mjs: killed with files not committed: resumed at the same address and place, nothing lost, the old one is silent` | by design, no limit on the number of files not committed, and no prediction of a short quota |
| F17 | The work of other sessions blocks a closure | full | `test/e2e/closure.test.mjs: nothing in flight looks at this session only: its own file refuses, the work of others does not count` | nothing |
| F18 | An act moves the HEAD of a checkout that belongs to somebody else | full | `test/e2e/guard.test.mjs: a checkout that the session does not own: every act is refused before any HEAD changes`, `test/e2e/guard.test.mjs: a launch takes neither a branch nor a folder that is already there, nor a trunk that is checked out` | nothing |

F18 is about the acts of jorch. An agent that runs git by itself in a checkout of somebody else is not stopped.

## Known limits

None of these merges work twice. Two of them can lose work: they say so.

**Launch**

- A launcher killed while git creates the worktree: git goes on alone. If it ends after the next launch has cleared the
  failed start, a folder and a branch stay that jorch no longer knows. Nothing runs there. Remove them by hand, with
  `git worktree remove <path>`, then `git branch -D <Sn>`.

**Conversation**

- Words typed at the very moment when the harness dies, before it writes them, are lost, and do not stop a closure.
- A new conversation in the same window is not seen if every one of its hooks is lost. Each hook waits 25 seconds for the
  registry.
- If the hook that tells of a turn ended by an error is lost, nobody is told, and the session stays silent.
- A hook of the user that answers a question of jorch and writes the field `annotations` itself passes for the human.

**Task**

- The criterion is the authorized one, but a script of the repository that it calls is the one of the branch: a run can
  change it. The review has to see it.
- A preparation, a criterion or a test run that does not end is killed by jorch: the preparation after 10 minutes, the other
  two after 15. A criterion is then red; a preparation or the tests of an integration are refused. A command that needs more
  cannot be run in this version.
- A `jorch task check` or `jorch integrate` that is itself killed leaves its command running, without this limit. Run again, it
  starts a second one beside it, and removes the folder of the first under it. Both are stopped with the session.
- So is a process that leaves the process group of its command on purpose (`setsid`): it lives on until then.

**Integration**

- When the work is already on the trunk by another commit, `jorch integrate` answers `conflict` if the commits of the run
  are there, and `nothing-to-merge` if only their changes are, after a squash or a cherry-pick. The run cannot be done from
  there: either it adds a commit that brings something new, or the human ends it (`jorch abandon`, or the `closure` gate).
- An empty test suite is refused only when nothing else ran. Beside any other test file, or in the results of a tool other
  than the test runner of Node, it is counted as a test that ran. The review has to see it.
- A trunk moved back by hand after a merge is not noticed: the merge is still said integrated. `jorch close` then refuses,
  since the commits are missing from the trunk.
- A test result of more than 64 million characters is cut, and refused as unreadable. A criterion with such an output is
  judged on its exit code alone.
- A word of the criterion selects no test if it holds `..` or two `{`, or if it has about 1,000 characters or more.

**Report**

- `jorch ack` accepts the current report, even if the session has filed it after you read the former one. Compare the version
  that it prints.

**Closure**

- Work can be lost here: the files that git ignores in the worktree of a run are removed with it, without a word. A worktree
  nested in an ignored folder, in `.claude/worktrees/` for example, goes that way with its files not committed.
- A line of a conversation that cannot be read, cut by the death of the harness for example, or a conversation whose file
  is gone, counts as newer than any agreement: no closure is accepted, and the refusal sends the human to `jorch abandon <Sn>`.
  A plan that is done stays done, and the worktree is kept.
- Work can be lost here: a changed file that the session has marked `assume-unchanged` or `skip-worktree` is not seen, and it
  is removed with the worktree.
- A removal stopped inside a submodule, once its `.git` is gone, is not finished by jorch. The same holds for a removal that
  failed after git had forgotten the worktree. Delete the folder by hand, then run `jorch close <Sn>` again.
- If the remote of a submodule has rewritten its branch, the old commits are on no remote any more: the removal is refused,
  although nothing of the session would be lost.

**Registry**

- A program that keeps a read of the registry open, such as a database browser, blocks every write. A jorch command then
  fails after 5 seconds with `database is locked`, and what a hook had to record is lost after 25 seconds. Close that program
  and run the command again. To look at the registry, use `jorch export`.
