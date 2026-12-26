// The one task of a run: judged on a commit by the criterion of the authorized plan, tried twice at most. Without a go no try
// starts, but a commit can still be judged and a try given up: these are facts, they give no right.
import { CHECK_DELAY, git, readProject, refuse, tryOr } from './config.mjs';
import { ask, pendingArbitration } from './gates.mjs';
import { atCommit, headOf, inFlight, touchedFiles } from './git.mjs';
import { inTurn } from './heavy.mjs';
import { finish, take } from './hold.mjs';
import { planAt } from './plan.mjs';
import { ownRun } from './registry.mjs';
import { strays } from './scan.mjs';

const taskOf = (tx, run) => tx.get('SELECT * FROM task WHERE run = ?', run.id);
const fail = (tx, run) => tx.run("UPDATE task SET state = 'failed', failures = failures + 1 WHERE run = ?", run.id);

// The run, and the head of its worktree. Read outside the transactions: git may be slow.
function context(registry, actor) {
  const run = ownRun(registry, actor);
  return { run, head: headOf(run.worktree) };
}

// Since the first start, also for a retry: a fix committed before `task start` is then judged like any other.
const hasWork = (run, head, { start_commit: start }) => git(run.repo, ['rev-list', '-1', head, `^${start}`]) !== '';

export function start(registry, actor) {
  const { run, head } = context(registry, actor);
  registry.write(actor, 'task-start', (tx, event) => {
    const { state, failures } = taskOf(tx, run);
    const plan = tx.get('SELECT state FROM plan WHERE id = ?', run.plan);
    if (plan.state !== 'running') refuse('no-go', `the plan is "${plan.state}": nothing starts without a go`);
    if (['running', 'done'].includes(state)) refuse('task-started', `it is "${state}": commit, then jorch task check`);
    if (failures > 1) refuse('failed-twice', 'only the human can decide now: jorch gate ask arbitration');
    tx.run("UPDATE task SET state = 'running', start_commit = ifnull(start_commit, ?) WHERE run = ?", head, run.id);
    event.object = head;
  });
  return 'The task is running. Next: a fresh agent does it and commits, then jorch task check.';
}

// The result of the criterion at `head`, recorded. A check that has lost its place meanwhile records nothing.
async function play(registry, actor, { run, head, criterion, prepare, taken }, place) {
  const judge = () => atCommit({ repo: run.repo, dir: registry.dir, commit: head, prepare }, async (checkout) => {
    const { code, signal, stdout, stderr } = await checkout.run(criterion);
    const why = `the criterion ended with ${signal ?? code ?? 'no start'}\n${`${stdout}\n${stderr}`.trim().slice(-2000)}`;
    return code === 0 ? { green: true } : { green: false, why };
  });
  // The machine is shared: beside another live run, a red is played once more, and the second result counts. In a new checkout:
  // what the first try has left in its own could turn the second one green.
  const beside = () => registry.get('SELECT 1 FROM run WHERE live = 1 AND id <> ?', run.id);
  const twice = async (first) => (first.green || !beside() ? first : { ...(await judge()), tries: 2 });
  const result = await judge().then(twice).catch((error) => ({ error }));
  registry.write(actor, 'task-checked', (tx, event) => {
    place.check();
    finish(tx, 'task', taken);
    Object.assign(event, { object: head, detail: result.error ? { error: result.error.message } : result });
    if (result.error) return; // nothing was judged: the same commit can be checked again
    const { state, results } = taskOf(tx, run);
    const { tries, ...kept } = result;
    tx.run('UPDATE task SET results = ? WHERE run = ?', JSON.stringify({ ...JSON.parse(results), [head]: kept }), run.id);
    if (result.green) tx.run("UPDATE task SET state = 'done', checked_commit = ? WHERE run = ?", head, run.id);
    else if (state === 'running') fail(tx, run);
  });
  if (result.error) throw result.error;
  return result;
}

export async function check(registry, actor) {
  const judged = () => {
    const { run, head } = context(registry, actor);
    return Boolean(JSON.parse(taskOf(registry, run).results)[head]);
  };
  // All is read once the turn has come: the head and the state may have changed while waiting.
  const { run, head, result } = await inTurn(registry, 'task', actor.session, judged, (turn) => {
    const { run, head } = context(registry, actor);
    const { files } = inFlight(run.repo, run.worktree, run.trunk, false);
    if (files.length) refuse('dirty-worktree', `a check judges a commit, and these files are in none: ${files.join(', ')}`);
    const { criterion } = planAt(run.repo, run.revision);
    const { prepare } = readProject(run.repo, run.worktree.base);
    const found = registry.write(actor, 'task-check', (tx, event) => {
      event.object = head;
      const task = taskOf(tx, run);
      const known = JSON.parse(task.results)[head];
      // The branch may come back to a commit that was green before a later fix.
      if (known?.green) tx.run('UPDATE task SET checked_commit = ? WHERE run = ?', head, run.id);
      if (known) return { result: known };
      if (!['running', 'done'].includes(task.state)) refuse('task-not-running', `it is "${task.state}": jorch task start first`);
      if (!hasWork(run, head, task)) refuse('no-commit', 'nothing new to judge: commit, or jorch task failed <reason>');
      turn(tx);
      return { taken: take(tx, 'task', run.id, CHECK_DELAY) };
    });
    return { run, head, criterion, prepare, ...found };
  }, async (found, place) => (found.taken ? { ...found, result: await play(registry, actor, found, place) } : found));
  return `${result.green ? `green: ${head}` : `red: ${head}: ${result.why}`}\n${warning(run, head)}${next(registry, actor, run, head)}`;
}

// A line on the files that would leave with the merge, even those that a later commit takes out, while the branch can be rewritten.
function warning(run, head) {
  const { scope } = planAt(run.repo, run.revision);
  const seen = tryOr(() => strays(touchedFiles(run.repo, `refs/heads/${run.trunk}`, head), scope), { 'files of its commits': 'unknown' });
  const found = Object.entries(seen).filter(([, files]) => files !== 'none').map(([what, files]) => `${what}: ${files}`);
  return found.length ? `warning, in the commits of the branch: ${found.join('; ')}\n` : '';
}

// A try that ends without a commit.
export function failed(registry, actor, reason) {
  const { run, head } = context(registry, actor);
  registry.write(actor, 'task-failed', (tx, event) => {
    const task = taskOf(tx, run);
    if (task.state !== 'running') refuse('task-not-running', `it is "${task.state}": there is no try to give up`);
    // Taken for an instant: a check past its deadline can then no longer add its own result to this one.
    finish(tx, 'task', take(tx, 'task', run.id, CHECK_DELAY));
    const unknown = !JSON.parse(task.results)[head] && hasWork(run, head, task);
    if (unknown) refuse('unchecked-commit', `${head} has no result yet: jorch task check`);
    fail(tx, run);
    Object.assign(event, { object: head, detail: { reason } });
  });
  return next(registry, actor, run, head);
}

function next(registry, actor, run, head) {
  const { state, failures, checked_commit: checked } = taskOf(registry, run);
  if (state === 'running') return 'Already counted. Next: commit a change and check it, or jorch task failed <reason>.';
  if (state === 'done' && checked !== head) return `The task stays done on ${checked}. Next: commit a fix and check it.`;
  if (state === 'done') return 'The task is done. Next: a fresh review of this commit, then jorch integrate.';
  if (failures < 2) return 'First failure. Next: jorch task start, then a last try by a fresh agent.';
  const decided = pendingArbitration(registry, actor.session);
  if (decided) return `Second failure, and the human has decided: ${decided.answer}. The orchestrator carries it out.`;
  const question = JSON.stringify(ask(registry, actor, 'arbitration'), null, 2);
  return `Second failure. Next: ask the human this, unchanged, with the question tool, then report blocked.\n${question}`;
}
