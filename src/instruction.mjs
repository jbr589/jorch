// What the human has decided for several sessions: it only adds refusals. A row is one that was confirmed by its gate; it is in
// force until lifted or past its end, whether or not T has recorded that yet. A session in its scope owes it an acknowledgement.
import { Refusal, loadAdapters, quoted, refuse } from './config.mjs';
import { ask } from './gates.mjs';
import { findPlan } from './plan.mjs';
import { BLOCKS, notify } from './registry.mjs';
import { labelOf, refOf, repoFor } from './repo.mjs';
import { jsonIn } from './secrets.mjs';

const BLOCKED = {
  launch: 'every start and resume of a session', integration: 'every landing on the trunk', push: 'every push',
  all: 'every act that starts, changes or lands work', none: 'nothing: it is to be read and acknowledged',
};

export const inForce = (tx, now = Date.now()) =>
  tx.all("SELECT * FROM instruction WHERE state = 'active' AND ifnull(ends > ?, 1) ORDER BY id", now);
// Where a session stands: its repository, and the plan of its live run.
const placeOf = (tx, address) => tx.get(`SELECT session.*, run.plan FROM session LEFT JOIN run ON run.session = address
  AND live = 1 WHERE address = ?`, address);
const covers = ({ scope, targets }, { repo, plan }) =>
  scope === 'all' || JSON.parse(targets).includes(scope === 'repo' ? repo : plan);
const doneReport = (tx, address) =>
  Boolean(tx.get("SELECT 1 FROM report WHERE session = ? AND stale = 0 AND verdict = 'done'", address));

// The instructions that a session still has to acknowledge: none while its done report is current.
export function owes(tx, address, now = Date.now()) {
  const rows = inForce(tx, now);
  const place = rows.length && placeOf(tx, address);
  if (!place || ['relieved', 'closed'].includes(place.state) || doneReport(tx, address)) return [];
  const signed = 'SELECT 1 FROM acknowledgement WHERE instruction = ? AND session = ? AND acknowledged_at IS NOT NULL';
  return rows.filter((row) => covers(row, place) && !tx.get(signed, row.id, address));
}

// The first instruction that keeps the plan `id` of `repo` from being launched, or its merge from being pushed; without an `id`, any
// push of `repo`. Not one that the orchestrator has only to acknowledge first: it is asked to by an item, and by the refusal.
export const holding = (tx, { repo, id }, act = 'launch') =>
  inForce(tx).find((row) => [act, 'all'].includes(row.blocks) && covers(row, { repo, plan: id }));
export const said = ({ id, blocks, words }) => `instruction I${id} blocks ${BLOCKED[blocks]}: ${JSON.stringify(words)}`;

// What forbids an act, or null: [code, instruction]. `target`: { session } or { repo, plan } of what the act starts or touches.
// The claim of a start is judged as a launch of its session, never for an acknowledgement that nobody could have given yet.
export function obstructed(tx, actor, act, target, now = Date.now()) {
  const kind = BLOCKS[act];
  if (kind === 'never') return null;
  const rows = inForce(tx, now);
  if (!rows.length) return null;
  const me = actor.session && placeOf(tx, actor.session);
  const aim = target?.session ? placeOf(tx, target.session) : target ?? me;
  // JORCH can always start, and be relieved; what the human has started, they have started over the instruction.
  if (aim?.type === 'orchestrator' && ['resume', 'claim', 'handover'].includes(act)) return null;
  if (act === 'claim' && me?.started_by === 'H') return null;
  // The folder of JORCH gives it no right: an instruction on one repository judges what it does by its target alone.
  const ends = ({ scope }) => (scope === 'repo' && me?.type === 'orchestrator' ? [aim] : [me, aim]);
  const held = rows.find((row) => [kind, 'all'].includes(row.blocks) && ends(row).some((one) => one && covers(row, one)));
  if (held) return ['instructed', held];
  const [owed] = actor.session && act !== 'claim' ? owes(tx, actor.session, now) : [];
  return owed ? ['unacknowledged', owed] : null;
}

// In the transaction of each act, before it: refuses a session, and returns the line that reminds the human.
export function guard(tx, actor, act, target) {
  if (!actor.session && actor.name !== 'H') return null; // the tool itself
  const [code, row] = obstructed(tx, actor, act, target) ?? [];
  if (!code) return null;
  if (!actor.session) return `reminder: ${said(row)}`;
  const reason = code === 'instructed' ? said(row) : `first read and acknowledge instruction I${row.id}: jorch ack I${row.id}`;
  throw Object.assign(new Refusal(code, reason), { instruction: row.id });
}

// A refusal leaves nothing: that a session was refused is written after it, so that it is told when the instruction ends.
export const refused = (tx, instruction, session) =>
  tx.run(`INSERT INTO acknowledgement (instruction, session, refused_at) VALUES (?, ?, ?)
    ON CONFLICT DO UPDATE SET refused_at = excluded.refused_at`, instruction, session, Date.now());

const scopeOf = (tx, { scope, targets }) => {
  if (scope === 'all') return 'every session, JORCH included';
  const [first, ...more] = JSON.parse(targets);
  if (scope === 'repo') return `every session of ${labelOf(tx, first) ?? first}`;
  const ref = (id) => refOf(tx, tx.get('SELECT repo, name FROM plan WHERE id = ?', id));
  return `the plans ${[first, ...more].map(ref).join(', ')}`;
};
const terms = (tx, row) => `Applies to ${scopeOf(tx, row)}. Blocks ${BLOCKED[row.blocks]}. \
Ends ${row.ends ? new Date(row.ends).toISOString() : 'when the human lifts it'}.`;

// Gives an instruction to a session, unless an item of it already waits: `again`, when there is nothing to acknowledge.
function give(tx, address, row, again) {
  const open = `SELECT 1 FROM notice WHERE handled = 0 AND recipient = ? AND object = ?
    AND kind IN ('instruction', 'instruction-again')`;
  if (tx.get(open, address, `I${row.id}`)) return;
  const what = `the human has restricted the work, instruction I${row.id}:\n${quoted(row.words)}\n${terms(tx, row)}`;
  const next = again ? 'keep to it: you have nothing to acknowledge'
    : `keep to it, then jorch ack I${row.id}: until then jorch refuses your new work`;
  notify(tx, address, again ? 'instruction-again' : 'instruction', `I${row.id}`, what, next);
}

// A session that has started, or no longer knows what it was told, is given every instruction in its scope again.
export function remind(tx, address) {
  const rows = inForce(tx);
  const place = rows.length && placeOf(tx, address);
  if (!place || place.state === 'relieved') return;
  const owed = owes(tx, address).map(({ id }) => id);
  for (const row of rows.filter((one) => covers(one, place))) give(tx, address, row, !owed.includes(row.id));
}

// For `evaluate`, and at a confirmation: every session that owes an acknowledgement has its item.
export function uninformed(tx, now = Date.now()) {
  if (!inForce(tx, now).length) return [];
  const told = "SELECT 1 FROM notice WHERE handled = 0 AND kind = 'instruction' AND recipient = ? AND object = ?";
  return tx.all("SELECT address FROM session WHERE state <> 'closed'").flatMap(({ address }) =>
    owes(tx, address, now).filter((row) => !tx.get(told, address, `I${row.id}`)).map((row) => (own) => give(own, address, row)));
}

// Lifted or expired, it owes nothing more. JORCH, which may be waiting to launch, is told, and who acknowledged or was refused.
function end(tx, { id, words }, state) {
  tx.run('UPDATE instruction SET state = ? WHERE id = ?', state, id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind IN ('instruction', 'instruction-again') AND object = ?", `I${id}`);
  const sql = `SELECT address FROM acknowledgement JOIN session ON address = session
    WHERE instruction = ? AND state <> 'closed' AND type <> 'orchestrator' ORDER BY session.rowid`;
  for (const address of ['S0', ...tx.all(sql, id).map((row) => row.address)]) {
    const kind = doneReport(tx, address) ? 'instruction-again' : 'instruction-over'; // then it owes nothing of its end
    const what = `instruction I${id} is ${state}, its refusals are gone:\n${quoted(words)}`;
    notify(tx, address, kind, `I${id}`, what, 'go on with what it held back, if it still stands');
  }
}

export const expired = (tx, now) =>
  tx.all("SELECT * FROM instruction WHERE state = 'active' AND ends <= ?", now).map((row) => (own) => end(own, row, 'expired'));

export function acknowledgeInstruction(tx, { session }, id) {
  if (!session) refuse('no-session', 'a session acknowledges an instruction');
  const row = tx.get('SELECT * FROM instruction WHERE id = ?', id);
  if (!row) refuse('unknown-instruction', `there is no instruction I${id}`);
  if (!inForce(tx).some((one) => one.id === id)) refuse('instruction-over', `I${id} is over: nothing to acknowledge`);
  if (!covers(row, placeOf(tx, session))) refuse('not-yours', `I${id} does not apply to ${session}`);
  tx.run(`INSERT INTO acknowledgement (instruction, session, acknowledged_at) VALUES (?, ?, ?)
    ON CONFLICT DO UPDATE SET acknowledged_at = ifnull(acknowledged_at, excluded.acknowledged_at)`, id, session, Date.now());
  tx.run(`UPDATE notice SET handled = 1 WHERE kind IN ('instruction', 'instruction-again') AND recipient = ? AND object = ?`,
    session, `I${id}`);
}

// What the file of a proposal holds, as the registry will keep it.
function read(tx, actor, file) {
  const { words, scope, repo, blocks, end: last = null } = jsonIn('bad-instruction', file);
  const plans = Array.isArray(scope) && scope.length > 0 && scope.every((name) => typeof name === 'string');
  const ends = last === null ? null : Date.parse(last);
  const wrong = typeof words !== 'string' || !words.trim() || !(plans || ['all', 'repo'].includes(scope))
    || !Object.hasOwn(BLOCKED, blocks) || Number.isNaN(ends) || (ends !== null && ends <= Date.now());
  if (wrong) {
    refuse('bad-instruction', `${file} gives words; scope: all, repo or a list of plans; blocks: \
${Object.keys(BLOCKED).join(', ')}; and, unless it holds until lifted, end: a date to come`);
  }
  const place = () => repoFor(tx, actor, repo, 'the field "repo" of the file').path;
  const targets = plans ? scope.map((name) => findPlan(tx, name).id) : scope === 'repo' ? [place()] : [];
  return { words: words.trim(), scope: plans ? 'plans' : scope, targets: JSON.stringify(targets), blocks, ends };
}

// Asks the gate that confirms an instruction, from its file, or that lifts one. Returns the input of the question tool.
export async function instruct(registry, actor, { file, lift }) {
  if (!actor.session) refuse('no-session', 'an instruction is asked by a session, where the human answers it');
  const { humanSaid, QUESTION_LIMIT: limit } = await loadAdapters();
  if (lift !== undefined) {
    const row = inForce(registry).find((one) => one.id === lift) ?? refuse('instruction-over', `I${lift} is not in force`);
    const question = `Lift instruction I${lift}?\n${quoted(row.words)}\n${terms(registry, row)}`;
    return ask(registry, actor, 'instruction', null, { limit, proposal: { target: `I${lift}`, subject: '', question, lift: true } });
  }
  const row = read(registry, actor, file);
  const all = (column, table) =>
    registry.all(`SELECT ${column} AS it FROM ${table} WHERE session = ?`, actor.session).map(({ it }) => it);
  if (!humanSaid(all('path', 'transcript'), all('fingerprint', 'sent_prompt'), row.words)) {
    const why = 'no entry of the human in this session holds these words: an instruction is in their words, so quote what they';
    refuse('not-said', `${why} typed themselves`);
  }
  const question = `Confirm this instruction?\n${quoted(row.words)}\n${terms(registry, row)}`;
  const { words, ...subject } = row;
  return ask(registry, actor, 'instruction', null, { limit, proposal: { target: words, subject: JSON.stringify(subject), question } });
}

// What the gate of an instruction can no longer do: [code, reason].
export function outdated(tx, { target, subject }) {
  if (subject) {
    const { ends } = JSON.parse(subject);
    return ends && ends <= Date.now() ? ['instruction-over', 'its end date has passed'] : null;
  }
  return inForce(tx).some(({ id }) => `I${id}` === target) ? null : ['instruction-over', `${target} is not in force`];
}

// Carries out the answer of the human. Lifting removes the refusals of this one, and nothing else.
export function decided(tx, { id, session, target, subject }, decision) {
  if (!decision) return 'nothing to do';
  if (decision === 'lift') {
    end(tx, tx.get('SELECT * FROM instruction WHERE id = ?', Number(target.slice(1))), 'lifted');
    return `${target} is lifted`;
  }
  const { scope, targets, blocks, ends } = JSON.parse(subject);
  const sql = 'INSERT INTO instruction (words, scope, targets, blocks, ends, gate, session) VALUES (?, ?, ?, ?, ?, ?, ?)';
  const made = tx.run(sql, target, scope, targets, blocks, ends, id, session).lastInsertRowid;
  uninformed(tx).forEach((write) => write(tx));
  return `I${made} is in force`;
}
