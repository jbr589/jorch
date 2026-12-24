// The reservation of the model, once for starts, checks and integrations. A row holds the process that works on it and a
// deadline. A session also carries its attempt number, which every start increases.
import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { HOLDS_LEASE, HOOKS, SILENCE_DELAY, refuse } from './config.mjs';
import { remind } from './instruction.mjs';

const KEY = { session: 'address', task: 'run', integration: 'id' };
const read = (tx, table, key) => tx.get(`SELECT * FROM ${table} WHERE ${KEY[table]} = ?`, key);

// A process as the registry keeps it, a text; null when no such process runs.
export function identity(pid = process.pid) {
  let stat;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return null;
    throw error; // not knowing is not the same as dead
  }
  // The command name, in brackets, may itself hold spaces and brackets: the fields start after the last one.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  if ('ZXx'.includes(fields[0])) return null;
  const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  return JSON.stringify({ pid, starttime: Number(fields[19]), boot_id: boot });
}
export const isAlive = (known) => known !== null && identity(JSON.parse(known).pid) === known;
export const holds = (row) => isAlive(row.holder) && Date.now() < row.deadline;

// The heavy works of T, a check and the merge of a run, are one at a time in the whole registry. Null, or whose holds the turn
// against the row of `table` that `session` is about to take: its own row is left to `take`, which refuses.
function otherWork(tx, table, session) {
  const sql = `SELECT 'task' AS work, session, holder, deadline FROM task JOIN run ON run.id = run
    UNION ALL SELECT 'integration', session, holder, deadline FROM integration WHERE run IS NOT NULL`;
  return tx.all(sql).find((row) => (row.work !== table || row.session !== session) && holds(row)) ?? null;
}

// `act(turn)` once no other one is at work, read first without a lock. It takes the reservation in a transaction where `turn(tx)`
// reads again: a turn lost there leaves nothing, and is waited for again. `known()`: the answer is there, and needs no turn.
export async function inTurn(registry, table, session, known, act) {
  const lost = Symbol('turn lost');
  const turn = (tx) => { if (otherWork(tx, table, session)) throw lost; };
  let said = false;
  for (let free = known(); ; free = false) {
    for (let other; !free && (other = otherWork(registry, table, session)); await pause(1000)) {
      const what = other.work === 'task' ? 'check' : 'merge';
      if (!said) process.stderr.write(`waiting for the ${what} of ${other.session}\n`);
      said = true;
    }
    try {
      return act(turn);
    } catch (error) {
      if (error !== lost) throw error;
    }
  }
}

// A session row with what only the system tells: whether its harness lives.
export const seen = (session) => session && { ...session, alive: isAlive(session.process) };
// A dialog still waits: `awaits` is what the transcript says, when read. `turnRuns`, of a `seen` row, is for delays and signals
// only: the end of a turn can be lost, and a killed harness records none.
export const asks = (session) => session.awaits ?? Boolean(session.dialog);
export const turnRuns = (session, now) =>
  session.turn === 1 && session.alive && (now < session.turn_at + SILENCE_DELAY || Boolean(session.dialog));

// The items of a session: its own, and those of the orchestrator while it holds the lease. Takes its address twice.
export const MINE = `recipient IN (?, (SELECT 'S0' FROM lease WHERE ${HOLDS_LEASE} AND session = ?))`;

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

// `taken` is the row that `take` returned. The window of a start takes its reservation over: only the attempt tells there.
export function isMine(registry, table, taken) {
  const { attempt, state, holder, deadline } = read(registry, table, taken[KEY[table]]);
  return table === 'session' ? attempt === taken.attempt && state !== 'closed' : holder === taken.holder && deadline === taken.deadline;
}

export function checkMine(registry, table, taken) {
  if (!isMine(registry, table, taken)) refuse('reservation-lost', `another call has taken ${table} ${taken[KEY[table]]}`);
}

// Ends the reservation in the transaction that records the result.
export function finish(tx, table, taken) {
  checkMine(tx, table, taken);
  tx.run(`UPDATE ${table} SET holder = NULL, deadline = NULL WHERE ${KEY[table]} = ?`, taken[KEY[table]]);
}

// Before its groups are stopped, a session that is released, abandoned or replaced loses its rights. Returns the new number. What
// its harness tells from then on is refused: it is `interrupted`, in a turn, and the human may have written there.
export function takeRights(tx, address) {
  const lost = 'holder = NULL, deadline = NULL, process = NULL, turn = 1, interactive = 1';
  tx.run(`UPDATE session SET attempt = attempt + 1, ${lost} WHERE address = ?`, address);
  return read(tx, 'session', address).attempt;
}

// The window of a start calls this before it runs the harness: the reservation passes to its process, which stands for the
// harness from then on. Refused, it must exit. `write` has already refused an attempt that is not the current one.
export function claim(registry, actor) {
  return registry.write(actor, 'claim', (tx) => {
    const session = read(tx, 'session', actor.session);
    if (!holds(session)) refuse('reservation-lost', `the start of ${actor.session} is over: no harness may run`);
    if (session.process) refuse('already-claimed', `another window already runs ${actor.session}`);
    tx.run('UPDATE session SET holder = ?, process = ? WHERE address = ?', identity(), identity(), actor.session);
  });
}
