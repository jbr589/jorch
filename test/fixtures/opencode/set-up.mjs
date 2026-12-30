// What the tests of `jorch delegate` share, with the false programs of this folder or with true ones.
import { makeRepo, seed } from '../../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export const MODEL = 'acme/small#low';
const fixture = (name) => readFileSync(new URL(`./${name}.mjs`, import.meta.url), 'utf8');

// The false programs in a folder for PATH, each with its case, but for one whose case is null: the true one is found then.
function install(folder, cases) {
  mkdirSync(folder, { recursive: true });
  for (const [name, one] of Object.entries(cases).filter(([, one]) => one)) {
    const text = fixture(name).replace('const CASE = {};', () => `const CASE = ${JSON.stringify(one)};`);
    assert.ok(text.includes(`const CASE = ${JSON.stringify(one)};`));
    writeFileSync(join(folder, name), `#!${process.execPath}\n${text}`, { mode: 0o755 });
  }
}

const isTry = (words) => Boolean(words[2]?.startsWith('for file; '));

// A repository `web`, listed in the setting, with the talk S2 of jorch, and a home of its own.
export function setUp(t, { files = {}, opencode = { model: MODEL, repos: ['web'] }, bwrap = {}, program = {} } = {}) {
  const made = makeRepo(t, { 'a.txt': 'one\n', ...files });
  const registry = made.registry();
  const [bin, home, out, log] = ['bin', 'home', 'out', 'calls.log'].map((name) => join(made.root, name));
  for (const folder of [join(home, '.local/share/opencode'), out]) mkdirSync(folder, { recursive: true });
  install(bin, { bwrap: bwrap && { log, ...bwrap }, opencode: program });
  const falseBwrap = (more) => install(bin, { bwrap: { log, ...more } });
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", made.repo);
    tx.run("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'X', ?, 'talk', 'active', 1)", made.repo);
  });
  const set = (value) => writeFileSync(join(made.state, 'config.json'), JSON.stringify({ opencode: value }));
  set(opencode);
  const brief = (text) => {
    const file = join(made.root, 'brief.md');
    writeFileSync(file, text);
    return file;
  };
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, XDG_DATA_HOME: join(home, '.local/share') };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
  return {
    ...made, registry, out, home, bin, set, brief, env, calls, bwrap: falseBwrap,
    file: brief('Read a.txt.\nsay done'),
    delegate: (args, more = {}) => made.jorch(['delegate', ...args], { env: { ...env, ...more } }),
    // The first boxes that ran `opencode <verb>`, and the second ones.
    first: (verb) => calls().filter(({ words }) => words[0].endsWith('/opencode') && words[1] === verb),
    second: () => calls().filter(({ words }) => words[0] === '/bin/bash' && !isTry(words)),
    // The second boxes that jorch has started to try the programs.
    tries: () => calls().filter(({ words }) => words[0] === '/bin/bash' && isTry(words)),
    // What a call of jorch must have taken away with it.
    assertClean() {
      const checkouts = join(made.state, 'checkouts');
      assert.deepEqual(existsSync(checkouts) ? readdirSync(checkouts) : [], [], 'no checkout stays');
      assert.equal(made.git('worktree', 'list').split('\n').length, 1, 'git knows no worktree of it');
      for (const { options } of calls().filter(({ words }) => words[0].endsWith('/opencode'))) {
        const [, folder] = options.find(([, , to]) => to === '/run/jorch');
        assert.equal(existsSync(folder), false, `${folder} stays`);
      }
    },
  };
}
export const ok = (done) => (assert.equal(done.code, 0, done.stderr), done.stdout);
// The answer of OpenCode, without the line of jorch above it.
export const answered = (done) => ok(done).split('\n').slice(1).join('\n').trim();
export const refusal = (done, code) => {
  assert.equal(done.code, 3, done.stdout + done.stderr);
  assert.match(done.stderr, new RegExp(`^refused: ${code}: `, 'm'));
  return done.stderr;
};

// A false `systemd-run` in PATH, which notes its arguments and runs the command in no scope. `body`: what it does in the place of that.
export function falseScope({ bin, root }, body = 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"') {
  const log = join(root, 'scopes.log');
  writeFileSync(join(bin, 'systemd-run'), `#!/bin/sh\necho "$@" >> '${log}'\n${body}\n`, { mode: 0o755 });
  // Nor the true `systemctl`, which would set the limit of a slice of the machine. It answers as a user manager that can limit.
  writeFileSync(join(root, 'cgroup.controllers'), 'memory\n');
  const shown = `Version=259\\nControlGroup=/../../..${root}\\n`;
  writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\n[ "$2" != show ] || printf '${shown}'\n`, { mode: 0o755 });
  return () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
}

// The processes that have this word among their arguments.
export const living = (mark) => readdirSync('/proc').filter((name) => /^\d+$/.test(name)
  && (() => { try { return readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').includes(mark); } catch { return false; } })());
export async function until(check, what) {
  for (const end = Date.now() + 10_000; !check(); await pause(20)) assert.ok(Date.now() < end, what);
}
