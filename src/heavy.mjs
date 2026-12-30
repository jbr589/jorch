// The turn of heavy works, one stock for the whole machine: the checks, the merges of runs, and the commands of `jorch-heavy`. The file
// `heavy.db` holds one row for each that waits or works now, and nothing else: it alone says who has a place.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { constants, getPriority, loadavg, setPriority } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { CHECK_DELAY, HEAVY_DELAY, INTEGRATION_DELAY, cleanEnv, heavyOf, oneLine, refuse, tryOr } from './config.mjs';
import { discardLeftovers, execute, playIn, quotable, stopGiven, stopGroup, stopProcess } from './git.mjs';
import { holds, identity, isAlive } from './hold.mjs';
import { cpuUsed, freeMemory, oomKills } from './runner/scope.mjs';
import { hidden } from './secrets.mjs';

export const MARK = 'JORCH_HEAVY'; // in the environment of what a command starts: the name of its place
const LIMITS = { check: CHECK_DELAY, merge: INTEGRATION_DELAY, command: HEAVY_DELAY };
const GRACE = 2 * 60_000; // past its limit, for a work that ends by itself to say so
const SILENCE = 30_000; // without a sign of life, one that waits is passed by the others
const BEAT = 5_000; // between two signs of life
const LOCKED = 30_000; // how long `heavy.db` may stay busy before a work goes without a turn
const ASKED = 10_000; // how long an answer of `heavy.busy` holds
const BUSY_DELAY = 30 * 60_000; // from its first yes: a work then goes beside the other program
const SETTLE = 20_000; // with `heavy.free`, after a work has begun: it takes its memory only after some seconds

// `at`: when it began to work, null while it waits. `inside`: a merge in a heavy command, which takes no place. `groups`: a JSON list,
// the process groups of what it runs. `yes`: the first one of `heavy.busy`. `lost`: another work stops it, and takes its place.
const TABLE = `CREATE TABLE IF NOT EXISTS work (
  id INTEGER PRIMARY KEY AUTOINCREMENT, place TEXT NOT NULL UNIQUE, process TEXT NOT NULL, session TEXT, kind TEXT NOT NULL,
  command TEXT, inside INTEGER NOT NULL, since INTEGER NOT NULL, seen INTEGER NOT NULL, at INTEGER, deadline INTEGER,
  groups TEXT NOT NULL DEFAULT '[]', yes INTEGER, lost INTEGER NOT NULL DEFAULT 0
) STRICT`;

const said = new Set();
const say = (text) => process.stderr.write(`${text}\n`);
export const warn = (text) => said.has(text) || (said.add(text), say(`warning: ${text}`)); // once in each process

// A heavy work yields the processor to all else, once it has its turn. None comes back from that priority, so a check or a merge gives it
// to what it runs and keeps its own: a merge played again waits as before. `jorch-heavy` runs one command and ends: it takes the priority
// itself, and its command is born with it. A priority that cannot be set refuses no work.
const NICE = constants.priority.PRIORITY_LOW; // 19
const keeps = (what, error) => warn(`${what} keeps its priority: ${oneLine(error.message)}`);
export function yieldSelf() {
  try {
    setPriority(NICE);
  } catch (error) {
    keeps('this command', error);
  }
}
// `pid`: the leader of the group of a command. `renice` alone reaches all that this group has already started, threads included.
function yieldGroup(pid) {
  if (getPriority() >= NICE) return; // born with it
  const options = { env: cleanEnv(), stdio: 'ignore', timeout: 5000, killSignal: 'SIGKILL' };
  const { status, signal, error } = spawnSync('renice', ['-n', String(NICE), '-g', String(pid)], options);
  if (status === 0) return;
  try {
    setPriority(pid, NICE);
  } catch (failed) {
    if (failed.info?.code !== 'ESRCH') keeps('a command', failed); // else it is over
    return;
  }
  const why = error?.code ?? signal ?? `exit code ${status}`;
  warn(`renice has not worked (${why}): what a command has started at once may keep its priority`);
}

const settings = (dir) => {
  const found = heavyOf(dir);
  if (found.wrong) warn(found.wrong);
  return found;
};

// WAL: whoever reads keeps nobody from writing, even stopped in the middle of it.
function open(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'heavy.db');
  closeSync(openSync(file, 'a', 0o600));
  const db = new DatabaseSync(file, { timeout: 500 });
  const call = (method) => (sql, ...values) => db.prepare(sql)[method](...values);
  const made = { all: call('all'), get: call('get'), run: call('run'), close: () => db.close() };
  made.write = (act) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = act();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };
  try {
    for (const sql of ['PRAGMA journal_mode = WAL', 'PRAGMA synchronous = NORMAL', TABLE]) db.exec(sql);
    made.all('SELECT * FROM work');
    return made;
  } catch (error) {
    db.close();
    throw error;
  }
}
const ROWS = 'SELECT * FROM work ORDER BY at, id';
const isLocked = (error) => [5, 6].includes(error.errcode & 0xff); // SQLITE_BUSY and SQLITE_LOCKED, in all their forms

const GIVEN_UP = Symbol('given up');
// The result of `act`, tried again while another process holds the file, unless `over()`. One stopped by Ctrl-Z could hold it for ever.
async function patient(act, over) {
  let late = false;
  const timer = setTimeout(() => { late = true; }, LOCKED);
  try {
    for (;;) {
      try {
        return act();
      } catch (error) {
        if (!isLocked(error)) throw error;
        if (late) throw new Error('another process has kept it locked for 30 seconds', { cause: error });
      }
      if (over()) throw GIVEN_UP;
      await pause(50);
    }
  } finally {
    clearTimeout(timer);
  }
}

const inOrder = (one, other) => (other.kind === 'merge') - (one.kind === 'merge') || one.id - other.id;
const isMute = (row, now) => now - row.seen > SILENCE;
// Of a work that has its place: killed, or past its limit and the grace.
const isBroken = (row, now) => row.at !== null && (now > row.deadline + GRACE || !isAlive(row.process));

// The free memory, or null when it cannot be read: the works then go as without `heavy.free`.
function freeFor(dir) {
  try {
    return freeMemory(dir);
  } catch (error) {
    warn(`the free memory cannot be read, and heavy.free is left out: ${oneLine(error.message)}`);
    return null;
  }
}
// Rounded so that what is free never reads as what is asked while it is less.
const inGB = (bytes, round) => `${(round((bytes / 1024 ** 3) * 10) / 10).toFixed(1)} GB`;
const lackOf = ({ free, asked }) => `waiting for memory: ${inGB(free, Math.floor)} free, ${inGB(asked, Math.ceil)} asked, \
and none starts within ${SETTLE / 1000} seconds of another`;

// Where `own`, a row that waits, stands among all of them. `first`: nobody that waits goes before it, but merges in heavy commands, which
// leave to those outside what a killed work has left. `go`: a place is there for it, the `last` one if so; else `behind`, the row that it
// waits for, or `short`, the memory that it waits for. One merge at a time, whatever the stock. With `heavy.free`, nobody passes one that
// could have a place, and a work goes beside another one only with that much memory free, and not as that one has just begun.
function standing(dir, rows, own, { places, free: asked }, now) {
  const others = rows.filter((row) => row.place !== own.place);
  const working = others.filter((row) => row.at !== null);
  const merge = working.find((row) => row.kind === 'merge');
  const held = working.filter((row) => !row.inside);
  const line = others.filter((row) => !own.inside && row.at === null && inOrder(row, own) < 0);
  const before = line.filter((row) => !isMute(row, now)).sort(inOrder);
  const first = before.every((row) => row.inside);
  if (own.kind === 'merge' && merge) return { first, behind: merge };
  if (own.kind === 'merge' && before.length) return { first, behind: held[0] ?? before[0] };
  if (own.inside) return { first, go: true };
  // A merge that cannot go yet, beside another one, holds nobody back. Nor does one in a heavy command, which takes no place.
  const ahead = before.filter((row, index) => !row.inside && (row.kind !== 'merge' || (!merge && index === 0)));
  const used = held.length + ahead.length;
  if (used >= places) return { first, behind: held[0] ?? ahead[0] };
  const go = { first, go: true, last: used === places - 1 };
  if (asked === null) return go;
  const living = working.filter((row) => !isBroken(row, now)); // the others are stopped before anything begins
  const beside = living.some((row) => !row.inside);
  if (!beside && !ahead.length) return go; // the first place never waits for memory
  const free = freeFor(dir);
  if (free === null) return go;
  if (ahead.length) return { first, behind: ahead[0] };
  const settling = living.some((row) => now - row.at < SETTLE);
  return settling || free < asked ? { first, short: { free, asked } } : go;
}

const nameOf = ({ kind, session }) => `the ${kind} of ${session ?? 'the human'}`;
const PROGRAM = 'another program at work on this machine (heavy.busy)';

// Whether another program works on this machine, by the command of the human. What cannot tell counts as a no.
async function isProgramBusy(dir, busy) {
  const output = await execute(busy, dir, cleanEnv(), 5000, () => {});
  const { code, signal, stdout } = output;
  if (code === 0 && !signal) return stdout !== '';
  const why = signal ? `ended by ${signal}` : code === null ? 'cannot start' : `exit code ${code}`;
  const { stderr, notes } = quotable(output, ['stderr']);
  const missing = notes.map((note) => `; ${note}`).join('');
  warn(`heavy.busy says nothing, and counts as a no: ${oneLine(`${why} ${hidden(stderr)}`).slice(0, 300)}${missing}`);
  return false;
}

const groupsIn = (db, place) => JSON.parse(db.get('SELECT groups FROM work WHERE place = ?', place)?.groups ?? '[]');

// Stops all that a work has started, and sees it gone. The process of a check or a merge is let live: it finds its place lost. `groups()`
// is read once its processes are gone: a call inside it may have added its own until then.
async function stopWork(dir, row, groups) {
  if (row.kind === 'command' && row.process !== identity()) await stopProcess(row.process);
  const names = (one) => one.startsWith(`${MARK}=`) && one.slice(MARK.length + 1).split(' ').includes(row.place);
  if (row.kind === 'command') await stopGiven(`a process of ${nameOf(row)}`, names);
  for (const group of groups()) await stopGroup(group);
  await discardLeftovers(dir, row.process); // the commands of a check or a merge, this one or one that the command had called
}

// The place that a work takes once its turn has come: { facts, recorded, mark, check, cpu, started, ended, leave }, or null when `over()`
// says, while it waits, that it needs none any more. `past.yes` is the first yes that `heavy.busy` gave to an earlier round. Nothing is
// refused: where `heavy.db` cannot be opened, or stays locked, the work goes without a turn, and says so.
export async function takePlace(dir, { kind, session = null, command = null, over = () => false, past = {} }) {
  const own = { place: randomBytes(16).toString('hex'), process: identity(), session, kind, command, since: Date.now() };
  // In the checkout of a check or a merge, whose place holds it: the stock of its state folder is nobody's.
  if (/\/checkouts\/[0-9a-f]{12}\/state$/.test(dir)) return placeOf(dir, null, own, past, { place: null });
  let db = null;
  try {
    db = await patient(() => open(dir), over);
    // The mark that a call of a heavy command finds names a place that is at work here, or gives nothing.
    const at = (name) => db.get('SELECT * FROM work WHERE place = ?', name);
    const container = await patient(() => (process.env[MARK] ?? '').split(' ').map(at).find((row) => row && isAlive(row.process)), over);
    if (container && kind !== 'merge') return placeOf(dir, db, own, past, container);
    await waitForTurn(dir, db, Object.assign(own, { inside: Number(Boolean(container)), within: container?.place }), over, past);
  } catch (error) {
    if (db) tryOr(() => db.run('DELETE FROM work WHERE place = ?', own.place), null);
    if (db) db.close();
    if (error === GIVEN_UP) return null;
    warn(`${join(dir, 'heavy.db')} cannot be used: ${oneLine(error.message)}: this goes without a turn`);
    db = null;
  }
  return placeOf(dir, db, own, past);
}

// Resolves once `own` has its place in the file, with what is kept of its wait in `own.turn`: `held`, the milliseconds by cause, and
// `beside`, how many other works had a place as it took its own, the heavy command that it is in left out.
async function waitForTurn(dir, db, own, over, past) {
  const write = (act) => patient(() => db.write(act), over);
  const enter = () => db.run(`INSERT INTO work (place, process, session, kind, command, inside, since, seen, yes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, own.place, own.process, own.session, own.kind, own.command, own.inside, own.since, Date.now(),
  past.yes ?? null);
  let [told, beat, answer, toldMemory] = ['', 0, null, false];
  const held = {};
  let [cause, from] = ['other', own.since];
  // The time since the last call goes to the cause found then.
  const holdBy = (next) => {
    const now = Date.now();
    held[cause] = (held[cause] ?? 0) + now - from;
    [cause, from] = [next, now];
  };
  const tell = (text) => {
    if (text !== told) say(text);
    told = text;
  };
  for (;; await pause(200)) {
    if (over()) throw GIVEN_UP;
    if (Date.now() - beat > BEAT || beat > Date.now()) {
      await write(() => {
        if (!db.run('UPDATE work SET seen = ? WHERE place = ?', Date.now(), own.place).changes) enter();
        const dead = db.all('SELECT * FROM work WHERE at IS NULL').filter((row) => !isAlive(row.process));
        for (const { place } of dead) db.run('DELETE FROM work WHERE place = ?', place);
      });
      beat = Date.now();
    }
    const found = settings(dir);
    const { busy } = found;
    const look = () => {
      const [rows, now] = [db.all(ROWS), Date.now()];
      const me = rows.find((row) => row.place === own.place);
      if (!me) return { behind: null }; // somebody has emptied the file: it enters again
      // From inside a heavy command, that command is left to those outside.
      const broken = rows.filter((row) => row.place !== own.place && isBroken(row, now) && (!own.inside || row.kind === 'merge'));
      const beside = rows.filter((row) => row.at !== null && !row.inside && ![own.place, own.within].includes(row.place)).length;
      return { ...standing(dir, rows, me, found, now), broken, beside, yes: me.yes };
    };
    const { first, go, last, behind, short, broken, yes } = await patient(look, over);
    holdBy(behind ? 'place' : short ? 'memory' : 'other');
    // Of the same check or merge, called twice, the second one is refused as soon as the first has its reservation: it waits for nothing,
    // unless the first one waits too. First of the line, that one goes at once, but for the other program or for what does not end.
    const isTwin = behind && own.kind !== 'command' && own.kind === behind.kind && own.session === behind.session;
    const began = behind?.at ?? (behind?.yes === null ? behind.since : 0);
    if (behind && !(isTwin && Date.now() - began < 60_000)) tell(`waiting for ${nameOf(behind)}`);
    if (short && !toldMemory) { // once: what is free changes at each look
      tell(lackOf(short));
      toldMemory = true;
    }
    if (behind === null) beat = 0;
    if (!broken || !(go || (first && broken.length))) continue;
    if (broken.length) holdBy('other');
    try {
      // What a work killed or past its limit has left is seen gone before anything begins. Marked first: its own process may still look.
      for (const { place } of broken) {
        const row = await write(() => {
          const row = db.get('SELECT * FROM work WHERE place = ?', place);
          if (!row || !isBroken(row, Date.now())) return null;
          db.run('UPDATE work SET lost = 1 WHERE place = ?', place);
          return row;
        });
        if (row) await stopWork(dir, row, () => groupsIn(db, place));
        if (row) await write(() => db.run('DELETE FROM work WHERE place = ?', place));
      }
      if (go) await discardLeftovers(dir);
    } catch (error) {
      if (error === GIVEN_UP || error.errcode || error.cause) throw error;
      tell(`waiting: ${error.message}`);
      continue;
    }
    const late = yes !== null && Date.now() - yes >= BUSY_DELAY;
    if (last && busy && !late) {
      holdBy('program');
      if (answer === null) {
        answer = await isProgramBusy(dir, busy);
        setTimeout(() => { answer = null; }, ASKED).unref();
      }
      if (answer) {
        await write(() => db.run('UPDATE work SET yes = ifnull(yes, ?) WHERE place = ?', Date.now(), own.place));
        tell(`waiting for ${PROGRAM}`);
        continue;
      }
    }
    // Looked at again as it is taken: two that look at the same time never both go.
    const taken = await write(() => {
      const now = look();
      if (!now.go || now.broken.length || (now.last && !last)) return false;
      const at = Date.now();
      const sql = 'UPDATE work SET at = ?, seen = ?, deadline = ? WHERE place = ?';
      db.run(sql, at, at, at + LIMITS[own.kind], own.place);
      return now;
    });
    if (!taken) continue;
    holdBy(null);
    own.turn = { held: Object.fromEntries(Object.entries(held).filter(([, time]) => time > 0)), beside: taken.beside };
    if (last && busy && late) say('30 minutes have passed since the first yes of heavy.busy: going beside the other program, if it still works');
    return;
  }
}

// `container`: the row of the heavy command that this one is in, whose `place` is null in a checkout. This one has then no place to give
// back, and ends its own group and nothing else.
function placeOf(dir, db, own, past, container = null) {
  const name = container ? container.place : own.place;
  // For the events alone, to be analysed later: what cannot be read is left out, and says nothing.
  const facts = { waited: Date.now() - own.since, ...own.turn, free: tryOr(() => freeMemory(dir), undefined), load: loadavg()[0] };
  const used = cpuUsed();
  const groups = new Set();
  const kills = oomKills();
  // Of the processes of its group, while it had its place. A count that cannot be read says nothing.
  const tellKills = () => {
    if (kills === null || !(oomKills() > kills)) return;
    const whose = process.env.JORCH_SESSION ? 'this session' : 'this group';
    warn(`the system has killed a process of ${whose} for lack of memory: see memory in the guide`);
  };
  // One that cannot be read says nothing: the work goes on.
  const isLost = () => db !== null && tryOr(() => db.get('SELECT 1 FROM work WHERE place = ? AND lost = 0', name) === undefined, false);
  const change = (sql, group) => db && tryOr(() => db.run(sql, group, name), null);
  const place = {
    facts,
    recorded: !container || container.place !== null, // the registry of a checkout is nobody's either
    // What its command is given, beside the mark of a work that it is in, in another state folder for instance.
    mark: container ? {} : { [MARK]: [process.env[MARK], name].filter(Boolean).join(' ') },
    check() {
      if (isLost()) refuse('reservation-lost', 'past its limit, this work has lost its turn to another one: run the same command again');
    },
    // The processor time that the group of the caller has used since the turn, in milliseconds.
    cpu() {
      const now = cpuUsed();
      return used === undefined || now === undefined ? undefined : now - used;
    },
    // Called for each command: its group is in the row before anything else is done, and one that began too late is stopped.
    started(group) {
      groups.add(group);
      change("UPDATE work SET groups = json_insert(groups, '$[#]', ?) WHERE place = ?", group);
      yieldGroup(JSON.parse(group).pid);
      if (isLost()) tryOr(() => process.kill(-JSON.parse(group).pid, 'SIGKILL'), null);
    },
    ended(group) {
      if (!group) return;
      groups.delete(group);
      const kept = '(SELECT json_group_array(value) FROM json_each(groups) WHERE value <> ?)';
      change(`UPDATE work SET groups = ${kept} WHERE place = ?`, group);
    },
    // Gives the place back, once all that the work had started is seen gone. When something does not end, the row stays: the next work
    // stops it, and nothing begins before that.
    async leave() {
      try {
        if (container) for (const group of groups) await stopGroup(group);
        else await stopWork(dir, own, () => [...groups, ...(db ? groupsIn(db, name) : [])]);
        for (const group of groups) place.ended(group);
        if (db && !container) {
          past.yes = await patient(() => db.get('SELECT yes FROM work WHERE place = ?', name)?.yes ?? null, () => false);
          await patient(() => db.run('DELETE FROM work WHERE place = ?', name), () => false);
        }
      } catch (error) {
        warn(`the place of this work is not given back: ${oneLine(error.message)}`);
      } finally {
        tellKills();
        playIn(null);
        if (db) tryOr(() => db.close(), null);
      }
    },
  };
  playIn(place);
  return place;
}

// `work(act(turn), place)` once the turn of a check or of the merge of a run has come: the place is given back when it ends, whatever its
// end. `act` takes the reservation in a transaction where it calls `turn(tx, event)`: without a place, that leaves nothing, and the turn is
// waited for; with one, the event says what is known of that turn. `known()`: the answer is there, and needs none. Nor does a call whose
// own session has the same one at work: `take` refuses it.
// Once its place is lost, the work ends with `reservation-lost`, whatever else it says.
export async function inTurn(registry, table, session, known, act, work, past) {
  const rows = { task: 'task JOIN run ON run.id = run', integration: 'integration' }[table];
  const isUnderWay = (tx) => tx.all(`SELECT holder, deadline FROM ${rows} WHERE session = ?`, session).some(holds);
  const kind = { task: 'check', integration: 'merge' }[table];
  const lost = Symbol('no turn');
  for (let free = known(); ; free = false) {
    const place = free ? null : await takePlace(registry.dir, { kind, session, over: () => isUnderWay(registry), past });
    const turn = (tx, event) => {
      if (!place && !isUnderWay(tx)) throw lost;
      if (place) event.detail = place.facts;
    };
    try {
      return await work(act(turn), place);
    } catch (error) {
      place?.check();
      if (error !== lost) throw error;
    } finally {
      await place?.leave();
    }
  }
}

// What works and waits now, in the order in which it will go, for the status: { used, total, works }. Nothing without the file.
export function heavyState(dir) {
  if (!existsSync(join(dir, 'heavy.db'))) return { used: 0, total: heavyOf(dir).places, works: [] };
  const found = settings(dir);
  const db = open(dir);
  try {
    const now = Date.now();
    const rows = db.all(ROWS).filter((row) => row.at !== null || isAlive(row.process)); // whoever waits takes the dead out
    // A merge in a heavy command is a part of that one.
    const own = rows.filter((row) => !row.inside);
    const working = own.filter((row) => row.at !== null);
    const waiting = own.filter((row) => row.at === null)
      .sort((one, other) => isMute(one, now) - isMute(other, now) || inOrder(one, other));
    const stateOf = (row) => {
      if (row.at !== null) return isAlive(row.process) ? 'works' : 'killed';
      if (isMute(row, now)) return 'stopped';
      const { short, last } = standing(dir, rows, row, found, now);
      if (short) return 'memory';
      return row.yes !== null && last ? 'program' : 'waits';
    };
    const works = [...working, ...waiting].map((row) => {
      const command = row.command === null ? null : oneLine(row.command);
      const short = command?.length > 60 ? `${command.slice(0, 57)}...` : command;
      return { session: row.session, kind: row.kind, command: short, state: stateOf(row), since: row.at ?? row.since };
    });
    return { used: working.length, total: found.places, works };
  } finally {
    db.close();
  }
}

const STATES = {
  killed: ', killed: the next one stops what it has left', stopped: ', gives no sign of life: the others pass it',
  program: `, for ${PROGRAM}`, memory: ', for memory',
};
export function heavyLine({ used, total, works }) {
  const lineOf = (one) => {
    const command = one.command === null ? '' : ` ${JSON.stringify(one.command)}`;
    return `${nameOf(one)}${command} since ${new Date(one.since).toISOString()}${STATES[one.state] ?? ''}`;
  };
  const shown = (word, wanted) => {
    const lines = works.filter(({ state }) => ['works', 'killed'].includes(state) === wanted).map(lineOf);
    return lines.length ? `, ${word} ${lines.join('; ')}` : '';
  };
  return `heavy works: ${used} of ${total}${shown('at work', true)}${shown('waiting', false)}`;
}
