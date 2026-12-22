// Run in the background by a session: ends with the first notice that it has not handled, and gives it again until it is.
import { setTimeout as pause } from 'node:timers/promises';
import { refuse } from '../config.mjs';
import { observedState } from '../launch.mjs';
import { TOOL, caller, notify, openRegistry } from '../registry.mjs';

const HOLDER = "SELECT 'S0' FROM lease WHERE state = 'active' AND session = ?";
const MINE = `recipient IN (?, (${HOLDER}))`;

// What nobody else can write: the harness of the live run is gone, or its start was lost. Once per attempt, and once for a
// launch, whose release changes the number. Without a go neither can be acted on: the next go says to resume.
function unseen(tx) {
  const session = tx.get(`SELECT session.*, plan.name AS plan, plan.state = 'done' AS over FROM run
    JOIN session ON address = session JOIN plan ON plan.id = plan WHERE live = 1 AND plan.state IN ('running', 'done')`);
  const { address, attempt, plan, over } = session ?? {};
  const kind = session && observedState(tx, session);
  if (!['interrupted', 'failed-start'].includes(kind)) return null;
  const told = "SELECT 1 FROM notice WHERE kind = ? AND object = ? AND (attempt = ? OR kind = 'failed-start')";
  if (tx.get(told, kind, address, attempt)) return null;
  const stuck = `if neither works, the human runs jorch abandon ${address}`;
  const on = over ? `close ${address}, or jorch resume ${address} if it is refused; ${stuck}` : `resume ${address}`;
  const next = kind === 'interrupted' ? on : `launch ${plan}, which clears what is left of this start`;
  return ['S0', kind, address, `${address} no longer runs, or never started`, `jorch ${next}`, attempt];
}

export const usage = 'jorch wait [--handled <notice>]';
export const options = { handled: { type: 'string' } };
export const valid = (words, { handled = '0' }) => !words.length && /^\d+$/.test(handled);
export async function run(words, { handled }) {
  const { session = null, attempt = null } = caller();
  const registry = openRegistry({ timeout: 10 * 60_000 }); // nobody is kept waiting: it bears a registry that is busy for long
  if (handled) {
    const sql = `UPDATE notice SET handled = 1 WHERE id = ? AND ${MINE}`;
    const { changes } = registry.write(caller(), 'handled', (tx) => tx.run(sql, Number(handled), session, session));
    if (!changes) refuse('unknown-notice', `${session} has no notice ${handled}`);
  }
  for (;; await pause(500)) { // no statement is open meanwhile: the others can write
    const me = "SELECT 1 FROM session WHERE address = ? AND attempt = ? AND state <> 'closed'";
    if (!registry.get(me, session, attempt)) refuse('old-attempt', 'only a session waits, under its present attempt number');
    // Looked at again where nothing can move: a start may have begun since, or another call may have told it.
    if (registry.get(HOLDER, session) && unseen(registry)) {
      registry.write(TOOL, 'observed', (tx) => unseen(tx) && notify(tx, ...unseen(tx)));
    }
    const notice = registry.get(`SELECT * FROM notice WHERE handled = 0 AND ${MINE} ORDER BY id`, session, session);
    if (!notice) continue;
    const { id, kind, object, text } = notice;
    return `notice ${id}: ${kind} ${object}\n${text}\n\nOnce this is done, run in the background: jorch wait --handled ${id}`;
  }
}
