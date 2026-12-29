// What a session row does not say by itself: its present conversation, whether its harness lives, and what stands in its way.
import { asks, holds, isAlive, seen } from './hold.mjs';
import { waitingTrial } from './trials.mjs';

// The file of the present conversation of a session, never of one that the human has cleared; undefined when none is known.
export const transcriptOf = (tx, { address, harness_id: id }) =>
  tx.get('SELECT path FROM transcript WHERE session = ? AND harness_id = ?', address, id)?.path;

// A session row as it is seen now. `dialogWaits`, of the adapter, reads the transcript of a session that has a dialog.
export function looked(tx, row, dialogWaits) {
  if (!row?.dialog) return seen(row);
  return { ...seen(row), awaits: dialogWaits(transcriptOf(tx, row), JSON.parse(row.dialog).since) };
}

// What the stored state does not say: `failed-start`, `interrupted`, `waiting`, or null. `session` is its row, just read; `tx` a
// transaction or the registry. A start in progress is none of them.
export function observedState(tx, session) {
  if (session.state === 'launched') return holds(session) ? null : 'failed-start';
  if (!['active', 'reported'].includes(session.state)) return null;
  // A reservation still there is a start never reported: it alone counts, even if the silent harness lives.
  const alive = session.holder ? holds(session) : isAlive(session.process);
  if (!alive) return 'interrupted';
  const gated = tx.get("SELECT 1 FROM gate WHERE session = ? AND state = 'asked' AND asks > 0", session.address);
  return gated || asks(session) || waitingTrial(tx, session.address) ? 'waiting' : null;
}
