// What `jorch wait` writes of the signs: with the fake harness, whose `markTab` records its calls, and the real function against a
// `tmux` of the test. The rule of the signs is in tabs-state.test.mjs.
import { makeRepo, seed, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { identity } from '../src/hold.mjs';
import { markTab } from '../src/runner/tmux.mjs';
import { approveAll, useFake } from './helpers/fake-harness.mjs';

await approveAll(); // before the import: the module takes its adapters when it is loaded
const ME = identity();
const DEAD = JSON.stringify({ ...JSON.parse(ME), starttime: 1 });

async function until(what, check) {
  for (let turns = 750; turns > 0; turns--, await pause(20)) if (await check()) return;
  assert.fail(`never seen: ${what}`);
}

// S1 an idle talk, which waits; S2 an orchestrator, which has finished; S3 a talk at work; S4, whose harness is gone.
function setup(t) {
  const { state, repo, jorch, ...project } = makeRepo(t);
  const fake = useFake(t, state);
  const registry = project.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    const sessions = [['talk', 0, ME], ['orchestrator', 0, ME], ['talk', 1, ME], ['talk', 1, DEAD]];
    sessions.forEach(([type, turn, process], index) => tx.run(`INSERT INTO session (address, name, repo, type, state, attempt,
      process, turn, turn_at) VALUES (?, 'N', ?, ?, 'active', 1, ?, ?, ?)`, `S${index + 1}`, repo, type, process, turn, Date.now()));
  });
  const change = (sql) => seed(registry, (tx) => tx.run(sql));
  // An item for S1, which its `wait` gives before it ends.
  const due = () => change("INSERT INTO notice (recipient, kind, object, text) VALUES ('S1', 'answer', 'Q1', 'the answer')");
  const wait = (env = {}) => jorch(['wait'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...fake.env, ...env } });
  const marks = () => fake.tabs().map(({ address, state }) => `${address} ${state}`);
  return { registry, fake, change, due, wait, marks };
}
const ALL = ['S1 waits', 'S2 done', 'S3 works'];
const given = (result) => {
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /the answer/);
  assert.equal(result.stderr, '');
};

test('a wait shows the sign of every session that lives, its own among them, and then only what changes', async (t) => {
  const { fake, change, due, wait, marks } = setup(t);
  const waiting = wait();
  await until('the first look', () => marks().length === 3);
  assert.deepEqual(marks(), ALL);
  assert.deepEqual(fake.tabs().map(({ by, attempt }) => [by, attempt]), Array(3).fill(['S1', 1]));
  await pause(2500);
  assert.deepEqual(marks(), ALL, 'nothing changed');
  const before = Date.now();
  change("UPDATE session SET turn = 0 WHERE address = 'S3'");
  await until('the change', () => marks().length === 4);
  assert.ok(Date.now() - before < 2000);
  assert.deepEqual(marks().slice(3), ['S3 waits']);
  due();
  given(await waiting);
});

test('a refused sign is tried again, and holds back nothing', async (t) => {
  const { fake, due, wait, marks } = setup(t);
  fake.set({ tabs: { S2: 'refused' } });
  const waiting = wait();
  await until('it is tried again', () => marks().filter((mark) => mark === 'S2 done').length === 2);
  assert.deepEqual(marks(), [...ALL, 'S2 done']);
  due();
  given(await waiting);
});

test('a function that throws ends neither the wait nor a delivery, and prints nothing', async (t) => {
  const { fake, due, wait, marks } = setup(t);
  fake.set({ tabs: 'throw' });
  const waiting = wait();
  await until('two looks', () => marks().length >= 6);
  assert.deepEqual(marks().slice(0, 6), [...ALL, ...ALL], 'one that fails leaves the others theirs');
  due();
  given(await waiting);
});

// A `tmux` of the test, in a folder to put first in PATH.
function falseTmux(t, script) {
  const dir = tempDir(t);
  const log = join(dir, 'log');
  writeFileSync(join(dir, 'tmux'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${script}\n`, { mode: 0o700 });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  return { PATH: `${dir}:${process.env.PATH}`, calls };
}
const HANGS = "trap '' TERM\nexec /bin/sleep 30";

test('with a tmux that hangs, what is due goes first, what falls due meanwhile follows within a second, and it is left alone', async (t) => {
  const { fake, change, due, wait } = setup(t);
  const { PATH, calls } = falseTmux(t, HANGS);
  fake.set({ tabs: 'real' });
  due();
  given(await wait({ PATH }));
  assert.deepEqual(calls(), [], 'nothing before what is due');

  change('DELETE FROM notice');
  const waiting = wait({ PATH });
  await until('the call that hangs', () => calls().length === 1);
  const before = Date.now();
  await pause(3000);
  assert.equal(calls().length, 1, 'left alone');
  change("UPDATE session SET turn = 0 WHERE address = 'S3'");
  await pause(1500);
  assert.equal(calls().length, 1, 'even for a change');
  due();
  given(await waiting);
  assert.ok(Date.now() - before < 10_000);

  change('DELETE FROM notice');
  const again = wait({ PATH });
  await until('the call that hangs', () => calls().length === 2);
  const asked = Date.now();
  due();
  given(await again);
  assert.ok(Date.now() - asked < 3000, `${Date.now() - asked} ms`);
});

test('the real function tells a tmux that takes the sign, refuses it, hangs or is missing', (t) => {
  const { PATH } = process.env;
  t.after(() => (process.env.PATH = PATH));
  const session = { address: 'S2', name: 'HELLO' };
  const mark = (script) => {
    const tmux = falseTmux(t, script);
    process.env.PATH = tmux.PATH;
    const before = Date.now();
    const result = markTab({ id: 'ab' }, session, 'waits');
    assert.ok(Date.now() - before < 3000, script);
    process.env.PATH = PATH;
    return [result, tmux.calls()];
  };
  const asked = ['-L jorch-ab set-option -w -t =jorch:=S2 HELLO @jorch-state waits'];
  assert.deepEqual(mark('exit 0'), ['done', asked]);
  assert.deepEqual(mark('echo no such window >&2; exit 1'), ['refused', asked]);
  assert.deepEqual(mark(HANGS), ['hung', asked], 'it ignores a polite signal');
  assert.deepEqual(mark("trap 'exit 0' TERM\n/bin/sleep 5 & wait"), ['hung', asked], 'it answers 0 to a polite signal');
  process.env.PATH = tempDir(t);
  assert.equal(markTab({ id: 'ab' }, session, 'waits'), 'refused');
});

test('a sign is written again each minute, after a refusal less and less often, and a tmux that hangs is left a minute', async (t) => {
  const { registry, fake, change, marks } = setup(t);
  const { showStates } = await import('../src/tabs.mjs?clock');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let seen = 0;
  // What a look writes, `after` so many milliseconds.
  const look = (after = 0) => {
    now += after;
    showStates(registry);
    const written = marks().slice(seen);
    seen += written.length;
    return written;
  };
  assert.deepEqual(look(), ALL);
  assert.deepEqual(look(59_999), []);
  assert.deepEqual(look(1), ALL);
  change("UPDATE session SET turn = 0 WHERE address = 'S3'");
  assert.deepEqual(look(1000), ['S3 waits']);

  fake.set({ tabs: { S3: 'refused' } });
  change("UPDATE session SET turn = 1 WHERE address = 'S3'");
  const s3 = (after) => look(after).filter((mark) => mark.startsWith('S3'));
  assert.deepEqual(s3(1000), ['S3 works']);
  for (const delay of [1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]) {
    assert.deepEqual(s3(delay - 1), [], `before ${delay}`);
    assert.deepEqual(s3(1), ['S3 works'], `after ${delay}`);
  }
  change("UPDATE session SET attempt = 2 WHERE address = 'S3'");
  assert.deepEqual(s3(1), ['S3 works'], 'a window that has just opened waits for nothing');
  fake.set({});
  assert.deepEqual(s3(1000), ['S3 works']);
  fake.set({ tabs: { S3: 'refused' } });
  change("UPDATE session SET turn = 0 WHERE address = 'S3'");
  assert.deepEqual(s3(1), ['S3 waits']);
  assert.deepEqual(s3(1000), ['S3 waits'], 'accepted meanwhile: the tries are counted anew');

  fake.set({ tabs: { S1: 'hung' } });
  change("UPDATE session SET turn = 1 WHERE address = 'S1'");
  change("UPDATE session SET turn = 1 WHERE address = 'S2'");
  assert.deepEqual(look(60_000), ['S1 works'], 'no call follows one that hangs');
  fake.set({});
  assert.deepEqual(look(59_999), []);
  assert.deepEqual(look(1), ['S1 works', 'S2 works', 'S3 waits']);
});

test('a look spends about a second at most in tmux, and leaves the rest for the next', async (t) => {
  const { registry, fake, marks } = setup(t);
  const { showStates } = await import('../src/tabs.mjs?slow');
  fake.set({ tabs: { slow: 300 } });
  showStates(registry);
  assert.deepEqual(marks(), ALL.slice(0, 2));
  showStates(registry);
  assert.deepEqual(marks(), ALL);
  showStates(registry);
  assert.deepEqual(marks(), ALL);
});
