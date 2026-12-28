// What the human has decided for several sessions: it only adds refusals. A row is one that was confirmed by its gate; it is in
// force until lifted or past its end, whether or not T has recorded that yet. A session in its scope owes it an acknowledgement.
import { quoted, refuse } from './config.mjs';
import { BLOCKED, covers, doneReport, inForce, owes, placeOf } from './guard.mjs';
import { notify } from './registry.mjs';
import { labelOf, refOf } from './repo.mjs';

const scopeOf = (tx, { scope, targets }) => {
  if (scope === 'all') return 'every session, JORCH included';
  const [first, ...more] = JSON.parse(targets);
  if (scope === 'repo') return `every session of ${labelOf(tx, first) ?? first}`;
  const ref = (id) => refOf(tx, tx.get('SELECT repo, name FROM plan WHERE id = ?', id));
  return `the plans ${[first, ...more].map(ref).join(', ')}`;
};
export const terms = (tx, row) => `Applies to ${scopeOf(tx, row)}. Blocks ${BLOCKED[row.blocks]}. \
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
