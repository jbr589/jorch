// The sessions at work, when each should end, the quotas and the queue of the plans: `jorch eta`. All of it is computed from what is
// there, at each call: it is only shown. Nothing is started or stopped, nothing of the registry is written, and nothing of jorch decides
// on this text. The OpenAI quota alone is asked first, by openai-quota.mjs, which writes its own file.
import { ceilingOf, ceilingShare, clock, dated, dayOf, moment, percent } from './ceiling.mjs';
import { loadAdapters, oneLine, refuse, settingsOf, tryOr } from './config.mjs';
import { LAST } from './cost.mjs';
import { wrote } from './finished.mjs';
import { checkAccepted } from './gates-about.mjs';
import { headOf } from './git.mjs';
import { holding } from './guard.mjs';
import { isSetting } from './harness/opencode.mjs';
import { heavyState } from './heavy.mjs';
import { asks } from './hold.mjs';
import { looked, observedState } from './observed.mjs';
import { openaiLine, openaiUsage, readsQuota } from './openai-quota.mjs';
import { momentOf, planAt, readyPlans } from './plan.mjs';
import { dayStart, midnight } from './quota.mjs';
import { SCHEMA, openRegistry } from './registry.mjs';
import { labelOf, liveRuns } from './repo.mjs';
import { missingOf, needs, queued, shares, slotRuns, slotsOf, waits } from './slots.mjs';
import { putOffTrial, waitingTrial } from './trials.mjs';

const { dialogWaits } = await loadAdapters();

// The past: this many sessions, those that reported `done` last; and the part of them that a range leaves below and above it.
const PAST = 50;
const [LOW, HIGH] = [0.15, 0.85];
const ENOUGH = 5; // past sessions, under which no range is given
const MINUTE = 60_000;
const STEP = 5 * MINUTE; // to which the ends of a range are rounded
// `?1`, and the sessions that it has relieved or is there to relieve. Not the `LINE` of the registry: here, one whose handover was
// given up has nothing of the job.
const LINE = `WITH RECURSIVE line (it) AS (SELECT ?1 UNION SELECT outgoing FROM handover JOIN line ON incoming = it
  WHERE state <> 'given-up') SELECT it FROM line`;

// ---- The log: read once, and only since what comes of it is only shown ----

// The events by who made them, and by what they are about. A wait of a session, by itself, is no sign of what it does.
function logOf(tx) {
  const [by, about] = [new Map(), new Map()];
  const add = (map, key, event) => (map.get(key) ?? map.set(key, []).get(key)).push(event);
  const sql = `SELECT at, actor, act, object, iif(act = 'UserPromptSubmit', detail ->> 'typed', NULL) AS typed
    FROM event WHERE act NOT IN ('listen', 'deliver') ORDER BY id`;
  for (const event of tx.all(sql)) {
    add(by, event.actor, event);
    add(about, event.object, event);
  }
  return { by, about };
}

const lineOf = (tx, address) => tx.all(LINE, address).map(({ it }) => it);
const each = (map, line) => line.flatMap((address) => map.get(address) ?? []);
const reopened = ({ about }, line) => each(about, line).some(({ act }) => act === 'reopen');
const startOf = ({ about }, line) => {
  const found = each(about, line).filter(({ act }) => ['launch', 'frame', 'talk'].includes(act)).map(({ at }) => at);
  return found.length ? Math.min(...found) : undefined;
};
const firstCheck = ({ by }, line) => {
  const found = each(by, line).filter(({ act }) => act === 'task-check').map(({ at }) => at);
  return found.length ? Math.min(...found) : undefined;
};
const lastMerge = ({ about }, line, until = Infinity) => {
  const found = each(about, line).filter(({ act, at }) => ['integrated', 'merge-found'].includes(act) && at <= until);
  return found.length ? Math.max(...found.map(({ at }) => at)) : undefined;
};

// The times during which a line waited for the human to try its work: from a trial shown, or opened again by "Not tried yet", to
// what ends this wait: the try, the question asked about the acceptance, the report or the end of the run. A check or a call of the
// writer says that it works again, on what they have written: from the last message that they have typed before it, if any.
function trialWaits(tx, log, line, now) {
  const [about, by] = [each(log.about, line), each(log.by, line)];
  const at = (events, ...acts) => events.filter(({ act }) => acts.includes(act)).map((event) => event.at);
  const gates = tx.all(`SELECT decision, asked_at, decided_at FROM gate WHERE type = 'acceptance' AND asks > 0
    AND session IN (${line.map(() => '?').join(', ')})`, ...line);
  const starts = [...at(about, 'trial'), ...gates.filter(({ decision }) => decision === 'not-yet').map((gate) => gate.decided_at)];
  // What the run is told of a try, after it or since `jorch try` has refused its commit, and of a go that changes the moment.
  const theirs = line.map(() => '?').join(', ');
  const told = tx.all(`SELECT at FROM notice WHERE kind IN ('tried', 'trial-moment') AND recipient IN (${theirs})`, ...line);
  const ends = [...at(about, 'try', 'report', 'close', 'abandoned'), ...gates.map((gate) => gate.asked_at), ...told.map((one) => one.at)];
  const works = at(by, 'task-check', 'task-write');
  const typed = by.filter(({ act, typed: human }) => act === 'UserPromptSubmit' && human).map((event) => event.at);
  // Shown again while its wait still runs, a trial opens no other one: their words would end the first and not the second.
  const opened = starts.sort((one, other) => one - other)
    .filter((from, rank) => !rank || [...ends, ...works].some((time) => time >= starts[rank - 1] && time <= from));
  return opened.map((from) => {
    const [ended, worked] = [ends, works].map((times) => Math.min(...times.filter((time) => time >= from)));
    const wrote = (before) => Math.max(...typed.filter((time) => time > from && time < before));
    const last = (before) => (wrote(before) > from ? wrote(before) : undefined);
    if (worked < ended) return [from, last(worked) ?? worked];
    if (ended < Infinity) return [from, ended];
    return [from, line.some((address) => waitingTrial(tx, address)) ? now : last(now) ?? now];
  });
}

// The times during which the trial of a line was put off: from the command or the question that has put it off,
// to `jorch try`, a new trial, an answer, a go that changes its moment, the report or the end of the run.
function putOffWaits(tx, log, line, now) {
  const [about, by] = [each(log.about, line), each(log.by, line)];
  const at = (events, ...acts) => events.filter(({ act }) => acts.includes(act)).map((event) => event.at);
  const sessions = line.map(() => '?').join(', ');
  const gates = tx.all(`SELECT options, state, decision, asked_at, decided_at FROM gate WHERE type = 'acceptance' AND asks > 0
    AND session IN (${sessions})`, ...line);
  const moved = tx.all(`SELECT at FROM notice WHERE kind = 'trial-moment' AND recipient IN (${sessions})`, ...line);
  const starts = [...at(about, 'put-off'), ...gates.filter(({ options }) => options.includes('"merge-untried"')).map((gate) => gate.asked_at)];
  const answered = gates.filter(({ state, decision }) => state === 'decided' && decision !== 'not-yet');
  const ends = [...at(about, 'put-off-over', 'try', 'trial', 'report', 'close', 'abandoned'), ...moved.map((notice) => notice.at),
    ...answered.map((gate) => gate.decided_at)];
  const still = line.some((address) => putOffTrial(tx, address));
  return starts.map((from) => {
    const [ended, worked] = [ends, at(by, 'task-check', 'task-write')].map((times) => Math.min(...times.filter((time) => time >= from)));
    if (ended < Infinity) return [from, ended];
    if (still) return [from, now];
    return [from, worked < Infinity ? worked : from]; // the branch has moved on: nothing says when
  });
}

// The times during which the sessions of a line waited for the human: from a gate that was asked to its answer, for a trial, and
// from a dialog to the next event of its session. Not every gate that has lapsed keeps the time of its end: a choice that its session has ended does. `open`: since when the dialog of the present
// session shows.
function waitsOf(tx, log, line, now, open) {
  const sql = `SELECT asked_at, decided_at, state FROM gate WHERE asks > 0
    AND session IN (${line.map(() => '?').join(', ')})`;
  const found = tx.all(sql, ...line).map((gate) => [gate.asked_at, gate.state === 'asked' ? now : gate.decided_at]);
  for (const address of line) {
    const events = log.by.get(address) ?? [];
    events.forEach(({ act, at }, rank) => act === 'PermissionRequest' && found.push([at, events[rank + 1]?.at]));
  }
  found.push(...trialWaits(tx, log, line, now), ...putOffWaits(tx, log, line, now));
  if (open !== undefined) found.push([open, now]);
  return found.filter(([from, to]) => from !== null && to !== null && to !== undefined).sort(([one], [other]) => one - other);
}

// The time from `from` to `to` that was not spent waiting, what overlaps counted once. `waited` is in the order of the starts.
function worked(from, to, waited) {
  let [left, reached] = [to - from, from];
  for (const [start, end] of waited) {
    const lost = Math.min(end, to) - Math.max(start, reached);
    if (lost > 0) left -= lost;
    reached = Math.max(reached, Math.min(end, to));
  }
  return left;
}

// The bounds of the steps of a session: a run has three, to its first check, to its last merge and to its report; a framing two.
const boundsOf = (type, start, check, merge, end) => (type === 'run' ? [start, check, merge, end] : [start, merge, end]);

// The past sessions of a type: for each, the length of its steps and what was left after the start of each.
function pastOf(tx, log, type, self, now) {
  const done = `SELECT min(at) AS at FROM report WHERE verdict = 'done' AND session IN (${LINE})`;
  // Nor one that is to relieve another and has not yet: its line would bring it the report of that one.
  const held = "address NOT IN (SELECT incoming FROM handover WHERE state = 'open')";
  return tx.all(`SELECT address FROM session WHERE type = ? AND ${LAST} AND ${held}`, type)
    .map(({ address }) => ({ line: lineOf(tx, address), end: tx.get(done, address).at }))
    .filter(({ line, end }) => end !== null && !line.includes(self) && !reopened(log, line))
    .sort((one, other) => other.end - one.end)
    .slice(0, PAST)
    .map(({ line, end }) => {
      const bounds = boundsOf(type, startOf(log, line), firstCheck(log, line), lastMerge(log, line, end), end);
      const waited = waitsOf(tx, log, line, now);
      return bounds.slice(1).map((to, step) => {
        const from = bounds[step];
        return from === undefined || to === undefined || to < from ? undefined
          : { took: worked(from, to, waited), left: worked(from, end, waited) };
      });
    });
}

// ---- The range ----

// Between the nearest ranks, `sorted` not being empty.
function percentile(sorted, part) {
  const rank = part * (sorted.length - 1);
  const under = Math.floor(rank);
  return sorted[under] + (rank - under) * ((sorted[under + 1] ?? sorted[under]) - sorted[under]);
}

// What is left after `elapsed` in this step, as { low, high, why }, or { why } when the past says too little.
function rangeOf(past, step, elapsed, type) {
  const found = past.map((steps) => steps[step]).filter(Boolean);
  const many = (n) => `${n === 0 ? 'no' : n} past ${type}${n > 1 ? 's' : ''}`;
  if (found.length < ENOUGH) return { why: found.length ? `only ${many(found.length)}` : many(0) };
  const lefts = found.filter(({ took }) => took >= elapsed).map(({ left }) => left - elapsed).sort((one, other) => one - other);
  if (lefts.length < ENOUGH) return { why: `longer than most past ${type}s` };
  return { low: percentile(lefts, LOW), high: percentile(lefts, HIGH), why: many(lefts.length) };
}

// ---- The words ----

const timeAt = (at, now) => `${dayOf(at, now)}${clock(at)}`;

// The `Ends` of a range of times left: clock times, or what is left once the human has answered.
function endsText({ low, high }, now, afterAnswer) {
  if (high < STEP) return afterAnswer ? 'a few minutes after your answer' : 'in a few minutes';
  const down = (value) => Math.floor(value / STEP) * STEP;
  const up = (value) => Math.ceil(value / STEP) * STEP;
  if (afterAnswer) return `${Math.max(down(low), MINUTE) / MINUTE}-${up(high) / MINUTE} min after your answer`;
  const [from, to] = [down(now + low), up(now + high)];
  const first = from < now ? Math.floor(now / MINUTE) * MINUTE : from;
  return `${timeAt(first, now)}-${dayOf(first, now) === dayOf(to, now) ? clock(to) : timeAt(to, now)}`;
}

// A Markdown table, padded so that it is aligned as plain text too.
function table(head, rows) {
  const cells = [head, ...rows].map((row) => row.map((cell) => oneLine(String(cell)).replaceAll('|', '\\|')));
  const widths = head.map((_, column) => Math.max(...cells.map((row) => row[column].length), 1));
  const line = (row) => `| ${row.map((cell, column) => cell.padEnd(widths[column])).join(' | ')} |`;
  return [line(cells[0]), line(widths.map((width) => '-'.repeat(width))), ...cells.slice(1).map(line)].join('\n');
}

// ---- The sessions ----

const REVIEWERS = ['reviewer', 'jorch:reviewer'];
// Whether no turn runs and the only agents at work in the background are reviewers, as the end of the last turn has said.
function isReviewed({ turn, background }) {
  const agents = JSON.parse(background ?? '[]').filter(({ agent_type: type }) => type);
  return turn === 0 && agents.length > 0 && agents.every(({ agent_type: type }) => REVIEWERS.includes(type));
}

// Whether the plan of a run asks the human to try the work, and no yes stands for its head.
function toTry(tx, run, text) {
  if (momentOf(tx, { id: run.plan, revision: run.revision }, text) !== 'before') return false;
  const worktree = tx.get('SELECT * FROM worktree WHERE session = ?', run.session);
  const head = tryOr(() => headOf(worktree));
  if (!head) return true;
  try {
    checkAccepted(tx, { session: run.session, plan: run.plan, name: run.name, repo: run.repo, revision: run.revision, head });
    return false;
  } catch (error) {
    if (error.code !== 'not-accepted') throw error;
    return true;
  }
}

// One row of the table. `known`: what is the same for all of them.
function atWork(tx, row, { log, run, heavy, now }) {
  const { address, type } = row;
  const session = looked(tx, row, dialogWaits);
  const observed = observedState(tx, session);
  const line = lineOf(tx, address);
  const dialog = observed === 'waiting' && asks(session) ? JSON.parse(row.dialog) : undefined;
  const gates = observed === 'waiting' ? tx.all(`SELECT id, type, tool_use, asked_at FROM gate
    WHERE session = ? AND state = 'asked' AND asks > 0 ORDER BY tool_use IS NOT NULL, asked_at, id`, address) : [];
  const [gate] = gates;
  const answered = !dialog && gate?.tool_use != null; // by the human, and not judged yet
  const waiting = observed === 'waiting' && !answered;
  const over = tx.get("SELECT outgoing FROM handover WHERE incoming = ? AND state = 'open'", address)?.outgoing;
  const again = over ? `takes over ${over}` : reopened(log, line) && 'at work again';
  const stopped = ['failed-start', 'interrupted'].includes(observed) ? observed : undefined;

  // The step, and when the measured one began. None is measured for a talk, nor for a session that is here again.
  const start = startOf(log, line);
  const check = firstCheck(log, line);
  let merge = lastMerge(log, line);
  let step = 0;
  // A framing that works again after its merge is in its first step again: its report was sent back, or the human has written.
  const back = () => line.some((it) => tx.get('SELECT 1 FROM report WHERE session = ? AND at >= ?', it, merge)
    || wrote({ all: tx.all, get: tx.get }, tx.get('SELECT * FROM session WHERE address = ?', it), merge) === 'human');
  if (type === 'framing' && merge !== undefined && !back()) step = 1;
  if (type === 'run' && check !== undefined) {
    const checkedSince = merge === undefined || each(log.by, line).some(({ act, at }) => act === 'task-check' && at > merge);
    step = checkedSince ? 1 : 2;
  }
  const measured = type !== 'talk' && !again;
  const bounds = boundsOf(type, start, check, merge);
  // Nothing works on it until the human tries it, or says to merge it.
  const putOff = type === 'run' && !waiting && !stopped && session.turn === 0 && Boolean(putOffTrial(tx, address));
  const began = measured && !putOff ? bounds[step] : undefined;

  const claimed = (log.by.get(address) ?? []).findLast(({ act }) => act === 'claim')?.at;
  let since = began ?? claimed ?? start;
  const trial = waiting && !gate && !dialog ? waitingTrial(tx, address) : undefined;
  if (waiting) since = dialog?.since ?? trial?.at ?? Math.min(...gates.map(({ asked_at: at }) => at));

  const words = {
    run: ['writes the change', isReviewed(row) ? 'is reviewed' : 'checks and corrects', 'merged, reports'],
    framing: ['frames the plan', 'landed, reports'],
    talk: ['talks with you'],
  }[type][step];
  const onTurn = heavy?.works.some((work) => work.session === address && !['works', 'killed'].includes(work.state));
  const named = gate ? `G${gate.id} (${gate.type})` : dialog?.tool ?? 'a trial';
  let said = onTurn ? 'waits for its turn' : words;
  if (again) said = again;
  if (answered) said = `${named} is answered, not counted yet`;
  if (waiting) said = `waits for you: ${named}`;
  if (putOff) said = 'its trial is put off';
  if (stopped) said = stopped;

  let ends = type === 'talk' && !stopped && !again ? 'when you say' : 'no estimate';
  const why = [];
  const text = run && tryOr(() => planAt(run.repo, run.revision), null);
  if (run && !text) why.push('its plan cannot be read');
  else if (!again && !stopped && began !== undefined) {
    const elapsed = worked(began, now, waitsOf(tx, log, line, now, dialog?.since));
    const minutes = step === 0 ? text?.estimate?.minutes : undefined; // only a run has a text
    let range;
    if (minutes !== undefined && elapsed <= minutes * MINUTE) {
      const left = (times) => minutes * times * MINUTE - elapsed;
      range = { low: left(1), high: left(1.5), why: `its estimate, ${minutes} min` };
    } else {
      range = rangeOf(pastOf(tx, log, type, address, now), step, elapsed, type);
    }
    if (range.low !== undefined) ends = endsText(range, now, waiting);
    why.push(range.why);
  }
  if (text && !(type === 'run' && step === 2) && toTry(tx, run, text)) why.push('you try it before the merge');
  return { since: since === undefined ? '' : timeAt(since, now), ends, step: said, why: why.join('; ') };
}

// The table of the sessions at work, and the line of those that have reported.
function sessionsText(tx, now, several) {
  const rows = tx.all("SELECT * FROM session WHERE type <> 'orchestrator' AND state IN ('launched', 'active') ORDER BY rowid");
  const log = logOf(tx);
  // What cannot be read says nothing: its waits are then not shown.
  const heavy = tryOr(() => heavyState(tx.dir), undefined);
  const runs = liveRuns(tx);
  const lines = rows.map((row) => {
    const label = several ? ` (${labelOf(tx, row.repo)})` : '';
    const name = `${row.address} ${row.type} ${row.name}${label}`;
    try {
      const run = runs.find(({ session }) => session === row.address);
      const found = atWork(tx, row, { log, run, heavy, now });
      return [name, found.since, found.ends, found.step, found.why];
    } catch (error) {
      return [name, '', 'no estimate', 'cannot be read', oneLine(error.message).slice(0, 60)];
    }
  });
  const reported = tx.all("SELECT address FROM session WHERE type <> 'orchestrator' AND state = 'reported' ORDER BY rowid")
    .map(({ address }) => address);
  return [
    lines.length ? table(['Session', 'Since', 'Ends', 'Step', 'Why'], lines) : 'no session is at work',
    ...(reported.length ? [`finished, or stopped by a report: ${reported.join(', ')}: see jorch status`] : []),
  ];
}

// ---- The queue ----

// What holds a plan of the queue, and whether that is the human.
function heldBy(tx, plan, seen, now) {
  const wait = waits(tx, plan, tx.dir, true, seen, now);
  if (!wait) return ['can start', ...shares(tx, plan).map(({ session }) => `shares files with ${session}`)].join(', ');
  const { code, reason } = wait;
  if (code === 'no-slot') return 'waits for a slot';
  if (wait.declined) return `waits for tomorrow: you said to wait (G${wait.declined})`;
  if (code === 'revision-changed') return 'waits for you: it changed, it needs a new go';
  if (code === 'prerequisite') {
    const lost = needs(tx, plan, wait, true);
    if (lost) return `waits for you: ${lost.reason}`;
    return `waits for ${missingOf(tx, plan.repo, planAt(plan.repo, plan.revision).requires).join(', ')}`;
  }
  if (code === 'instructed') {
    const { id, ends } = holding(tx, { repo: plan.repo, id: plan.id });
    return ends ? `held by I${id} until ${timeAt(ends, now)}` : `waits for you to lift I${id}`;
  }
  return `waits for you: ${reason}`;
}

function queueText(tx, now, several, seen) {
  const plans = queued(tx).map((plan, rank) => {
    const label = several ? ` (${labelOf(tx, plan.repo)})` : '';
    return [rank + 1, `${plan.name}${label}`, heldBy(tx, plan, seen, now)];
  });
  const total = tryOr(() => slotsOf(tx.dir), 'unknown');
  const taken = `queue, in the order of your gos: ${slotRuns(tx).length} of ${total} slots taken`;
  const ready = tx.all('SELECT * FROM repo ORDER BY label').flatMap((repo) => {
    const found = readyPlans(tx, repo).map(({ id }) => id);
    return found.length ? [`${found.join(', ')}${several ? ` (${repo.label})` : ''}`] : [];
  });
  return [
    ...(plans.length ? [taken, table(['', 'Plan', 'Held by'], plans)] : []),
    ...(ready.length ? [`ready, wait for your go: ${ready.join('; ')}`] : []),
  ];
}

// ---- The Claude quota ----

const NOT_READ = 'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update';

// What the ceiling of the day adds to the line: its share, whether it is passed, and what the human has said of today.
function ceilingText({ quota, off, wrong, set, yes, no, above }) {
  if (off) return '';
  if (wrong) return `; no ceiling is applied: ${oneLine(wrong)}`;
  let share = quota.ceiling === undefined ? '' : `; today's ceiling: ${ceilingShare(quota)}`;
  if (set) share = set.to === 100 ? `; no ceiling today, as you set (G${set.id})` : `${share}, as you set (G${set.id})`;
  if (above) share += ', passed';
  if (yes) return `${share}; you said to go on until midnight (G${yes.id})`;
  if (no) return `${share}; you said to wait until tomorrow (G${no.id})`;
  return above ? `${share}: the orchestrator asks you before a launch` : share;
}

// The line of the quota: what is used, never what is left.
function quotaText(ceiling, now) {
  const { usage: found, error, stale } = ceiling.quota;
  const said = ceilingText(ceiling);
  if (error) return `Claude quota: unknown: ${error}${said}`;
  if (!found) return `${NOT_READ}${said}`;
  const { five_hour: five, seven_day: week } = found;
  const hours = five?.resets > now ? `5 hours: ${percent(five.used)} used; reset ${moment(five.resets, now)}` : '';
  const line = (at, text) => `Claude quota, read ${moment(at, now)}: ${text}${said}${hours && `. ${hours}`}`;
  if (!week) return line(five.at, 'the week not read yet');
  const { start } = dayStart(week, undefined, now);
  if (!start) return line(week.at, `the week was reset ${dated(week.resets)}, and nothing of it was read since`);
  const points = Math.max(0, Math.round(week.used - start.used));
  // Read on a former day and worked since, what was used today is not known.
  const today = stale && week.at < midnight(now) ? '' : `, ${points} point${points === 1 ? '' : 's'} of it today`;
  const since = stale ? '; not read since, and sessions have worked since' : '';
  return line(week.at, `${percent(week.used)} of the week used${today}; reset ${dated(week.resets)}${since}`);
}

// The whole text, as of `now`. `openai`: the reading of the OpenAI quota, when there is one to show.
export function etaText(tx, now, openai) {
  const several = tx.get('SELECT count(*) AS n FROM repo').n > 1;
  const ceiling = ceilingOf(tx, tx.dir, now); // the file is read once, for the line and for the queue
  const queue = queueText(tx, now, several, new Map([['quota', ceiling]]));
  const quotas = [quotaText(ceiling, now), ...(openai ? [openaiLine(openai, now)] : [])].join('\n');
  return [`sessions at work, at ${clock(now)}`, ...sessionsText(tx, now, several), quotas, ...queue].join('\n\n');
}

// A wrong setting leaves the OpenAI quota out, and the rest of the text stays.
function openaiFor(dir) {
  const opencode = tryOr(() => settingsOf(dir).opencode, undefined);
  return isSetting(opencode) && readsQuota(opencode, opencode.model) ? openaiUsage(dir) : undefined;
}

// A registry is read only: not even upgraded, which any other command does.
export async function eta() {
  const registry = openRegistry({ readOnly: true });
  const found = tryOr(() => registry.get('SELECT schema FROM meta').schema, 0);
  if (found < SCHEMA) refuse('old-registry', 'the registry is older than jorch, and eta does not upgrade it: run jorch status');
  const openai = await openaiFor(registry.dir);
  return etaText(registry, Date.now(), openai);
}
