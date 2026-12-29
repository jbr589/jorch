// Whether a session is finished: who wrote in it, whether it can be closed, and the yes of the human to its own question.
import { loadAdapters } from './config.mjs';
import { closureSaid, reportOf } from './decide.mjs';
import { holds, isAlive } from './hold.mjs';
import { TOOL } from './registry.mjs';

const { whoWrote } = await loadAdapters();

// `human`, `machine-only` or `unknown`, over every conversation. A human seen once is the only thing observed that is kept, since
// a conversation may disappear: at once, unless this reading is itself in a transaction.
export function wrote(tx, { address, interactive }, since = 0) {
  if (interactive && !since) return 'human';
  const all = (column, table) =>
    tx.all(`SELECT ${column} AS it FROM ${table} WHERE session = ? AND ${column} IS NOT NULL`, address).map(({ it }) => it);
  const decided = all("iif(state = 'decided', tool_use, NULL)", 'gate'); // not the call of an answer still to be judged
  const who = whoWrote(all('path', 'transcript'), all('fingerprint', 'sent_prompt'), decided, since);
  const sql = 'UPDATE session SET interactive = 1 WHERE address = ?';
  // Nothing is kept while an answer is to be judged: its row reads as written by the human until then.
  const open = tx.get("SELECT 1 FROM gate WHERE session = ? AND state = 'asked' AND tool_use IS NOT NULL", address);
  if (who === 'human' && !interactive && !open) tx.write?.(TOOL, 'interactive', (own, event) => own.run(sql, (event.object = address)));
  return who;
}

// The words of the human since the report of a talk or a framing, or since its closure was answered, send it back to work.
export function goOn(tx, { session }) {
  const sql = `SELECT session.*, report.at AS since FROM session JOIN report ON report.session = address AND stale = 0
    WHERE address = ? AND state = 'reported'`;
  const own = tx.get(sql, session);
  const closure = "SELECT max(decided_at) AS at FROM gate WHERE session = ? AND type = 'closure'";
  if (!own || wrote(tx, own, Math.max(own.since, tx.get(closure, session).at)) !== 'human') return;
  tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'report' AND object = ?", session);
  tx.run("UPDATE session SET state = 'active' WHERE address = ?", session);
}

// What makes a talk or a framing closable, on a yes of the human alone, without a word from it: null, else [code, reason].
export function closable(tx, address) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  if (!session) return ['unknown-session', `there is no session ${address}`];
  if (!['talk', 'framing'].includes(session.type)) return ['not-a-talk', `${address} is not a talk or a framing`];
  if (session.state === 'closed') return ['session-closed', `${address} is closed`];
  const report = reportOf(tx, address);
  if (session.state !== 'reported' || !report) return ['not-reported', `${address} has no current report`];
  if (report.verdict !== 'done') return ['not-done', `${address} reports ${report.verdict}`];
  if (!report.acknowledged) return ['not-acknowledged', `read the anomalies of ${address}, then jorch ack ${address}`];
  const gone = !isAlive(session.process) && !holds(session);
  if (session.turn ?? !gone) return ['turn-running', `${address} has not ended its turn`];
  const running = session.background ?? 'unknown';
  if (!gone && running !== '[]') return ['in-flight', `background of ${address}: ${running}`];
  const open = tx.get("SELECT id FROM gate WHERE session = ? AND state = 'asked'", address);
  if (open) return ['gate-open', `G${open.id} waits for the human in ${address}`];
  const who = wrote(tx, session, report.at);
  return who === 'machine-only' ? null : ['closure-needed', `wrote in ${address} since its report: ${who}`];
}

// Their yes to the own question of a session, as long as it stands against `said`, an answer about it: its row, or undefined.
export function ownAgainst(tx, address, said) {
  const session = tx.get('SELECT * FROM session WHERE address = ?', address);
  const last = tx.get("SELECT * FROM gate WHERE session = ? AND type = 'closure' ORDER BY id DESC", address);
  if (said && said.session !== address) return undefined; // given about several, in another window: it is the last word
  const stands = last?.decision === 'close' && !last.executed && wrote(tx, session, last.decided_at) === 'machine-only';
  return stands ? last : undefined;
}

export const ownYes = (tx, address) => ownAgainst(tx, address, closureSaid(tx, address));
