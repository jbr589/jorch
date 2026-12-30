// Asking: `ask` records a gate, and returns the question that the harness asks, or the text of an announcement.
import { dayKey, isCorrection, isUsage, quotaAt } from './ceiling.mjs';
import { refuse, tryOr } from './config.mjs';
import { addresses, consult } from './decide.mjs';
import { aboutTalks, answeredSince, dayIn, liveRun, pendingArbitration, planOf, shown, talks } from './gates.mjs';
import { about, choice, delivery, refuseUnjudged } from './gates-about.mjs';
import { AHEAD, CONFIRM, END, FORMER, LIFT, NEED, SECRET, SEVERAL, TYPES, checkShown, goLines, listed, order, shorter, trialHeld } from './gates-texts.mjs';
import { outdated } from './instruction.mjs';
import { askGo, isBrief, levelOf, momentOf, planAt, revisionOf } from './plan.mjs';
import { midnight } from './quota.mjs';
import { checkFolder, labelOf, refOf } from './repo.mjs';
import { textIn } from './secrets.mjs';

// An answer about the ceiling that comes too late: after the day of its target, or after a reset of the week since the question.
// For a correction, only a reset during its day: one before it changes nothing.
function tooLate(tx, gate) {
  const { asked_at: asked, decided_at: decided } = gate;
  const [day, at] = [dayIn(gate), decided ?? Date.now()];
  if (dayKey(at) > day) return ['too-late', `its day, ${day}, was over when it was answered`];
  const { reset } = quotaAt(tx, tx.dir, at);
  const since = isCorrection(gate) ? Math.max(asked, midnight(Date.parse(`${day}T12:00`))) : asked;
  return reset > since && reset <= at ? ['too-late', 'the week was reset between the question and its answer'] : null;
}

// Why this gate cannot be asked, or can no longer be decided: [code, reason]. Checked again when the answer comes.
export function obstacle(tx, gate) {
  const { type, session, plan: id, revision, target, subject } = gate;
  // Not before it is asked: it has no time yet.
  if (gate.asked_at && (isUsage(gate) || isCorrection(gate))) return tooLate(tx, gate);
  if (type === 'instruction') return outdated(tx, { target, subject });
  if (type === 'closure' && target === 'S0') {
    return Date.parse(subject) <= Date.now() ? ['bad-end', `its end, ${subject}, has passed`] : null;
  }
  // One that can no longer be closed holds back neither the question nor the closure of the others.
  if (aboutTalks(tx, { type, session, target })) {
    const open = talks(tx).some((row) => addresses(target).includes(row.address));
    return open ? null : ['target-closed', `${target.replaceAll(' ', ', ')}: closed already`];
  }
  if (type === 'closure' && target !== session) {
    const relieved = "SELECT 1 FROM session WHERE address = ? AND type = 'orchestrator' AND state = 'relieved'";
    return tx.get(relieved, target) ? null : ['not-relieved', `${target} is not a relieved orchestrator`];
  }
  if (type === 'closure') {
    const reported = tx.get("SELECT 1 FROM session WHERE address = ? AND state = 'reported'", session);
    return reported ? null : ['not-reported', `${session} has no current report`];
  }
  if (type === 'arbitration' && !subject) {
    const { answer: decided } = pendingArbitration(tx, session) ?? {};
    if (decided) return ['already-decided', `the human has decided "${decided}", and the orchestrator carries it out`];
    const failed = "SELECT 1 FROM task JOIN run ON id = run WHERE session = ? AND state = 'failed' AND failures > 1";
    return tx.get(failed, session) ? null : ['not-failed-twice', `the task of ${session} has not failed twice`];
  }
  if (!id) {
    const closed = type === 'arbitration' && tx.get("SELECT 1 FROM session WHERE address = ? AND state = 'closed'", target);
    return closed ? ['target-closed', `${target} is closed`] : null;
  }
  const { repo, trunk, path, ref, state } = planOf(tx, id);
  if (['done', 'abandoned'].includes(state)) return ['plan-over', `plan ${ref} is ${state}`];
  checkFolder(tx.get('SELECT * FROM repo WHERE path = ?', repo)); // thrown: once it is back, the gate can be decided
  const changed = revisionOf(repo, trunk, path) !== revision;
  if (changed) return ['revision-changed', `${refOf(tx, { repo, name: path })} has changed on ${trunk}`];
  if (type === 'acceptance' && state !== 'running') return ['no-go', `plan ${ref} has no go: it is ${state}`];
  const run = liveRun(tx, id);
  if (type !== 'go' || !run || run.revision === revision) return null;
  return ['other-revision-live', `${run.session} runs another revision of plan ${ref}: abandon ${run.session} first`];
}

// A go in writing would count for a text that the human has not read.
export const checkRead = (tx, plan) => isBrief(plan?.path)
  && refuse('brief-question', `a brief has its go by its question only, which shows the whole file: ${askGo(tx, plan)}`);

// The moment of the trial that the human must have been shown before this go counts, or undefined: one that it gives, one that is not
// the moment of the go in force, or any but `before` once another go of this plan had asked for `before`.
export function momentShown(tx, { plan, revision, trial }) {
  if (trial || !plan) return trial ?? undefined;
  const { repo, state, revision: given } = planOf(tx, plan);
  const moment = planAt(repo, revision).trial;
  // This row has no moment of its own, and no gate but a go has one.
  if (moment !== 'before' && tx.get("SELECT 1 FROM gate WHERE plan = ? AND trial = 'before'", plan)) return moment;
  if (!['queued', 'running'].includes(state)) return undefined;
  // A former text that cannot be read says nothing: the moment is then shown.
  const force = tryOr(() => momentOf(tx, { id: plan, revision: given }, planAt(repo, given)), null);
  return force === moment ? undefined : moment;
}

// What the text of an announcement holds for a yes to count: its number, the plan or the need and its name, the level and Chrome if
// asked, and the moment of the trial if `momentShown` gives one. With a writer, also the programs of its box, as the question has
// them under the line of who writes.
export function mustHold(tx, gate) {
  const { id, type, plan, revision, target, subject, tier, effort, writer, chrome, question } = gate;
  if (type === 'closure') return [`G${id}`, ...addresses(target), ...addresses(subject)];
  const { repo, ref = target } = plan ? planOf(tx, plan) : {};
  const level = plan ? levelOf(tx, { id: plan, revision }, planAt(repo, revision), { tier, effort, writer }) : { tier, effort };
  // Who writes takes the place of the level, as in the question.
  const [, , third = ''] = level.writer ? question.split('\n') : [];
  const programs = third.startsWith('Programs in the box: ') && third.slice('Programs in the box: '.length);
  const who = level.writer ? ['OpenCode', level.writer, programs] : [level.tier, level.effort];
  const moment = momentShown(tx, gate);
  return [`G${id}`, ref, subject.split(' ')[1], ...who, moment && trialHeld(moment), chrome && 'Claude in Chrome'].filter(Boolean);
}

// Records the gate and returns the input of the question tool, to be passed on as it is; `announce`, for a go or a closure,
// returns a text to say instead, and nothing is shown.
export function ask(registry, actor, type, file, { announce, limit, review: given, ...more } = {}) {
  if (!Number.isInteger(limit)) throw new Error('ask: the caller gives the limit of the harness on what it shows');
  const known = type === 'instruction' || Object.hasOwn(TYPES, type);
  if (!known) refuse('gate-type', `this version asks ${Object.keys(TYPES).join(', ')}, not ${type}`);
  if (!actor.session) refuse('no-session', 'a gate is asked by a session, where the human answers it');
  const own = type === 'arbitration' && file ? choice(file, actor.session, given !== undefined) : null;
  const [delivered, review] = type === 'acceptance' ? [undefined, given] : [given, undefined]; // a talk gives its review to its question
  // The text of a talk, read before the transaction; a run gives none.
  const inRun = registry.get('SELECT 1 FROM run WHERE session = ? AND live = 1', actor.session);
  const trial = type === 'acceptance' && !inRun && file !== undefined ? textIn(file) : '';
  return registry.write(actor, 'gate-ask', (tx, event) => {
    const asked = delivered === undefined ? own : delivery(tx, actor, own, delivered);
    const row = record(tx, actor, type, file, { own: asked, trial, announce, review, limit, ...more });
    if (!announce) checkShown(row.question, JSON.parse(row.options), limit, shorter(more)); // thrown, it takes all of this back
    event.object = `G${row.id}`;
    if (more.again) event.detail = { again: more.again };
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-unanswered' AND object = ?", event.object);
    if (type === 'closure') tx.run("UPDATE notice SET handled = 1 WHERE kind = 'closure-needed' AND object = ?", row.session);
    if (!announce) return { questions: [{ question: row.question, header: event.object, options: shown(row), multiSelect: false }] };
    const act = type === 'closure' ? 'closes' : 'starts';
    return `${event.object} is announced: no question shows, and nothing ${act} by itself.\n${row.question}
Say it to the human as text, which holds ${listed(mustHold(tx, row))}: ${order(row)}. Once they say yes:
jorch gate yes ${event.object} --words "<their exact words>"`;
  });
}

// The row of a gate asked or announced. An open one is asked again unchanged, but for its level and Chrome. `rival`, of the adapter,
// says when a setting of the harness wins over the effort. `chrome`: of the go of a need, whose session is to have Claude in Chrome;
// `checkPayer` then refuses one that could not. It comes from the command, as `programs`, the line of `checkWriter` on the programs of
// the writer.
export function record(tx, actor, type, file, {
  need, own, trial, again, proposal, tier, effort, writer, programs, moment, chrome, checkPayer, rival, announce, ...more }) {
  if (chrome) checkPayer(tx);
  const what = about(tx, actor, type, { file, need, own, proposal, trial, ...more });
  const asked = { plan: null, revision: null, subject: '', ...what };
  const plan = asked.plan && planOf(tx, asked.plan);
  if (announce) checkRead(tx, plan);
  const repo = asked.repo ?? plan?.repo ?? tx.get('SELECT repo FROM session WHERE address = ?', actor.session).repo;
  const gate = { type, session: actor.session, ...asked, repo };
  const why = obstacle(tx, gate);
  if (why) refuse(...why);
  const { session, revision, target, subject } = gate;
  const open = "session = ? AND type = ? AND repo = ? AND target = ? AND subject = ? AND state = 'asked'";
  const key = [session, type, repo, target, subject];
  // An announcement and a question never share a number, nor do two announced that differ in level or in Chrome; an answer not judged
  // yet keeps its own.
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE ${open} AND (revision IS NOT ? OR tool_use IS NULL
    AND ((asks = 0) <> ? OR asks = 0 AND (tier IS NOT ? OR effort IS NOT ? OR writer IS NOT ? OR trial IS NOT ? OR chrome <> ?)))`,
  ...key, revision, announce ? 1 : 0, tier ?? null, effort ?? null, writer ?? null, moment ?? null, Number(Boolean(chrome)));
  // Answered about one of its sessions since, the same list is announced under a new number.
  const before = announce && type === 'closure' && tx.get(`SELECT * FROM gate WHERE ${open} AND asks = 0`, ...key);
  if (before && answeredSince(tx, before).length) tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", before.id);
  const given = tx.get(`SELECT id FROM gate WHERE ${open} AND tool_use IS NOT NULL`, ...key);
  refuseUnjudged(given);
  const added = own ? consult(tx, gate, tx.get(`SELECT asked_at FROM gate WHERE ${open}`, ...key), again) : '';
  const end = target === session ? END : target === 'S0' ? AHEAD : FORMER;
  const fixed = more.findings ? SECRET : need !== undefined && type === 'go' ? NEED : type === 'closure' && !plan ? end : TYPES[type];
  const stated = proposal && [() => proposal.question, ...(proposal.lift ? LIFT : CONFIRM)];
  const worded = what.worded && [() => what.worded, ...(what.options ?? SEVERAL)];
  const [question, ...options] = own ? [() => own.question + added, ...own.options] : stated ?? worded ?? fixed;
  const level = type === 'go' ? goLines(tx, gate, plan, { tier, effort, writer, programs, moment, chrome, rival }) : '';
  const text = question({ ...gate, label: labelOf(tx, repo), level }, plan);
  const sql = `INSERT INTO gate (session, type, repo, target, subject, plan, revision, question, options, tier, effort, writer, trial,
    chrome, asks) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET asks = asks + excluded.asks,
    question = excluded.question, options = excluded.options, tier = excluded.tier, effort = excluded.effort,
    writer = excluded.writer, trial = excluded.trial, chrome = excluded.chrome`;
  const levels = [tier ?? null, effort ?? null, writer ?? null, moment ?? null, Number(Boolean(chrome))];
  tx.run(sql, ...key, asked.plan, revision, text, JSON.stringify(options), ...levels, announce ? 0 : 1);
  return tx.get(`SELECT * FROM gate WHERE ${open}`, ...key);
}
