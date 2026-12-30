// The items that wait for somebody (rows of `notice`): what is due for each, how it reaches its session, what T says when not.
import {
  CONTEXT_STEP, CONTEXT_THRESHOLD, DELIVERY_DELAY, HOLDS_LEASE, HOOKS, OWN_DELAY, SILENCE_DELAY, loadAdapters, refuse, tryOr,
} from './config.mjs';
import { keptOpen } from './decide.mjs';
import { kept } from './ending.mjs';
import { closable, covered, mayClose } from './finished.mjs';
import { planOf } from './gates.mjs';
import { judge } from './gates-answer.mjs';
import { voided } from './gates-withdraw.mjs';
import { MINE, isAlive, turnRuns } from './hold.mjs';
import { acknowledgeInstruction, expired, uninformed } from './instruction.mjs';
import { giveNotes, newNotes } from './note.mjs';
import { looked, observedState, transcriptOf } from './observed.mjs';
import { TOOL, caller, notify, openRegistry } from './registry.mjs';
import { labelOf, refOf } from './repo.mjs';
import { moved, overdue } from './request.mjs';
import { followNeeds, full, waits, wakeUp } from './slots.mjs';
import { putOffTrial } from './trials.mjs';

// What T says of something late, silent or deaf: an item like another for its reader, but never signalled itself.
const SIGNALS = ['late', 'silent', 'deaf', 'request-overdue'];
const UNSIGNALLED = [...SIGNALS, 'instruction-again']; // nothing is asked of its reader
const { answeredBy, contextSize, dialogWaits, wasKilled } = await loadAdapters(); // before any transaction, which cannot wait

// What is due at `now` for an item, among `deliver`, `again` and `signal`; `session` is the one of its recipient, as `seen`
// gives it, or undefined when nobody holds the role. Pure.
export function due(item, session, now) {
  if (item.recipient === 'H' || item.handled) return []; // the human is shown, never given
  const running = Boolean(session) && turnRuns(session, now);
  const marks = session && item.mark_attempt === session.attempt ? item.marks : 0; // of an old attempt, they do not count
  if (marks && running) return []; // at work on it, however long the turn
  // Null: in a turn, its end will start the delays. Without it, that end was never told: from the last mark, else the creation.
  const start = item.since ?? (running ? null : item.marked_at ?? item.at);
  // Twice; then, for the orchestrator only and once signalled, at each silence delay: two turns that an outage has ended must not be its
  // last ones, since nobody else goes on. For any other session, the orchestrator is told, and a delivery would hide its silence.
  const more = item.signalled && session?.type === 'orchestrator' && now >= item.marked_at + SILENCE_DELAY;
  const again = marks === 1 ? now >= start + DELIVERY_DELAY : more;
  const found = !marks ? ['deliver'] : again ? ['again'] : [];
  if (item.signalled || UNSIGNALLED.includes(item.kind) || start === null) return found;
  // An acknowledgement has its two delays, delivered or not.
  if (item.kind === 'instruction') return now >= start + 2 * DELIVERY_DELAY ? [...found, 'signal'] : found;
  let at = start + DELIVERY_DELAY;
  if (marks) {
    // The second delivery has its own delay. Without one, nobody has come to take it since the last turn stopped running.
    const last = marks > 1 ? item.marked_at : session.turn_at + (session.turn === 1 && session.alive ? SILENCE_DELAY : 0);
    // Turns that follow each other closely must not hide a `wait` that never arms.
    // Without `since`, the time of a first mark is lost once there is a second one, which its own delay covers.
    const twice = item.since === null && marks > 1 ? 0 : at + DELIVERY_DELAY;
    at = Math.min(Math.max(twice, last + DELIVERY_DELAY), item.since === null ? Infinity : item.since + SILENCE_DELAY);
  }
  return now >= at ? [...found, 'signal'] : found;
}

const sessionOf = (tx, address) => looked(tx, tx.get('SELECT * FROM session WHERE address = ?', address), dialogWaits);

// In a handover, nothing goes to the incoming session before the transfer, and the outgoing one is not told to ask a question again:
// its dialog would hold the transfer back, and the question is about to lapse.
const HELD = `EXISTS (SELECT 1 FROM handover WHERE incoming = ? AND state <> 'transferred'
  OR outgoing = ? AND state = 'open' AND kind = 'gate-unanswered')`;

// Whether T says nothing of a session that is dead or deaf: a handover that can still be made settles it, and nobody resumes the
// incoming session of one that was given up.
const relieving = (tx, address, now) => Boolean(tx.get(`SELECT 1 FROM handover WHERE incoming = ?1 AND state = 'given-up'
  OR ?1 IN (incoming, outgoing) AND state = 'open' AND deadline > ?2`, address, now));

// A `may-close` still held: not given, nor late. Its delays start at its release, which writes it anew.
const UNRELEASED = "(kind = 'may-close' AND attempt IS NOT NULL)";

// Nothing for a session that may no longer act: it could not mark. `all`: what is open, due or not.
function toDeliver(tx, { session: address, attempt }, now, all, waiting) {
  const session = sessionOf(tx, address);
  if (session?.attempt !== attempt || session.state === 'closed' || !(session.hooks >= HOOKS)) return [];
  const sql = `SELECT * FROM notice WHERE handled = 0 AND ${MINE} AND NOT ${HELD} AND NOT ${UNRELEASED} ORDER BY id`;
  const items = tx.all(sql, address, address, address, address);
  // An answer given in this very window is known there: a `wait` leaves it the time to act on it, a command says what is left.
  const asked = "SELECT decided_at AS at FROM gate WHERE 'G' || id = ? AND session = ?";
  const own = ({ kind, object, since }) => {
    const gate = waiting && kind === 'gate-decided' && tx.get(asked, object, address);
    // Without `since`, its turn still runs, or its end was lost: the answer then limits the wait.
    return gate && (since === null ? turnRuns(session, now) && now < gate.at + DELIVERY_DELAY : now < since + OWN_DELAY);
  };
  return items.filter((item) => all || !own(item) && due(item, session, now).some((what) => what !== 'signal'));
}

// The object of an item as a text gives it. The one of `go-withdrawn` is a key, `<plan> in <path>`.
function objectOf(tx, { kind, object }) {
  const plan = kind === 'go-withdrawn' && tx.get("SELECT name, repo FROM plan WHERE name || ' in ' || repo = ?", object);
  return plan && labelOf(tx, plan.repo) ? refOf(tx, plan) : object;
}

// As it is handed over: a session or a gate comes with the name that its repository has now, never kept in a text, which may be older
// than the second repository or than that name. Not the orchestrator, nor what it asks but a go: its folder says nothing.
function given(tx, item) {
  const row = tx.get(`SELECT repo FROM session WHERE address = ?1 AND type <> 'orchestrator' UNION ALL SELECT gate.repo FROM gate
    JOIN session ON address = session WHERE 'G' || id = ?1 AND (gate.type = 'go' OR session.type <> 'orchestrator')`, item.object);
  const label = row && labelOf(tx, row.repo);
  return { ...item, object: label ? `${item.object} (${label})` : objectOf(tx, item) };
}

// The commands that name a plan in the items still open, those of `slot-free` apart, take the name that it has now: the former one may
// be nobody's, or the one of a plan of another repository.
const NAMED = /(?<=\nNext: [^\n]*jorch (?:launch|request) )[^\s,]+(?=$|, which clears| act --file )/;
function renamed(tx) {
  const items = tx.all(`SELECT notice.id, text, name, repo FROM notice JOIN plan ON plan.id = iif(kind = 'gate-decided',
    (SELECT plan FROM gate WHERE 'G' || gate.id = object), (SELECT plan FROM run WHERE session = object))
    WHERE handled = 0 AND kind IN ('gate-decided', 'silent', 'failed-start')`);
  return items.flatMap(({ id, text, ...plan }) => {
    const now = text.replace(NAMED, () => refOf(tx, plan));
    return now === text ? [] : [(own) => own.run('UPDATE notice SET text = ? WHERE id = ?', now, id)];
  });
}

// Marks what is to be given to the session that calls, and returns it. It reads first: a `wait` that polls takes no lock and
// leaves no event.
export function take(registry, actor, now = Date.now(), all = false, waiting = false) {
  if (!toDeliver(registry, actor, now, all, waiting).length) return [];
  return registry.write(actor, 'deliver', (tx, event) => {
    const items = toDeliver(tx, actor, now, all, waiting);
    // The first mark of an attempt leaves the start of the delays to the end of the turn that receives the item.
    const sql = `UPDATE notice SET marks = iif(mark_attempt IS ?, marks + 1, 1), since = iif(mark_attempt IS ?, since, NULL),
      marked_at = ?, mark_attempt = ?, handled = kind = 'instruction-again' WHERE id = ?`; // a reminder is closed once given
    for (const { id } of items) tx.run(sql, actor.attempt, actor.attempt, now, actor.attempt, id);
    Object.assign(event, { object: actor.session, detail: items.map(({ id }) => id) });
    return items.map((item) => given(tx, item));
  });
}

// A request is closed by its answer, and an instruction by its acknowledgement, which their own text asks for.
const OWN = ['request', 'instruction', 'instruction-again'];
const shown = ({ id, kind, object, text }) =>
  `notice ${id}: ${kind} ${object}\n${text}${OWN.includes(kind) ? '' : `\n\nOnce this is done: jorch ack ${id}`}`;
export const render = (items) => items.map(shown).join('\n\n');

// Its work is over and only its closure is left, which stops the harness before it writes `closed`. What the session still has to
// ask needs the harness.
const SETTLED = `(state = 'reported' AND turn = 0
  AND NOT EXISTS (SELECT 1 FROM notice WHERE kind = 'closure-needed' AND object = address AND handled = 0)
  AND (EXISTS (SELECT 1 FROM gate WHERE session = address AND type = 'closure' AND decision = 'close' AND executed = 0)
    OR EXISTS (SELECT 1 FROM run JOIN plan ON plan.id = plan WHERE session = address AND live = 1 AND plan.state = 'done')
    AND EXISTS (SELECT 1 FROM report WHERE session = address AND stale = 0 AND verdict = 'done' AND acknowledged = 1)
    AND NOT EXISTS (SELECT 1 FROM gate WHERE session = address AND gate.state = 'asked'))) AS settled`;

// Whether nobody resumes a session whose harness is gone, to be closed as it is: a talk or a framing that can be closed, or a
// reopened run that the yes ahead covers, in both cases unless the human keeps it open.
function toClose(tx, address) {
  if (keptOpen(tx, address)) return false;
  if (!closable(tx, address)) return true;
  const reopened = `SELECT 1 FROM session WHERE address = ? AND type = 'run'
    AND NOT EXISTS (SELECT 1 FROM run WHERE session = address AND live = 1)`;
  const cover = tx.get(reopened, address) && covered(tx, address);
  return Boolean(cover) && !cover.why;
}

// What nobody else can write: the harness of a session is gone, or its start was lost. Once per attempt, and once for a
// start, whose release changes the number. A run without a go cannot be acted on: the next go says to resume. A settled session
// has no reservation: its `deadline` is the one of its closure, set when its end is first seen, and it is told after that only. One
// that is to be closed as it is, as `toClose` says, is not told.
function unseen(tx, now) {
  const sql = `SELECT session.*, plan.name AS plan, plan.state = 'done' AS over FROM (SELECT *, ${SETTLED} FROM session) AS session
    LEFT JOIN run ON session = address AND live = 1 LEFT JOIN plan ON plan.id = run.plan
    WHERE type <> 'orchestrator' AND session.state <> 'closed' AND (run.id IS NULL OR plan.state IN ('running', 'done'))`;
  return tx.all(sql).flatMap((session) => {
    const { address, attempt, plan, over } = session;
    const kind = observedState(tx, session);
    if (!['interrupted', 'failed-start'].includes(kind) || relieving(tx, address, now)) return [];
    if (kind === 'interrupted' && toClose(tx, address)) return [];
    // No attempt is spent on it: the usual notice comes once its trial is no longer put off.
    if (kind === 'interrupted' && putOffTrial(tx, address)) return [];
    const wait = (own) => own.run('UPDATE session SET deadline = ? WHERE address = ?', now + DELIVERY_DELAY, address);
    if (session.settled && !(now >= (session.deadline ?? Infinity))) return session.deadline ? [] : [wait];
    const told = "SELECT 1 FROM notice WHERE kind = ? AND object = ? AND (attempt = ? OR kind = 'failed-start')";
    if (tx.get(told, kind, address, attempt)) return [];
    const stuck = `the human runs jorch abandon ${address}`;
    const resumed = plan ? `resume ${address}` : `resume ${address}; if that does not work, ${stuck}`;
    const on = over ? `close ${address}, or jorch resume ${address} if it is refused; if neither works, ${stuck}` : resumed;
    const again = plan ? `launch ${refOf(tx, { repo: session.repo, name: plan })}` : 'status';
    const cleared = `${again}, which clears what is left of this start`;
    const next = `jorch ${kind === 'interrupted' ? on : cleared}`;
    const killed = kind === 'interrupted' && wasKilled(tx, session) ? ': its agent was most likely killed for lack of memory' : '';
    return [(own) => notify(own, 'S0', kind, address, `${address} no longer runs, or never started${killed}`, next, attempt)];
  });
}

// Whose item it is: for `S0`, whoever holds the lease now.
const ADDRESS = `iif(recipient = 'S0', ifnull((SELECT session FROM lease WHERE ${HOLDS_LEASE}), 'S0'), recipient)`;

// The item of a go whose plan still waits for its launch.
const TO_LAUNCH = `kind = 'gate-decided' AND object IN (SELECT 'G' || gate.id FROM gate JOIN plan ON plan.id = plan
  WHERE type = 'go' AND decision = 'go' AND plan.state = 'queued')`;

// One signal at a time for a session, whatever the number of its late items. A go is not late while its plan cannot start: its
// delay starts at the last closure of a run, or when `slot-free` named the plan, whichever is later.
function late(tx, now) {
  const items = tx.all(`SELECT *, ${ADDRESS} AS address, ${TO_LAUNCH} AS launch FROM notice WHERE handled = 0 AND recipient <> 'H'
    AND NOT ${UNRELEASED}
    AND NOT EXISTS (SELECT 1 FROM handover WHERE incoming = recipient AND state <> 'transferred')`); // it is given nothing yet
  const planFor = ({ object }) => tx.get("SELECT plan AS id FROM gate WHERE 'G' || id = ?", object).id;
  const taken = full(tx, tx.dir); // no plan is read then
  const seen = new Map();
  const stuck = (item) => taken || Boolean(waits(tx, planOf(tx, planFor(item)), tx.dir, true, seen, now));
  const since = (item) => tx.get(`SELECT max(ifnull((SELECT max(closed_at) FROM run JOIN session ON address = session), 0),
    ifnull((SELECT max(at) FROM notice WHERE kind = 'slot-free' AND ' ' || object || ' ' LIKE '% ' || ? || ' %'), 0)) AS at`,
  String(planFor(item))).at; // a number would be bound as a real one, `2.0`
  const overdue = items.filter((item) => due(item, sessionOf(tx, item.address), now).includes('signal')
    && !(item.launch && (now < since(item) + DELIVERY_DELAY || stuck(item))));
  // Signalled before its plan had to wait again, it is late no more: `over` closes the signal, which can come back.
  const back = items.filter((item) => item.launch && item.signalled && stuck(item));
  const reset = back.map(({ id }) => (own) => own.run('UPDATE notice SET signalled = 0 WHERE id = ?', id));
  return [...reset, ...overdue.map(({ id, recipient, address, kind, object: key }) => (own) => {
    own.run('UPDATE notice SET signalled = 1 WHERE id = ?', id);
    const unsigned = kind === 'instruction'; // to the human, whoever has not acknowledged, and not to JORCH as well
    const main = unsigned || recipient === 'S0' || own.get(`SELECT 1 FROM lease WHERE ${HOLDS_LEASE} AND session = ?`, address);
    const to = main ? 'H' : 'S0';
    if (own.get("SELECT 1 FROM notice WHERE kind = 'late' AND object = ? AND recipient = ? AND handled = 0", address, to)) return;
    const object = objectOf(own, { kind, object: key });
    const what = unsigned ? `has not acknowledged instruction ${object}` : `is late: ${kind} ${object} has waited too long for it`;
    const next = unsigned ? `see its window: jorch show ${address}` : `tell the human what jorch status says of ${address}`;
    notify(own, to, 'late', address, `${address} ${what}`, next);
  })];
}

// A gate that nobody answers is shown to the human, once. Words in the place of an answer are one for this.
function waiting(tx, now) {
  const sql = `SELECT id, type, session FROM gate WHERE state = 'asked' AND asks > 0 AND tool_use IS NULL
    AND note IS NULL AND asked_at <= ? AND NOT EXISTS (SELECT 1 FROM notice WHERE kind = 'gate-waiting' AND object = 'G' || gate.id)`;
  return tx.all(sql, now - SILENCE_DELAY).map(({ id, type, session }) => (own) => {
    const what = `G${id} (${type}) waits for your answer in ${session}`;
    notify(own, 'H', 'gate-waiting', `G${id}`, what, `answer it in the window of ${session}`);
  });
}

// A session that says nothing, and an idle one that nothing can reach. Once for each time it happens: `from` is when it began.
function quiet(tx, now) {
  return tx.all("SELECT * FROM session WHERE state IN ('active', 'reported') OR deaf_since IS NOT NULL").flatMap((row) => {
    const { address, type, state, turn_at: at, deaf_since: since } = row;
    const session = looked(tx, row, dialogWaits);
    // A dialog that ended without a hook, as an approval does: its turn goes on from now, and the rest is looked at next time.
    const resume = (own) => own.run('UPDATE session SET dialog = NULL, turn_at = ? WHERE address = ?', now, address);
    if (row.dialog && session.alive && !session.awaits) return [resume];
    const told = (kind, from) => tx.get('SELECT 1 FROM notice WHERE kind = ? AND object = ? AND at >= ?', kind, address, from);
    const human = `tell the human: jorch show ${address}`;
    const tell = (kind, to, what, next = human) => (own) => notify(own, to, kind, address, `${address} ${what}`, next);
    const plan = () => tx.get('SELECT name, repo FROM run JOIN plan ON plan.id = plan WHERE session = ? AND live = 1', address);
    // Without a run, it waits for the human: asked for its report, it would only speak, then be silent again, for ever.
    const asks = () => (plan() ? `ask for its report: jorch request ${refOf(tx, plan())} act --file <text>; then ${human}` : human);
    // Awaited by the human, it is not silent; gone or being started, it is told otherwise.
    const silent = type !== 'orchestrator' && state === 'active' && !row.holder && at !== null && now >= at + SILENCE_DELAY;
    // A run whose trial is put off has nothing to do, and nothing to say.
    const unheard = silent && !observedState(tx, session) && !told('silent', at) && !putOffTrial(tx, address);
    const out = unheard ? [tell('silent', 'S0', 'stays silent', asks())] : [];
    const deaf = session.alive && ['active', 'reported'].includes(state) && !turnRuns(session, now) && !isAlive(row.listener);
    // The delay runs from the moment this is first seen.
    const mark = (own) => own.run('UPDATE session SET deaf_since = ? WHERE address = ?', deaf ? now : null, address);
    if (deaf !== (since !== null)) return [...out, mark];
    if (!deaf || now < since + DELIVERY_DELAY || relieving(tx, address, now) || told('deaf', since)) return out;
    return [...out, tell('deaf', type === 'orchestrator' ? 'H' : 'S0', 'is idle and out of reach: no jorch wait of it lives')];
  });
}

// What a session whose context is nearly full has to do, by its job; the last one for a session without any.
const RELIEF = {
  orchestrator: 'at a safe point, jorch handover --note <file>: a new session takes the job over',
  run: 'at a safe point, with nothing left in the background, jorch handover --note <file>: a new session goes on here',
  other: 'report where it stands, then tell the human, who opens another one',
};

// The context of the session that calls: one item at the threshold, then one at each step above, which closes the former one. The
// row keeps the step that was told, acknowledged or not. Back under the threshold, its `attempt` is erased: it counts no more, and
// every step is told again. A run that has reported works no more, while the human may go on in a talk. Once it hands over, it has
// done what the item asks. A run that could not hand over is told what is left to do.
function context(tx) {
  const { session: address, attempt } = caller();
  const job = "iif(EXISTS (SELECT 1 FROM run WHERE session = address AND live = 1), 'run', iif(type = 'run', '', type)) AS job";
  const row = address && tx.get(`SELECT *, ${job} FROM session WHERE address = ? AND attempt = ?
    AND (state = 'active' OR state = 'reported' AND type <> 'run')
    AND NOT EXISTS (SELECT 1 FROM handover WHERE outgoing = address AND state = 'open')`, address, attempt);
  const size = row ? contextSize(transcriptOf(tx, row)) : null;
  if (size === null) return [];
  const step = size < CONTEXT_THRESHOLD ? 0 : size - ((size - CONTEXT_THRESHOLD) % CONTEXT_STEP);
  const items = "kind = 'context' AND recipient = ? AND attempt IS NOT NULL";
  const { told } = tx.get(`SELECT ifnull(max(CAST(object AS INTEGER)), 0) AS told FROM notice WHERE ${items}`, address);
  if (step ? step <= told : !told) return [];
  return [(own) => {
    own.run(`UPDATE notice SET handled = 1${step ? '' : ', attempt = NULL'} WHERE ${items}`, address);
    const [, , next = `${RELIEF[row.job] ?? RELIEF.other}. If little is left to do, end it instead`] = kept(own, address) ?? [];
    if (step) notify(own, address, 'context', String(step), `the context of ${address} has reached ${step} tokens`, next, attempt);
  }];
}

// What T closes itself: a signal whose cause is over, an item about a gate that is no longer open, or a reminder to the human about
// one that they have answered in words. Not `gate-unanswered` for that: it also tells that a hook has answered.
function over(tx) {
  const cause = `SELECT 1 FROM notice WHERE handled = 0 AND signalled = 1 AND ${ADDRESS} = signal.object`;
  const open = "SELECT 1 FROM gate WHERE state = 'asked' AND tool_use IS NULL AND 'G' || gate.id = signal.object";
  const same = 'SELECT 1 FROM session WHERE address = signal.object';
  const sql = `SELECT id FROM notice AS signal WHERE handled = 0 AND (kind = 'late' AND NOT EXISTS (${cause})
    OR kind = 'silent' AND NOT EXISTS (${same} AND turn_at <= signal.at)
    OR kind = 'deaf' AND NOT EXISTS (${same} AND deaf_since <= signal.at)
    OR kind = 'interrupted' AND NOT EXISTS (${same} AND attempt = signal.attempt)
    OR kind = 'turn-failed' AND EXISTS (${same} AND turn = 1)
    OR kind = 'gate-unanswered' AND NOT EXISTS (${open}) OR kind = 'gate-waiting' AND NOT EXISTS (${open} AND note IS NULL))`;
  const ended = tx.all(sql).map(({ id }) => (own) => own.run('UPDATE notice SET handled = 1 WHERE id = ?', id));
  // A session that can now be closed, its anomaly read for instance, is not resumed for that. Without its attempt, the item no
  // longer counts as told: kept open by the human, the session is told again.
  const gone = tx.all("SELECT id, object FROM notice WHERE handled = 0 AND kind = 'interrupted'")
    .filter(({ object }) => toClose(tx, object));
  const moot = 'UPDATE notice SET handled = 1, attempt = NULL WHERE id = ?';
  return [...ended, ...gone.map(({ id }) => (own) => own.run(moot, id))];
}

// Judges what has been answered: before a command acts, at a hook and at each look of a `wait`. An answer whose row cannot be
// found waits for the end of a turn of the session that asked, `ended`: only then is it sure that no row comes.
export function prove(registry, ended = null) {
  tryOr(() => {
    const own = registry ?? openRegistry();
    const open = "SELECT * FROM gate WHERE state = 'asked' AND tool_use IS NOT NULL ORDER BY decided_at, id"; // as answered
    for (const gate of own.all(open)) {
      // One write each: a gate that cannot be judged, its repository gone for instance, holds up no other.
      tryOr(() => {
        const paths = own.all('SELECT path FROM transcript WHERE session = ?', gate.session).map(({ path }) => path);
        const said = answeredBy(paths, gate.tool_use);
        if (said || gate.session === ended) own.write(TOOL, 'observed', (tx) => judge(tx, gate, said));
      });
    }
  });
}

// Each case reads, and returns what T has to write: nothing when nothing is due.
const CASES = [mayClose, unseen, overdue, uninformed, late, waiting, quiet, context, over];

// Writes as T, never as the session that calls: the signals are no sign of its life.
export function evaluate(registry, now = Date.now()) {
  prove(registry); // first: the other cases look at what it has decided
  // The queue and the lapses are written before the rest is read: a go that `slot-free` has just named is not late.
  for (const cases of [[renamed, voided, wakeUp, followNeeds, moved, expired], CASES]) {
    const found = (tx) => cases.flatMap((look) => look(tx, now));
    if (found(registry).length) registry.write(TOOL, 'observed', (tx) => found(tx).forEach((write) => write(tx)));
  }
}

// For a command. First its sign of life, which one that only reads or is refused gives too, written when the last one is old:
// so it does not signal its own session. Then what is due. Neither may fail the command.
export function observe(registry) {
  const { session, attempt } = caller();
  const old = 'SELECT 1 FROM session WHERE address = ? AND attempt = ? AND ifnull(turn_at, 0) < ?';
  const sign = () => registry.write(caller(), 'sign', (tx, event) => void (event.object = session));
  tryOr(() => session && registry.get(old, session, attempt, Date.now() - 5 * 60_000) && sign());
  tryOr(() => evaluate(registry));
}

// Whose item it is, and what closes it: `over` ends the kinds of the list.
export const CLOSES = `'addressed to ' || CASE recipient WHEN 'H' THEN 'the human' WHEN 'S0' THEN 'the orchestrator' ELSE recipient END
  || iif(handled, ', and is closed', ', who closes it with jorch '
  || iif(kind = 'request', 'answer ' || substr(object, 2), 'ack ' || iif(kind = 'instruction', object, id)) || iif(recipient = 'H', ' in a terminal', '')
  || iif(kind IN ('late', 'silent', 'deaf', 'interrupted', 'turn-failed', 'gate-unanswered', 'gate-waiting', 'slot-free', 'may-close',
    'request-overdue', 'context', 'handover-failed', 'push-blocked', 'trunk-red'), ', unless its cause ends first', ''))`;

// Closes an item of the caller. `id`: the number of the item, or `I<n>`, an instruction, also named by its item.
export function acknowledge(registry, actor, id) {
  const address = actor.session ?? 'H';
  registry.write(actor, 'handled', (tx, event) => {
    event.object = String(id);
    const named = `SELECT object FROM notice WHERE id = ? AND kind = 'instruction' AND handled = 0 AND ${MINE}`;
    const instruction = String(id).startsWith('I') ? id : tx.get(named, id, address, address)?.object;
    if (instruction) return acknowledgeInstruction(tx, actor, Number(instruction.slice(1)));
    const open = `SELECT object FROM notice WHERE id = ? AND kind = 'request' AND handled = 0 AND ${MINE}`;
    const asked = tx.get(open, id, address, address)?.object.slice(1);
    if (asked) refuse('request-open', `Q${asked} stays until its answer: jorch answer ${asked} --file <text>`);
    const { changes } = tx.run(`UPDATE notice SET handled = 1 WHERE id = ? AND ${MINE}`, id, address, address);
    if (changes) return;
    const { closes } = tx.get(`SELECT ${CLOSES} AS closes FROM notice WHERE id = ?`, id) ?? {};
    refuse(closes ? 'not-yours' : 'unknown-notice', closes ? `notice ${id} is ${closes}` : `there is no notice ${id}`);
  });
}

// After a command: what is due is looked at, and the session is told on the error stream, which leaves a JSON output whole.
// It runs after a refusal too, whose line stays the first one.
export const handOver = () => tryOr(() => {
  const [registry, actor] = [openRegistry(), caller()];
  observe(registry);
  const items = actor.session ? take(registry, actor) : [];
  if (items.length) console.error(render(items));
  // The notes of its plan are no items: a command gives them, a `wait` never wakes for them.
  if (!actor.session || !newNotes(registry, actor.session).length) return;
  const notes = registry.write(actor, 'deliver', (tx, event) => giveNotes(tx, (event.object = actor.session)));
  console.error(notes.trim());
});
