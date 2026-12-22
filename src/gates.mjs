// The gates: closed questions that only the human decides, in the session that asked them. The harness asks the question that
// `ask` returns, and its hook gives what the human chose to `answer`.
import { isDeepStrictEqual } from 'node:util';
import { refuse } from './config.mjs';
import { findPlan, readPlan, revisionOf } from './plan.mjs';
import { checkOrchestrator, notify, ownRun } from './registry.mjs';

// The question, then the options: label, act that it allows, description. The recommended one comes first, with the mark that
// the question tool wants in its label: were the agent to add it, the answer would no longer match.
const TYPES = {
  go: [
    (plan, revision) => `Give the go to plan ${plan.name} (${plan.path}, revision ${revision.slice(0, 12)})?`,
    ['Give the go (Recommended)', 'go', 'It may be launched, then merged into the trunk once green, at this revision only.'],
    ['Not now', null, 'Nothing starts, and a go already given is withdrawn: nothing more is merged.'],
  ],
  arbitration: [
    (plan, _, session) => `The task of plan ${plan.name} failed twice in ${session}. What now?`,
    ['Rewrite the plan (Recommended)', 'withdraw', 'The go is withdrawn and the session closed; its branch is kept.'],
    ['Abandon the plan', 'abandon', 'The plan is given up for good and the session closed; its branch is kept.'],
  ],
  closure: [
    (plan, _, session) => `Close session ${session} (plan ${plan.name})?`,
    ['Close it (Recommended)', 'close', 'Its merged work is removed. If the plan is not done, all is kept and the go withdrawn.'],
    ['Keep it open', null, 'The session goes on, and its report will have to be filed again.'],
  ],
};

const liveRun = (tx, plan) => tx.get('SELECT * FROM run WHERE plan = ? AND live = 1', plan);
const shown = (gate) => JSON.parse(gate.options).map(([label, , description]) => ({ label, description }));
export const planOf = (tx, id) => tx.get('SELECT plan.*, repo.trunk FROM plan JOIN repo ON repo.path = plan.repo WHERE id = ?', id);

// What a new gate is about: a run asks about itself, the orchestrator asks the go of a plan of its repository.
function target(tx, actor, type, file) {
  if (type !== 'go') return ownRun(tx, actor);
  checkOrchestrator(tx, actor);
  const repo = tx.get('SELECT * FROM repo WHERE path = (SELECT repo FROM session WHERE address = ?)', actor.session);
  const { id: name, path, revision } = readPlan(repo.path, repo.trunk, file);
  tx.run('INSERT INTO plan (repo, name, path) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', repo.path, name, path);
  const plan = tx.get('SELECT * FROM plan WHERE repo = ? AND name = ?', repo.path, name);
  if (plan.path !== path) {
    const moved = !revisionOf(repo.path, repo.trunk, plan.path) && !liveRun(tx, plan.id);
    if (!moved) refuse('plan-id-taken', `the id ${name} belongs to ${plan.path}`);
    tx.run('UPDATE plan SET path = ? WHERE id = ?', path, plan.id);
  }
  return { plan: plan.id, revision };
}

// The decision of the human on a run that failed twice, as long as it is to be carried out.
export const pendingArbitration = (tx, session) =>
  tx.get("SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0", session);

// Why this gate cannot be asked, or can no longer be decided: [code, reason]. Checked again when the answer comes.
function obstacle(tx, { type, session, plan: id, revision }) {
  if (type === 'closure') {
    const reported = tx.get("SELECT 1 FROM session WHERE address = ? AND state = 'reported'", session);
    return reported ? null : ['not-reported', `${session} has no current report`];
  }
  if (type === 'arbitration') {
    const { answer: decided } = pendingArbitration(tx, session) ?? {};
    if (decided) return ['already-decided', `the human has decided "${decided}", and the orchestrator carries it out`];
    const failed = "SELECT 1 FROM task JOIN run ON id = run WHERE session = ? AND state = 'failed' AND failures > 1";
    return tx.get(failed, session) ? null : ['not-failed-twice', `the task of ${session} has not failed twice`];
  }
  const { repo, trunk, path, name, state } = planOf(tx, id);
  if (['done', 'abandoned'].includes(state)) return ['plan-over', `plan ${name} is ${state}`];
  if (revisionOf(repo, trunk, path) !== revision) return ['revision-changed', `${path} has changed on ${trunk}`];
  const run = liveRun(tx, id);
  if (!run || run.revision === revision) return null;
  return ['other-revision-live', `${run.session} runs another revision of plan ${name}: abandon ${run.session} first`];
}

// Records the gate and returns the input of the question tool, to be passed on as it is. An open gate is asked again unchanged.
export function ask(registry, actor, type, file) {
  if (!Object.hasOwn(TYPES, type)) refuse('gate-type', `this version asks ${Object.keys(TYPES).join(', ')}, not ${type}`);
  if (!actor.session) refuse('no-session', 'a gate is asked by a session, where the human answers it');
  return registry.write(actor, 'gate-ask', (tx, event) => {
    const { session } = actor;
    const { plan, revision } = target(tx, actor, type, file);
    const why = obstacle(tx, { type, session, plan, revision });
    if (why) refuse(...why);
    const open = "session = ? AND type = ? AND plan = ? AND state = 'asked'";
    tx.run(`UPDATE gate SET state = 'lapsed' WHERE ${open} AND revision <> ?`, session, type, plan, revision);
    const [question, ...options] = TYPES[type];
    const text = question(planOf(tx, plan), revision, session);
    const sql = 'INSERT INTO gate (session, type, plan, revision, question, options) VALUES (?, ?, ?, ?, ?, ?)';
    tx.run(`${sql} ON CONFLICT DO NOTHING`, session, type, plan, revision, text, JSON.stringify(options));
    const gate = tx.get(`SELECT * FROM gate WHERE ${open}`, session, type, plan);
    event.object = `G${gate.id}`;
    return { questions: [{ question: gate.question, header: event.object, options: shown(gate), multiSelect: false }] };
  });
}

// Withdraws the go of a plan, if there is one. The attempt number stays: the session may still report, and be closed.
export function withdrawGo(tx, { id, repo, name, state }, why = `the human has withdrawn the go of plan ${name}`) {
  if (!['queued', 'running'].includes(state)) return false;
  tx.run("UPDATE plan SET state = 'no go' WHERE id = ?", id);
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
function apply(tx, { type, session, plan, revision }, decision) {
  if (type === 'arbitration') return `run jorch abandon ${session}`;
  if (decision === 'close') return `run jorch close ${session}`;
  if (decision === 'go') {
    const run = liveRun(tx, plan);
    const next = run ? 'running' : 'queued';
    tx.run('UPDATE plan SET state = ?, revision = ?, attempts = 0 WHERE id = ?', next, revision, plan);
    // It takes back what was decided or told before it: the live run must be neither abandoned nor closed, nor stop by itself.
    tx.run("UPDATE gate SET executed = 1 WHERE type IN ('arbitration', 'closure') AND state = 'decided' AND plan = ?", plan);
    const told = `SELECT 'G' || id FROM gate WHERE type <> 'go' AND plan = ?
      UNION SELECT name || ' in ' || repo FROM plan WHERE id = ?`;
    tx.run(`UPDATE notice SET handled = 1 WHERE kind IN ('gate-decided', 'go-withdrawn') AND object IN (${told})`, plan, plan);
    const { name } = planOf(tx, plan);
    if (!run) return `run jorch launch ${name}`;
    const { state } = tx.get('SELECT state FROM session WHERE address = ?', run.session);
    const act = `run jorch ack ${run.session} --send-back "the go is given again", or it stays on its report. Then `;
    // Closed: an abandon had begun before this go, and leaves the plan in the queue.
    return `${state === 'reported' ? act : ''}${run.session} may go on, resume it if interrupted; if closed, jorch launch ${name}`;
  }
  if (type === 'go') withdrawGo(tx, planOf(tx, plan));
  if (type === 'closure') {
    // Refused, it sends the session back to work.
    tx.run("UPDATE session SET state = 'active' WHERE address = ?", session);
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
  }
  return 'nothing to do';
}

function settle(tx, session, { header, question, options }, text) {
  const gate = tx.get('SELECT * FROM gate WHERE id = ? AND session = ?', Number(header.slice(1)), session);
  const refused = (...why) => ({ gate: header, refused: why });
  const same = gate?.question === question && isDeepStrictEqual(options, shown(gate));
  if (!same) return refused('unknown-gate', `${session} did not ask this question as ${header}`);
  if (gate.state !== 'asked') return refused('gate-over', `${header} is already ${gate.state}`);
  if (typeof text !== 'string' || !text) return { gate: header }; // closed without a choice
  const why = obstacle(tx, gate);
  if (why) {
    tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
    const [to, what] = [gate.type === 'go' ? 'S0' : session, `${header} (${gate.type}) has lapsed: ${why[1]}`];
    notify(tx, to, 'gate-lapsed', header, what, 'if the question still stands, ask it again with jorch gate ask');
    return refused(...why);
  }
  const option = JSON.parse(gate.options).find(([label]) => label === text);
  if (!option) {
    tx.run("UPDATE gate SET note = iif(note IS NULL, '', note || char(10)) || ? WHERE id = ?", text, gate.id);
    return { gate: header, note: text };
  }
  const sql = "UPDATE gate SET state = 'decided', answer = ?, decision = ?, decided_at = ? WHERE id = ?";
  tx.run(sql, text, option[1], Date.now(), gate.id);
  notify(tx, 'S0', 'gate-decided', header, `${header} (${gate.type}, ${session}): "${text}"`, apply(tx, gate, option[1]));
  return { gate: header, decided: text };
}

// `payload` is what the harness gives to the hook after its question tool. Returns one outcome per gate found in it: `decided`,
// `note` (free text, the gate stays open), or neither when there was no choice. A refusal is thrown once all are recorded.
export function answer(registry, actor, payload) {
  const questions = payload.tool_input?.questions ?? [];
  const gates = questions.filter(({ header }) => /^G[1-9]\d*$/.test(header));
  if (!gates.length) return [];
  const outcomes = registry.write(actor, 'gate-answer', (tx, event) => {
    // Only what the tool returns is the answer: its input was written by the agent. And only the dialog adds `annotations`, even
    // empty: without them, a hook has answered in the place of the human.
    const { answers, annotations } = Object(payload.tool_response);
    const found = gates.map((asked) => settle(tx, actor.session, asked, annotations && answers?.[asked.question]));
    // This id tells the reader of the transcript that the human only answered gates: not true with a text elsewhere, or a note.
    const noted = Object.values(annotations ?? {}).some((annotation) => annotation?.notes);
    if (!noted && found.length === questions.length && found.every(({ decided }) => decided)) {
      const sql = 'UPDATE gate SET tool_use = ? WHERE id = ?';
      for (const { gate } of found) tx.run(sql, payload.tool_use_id ?? null, Number(gate.slice(1)));
    }
    Object.assign(event, { object: found.map(({ gate }) => gate).join(' '), detail: found });
    return found;
  });
  const bad = outcomes.find(({ refused }) => refused);
  if (bad) refuse(...bad.refused);
  return outcomes;
}

// The act of the human outside any gate.
export function withdraw(registry, actor, name) {
  registry.write(actor, 'withdraw', (tx, event) => {
    const plan = findPlan(tx, name);
    if (!withdrawGo(tx, plan)) refuse('no-go', `plan ${plan.name} has no go: it is ${plan.state}`);
    event.object = plan.name;
  });
}
