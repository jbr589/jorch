// A false `bwrap`, for the tests: it isolates nothing. It notes how it was called, then runs the command where the mounts put it, which the
// false `opencode` follows too. The test copies it as `bwrap` in a folder of PATH and writes its case in the first line of code.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// { log, broken }: the file of its calls, and what it says when it is to fail. For the try of the box alone: `picky`, what it says when
// there are programs; `hang`, it does not end when there are programs; `says`, what it prints in place of the script; `registry`, a
// database of which it notes whether it is held; `rewrite`, [file, text], which it writes.
const CASE = {};

const COUNTS = { '--ro-bind': 2, '--ro-bind-try': 2, '--bind': 2, '--dev-bind': 2, '--symlink': 2, '--setenv': 2, '--proc': 1, '--dev': 1, '--tmpfs': 1, '--chdir': 1 };
const options = [];
const words = process.argv.slice(2);
while (words[0]?.startsWith('--')) options.push(words.splice(0, 1 + (COUNTS[words[0]] ?? 0)));
const has = (name) => options.some(([option]) => option === name);
const vars = Object.fromEntries(options.filter(([option]) => option === '--setenv').map(([, name, value]) => [name, value]));
const env = readFileSync('/proc/self/environ', 'utf8').split('\0').filter(Boolean);
const isTry = words[1] === '-c' && words[2].startsWith('for file; ') && words[3] === '-'; // `look` has `-` too
const runs = isTry ? words.slice(4) : [];
const seen = {};
if (isTry) seen.holds = readdirSync(options.find(([option]) => option === '--bind')[1]);
if (isTry && CASE.registry) {
  const database = new DatabaseSync(CASE.registry, { timeout: 0 });
  try {
    database.exec('BEGIN IMMEDIATE; ROLLBACK');
    seen.held = false;
  } catch {
    seen.held = true;
  }
  database.close();
}
appendFileSync(CASE.log, `${JSON.stringify({ options, words, env, ...seen })}\n`);
if (isTry && CASE.rewrite) writeFileSync(...CASE.rewrite);
const failure = CASE.broken ?? (runs.length ? CASE.picky : undefined);
if (failure !== undefined) {
  console.error(failure);
  process.exit(1);
}
if (runs.length && CASE.hang) { // one that does not end when it is asked to
  process.on('SIGTERM', () => {});
  await new Promise((resolve) => setTimeout(resolve, 30_000));
  process.exit(1);
}
if (isTry && CASE.says) {
  process.stdout.write(CASE.says);
  process.exit();
}

// The last mount that holds a path says where it is; null in an empty folder.
const mounts = options.filter(([option]) => /bind|tmpfs/.test(option)).map(([, from, to]) => (to ? [from, to] : [null, from])).reverse();
const placed = (path) => {
  const [from, to] = mounts.find(([, at]) => path === at || path.startsWith(`${at}/`)) ?? [null, ''];
  return from && from + path.slice(to.length);
};
const empty = mkdtempSync(join(dirname(CASE.log), 'empty-')); // it goes with the folder of the test
const cwd = placed(options.find(([option]) => option === '--chdir')[1]) ?? empty;
// The folders of the box that a command or a path may name, where the machine has them.
const moved = (word) => word.replace(/(?<=^|[\s'"=>])\/(pictures|review)(?=$|[/\s;'"])/g, (at) => placed(at) ?? at);
const command = [placed(words[0].replace(/^\/bin\//, '/usr/bin/')), ...words.slice(1).map(moved)];
// As the true one, if it is told to, it goes with the process that has started it, and takes what it runs with it.
const parent = process.ppid;
if (has('--die-with-parent')) setInterval(() => process.ppid !== parent && process.kill(process.pid, 'SIGKILL'), 20).unref();
const all = has('--die-with-parent') ? ['setpriv', '--pdeathsig', 'KILL', ...command] : command;
const more = has('--share-net') ? { FALSE_MOUNTS: JSON.stringify(mounts) } : {};
const child = spawn(all[0], all.slice(1), { cwd, env: { ...(has('--clearenv') ? {} : process.env), ...vars, ...more }, stdio: 'inherit' });
child.on('close', (code) => { process.exitCode = code ?? 137; });
