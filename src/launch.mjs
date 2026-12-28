// The one way to start a harness, whether for the orchestrator, a run or a resume, and the end of a start that failed.
import { mkdirSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { heard } from './decide.mjs';
import { ceilingOf } from './ceiling.mjs';
import { HOLDS_LEASE, PROMPT_NOTES, START_DELAY, VERSION, loadAdapters, readProject, refuse, shellQuote } from './config.mjs';
import { planOf, withdrawGo } from './gates.mjs';
import { assertOwned, checkTrunkFree, commitOf, createWorktree, mainCheckout, observeWorktree, removeWorktree } from './git.mjs';
import { settle } from './handover.mjs';
import { asks, checkMine, holds, identity, isAlive, isMine, seen, take, takeRights } from './hold.mjs';
import { obstructed, said } from './instruction.mjs';
import { giveNotes } from './note.mjs';
import { findPlan, levelOf, planAt } from './plan.mjs';
import { modelOf } from './policy.mjs';
import { HOLDERS, PAYER, TOOL, checkOrchestrator, newAddress, notify } from './registry.mjs';
import { checkFolder, checkNew, checkTrunk, projectOf, record, refOf, repoFor, split } from './repo.mjs';
import { voidRequests } from './request.mjs';
import { shares, waits } from './slots.mjs';
import { removeTmps } from './temporary.mjs';

const sessionOf = (tx, address) => tx.get('SELECT * FROM session WHERE address = ?', address);
const worktreeOf = (tx, { address, repo }) =>
  tx.get('SELECT worktree.*, trunk FROM worktree JOIN repo ON repo.path = ? WHERE session = ?', repo, address);
// The last orchestrator, wherever it was: who pays, and the permission mode that the human gave to its harness, which is the one of
// what it starts.
export const lastHolder = (tx) =>
  tx.get(`SELECT permission_mode AS mode, (${PAYER}) AS keyFile ${HOLDERS} ORDER BY id DESC`) ??
    refuse('unknown-repository', 'no orchestrator was ever started: jorch start');

// Claude in Chrome takes the login of a subscription only. `way`: what to do instead.
export function checkChrome(keyFile, way = 'start it without --chrome') {
  const why = 'Claude in Chrome needs the login of a subscription, and an API key pays for this session';
  if (keyFile) refuse('no-chrome', `${why}: ${way}`);
}

// The file of the present conversation of a session, never of one that the human has cleared; undefined when none is known.
export const transcriptOf = (tx, { address, harness_id: id }) =>
  tx.get('SELECT path FROM transcript WHERE session = ? AND harness_id = ?', address, id)?.path;

// A session row as it is seen now. `dialogWaits`, of the adapter, reads the transcript of a session that has a dialog.
export function looked(tx, row, dialogWaits) {
  if (!row?.dialog) return seen(row);
  return { ...seen(row), awaits: dialogWaits(transcriptOf(tx, row), JSON.parse(row.dialog).since) };
}

// Marks as archived the conversations that jorch began for a closed session, then removes its temporary folder. Called once the
// closure is recorded and its processes are stopped, outside of any transaction; it never throws, since the closure stands.
export async function archiveClosed(registry, address) {
  try {
    const { archive } = await loadAdapters();
    const closed = () => sessionOf(registry, address).state === 'closed';
    const [paths, sent] = closed() ? heard(registry, address) : [[]];
    for (const path of paths) archive(path, sent, closed);
  } catch (error) {
    console.error(`warning: ${address} is closed, but its conversation is not marked as archived: ${error.message}`);
  }
  await removeTmps(registry, address);
}

// What the stored state does not say: `failed-start`, `interrupted`, `waiting`, or null. `session` is its row, just read; `tx` a
// transaction or the registry. A start in progress is none of them.
export function observedState(tx, session) {
  if (session.state === 'launched') return holds(session) ? null : 'failed-start';
  if (!['active', 'reported'].includes(session.state)) return null;
  // A reservation still there is a start never reported: it alone counts, even if the silent harness lives.
  const alive = session.holder ? holds(session) : isAlive(session.process);
  if (!alive) return 'interrupted';
  const gated = tx.get("SELECT 1 FROM gate WHERE session = ? AND state = 'asked' AND asks > 0", session.address);
  return gated || asks(session) ? 'waiting' : null;
}

// A reservation that only the end of its process frees. While a worktree is made or removed, however long it takes, nobody else
// may end the session: what git still does there would reach the session once reopened.
const ENDLESS = 10 ** 14;

// The folder where the harness runs. The worktree of a launch is created here, which may be long: the window then gets the whole
// delay of a start, unless somebody has taken the session, or the human has withdrawn its go, meanwhile.
function ownFolder(registry, session) {
  // Before its transfer, the incoming session of a run is in the worktree of the outgoing one, which owns it.
  const relieved = "SELECT outgoing AS address FROM handover WHERE incoming = ? AND state = 'open'";
  const row = worktreeOf(registry, { ...session, ...registry.get(relieved, session.address) });
  const created = row?.state === 'wanted';
  if (created) { createWorktree(session.repo, row, session.kept); row.state = 'owned'; }
  try {
    registry.write(TOOL, 'opening', (tx, event) => {
      event.object = session.address;
      checkMine(tx, 'session', session);
      const lost = "SELECT 1 FROM run JOIN plan ON plan.id = plan WHERE session = ? AND live = 1 AND plan.state = 'no go'";
      if (created && tx.get(lost, session.address)) refuse('no-go', `its go is withdrawn: ${session.address} has not started`);
      if (created) tx.run("UPDATE worktree SET state = 'owned' WHERE session = ?", session.address);
      tx.run('UPDATE session SET deadline = ? WHERE address = ?', Date.now() + START_DELAY, session.address);
    });
  } catch (error) {
    // Whoever released this start may have looked before it was there.
    if (created) removeWorktree(session.repo, row, row.trunk, session.kept === 'branch');
    throw error;
  }
  if (!row) return session.repo;
  assertOwned(row);
  return row.path;
}

// The level asked for this start, or null: the one of the session itself, or of the role that writes for its run, which a session
// that is to relieve another one does not have yet. Refused when its tier has no model any more: nothing starts at another level.
function levelFor(tx, address) {
  const sql = `SELECT plan.id, repo, run.revision, live FROM run JOIN plan ON plan.id = plan WHERE session = ?1
    OR session = (SELECT outgoing FROM handover WHERE incoming = ?1 AND state = 'open')`;
  const run = tx.get(sql, address);
  let asked = sessionOf(tx, address);
  try {
    if (run) asked = levelOf(tx, run, planAt(run.repo, run.revision));
  } catch (error) {
    // The run of a session that is reopened is over: a text that is lost does not keep it closed.
    if (run.live) throw error;
    console.error(`warning: ${address} starts at the usual level: ${error.message}`);
  }
  const { role, tier, effort } = asked;
  return tier ?? effort ? { role, model: modelOf({ tier, effort }), effort } : null;
}

// `condition(tx)` checks in the transaction that this start is allowed, and returns { address, prompt } of a session that
// has its row. What it refuses is thrown. After it, nothing is: `failure` is null once the harness has reported its start, else
// the reason, and the caller decides what becomes of the session. `look` is the command that shows the window.
export async function startHarness(registry, actor, act, condition, target) {
  const { fingerprint, open, stop, takeFailure } = await loadAdapters();
  let [prompt, level, replaced] = [];
  await releaseFailed(registry);
  const session = registry.write(actor, act, (tx, event) => {
    ({ address: event.object, prompt, replaced } = condition(tx));
    level = levelFor(tx, event.object);
    tx.run('UPDATE session SET started_by = ? WHERE address = ?', actor.session ?? actor.name, event.object);
    const taken = take(tx, 'session', event.object, ENDLESS); // until the folder is there
    prompt += giveNotes(tx, event.object, PROMPT_NOTES); // the reservation has made it forget what it was told
    tx.run('INSERT INTO sent_prompt (session, fingerprint) VALUES (?, ?)', event.object, fingerprint(prompt));
    return taken;
  }, { target });
  let look;
  try {
    // The role is cleared of its closed holders: whoever replaced one of them may have died before stopping it. Never of a relieved
    // one, nor of the one that hands over: they go on, and only the human closes them.
    const closed = `SELECT address ${HOLDERS} WHERE session.state = 'closed'`;
    const role = session.type === 'orchestrator' ? registry.all(closed).map((row) => row.address) : [];
    if (session.type === 'orchestrator') await settle(registry); // and of who was to relieve one that this start has replaced
    for (const address of new Set([session.address, ...role])) {
      await stop(registry, { address, attempt: session.attempt });
      if (address === replaced) await archiveClosed(registry, address); // the one that this very start has closed
    }
    await removeTmps(registry); // what a command killed after a closure has left
    checkMine(registry, 'session', session);
    const cwd = ownFolder(registry, session);
    look = open(registry, session, { cwd, prompt, level });
    // From the claim on, the reservation is the one of the window: it falls with it, without waiting for the deadline.
    for (;;) {
      const now = sessionOf(registry, session.address);
      checkMine(registry, 'session', session);
      if (!now.holder) return { session, look, failure: null };
      // Its window cannot claim it any more: nobody waits for the deadline.
      const [, held] = (!now.process && obstructed(registry, { session: session.address }, 'claim')) || [];
      if (held) {
        uncount(registry, session.address);
        refuse('instructed', `${said(held)}: ${session.address} has not started`);
      }
      if (!holds(now)) {
        const why = takeFailure(registry, session);
        refuse('start-failed', `the harness of ${session.address} has not reported its start${why ? `: ${why}` : ''}`);
      }
      await pause(50);
    }
  } catch (failure) {
    return { session, look, failure };
  }
}

// Nothing was tried: the go of a run gets its attempt back.
function uncount(registry, address) {
  const sql = `UPDATE plan SET attempts = attempts - 1 WHERE state = 'running' AND attempts > 0
    AND id = (SELECT plan FROM run WHERE session = ? AND live = 1)`;
  registry.write(TOOL, 'release', (tx, event) => void tx.run(sql, (event.object = address)));
}

// The last transaction of a release and of an abandon, once the groups are gone. `attempt` is what `takeRights` returned to the
// caller. False, with nothing changed: somebody else has taken the session since. The go stays as the human has set it meanwhile.
export function endSession(tx, address, attempt) {
  const session = sessionOf(tx, address);
  if (session.attempt !== attempt || session.state === 'closed') return false;
  // A live run only, asked before the closure ends it: the plan of an ended one may be carried by another session.
  const live = "SELECT plan.* FROM plan JOIN run ON plan.id = plan WHERE session = ? AND live = 1 AND state = 'running'";
  const plan = tx.get(live, address);
  voidRequests(tx, address); // before the closure closes what was sent to it
  tx.run("UPDATE session SET state = 'closed' WHERE address = ?", address);
  // What T said of the open session is over, and what was left to do on its gates too, but for a go, which belongs to the role. A
  // closure goes with its target, whoever asked it, and one about several with the last of them. The other gates of a relieved
  // session are the role's too, maybe not read yet.
  const over = `'interrupted', 'failed-start', 'report', 'turn-failed', 'late', 'silent', 'deaf', 'integration-blocked',
    'handover-failed'`;
  const last = (nth) => `instr(' ' || target || ' ', ' ' || ?${nth} || ' ') AND NOT EXISTS (SELECT 1 FROM session AS other
    WHERE other.state <> 'closed' AND instr(' ' || target || ' ', ' ' || other.address || ' '))`;
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND state = 'asked' AND ${last(1)}`, address);
  const gates = `kind = 'gate-decided' AND object IN (SELECT 'G' || id FROM gate WHERE type <> 'go'
    AND iif(type = 'closure', ${last(3)}, iif(?2, NULL, session) = ?3))`;
  const relieved = Number(session.state === 'relieved');
  tx.run(`UPDATE notice SET handled = 1 WHERE kind IN (${over}) AND object = ?1 OR ${gates}`, address, relieved, address);
  if (!plan) return true;
  if (plan.attempts < plan.ceiling) tx.run("UPDATE plan SET state = 'queued' WHERE id = ?", plan.id);
  else withdrawGo(tx, plan, `plan ${refOf(tx, plan)} has used its ${plan.ceiling} attempts`, 0); // no act of the human
  return true;
}

// Ends a start that failed. `mine`: the attempt of the caller when the start is its own, whose reservation may still hold.
// False: there was nothing to release, or another call does it.
async function release(registry, address, mine) {
  const attempt = registry.write(TOOL, 'release', (tx, event) => {
    const session = sessionOf(tx, address);
    const failed = session.state === 'launched' && (mine ? session.attempt === mine : !holds(session));
    Object.assign(event, { object: address, detail: { failed } });
    if (!failed) return null;
    const own = takeRights(tx, address);
    // Reserved while it clears: a second release would take a half-removed worktree for one that is to be kept.
    tx.run('UPDATE session SET holder = ?, deadline = ? WHERE address = ?', identity(), Date.now() + ENDLESS, address);
    return own;
  });
  if (attempt === null) return false;
  const { stop, takeFailure } = await loadAdapters();
  await stop(registry, { address, attempt }).catch((error) => {
    const free = 'UPDATE session SET holder = NULL, deadline = NULL WHERE address = ? AND attempt = ?';
    registry.write(TOOL, 'release', (tx) => void tx.run(free, address, attempt)); // still shown as failed, and tried again
    throw error;
  });
  takeFailure(registry, { address }); // nobody else reads it
  const session = sessionOf(registry, address);
  const row = worktreeOf(registry, session);
  let left;
  try {
    // `removing`: a killed removal left only a part. What a reopening found there stays, all of it or the branch.
    const gone = row && session.kept !== 'all' && { ...row, state: 'removing' };
    if (gone) removeWorktree(session.repo, gone, row.trunk, session.kept === 'branch');
  } catch (error) {
    // Whatever the reason: a folder that cannot be removed must not block the next launches.
    left = `${address} has not started, but its worktree ${row.path} is kept: ${error.message}`;
  }
  const released = registry.write(TOOL, 'released', (tx, event) => {
    event.object = address;
    if (!endSession(tx, address, attempt)) return false;
    tx.run('UPDATE worktree SET state = ? WHERE session = ?', left || session.kept === 'all' ? 'owned' : 'removed', address);
    tx.run('UPDATE gate SET executed = 0 WHERE id = ?', session.gate); // its go, unless taken back meanwhile, serves again
    const next = 'tell the human, who alone removes this worktree. What failed can be started again';
    if (left) notify(tx, 'S0', 'worktree-kept', address, left, next);
    return true;
  });
  await archiveClosed(registry, address);
  return released;
}

// Whatever its type, a start that failed is cleared by the next one, and by `status`. One that cannot be cleared stays as it is
// and stops no other one: returns why.
export async function releaseFailed(registry) {
  const problems = [];
  for (const row of registry.all("SELECT * FROM session WHERE state = 'launched'").filter((one) => !holds(one))) {
    await release(registry, row.address).catch((error) => problems.push(`${row.address} cannot be released: ${error.message}`));
  }
  return problems;
}

// A start that leaves nothing when it fails: all of them but a resume.
export async function startOrRelease(registry, ...start) {
  const started = await startHarness(registry, ...start);
  const { session, failure } = started;
  if (!failure) return started;
  const released = await release(registry, session.address, session.attempt);
  // Not released and still ours: the harness has reported at the last moment.
  if (released || !isMine(registry, 'session', session)) throw failure;
  return started;
}

// What JORCH is told of its job, at each start: its folder, the one of this row, gives it no preference.
export const leads = ({ path, trunk }) =>
  `the orchestrator of every repository that jorch repo list gives. ${path}, whose trunk is ${trunk}, is only where you run.`;

// The orchestrator. `trunk` undefined: the one already known for this repository, else dev.
// `before`: who paid for a new session until then; undefined at the first start.
export async function startOrchestrator(registry, actor, { path, trunk: asked, mode, replace, keyFile = null }) {
  const repo = mainCheckout(path);
  checkNew(registry, repo);
  // Said at once: the start may then fail, or wait long for a question of the harness in its window.
  (await loadAdapters()).preflight(repo, mode, keyFile, (text) => console.error(`warning: ${text}`));
  let before;
  const started = await startOrRelease(registry, actor, 'start', (tx) => {
    const row = record(tx, repo, { trunk: asked });
    const former = tx.get(`SELECT session.* ${HOLDERS} WHERE ${HOLDS_LEASE}`);
    if (former && !replace && observedState(tx, former) !== 'failed-start') {
      const lost = former.key_file && former.key_file !== keyFile;
      const keep = lost ? `. To keep its payer, add --api-key-file ${shellQuote(former.key_file)}` : '';
      const gone = observedState(tx, former) === 'interrupted';
      const back = gone ? `jorch resume ${former.address} brings it back; if that fails, ` : '';
      refuse('lease-held', `${former.address} is the orchestrator: ${back}--replace closes it and starts another one${keep}`);
    }
    before = tx.get(PAYER);
    if (former) endSession(tx, former.address, takeRights(tx, former.address));
    // The attempt number is the one of the role: it goes up from holder to holder.
    const { attempt } = tx.get(`SELECT ifnull(max(attempt), 0) AS attempt ${HOLDERS}`);
    const { address } = newSession(tx, { repo, name: 'JORCH', type: 'orchestrator', mode, attempt, keyFile });
    tx.run('INSERT INTO lease (session) VALUES (?)', address);
    const prompt = `You are session ${address} of jorch, named JORCH: ${leads(row)}
You only read this checkout, you never write in it.
Load the session sheet jorch:orchestrate with the Skill tool, then follow it.`;
    return { address, prompt, replaced: former?.address };
  });
  return { ...started, before };
}

// The row of a new session, and the one of its worktree, to be made from `base`: without it, the session owns none. Who pays is
// read here, unless the caller says it: another orchestrator may have been started since the caller looked.
export function newSession(tx, {
  dir, repo, base, name, type, mode, need = null, gate = null, attempt = 0, keyFile = lastHolder(tx).keyFile,
  tier = null, effort = null, chrome = 0,
}) {
  if (chrome) checkChrome(keyFile, gate ? 'ask the go again without it' : undefined);
  const address = newAddress(tx);
  const sql = `INSERT INTO session (address, name, repo, type, permission_mode, key_file, need, gate, attempt, tier, effort, chrome)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  tx.run(sql, address, name, repo, type, mode, keyFile, need, gate, attempt, tier, effort, Number(chrome));
  if (!base) return { address };
  mkdirSync(join(dir, 'worktrees'), { recursive: true });
  const path = join(realpathSync(join(dir, 'worktrees')), address); // git lists real paths
  // Seen absent here, whatever is found there later was made by this start, and a release may remove it.
  if (observeWorktree({ repo, path, branch: address }) !== 'absent') {
    refuse('worktree-conflict', `the branch ${address} or the folder ${path} is not of this registry: rename or remove it`);
  }
  tx.run('INSERT INTO worktree (session, path, branch, base) VALUES (?, ?, ?, ?)', address, path, address, base);
  return { address, path };
}

export const RESUMED = `\
What ran before is stopped, in the background too; your files are as they were. Look at git status and jorch status.`;
// What is told to a session without a live run, at its start, `resumed` or `reopened`. The need is quoted: it is data. `repo`: the
// row of its repository.
export const ownPrompt = ({ address, type, need }, repo, path, again) => `\
You are session ${address} of jorch${again ? `, ${again}` : ''}: a ${type} with the human.
Your worktree is ${path}, on the branch ${basename(path)}\
${type === 'run' ? '' : `, made from the trunk ${repo.trunk} of ${repo.label}`}: write nowhere else.
${need ? `The need: ${JSON.stringify(need)}\n` : ''}${again === 'resumed' ? `${RESUMED}\n` : ''}\
${again === 'reopened' ? 'Your worktree may have been made again: look at git status and jorch status.\n' : ''}\
${type === 'run' ? 'Your run is over: nothing more is merged. Report a verdict and your open points.\n' : ''}\
Load the session sheet jorch:${type === 'framing' ? 'frame' : type} with the Skill tool, then follow it.`;

const noGo = (id) => refuse('no-go', `G${id} is no unused go of a need: jorch gate list`);
// The go of a need, used once: what it allows to start.
function useGo(tx, id) {
  const sql = "SELECT * FROM gate WHERE id = ? AND type = 'go' AND plan IS NULL AND decision = 'go' AND executed = 0";
  const { target: need, subject, tier, effort, chrome } = tx.get(sql, id) ?? noGo(id);
  const [type, name = `${type.toUpperCase()}-G${id}`] = subject.split(' '); // a go given before names had none
  tx.run('UPDATE gate SET executed = 1 WHERE id = ?', id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object = ?", `G${id}`);
  return { type, need, tier, effort, chrome, gate: id, name };
}

// The mode of a new session, its start in `repo` checked: gone from there, nobody has to approve it. A start that failed is
// cleared first: it has no say on who pays.
async function checkStart(registry, repo, asked) {
  await releaseFailed(registry);
  const { mode, keyFile } = lastHolder(registry);
  checkFolder(registry.get('SELECT * FROM repo WHERE path = ?', repo));
  (await loadAdapters()).preflight(repo, asked ?? mode, keyFile);
  return asked ?? mode;
}

// A talk or a framing, which has a worktree and no run: by the human, or by the orchestrator on the go of a need, `gate`.
export async function startSession(registry, actor, act, { gate, repo: named, mode: asked, ...wanted }) {
  if (gate) checkOrchestrator(registry, actor);
  const known = 'SELECT repo.* FROM gate JOIN repo ON path = repo WHERE id = ?'; // the go says where, and `useGo` whether
  const place = gate ? registry.get(known, gate) ?? noGo(gate) : repoFor(registry, actor, named);
  const { path: repo, trunk } = place;
  const mode = await checkStart(registry, repo, asked);
  let warnings;
  const started = await startOrRelease(registry, actor, act, (tx) => {
    // Never held: the orchestrator, which starts it on a go, is only told.
    warnings = gate ? [ceilingOf(tx, registry.dir).above].filter(Boolean) : [];
    const row = gate ? useGo(tx, gate) : wanted;
    modelOf(row); // refused before its row is written
    checkTrunk(place);
    const base = commitOf(repo, `refs/heads/${trunk}`);
    const project = projectOf(tx, repo);
    if (row.type === 'framing') checkTrunkFree(repo, trunk); // refused now, not once all the work is done: it could not land
    if (row.type === 'framing' && !readProject(repo, base, project).documents) {
      refuse('no-documents', `${project ?? 'jorch.json'} has no documents`);
    }
    const { address, path: own } = newSession(tx, { dir: registry.dir, repo, base, mode, ...row });
    return { address, prompt: ownPrompt({ ...row, address }, place, own) };
  }, { repo });
  return { ...started, warnings };
}

export async function launch(registry, actor, name) {
  checkOrchestrator(registry, actor); // once is enough: replaced after this, its attempt number is old, and `write` refuses it
  const { id, repo } = findPlan(registry, name);
  const mode = await checkStart(registry, repo);
  let warnings;
  const started = await startOrRelease(registry, actor, 'launch', (tx) => {
    const plan = planOf(tx, id);
    const own = tx.get('SELECT session.* FROM run JOIN session ON address = session WHERE plan = ? AND live = 1', id);
    if (own?.state === 'launched') refuse('launch-in-progress', `${own.address} is being started or released: try later`);
    if (own) refuse('run-live', `plan ${plan.ref} has its run already: ${own.address} is not closed`);
    if (plan.state !== 'queued') refuse('no-go', `plan ${plan.ref} waits for no launch: it is ${plan.state}`);
    const seen = new Map();
    const wait = waits(tx, plan, registry.dir, false, seen);
    // The slots and the ceiling of the day hold the orchestrator back, never the human, who is told.
    const over = wait && !actor.session && ['no-slot', 'bad-config', 'over-quota'].includes(wait.code);
    if (wait && !over) refuse(wait.code, wait.reason);
    const same = ({ session, plan: other, files, more }) =>
      `${session} (${other}) may change the same files: ${files.join(', ')}${more ? ` and ${more} more` : ''}`;
    // Read already, unless the slots have spoken first: the human then gets both warnings.
    const { above, waiting, unknown } = seen.get('quota') ?? ceilingOf(tx, registry.dir);
    const quota = [!actor.session && (waiting ?? above), unknown].filter(Boolean);
    warnings = [...(over && wait.code !== 'over-quota' ? [wait.reason] : []), ...quota, ...shares(tx, plan).map(same)];
    const base = commitOf(repo, `refs/heads/${plan.trunk}`);
    checkTrunkFree(repo, plan.trunk); // refused now rather than once all the work is done
    const { address, path } = newSession(tx, { dir: registry.dir, repo, base, name: plan.name.toUpperCase(), type: 'run', mode });
    const run = 'INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, ?)';
    tx.run('INSERT INTO task (run) VALUES (?)', tx.run(run, id, address, plan.revision, VERSION).lastInsertRowid);
    tx.run("UPDATE plan SET state = 'running', attempts = attempts + 1 WHERE id = ?", id);
    tx.run(`UPDATE notice SET handled = 1 WHERE kind = 'gate-decided'
      AND object IN (SELECT 'G' || id FROM gate WHERE type = 'go' AND plan = ?)`, id);
    const prompt = `You are session ${address} of jorch. You run the plan ${plan.ref} (${plan.path}, revision ${plan.revision}).
The authorized text is what this prints, and nothing else: git cat-file blob ${plan.revision}
Your worktree is ${path}, on the branch ${address}, made from the trunk ${plan.trunk}: write nowhere else.
Load the session sheet jorch:run with the Skill tool, then follow it.`;
    return { address, prompt };
  }, { repo, plan: id });
  return { ...started, plan: refOf(registry, { repo, name: split(registry, name).name }), warnings };
}
