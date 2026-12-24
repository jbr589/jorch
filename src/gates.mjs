// The gates: closed questions that only the human decides, in the session that asked them. The harness asks the question that
// `ask` returns, and its hook gives what the human chose to `answer`.
import { isDeepStrictEqual } from 'node:util';
import { orRefuse, refuse } from './config.mjs';
import { consult, targetOf } from './decide.mjs';
import { headOf, inFlight } from './git.mjs';
import { decided, holding, outdated, said } from './instruction.mjs';
import { findPlan, levelOf, locate, planAt, readPlan, revisionOf } from './plan.mjs';
import { levelText, modelOf } from './policy.mjs';
import { checkOrchestrator, notify, ownRun } from './registry.mjs';
import { checkFolder, labelOf, refOf, repoFor } from './repo.mjs';
import { jsonIn, textIn } from './secrets.mjs';
import { goNext, waits } from './slots.mjs';

// The question, then the options: label, act that it allows, description. The recommended one comes first, with the mark that
// the question tool wants in its label: were the agent to add it, the answer would no longer match.
const TYPES = {
  go: [
    ({ revision, level }, plan) => `Give the go to plan ${plan.ref} (${plan.path}, revision ${revision.slice(0, 12)})?${level}`,
    ['Give the go (Recommended)', 'go', 'It may be launched, then merged into the trunk once green, at this revision only.'],
    ['Not now', null, 'Nothing starts, and a go already given is withdrawn: nothing more is merged.'],
  ],
  arbitration: [
    ({ session }, plan) => `The task of plan ${plan.ref} failed twice in ${session}. What now?`,
    ['Rewrite the plan (Recommended)', 'withdraw', 'The go is withdrawn and the session closed; its branch is kept.'],
    ['Abandon the plan', 'abandon', 'The plan is given up for good and the session closed; its branch is kept.'],
  ],
  acceptance: [
    ({ session, subject }, plan, trial) => `Accept the work of plan ${plan.ref}, commit ${subject.slice(0, 12)} of ${session}? \
Nothing is merged yet.\n\n${trial}`,
    ['Accept it (Recommended)', 'accept', 'This commit, and no other, may be merged into the trunk once green there.'],
    ['Not as it is', null, 'Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again.'],
  ],
  closure: [
    ({ session }, plan) => `Close session ${session} (plan ${plan.ref})?`,
    ['Close it (Recommended)', 'close', 'Its merged work is removed. If the plan is not done, all is kept and the go withdrawn.'],
    ['Keep it open', null, 'The session goes on, and its report will have to be filed again.'],
  ],
};
// The go of a need: of no plan, so its target is the need and its subject the type of session to start.
const NEED = [
  ({ target, subject, label, level }) =>
    `Give the go to start a ${subject}${label ? ` in ${label}` : ''} for this need?${level}\n${target}`,
  ['Give the go (Recommended)', 'go', 'One session may be started for this need.'],
  ['Not now', null, 'Nothing starts, and a go already given for this need allows nothing.'],
];
// The restriction of several sessions, which `jorch instruct` words, or its end.
const CONFIRM = [
  ['Confirm it (Recommended)', 'activate', 'jorch refuses what it blocks, until it ends or you lift it.'],
  ['Not now', null, 'Nothing is restricted.'],
];
const LIFT = [
  ['Lift it (Recommended)', 'lift', 'Its refusals go; nothing else comes back.'],
  ['Keep it', null, 'It stays in force.'],
];
// The closure of a session without a run.
const END = [
  ({ session }) => `Close session ${session}?`,
  ['Close it (Recommended)', 'close', 'Its worktree goes, ignored files too; with work that is not merged, all is kept.'],
  TYPES.closure[2],
];

// The closure of the former orchestrator, asked by the one who holds its job: its target is not the session that asks.
const FORMER = [
  ({ target }) => `Close ${target}, the former orchestrator? Its conversation is kept. \
Look at its window first: jorch show ${target}`,
  ['Close it (Recommended)', 'close', 'Its harness, and what it left running, are stopped. Nothing is deleted.'],
  ['Keep it open', null, 'It stays relieved: it has no right left.'],
];
// The same, given ahead for each one relieved from then on: its target is the role, its subject its end, or nothing.
const AHEAD = [
  ({ subject }) => `From now on, close each orchestrator that has handed its job over, without asking you? \
It holds until ${subject ? new Date(subject) : 'you take it back'}.`,
  ['Close them (Recommended)', 'ahead', 'What each one left running is stopped, its conversation is kept, and you are told. \
You are asked all the same if you wrote there after its note.'],
  ['Ask me each time', null, 'Nothing is closed without a question, and a yes given ahead before is over.'],
];

const liveRun = (tx, plan) => tx.get('SELECT * FROM run WHERE plan = ? AND live = 1', plan);
const shown = (gate) => JSON.parse(gate.options).map(([label, , description]) => ({ label, description }));
// A plan with the trunk of its repository, and its full name, `ref`.
export function planOf(tx, id) {
  const row = tx.get('SELECT plan.*, repo.trunk FROM plan JOIN repo ON repo.path = plan.repo WHERE id = ?', id);
  return { ...row, ref: refOf(tx, row) };
}

// A choice of design or scope, which the session words itself. It allows no act: the answer is only recorded.
function choice(file) {
  const { about, subject, question, options } = jsonIn('bad-question', file);
  const list = Array.isArray(options) ? options.map(Object) : [];
  const texts = [about, subject, question, ...list.flatMap(({ label, description }) => [label, description])];
  const worded = texts.every((text) => typeof text === 'string' && text.trim()) && list.length >= 2 && list.length <= 4;
  // T marks the first one, whatever the session wrote.
  const labels = worded ? list.map(({ label }) => label.replace(/ \(Recommended\)$/, '')) : [];
  if (new Set(labels).size < Math.max(list.length, 2)) {
    refuse('bad-question', `${file} gives about, subject, question, two to four options: a label of its own, a description`);
  }
  const marked = labels.map((label, rank) => [`${label}${rank ? '' : ' (Recommended)'}`, null, list[rank].description]);
  return { about: about.trim(), subject: subject.trim(), question, options: marked };
}

// The work that the human is to try: the commit that the run would merge now. An unanswered question about another one is over,
// unless the human is reading it. So is what the run was told of the former answers: it has acted on them.
function trialOf(tx, actor) {
  const { id, plan, name, revision, repo, trunk, worktree } = ownRun(tx, actor);
  const none = `plan ${refOf(tx, { repo, name })} asks for none: once reviewed, jorch integrate`;
  if (!planAt(repo, revision).acceptance) refuse('no-acceptance', none);
  const head = headOf(worktree);
  const merged = tx.get("SELECT 1 FROM integration WHERE run = ? AND head = ? AND state = 'integrated'", id, head);
  if (merged) refuse('already-merged', `${head} is on ${trunk} already: go on to the report; what is missing is a new plan`);
  const checked = tx.get("SELECT checked_commit AS at FROM task WHERE run = ? AND state = 'done'", id)?.at;
  if (checked !== head) refuse('not-checked', `the task is not checked green at ${head}: jorch task check`);
  const { files } = inFlight(repo, worktree, trunk, false);
  if (files.length) refuse('not-checked', `files not committed: take them out, or commit and check them: ${files.join(', ')}`);
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND tool_use IS NULL
    AND subject <> ? AND (SELECT dialog ->> 'tool' FROM session WHERE address = gate.session) IS NOT 'AskUserQuestion'`,
  actor.session, head);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND recipient = ?", actor.session);
  return { plan, revision, target: name, subject: head };
}

// The gate by which the human accepts this very commit, when its plan asks for it. The last question about it counts, whatever
// came of it: open, or answered and not judged yet, it already takes a former yes back. So does a go given since.
export function checkAccepted(tx, { plan, name, repo, revision, head }) {
  if (!planAt(repo, revision).acceptance) return undefined;
  const about = "type = 'acceptance' AND plan = ? AND revision = ? AND subject = ?";
  const last = tx.get(`SELECT * FROM gate WHERE ${about} ORDER BY id DESC`, plan, revision, head);
  const { at } = tx.get("SELECT max(decided_at) AS at FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ?", plan);
  if (last?.decision === 'accept' && last.decided_at > at) return `G${last.id}`;
  const again = 'run this again, and if nothing changes, end your turn: jorch tells you what it gives';
  if (last?.state === 'asked' && last.answer) refuse('not-accepted', `the answer to G${last.id} is not judged yet: ${again}`);
  const found = last ? ` (last question: G${last.id}, ${last.answer ?? last.state})` : '';
  const ref = refOf(tx, { repo, name });
  const needs = `plan ${ref} needs the yes of the human to this very commit, ${head.slice(0, 12)}, since its last go`;
  return refuse('not-accepted', `${needs}${found}: jorch gate ask acceptance --file <what to try>`);
}

// The last question counts, whatever came of it: asked again, it has ended the former yes. It is about the role, so whatever the
// repository of who asked it.
const lastAhead = (tx) => tx.get("SELECT * FROM gate WHERE type = 'closure' AND target = 'S0' ORDER BY id DESC");
// The yes given ahead that is in force at `now`, or undefined.
export function aheadOf(tx, now = Date.now()) {
  const last = lastAhead(tx);
  return last?.decision === 'ahead' && !(Date.parse(last.subject) <= now) ? last : undefined;
}

// What a new gate is about: a session asks about itself or words a choice, the orchestrator asks the go of a plan or of a need,
// whatever its repository.
function about(tx, actor, type, { file, need, kind, repo: named, own, proposal, of, until }) {
  if (type === 'instruction') {
    if (!proposal) refuse('gate-type', 'an instruction is asked by jorch instruct');
    return { target: proposal.target, subject: proposal.subject };
  }
  if (own) return { ...targetOf(tx, own.about), subject: own.subject };
  if (type === 'acceptance') return trialOf(tx, actor);
  if (type === 'arbitration') {
    const { plan, revision } = ownRun(tx, actor);
    return { plan, revision, target: actor.session };
  }
  if (type === 'closure' && until !== undefined) {
    checkOrchestrator(tx, actor);
    const subject = until && orRefuse('bad-end', `${until} is not a date`, () => new Date(until).toISOString());
    tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND target = 'S0' AND state = 'asked' AND tool_use IS NULL
      AND subject <> ?`, subject);
    return { target: 'S0', subject };
  }
  if (type === 'closure' && of) {
    checkOrchestrator(tx, actor);
    if (of === 'S0') refuse('not-relieved', `${of} is not a relieved orchestrator`); // the target of the one ahead
    return { target: of };
  }
  if (type === 'closure') {
    const run = tx.get('SELECT plan, revision FROM run WHERE session = ? AND live = 1', actor.session);
    return { ...run, target: actor.session };
  }
  checkOrchestrator(tx, actor);
  if (need !== undefined) return { target: need, subject: kind, repo: repoFor(tx, actor, named).path };
  const { path: repo, trunk, file: asked } = locate(tx, file);
  const { id: name, path, revision } = readPlan(repo, trunk, asked, (it) => refOf(tx, { repo, name: it }));
  tx.run('INSERT INTO plan (repo, name, path) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', repo, name, path);
  const plan = tx.get('SELECT * FROM plan WHERE repo = ? AND name = ?', repo, name);
  if (plan.path !== path) {
    const moved = !revisionOf(repo, trunk, plan.path) && !liveRun(tx, plan.id);
    if (!moved) refuse('plan-id-taken', `the id ${refOf(tx, plan)} belongs to ${plan.path}`);
    tx.run('UPDATE plan SET path = ? WHERE id = ?', path, plan.id);
  }
  return { plan: plan.id, revision, target: name };
}

// The decision of the human on a run that failed twice, as long as it is to be carried out.
export const pendingArbitration = (tx, session) =>
  tx.get(`SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0
    AND decision IS NOT NULL`, session); // a choice of design is nothing to carry out

// Why this gate cannot be asked, or can no longer be decided: [code, reason]. Checked again when the answer comes.
function obstacle(tx, { type, session, plan: id, revision, target, subject }) {
  if (type === 'instruction') return outdated(tx, { target, subject });
  if (type === 'closure' && target === 'S0') {
    return Date.parse(subject) <= Date.now() ? ['bad-end', `its end, ${subject}, has passed`] : null;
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

// What the question of a go says of the level: who writes the work of a plan, and what this replaces; for a need, what is asked.
function levelLine(tx, { plan: id, revision, repo }, asked) {
  const text = id ? planAt(repo, revision) : {};
  const next = levelOf(tx, { id, revision }, text, asked);
  for (const level of [next, text]) modelOf(level); // refused before the human is asked, the text even when another one is given
  if (!id) return next.tier ?? next.effort ? `\nThe session: ${levelText(next)}.` : '';
  const [what, was] = [next, levelOf(tx, { id, revision }, text)].map(levelText);
  const run = what !== was && liveRun(tx, id);
  const changed = `${what === was ? '' : `, instead of ${was}`}.${run ? ` ${run.session} has it from its next resume.` : ''}`;
  return `\nWrites the work: ${text.role}, ${what}${changed}`;
}

// Records the gate and returns the input of the question tool, to be passed on as it is. An open gate is asked again unchanged, but
// for its level. `rival`, of the adapter, says when a setting of the harness wins over the effort.
export function ask(registry, actor, type, file, { need, again, proposal, tier, effort, rival, ...more } = {}) {
  const known = type === 'instruction' || Object.hasOwn(TYPES, type);
  if (!known) refuse('gate-type', `this version asks ${Object.keys(TYPES).join(', ')}, not ${type}`);
  if (!actor.session) refuse('no-session', 'a gate is asked by a session, where the human answers it');
  const own = type === 'arbitration' && file ? choice(file) : null;
  const trial = type === 'acceptance' ? textIn(file) : '';
  return registry.write(actor, 'gate-ask', (tx, event) => {
    const what = about(tx, actor, type, { file, need, own, proposal, ...more });
    const asked = { plan: null, revision: null, subject: '', ...what };
    const plan = asked.plan && planOf(tx, asked.plan);
    const repo = asked.repo ?? plan?.repo ?? tx.get('SELECT repo FROM session WHERE address = ?', actor.session).repo;
    const gate = { type, session: actor.session, ...asked, repo };
    const why = obstacle(tx, gate);
    if (why) refuse(...why);
    const { session, revision, target, subject } = gate;
    const open = "session = ? AND type = ? AND repo = ? AND target = ? AND subject = ? AND state = 'asked'";
    const key = [session, type, repo, target, subject];
    tx.run(`UPDATE gate SET state = 'lapsed' WHERE ${open} AND revision IS NOT ?`, ...key, revision);
    const given = tx.get(`SELECT id FROM gate WHERE ${open} AND tool_use IS NOT NULL`, ...key);
    if (given) refuse('answered', `G${given.id} has an answer not judged yet: end your turn, jorch tells what it gives`);
    const added = own ? consult(tx, gate, tx.get(`SELECT asked_at FROM gate WHERE ${open}`, ...key), again) : '';
    const end = target === session ? END : target === 'S0' ? AHEAD : FORMER;
    const fixed = need !== undefined && type === 'go' ? NEED : type === 'closure' && !plan ? end : TYPES[type];
    const stated = proposal && [() => proposal.question, ...(proposal.lift ? LIFT : CONFIRM)];
    const [question, ...options] = own ? [() => own.question + added, ...own.options] : stated ?? fixed;
    const line = type === 'go' ? levelLine(tx, gate, { tier, effort }) : '';
    const wins = line && rival?.(repo, tx.get('SELECT trunk FROM repo WHERE path = ?', repo).trunk);
    const text = question({ ...gate, label: labelOf(tx, repo), level: wins ? `${line}\n${wins}` : line }, plan, trial);
    const sql = `INSERT INTO gate (session, type, repo, target, subject, plan, revision, question, options, tier, effort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET asks = asks + 1, question = excluded.question,
      options = excluded.options, tier = excluded.tier, effort = excluded.effort`;
    tx.run(sql, ...key, asked.plan, revision, text, JSON.stringify(options), tier ?? null, effort ?? null);
    const row = tx.get(`SELECT * FROM gate WHERE ${open}`, ...key);
    event.object = `G${row.id}`;
    if (again) event.detail = { again };
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-unanswered' AND object = ?", event.object);
    if (type === 'closure') tx.run("UPDATE notice SET handled = 1 WHERE kind = 'closure-needed' AND object = ?", session);
    return { questions: [{ question: row.question, header: event.object, options: shown(row), multiSelect: false }] };
  });
}

// A go answered and not judged yet must not give afterwards what is taken back now: its gate lapses, for those answered up to
// `until`, the time of what takes it back. Returns how many there were.
function drop(tx, column, value, why, until = Number.MAX_SAFE_INTEGER) {
  const sql = `SELECT * FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL AND decided_at <= ? AND ${column} = ?`;
  return tx.all(sql, until, value).map((gate) => lapse(tx, gate, why)).length;
}

// What `gate` asks for undoes a go. One given after it and not judged yet has to be read first: it may forbid it.
export function checkNewerGo(tx, plan, { decided_at: at }) {
  const sql = "SELECT id FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL AND plan = ? AND decided_at > ?";
  const newer = tx.get(sql, plan.id, at);
  if (newer) refuse('answered', `G${newer.id} is a go given since, and not judged yet: try later`);
}

// The go of a need that is taken back: the answer stays in the log and allows nothing more.
function takeBack(tx, id) {
  tx.run('UPDATE gate SET decision = NULL WHERE id = ?', id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object = ?", `G${id}`);
}

// Withdraws the go of a plan, if there is one. The attempt number stays: the session may still report, and be closed.
export function withdrawGo(tx, plan, why = `the human has withdrawn the go of plan ${refOf(tx, plan)}`, until) {
  const { id, repo, name, state } = plan;
  const dropped = drop(tx, 'plan', id, why, until);
  if (!['queued', 'running'].includes(state)) return dropped > 0;
  tx.run("UPDATE plan SET state = 'no go' WHERE id = ?", id);
  tx.run("UPDATE gate SET state = 'lapsed' WHERE type = 'acceptance' AND state = 'asked' AND plan = ?", id);
  const answers = "SELECT 'G' || id FROM gate WHERE type = 'acceptance' AND plan = ?"; // a yes ends with the go
  tx.run(`UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object IN (${answers})`, id);
  const wait = 'nothing starts before a new go (jorch gate ask go <plan file>); only the human abandons its live run';
  const [run, object] = [liveRun(tx, id), `${name} in ${repo}`]; // two repositories may have a plan of this name
  // Landed or not: the call that was to say it may have been killed.
  const merged = "SELECT max(id), \"merge\" AS it FROM integration WHERE run = ? AND state IN ('prepared', 'integrated')";
  const { it: merge } = tx.get(merged, run?.id ?? null);
  notify(tx, 'S0', 'go-withdrawn', object, merge ? `${why}. Its merge ${merge} stays on the trunk if it is there` : why, wait);
  const stop = 'start and integrate nothing more; commit what you have, and report blocked if you have not reported';
  if (run) notify(tx, run.session, 'go-withdrawn', object, why, stop);
  return true;
}

// Applies a decision, and says what is left to do.
function apply(tx, gate, decision) {
  const { id, type, session, repo, plan, revision, target, decided_at: at, executed } = gate;
  if (type === 'instruction') return decided(tx, gate, decision);
  if (executed) return 'nothing to do: a go given since has taken it back'; // judged after that go
  if (type === 'arbitration') return decision ? `run jorch abandon ${session}` : 'nothing to do';
  if (type === 'go' && !plan) {
    // Whatever the answer, it replaces the ones given before on the same need, there.
    const former = `SELECT id FROM gate WHERE type = 'go' AND plan IS NULL AND repo = ? AND target = ? AND decision IS NOT NULL
      AND id <> ?`;
    for (const row of tx.all(former, repo, target, id)) takeBack(tx, row.id);
    const held = holding(tx, { repo }); // then `followNeeds` keeps it true
    return decision ? goNext(`--gate ${id}`, held && said(held)) : 'nothing to do';
  }
  if (type === 'acceptance') return decision ? 'run jorch integrate' : 'have it corrected, then ask again';
  if (decision === 'ahead') return 'nothing to do yet: from now on, jorch takeover tells each new holder what to close';
  if (decision === 'close') return `run jorch close ${target}`;
  if (decision === 'go') {
    const run = liveRun(tx, plan);
    const next = run ? 'running' : 'queued';
    tx.run('UPDATE plan SET state = ?, revision = ?, attempts = 0 WHERE id = ?', next, revision, plan);
    // It takes back what was decided or told before it: the live run must be neither abandoned nor closed, nor stop by itself.
    const taken = "(type = 'closure' OR type = 'arbitration' AND subject = '')"; // not a choice of design
    // Answered before this go, judged or not yet: what the human has said after it stays, whenever it was judged.
    const before = "(state = 'decided' OR tool_use IS NOT NULL) AND ifnull(decided_at, 0) <= ?";
    tx.run(`UPDATE gate SET executed = 1 WHERE ${taken} AND ${before} AND plan = ?`, at, plan);
    const told = `SELECT 'G' || id FROM gate WHERE type <> 'go' AND (type <> 'arbitration' OR subject = '')
      AND ifnull(decided_at, 0) <= ? AND plan = ? UNION SELECT name || ' in ' || repo FROM plan WHERE id = ?`;
    tx.run(`UPDATE notice SET handled = 1 WHERE kind IN ('gate-decided', 'go-withdrawn') AND object IN (${told})`, at, plan, plan);
    const given = planOf(tx, plan);
    if (!run) return goNext(given.ref, waits(tx, given, tx.dir)?.reason);
    const { state } = tx.get('SELECT state FROM session WHERE address = ?', run.session);
    const act = `run jorch ack ${run.session} --send-back "the go is given again", or it stays on its report. Then `;
    // Closed: an abandon had begun before this go, and leaves the plan in the queue.
    const later = "SELECT 1 FROM gate WHERE session = ? AND decision IN ('close', 'abandon') AND decided_at > ?";
    const first = state === 'reported' && !tx.get(later, run.session, at) ? act : '';
    return `${first}${run.session} may go on, resume it if interrupted; if closed, jorch launch ${given.ref}`;
  }
  if (type === 'go') withdrawGo(tx, planOf(tx, plan), undefined, at);
  if (type === 'closure') {
    // Refused, it sends the session that asked back to work. Never a target: a former orchestrator would get its rights back.
    tx.run("UPDATE session SET state = 'active' WHERE address = ?", session);
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
  }
  return 'nothing to do';
}

function lapse(tx, gate, reason) {
  const id = `G${gate.id}`;
  tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
  const [to, what] = [gate.type === 'go' ? 'S0' : gate.session, `${id} (${gate.type}) has lapsed: ${reason}`];
  const same = gate.type === 'instruction' ? 'jorch instruct' : 'jorch gate ask';
  notify(tx, to, 'gate-lapsed', id, what, `if the question still stands, ask it again with ${same}`);
}

// Decides an answer received, once the conversation is read: `said` is what it says of the call, undefined when no row of it can
// be found. A hook that has answered leaves `hook` as `source`, whatever it has written in the answer: refused. The human in the
// dialog, in a terminal or by Remote Control, leaves `user_temporary`. Anything else is counted, and the human is told that
// nothing proves it.
export function judge(tx, found, said) {
  const gate = tx.get("SELECT * FROM gate WHERE id = ? AND state = 'asked' AND tool_use = ?", found.id, found.tool_use);
  if (!gate) return; // judged, taken back or lapsed meanwhile
  const { source, questions, noted } = said ?? {};
  const [id, to] = [`G${gate.id}`, gate.type === 'go' ? 'S0' : gate.session];
  const set = (columns, ...values) => tx.run(`UPDATE gate SET ${columns} WHERE id = ?`, ...values, gate.id);
  const given = `the answer "${gate.answer}" to ${id} (${gate.type}, ${gate.session})`;
  if (source === 'hook') {
    set('answer = NULL, tool_use = NULL, decided_at = NULL, executed = 0');
    const next = `tell the human to remove the hook that answers AskUserQuestion, and end your turn: ${id} is asked again after that`;
    return notify(tx, to, 'gate-unanswered', id, `${given} comes from a hook, not from the human: it is not counted`, next);
  }
  const why = obstacle(tx, gate);
  if (why) return lapse(tx, gate, why[1]);
  const [, decision] = JSON.parse(gate.options).find(([label]) => label === gate.answer);
  // The id of the call tells the reader of the transcript that the human only answered gates: not so with a text or a note.
  // Without a row nothing tells it, and the answer is counted as it is.
  const alone = !said || !noted && tx.get('SELECT count(*) AS n FROM gate WHERE tool_use = ?', gate.tool_use).n === questions;
  set("state = 'decided', decision = ?, tool_use = ?", decision, alone ? gate.tool_use : null);
  // Of an acceptance, the run is told: its merge may have been refused until now, and its turn be over.
  const reader = gate.type === 'acceptance' ? gate.session : 'S0';
  notify(tx, reader, 'gate-decided', id, `${id} (${gate.type}, ${gate.session}): "${gate.answer}"`, apply(tx, gate, decision));
  if (source === 'user_temporary') return;
  const doubt = `${given} is counted, but nothing proves that you gave it (source: ${source ?? 'not read'})`;
  const taken = decision === 'ahead' ? `; jorch gate withdraw ${id} takes it back` : '';
  const back = gate.type === 'go' ? '; jorch gate withdraw takes the go back, as long as its plan is not done' : taken;
  notify(tx, 'H', 'gate-unproven', id, doubt, `if it was not you, remove the hook that answers AskUserQuestion${back}`);
}

function settle(tx, session, { header, question, options }, text, call) {
  const gate = tx.get('SELECT * FROM gate WHERE id = ? AND session = ?', Number(header.slice(1)), session);
  const refused = (...why) => ({ gate: header, refused: why });
  const same = gate?.question === question && isDeepStrictEqual(options, shown(gate));
  if (!same) return refused('unknown-gate', `${session} did not ask this question as ${header}`);
  const given = typeof text === 'string' && text;
  if (gate.state === 'decided' || gate.state === 'lapsed' && !given) return refused('gate-over', `${header} is already ${gate.state}`);
  if (!given) return { gate: header }; // closed without a choice
  // It may lapse with its target while the dialog is shown.
  let why = ['gate-over', 'what it was about ended before the answer'];
  try {
    if (gate.state !== 'lapsed') why = obstacle(tx, gate);
  } catch (error) {
    if (error.code === 'moved') return refused(error.code, error.message); // still open, and the others answered with it count
    throw error;
  }
  if (why) {
    lapse(tx, gate, why[1]);
    return refused(...why);
  }
  if (!JSON.parse(gate.options).some(([label]) => label === text)) {
    tx.run("UPDATE gate SET note = iif(note IS NULL, '', note || char(10)) || ? WHERE id = ?", text, gate.id);
    return { gate: header, note: text };
  }
  // Who chose is said by the conversation only, once this hook has ended: until `judge`, nothing is decided.
  tx.run('UPDATE gate SET answer = ?, tool_use = ?, decided_at = ? WHERE id = ?', text, call ?? '', Date.now(), gate.id);
  return { gate: header, answered: text };
}

// `payload` is what the harness gives to the hook after its question tool. Returns one outcome per gate found in it: `answered`,
// `note` (free text), or neither when there was no choice: the gate stays open. A refusal is thrown once all are recorded.
export function answer(registry, actor, payload) {
  const questions = payload.tool_input?.questions ?? [];
  const gates = questions.filter(({ header }) => /^G[1-9]\d*$/.test(header));
  if (!gates.length) return [];
  const outcomes = registry.write(actor, 'gate-answer', (tx, event) => {
    // Only what the tool returns is the answer: its input was written by the agent.
    const { answers } = Object(payload.tool_response);
    const found = gates.map((asked) => settle(tx, actor.session, asked, answers?.[asked.question], payload.tool_use_id));
    Object.assign(event, { object: found.map(({ gate }) => gate).join(' '), detail: found });
    return found;
  });
  const bad = outcomes.find(({ refused }) => refused);
  if (bad) refuse(...bad.refused);
  return outcomes;
}

// The act of the human outside any gate: takes back the go of a plan, by its name, or by the number of its gate the go of a need
// or the yes given ahead to close, whose question may still be open. `as`, `plan` or `gate`: which of the two, for a plan
// that is named like the number of a gate.
export function withdraw(registry, actor, name, as) {
  return registry.write(actor, 'withdraw', (tx, event) => {
    const isGate = /^G[1-9]\d*$/.test(name) && as !== 'plan';
    if (isGate && !as && tx.get('SELECT 1 FROM plan WHERE ?1 IN (name, path)', name)) {
      const act = `jorch gate withdraw ${name}`;
      refuse('ambiguous-name', `${name} is a plan too: ${act} --plan for the go of that plan, ${act} --gate for the question`);
    }
    if (!isGate) {
      const plan = findPlan(tx, name);
      if (!withdrawGo(tx, plan)) refuse('no-go', `plan ${refOf(tx, plan)} has no go: it is ${plan.state}`);
      event.object = refOf(tx, plan);
      return undefined;
    }
    const sql = "SELECT * FROM gate WHERE id = ? AND (type = 'go' AND plan IS NULL OR type = 'closure' AND target = 'S0')";
    const gate = tx.get(sql, Number(name.slice(1))) ?? refuse('unknown-gate', `${name} is not the go of a need: jorch gate list`);
    const { id: last } = gate.type === 'closure' ? lastAhead(tx) : gate;
    if (last !== gate.id) refuse('no-go', `${name} allows nothing: G${last} was asked since`); // it may be in force
    const why = 'the human has withdrawn it';
    if (gate.type === 'closure' && gate.state === 'asked') lapse(tx, gate, why);
    else if (!drop(tx, 'id', gate.id, why) && !gate.decision) refuse('no-go', `${name} allows nothing`);
    takeBack(tx, gate.id);
    event.object = name;
    // Once its session is reserved, a start that goes on is not stopped.
    const open = "SELECT address FROM session WHERE need = ? AND state <> 'closed'";
    const started = gate.executed ? tx.all(open, gate.target) : [];
    const running = started.map(({ address }) => `. ${address} runs on it and is not stopped: jorch abandon ${address}`);
    return `${name} is withdrawn${running.join('')}`;
  });
}
