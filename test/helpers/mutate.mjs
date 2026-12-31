// A tree to mutate in a folder of its own, and `jorch-mutate` on it, with its own state folder and temporary folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killAtEnd } from './cleanup.mjs';
import { run, tempDir } from './repo.mjs';

export const MUTATE = fileURLToPath(new URL('../../src/mutate-cli.mjs', import.meta.url));

export const writeAll = (folder, files) => {
  for (const [name, text] of Object.entries(files)) {
    const file = join(folder, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
};

// A mutation that turns `1` into `2` in `a.txt`, unless it says otherwise.
export const one = (name, over = {}) => ({ name, file: 'a.txt', old: '1', new: '2', tests: [], ...over });
// A command of the tests in shell: its tests are `$1` and the next ones.
export const sh = (script) => ['sh', '-c', script, 'sh'];
// The tests are red once `a.txt` holds no 1.
export const HOLDS_ONE = sh('grep -q 1 a.txt');

// { root, tree, temporary, state, mutate, copies, list }. `mutate(args, more)` runs in `tree` (or `more.cwd`), with `more.env`.
export function project(t, files = { 'a.txt': '1\n' }) {
  const root = tempDir(t);
  const [tree, temporary, state] = ['tree', 'temporary', 'state'].map((name) => join(root, name));
  for (const folder of [tree, temporary, state]) mkdirSync(folder, { mode: 0o700 });
  writeAll(tree, files);
  return {
    root,
    tree,
    temporary,
    state,
    // Writes the list beside the tree, and returns its path.
    list(mutations, command) {
      const file = join(root, 'list.json');
      writeFileSync(file, JSON.stringify({ command, mutations }));
      return file;
    },
    mutate(args, { env = {}, cwd = tree } = {}) {
      const all = { JORCH_STATE_DIR: state, TMPDIR: temporary, ...env };
      const running = killAtEnd(t, run(process.execPath, [MUTATE, ...args], { cwd, env: all }));
      running.said = '';
      running.shown = '';
      running.child.stderr.on('data', (text) => (running.said += text));
      running.child.stdout.on('data', (text) => (running.shown += text));
      return running;
    },
    copies: (folder = temporary) => readdirSync(folder).filter((name) => name.startsWith('jm-')),
    // The lines that the commands of the tests have written in `root/log`.
    log: () => (existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8').trim().split('\n') : []),
  };
}

// In the environment of a call: the machine has `cores` cores.
export function cores(t, count) {
  const file = join(tempDir(t), 'cores.mjs');
  writeFileSync(file, `import os from 'node:os';\nos.availableParallelism = () => ${count};\n`);
  return { NODE_OPTIONS: `--import=${file}` };
}

export const SUMMARY = /^(\d+) mutations, (\d+) at once, \d+ s: (.*)$/m;
