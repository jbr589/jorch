// The mutations of `jorch-mutate`, played several at once, each worker in its own copy of the working tree: the tree of the caller is
// only read. Nothing is known of the tests but their command and its exit code.
import { spawn } from 'node:child_process';
import {
  chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync,
} from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { oneLine, shellQuote, tryOr } from './config.mjs';
import { groupOf, stopGroup } from './git.mjs';
import { identity } from './hold.mjs';

// The name of the folder of the copies says whose it is: the process and its start. Kept short: the paths of the tests grow by it,
// and a Unix socket takes 107 characters at most.
const PREFIX = 'jm-';
const COPIES = /^jm-([0-9a-z]+)-([0-9a-z]+)-\w{6}$/;
const LIST_KEYS = ['command', 'mutations'];
const KEYS = ['name', 'file', 'old', 'new', 'tests'];
// What a git hook, or whoever runs us, may have set: each would have a git of the copy write in the repository of the caller.
const TO_THE_CALLER = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_SHALLOW_FILE', 'GIT_CONFIG',
];

export class BadList extends Error {}
const bad = (text) => {
  throw new BadList(text);
};

const isWords = (value) => Array.isArray(value) && value.every((one) => typeof one === 'string');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// A misspelt key would else be left out without a word.
const onlyKeys = (value, keys, of) => {
  const other = Object.keys(value).find((key) => !keys.includes(key));
  if (other !== undefined) bad(`${of} has the unknown key ${JSON.stringify(other)}: the keys are ${keys.join(', ')}`);
};

// { command, mutations } from the file of the list.
export function readList(file) {
  let found;
  try {
    if (!statSync(file).isFile()) bad(`${file} is not a file`); // a pipe would be waited for without end
    found = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof BadList) throw error;
    bad(`${file} cannot be read: ${oneLine(error.message)}`);
  }
  if (!isObject(found)) bad(`${file} is not a list: an object with "mutations", and "command" if the tests are not node --test`);
  onlyKeys(found, LIST_KEYS, 'the list');
  const { command = ['node', '--test'], mutations } = found;
  if (!isWords(command) || !command[0]) bad('"command" is not a list of words, the first one a program');
  if (!Array.isArray(mutations) || !mutations.length) bad('"mutations" is not a list of at least one mutation');
  mutations.forEach((one, index) => {
    const of = `mutation ${index + 1}`;
    if (!isObject(one)) bad(`${of} is not an object`);
    onlyKeys(one, KEYS, of);
    for (const key of ['name', 'file', 'old']) if (typeof one[key] !== 'string' || !one[key]) bad(`${of} has no "${key}"`);
    if (typeof one.new !== 'string') bad(`${of} has no "new"`);
    if (!isWords(one.tests)) bad(`${of} has no "tests", a list of words`);
    // An absolute path would lead out of the copy, to the sources that are not mutated.
    if ([one.file, ...one.tests].some(isAbsolute)) bad(`${of} has an absolute path: "file" and "tests" are relative`);
  });
  return { command, mutations };
}

// The first folder that holds `.git`, a folder or a file, from `from` upwards; null without one.
export function repositoryOf(from) {
  for (let folder = from; ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder;
    if (folder === dirname(folder)) return null;
  }
}

// The working tree. `from` itself outside any repository.
export const treeOf = (from) => repositoryOf(from) ?? from;

// Some tests leave folders that cannot be written in, and so cannot be emptied. A link is never followed.
function unlock(folder) {
  chmodSync(folder, 0o700);
  for (const entry of readdirSync(folder, { withFileTypes: true })) if (entry.isDirectory()) unlock(join(folder, entry.name));
}

export function remove(folder, warn) {
  try {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      unlock(folder);
      rmSync(folder, { recursive: true, force: true });
    }
  } catch (error) {
    warn(`${folder} is not removed: ${oneLine(error.message)}`);
  }
}

// Removes, in each folder, the copies of a call whose process is dead: killed, it has not done it.
export function sweep(folders, warn) {
  for (const folder of new Set(folders)) {
    for (const name of tryOr(() => readdirSync(folder), [])) {
      const [pid, start] = COPIES.exec(name)?.slice(1).map((part) => parseInt(part, 36)) ?? [];
      const found = pid && tryOr(() => lstatSync(join(folder, name)), null);
      if (!found || !found.isDirectory() || found.uid !== process.getuid()) continue;
      const living = tryOr(() => identity(pid), undefined); // undefined: it cannot be told, and the copies stay
      if (living === undefined) continue;
      if (living && JSON.parse(living).starttime === start) continue;
      remove(join(folder, name), warn);
    }
  }
}

export function makeTop(where) {
  const { pid, starttime } = JSON.parse(identity());
  return mkdtemp(join(where, `${PREFIX}${pid.toString(36)}-${starttime.toString(36)}-`));
}

const STOPPED = Symbol('stopped');

// A copy of `from` at `to`: all but `.git` and the copies of a call, which `--where` may put in the tree. A link is copied as it is
// written, and a pipe or a socket is left out. A folder that cannot be written in stays so: whoever removes the copy unlocks it.
async function copyTree(from, to, halted) {
  if (halted()) throw STOPPED;
  const found = await lstat(from);
  if (found.isDirectory()) {
    await mkdir(to);
    for (const name of await readdir(from)) {
      if (name !== '.git' && !COPIES.test(name)) await copyTree(join(from, name), join(to, name), halted);
    }
    await chmod(to, found.mode & 0o777);
  } else if (found.isSymbolicLink()) await symlink(await readlink(from), to);
  else if (found.isFile()) {
    await copyFile(from, to, constants.COPYFILE_FICLONE);
    await utimes(to, found.atime, found.mtime); // what is built stays newer than its source
  }
}

const tail = (file) => tryOr(() => {
  const fd = openSync(file, 'r');
  try {
    const { size } = fstatSync(fd);
    const bytes = Buffer.alloc(Math.min(size, 4000));
    readSync(fd, bytes, 0, bytes.length, size - bytes.length);
    return bytes.toString('utf8').trimEnd();
  } finally {
    closeSync(fd);
  }
}, '');

const shown = (words) => words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word))).join(' ');

// Where the occurrences of `old` begin, overlapping ones too.
function occurrences(bytes, old) {
  const found = [];
  for (let at = bytes.indexOf(old); at !== -1; at = bytes.indexOf(old, at + 1)) found.push(at);
  return found;
}

// Plays the list on `jobs` copies of `tree` in the folder `top`, from the folder `inside` of it. `place`: the place among the heavy
// works, which knows the group of each run of the tests. `say` prints one line of the result, `warn` what went wrong beside it.
// Returns { halt, run }: `run()` gives 0 when each mutation is seen, else 1; `halt()` stops all that runs, and nothing begins after.
export function mutations({ list, tree, inside, top, jobs, timeout, place, say, warn }) {
  const running = new Set();
  const start = join(top, 'start'); // the tree as it was: no test runs in it
  let halted = false;
  const halt = () => {
    halted = true;
    for (const pid of running) tryOr(() => process.kill(-pid, 'SIGKILL'), null);
  };

  // One run of the tests in a copy: { code, late, why }, with `why` when it could not be.
  async function play(worker, tests) {
    const [program, ...words] = [...list.command, ...tests];
    const cwd = join(worker.copy, inside);
    await mkdir(worker.tmp, { recursive: true });
    const out = openSync(worker.log, 'w');
    let pid;
    let group;
    let timer;
    try {
      if (halted) throw STOPPED;
      const env = { ...process.env, ...place.mark, TMPDIR: worker.tmp, PWD: cwd };
      for (const name of TO_THE_CALLER) delete env[name];
      worker.used = true; // before the tests start: whatever comes of them, this copy has served
      const result = await new Promise((done) => {
        const child = spawn(program, words, { cwd, env, stdio: ['ignore', out, out], detached: true });
        child.on('error', (error) => done({ why: `the tests cannot start: ${oneLine(error.message)}` }));
        child.on('exit', (code, signal) => done({ code, signal }));
        if (!child.pid) return;
        pid = child.pid;
        running.add(pid);
        group = groupOf(pid);
        place.started(group);
        timer = setTimeout(() => {
          done({ late: true }); // its group is stopped below
        }, timeout * 1000);
      });
      // A test run that is killed tells nothing of the change.
      if (result.signal || result.code === 137) result.why = `the tests were killed (${result.signal ?? 'exit code 137'})`;
      return result;
    } finally {
      clearTimeout(timer);
      closeSync(out);
      if (group) {
        await stopGroup(group).then(() => place.ended(group), (error) => warn(oneLine(error.message)));
        running.delete(pid);
      }
      remove(worker.tmp, warn);
    }
  }

  // What a run has left in a copy, even one that ends with 0, could turn the next one red: a copy that has served is made again
  // before it, from the tree as it was at the start. The mark stays until the copy is made, so that one that fails is made later.
  async function renew(worker) {
    if (!worker.used) return;
    try {
      // Unlocked first: `rm` fails at once on a locked folder, with other deletions still under way, which no second try may cross.
      tryOr(() => unlock(worker.copy), null); // the copy may not be there: what else is wrong, `rm` says
      await rm(worker.copy, { recursive: true, force: true });
      await copyTree(start, worker.copy, () => halted);
      worker.used = false;
    } catch (error) {
      if (error === STOPPED) throw error;
      throw new Error(`the copy cannot be made again: ${oneLine(error.message)}`);
    }
  }

  const over = `the tests went over their time limit of ${timeout} seconds`;
  const failureOf = ({ why, late, code }) => why ?? (late ? over : code !== 0 ? `exit code ${code}` : null);

  // One set of tests without any change, in each worker of the group at once, as its mutations will be. Says which one fails.
  async function unchanged(group, tests) {
    const failing = async (worker) => {
      await renew(worker);
      const why = failureOf(await play(worker, tests));
      return why && { why, output: tail(worker.log) };
    };
    let failed;
    await share(group, group, async (worker) => {
      failed = (await failing(worker)) ?? failed;
    });
    if (!failed) return true;
    const [worker] = group;
    let atOnce = false;
    if (group.length > 1) {
      // Played alone, it tells a test that fails from one that cannot run beside itself.
      const again = await failing(worker);
      atOnce = !again;
      failed = again ?? failed;
    }
    const alone = [];
    for (const test of !atOnce && tests.length > 1 ? tests : []) {
      await renew(worker);
      if (failureOf(await play(worker, [test])) !== null) alone.push(test);
    }
    if (halted) return true;
    const which = alone.length ? alone.join(', ') : tests.join(', ') || 'the command of the list';
    const together = !atOnce && tests.length > 1 && !alone.length ? ', which fail only together' : '';
    const when = atOnce ? `when played ${group.length} times at once` : 'without any change';
    say(`the tests fail ${when}, so nothing is mutated: ${which}${together}`);
    if (atOnce) say('they may not bear being played at once: --jobs 1 plays them alone');
    say(`"command" and "tests": ${shown([...list.command, ...tests])}: ${failed.why}`);
    if (failed.output) say(failed.output);
    say(`the copies are in ${dirname(top)}: for tests that refuse to run there, name another folder, outside any repository, with --where`);
    return false;
  }

  // The verdict of one mutation: [word, why].
  async function mutate(worker, { file, old, new: text, tests }) {
    await renew(worker);
    const path = resolve(worker.copy, inside, file);
    let real;
    try {
      real = await realpath(path);
    } catch (error) {
      return ['not played', `${file} cannot be read (${error.code})`];
    }
    // A link of the tree may lead back to the tree of the caller, or out of it.
    if (relative(worker.real, real).split(sep)[0] === '..') return ['not played', `${file} is not in the copy of the tree`];
    const found = await lstat(real);
    if (!found.isFile()) return ['not played', `${file} is not a file`];
    const bytes = await readFile(real);
    const at = occurrences(bytes, Buffer.from(old));
    if (at.length !== 1) return ['not played', `the text is ${at.length} times in ${file}, not exactly once`];
    // Each writing has a second of its own, after the present one: what the tree had built is older, and is built again, and a
    // cache that goes by date and size never takes one content for another. The file keeps its mode, even one that cannot be written.
    const write = async (content) => {
      worker.stamp = Math.max(worker.stamp, Math.floor(Date.now() / 1000)) + 1;
      await chmod(real, (found.mode & 0o777) | 0o600);
      await writeFile(real, content);
      await utimes(real, worker.stamp, worker.stamp);
      await chmod(real, found.mode & 0o777);
    };
    try {
      await write(Buffer.concat([bytes.subarray(0, at[0]), Buffer.from(text), bytes.subarray(at[0] + Buffer.byteLength(old))]));
      const result = await play(worker, tests);
      if (result.why) return ['not played', result.why];
      if (result.late) return ['not played', over];
      return [result.code === 0 ? 'not seen' : 'seen'];
    } finally {
      await write(bytes).catch((error) => {
        worker.spoilt = `the copy cannot be put back: ${oneLine(error.message)}`;
      });
    }
  }

  // `act` on each item, one at a time in each worker, all seen to their end even when one fails.
  async function share(workers, items, act) {
    const left = [...items];
    const ends = await Promise.allSettled(workers.map(async (worker) => {
      while (left.length && !halted && !worker.spoilt) await act(worker, left.shift());
    }));
    const failed = ends.find((end) => end.status === 'rejected' && end.reason !== STOPPED);
    if (failed) throw failed.reason;
  }

  async function run() {
    const began = Date.now();
    const workers = Array.from({ length: Math.min(jobs, list.mutations.length) }, (_, index) => {
      const tmp = join(top, String(index)); // the shortest path: it is the temporary folder of the tests
      return { tmp, copy: `${tmp}-copy`, log: `${tmp}-log`, stamp: 0 };
    });
    const first = copyTree(tree, start, () => halted);
    const copies = await Promise.allSettled(workers.map(async (worker) => {
      await first;
      await copyTree(start, worker.copy, () => halted);
      worker.real = await realpath(worker.copy);
    }));
    if (halted) return 1;
    const failed = copies.find((end) => end.status === 'rejected');
    if (failed) {
      say(`the tree cannot be copied, so nothing is mutated: ${oneLine(failed.reason.message)}`);
      return 1;
    }
    // Each set of tests is first played as many times at once as the mutations will play it.
    const sets = new Map();
    for (const { tests } of list.mutations) {
      const key = JSON.stringify(tests);
      const set = sets.get(key) ?? { tests, atOnce: 0 };
      set.atOnce = Math.min(set.atOnce + 1, workers.length);
      sets.set(key, set);
    }
    let green = true;
    const check = async (group, tests) => {
      if (!(await unchanged(group, tests))) green = false;
    };
    const all = [...sets.values()];
    await share(workers, all.filter((set) => set.atOnce === 1), (worker, { tests }) => check([worker], tests));
    // One such set at a time: `share` gives the first worker each of them in turn, and the group is the first ones.
    await share(workers.slice(0, 1), all.filter((set) => set.atOnce > 1), (_, { tests, atOnce }) => check(workers.slice(0, atOnce), tests));
    if (!green || halted) return 1;
    const counts = { seen: 0, 'not seen': 0, 'not played': 0 };
    await share(workers, list.mutations, async (worker, mutation) => {
      const [word, why] = await mutate(worker, mutation).catch((error) => {
        if (error === STOPPED) throw error;
        return ['not played', oneLine(error.message)];
      });
      if (halted) return;
      counts[word] += 1;
      say(`${word}: ${oneLine(mutation.name)}${why ? `: ${why}` : ''}`);
      if (worker.spoilt) warn(worker.spoilt);
    });
    if (halted) return 1;
    const total = list.mutations.length;
    const missing = total - counts.seen - counts['not seen'] - counts['not played'];
    const left = missing ? `, ${missing} without a verdict` : '';
    const seconds = Math.round((Date.now() - began) / 1000);
    say(`${total} mutations, ${workers.length} at once, ${seconds} s: ${counts.seen} seen, ${counts['not seen']} not seen, \
${counts['not played']} not played${left}`);
    return counts.seen === total ? 0 : 1;
  }

  return { halt, run };
}
