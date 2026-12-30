// What `jorch status` shows, as text and as JSON: the sessions, what waits for the human, the queue, and what forbids each closure.
import { join } from 'node:path';
import { Refusal, loadAdapters, oneLine, restartCommand, resumeCommand, shownJson, shownLines, tryOr } from './config.mjs';
import { settle } from './ending.mjs';
import { holdBack, wrote } from './finished.mjs';
import { aheadOf, planOf } from './gates.mjs';
import { inFlight } from './git.mjs';
import { inForce } from './guard.mjs';
import { heavyLine, heavyState } from './heavy.mjs';
import { asks, isAlive, turnRuns } from './hold.mjs';
import { releaseFailed } from './launch.mjs';
import { checkClosure, orderFor, rowsOf } from './lifecycle.mjs';
import { looked, observedState, transcriptOf } from './observed.mjs';
import { CLOSES, observe } from './pending.mjs';
import { estimateText, levelOf, planAt, readyPlans } from './plan.mjs';
import { standing } from './push.mjs';
import { LINE, openRegistry } from './registry.mjs';
import { isOpen, labelOf, lacks, liveRuns, refOf } from './repo.mjs';
import { openRequests } from './request.mjs';
import { holders, queued, shares, slotRuns, slotsOf, waits } from './slots.mjs';
import { idleLine, idleTrials, mergedTrials, momentFor, openTrials, tryCommand, waitingTrial } from './trials.mjs';

const { contextSize, dialogWaits } = await loadAdapters();

// A refusal is what the status says of the closure; anything else is a defect. One that says `nothing now` holds a notice.
const closureOf = (registry, address) => Promise.try(checkClosure, registry, address).then(() => `jorch close ${address}`,
  (error) => {
    if (!(error instanceof Refusal)) return Promise.reject(error);
    if (error.held !== undefined) holdBack(registry, address, error.held);
    return `refused: ${error.code}: ${error.message}`;
  });

const orchestratorGone = (row, command) =>
  ({ kind: 'orchestrator', about: row.address, text: `the orchestrator is gone: ${command(row)}`, since: null, closes: null });

// What is asked for the work of a plan, which its next start gives, and its estimate; null as well when its text cannot be read.
const askedOf = (tx, plan) => tryOr(() => {
  const text = planAt(plan.repo, plan.revision);
  const { tier, effort, writer } = levelOf(tx, plan, text);
  return { tier, effort, writer, estimate: text.estimate };
}, { tier: null, effort: null, writer: null, estimate: null });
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
  const since = dialog.since ?? (observed === 'waiting' ? gated() ?? waitingTrial(registry, address)?.at ?? null : null);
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

const aheadLine = ({ gate, ends }) => `yes given ahead G${gate}: each finished talk, framing and run whose work is all on the \
trunk, and each former orchestrator, may be closed without a question, \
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
  // Not one that comes after a merge still to be made.
  const shownTrials = [...openTrials(registry).filter((row) => momentFor(registry, row) === 'before'), ...mergedTrials(registry)];
  const trials = shownTrials.map((row) => ({
    session: row.session, plan: refOf(registry, row), repository: repos.find(({ path }) => path === row.repo)?.name, commit: row.head,
    command: tryCommand(row.session), since: row.at, tried: row.tried_at !== null, putOff: !row.merge && row.later_at !== null,
    why: row.later, merge: JSON.parse(row.merge),
  }));
  human.push(...trials.filter(({ session, merge }) => !merge && waitingTrial(registry, session))
    .map(({ session, plan, command, since }) =>
      ({ kind: 'trial', about: session, text: `to try (${plan}): ${command}`, since, closes: null })));
  const pushes = standing(registry); // read in git and in the state folder: no call to the network
  human.push(...pushes.human);
  human.sort((one, other) => (one.since ?? Infinity) - (other.since ?? Infinity)); // the oldest first
  // A launch killed between the release of a failed start and its own reservation leaves a plan that nothing else names.
  const seen = new Map();
  const plans = queued(registry).map((plan) => queuedPlan(registry, plan, seen));
  const live = slotRuns(registry);
  const rest = liveRuns(registry).filter((run) => !live.some(({ session }) => session === run.session));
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
  if (json) return shownJson({ human, trials, repos, sessions, plans, requests, instructions, problems, slots, heavy, ahead, announced, ready });
  const taken = live.length ? `, held by ${holders(registry, live)}` : '';
  const count = live.length || plans.length || rest.length ? [`slots: ${slots.used} of ${slots.total ?? 'unknown'}${taken}`] : [];
  if (rest.length) count.push(`without a slot, their trial is put off: ${holders(registry, rest)}`);
  // Cleaned as a whole, whatever part a text comes from.
  return shownLines([
    ...human.map(({ about, text, since, closes }) =>
      `waits for you, ${about}: ${text.split('\n')[0]}${when(since)}${closes ? `, ${closes}` : ''}`),
    ...sessions.flatMap((one) => shown(one, repos.length > 1, orders)), ...(ahead ? [aheadLine(ahead)] : []),
    ...instructions.map((one) => instructionLine(registry, one)),
    ...requests.map(requestLine), ...count, ...plans.map(planLine), ...idleTrials(registry).map((row) => idleLine(registry, row)),
    ...(heavy?.works.length ? [heavyLine(heavy)] : []),
    ...announced.map(({ gate, plan, closes }) =>
      `announced, still open: G${gate} ${plan ?? (closes ? `(to close ${closes.join(', ')})` : '(a need)')}`),
    ...ready.map(({ name, file }) => `ready, no go: ${name} (${file})`), ...pushes.lines, ...problems,
  ].join('\n') || 'no session is open');
}
