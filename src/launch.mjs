// The one way to start a harness, whether for the orchestrator, a run or a resume, and the end of a start that failed.
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { START_DELAY, VERSION, loadAdapters, readProject, refuse } from './config.mjs';
import { planOf, withdrawGo } from './gates.mjs';
import { assertOwned, checkTrunkFree, commitOf, createWorktree, mainCheckout, observeWorktree, removeWorktree } from './git.mjs';
import { checkMine, holds, isAlive, isMine, take, takeRights } from './hold.mjs';
import { findPlan, planAt, revisionOf } from './plan.mjs';
import { TOOL, checkOrchestrator, newAddress, notify } from './registry.mjs';

const HOLDERS = 'FROM lease JOIN session ON address = session'; // the present one and all the former ones
const sessionOf = (tx, address) => tx.get('SELECT * FROM session WHERE address = ?', address);
const worktreeOf = (tx, { address, repo }) =>
  tx.get('SELECT worktree.*, trunk FROM worktree JOIN repo ON repo.path = ? WHERE session = ?', repo, address);
const liveSession = (tx) => tx.get('SELECT session.* FROM run JOIN session ON address = session WHERE live = 1');

// What the stored state does not say: `failed-start`, `interrupted`, `waiting`, or null. `session` is its row, just read; `tx` a
// transaction or the registry. A start in progress is none of them.
export function observedState(tx, session) {
  if (session.state === 'launched') return holds(session) ? null : 'failed-start';
  if (!['active', 'reported'].includes(session.state)) return null;
  // A reservation still there is a start never reported: it alone counts, even if the silent harness lives.
  const alive = session.holder ? holds(session) : isAlive(session.process);
  if (!alive) return 'interrupted';
  return tx.get("SELECT 1 FROM gate WHERE session = ? AND state = 'asked'", session.address) ? 'waiting' : null;
}

// The folder where the harness runs. The worktree of a launch is created here, which may be long: the window then gets the whole
// delay of a start, unless somebody has taken the session meanwhile.
function ownFolder(registry, session) {
  const row = worktreeOf(registry, session);
  const created = row?.state === 'wanted';
  if (created) { createWorktree(session.repo, row); row.state = 'owned'; }
  try {
    registry.write(TOOL, 'opening', (tx, event) => {
      event.object = session.address;
      checkMine(tx, 'session', session);
      if (created) tx.run("UPDATE worktree SET state = 'owned' WHERE session = ?", session.address);
      tx.run('UPDATE session SET deadline = ? WHERE address = ?', Date.now() + START_DELAY, session.address);
    });
  } catch (error) {
    if (created) removeWorktree(session.repo, row, row.trunk); // whoever released this start may have looked before it was there
    throw error;
  }
  if (!row) return session.repo;
  assertOwned(row);
  return row.path;
}

// `condition(tx)` checks in the transaction that this start is allowed, and returns { address, prompt } of a session that
// has its row. What it refuses is thrown. After it, nothing is: `failure` is null once the harness has reported its start, else
// the reason, and the caller decides what becomes of the session. `look` is the command that shows the window.
export async function startHarness(registry, actor, act, condition) {
  const { fingerprint, open, stop } = await loadAdapters();
  let prompt;
  const session = registry.write(actor, act, (tx, event) => {
    ({ address: event.object, prompt } = condition(tx));
    tx.run('INSERT INTO sent_prompt (session, fingerprint) VALUES (?, ?)', event.object, fingerprint(prompt));
    return take(tx, 'session', event.object, START_DELAY);
  });
  let look;
  try {
    // The role is cleared of all its holders: whoever replaced one of them may have died before stopping it.
    const role = session.type === 'orchestrator' ? registry.all('SELECT session FROM lease').map((row) => row.session) : [];
    for (const address of new Set([session.address, ...role])) await stop(registry, { address, attempt: session.attempt });
    checkMine(registry, 'session', session);
    const cwd = ownFolder(registry, session);
    look = open(registry, session, { cwd, prompt });
    // From the claim on, the reservation is the one of the window: it falls with it, without waiting for the deadline.
    for (;;) {
      const now = sessionOf(registry, session.address);
      checkMine(registry, 'session', session);
      if (!now.holder) return { session, look, failure: null };
      if (!holds(now)) refuse('start-failed', `the harness of ${session.address} has not reported its start`);
      await pause(50);
    }
  } catch (failure) {
    return { session, look, failure };
  }
}

// The last transaction of a release and of an abandon, once the groups are gone. `attempt` is what `takeRights` returned to the
// caller. False, with nothing changed: somebody else has taken the session since. The go stays as the human has set it meanwhile.
export function endSession(tx, address, attempt) {
  const session = sessionOf(tx, address);
  if (session.attempt !== attempt || session.state === 'closed') return false;
  tx.run("UPDATE session SET state = 'closed' WHERE address = ?", address);
  const plan = tx.get("SELECT plan.* FROM plan JOIN run ON plan.id = plan WHERE session = ? AND state = 'running'", address);
  if (!plan) return true;
  if (plan.attempts < plan.ceiling) tx.run("UPDATE plan SET state = 'queued' WHERE id = ?", plan.id);
  else withdrawGo(tx, plan, `plan ${plan.name} has used its ${plan.ceiling} attempts`);
  return true;
}

// Ends a start that failed. `mine`: the attempt of the caller when the start is its own, whose reservation may still hold.
// False: there was nothing to release, or another call does it.
async function release(registry, address, mine) {
  const attempt = registry.write(TOOL, 'release', (tx, event) => {
    const session = sessionOf(tx, address);
    const failed = session.state === 'launched' && (mine ? session.attempt === mine : !holds(session));
    Object.assign(event, { object: address, detail: { failed } });
    return failed ? takeRights(tx, address) : null;
  });
  if (attempt === null) return false;
  await (await loadAdapters()).stop(registry, { address, attempt });
  const session = sessionOf(registry, address);
  const row = worktreeOf(registry, session);
  let kept;
  try {
    // Even if it was never seen as owned: nothing was there when it was reserved.
    if (row) removeWorktree(session.repo, { ...row, state: 'owned' }, row.trunk);
  } catch (error) {
    // Whatever the reason: a folder that cannot be removed must not block the next launches.
    kept = `${address} has not started, but its worktree ${row.path} is kept: ${error.message}`;
  }
  return registry.write(TOOL, 'released', (tx, event) => {
    event.object = address;
    if (!endSession(tx, address, attempt)) return false;
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'failed-start' AND object = ?", address); // the caller has the answer
    tx.run('UPDATE worktree SET state = ? WHERE session = ?', kept ? 'owned' : 'removed', address);
    const next = 'tell the human, who alone removes this worktree. The plan can be launched again';
    if (kept) notify(tx, 'S0', 'worktree-kept', address, kept, next);
    return true;
  });
}

// A start that leaves nothing when it fails: all of them but a resume.
async function startOrRelease(registry, ...start) {
  const started = await startHarness(registry, ...start);
  const { session, failure } = started;
  if (!failure) return started;
  const released = await release(registry, session.address, session.attempt);
  // Not released and still ours: the harness has reported at the last moment.
  if (released || !isMine(registry, 'session', session)) throw failure;
  return started;
}

// The orchestrator. `trunk` undefined: the one already known for this repository, else dev.
export async function startOrchestrator(registry, actor, { path, trunk: asked, mode, replace }) {
  const repo = mainCheckout(path);
  (await loadAdapters()).preflight(repo, mode);
  return startOrRelease(registry, actor, 'start', (tx) => {
    const former = tx.get(`SELECT session.* ${HOLDERS} WHERE lease.state = 'active'`);
    if (former && !replace && observedState(tx, former) !== 'failed-start') {
      refuse('lease-held', `${former.address} is the orchestrator: --replace closes it and starts another one`);
    }
    if (former) endSession(tx, former.address, takeRights(tx, former.address));
    const known = tx.get('SELECT trunk FROM repo WHERE path = ?', repo)?.trunk;
    const trunk = asked ?? known ?? 'dev';
    if (!commitOf(repo, `refs/heads/${trunk}`)) refuse('no-trunk', `there is no branch ${trunk} in ${repo}`);
    if (known && known !== trunk && liveSession(tx)) refuse('run-live', `the trunk stays ${known} during a run`);
    tx.run('INSERT INTO repo VALUES (?, ?) ON CONFLICT DO UPDATE SET trunk = excluded.trunk', repo, trunk);
    const address = newAddress(tx);
    // The attempt number is the one of the role: it goes up from holder to holder.
    const { attempt } = tx.get(`SELECT ifnull(max(attempt), 0) AS attempt ${HOLDERS}`);
    const sql = 'INSERT INTO session (address, name, repo, type, attempt, permission_mode) VALUES (?, ?, ?, ?, ?, ?)';
    tx.run(sql, address, 'MAIN', repo, 'orchestrator', attempt, mode);
    tx.run('INSERT INTO lease (session) VALUES (?)', address);
    const prompt = `You are session ${address} of jorch, named MAIN: the orchestrator of ${repo}, whose trunk is ${trunk}.
You only read this checkout, you never write in it.
Load the session sheet jorch:orchestrate with the Skill tool, then follow it.`;
    return { address, prompt };
  });
}

export async function launch(registry, actor, name) {
  checkOrchestrator(registry, actor); // once is enough: replaced after this, its attempt number is old, and `write` refuses it
  const { id, repo } = findPlan(registry, name);
  // The mode of the last orchestrator of this repository, which the human chose.
  const { mode } = registry.get(`SELECT permission_mode AS mode ${HOLDERS} WHERE repo = ? ORDER BY id DESC`, repo);
  (await loadAdapters()).preflight(repo, mode);
  const before = liveSession(registry);
  if (before && observedState(registry, before) === 'failed-start') await release(registry, before.address);

  mkdirSync(join(registry.dir, 'worktrees'), { recursive: true });
  const folder = realpathSync(join(registry.dir, 'worktrees')); // git lists real paths
  return startOrRelease(registry, actor, 'launch', (tx) => {
    const live = liveSession(tx);
    if (live?.state === 'launched') refuse('launch-in-progress', `${live.address} is being started or released: try again later`);
    if (live) refuse('run-live', `this version has one run at a time, and ${live.address} is not closed`);
    const plan = planOf(tx, id);
    if (plan.state !== 'queued') refuse('no-go', `plan ${plan.name} waits for no launch: it is ${plan.state}`);
    if (revisionOf(repo, plan.trunk, plan.path) !== plan.revision) {
      refuse('revision-changed', `${plan.path} is no longer on ${plan.trunk} as authorized: it needs a new go`);
    }
    const base = commitOf(repo, `refs/heads/${plan.trunk}`);
    checkTrunkFree(repo, plan.trunk); // refused now rather than once all the work is done
    planAt(repo, plan.revision); // refused outside the profile
    readProject(repo, base); // refused now rather than at the first check of the work
    const address = newAddress(tx);
    const path = join(folder, address);
    // Seen absent here, whatever is found there later was made by this start, and a release may remove it.
    if (observeWorktree({ repo, path, branch: address }) !== 'absent') {
      refuse('worktree-conflict', `the branch ${address} or the folder ${path} is not of this registry: rename or remove it`);
    }
    const sql = 'INSERT INTO session (address, name, repo, type, permission_mode) VALUES (?, ?, ?, ?, ?)';
    tx.run(sql, address, plan.name.toUpperCase(), repo, 'run', mode);
    const run = 'INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, ?)';
    tx.run('INSERT INTO task (run) VALUES (?)', tx.run(run, id, address, plan.revision, VERSION).lastInsertRowid);
    tx.run('INSERT INTO worktree (session, path, branch, base) VALUES (?, ?, ?, ?)', address, path, address, base);
    tx.run("UPDATE plan SET state = 'running', attempts = attempts + 1 WHERE id = ?", id);
    const prompt = `You are session ${address} of jorch. You run the plan ${plan.name} (${plan.path}, revision ${plan.revision}).
The authorized text is what this prints, and nothing else: git cat-file blob ${plan.revision}
Your worktree is ${path}, on the branch ${address}, made from the trunk ${plan.trunk}: write nowhere else.
Load the session sheet jorch:run with the Skill tool, then follow it.`;
    return { address, prompt };
  });
}
