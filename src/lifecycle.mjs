// How a run ends (closure, abandon) or goes on (resume), and what stands in the way: one verb each, which bears being run again.
import { existsSync } from 'node:fs';
import {
  HOLDS_LEASE, Refusal, loadAdapters, orRefuse, refuse, restartCommand, resumeCommand, shellQuote, tryOr,
} from './config.mjs';
import { costLine } from './cost.mjs';
import { causesShown, closureChosen, closureSaid, keptOpen, reportOf, yesOf } from './decide.mjs';
import { archiveClosed, endSession, settle } from './ending.mjs';
import { closable, covered, holdBack, nextAct, ownAgainst, ownYes, tellClosure, wrote } from './finished.mjs';
import { aheadFor, pendingArbitration, planOf } from './gates.mjs';
import { endsQuestion } from './gates-texts.mjs';
import { checkNewerGo, withdrawGo } from './gates-withdraw.mjs';
import { commitOf, isMaking, nothingInFlight, removeWorktree } from './git.mjs';
import { holds, identity, isAlive, takeRights } from './hold.mjs';
import { RESUMED, leads, ownPrompt, startHarness, startOrRelease } from './launch.mjs';
import { observedState } from './observed.mjs';
import { TOOL, caller, checkOrchestrator, openRegistry } from './registry.mjs';
import { checkFolder } from './repo.mjs';
import { currentReport, declared } from './report.mjs';
import { pendingFor } from './request.mjs';

const { preflight, show: attach, stop } = await loadAdapters();

const holderOf = (tx) => tx.get(`SELECT session FROM lease WHERE ${HOLDS_LEASE}`)?.session;
// Whether another session has taken its job over, be it still open or closed since.
const wasRelieved = (tx, address) => Boolean(tx.get(`SELECT 1 FROM session WHERE address = ?1 AND state = 'relieved'
  UNION ALL SELECT 1 FROM handover WHERE outgoing = ?1 AND state = 'transferred'`, address));
// Who has its job now: the role, which a replacement gives too, or its run, handed from one to the next. A run that it never took
// over is still the one of the other session.
export function heirOf(tx, address) {
  const { type } = tx.get('SELECT type FROM session WHERE address = ?', address);
  if (type === 'orchestrator') return holderOf(tx) ?? 'nobody';
  const sql = `SELECT iif(incoming = ?1, outgoing, incoming) AS next FROM handover
    WHERE outgoing = ?1 AND state = 'transferred' OR incoming = ?1 AND state <> 'transferred'`;
  const { next } = tx.get(sql, address) ?? {};
  return next ? heirOf(tx, next) : address;
}
// Refuses whoever has handed its job over, and whoever never took the one it was started for: neither owns a worktree.
function checkJob(tx, address) {
  const heir = wasRelieved(tx, address) && heirOf(tx, address);
  if (heir) refuse('relieved', `${address} has been relieved: look at ${heir === 'nobody' ? 'jorch status' : heir} for its job`);
  const sql = "SELECT outgoing, state FROM handover WHERE incoming = ? AND state <> 'transferred'";
  const { outgoing, state } = tx.get(sql, address) ?? {};
  if (state === 'open') refuse('handing-over', `${address} is there to relieve ${outgoing}, which holds the job until then`);
  if (state) refuse('given-up', `${address} never took the job of ${outgoing} over: it does not come back`);
}
// For the prompt of a resume: it may not have read the note that it was left.
function noteFor(tx, address) {
  const former = tx.get("SELECT outgoing FROM handover WHERE incoming = ? AND state = 'transferred'", address)?.outgoing;
  return former ? `Run jorch takeover again: it shows the state, then the note that ${former} left you.\n` : '';
}

// `main`: the act is for an orchestrator too, which has neither run nor worktree.
export function rowsOf(tx, address, main = false) {
  const row = (table, key) => tx.get(`SELECT * FROM ${table} WHERE ${key} = ?`, address);
  const session = row('session', 'address') ?? refuse('unknown-session', `there is no session ${address}`);
  if (session.type === 'orchestrator' && !main) {
    const held = holderOf(tx) === address ? `. It is the orchestrator: if it no longer runs, ${resumeCommand(session)}` : '';
    refuse('no-run', `${address} runs no plan${held}`);
  }
  // None for a talk, a framing, and a run that was reopened: whatever its type, it has no plan any more.
  const run = tx.get('SELECT * FROM run WHERE session = ? AND live = 1', address);
  const repo = tx.get('SELECT * FROM repo WHERE path = ?', session.repo);
  return { session, repo, trunk: repo.trunk, plan: run && planOf(tx, run.plan), worktree: row('worktree', 'session') };
}

// The yes that only words of the human, given since to another question, hold back: its row and theirs, or undefined. `ready`:
// the session can be closed, as a yes about several needs it.
function heldBack(tx, address, ready) {
  const [said, chosen] = [closureSaid(tx, address), closureChosen(tx, address)];
  if (said?.id === chosen?.id) return undefined;
  const several = ready && chosen?.session !== address && yesOf(chosen, address, reportOf(tx, address));
  const yes = ownAgainst(tx, address, chosen) ?? (several ? chosen : undefined);
  return yes && { yes, words: said };
}

// Throws what forbids the closure. Else: `closed`, only the removal is left; `gate`, the agreement of the human when there is one;
// `early`, they close a run whose plan is not done: like an abandon, it keeps the worktree and withdraws the go. `keep`, for a
// session without a live run, which only the yes of the human closes: work that is not landed stays in its worktree. That yes may
// be about several sessions, or their command itself: `human` says that the call is theirs. It may be the one given ahead, for a
// session that it covers. A run that the human keeps open closes on a yes, never on criteria. `began`: when the closing did, for
// the end of a yes ahead.
export function checkClosure(tx, address, human = false, began = Date.now()) {
  const { session, trunk, plan, worktree } = rowsOf(tx, address);
  if (session.state === 'closed') return { closed: true };
  const decided = pendingArbitration(tx, address);
  if (decided) refuse('already-decided', `the human has decided "${decided.answer}": jorch abandon ${address}`);
  const report = currentReport(tx, address);
  if (session.state !== 'reported' || !report) refuse('not-reported', `${address} has no current report`);
  const who = wrote(tx, session);
  const said = closureSaid(tx, address);
  const why = plan ? undefined : closable(tx, address);
  const ready = why === null;
  const yes = ready && (human || said && said.session !== address && yesOf(said, address, report));
  // `listed`: no mark of its gate is this session's alone. Their command also has their own yes that only words hold back.
  const theirs = human ? ownAgainst(tx, address, closureChosen(tx, address)) : undefined;
  // Without a yes, whether it takes one: a live run in which nobody has written closes on criteria, unless `act` holds it back.
  const asks = !plan || who !== 'machine-only';
  const cover = asks && !yes ? covered(tx, address, { now: began }) : undefined;
  const ahead = cover && !cover.why ? cover.id : undefined;
  const gate = ownYes(tx, address) ?? (yes || ahead ? { listed: true, ahead } : theirs);
  const early = plan && gate && plan.state !== 'done';
  if (early) checkNewerGo(tx, plan, gate);
  const done = !plan || early || (plan.state === 'done' && (gate || report.verdict === 'done'));
  if (!done) refuse('not-done', `plan "${plan.state}", report "${report.verdict}": send it back, or the human abandons ${address}`);
  // What holds it back for the orchestrator, under a yes ahead or for a run that the human keeps, and the act that goes with it.
  const act = gate || human ? undefined : nextAct(tx, address, { now: began });
  if (act?.code === 'not-acknowledged') refuse(act.code, act.text);
  const unread = () => `read its anomalies, then jorch ack ${address}${causesShown(report)}`;
  if (plan && !gate && !report.acknowledged) refuse('not-acknowledged', unread());
  const open = !early && !gate && tx.get("SELECT * FROM gate WHERE session = ? AND state = 'asked'", address);
  const waits = () => `G${open.id} waits for the human in ${address}: ${endsQuestion(tx, open)}`;
  if (open && act?.code === 'gate-open') throw Object.assign(new Refusal(act.code, act.text), { held: act.held });
  if (open) refuse('gate-open', waits());
  // A turn that began is not over because its harness is dead: a closure may have stopped it before the words were written. When
  // nothing is known since the start of a dead harness, there is none, and what it left running goes with its group.
  const gone = !isAlive(session.process) && !holds(session);
  const out = `if interrupted, jorch resume ${address}; if that changes nothing, the human runs jorch abandon ${address}`;
  if (session.turn ?? !gone) refuse('turn-running', `${address} has not ended its turn: try later; ${out}`);
  if (early) return { gate, early };
  const [back, running] = [`jorch ack ${address} --send-back <reason>`, session.background ?? 'unknown'];
  if (!gone && running !== '[]') refuse('in-flight', `${back}: background of ${address}: ${running}`);
  const landed = () => nothingInFlight(session.repo, worktree, trunk);
  // Last: when only this forbids the closure, the session is told to ask for it.
  const needs = !gate && asks;
  const held = needs ? heldBack(tx, address, ready) : undefined;
  // A talk or a framing that is finished has nothing to ask: `quiet`, it is told nothing.
  if (act?.code && !held) {
    const then = act.code === 'closure-needed' && !ready ? `. After a yes: ${out}` : '';
    throw Object.assign(new Refusal(act.code, `${act.text}${then}`), { quiet: ready, why: act.why, held: act.held });
  }
  if (plan) orRefuse('in-flight', back, landed);
  // Their command, which nothing else holds back: the yes ahead closes it once nothing waits for it.
  if (needs && cover?.why?.[0] === 'pending') refuse('pending', `try again later, G${cover.id} closes it then: ${cover.why[1]}`);
  const left = cover?.why ? `. G${cover.id}, the yes given ahead, leaves it out: ${cover.why[1]}` : '';
  // Such a session has nothing to ask: `quiet`, it is told nothing.
  if (needs && (ready || held)) {
    throw Object.assign(new Refusal('closure-needed', `${asking(tx, address, held, ready)}${left}`), { quiet: true });
  }
  // Anomalies still to read are no reason to wake the session, which can do nothing about them.
  if (needs && why?.[0] === 'not-acknowledged' && wrote(tx, session, report.at) === 'machine-only') refuse(...why);
  if (needs) refuse('closure-needed', `wrote: ${who}. Only its closure gate closes it. After a yes: ${out}${left}`);
  const due = gate ? [] : pendingFor(tx, address); // a closure on criteria only: the human is never held back
  if (due.length) refuse('pending', `${back}: ${due.join('; ')}`);
  return { gate, keep: !plan && !tryOr(() => (landed(), true), false) }; // what cannot be told is kept
}

// The way to close a session that can be closed, or whose yes is held back: nothing is asked of it.
function asking(tx, address, held, ready) {
  const again = `jorch gate ask closure --session ${address} --announce`;
  if (held) {
    const why = `the yes of G${held.yes.id} is held back: the human has answered G${held.words.id} in words since`;
    return `${why}. To close: ${ready ? `ask again: ${again}, or ` : ''}the human runs jorch close ${address}`;
  }
  const kept = keptOpen(tx, address);
  if (kept) return `the human keeps ${address} open (G${kept.id}): on their words, ${again}`;
  return `${address} waits for the yes of the human: jorch gate ask closure --all --announce, or the human runs jorch close ${address}`;
}

// The last transaction of a closure and of an abandon.
function end(tx, address, attempt, gate) {
  // A start never reported has used no go of a need.
  tx.run("UPDATE gate SET executed = 0 WHERE id = (SELECT gate FROM session WHERE address = ? AND state = 'launched')", address);
  if (!endSession(tx, address, attempt)) refuse('session-taken', `another call has resumed or ended ${address} meanwhile`);
  tx.run('UPDATE gate SET executed = 1 WHERE id = ?', (!gate?.listed && gate?.id) || null);
}

// What is left of a closed session: removed if its closure has decided so, else kept and named.
function removeRest(registry, address) {
  const { session: { repo }, trunk, worktree } = rowsOf(registry, address);
  if (!worktree) return `${address} is closed`; // it went with its run to another session, or this one never took any over
  const { path, state } = worktree;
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

// The last answer about a former orchestrator, judged or not: an earlier yes does not stand against a later "Keep it open".
const answerOn = (tx, address) => tx.get(`SELECT * FROM gate WHERE type = 'closure' AND target = ? AND decided_at IS NOT NULL
  ORDER BY decided_at DESC, id DESC`, address);

// The former orchestrator is closed by the human, or by the holder on their yes, whoever asked it: it has no right left, so
// neither its turn nor what it runs counts. Returns `closed`, or `gate`, the yes to carry out, or `ahead`, the one given for each
// finished session, when no answer is about this very one. `began`: when the closing did, for the end of that yes.
function checkFormer(tx, actor, address, began) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  if (session.state === 'closed') return { closed: true };
  if (!actor.session) return {}; // the command of the human is the yes
  const gate = answerOn(tx, address);
  const yes = gate?.state === 'decided' && gate.decision === 'close';
  const ahead = yes ? undefined : aheadFor(tx, address, began);
  const again = `jorch gate ask closure --session ${address} --announce, or the human runs jorch close ${address}`;
  if (!yes && !ahead) refuse('closure-needed', `the human has not agreed to close ${address}: ${again}`);
  const relief = tx.get("SELECT at FROM handover WHERE outgoing = ? AND state = 'transferred'", address);
  if (ahead && !relief) refuse('closure-needed', `${address} has left no note, so G${ahead.id} does not cover it: ${again}`);
  // For that one, since the note: what the human wrote after it is in none, and its reader does not know it.
  const [since, at] = ahead ? ['its note', relief.at] : ['the yes', gate.decided_at];
  const who = wrote(tx, session, at);
  if (who !== 'machine-only') refuse('closure-needed', `wrote in ${address} after ${since}: ${who}. Ask again: ${again}`);
  return { gate, ahead };
}

async function closeFormer(registry, actor, { address, attempt }) {
  const began = Date.now();
  checkFormer(registry, actor, address, began);
  await stop(registry, { address, attempt });
  registry.write(actor, 'close', (tx, event) => {
    const { closed, gate, ahead } = checkFormer(tx, actor, (event.object = address), began);
    if (ahead) event.detail = { ahead: ahead.id };
    if (!closed) end(tx, address, attempt, gate);
  });
  await archiveClosed(registry, address);
  return [`${address} is closed: its conversation is kept`, ...await costLine(registry, address)].join('\n'); // it owns no worktree
}

// What the holder has to do of a former orchestrator. The yes given ahead comes before a gate still open.
export function orderFor(tx, address) {
  const open = tx.get("SELECT * FROM gate WHERE type = 'closure' AND target = ? AND state = 'asked'", address);
  const does = open?.asks ? 'asks the human about it' : 'announces its closure';
  const there = open && `G${open.id} ${does} already: ask nothing more`;
  try {
    const { closed, gate, ahead } = checkFormer(tx, { session: 'S0' }, address, Date.now());
    if (closed) return 'it is closed, nothing to do';
    if (!ahead && there) return there;
    const yes = ahead ? `G${ahead.id}, the yes given ahead` : `G${gate.id}, the yes of the human`;
    return `close it, on ${yes}: jorch close ${address}. Then say so in one line`;
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const last = answerOn(tx, address);
    if (there && !(last?.id > open.id)) return there;
    if (last?.state === 'decided' && !last.decision) return `the human chose to keep it open (G${last.id}): ask nothing more`;
    return `announce its closure. Why: ${error.message}`;
  }
}

// For the session that has taken the role over, the end of what it reads: one line for each former holder still open. Those to close
// come first: the yes ahead may end.
export function formers(tx, { incoming }) {
  if (holderOf(tx) !== incoming) return [];
  const closes = (line) => line.includes(': close it, ');
  return tx.all("SELECT address FROM session WHERE type = 'orchestrator' AND state = 'relieved' ORDER BY rowid")
    .map(({ address }) => `former orchestrator ${address}: ${orderFor(tx, address)}`)
    .sort((one, other) => closes(other) - closes(one));
}

// By the orchestrator, when the run is over or the human agrees. Nobody can write any more when the conditions are read again.
export async function close([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  checkOrchestrator(registry, actor); // once is enough: replaced after this, its attempt number is old, and `write` refuses it
  const { session } = rowsOf(registry, address, true);
  const former = session.type === 'orchestrator' && ['relieved', 'closed'].includes(session.state);
  if (former) return closeFormer(registry, actor, session);
  rowsOf(registry, address); // the orchestrator that holds the job, or is to take it, has nothing to close
  const began = Date.now();
  try {
    checkClosure(registry, address, !actor.session, began);
    await stop(registry, session);
    registry.write(actor, 'close', (tx, event) => {
      const { closed, gate, early, keep } = checkClosure(tx, (event.object = address), !actor.session, began);
      if (closed) return;
      if (gate?.ahead) event.detail = { ahead: gate.ahead };
      if (early) withdrawGo(tx, rowsOf(tx, address).plan, `the human has closed ${address} before its plan was done`);
      else if (!keep) tx.run("UPDATE worktree SET state = 'removing' WHERE session = ?", address);
      end(tx, address, session.attempt, gate);
    });
  } catch (error) {
    const tell = (tx) => tellClosure(tx, address, error.why ?? error.message);
    if (error.code === 'closure-needed' && !error.quiet) registry.write(TOOL, 'closure-needed', tell);
    if (error.held !== undefined) holdBack(registry, address, error.held);
    throw error;
  }
  await archiveClosed(registry, address);
  // The closure ends the notice of the report, which may have been filed since anybody read the former one.
  const report = currentReport(registry, address); // none after a start that failed
  const said = [removeRest(registry, address), ...(report ? declared(report) : [])];
  return [...said, ...await costLine(registry, address)].join('\n'); // last: whatever it meets, the closure is over
}

function alreadyClosed(tx, address) {
  const heir = heirOf(tx, address);
  refuse('session-closed', `${address} is already closed${heir === address ? '' : `: look at ${heir} for its run`}`);
}

// By the human, or by the orchestrator when the arbitration gate of this very session says so, and what becomes of the plan.
export async function abandon([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  // Before the rights: a command run again after it was done must not send its caller to the human.
  if (rowsOf(registry, address).session.state === 'closed') alreadyClosed(registry, address);
  const gate = pendingArbitration(registry, address);
  const begin = (tx, event) => {
    checkOrchestrator(tx, actor);
    const { session, plan } = rowsOf(tx, (event.object = address));
    if (session.state === 'closed') alreadyClosed(tx, address);
    // Its worktree is being made, or removed after a failed start: no window has claimed it.
    const by = session.state === 'launched' && !session.process && holds(session) && JSON.parse(session.holder).pid;
    if (by) refuse('in-progress', `process ${by} makes or removes the worktree of ${address}: try later, or stop it if it hangs`);
    if (plan && actor.session) checkNewerGo(tx, plan, gate); // the human who abandons takes it back with the rest
    if (plan) withdrawGo(tx, plan, `${address}, which runs plan ${plan.ref}, is abandoned`);
    if (gate?.decision === 'abandon') tx.run("UPDATE plan SET state = 'abandoned' WHERE id = ? AND state <> 'done'", plan.id);
    return takeRights(tx, address);
  };
  const attempt = registry.write(actor, gate?.decision ?? 'abandon', begin, { gate: gate?.id ?? null });
  await stop(registry, { address, attempt });
  registry.write(TOOL, 'abandoned', (tx, event) => end(tx, (event.object = address), attempt, gate));
  await archiveClosed(registry, address);
  await settle(registry); // its handover, if one was open: the session that was to relieve it goes too
  return [removeRest(registry, address), ...await costLine(registry, address)].join('\n');
}

// Of an orchestrator, only the one that holds the role is resumed. The role goes on under a new attempt number.
function resumeMain(tx, session, place) {
  const { address } = session;
  const holder = holderOf(tx);
  if (holder !== address) {
    const relieved = wasRelieved(tx, address);
    const [code, what] = relieved ? ['relieved', 'has been relieved'] : ['not-orchestrator', 'is not the orchestrator'];
    const next = holder ? `if it is gone, jorch resume ${holder}` : restartCommand(session);
    refuse(code, `${address} ${what}, and ${holder ?? 'nobody'} holds the job now: ${next}`);
  }
  const prompt = `You are session ${address} of jorch, named ${session.name}, resumed: ${leads(place)}
${RESUMED}\n${noteFor(tx, address)}You only read this checkout, you never write in it.
Load the session sheet jorch:orchestrate with the Skill tool, then go on from there.`;
  return { address, prompt };
}

// For the human who names no session: the holder of the job, when it is there, is only shown.
function running(tx) {
  const address = holderOf(tx);
  const session = address && tx.get('SELECT * FROM session WHERE address = ?', address);
  if (!session || ['interrupted', 'failed-start'].includes(observedState(tx, session))) return undefined;
  return { text: `${address} runs already. See its window with: jorch show ${address}`, show: address };
}

function noHolder(tx) {
  const last = tx.get('SELECT session.* FROM lease JOIN session ON address = session ORDER BY id DESC');
  const command = last ? restartCommand(last) : 'jorch start <repository> --permission-mode <mode>';
  refuse('not-orchestrator', `nobody holds the job: ${command}`);
}

// Without a session, or with `S0`, the holder of the job, never the most recent orchestrator.
export async function resume([named]) {
  const [registry, actor] = [openRegistry(), caller()];
  checkOrchestrator(registry, actor);
  if (named && named !== 'S0') return goOn(registry, actor, named);
  // Before the checks of a resume, which a session that is there does not need. A session is refused as with the address.
  const there = () => !actor.session && running(registry);
  try {
    return there() || await goOn(registry, actor, holderOf(registry) ?? noHolder(registry));
  } catch (error) {
    // Somebody else has brought it back, or replaced it, since it was looked at.
    const found = ['not-interrupted', 'not-orchestrator', 'relieved'].includes(error.code) && there();
    if (found) return found;
    throw error;
  }
}

// A start that fails changes nothing: the session is interrupted again. Once its plan is done, no attempt is counted.
async function goOn(registry, actor, address) {
  const { session: { repo, type, permission_mode: mode, key_file: keyFile }, repo: home } = rowsOf(registry, address, true);
  const main = type === 'orchestrator';
  if (main && actor.session) refuse('human-only', `the human brings it back, in a terminal: jorch resume ${address}`);
  checkFolder(home, type); // before its approval, and before a start that fails, which spends an attempt: its worktree cannot be used
  preflight(repo, mode, keyFile);
  await settle(registry);
  const start = startHarness(registry, actor, 'resume', (tx) => {
    const { session, repo: place, plan, worktree } = rowsOf(tx, address, true);
    const resumed = main ? resumeMain(tx, session, place) : checkJob(tx, address);
    const end = main ? restartCommand(session) : `jorch abandon ${address}`;
    const stuck = `it runs, is being started, or is over. If it is stuck, the human ends it: ${end}`;
    if (observedState(tx, session) !== 'interrupted') refuse('not-interrupted', `${address} is "${session.state}": ${stuck}`);
    const open = tx.get("SELECT * FROM handover WHERE outgoing = ? AND state = 'open'", address);
    const until = open && `${open.incoming} takes its job over, or this is given up at ${new Date(open.deadline).toISOString()}`;
    if (open) refuse('handing-over', `the relief of ${address} goes on without it: ${until}`);
    if (resumed) return resumed;
    if (!plan) return { address, prompt: ownPrompt(session, place, worktree.path, 'resumed') };
    const { id, ref, state, revision, attempts, ceiling } = plan;
    if (!['running', 'done'].includes(state)) refuse('no-go', `plan ${ref} is "${state}": nothing goes on without a go`);
    if (state === 'running' && attempts >= ceiling) refuse('ceiling', `plan ${ref} has used the ${ceiling} attempts of its go`);
    tx.run("UPDATE plan SET attempts = attempts + 1 WHERE id = ? AND state = 'running'", id);
    const prompt = `You are session ${address} of jorch, resumed. You run the plan ${ref} (revision ${revision}).\n${RESUMED}
${noteFor(tx, address)}Load the session sheet jorch:run with the Skill tool, then go on from there.`;
    return { address, prompt };
  }, { session: address });
  const { session, look, failure } = await start.catch((error) => {
    // A refused start writes nothing: the go is withdrawn apart, unless the human has given it again since.
    const spent = (tx, { plan }) => plan.attempts >= plan.ceiling && withdrawGo(tx, plan, error.message, 0);
    if (error.code === 'ceiling') registry.write(TOOL, 'ceiling', (tx, event) => spent(tx, rowsOf(tx, (event.object = address))));
    throw error;
  });
  const now = rowsOf(registry, address, true).session;
  if (failure && (now.attempt !== session.attempt || now.state === 'closed' || now.holder)) throw failure; // else it runs
  return { text: `${address} goes on. See it with: ${look}`, show: address };
}

// By the human: the same address, conversation and worktree. Its run, if it had one, stays over.
export async function reopen([address]) {
  const [registry, actor] = [openRegistry(), caller()];
  checkJob(registry, address);
  const { session: { repo, permission_mode: mode, key_file: keyFile }, repo: home } = rowsOf(registry, address);
  checkFolder(home);
  preflight(repo, mode, keyFile);
  removeRest(registry, address); // a removal that was stopped left only a part of the worktree
  const { look } = await startOrRelease(registry, actor, 'reopen', (tx) => {
    const { session, repo: place, worktree: { path, branch } } = rowsOf(tx, address);
    if (session.state !== 'closed') refuse('not-closed', `${address} is "${session.state}": only a closed session is reopened`);
    const other = session.holder !== identity() && isAlive(session.holder); // not the removal that this call has just made
    if (other) refuse('in-progress', `the worktree of ${address} is being removed: try again later`);
    const undo = `git worktree remove -f -f ${shellQuote(path)}`;
    if (isMaking(repo, path)) refuse('in-progress', `git still makes it: try later, or if none runs, ${undo}`);
    // What is there stays, should this start fail; what is missing is made again, from what was landed.
    const kept = existsSync(path) ? 'all' : commitOf(repo, `refs/heads/${branch}`) ? 'branch' : null;
    const landed = `SELECT "merge" AS it FROM integration WHERE session = ? AND state = 'integrated' ORDER BY id DESC`;
    const sql = 'UPDATE worktree SET state = ?, base = ifnull(?, base) WHERE session = ?';
    // A branch that is kept may lack that merge: what others landed before it would then be forgotten by the next one.
    tx.run(sql, kept === 'all' ? 'owned' : 'wanted', (!kept && tx.get(landed, address)?.it) || null, address);
    // Nothing said before counts: neither the report, nor a closure or an arbitration that was not carried out.
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', address);
    tx.run("UPDATE gate SET executed = 1 WHERE session = ? AND state = 'decided' AND decision IS NOT NULL", address);
    tx.run("UPDATE session SET state = 'launched', gate = NULL, cost = NULL, kept = ? WHERE address = ?", kept, address);
    return { address, prompt: ownPrompt(session, place, path, 'reopened') };
  }, { session: address });
  return { text: `${address} is reopened. See it with: ${look}`, show: address };
}

export function show([address]) {
  const registry = openRegistry();
  const wanted = address === 'S0' ? holderOf(registry) ?? address : address; // `S0` is whoever holds the job
  const session = registry.get("SELECT * FROM session WHERE address = ? AND state <> 'closed'", wanted);
  const closed = () => registry.get("SELECT 1 FROM session WHERE address = ? AND state = 'closed'", wanted);
  const next = () => (closed() ? `it is closed, and its conversation is read with: jorch read ${wanted}` : 'jorch status');
  attach(registry, session ?? refuse('unknown-session', `there is no open session ${address}: ${next()}`));
}
