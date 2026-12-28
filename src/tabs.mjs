// The sign of each tab: a display only, which decides and records nothing. Every `jorch wait` shows the signs of all sessions.
import { loadAdapters, tryOr } from './config.mjs';
import { reportOf } from './decide.mjs';
import { wrote } from './finished.mjs';
import { holds, turnRuns } from './hold.mjs';
import { looked, observedState } from './observed.mjs';

const { dialogWaits, markTab } = await loadAdapters();
const AGAIN = 60_000; // a sign is written again after this, and a tmux that hangs is left alone that long
// What tmux has accepted or refused; who has written since a report, read once for each `turn_at`; until when tmux is left alone.
let [written, judged, quiet] = [new Map(), new Map(), 0];

// 'works', 'waits', 'done', or null without a harness. `session` is a row as `looked` gives it.
export function stateOf(tx, session) {
  const { address, state } = session;
  if (state === 'closed' || !session.alive) return null;
  if (state === 'relieved') return 'done';
  if (observedState(tx, session) === 'waiting') return 'waits';
  if (turnRuns(session, Date.now()) || holds(session)) return 'works';
  // Before the background: a turn that the human stops keeps the one that the turn before had named, and nothing clears it.
  if (tx.get(`SELECT act IN ('StopFailure', 'Interrupt') AS failed FROM event WHERE object = ?
    AND act IN ('UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt') ORDER BY id DESC`, address)?.failed) return 'waits';
  if (session.background && session.background !== '[]') return 'works';
  if (state === 'reported') {
    const report = reportOf(tx, address), of = `${address} ${report?.id} ${session.turn_at}`;
    if (report?.verdict !== 'done') return 'waits';
    if (!judged.has(of)) judged.set(of, wrote(tx, session, report.at)); // it reads whole conversations
    return judged.get(of) === 'machine-only' ? 'done' : 'waits';
  }
  if (session.type === 'orchestrator') return 'done';
  return tx.get(`SELECT 1 FROM run WHERE session = ?1 AND live = 1
    UNION ALL SELECT 1 FROM request WHERE sender = ?1 AND state = 'open'`, address) ? 'works' : 'waits';
}

export const showStates = (registry) => tryOr(() => {
  const tx = { get: registry.get, all: registry.all }; // without `write`: what `wrote` sees is not kept
  let spent = 0;
  for (const row of tx.all("SELECT * FROM session WHERE state <> 'closed'")) {
    if (Date.now() < quiet || spent >= 500) return; // no call starts after 500 ms in tmux: a second there at most
    tryOr(() => { // one that cannot be told keeps its sign, and the others have theirs
      const state = stateOf(tx, looked(tx, row, dialogWaits));
      const key = `${row.address} ${row.attempt}`, now = Date.now(), { tries = 0, ...last } = written.get(key) ?? {};
      if (!state || last.state === state && now < last.until || now < last.retry) return;
      const result = markTab(registry, row, state);
      spent += Date.now() - now;
      const retry = now + Math.min(AGAIN, 1000 * 2 ** tries); // a window may be gone, or renamed: its tries are spaced out
      if (result === 'hung') quiet = Date.now() + AGAIN;
      else written.set(key, result === 'done' ? { state, until: now + AGAIN } : { tries: tries + 1, retry });
    });
  }
});
