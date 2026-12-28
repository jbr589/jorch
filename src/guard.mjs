// What the instructions in force forbid, and what a session owes them. The registry asks it before each act, so it only reads, but for
// the line of `refused`.
import { Refusal } from './config.mjs';
import { BLOCKS } from './names.mjs';

export const BLOCKED = {
  launch: 'every start and resume of a session', integration: 'every landing on the trunk', push: 'every push',
  all: 'every act that starts, changes or lands work', none: 'nothing: it is to be read and acknowledged',
};

export const inForce = (tx, now = Date.now()) =>
  tx.all("SELECT * FROM instruction WHERE state = 'active' AND ifnull(ends > ?, 1) ORDER BY id", now);
// Where a session stands: its repository, and the plan of its live run.
export const placeOf = (tx, address) => tx.get(`SELECT session.*, run.plan FROM session LEFT JOIN run ON run.session = address
  AND live = 1 WHERE address = ?`, address);
export const covers = ({ scope, targets }, { repo, plan }) =>
  scope === 'all' || JSON.parse(targets).includes(scope === 'repo' ? repo : plan);
export const doneReport = (tx, address) =>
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
