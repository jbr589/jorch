// How a run ends (closure, abandon) or goes on (resume), and what stands in the way: one verb each, which bears being run again.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  HOLDS_LEASE, Refusal, loadAdapters, oneLine, orRefuse, refuse, restartCommand, resumeCommand, shellQuote, shownJson, shownLines,
  tryOr,
} from './config.mjs';
import { costLine } from './cost.mjs';
import { closureChosen, closureSaid, keptOpen, reportOf, yesOf } from './decide.mjs';
import { aheadFor, aheadOf, checkNewerGo, pendingArbitration, planOf, withdrawGo } from './gates.mjs';
import { commitOf, inFlight, isMaking, nothingInFlight, removeWorktree } from './git.mjs';
import { settle } from './handover.mjs';
import { heavyLine, heavyState } from './heavy.mjs';
import { asks, holds, identity, isAlive, takeRights, turnRuns } from './hold.mjs';
import { inForce } from './instruction.mjs';
import {
  RESUMED, archiveClosed, endSession, leads, looked, observedState, ownPrompt, releaseFailed, startHarness, startOrRelease, transcriptOf,
} from './launch.mjs';
import { CLOSES, observe } from './pending.mjs';
import { estimateText, levelOf, planAt, readyPlans } from './plan.mjs';
import { standing } from './push.mjs';
import { LINE, TOOL, caller, checkOrchestrator, notify, openRegistry } from './registry.mjs';
import { checkFolder, isOpen, labelOf, lacks, refOf } from './repo.mjs';
import { currentReport, declared } from './report.mjs';
import { openRequests, pendingFor } from './request.mjs';
import { holders, liveRuns, queued, shares, slotsOf, waits } from './slots.mjs';

const { contextSize, dialogWaits, preflight, show: attach, stop, whoWrote } = await loadAdapters();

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
function rowsOf(tx, address, main = false) {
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

// What makes a talk or a framing closable, on a yes of the human alone, without a word from it: null, else [code, reason].
export function closable(tx, address) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  if (!session) return ['unknown-session', `there is no session ${address}`];
  if (!['talk', 'framing'].includes(session.type)) return ['not-a-talk', `${address} is not a talk or a framing`];
  if (session.state === 'closed') return ['session-closed', `${address} is closed`];
  const report = reportOf(tx, address);
  if (session.state !== 'reported' || !report) return ['not-reported', `${address} has no current report`];
  if (report.verdict !== 'done') return ['not-done', `${address} reports ${report.verdict}`];
  if (!report.acknowledged) return ['not-acknowledged', `read the anomalies of ${address}, then jorch ack ${address}`];
  const gone = !isAlive(session.process) && !holds(session);
  if (session.turn ?? !gone) return ['turn-running', `${address} has not ended its turn`];
  const running = session.background ?? 'unknown';
  if (!gone && running !== '[]') return ['in-flight', `background of ${address}: ${running}`];
  const open = tx.get("SELECT id FROM gate WHERE session = ? AND state = 'asked'", address);
  if (open) return ['gate-open', `G${open.id} waits for the human in ${address}`];
  const who = wrote(tx, session, report.at);
  return who === 'machine-only' ? null : ['closure-needed', `wrote in ${address} since its report: ${who}`];
}

// Their yes to the own question of a session, as long as it stands against `said`, an answer about it: its row, or undefined.
function ownAgainst(tx, address, said) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  const last = tx.get("SELECT * FROM gate WHERE session = ? AND type = 'closure' ORDER BY id DESC", address);
  if (said && said.session !== address) return undefined; // given about several, in another window: it is the last word
  const stands = last?.decision === 'close' && !last.executed && wrote(tx, session, last.decided_at) === 'machine-only';
  return stands ? last : undefined;
}

export const ownYes = (tx, address) => ownAgainst(tx, address, closureSaid(tx, address));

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
// be about several sessions, or, for one that can be closed, given ahead, or their command itself: `human` says that the call is
// theirs. `began`: when the closing did, for the end of a yes ahead.
function checkClosure(tx, address, human = false, began = Date.now()) {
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
  const ahead = ready && !yes ? aheadFor(tx, address, began)?.id : undefined;
  const gate = ownYes(tx, address) ?? (yes || ahead ? { listed: true, ahead } : theirs);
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
  const held = needs ? heldBack(tx, address, ready) : undefined;
  // Such a session has nothing to ask: `quiet`, it is told nothing.
  if (needs && (ready || held)) throw Object.assign(new Refusal('closure-needed', asking(tx, address, held, ready)), { quiet: true });
  // Anomalies still to read are no reason to wake the session, which can do nothing about them.
  if (needs && why?.[0] === 'not-acknowledged' && wrote(tx, session, report.at) === 'machine-only') refuse(...why);
  if (needs) refuse('closure-needed', `wrote: ${who}. Only its closure gate closes it. After a yes: ${out}`);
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
function orderFor(tx, address) {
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
    const told = "SELECT 1 FROM notice WHERE kind = 'closure-needed' AND object = ? AND handled = 0";
    const next = 'jorch gate ask closure, then ask the human what it prints, unchanged, with the question tool';
    const tell = (tx) => void (tx.get(told, address) ?? notify(tx, address, 'closure-needed', address, error.message, next));
    if (error.code === 'closure-needed' && !error.quiet) registry.write(TOOL, 'closure-needed', tell);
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
    tx.run(sql, kept === 'all' ? 'owned' : 'wanted', tx.get(landed, address)?.it ?? null, address);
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

// A refusal is what the status says of the closure; anything else is a defect.
const closureOf = (registry, address) => Promise.try(checkClosure, registry, address).then(() => `jorch close ${address}`,
  (error) => (error instanceof Refusal ? `refused: ${error.code}: ${error.message}` : Promise.reject(error)));

const orchestratorGone = (row, command) =>
  ({ kind: 'orchestrator', about: row.address, text: `the orchestrator is gone: ${command(row)}`, since: null, closes: null });

// What is asked for the work of a plan, which its next start gives, and its estimate; null as well when its text cannot be read.
const askedOf = (tx, plan) => tryOr(() => {
  const text = planAt(plan.repo, plan.revision);
  const { tier, effort } = levelOf(tx, plan, text);
  return { tier, effort, estimate: text.estimate };
}, { tier: null, effort: null, estimate: null });
// When the run of a session was launched, by the log since it is only shown: the first of its sessions, when it was handed over.
const launchedAt = (tx, address) =>
  tx.get(`SELECT min(at) AS at FROM event WHERE act = 'launch' AND object IN (${LINE})`, address).at;

// One session of the status. What it has for the human is added to `human`.
async function facts(registry, row, human) {
  const { address, name, type, state, repo, turn, background } = row;
  const session = looked(registry, row, dialogWaits);
  const observed = observedState(registry, session);
  const dialog = observed === 'waiting' && asks(session) && JSON.parse(row.dialog);
  if (dialog) human.push({ kind: 'dialog', about: address, text: `${dialog.tool} waits for your answer`, since: dialog.since, closes: null });
  const oldest = "SELECT min(asked_at) AS at FROM gate WHERE session = ? AND state = 'asked' AND asks > 0";
  const gated = () => registry.get(oldest, address).at;
  const since = dialog.since ?? (observed === 'waiting' ? gated() : null);
  const idle = session.alive && ['active', 'reported'].includes(state) && !turnRuns(session, Date.now());
  const payer = row.key_file ? 'key' : 'claude'; // never the path here
  const context = contextSize(transcriptOf(registry, row)); // read here each time, and kept nowhere
  const open = registry.get("SELECT outgoing AS relieves FROM handover WHERE incoming = ? AND state = 'open'", address);
  const { label } = registry.get('SELECT label FROM repo WHERE path = ?', repo);
  const noWait = idle && !isAlive(row.listener);
  const found = { address, name, type, repo: label, state, observed, since, noWait, payer, context, ...open };
  // Not the one that is being relieved, whose job goes on, nor the one that relieves it: neither has a lease that is `active`.
  const leads = type === 'orchestrator' && registry.get("SELECT 1 FROM lease WHERE session = ? AND state = 'active'", address);
  const command = leads && { interrupted: resumeCommand, 'failed-start': restartCommand }[observed];
  if (command) human.push(orchestratorGone(row, command));
  if (state === 'relieved') {
    const by = registry.get("SELECT incoming FROM handover WHERE outgoing = ? AND state = 'transferred'", address)?.incoming;
    return { ...found, relievedBy: by ?? null, closure: `jorch close ${address}`, next: orderFor(registry, address) };
  }
  if (type === 'orchestrator') return found;
  const { trunk, plan, worktree } = rowsOf(registry, address);
  const said = plan && { plan: plan.ref, state: plan.state, attempts: plan.attempts, ceiling: plan.ceiling };
  const run = plan ? { ...said, since: launchedAt(registry, address), ...askedOf(registry, plan) } : null;
  const interactive = { human: 'yes', 'machine-only': 'no' }[wrote(registry, row)] ?? 'unknown';
  const { files, commits } = tryOr(() => inFlight(repo, worktree, trunk), {}); // git may not know
  const [tasks, changed, ahead] = [JSON.parse(background), files, commits].map((list) => list?.length ?? null);
  const last = { turn: row.failed ? 'failed' : ['over', 'running'][turn] ?? null, lastSign: row.turn_at };
  const flight = { ...last, background: tasks, files: changed, commits: ahead };
  // The answers that start no act, and the yes to deliver: for the session that holds a run, those of the ones that held it before too.
  const sql = `SELECT id AS gate, type, iif(type = 'arbitration', subject, NULL) AS subject, answer FROM gate
    WHERE session IN (${run ? LINE : '?1'}) AND state = 'decided' AND source = 'question' AND (decision IS NULL OR decision = 'deliver')
    AND answer IS NOT NULL ORDER BY decided_at, id`;
  const decided = registry.all(sql, address).map((one) => ({ ...one, answer: one.answer.replace(/ \(Recommended\)$/, '') }));
  return { ...found, run, interactive, ...flight, decided, closure: await closureOf(registry, address) };
}

const when = (since) => (since ? ` since ${new Date(since).toISOString()}` : '');
const estimated = ({ estimate }) => (estimate === null ? '' : ` (estimate: ${estimateText(estimate)})`);
// `several`: there is more than one repository, so the one of the session is given.
function shown({ address, name, type, repo, state, observed, since, noWait, payer, run, ...it }, several, orders) {
  const held = it.relievedBy ? `${state} by ${it.relievedBy}` : state;
  const marks = [held, it.relieves && `relieves ${it.relieves}`, observed && `${observed}${when(since)}`, noWait && 'no wait'];
  const said = [...marks, payer === 'key' && 'paid by a key'].filter(Boolean).join(', ');
  const kind = type === 'orchestrator' ? '' : `${type} `;
  const head = `${address} ${kind}${name}${several ? ` (${repo})` : ''}: ${said}`;
  const context = `  context: ${it.context ?? 'unknown'}`;
  const next = orders && it.next ? [`  next, for the orchestrator: ${it.next}`] : [];
  if (type === 'orchestrator') return [head, context, ...(it.closure ? [`  closure: ${it.closure}`] : []), ...next];
  const ago = run?.since ? `, launched ${Math.round((Date.now() - run.since) / 60_000)} min ago` : '';
  const plan = run ? `; plan ${run.plan}: ${run.state}, ${run.attempts} of ${run.ceiling} attempts${ago}${estimated(run)}` : '';
  const [turn, tasks, files, commits] = [it.turn, it.background, it.files, it.commits].map((value) => value ?? 'unknown');
  const sign = it.turn === 'running' ? '' : when(it.lastSign);
  const flight = `  in flight: turn ${turn}${sign}, background ${tasks}, files ${files}, commits ${commits}`;
  // A subject is a text of a session: on one line, so that no part of it passes for a line of the status.
  const answers = it.decided.map(({ gate, type, subject, answer }) =>
    `G${gate} ${(subject ?? type).replace(/\s+/g, ' ')} ${JSON.stringify(answer)}`);
  const decided = answers.length ? [`  decided there: ${answers.join('; ')}`] : [];
  return [head, `${context}${plan}; interactive: ${it.interactive}`, flight, ...decided, `  closure: ${it.closure}`];
}

// A plan of the queue: its command once it can start, else why it waits, and the live runs whose files it shares.
function queuedPlan(registry, plan, seen) {
  const wait = waits(registry, plan, registry.dir, true, seen);
  const ref = refOf(registry, plan);
  return { name: ref, ...askedOf(registry, plan), next: wait ? null : `jorch launch ${ref}`, waits: wait, shares: shares(registry, plan) };
}
function planLine({ name, estimate, next, waits: wait, shares: shared }) {
  const files = shared.map(({ session, plan, files: list, more }) =>
    `; shares files with ${session} (${plan}): ${list.join(', ')}${more ? ` and ${more} more` : ''}`);
  return `plan ${name}${estimated({ estimate })} has its go and waits: ${next ?? wait.reason.replace(/\s*\n\s*/g, ' ')}${files.join('')}`;
}

const requestLine = ({ id, type, from, to, at, overdue }) =>
  `request Q${id} (${type}) from ${from} to ${to}: open${when(at)}${overdue ? ', overdue' : ''}`;

function instructionLine(tx, { id, blocks, scope, targets, ends, words }) {
  const name = scope === 'repo' && labelOf(tx, targets[0]);
  const end = ends ? `, ends ${new Date(ends).toISOString()}` : '';
  return `instruction I${id} (blocks ${blocks}, scope ${scope}${name ? ` ${name}` : ''}${end}): ${JSON.stringify(words)}`;
}

const aheadLine = ({ gate, ends }) => `yes given ahead G${gate}: each finished talk, framing and former orchestrator may be \
closed without a question, \
until ${ends ? new Date(ends).toISOString() : 'you take it back'}: jorch gate withdraw G${gate} takes it back`;

// The same facts as text and as JSON (docs/registry.md), for the sessions that are open or closed with a removal to finish.
// `orders` false: the text leaves out what to do of the former orchestrators, which `takeover` says by itself.
export async function status(words, { json, orders = true } = {}) {
  const registry = openRegistry();
  const problems = [...await settle(registry), ...await releaseFailed(registry)];
  observe(registry); // before the reading, which shows what is due now
  const human = registry.all(`SELECT 'gate' AS kind, session AS about, asked_at AS since,
    'G' || id || ' (' || type || iif(tool_use IS NULL, ') waits for your answer', ') is answered, not counted yet') AS text, NULL AS closes
    FROM gate WHERE state = 'asked' AND asks > 0
    UNION ALL SELECT 'notice', object, at, 'notice ' || id || ': ' || text, ${CLOSES} FROM notice
    WHERE handled = 0 AND (recipient = 'H' OR kind = 'turn-failed')`);
  const lost = registry.get(`SELECT session.* FROM lease JOIN session ON address = session WHERE lease.state = 'closed'
    AND id = (SELECT max(id) FROM lease) AND EXISTS (SELECT 1 FROM session WHERE state <> 'closed')`);
  if (lost) human.push(orchestratorGone(lost, restartCommand));
  const rows = registry.all(`SELECT session.*, EXISTS (SELECT 1 FROM notice WHERE kind = 'turn-failed' AND object = address
    AND handled = 0) AS failed FROM session LEFT JOIN worktree ON session = address
    WHERE session.state <> 'closed' OR worktree.state = 'removing'
    ORDER BY session.state = 'relieved', session.rowid`); // whoever has no job any more comes last
  const sessions = await Promise.all(rows.map((row) => facts(registry, row, human)));
  const repos = registry.all('SELECT * FROM repo ORDER BY label').map((row) => {
    const [text] = isOpen(registry, row.path) ? lacks(row, false) : [];
    if (text) human.push({ kind: 'repository', about: row.label, text, since: null, closes: null });
    return { name: row.label, path: row.path, trunk: row.trunk, lacks: lacks(row) };
  });
  const pushes = standing(registry); // read in git and in the state folder: no call to the network
  human.push(...pushes.human);
  human.sort((one, other) => (one.since ?? Infinity) - (other.since ?? Infinity)); // the oldest first
  // A launch killed between the release of a failed start and its own reservation leaves a plan that nothing else names.
  const seen = new Map();
  const plans = queued(registry).map((plan) => queuedPlan(registry, plan, seen));
  const live = liveRuns(registry);
  const slots = { used: live.length, total: null };
  try {
    slots.total = slotsOf(registry.dir);
  } catch (error) {
    human.unshift({ kind: 'setting', about: 'config.json', text: error.message, since: null, closes: null });
  }
  let heavy = null;
  try {
    heavy = heavyState(registry.dir);
  } catch (error) {
    problems.push(`the heavy works cannot be shown, ${join(registry.dir, 'heavy.db')}: ${oneLine(error.message)}`);
  }
  const requests = openRequests(registry);
  const instructions = inForce(registry).map(({ id, words, scope, targets, blocks, ends }) =>
    ({ id, words, scope, targets: JSON.parse(targets), blocks, ends }));
  const yes = aheadOf(registry);
  const ahead = yes ? { gate: yes.id, ends: yes.subject ? Date.parse(yes.subject) : null } : null;
  // Proposed, and left to the human: it waits for nobody, so it has a line of its own.
  const announced = registry.all("SELECT * FROM gate WHERE state = 'asked' AND asks = 0 ORDER BY id")
    .map(({ id, type, plan, session, target }) => ({ gate: id, plan: plan ? planOf(registry, plan).ref : null, session,
      closes: type === 'closure' ? target.split(' ').filter((it) => rows.some((row) => row.address === it)) : null }));
  const ready = registry.all('SELECT * FROM repo ORDER BY label').flatMap((row) =>
    readyPlans(registry, row).map(({ id, file }) => ({ name: refOf(registry, { repo: row.path, name: id }), file })));
  if (json) return shownJson({ human, repos, sessions, plans, requests, instructions, problems, slots, heavy, ahead, announced, ready });
  const taken = live.length ? `, held by ${holders(registry, live)}` : '';
  const count = live.length || plans.length ? [`slots: ${slots.used} of ${slots.total ?? 'unknown'}${taken}`] : [];
  // Cleaned as a whole, whatever part a text comes from.
  return shownLines([
    ...human.map(({ about, text, since, closes }) =>
      `waits for you, ${about}: ${text.split('\n')[0]}${when(since)}${closes ? `, ${closes}` : ''}`),
    ...sessions.flatMap((one) => shown(one, repos.length > 1, orders)), ...(ahead ? [aheadLine(ahead)] : []),
    ...instructions.map((one) => instructionLine(registry, one)),
    ...requests.map(requestLine), ...count, ...plans.map(planLine), ...(heavy?.works.length ? [heavyLine(heavy)] : []),
    ...announced.map(({ gate, plan, closes }) =>
      `announced, still open: G${gate} ${plan ?? (closes ? `(to close ${closes.join(', ')})` : '(a need)')}`),
    ...ready.map(({ name, file }) => `ready, no go: ${name} (${file})`), ...pushes.lines, ...problems,
  ].join('\n') || 'no session is open');
}
