// How a run ends (closure, abandon) or goes on (resume), and what stands in the way: one verb each, which bears being run again.
import { existsSync } from 'node:fs';
import { Refusal, loadAdapters, orRefuse, refuse, tryOr } from './config.mjs';
import { pendingArbitration, planOf, withdrawGo } from './gates.mjs';
import { inFlight, nothingInFlight, removeWorktree } from './git.mjs';
import { holds, isAlive, takeRights } from './hold.mjs';
import { endSession, observedState, startHarness } from './launch.mjs';
import { TOOL, caller, checkOrchestrator, notify, openRegistry } from './registry.mjs';
import { currentReport } from './report.mjs';

const { preflight, stop, whoWrote } = await loadAdapters();

function rowsOf(tx, address) {
  const row = (table, key) => tx.get(`SELECT * FROM ${table} WHERE ${key} = ?`, address);
  const session = row('session', 'address') ?? refuse('unknown-session', `there is no session ${address}`);
  const run = row('run', 'session') ?? refuse('no-run', `${address} runs no plan (for an orchestrator: jorch start --replace)`);
  return { session, plan: planOf(tx, run.plan), worktree: row('worktree', 'session') };
}

// `human`, `machine-only` or `unknown`, over every conversation. A human seen once is the only thing observed that is kept, since
// a conversation may disappear: at once, unless this reading is itself in a transaction.
function wrote(tx, { address, interactive }, since = 0) {
  if (interactive && !since) return 'human';
  const all = (column, table) =>
    tx.all(`SELECT ${column} AS it FROM ${table} WHERE session = ? AND ${column} IS NOT NULL`, address).map(({ it }) => it);
  const who = whoWrote(all('path', 'transcript'), all('fingerprint', 'sent_prompt'), all('tool_use', 'gate'), since);
  const sql = 'UPDATE session SET interactive = 1 WHERE address = ?';
  if (who === 'human' && !interactive) tx.write?.(TOOL, 'interactive', (own, event) => own.run(sql, (event.object = address)));
  return who;
}

// Throws what forbids the closure. Else: `closed`, only the removal is left; `gate`, the agreement of the human when there is one;
// `early`, they close a run whose plan is not done: like an abandon, it keeps the worktree and withdraws the go.
function checkClosure(tx, address) {
  const { session, plan, worktree } = rowsOf(tx, address);
  if (session.state === 'closed') return { closed: true };
  const decided = pendingArbitration(tx, address);
  if (decided) refuse('already-decided', `the human has decided "${decided.answer}": jorch abandon ${address}`);
  const report = currentReport(tx, address);
  if (session.state !== 'reported' || !report) refuse('not-reported', `${address} has no current report`);
  const who = wrote(tx, session);
  const last = tx.get("SELECT * FROM gate WHERE session = ? AND type = 'closure' ORDER BY id DESC", address);
  const gate = last?.decision === 'close' && !last.executed && wrote(tx, session, last.decided_at) === 'machine-only' && last;
  const early = gate && plan.state !== 'done';
  const done = early || (plan.state === 'done' && (gate || report.verdict === 'done'));
  if (!done) refuse('not-done', `plan "${plan.state}", report "${report.verdict}": send it back, or the human abandons ${address}`);
  if (!gate && !report.acknowledged) refuse('not-acknowledged', `read its anomalies, then jorch ack ${address}`);
  const open = !early && tx.get("SELECT id FROM gate WHERE session = ? AND state = 'asked'", address);
  if (open) refuse('gate-open', `G${open.id} waits for the human in ${address}`);
  // A turn that began is not over because its harness is dead: a closure may have stopped it before the words were written. When
  // nothing is known since the start of a dead harness, there is none, and what it left running goes with its group.
  const gone = !isAlive(session.process) && !holds(session);
  const out = `if interrupted, jorch resume ${address}; if that changes nothing, the human runs jorch abandon ${address}`;
  if (session.turn ?? !gone) refuse('turn-running', `${address} has not ended its turn: try later; ${out}`);
  if (early) return { gate, early };
  const [back, running] = [`jorch ack ${address} --send-back <reason>`, session.background ?? 'unknown'];
  if (!gone && running !== '[]') refuse('in-flight', `${back}: background of ${address}: ${running}`);
  orRefuse('in-flight', back, () => nothingInFlight(plan.repo, worktree, plan.trunk));
  // Last: when only this forbids the closure, the session is told to ask for it.
  if (!gate && who !== 'machine-only') refuse('closure-needed', `wrote: ${who}. Only its closure gate closes it. After a yes: ${out}`);
  return { gate };
}

// The last transaction of a closure and of an abandon. What was told of the open session is over.
function end(tx, address, attempt, gate) {
  if (!endSession(tx, address, attempt)) refuse('session-taken', `another call has resumed or ended ${address} meanwhile`);
  tx.run("UPDATE notice SET handled = 1 WHERE kind IN ('interrupted', 'failed-start', 'report') AND object = ?", address);
  tx.run('UPDATE gate SET executed = 1 WHERE id = ?', gate?.id ?? null);
}

// What is left of a closed session: removed if its closure has decided so, else kept and named.
function removeRest(registry, address) {
  const { plan, worktree, worktree: { path, state } } = rowsOf(registry, address);
  if (state === 'removing') {
    try {
      removeWorktree(plan.repo, worktree, plan.trunk);
    } catch (error) {
      return `${address} is closed, but ${path} is kept: ${error.message}\nOnce this is settled: jorch close ${address}`;
    }
    const sql = "UPDATE worktree SET state = 'removed' WHERE session = ?";
    registry.write(TOOL, 'removed', (tx, event) => tx.run(sql, (event.object = address)));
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
      const { closed, gate, early } = checkClosure(tx, (event.object = address));
      if (closed) return;
      if (early) withdrawGo(tx, rowsOf(tx, address).plan, `the human has closed ${address} before its plan was done`);
      else tx.run("UPDATE worktree SET state = 'removing' WHERE session = ?", address);
      end(tx, address, session.attempt, gate);
    });
  } catch (error) {
    const told = "SELECT 1 FROM notice WHERE kind = 'closure-needed' AND object = ? AND handled = 0";
    const next = 'jorch gate ask closure, then ask the human what it prints, unchanged, with the question tool';
    const tell = (tx) => void (tx.get(told, address) ?? notify(tx, address, error.code, address, error.message, next));
    if (error.code === 'closure-needed') registry.write(TOOL, error.code, tell);
    throw error;
  }
  return removeRest(registry, address);
}

// By the human, or by the orchestrator when the arbitration gate of this very session says so, and what becomes of the plan.
export async function abandon([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  const gate = pendingArbitration(registry, address);
  const begin = (tx, event) => {
    checkOrchestrator(tx, actor);
    const { session, plan } = rowsOf(tx, (event.object = address));
    if (session.state === 'closed') refuse('session-closed', `${address} is already closed`);
    withdrawGo(tx, plan, `${address}, which runs plan ${plan.name}, is abandoned`);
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
  const { repo, permission_mode: mode } = rowsOf(registry, address).session;
  preflight(repo, mode);
  const start = startHarness(registry, actor, 'resume', (tx) => {
    const { session, plan, plan: { id, name, state, revision, attempts, ceiling } } = rowsOf(tx, address);
    const stuck = `it runs, is being started, or is over. If it is stuck, the human ends it: jorch abandon ${address}`;
    if (observedState(tx, session) !== 'interrupted') refuse('not-interrupted', `${address} is "${session.state}": ${stuck}`);
    if (!['running', 'done'].includes(state)) refuse('no-go', `plan ${name} is "${state}": nothing goes on without a go`);
    if (state === 'running' && attempts >= ceiling) refuse('ceiling', `plan ${name} has used the ${ceiling} attempts of its go`);
    tx.run("UPDATE plan SET attempts = attempts + 1 WHERE id = ? AND state = 'running'", id);
    const prompt = `You are session ${address} of jorch, resumed. You run the plan ${name} (revision ${revision}).
What ran before is stopped, in the background too; your files are as they were. Look at git status and jorch status.
Load the session sheet jorch:run with the Skill tool, then go on from there.`;
    return { address, prompt };
  });
  const { session, look, failure } = await start.catch((error) => {
    // A refused start writes nothing: the go is withdrawn apart, unless the human has given it again since.
    const spent = (tx, { plan }) => plan.attempts >= plan.ceiling && withdrawGo(tx, plan, error.message);
    if (error.code === 'ceiling') registry.write(TOOL, 'ceiling', (tx, event) => spent(tx, rowsOf(tx, (event.object = address))));
    throw error;
  });
  const now = rowsOf(registry, address).session;
  if (failure && (now.attempt !== session.attempt || now.state === 'closed' || now.holder)) throw failure; // else it runs
  return `${address} goes on. See it with: ${look}`;
}

// The sessions that are open, or closed with a removal to finish: always the same lines.
export async function status() {
  const registry = openRegistry();
  const lines = [];
  const open = "session.state <> 'closed' OR worktree.state = 'removing' ORDER BY session.rowid";
  for (const row of registry.all(`SELECT session.* FROM session LEFT JOIN worktree ON session = address WHERE ${open}`)) {
    const { address, name, type, state, turn, background } = row;
    const seen = observedState(registry, row);
    lines.push(`${address} ${name}: ${[state, seen].filter(Boolean).join(', ')}`);
    if (type !== 'run') continue;
    const { plan, worktree } = rowsOf(registry, address);
    const interactive = { human: 'yes', 'machine-only': 'no' }[wrote(registry, row)] ?? 'unknown';
    lines.push(`  plan ${plan.name}: ${plan.state}, ${plan.attempts} of ${plan.ceiling} attempts; interactive: ${interactive}`);
    const { files, commits } = tryOr(() => inFlight(plan.repo, worktree, plan.trunk), {}); // git may not know
    const [tasks, changed, ahead] = [JSON.parse(background), files, commits].map((list) => list?.length ?? 'unknown');
    lines.push(`  in flight: turn ${['over', 'running'][turn] ?? 'unknown'}, background ${tasks}, files ${changed}, commits ${ahead}`);
    const refused = (error) => (error instanceof Refusal ? `refused: ${error.code}: ${error.message}` : Promise.reject(error));
    const closure = Promise.try(checkClosure, registry, address);
    lines.push(`  closure: ${await closure.then(() => `jorch close ${address}`, refused)}`);
  }
  return lines.join('\n') || 'no session is open';
}
