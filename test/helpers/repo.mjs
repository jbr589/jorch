// Import this first in every test file: the result must not depend on who runs the tests. A session of jorch, a git hook and
// CI all set variables of their own.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { HOOKS, cleanEnv } from '../../src/config.mjs';
import { openRegistry } from '../../src/registry.mjs';
import { killAtEnd, removeAtEnd } from './cleanup.mjs';

for (const name of Object.keys(process.env)) if (/^(JORCH|GIT)_/.test(name)) delete process.env[name];
// A test that forgets its state folder must fail, not write in the registry of the user.
process.env.XDG_STATE_HOME = '/dev/null';
// Each file has a temporary folder of its own: the sessions of the tests make theirs there, and none reaches those of this machine.
export const MACHINE_TMP = tmpdir(); // for what must outlive that folder
const temporary = mkdtempSync(join(MACHINE_TMP, 'jorch-tests-'));
process.env.TMPDIR = temporary;
process.on('exit', () => {
  try {
    rmSync(temporary, { recursive: true, force: true });
  } catch {} // what a failed test has left without its rights stays
});

export const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));
export const PROJECT = {
  prepare: ['true'],
  test: { command: ['node', '--test', '--test-reporter=junit'], match: ['test/*.test.mjs'] },
  notCode: ['docs/**'],
};

export function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-test-'));
  removeAtEnd(t, dir);
  return dir;
}

// Puts in the registry what no act writes: `fn(tx)` writes to the file, outside `write`. A session made so is one that this
// version has started, unless it says otherwise.
export function seed(registry, fn) {
  const db = new DatabaseSync(join(registry.dir, 'registry.db'), { timeout: 5000 });
  const call = (method) => (sql, ...values) => db.prepare(sql)[method](...values);
  try {
    db.exec('BEGIN IMMEDIATE');
    const result = fn({ get: call('get'), all: call('all'), run: call('run') });
    db.prepare('UPDATE session SET hooks = ? WHERE hooks IS NULL').run(HOOKS);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}

// Runs a command in a clean environment. Resolves to { code, signal, stdout, stderr }; `.child` is there at once, to pause or
// kill it. It never rejects on a failure of the command. Without JORCH_STATE_DIR in `env`, jorch fails there: the registry of
// the user stays out of reach. Without XDG_DATA_HOME in `env`, so does the login that OpenCode keeps for them.
export function run(command, args, { env = {}, cwd, input = '' } = {}) {
  const child = spawn(command, args, { cwd, env: cleanEnv({ JORCH_STATE_DIR: '/dev/null', XDG_DATA_HOME: '/dev/null', ...env }) });
  const done = new Promise((resolve, reject) => {
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (text) => (out[name] += text));
    child.on('error', reject).on('close', (code, signal) => resolve({ code, signal, ...out }));
  });
  child.stdin.on('error', () => {}).end(input);
  return Object.assign(done, { child });
}

// The environment where git is the real one, `$git`, behind `lines` of a shell: they end with the call, or what is asked is done next.
export function gitBehind(t, lines) {
  const [bin, real] = [tempDir(t), execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()];
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ngit='${real}'\n${lines}\nexec "$git" "$@"\n`, { mode: 0o700 });
  return { PATH: `${bin}:${process.env.PATH}` };
}

// Commits a submodule in a worktree, whose folder then holds a `.git` that git cannot read. Returns the commit.
export function breakSubmodule(worktree) {
  const git = (...args) => execFileSync('git', ['-C', worktree, ...args], { env: cleanEnv(), encoding: 'utf8' }).trim();
  mkdirSync(join(worktree, 'lib'));
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},lib`);
  git('commit', '-q', '-m', 'submodule');
  mkdirSync(join(worktree, 'lib', '.git'));
  return git('rev-parse', 'HEAD');
}

// A repository whose main checkout is on `main` while the trunk, `dev` unless named, is checked out nowhere, and a state folder outside it.
// `cli`: the jorch that it runs, when that is not the one of this checkout.
export function makeRepo(t, files = {}, trunk = 'dev', cli = CLI) {
  const root = tempDir(t);
  const repo = join(root, 'repo');
  const state = join(root, 'state');
  let place = repo;
  const git = (...args) => execFileSync('git', ['-C', place, ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();

  // Commits on the trunk (`null` deletes a file) and returns the commit. The main checkout ends where it was.
  function commit(changes, message = 'change') {
    git('checkout', '-q', '--detach', trunk);
    for (const [name, text] of Object.entries(changes)) {
      const file = join(place, name);
      if (text === null) rmSync(file);
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }
    git('add', '-A');
    git('commit', '-q', '-m', message);
    git('branch', '-f', trunk, 'HEAD');
    git('checkout', '-q', 'main');
    return git('rev-parse', trunk);
  }

  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  // The settings of the user (identity, signature, hooks) must not reach the tests.
  const config = { 'user.name': 'test', 'user.email': 'test', 'commit.gpgsign': 'false', 'core.hooksPath': '/dev/null' };
  for (const [key, value] of Object.entries(config)) git('config', key, value);
  git('commit', '-q', '--allow-empty', '-m', `start of ${root}`); // else two made in the same second would have the same one
  git('branch', trunk);
  commit({ 'jorch.json': JSON.stringify(PROJECT), ...files }, 'project');

  return {
    root,
    repo,
    state,
    git,
    commit,
    // The folder moves, as by the human: `git`, `commit` and `jorch` follow it. Returns the new path.
    moveTo(path) {
      renameSync(place, path);
      return (place = path);
    },
    // The real command, from the main checkout. `env` adds variables (JORCH_SESSION, JORCH_ADAPTERS...).
    jorch: (args, { env = {}, ...options } = {}) =>
      killAtEnd(t, run(process.execPath, [cli, ...args], { cwd: place, ...options, env: { JORCH_STATE_DIR: state, ...env } })),
    // An open registry on the state folder, closed at the end of the test.
    registry() {
      const registry = openRegistry({ dir: state });
      t.after(() => registry.close());
      return registry;
    },
  };
}
