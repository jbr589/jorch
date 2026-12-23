// How a run ends (closure, abandon) or goes on (resume), and what stands in the way: one verb each, which bears being run again.
import { existsSync } from 'node:fs';
import { Refusal, loadAdapters, orRefuse, refuse, restartCommand, shellQuote, tryOr } from './config.mjs';
import { checkNewerGo, pendingArbitration, planOf, withdrawGo } from './gates.mjs';
import { commitOf, inFlight, isMaking, nothingInFlight, removeWorktree } from './git.mjs';
import { asks, holds, identity, isAlive, takeRights, turnRuns } from './hold.mjs';
import { inForce } from './instruction.mjs';
import { RESUMED, endSession, looked, observedState, ownPrompt, releaseFailed, startHarness, startOrRelease } from './launch.mjs';
import { CLOSES, observe } from './pending.mjs';
import { TOOL, caller, checkOrchestrator, notify, openRegistry } from './registry.mjs';
import { currentReport, declared } from './report.mjs';
import { openRequests, pendingFor } from './request.mjs';
import { holders, liveRuns, queued, shares, slotsOf, waits } from './slots.mjs';

const { dialogWaits, preflight, show: attach, stop, whoWrote } = await loadAdapters();

function rowsOf(tx, address) {
  const row = (table, key) => tx.get(`SELECT * FROM ${table} WHERE ${key} = ?`, address);
  const session = row('session', 'address') ?? refuse('unknown-session', `there is no session ${address}`);
  if (session.type === 'orchestrator') {
    refuse('no-run', `${address} runs no plan (for an orchestrator: ${restartCommand(session)})`);
  }
  // None for a talk, a framing, and a run that was reopened: whatever its type, it has no plan any more.
  const run = tx.get('SELECT * FROM run WHERE session = ? AND live = 1', address);
  const { trunk } = tx.get('SELECT trunk FROM repo WHERE path = ?', session.repo);
  return { session, trunk, plan: run && planOf(tx, run.plan), worktree: row('worktree', 'session') };
}

// `human`, `machine-only` or `unknown`, over every conversation. A human seen once is the only thing observed that is kept, since
// a conversation may disappear: at once, unless this reading is itself in a transaction.
export function wrote(tx, { address, interactive }, since = 0) {
  if (interactive && !since) return 'human';
  const all = (column, table) =>
    tx.all(`SELECT ${column} AS it FROM ${table} WHERE session = ? AND ${column} IS NOT NULL`, address).map(({ it }) => it);
  const decided = all("iif(state = 'decided', tool_use, NULL)", 'gate'); // not the call of an answer still to be judged
  const who = whoWrote(all('path', 'transcript'), all('fingerprint', 'sent_prompt'), decided, since);
  const sql = 'UPDATE session SET interactive = 1 WHERE address = ?';
  // Nothing is kept while an answer is to be judged: its row reads as written by the human until then.
  const open = tx.get("SELECT 1 FROM gate WHERE session = ? AND state = 'asked' AND tool_use IS NOT NULL", address);
  if (who === 'human' && !interactive && !open) tx.write?.(TOOL, 'interactive', (own, event) => own.run(sql, (event.object = address)));
  return who;
}

// Throws what forbids the closure. Else: `closed`, only the removal is left; `gate`, the agreement of the human when there is one;
// `early`, they close a run whose plan is not done: like an abandon, it keeps the worktree and withdraws the go. `keep`, for a
// session without a live run, which only the gate closes: work that is not landed stays in its worktree.
function checkClosure(tx, address) {
  const { session, trunk, plan, worktree } = rowsOf(tx, address);
  if (session.state === 'closed') return { closed: true };
  const decided = pendingArbitration(tx, address);
  if (decided) refuse('already-decided', `the human has decided "${decided.answer}": jorch abandon ${address}`);
  const report = currentReport(tx, address);
  if (session.state !== 'reported' || !report) refuse('not-reported', `${address} has no current report`);
  const who = wrote(tx, session);
  const last = tx.get("SELECT * FROM gate WHERE session = ? AND type = 'closure' ORDER BY id DESC", address);
  const gate = last?.decision === 'close' && !last.executed && wrote(tx, session, last.decided_at) === 'machine-only' && last;
  const early = plan && gate && plan.state !== 'done';
  if (early) checkNewerGo(tx, plan, gate);
  const done = !plan || early || (plan.state === 'done' && (gate || report.verdict === 'done'));
  if (!done) refuse('not-done', `plan "${plan.state}", report "${report.verdict}": send it back, or the human abandons ${address}`);
  if (plan && !gate && !report.acknowledged) refuse('not-acknowledged', `read its anomalies, then jorch ack ${address}`);
  const open = !early && !gate && tx.get("SELECT id FROM gate WHERE session = ? AND state = 'asked'", address);
  if (open) refuse('gate-open', `G${open.id} waits for the human in ${address}`);
  // A turn that began is not over because its harness is dead: a closure may have stopped it before the words were written. When
  // nothing is known since the start of a dead harness, there is none, and what it left running goes with its group.
  const gone = !isAlive(session.process) && !holds(session);
  const out = `if interrupted, jorch resume ${address}; if that changes nothing, the human runs jorch abandon ${address}`;
  if (session.turn ?? !gone) refuse('turn-running', `${address} has not ended its turn: try later; ${out}`);
  if (early) return { gate, early };
  const [back, running] = [`jorch ack ${address} --send-back <reason>`, session.background ?? 'unknown'];
  if (!gone && running !== '[]') refuse('in-flight', `${back}: background of ${address}: ${running}`);
  const landed = () => nothingInFlight(session.repo, worktree, trunk);
  if (plan) orRefuse('in-flight', back, landed);
  // Last: when only this forbids the closure, the session is told to ask for it.
  const needs = !gate && (!plan || who !== 'machine-only');
  if (needs) refuse('closure-needed', `wrote: ${who}. Only its closure gate closes it. After a yes: ${out}`);
  const held = gate ? [] : pendingFor(tx, address); // a closure on criteria only: the human is never held back
  if (held.length) refuse('pending', `${back}: ${held.join('; ')}`);
  return { gate, keep: !plan && !tryOr(() => (landed(), true), false) }; // what cannot be told is kept
}

// The last transaction of a closure and of an abandon.
function end(tx, address, attempt, gate) {
  // A start never reported has used no go of a need.
  tx.run("UPDATE gate SET executed = 0 WHERE id = (SELECT gate FROM session WHERE address = ? AND state = 'launched')", address);
  if (!endSession(tx, address, attempt)) refuse('session-taken', `another call has resumed or ended ${address} meanwhile`);
  tx.run('UPDATE gate SET executed = 1 WHERE id = ?', gate?.id ?? null);
}

// What is left of a closed session: removed if its closure has decided so, else kept and named.
function removeRest(registry, address) {
  const { session: { repo }, trunk, worktree, worktree: { path, state } } = rowsOf(registry, address);
  // Reserved while it goes, without a deadline: however long it takes, only the end of this process frees the session.
  const claimed = state === 'removing' && registry.write(TOOL, 'removing', (tx, event) => {
    const { session, worktree: now } = rowsOf(tx, (event.object = address));
    if (isAlive(session.holder)) refuse('in-progress', `the worktree of ${address} is being removed: try again later`);
    return now.state === 'removing' && tx.run('UPDATE session SET holder = ? WHERE address = ?', identity(), address);
  });
  if (claimed) {
    try {
      removeWorktree(repo, worktree, trunk);
    } catch (error) {
      return `${address} is closed, but ${path} is kept: ${error.message}\nOnce this is settled: jorch close ${address}`;
    }
    const sql = ["UPDATE worktree SET state = 'removed' WHERE session = ?", 'UPDATE session SET holder = NULL WHERE address = ?'];
    registry.write(TOOL, 'removed', (tx, event) => sql.forEach((one) => tx.run(one, (event.object = address))));
  }
  return `${address} is closed${existsSync(path) ? `. Only the human removes what is kept: ${path} and its branch` : ''}`;
}

// By the orchestrator, when the run is over or the human agrees. Nobody can write any more when the conditions are read again.
export async function close([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  checkOrchestrator(registry, actor); // once is enough: replaced after this, its attempt number is old, and `write` refuses it
  const { session } = rowsOf(registry, address);
  try {
    checkClosure(registry, address);
    await stop(registry, session);
    registry.write(actor, 'close', (tx, event) => {
      const { closed, gate, early, keep } = checkClosure(tx, (event.object = address));
      if (closed) return;
      if (early) withdrawGo(tx, rowsOf(tx, address).plan, `the human has closed ${address} before its plan was done`);
      else if (!keep) tx.run("UPDATE worktree SET state = 'removing' WHERE session = ?", address);
      end(tx, address, session.attempt, gate);
    });
  } catch (error) {
    const told = "SELECT 1 FROM notice WHERE kind = 'closure-needed' AND object = ? AND handled = 0";
    const next = 'jorch gate ask closure, then ask the human what it prints, unchanged, with the question tool';
    const tell = (tx) => void (tx.get(told, address) ?? notify(tx, address, 'closure-needed', address, error.message, next));
    if (error.code === 'closure-needed') registry.write(TOOL, 'closure-needed', tell);
    throw error;
  }
  // The closure ends the notice of the report, which may have been filed since anybody read the former one.
  const report = currentReport(registry, address); // none after a start that failed
  return [removeRest(registry, address), ...(report ? declared(report) : [])].join('\n');
}

// By the human, or by the orchestrator when the arbitration gate of this very session says so, and what becomes of the plan.
export async function abandon([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  // Before the rights: a command run again after it was done must not send its caller to the human.
  if (rowsOf(registry, address).session.state === 'closed') refuse('session-closed', `${address} is already closed`);
  const gate = pendingArbitration(registry, address);
  const begin = (tx, event) => {
    checkOrchestrator(tx, actor);
    const { session, plan } = rowsOf(tx, (event.object = address));
    if (session.state === 'closed') refuse('session-closed', `${address} is already closed`);
    // Its worktree is being made, or removed after a failed start: no window has claimed it.
    const by = session.state === 'launched' && !session.process && holds(session) && JSON.parse(session.holder).pid;
    if (by) refuse('in-progress', `process ${by} makes or removes the worktree of ${address}: try later, or stop it if it hangs`);
    if (plan && actor.session) checkNewerGo(tx, plan, gate); // the human who abandons takes it back with the rest
    if (plan) withdrawGo(tx, plan, `${address}, which runs plan ${plan.name}, is abandoned`);
    if (gate?.decision === 'abandon') tx.run("UPDATE plan SET state = 'abandoned' WHERE id = ? AND state <> 'done'", plan.id);
    return takeRights(tx, address);
  };
  const attempt = registry.write(actor, gate?.decision ?? 'abandon', begin, { gate: gate?.id ?? null });
  await stop(registry, { address, attempt });
  registry.write(TOOL, 'abandoned', (tx, event) => end(tx, (event.object = address), attempt, gate));
  return removeRest(registry, address);
}

// A start that fails changes nothing: the session is interrupted again. Once its plan is done, no attempt is counted.
export async function resume([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  checkOrchestrator(registry, actor);
  const { repo, permission_mode: mode, key_file: keyFile } = rowsOf(registry, address).session;
  preflight(repo, mode, keyFile);
  const start = startHarness(registry, actor, 'resume', (tx) => {
    const { session, plan, worktree } = rowsOf(tx, address);
    const stuck = `it runs, is being started, or is over. If it is stuck, the human ends it: jorch abandon ${address}`;
    if (observedState(tx, session) !== 'interrupted') refuse('not-interrupted', `${address} is "${session.state}": ${stuck}`);
    if (!plan) return { address, prompt: ownPrompt(session, worktree.path, 'resumed') };
    const { id, name, state, revision, attempts, ceiling } = plan;
    if (!['running', 'done'].includes(state)) refuse('no-go', `plan ${name} is "${state}": nothing goes on without a go`);
    if (state === 'running' && attempts >= ceiling) refuse('ceiling', `plan ${name} has used the ${ceiling} attempts of its go`);
    tx.run("UPDATE plan SET attempts = attempts + 1 WHERE id = ? AND state = 'running'", id);
    const prompt = `You are session ${address} of jorch, resumed. You run the plan ${name} (revision ${revision}).\n${RESUMED}
Load the session sheet jorch:run with the Skill tool, then go on from there.`;
    return { address, prompt };
  }, { session: address });
  const { session, look, failure } = await start.catch((error) => {
    // A refused start writes nothing: the go is withdrawn apart, unless the human has given it again since.
    const spent = (tx, { plan }) => plan.attempts >= plan.ceiling && withdrawGo(tx, plan, error.message, 0);
    if (error.code === 'ceiling') registry.write(TOOL, 'ceiling', (tx, event) => spent(tx, rowsOf(tx, (event.object = address))));
    throw error;
  });
  const now = rowsOf(registry, address).session;
  if (failure && (now.attempt !== session.attempt || now.state === 'closed' || now.holder)) throw failure; // else it runs
  return `${address} goes on. See it with: ${look}`;
}

// By the human: the same address, conversation and worktree. Its run, if it had one, stays over.
export async function reopen([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  const { repo, permission_mode: mode, key_file: keyFile } = rowsOf(registry, address).session;
  preflight(repo, mode, keyFile);
  removeRest(registry, address); // a removal that was stopped left only a part of the worktree
  const { look } = await startOrRelease(registry, actor, 'reopen', (tx) => {
    const { session, worktree: { path, branch } } = rowsOf(tx, address);
    if (session.state !== 'closed') refuse('not-closed', `${address} is "${session.state}": only a closed session is reopened`);
    const other = session.holder !== identity() && isAlive(session.holder); // not the removal that this call has just made
    if (other) refuse('in-progress', `the worktree of ${address} is being removed: try again later`);
    const undo = `git worktree remove -f -f ${shellQuote(path)}`;
    if (isMaking(repo, path)) refuse('in-progress', `git still makes it: try later, or if none runs, ${undo}`);
    // What is there stays, should this start fail; what is missing is made again, from what was landed.
    const kept = existsSync(path) ? 'all' : commitOf(repo, `refs/heads/${branch}`) ? 'branch' : null;
    const landed = `SELECT "merge" AS it FROM integration WHERE session = ? AND state = 'integrated' ORDER BY id DESC`;
    const sql = 'UPDATE worktree SET state = ?, base = ifnull(?, base) WHERE session = ?';
    tx.run(sql, kept === 'all' ? 'owned' : 'wanted', tx.get(landed, address)?.it ?? null, address);
    // Nothing said before counts: neither the report, nor a closure or an arbitration that was not carried out.
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', address);
    tx.run("UPDATE gate SET executed = 1 WHERE session = ? AND state = 'decided' AND decision IS NOT NULL", address);
    tx.run("UPDATE session SET state = 'launched', gate = NULL, kept = ? WHERE address = ?", kept, address);
    return { address, prompt: ownPrompt(session, path, 'reopened') };
  }, { session: address });
  return `${address} is reopened. See it with: ${look}`;
}

export function show([address]) {
  const registry = openRegistry();
  const session = registry.get("SELECT * FROM session WHERE address = ? AND state <> 'closed'", address);
  attach(registry, session ?? refuse('unknown-session', `there is no open session ${address}: jorch status`));
}

// A refusal is what the status says of the closure; anything else is a defect.
const closureOf = (registry, address) => Promise.try(checkClosure, registry, address).then(() => `jorch close ${address}`,
  (error) => (error instanceof Refusal ? `refused: ${error.code}: ${error.message}` : Promise.reject(error)));

const orchestratorGone = (row) =>
  ({ kind: 'orchestrator', about: row.address, text: `the orchestrator is gone: ${restartCommand(row)}`, since: null, closes: null });

// One session of the status. What it has for the human is added to `human`.
async function facts(registry, row, human) {
  const { address, name, type, state, repo, turn, background } = row;
  const session = looked(registry, row, dialogWaits);
  const observed = observedState(registry, session);
  const dialog = observed === 'waiting' && asks(session) && JSON.parse(row.dialog);
  if (dialog) human.push({ kind: 'dialog', about: address, text: `${dialog.tool} waits for your answer`, since: dialog.since, closes: null });
  const gated = () => registry.get("SELECT min(asked_at) AS at FROM gate WHERE session = ? AND state = 'asked'", address).at;
  const since = dialog.since ?? (observed === 'waiting' ? gated() : null);
  const idle = session.alive && ['active', 'reported'].includes(state) && !turnRuns(session, Date.now());
  const payer = row.key_file ? 'key' : 'claude'; // never the path here
  const found = { address, name, type, state, observed, since, noWait: idle && !isAlive(row.listener), payer };
  if (type === 'orchestrator' && ['interrupted', 'failed-start'].includes(observed)) human.push(orchestratorGone(row));
  if (type === 'orchestrator') return found;
  const { trunk, plan, worktree } = rowsOf(registry, address);
  const run = plan ? { plan: plan.name, state: plan.state, attempts: plan.attempts, ceiling: plan.ceiling } : null;
  const interactive = { human: 'yes', 'machine-only': 'no' }[wrote(registry, row)] ?? 'unknown';
  const { files, commits } = tryOr(() => inFlight(repo, worktree, trunk), {}); // git may not know
  const [tasks, changed, ahead] = [JSON.parse(background), files, commits].map((list) => list?.length ?? null);
  const last = { turn: row.failed ? 'failed' : ['over', 'running'][turn] ?? null, lastSign: row.turn_at };
  const flight = { ...last, background: tasks, files: changed, commits: ahead };
  return { ...found, run, interactive, ...flight, closure: await closureOf(registry, address) };
}

const when = (since) => (since ? ` since ${new Date(since).toISOString()}` : '');
function shown({ address, name, type, state, observed, since, noWait, payer, run, ...it }) {
  const marks = [state, observed && `${observed}${when(since)}`, noWait && 'no wait', payer === 'key' && 'paid by a key'];
  const head = `${address} ${name}: ${marks.filter(Boolean).join(', ')}`;
  if (type === 'orchestrator') return [head];
  const plan = run ? `plan ${run.plan}: ${run.state}, ${run.attempts} of ${run.ceiling} attempts; ` : '';
  const [turn, tasks, files, commits] = [it.turn, it.background, it.files, it.commits].map((value) => value ?? 'unknown');
  const sign = it.turn === 'running' ? '' : when(it.lastSign);
  const flight = `  in flight: turn ${turn}${sign}, background ${tasks}, files ${files}, commits ${commits}`;
  return [head, `  ${plan}interactive: ${it.interactive}`, flight, `  closure: ${it.closure}`];
}

// A plan of the queue: its command once it can start, else why it waits, and the live runs whose files it shares.
function queuedPlan(registry, plan) {
  const wait = waits(registry, plan, registry.dir);
  return { name: plan.name, next: wait ? null : `jorch launch ${plan.name}`, waits: wait, shares: shares(registry, plan) };
}
function planLine({ name, next, waits: wait, shares: shared }) {
  const files = shared.map(({ session, plan, files: list, more }) =>
    `; shares files with ${session} (${plan}): ${list.join(', ')}${more ? ` and ${more} more` : ''}`);
  return `plan ${name} has its go and waits: ${next ?? wait.reason.replace(/\s*\n\s*/g, ' ')}${files.join('')}`;
}

const requestLine = ({ id, type, from, to, at, overdue }) =>
  `request Q${id} (${type}) from ${from} to ${to}: open${when(at)}${overdue ? ', overdue' : ''}`;

const instructionLine = ({ id, blocks, scope, ends, words }) =>
  `instruction I${id} (blocks ${blocks}, scope ${scope}${ends ? `, ends ${new Date(ends).toISOString()}` : ''}): \
${JSON.stringify(words)}`;

// The same facts as text and as JSON (docs/registry.md), for the sessions that are open or closed with a removal to finish.
export async function status(words, { json } = {}) {
  const registry = openRegistry();
  const problems = await releaseFailed(registry);
  observe(registry); // before the reading, which shows what is due now
  const human = registry.all(`SELECT 'gate' AS kind, session AS about, asked_at AS since,
    'G' || id || ' (' || type || iif(tool_use IS NULL, ') waits for your answer', ') is answered, not counted yet') AS text, NULL AS closes
    FROM gate WHERE state = 'asked' UNION ALL SELECT 'notice', object, at, 'notice ' || id || ': ' || text, ${CLOSES} FROM notice
    WHERE handled = 0 AND (recipient = 'H' OR kind = 'turn-failed')`);
  const lost = registry.get(`SELECT session.* FROM lease JOIN session ON address = session WHERE lease.state = 'closed'
    AND id = (SELECT max(id) FROM lease) AND EXISTS (SELECT 1 FROM session WHERE state <> 'closed')`);
  if (lost) human.push(orchestratorGone(lost));
  const rows = registry.all(`SELECT session.*, EXISTS (SELECT 1 FROM notice WHERE kind = 'turn-failed' AND object = address
    AND handled = 0) AS failed FROM session LEFT JOIN worktree ON session = address
    WHERE session.state <> 'closed' OR worktree.state = 'removing' ORDER BY session.rowid`);
  const sessions = await Promise.all(rows.map((row) => facts(registry, row, human)));
  human.sort((one, other) => (one.since ?? Infinity) - (other.since ?? Infinity)); // the oldest first
  // A launch killed between the release of a failed start and its own reservation leaves a plan that nothing else names.
  const plans = queued(registry).map((plan) => queuedPlan(registry, plan));
  const live = liveRuns(registry);
  const slots = { used: live.length, total: null };
  try {
    slots.total = slotsOf(registry.dir);
  } catch (error) {
    human.unshift({ kind: 'setting', about: 'config.json', text: error.message, since: null, closes: null });
  }
  const requests = openRequests(registry);
  const instructions = inForce(registry).map(({ id, words, scope, targets, blocks, ends }) =>
    ({ id, words, scope, targets: JSON.parse(targets), blocks, ends }));
  if (json) return JSON.stringify({ human, sessions, plans, requests, instructions, problems, slots });
  const taken = live.length ? `, held by ${holders(live)}` : '';
  const count = live.length || plans.length ? [`slots: ${slots.used} of ${slots.total ?? 'unknown'}${taken}`] : [];
  return [
    ...human.map(({ about, text, since, closes }) =>
      `waits for you, ${about}: ${text.split('\n')[0]}${when(since)}${closes ? `, ${closes}` : ''}`),
    ...sessions.flatMap(shown), ...instructions.map(instructionLine), ...requests.map(requestLine), ...count, ...plans.map(planLine), ...problems,
  ].join('\n') || 'no session is open';
}
