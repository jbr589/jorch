// Whether a session is finished: who wrote in it, whether it can be closed, whether the yes given ahead covers it, and the yes of the
// human to its own question.
import { loadAdapters } from './config.mjs';
import { causesShown, closureSaid, keptOpen, reportOf } from './decide.mjs';
import { aheadOf, keptFromAhead } from './gates.mjs';
import { endsQuestion } from './gates-texts.mjs';
import { nothingInFlight } from './git.mjs';
import { holds, isAlive } from './hold.mjs';
import { TOOL, notify } from './registry.mjs';
import { openQuestions, pendingFor } from './request.mjs';

const { whoWrote } = await loadAdapters();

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

// The words of the human since the report of a talk or a framing, or since its closure was answered, send it back to work.
export function goOn(tx, { session }) {
  const sql = `SELECT session.*, report.at AS since FROM session JOIN report ON report.session = address AND stale = 0
    WHERE address = ? AND state = 'reported'`;
  const own = tx.get(sql, session);
  const closure = "SELECT max(decided_at) AS at FROM gate WHERE session = ? AND type = 'closure'";
  if (!own || wrote(tx, own, Math.max(own.since, tx.get(closure, session).at)) !== 'human') return;
  tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'report' AND object = ?", session);
  tx.run("UPDATE session SET state = 'active' WHERE address = ?", session);
}

const isGone = (session) => !isAlive(session.process) && !holds(session);

const openGate = (tx, address) => {
  const open = tx.get("SELECT * FROM gate WHERE session = ? AND state = 'asked'", address);
  return open && ['gate-open', `G${open.id} waits for the human in ${address}: ${endsQuestion(tx, open)}`, 'gate'];
};
const liveState = (tx, address) =>
  tx.get('SELECT state FROM run JOIN plan ON plan.id = plan WHERE session = ? AND live = 1', address)?.state;

// What makes a session not ready to be read for words: null, else [code, reason, obstacle]. `inside`: asked for its window, where
// its turn may still run and nothing is acknowledged yet.
function unready(tx, session, inside) {
  const { address } = session;
  const report = reportOf(tx, address);
  if (session.state !== 'reported' || !report) return ['not-reported', `${address} has no current report`];
  if (report.verdict !== 'done') return ['not-done', `${address} reports ${report.verdict}`];
  if (!inside && !report.acknowledged) {
    const then = `jorch ack ${address}${causesShown(report)}`;
    return ['not-acknowledged', `read the anomalies of ${address}, then ${then}`, 'anomaly'];
  }
  const gone = isGone(session);
  if (!inside && (session.turn ?? !gone)) return ['turn-running', `${address} has not ended its turn`, 'busy'];
  const running = session.background ?? 'unknown';
  if (!inside && !gone && running !== '[]') return ['in-flight', `background of ${address}: ${running}`, 'busy'];
  return openGate(tx, address) || null;
}

// Words since its report, or nobody can tell.
function written(tx, session) {
  const who = wrote(tx, session, reportOf(tx, session.address).at);
  return who === 'machine-only' ? null : ['closure-needed', `wrote in ${session.address} since its report: ${who}`, 'wrote'];
}

// What makes a session not finished, whoever agrees to close it: null, else why, as `unready` gives it.
const unfinished = (tx, session) => unready(tx, session, false) ?? written(tx, session);

// What makes a talk or a framing closable, on a yes of the human alone, without a word from it: null, else [code, reason].
export function closable(tx, address) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  if (!session) return ['unknown-session', `there is no session ${address}`];
  if (!['talk', 'framing'].includes(session.type)) return ['not-a-talk', `${address} is not a talk or a framing`];
  if (session.state === 'closed') return ['session-closed', `${address} is closed`];
  return unfinished(tx, session);
}

// A live run in which nobody has written, and that nobody keeps, closes on criteria: what only the yes asks is nothing to it.
export const onCriteria = (tx, session, live, kept) => Boolean(live) && !kept && wrote(tx, session) === 'machine-only';

// What of its work is not on the trunk: null, else as `unready` gives it.
function offTrunk(tx, { address, repo }) {
  try {
    const { trunk } = tx.get('SELECT trunk FROM repo WHERE path = ?', repo);
    nothingInFlight(repo, tx.get('SELECT * FROM worktree WHERE session = ?', address), trunk);
    return null;
  } catch (error) {
    return ['in-flight', error.message, 'trunk']; // what git cannot tell is not on the trunk
  }
}

// The first thing that leaves a session out, in the order of the plan of the next act: null, else [code, reason, obstacle].
function leftBy(tx, session, inside) {
  const { address, type } = session;
  const report = reportOf(tx, address);
  const live = liveState(tx, address);
  if (report?.verdict === 'done' && live && live !== 'done') return ['not-done', `its plan is "${live}"`];
  const early = unready(tx, session, inside);
  // A question to the human comes before what the turn or the background holds back.
  if (early) return (early[2] === 'busy' && openGate(tx, address)) || early;
  const kept = keptFromAhead(tx, address);
  const keeps = () => {
    if (!kept) return null;
    const chosen = type === 'run' ? undefined : keptOpen(tx, address);
    // Of a talk or a framing that has reported again, or that they answered in words, only that their last answer is no yes is sure.
    const other = type === 'run' ? `the human keeps it open (G${kept.id})` : `the last answer about it, G${kept.id}, is no yes`;
    const by = chosen ? `the human keeps ${address} open (G${chosen.id})` : other;
    return ['closure-needed', by, 'kept'];
  };
  const words = () => written(tx, session);
  const trunk = () => offTrunk(tx, session);
  // A live run is never closed with work off the trunk, whatever else holds: that comes first.
  for (const look of live ? [trunk, words, keeps] : [words, keeps, trunk]) {
    const why = look();
    if (why) return why;
  }
  // A talk or a framing whose harness is gone reads nothing any more: what waits for it would hold it back for ever.
  const unread = type !== 'run' && isGone(session);
  const asked = onCriteria(tx, session, live, kept) ? [] : openQuestions(tx, address);
  const due = [...(unread ? [] : pendingFor(tx, address)), ...asked];
  return due.length ? ['pending', due.join('; '), 'pending'] : null;
}

const sessionToEnd = (tx, address) => tx.get("SELECT * FROM session WHERE address = ? AND type IN ('talk', 'framing', 'run')", address);

// Whether the yes given ahead covers a talk, a framing or a run, told here alone: undefined when none is in force at `now`, else its
// number, `id`, and what leaves the session out, `why`, null when it is covered. `inside`: as for `unready`.
export function covered(tx, address, { inside = false, now } = {}) {
  const session = sessionToEnd(tx, address);
  const yes = session && aheadOf(tx, now);
  return yes ? { id: yes.id, why: leftBy(tx, session, inside) } : undefined;
}

// The notice `may-close`, open: held while `attempt` is a mark, delivered once it is null. The mark is -1 when its own question to a
// session was read as holding it back, which it does not on criteria, else 0.
const MAY_CLOSE = "SELECT * FROM notice WHERE kind = 'may-close' AND object = ? AND handled = 0";
const drop = ({ id }) => (own) => own.run('UPDATE notice SET handled = 1 WHERE id = ?', id);
const tell = (address, what, next, mark = null) => (own) => notify(own, 'S0', 'may-close', address, what, next, mark);

// Whether `may-close` is about this session: its current report is `done` and read, and it is no talk or framing kept open since.
function followed(tx, session) {
  const { address, type, state } = session;
  const report = state === 'reported' && reportOf(tx, address);
  if (report?.verdict !== 'done' || !report.acknowledged) return false;
  const live = liveState(tx, address);
  return (!live || live === 'done') && (type === 'run' || !keptOpen(tx, address));
}

// As `onCriteria`, from the registry alone, for a `jorch wait`, which reads no conversation each second.
const seemsOnCriteria = (tx, session, live, kept) => Boolean(live) && !kept && !session.interactive;

// What holds it back and ends by itself: null, else the mark of its held notice.
function obstacle(tx, session, open, criteria) {
  const { address, type } = session;
  const kept = keptFromAhead(tx, address);
  const mark = () => (open?.attempt === -1 || !criteria(tx, session, liveState(tx, address), kept) ? -1 : 0);
  if (openGate(tx, address)) return mark();
  if (kept) return null;
  const unread = type !== 'run' && isGone(session);
  if (!unread && pendingFor(tx, address).length) return mark();
  return openQuestions(tx, address).length && mark() === -1 ? -1 : null;
}

// Holds a notice for a session, never two: a delivered one is closed, so that a later obstacle is told like the first.
function held(address, mark, open) {
  if (open?.attempt === mark) return [];
  return [...(open ? [drop(open)] : []), tell(address, `${address} is held back`, 'nothing now', mark)];
}

// What T writes of each `may-close`, by the state of the registry, whatever has changed it. `criteria`: how it is told whether a
// live run closes on criteria.
export function mayClose(tx, now, criteria = seemsOnCriteria) {
  const yes = aheadOf(tx, now);
  const sql = `SELECT * FROM session WHERE type IN ('talk', 'framing', 'run') AND (state = 'reported'
    OR EXISTS (SELECT 1 FROM notice WHERE kind = 'may-close' AND object = address AND handled = 0))`;
  return tx.all(sql).flatMap((session) => {
    const { address } = session;
    const open = tx.get(MAY_CLOSE, address);
    if (!followed(tx, session)) return open ? [drop(open)] : [];
    const waits = open && open.attempt !== null;
    const release = (what) => (waits ? [drop(open), tell(address, what, `jorch close ${address}`)] : []);
    if (!yes) return release('the yes given ahead is over');
    const mark = obstacle(tx, session, open, criteria);
    return mark === null ? release(`${address} is held back no more`) : held(address, mark, open);
  });
}

// At once, wherever the orchestrator is told `nothing now`: what holds the session back may end before anybody looks again, and
// the next look then delivers this notice.
export function holdBack(tx, address, mark) {
  const session = sessionToEnd(tx, address);
  if (!session || !aheadOf(tx) || !followed(tx, session)) return;
  const writes = held(address, mark, tx.get(MAY_CLOSE, address));
  if (!writes.length) return;
  if (tx.write) tx.write(TOOL, 'observed', (own) => holdBack(own, address, mark));
  else writes.forEach((write) => write(tx));
}

// What the orchestrator does next of a session that has reported `done`, with a yes ahead in force, or of a run that the human
// keeps: undefined else, and while only its turn or its background holds it back. `text`: the act, with the reason when something
// does, `code` and `why` then. `asks`: nothing, the run is to ask its own gate. `held`: nothing now, with the mark for `holdBack`.
export function nextAct(tx, address, { inside = false, now } = {}) {
  const session = sessionToEnd(tx, address);
  if (!session || reportOf(tx, address)?.verdict !== 'done') return undefined;
  const live = liveState(tx, address);
  if (live && live !== 'done') return undefined;
  const yes = aheadOf(tx, now);
  const kept = session.type === 'run' ? keptFromAhead(tx, address) : undefined;
  if (!yes && !kept) return undefined;
  const close = `jorch close ${address}`;
  // Their yes to its own question, while it stands: `jorch close` passes it, but for a live run with work off the trunk.
  const agreed = ownYes(tx, address);
  const off = agreed && live ? offTrunk(tx, session) : null;
  if (agreed && !off) return { text: close };
  const left = off ?? leftBy(tx, session, inside);
  if (!left) return { text: live ? close : `${close}, on G${yes.id}, the yes given ahead` };
  const [code, reason, obstacle] = left;
  if (obstacle === 'busy') return undefined;
  const criteria = onCriteria(tx, session, live, kept);
  const talk = session.type !== 'run';
  const own = `nothing: ${address} asks its own closure gate`;
  const all = 'jorch gate ask closure --all --announce, then say it, whatever runs';
  const back = `jorch ack ${address} --send-back <reason>`;
  // Only a yes ahead makes jorch tell, and never of a talk or a framing kept open since its report.
  const told = yes && !(talk && keptOpen(tx, address));
  const wait = told ? `nothing now, jorch tells you once ${address} is held back no more` : 'nothing now';
  const act = {
    anomaly: () => `read its anomalies, then jorch ack ${address}, or ${back}`,
    gate: () => wait,
    wrote: () => (talk
      ? `say it to the human; when they want it closed, ${close}: refused on purpose, it has ${address} ask its own closure gate`
      : own),
    kept: () => {
      if (!talk) return own;
      return keptOpen(tx, address) ? `nothing; on their words, jorch gate ask closure --session ${address} --announce` : all;
    },
    trunk: () => (live ? back : talk ? all : own),
    pending: () => (criteria ? back : wait),
  }[obstacle]();
  const unread = () => `an anomaly of its report is not acknowledged${causesShown(reportOf(tx, address))}`;
  const why = obstacle === 'anomaly' ? unread() : reason;
  const said = yes && !criteria ? `. G${yes.id}, the yes given ahead, leaves it out: ` : ': ';
  // Only a live run is refused for what is not on the trunk: any other closes on a yes, which keeps its worktree.
  const held = act === wait ? (criteria ? 0 : -1) : undefined;
  const named = obstacle === 'trunk' && !live ? 'closure-needed' : code;
  return { code: named, why, asks: act === own, held, text: `${act}${said}${why}` };
}

// A run that has reported `done` asks its own gate only once told. Why it is to be told, when its next act is that one and nothing
// is left to read; else undefined.
export function leftToAsk(tx, address) {
  if (!reportOf(tx, address)?.acknowledged) return undefined;
  const act = nextAct(tx, address, { inside: true });
  return act?.asks ? act.why : undefined;
}

// Once, as long as it is not handled.
export function tellClosure(tx, address, why) {
  const told = "SELECT 1 FROM notice WHERE kind = 'closure-needed' AND object = ? AND handled = 0";
  const next = 'jorch gate ask closure, then ask the human what it prints, unchanged, with the question tool';
  if (!tx.get(told, address)) notify(tx, address, 'closure-needed', address, why, next);
}

// Their yes to the own question of a session, as long as it stands against `said`, an answer about it: its row, or undefined.
export function ownAgainst(tx, address, said) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  const last = tx.get("SELECT * FROM gate WHERE session = ? AND type = 'closure' ORDER BY id DESC", address);
  if (said && said.session !== address) return undefined; // given about several, in another window: it is the last word
  const stands = last?.decision === 'close' && !last.executed && wrote(tx, session, last.decided_at) === 'machine-only';
  return stands ? last : undefined;
}

export const ownYes = (tx, address) => ownAgainst(tx, address, closureSaid(tx, address));
