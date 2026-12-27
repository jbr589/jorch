// A false `bwrap`, for the tests: it isolates nothing. It notes how it was called, then runs the command where the mounts put it, which the
// false `opencode` follows too. The test copies it as `bwrap` in a folder of PATH and writes its case in the first line of code.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const CASE = {}; // { log, broken }: the file of its calls, and what it says when it is to fail

const COUNTS = { '--ro-bind': 2, '--ro-bind-try': 2, '--bind': 2, '--symlink': 2, '--setenv': 2, '--proc': 1, '--dev': 1, '--tmpfs': 1, '--chdir': 1 };
const options = [];
const words = process.argv.slice(2);
while (words[0]?.startsWith('--')) options.push(words.splice(0, 1 + (COUNTS[words[0]] ?? 0)));
const has = (name) => options.some(([option]) => option === name);
const vars = Object.fromEntries(options.filter(([option]) => option === '--setenv').map(([, name, value]) => [name, value]));
const env = readFileSync('/proc/self/environ', 'utf8').split('\0').filter(Boolean);
appendFileSync(CASE.log, `${JSON.stringify({ options, words, env })}\n`);
if (CASE.broken) {
  console.error(CASE.broken);
  process.exit(1);
}

// The last mount that holds a path says where it is; null in an empty folder.
const mounts = options.filter(([option]) => /bind|tmpfs/.test(option)).map(([, from, to]) => (to ? [from, to] : [null, from])).reverse();
const placed = (path) => {
  const [from, to] = mounts.find(([, at]) => path === at || path.startsWith(`${at}/`)) ?? [null, ''];
  return from && from + path.slice(to.length);
};
const empty = mkdtempSync(join(dirname(CASE.log), 'empty-')); // it goes with the folder of the test
const cwd = placed(options.find(([option]) => option === '--chdir')[1]) ?? empty;
const command = [placed(words[0].replace(/^\/bin\//, '/usr/bin/')), ...words.slice(1)];
// As the true one, if it is told to, it goes with the process that has started it, and takes what it runs with it.
const parent = process.ppid;
if (has('--die-with-parent')) setInterval(() => process.ppid !== parent && process.kill(process.pid, 'SIGKILL'), 20).unref();
const all = has('--die-with-parent') ? ['setpriv', '--pdeathsig', 'KILL', ...command] : command;
const more = has('--share-net') ? { FALSE_MOUNTS: JSON.stringify(mounts) } : {};
const child = spawn(all[0], all.slice(1), { cwd, env: { ...(has('--clearenv') ? {} : process.env), ...vars, ...more }, stdio: 'inherit' });
child.on('close', (code) => { process.exitCode = code ?? 137; });
