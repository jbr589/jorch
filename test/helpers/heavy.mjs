// What a test reads or changes in the file of the heavy works, and what it sees of the processes that these leave.
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { stopAtEnd } from './cleanup.mjs';
import { until } from './e2e.mjs';
import { run, tempDir } from './repo.mjs';

export const HEAVY = fileURLToPath(new URL('../../src/heavy-cli.mjs', import.meta.url));
const HURRY = new URL('./hurry.mjs', import.meta.url).href;

// The state of a process by the system, null once it is gone. Z: dead, not read yet by its parent, unless it has other threads.
const statOf = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const [state, , group] = fields;
    return { state: state === 'Z' && Number(fields[17]) > 1 ? 'Z, not alone' : state, group: Number(group), nice: Number(fields[16]) };
  } catch {
    return null;
  }
};
export const isLiving = (pid) => !['Z', 'X', undefined].includes(statOf(pid)?.state);
export const niceOf = (pid) => statOf(pid)?.nice;
// The nice of each thread of each process of a group.
export const groupNices = (group) =>
  readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && statOf(pid)?.group === Number(group)).flatMap((pid) => {
    try {
      return readdirSync(`/proc/${pid}/task`).map((thread) => statOf(`${pid}/task/${thread}`)?.nice).filter((nice) => nice !== undefined);
    } catch {
      return []; // gone meanwhile
    }
  });
export const groupLives = (group) =>
  readdirSync('/proc').some((pid) => /^\d+$/.test(pid) && statOf(pid)?.group === Number(group) && isLiving(pid));

// From now on, a process that this one kills takes its time to die, as a large one that frees its memory: it is there until the `kills`th
// SIGKILL, and its environment cannot be read any more. `isSlow(target)`: whether the one that `process.kill` is given is so. `reused`: its
// number is then the one of another process. Returns { killed, end }: what was given to `process.kill`, and what makes it die at the next one.
export function slowToDie(t, kills, { isSlow = () => true, reused = false } = {}) {
  const [{ kill }, { readFileSync: read }] = [process, fs];
  const killed = [];
  process.kill = (target, signal) => {
    if (signal !== 'SIGKILL' || !isSlow(target)) return kill.call(process, target, signal);
    killed.push(target);
    return kill.call(process, target, killed.length < kills ? 0 : signal); // 0: it fails as SIGKILL does when nothing is there
  };
  fs.readFileSync = (file, ...rest) => {
    const [, pid, name] = /^\/proc\/(\d+)\/(environ|stat)$/.exec(file) ?? [];
    if (!pid || !killed.includes(Number(pid))) return read(file, ...rest);
    if (name === 'environ') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    return reused ? read(file, ...rest).replace(/(\) (?:\S+ ){19})(\d+)/, (_, before, start) => before + (Number(start) + 1)) : read(file, ...rest);
  };
  syncBuiltinESMExports();
  stopAtEnd(t, () => {
    Object.assign(process, { kill });
    fs.readFileSync = read;
    syncBuiltinESMExports();
  });
  return { killed, end: () => { kills = 0; } };
}

// `sql` on the file `heavy.db` of a state folder: the rows, or what it changed.
export function heavy(dir, sql = 'SELECT * FROM work ORDER BY id', ...values) {
  const db = new DatabaseSync(join(dir, 'heavy.db'), { timeout: 5000 });
  try {
    return /^SELECT/.test(sql) ? db.prepare(sql).all(...values) : db.prepare(sql).run(...values);
  } finally {
    db.close();
  }
}
export const rows = (dir) => (existsSync(join(dir, 'heavy.db')) ? heavy(dir) : []);

// Stops a process that writes in that file, but not in the middle of a transaction: it would keep the others out.
export async function freeze(child, dir) {
  await until('the process stopped outside a transaction', () => {
    child.kill('SIGSTOP');
    if (statOf(child.pid)?.state !== 'T') return false;
    try {
      heavy(dir, 'UPDATE work SET seen = seen');
      return true;
    } catch {
      child.kill('SIGCONT');
      return false;
    }
  });
}

// In the environment of a command: a delay above `OVER` ms passes once the test says so with `pass(delay)`.
export function delays(root) {
  const [file, passed] = [join(root, 'delays'), join(root, 'passed')];
  return {
    env: { NODE_OPTIONS: `--import=${HURRY}`, DELAYS: file, OVER: '9000', PASSED: passed },
    asked: () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(Number) : []),
    pass: (delay) => writeFileSync(`${passed}-${delay}`, ''),
  };
}

// `jorch-heavy` on a state folder. The commands of `work(name)` write in `log`, in the folder `root`, when they begin and when they end,
// with their process, and wait in between while `hold-<name>` exists, though not for ever.
export function commands(t, root, state) {
  // What a killed call leaves has the state folder of this test, or of one of its checkouts. It holds the output of that call open.
  const isOurs = (one) => one === `JORCH_STATE_DIR=${state}` || one.startsWith(`JORCH_STATE_DIR=${state}/`);
  const sweep = () => {
    for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        if (readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').some(isOurs)) process.kill(pid, 'SIGKILL');
      } catch {}
    }
  };
  const at = (name) => join(root, name);
  const log = () => (existsSync(at('log')) ? readFileSync(at('log'), 'utf8').trim().split('\n') : []);
  const script = `echo "begin $2 $$" >> "$1/log"; n=0
while [ -e "$1/hold-$2" ] && [ $n -lt 1500 ]; do sleep 0.02; n=$((n+1)); done; echo "end $2 $$" >> "$1/log"`;
  return {
    ...{ root, state, at, log },
    // Its last argument may be variables: JORCH_SESSION, NODE_OPTIONS...
    heavy(...args) {
      const env = typeof args.at(-1) === 'object' ? args.pop() : {};
      const running = run(process.execPath, [HEAVY, ...args], { env: { JORCH_STATE_DIR: state, ...env } });
      stopAtEnd(t, () => (running.child.kill('SIGKILL'), sweep(), running));
      running.said = '';
      running.child.stderr.on('data', (text) => (running.said += text));
      return running;
    },
    work: (name) => ['sh', '-c', script, 'sh', root, name],
    hold: (name) => writeFileSync(at(`hold-${name}`), ''),
    free: (name) => rmSync(at(`hold-${name}`)),
    names: () => log().map((line) => line.split(' ').slice(0, 2).join(' ')),
    // Resolves, once `count` commands of that name have begun, to the process of the last one.
    began: (name, count = 1) => {
      const lines = () => log().filter((line) => line.startsWith(`begin ${name} `));
      return until(`${count} ${name} at work`, () => lines().length >= count).then(() => Number(lines()[count - 1].split(' ')[2]));
    },
    rows: () => rows(state),
    // Resolves once `count` of them wait.
    waiting: (count) => until(`${count} that wait`, () => rows(state).filter((row) => row.at === null).length === count),
    change: (sql, ...values) => heavy(state, sql, ...values),
    says: (running, text) => until(`"${text}" said`, () => running.said.includes(text)),
  };
}

// The same on a state folder of its own, with the settings of `config.json`.
export function machine(t, config) {
  const root = tempDir(t);
  const state = join(root, 'state');
  mkdirSync(state, { mode: 0o700 });
  if (config !== undefined) writeFileSync(join(state, 'config.json'), JSON.stringify(config));
  return commands(t, root, state);
}
