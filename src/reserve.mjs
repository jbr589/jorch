// How a reservation begins. It stands above `hold.mjs`, which knows the rows and their processes: a start gives the instructions again.
import { HOOKS, refuse } from './config.mjs';
import { KEY, MINE, holds, identity, read, seen, turnRuns } from './hold.mjs';
import { remind } from './instruction.mjs';

// Compacted, cleared or started again, it no longer knows what it was told: the marks go, and the delays start as at a creation.
export function forget(tx, address) {
  const since = turnRuns(seen(read(tx, 'session', address)), Date.now()) ? null : Date.now();
  const erased = 'marks = 0, marked_at = NULL, mark_attempt = NULL, signalled = 0, since = ?';
  tx.run(`UPDATE notice SET ${erased} WHERE handled = 0 AND ${MINE}`, since, address, address);
  tx.run('UPDATE session SET noted = NULL WHERE address = ?', address); // nor the notes of its plan
  remind(tx, address); // nor the instructions, acknowledged or not
}

// To be called in a transaction. For a session it is the start of a harness: what the former process said no longer counts.
export function take(tx, table, key, delay) {
  if (holds(read(tx, table, key))) refuse('in-progress', `${table} ${key} is being worked on by another call`);
  const former = 'process = NULL, turn = NULL, background = NULL, listener = NULL, deaf_since = NULL, dialog = NULL';
  const fresh = `attempt = attempt + 1, hooks = ${HOOKS}, ${former}`;
  const start = table === 'session' ? `, ${fresh}` : '';
  tx.run(`UPDATE ${table} SET holder = ?, deadline = ?${start} WHERE ${KEY[table]} = ?`, identity(), Date.now() + delay, key);
  if (table === 'session') forget(tx, key);
  return read(tx, table, key);
}
