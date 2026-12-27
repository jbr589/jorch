// A jorch that a test updates: a clone of a small repository, itself a copy of this checkout, with commits of its own. Nothing here
// touches the real folder of jorch. The fake harness is copied too: it runs the code of the folder that it is in.
import { tempDir } from './repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { VERSION, cleanEnv } from '../../src/config.mjs';
import { until } from './e2e.mjs';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
const gitIn = (place) => (...args) =>
  execFileSync('git', ['-C', place, ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();

// Edits for `target`, each a file with what makes its new text from the former one.
const replacing = (from, to) => (text) => {
  assert.equal(text.split(from).length, 2, `${from} is there once`);
  return text.replace(from, () => to);
};
const LAST = "  'ALTER TABLE session ADD cost TEXT;',\n];";
const step = (sql) => ({ 'src/registry.mjs': replacing(LAST, `${LAST.slice(0, -2)}  ${JSON.stringify(sql)},\n];`) });
export const EDITS = {
  step: step('ALTER TABLE session ADD extra TEXT;'),
  // Only the end of the transaction finds what is wrong.
  broken: step(`CREATE TABLE extra (session TEXT REFERENCES session DEFERRABLE INITIALLY DEFERRED) STRICT;
    INSERT INTO extra VALUES ('S999');`),
  hooks: { 'src/config.mjs': replacing('export const HOOKS = 7;', 'export const HOOKS = 8;') },
  version: { 'package.json': replacing(`"version": "${VERSION}"`, '"version": "9.9.9"') },
  sheet: (name) => ({ [`.claude/commands/${name}.md`]: (text) => `${text}\nOne more line.\n` }),
};

// The folder, on its branch `main` at `base`. `target(message, ...edits)` commits them on `base`, or on `from`, and returns the commit,
// which the folder knows by its id and by the tag `message`; an edit that gives null takes the file out.
export function makeFolder(t) {
  const root = tempDir(t);
  const [source, folder] = [join(root, 'source'), join(root, 'jorch')];
  for (const name of ['src', '.claude', 'setup', 'package.json', 'test/helpers']) cpSync(join(HERE, name), join(source, name), { recursive: true });
  const git = gitIn(source);
  git('init', '-q', '-b', 'main');
  for (const [key, value] of Object.entries({ 'user.name': 'test', 'user.email': 'test', 'commit.gpgsign': 'false' })) git('config', key, value);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  gitIn(root)('clone', '-q', source, folder);
  const here = gitIn(folder);
  const base = here('rev-parse', 'HEAD');
  return {
    folder, base, source, cli: join(folder, 'src/cli.mjs'), git: here, inSource: git,
    target(message, edits, from = base) {
      git('checkout', '-q', '--detach', from);
      for (const [name, edit] of edits.flatMap(Object.entries)) {
        const file = join(source, name);
        const text = edit(existsSync(file) ? readFileSync(file, 'utf8') : '');
        mkdirSync(dirname(file), { recursive: true });
        if (text === null) rmSync(file);
        else writeFileSync(file, text);
      }
      git('add', '-A');
      git('commit', '-q', '--allow-empty', '-m', message);
      git('tag', message.replaceAll(' ', '-'));
      here('fetch', '-q', '--tags', 'origin');
      return git('rev-parse', 'HEAD');
    },
    // Where the folder is: its branch, or nothing, and its commit.
    place: () => [here('branch', '--show-current'), here('rev-parse', 'HEAD'), here('status', '--porcelain', '-uno')],
  };
}

// The environment where git is the real one, `$git`, behind `lines` of a shell: they end with the call, or what is asked is done next.
export function gitBehind(t, lines) {
  const [bin, real] = [tempDir(t), execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()];
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ngit='${real}'\n${lines}\nexec "$git" "$@"\n`, { mode: 0o700 });
  return { PATH: `${bin}:${process.env.PATH}` };
}
// For its `case`: the move of the folder, and the one that puts it back. Past a limit of size, a write fails as on a full disk.
export const [MOVE, BACK, SMALL] = ['*" --quiet --detach "*', '*--discard-changes*', (blocks) => `trap '' XFSZ; ulimit -f ${blocks}`];

// What sqlite alone sees, whatever version wrote it: no jorch would open a registry that is newer or that is to be upgraded.
export function rowsIn(state, sql, ...values) {
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 });
  try {
    return db.prepare(sql).all(...values).map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}
export const fileOf = (state) => readFileSync(join(state, 'registry.db'));
export const copiesIn = (state) => readdirSync(state).filter((name) => /^registry-/.test(name));
export const leftIn = (state) => readdirSync(state).filter((name) => /^update-/.test(name));

// ---- A command that stops itself at a point ----

const preload = (code, more = {}) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}`, ...more });
// At the end of the transaction of an update, once the folder has moved.
export const atCommit = (signal) => preload(`import { DatabaseSync, StatementSync } from 'node:sqlite';
const [{ run }, { exec }] = [StatementSync.prototype, DatabaseSync.prototype];
let here = false;
StatementSync.prototype.run = function (...values) {
  here ||= this.sourceSQL.startsWith('INSERT INTO event') && values[3] === 'update';
  return run.apply(this, values);
};
DatabaseSync.prototype.exec = function (sql) {
  if (here && sql === 'COMMIT') process.kill(process.pid, '${signal}');
  return exec.call(this, sql);
};`);
// Before the first transaction that writes, after a read whose text begins so and finds something, if any is given. Never in what it is
// replaced by, which has the variable `mark`.
export const beforeWrite = (mark, read = '') => preload(`import { DatabaseSync, StatementSync } from 'node:sqlite';
const [{ all }, { exec }] = [StatementSync.prototype, DatabaseSync.prototype];
let here = ${!read};
StatementSync.prototype.all = function (...values) {
  const rows = all.apply(this, values);
  here ||= rows.length > 0 && this.sourceSQL.startsWith(${JSON.stringify(read)});
  return rows;
};
DatabaseSync.prototype.exec = function (sql) {
  if (here && !process.env.${mark} && sql === 'BEGIN IMMEDIATE') {
    here = false;
    process.kill(process.pid, 'SIGSTOP');
  }
  return exec.call(this, sql);
};`);
// An hour passes in little more than a second, for what counts its own time.
export const HURRY = preload('const now = performance.now.bind(performance); performance.now = () => now() * 3000;');

// Waits until a command has stopped itself, or with `inside` the code of the commit that it runs. `goOn` lets it go on.
export async function stopped(t, { child }, { inside = false } = {}) {
  const read = (pid, name) => {
    try {
      return readFileSync(`/proc/${pid}/${name}`, 'utf8');
    } catch {
      return ''; // gone meanwhile
    }
  };
  const mine = () => (inside ? read(child.pid, `task/${child.pid}/children`).trim().split(' ') : [child.pid])
    .find((pid) => / T /.test(read(pid, 'stat')) && (!inside || read(pid, 'cmdline').includes('--into')));
  await until('the pause of a command', mine);
  const pid = Number(mine());
  t.after(() => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {} // it went on, and ended
  });
  return { goOn: () => process.kill(pid, 'SIGCONT') };
}
