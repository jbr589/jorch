// `jorch-heavy`: a command of anybody takes its turn among the heavy works of the machine, and leaves nothing behind. The checks and the
// merges, which share that turn, are in `turn.test.mjs`.
import { CLI, run } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { execute, groupOf, stopGroup } from '../src/git.mjs';
import { heavyLine, heavyState, inTurn, takePlace } from '../src/heavy.mjs';
import { identity } from '../src/hold.mjs';
import { openRegistry } from '../src/registry.mjs';
import { freeMemory, slicesOf } from '../src/runner/scope.mjs';
import { killAtEnd, stopAtEnd } from './helpers/cleanup.mjs';
import { ends, until } from './helpers/e2e.mjs';
import { HEAVY, delays, freeze, groupLives, groupNices, isLiving, machine, niceOf, slowToDie } from './helpers/heavy.mjs';

const MINUTE = 60_000;
const FAKE = fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url));
const HUMAN = 'waiting for the command of the human\n';
const PROGRAM = 'waiting for another program at work on this machine (heavy.busy)\n';

// Resolves once `running`, which waits, has looked at everything again: taken out of the file, it comes back, then it looks.
async function looksAgain(made, running) {
  const own = () => made.rows().find((row) => JSON.parse(row.process).pid === running.child.pid);
  for (let turns = 0; turns < 2; turns++) {
    const former = own().id;
    made.change('DELETE FROM work WHERE id = ?', former);
    await until('its row again', () => (own()?.id ?? former) !== former);
  }
}
const events = (made) => {
  const registry = openRegistry({ dir: made.state });
  try {
    return registry.all("SELECT actor, act, detail FROM event WHERE act LIKE 'heavy%' ORDER BY id")
      .map(({ detail, ...row }) => ({ ...row, ...JSON.parse(detail) }));
  } finally {
    registry.close();
  }
};
const exited = ({ child }) => until('the end of a killed call', () => child.signalCode !== null);
const ok = (result) => assert.equal(result.code, 0, result.stderr || result.signal) ?? result;

test('the command runs where it is called, without a shell, as its caller, and all its words are its own', async (t) => {
  const made = machine(t);
  const show = 'pwd -P; echo "$MINE"; cat; shift; printf "<%s>" "$@"; echo wrong >&2';
  const words = ['--help', 'a  b', '$HOME', ''];
  // The file itself, as a link to it does: it is executable.
  const env = { JORCH_STATE_DIR: made.state, MINE: 'kept' };
  const running = killAtEnd(t, run(HEAVY, ['sh', '-c', show, 'sh', '-x', ...words], { cwd: made.root, env, input: 'typed' }));
  const { code, stdout, stderr } = await running;
  assert.deepEqual([code, stdout, stderr], [0, `${made.root}\nkept\n<--help><a  b><$HOME><>`, 'wrong\n']);
});

test('what the command writes comes as it comes, on the two streams', async (t) => {
  const made = machine(t);
  made.hold('a');
  const [, , script, ...words] = made.work('a');
  const running = made.heavy('sh', '-c', `echo out; echo err >&2; ${script}`, ...words);
  let out = '';
  running.child.stdout.on('data', (text) => (out += text));
  await until('both lines before its end', () => out === 'out\n' && running.said === 'err\n');
  assert.deepEqual(made.names(), ['begin a']);
  made.free('a');
  assert.deepEqual([(await running).code, (await running).stdout], [0, 'out\n']);
});

test('whoever read what jorch-heavy says is gone: the command runs all the same', async (t) => {
  const made = machine(t);
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  const b = made.heavy(...made.work('b'));
  b.child.stderr.destroy();
  await made.waiting(1);
  await looksAgain(made, b); // it has said that it waits
  made.free('a');
  ok(await a);
  ok(await b);
  assert.deepEqual(made.names(), ['begin a', 'end a', 'begin b', 'end b']);
});

test('it ends as the command does: its code, 128 and the signal, 127 without a start', async (t) => {
  const made = machine(t);
  const code = async (...words) => (await made.heavy(...words)).code;
  assert.equal(await code('sh', '-c', 'exit 7'), 7);
  assert.equal(await code('sh', '-c', 'kill -TERM $$'), 143);
  assert.equal(await code('sh', '-c', 'kill -KILL $$'), 137);
  const missing = await made.heavy('no-such-command', 'x');
  assert.deepEqual([missing.code, missing.stdout, missing.stderr], [127, '', 'jorch-heavy: cannot start: spawn no-such-command ENOENT\n']);
  assert.equal(await code(''), 127);
  assert.deepEqual(made.rows(), []);
});

const KILLED = (whose) => `warning: the system has killed a process of ${whose} for lack of memory: see memory in the guide\n`;

// `count(kills)` writes the file of events that the test gives to jorch-heavy; `grows(kills)` is the command that does, as a kill would.
function eventsOf(made) {
  const file = made.at('memory.events');
  const count = (kills) => writeFileSync(file, `oom 7\noom_kill ${kills}\noom_group_kill 9\n`);
  return { file, count, grows: (kills) => ['sh', '-c', `echo oom_kill ${kills} > '${file}'; exit 3`] };
}

test('jorch-heavy says in one line that the system has killed a process of its group while it played, and changes nothing else', async (t) => {
  const made = machine(t);
  const { file, count, grows } = eventsOf(made);
  const env = { JORCH_STATE_DIR: made.state, JORCH_MEMORY_EVENTS: file };
  const play = async (words, more = {}) => {
    const { code, stderr } = await killAtEnd(t, run(HEAVY, words, { cwd: made.root, env: { ...env, ...more } }));
    return [code, stderr];
  };
  count(2);
  assert.deepEqual(await play(grows(3), { JORCH_SESSION: 'S4' }), [3, KILLED('this session')]);
  count(2);
  assert.deepEqual(await play(grows(3)), [3, KILLED('this group')]);
  // None since its turn, one that cannot be read, or odd: nothing is said.
  count(3);
  assert.deepEqual(await play(grows(3)), [3, '']);
  assert.deepEqual(await play(['true']), [0, '']);
  rmSync(file);
  assert.deepEqual(await play(grows(9)), [3, '']);
  writeFileSync(file, 'odd\n');
  assert.deepEqual(await play(grows(9)), [3, '']);
  count(1);
  assert.deepEqual(await play(['rm', file]), [0, '']);
});

test('a kill before its turn is not told to the one that waited for it', async (t) => {
  const made = machine(t);
  const { file, count } = eventsOf(made);
  count(0);
  made.hold('a');
  const env = { JORCH_MEMORY_EVENTS: file };
  const a = made.heavy(...made.work('a'), env);
  await made.began('a');
  const b = made.heavy(...made.work('b'), env);
  await made.waiting(1);
  count(1);
  made.free('a');
  const [first, second] = [await a, await b];
  assert.ok(first.stderr.includes(KILLED('this group')), first.stderr);
  assert.ok(!second.stderr.includes('lack of memory'), second.stderr);
});

test('a check, as a merge, says it when its place is given back', async (t) => {
  const made = machine(t);
  const { file, count } = eventsOf(made);
  count(0);
  const { JORCH_MEMORY_EVENTS } = process.env;
  t.after(() => (JORCH_MEMORY_EVENTS === undefined ? delete process.env.JORCH_MEMORY_EVENTS
    : (process.env.JORCH_MEMORY_EVENTS = JORCH_MEMORY_EVENTS)));
  process.env.JORCH_MEMORY_EVENTS = file;
  const said = t.mock.method(process.stderr, 'write', () => true);
  const place = await takePlace(made.state, { kind: 'check', session: 'S2' });
  count(1);
  assert.equal(said.mock.callCount(), 0);
  await place.leave();
  const lines = said.mock.calls.map(({ arguments: [text] }) => text);
  said.mock.restore();
  assert.deepEqual(lines, [KILLED('this group')]);
});

test('no command, or words that look like a secret: nothing runs, waits nor is recorded', async (t) => {
  const made = machine(t);
  const none = await made.heavy();
  assert.deepEqual([none.code, none.stdout, none.stderr], [2, '', 'usage: jorch-heavy <command> [arguments]\n']);
  const secret = await made.heavy('touch', made.at('ran'), `glpat-${'a'.repeat(20)}`);
  assert.equal(secret.code, 3);
  assert.match(secret.stderr, /^refused: secret: [^\n]*a GitLab token[^\n]*\n$/);
  assert.deepEqual([existsSync(made.at('ran')), existsSync(join(made.state, 'heavy.db'))], [false, false]);
});

test('one at a time, in the order in which they began to wait, each told once what it waits for', async (t) => {
  const made = machine(t);
  made.hold('a');
  const all = [made.heavy(...made.work('a'), { JORCH_SESSION: 'S4' })];
  await made.began('a');
  for (const [index, name] of ['b', 'c', 'd'].entries()) {
    all.push(made.heavy(...made.work(name)));
    await made.waiting(index + 1);
  }
  await Promise.all(all.slice(1).map((one) => made.says(one, 'waiting')));
  made.hold('c');
  made.free('a');
  await made.says(all[3], HUMAN);
  made.free('c');
  const [, b, , d] = await Promise.all(all);
  assert.deepEqual(made.names(), ['a', 'b', 'c', 'd'].flatMap((name) => [`begin ${name}`, `end ${name}`]));
  assert.equal(b.stderr, 'waiting for the command of S4\n');
  assert.equal(d.stderr, `waiting for the command of S4\n${HUMAN}`, 'again only when it changes');
  assert.deepEqual(made.rows(), []);
});

// Each row: whether it works, its kind, its session; then whether it is a merge inside a heavy command, or gives no sign of life.
const [AT_WORK, WAITS] = [true, false];
// The place of a work of S9, taken by a process of its own and given back at once.
const TAKES = `const { takePlace } = await import(${JSON.stringify(new URL('../src/heavy.mjs', import.meta.url).href)});
  const place = await takePlace(process.env.JORCH_STATE_DIR, { kind: process.argv[1], session: 'S9' });
  await place.leave();`;
const takes = (t, made, kind, env) => {
  const running = run(process.execPath, ['--input-type=module', '-e', TAKES, kind], { env: { JORCH_STATE_DIR: made.state, ...env } });
  stopAtEnd(t, () => (running.child.kill('SIGKILL'), running));
  running.said = '';
  running.child.stderr.on('data', (text) => (running.said += text));
  return running;
};
test('who goes before whom, with each stock: a merge first, then by rank; what cannot go yet, or is silent, holds nobody back', async (t) => {
  const cases = [
    [1, [[AT_WORK, 'command', 'S1']], 'command', 'the command of S1'],
    [2, [[AT_WORK, 'command', 'S1']], 'command', null],
    [1, [[AT_WORK, 'check', 'S9']], 'check', 'the check of S9'], // its own, for more than a minute already
    [1, [[WAITS, 'check', 'S1']], 'check', 'the check of S1'],
    [1, [[WAITS, 'check', 'S1'], [WAITS, 'command', 'S2']], 'merge', null],
    [1, [[WAITS, 'check', 'S1'], [WAITS, 'merge', 'S2']], 'command', 'the merge of S2'],
    [3, [[AT_WORK, 'command', 'S1'], [WAITS, 'check', 'S2'], [WAITS, 'merge', 'S3']], 'command', 'the command of S1'],
    [4, [[AT_WORK, 'command', 'S1'], [WAITS, 'check', 'S2'], [WAITS, 'merge', 'S3']], 'command', null],
    [4, [[AT_WORK, 'merge', 'S1']], 'merge', 'the merge of S1'],
    [4, [[WAITS, 'merge', 'S1']], 'merge', 'the merge of S1'],
    [2, [[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S2']], 'merge', 'the command of S1'],
    [2, [[AT_WORK, 'merge', 'S1'], [WAITS, 'merge', 'S2']], 'command', null],
    [2, [[WAITS, 'merge', 'S1'], [WAITS, 'merge', 'S2']], 'command', null],
    [2, [[AT_WORK, 'command', 'S1'], [AT_WORK, 'merge', 'S1', 'inside']], 'command', null],
    [2, [[AT_WORK, 'command', 'S1'], [AT_WORK, 'merge', 'S1', 'inside']], 'merge', 'the merge of S1'],
    [2, [[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S1', 'inside']], 'command', null],
    [2, [[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S1', 'inside']], 'merge', 'the command of S1'], // two merges keep their order
    [2, [[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S1', 'inside'], [WAITS, 'merge', 'S2']], 'command', null],
    [1, [[WAITS, 'command', 'S1', 'silent']], 'command', null],
  ];
  await Promise.all(cases.map(async ([places, others, kind, behind], index) => {
    const made = machine(t, { heavy: { places } });
    ok(await made.heavy('true')); // makes the file
    const now = Date.now();
    for (const [rank, [works, other, session, more]] of others.entries()) {
      made.change(`INSERT INTO work (place, process, session, kind, inside, since, seen, at, deadline) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `${rank}`, identity(), session, other, Number(more === 'inside'), now, more === 'silent' ? now - 31_000 : now + 3_600_000,
        works ? now - 61_000 : null, works ? now + 3_600_000 : null);
    }
    const running = takes(t, made, kind);
    if (behind) {
      await until(`case ${index} waits`, () => running.said !== '');
      made.change('DELETE FROM work WHERE process = ?', identity());
    }
    assert.equal(ok(await ends(running, `the end of case ${index}`)).stderr, behind ? `waiting for ${behind}\n` : '', `case ${index}`);
  }));
});

test('what a killed command has left is stopped by the first of the line, not by those behind', async (t) => {
  const made = machine(t);
  ok(await made.heavy('true')); // makes the file
  const add = (place, process, at) => made.change(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline)
    VALUES (?1, ?2, 'command', 0, ?3, ?3, ?4, ?4)`, place, process, Date.now() + 60 * MINUTE, at);
  add('killed', JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' }), Date.now() + 60 * MINUTE);
  add('first', identity(), null);
  const running = made.heavy('true');
  await made.says(running, HUMAN);
  await looksAgain(made, running);
  assert.deepEqual(made.rows().slice(0, 2).map(({ place }) => place), ['killed', 'first']);
  made.change("DELETE FROM work WHERE place = 'first'");
  ok(await running);
  assert.deepEqual(made.rows(), []);
});

test('a merge inside a heavy command leaves what killed commands have left, its own one perhaps, to those outside', async (t) => {
  const made = machine(t, { heavy: { places: 2 } });
  ok(await made.heavy('true')); // makes the file
  const add = (place, process) => made.change(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline)
    VALUES (?1, ?2, 'command', 0, ?3, ?3, ?3, ?3 + 3600000)`, place, process, Date.now());
  add('outer', identity());
  add('killed', JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' }));
  ok(await takes(t, made, 'merge', { JORCH_HEAVY: 'outer' }));
  assert.deepEqual(made.rows().map(({ place }) => place), ['outer', 'killed']);
  ok(await takes(t, made, 'merge'));
  assert.deepEqual(made.rows().map(({ place }) => place), ['outer']);
});

test('a merge that waits inside a heavy command keeps nobody behind it from stopping what a killed command has left', async (t) => {
  for (const kind of ['command', 'merge']) {
    await t.test(kind, async (t) => {
      const made = machine(t, { heavy: { places: 2 } });
      ok(await made.heavy('true')); // makes the file
      const add = (place, process, kind, inside, at) => made.change(`INSERT INTO work
        (place, process, session, kind, inside, since, seen, at, deadline) VALUES (?1, ?2, 'S1', ?3, ?4, ?5, ?5, ?6, ?5)`,
      place, process, kind, inside, Date.now() + 60 * MINUTE, at);
      add('merge', identity(), 'merge', 0, Date.now());
      add('killed', JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' }), 'command', 0, Date.now());
      add('inner', identity(), 'merge', 1, null);
      const running = takes(t, made, kind);
      await until('the end of the killed one', () => !made.rows().some(({ place }) => place === 'killed'));
      if (kind === 'merge') {
        await made.says(running, 'waiting for the merge of S1\n');
        assert.deepEqual(made.rows().slice(0, 2).map(({ place }) => place), ['merge', 'inner']);
        made.change("DELETE FROM work WHERE place IN ('merge', 'inner')");
      }
      ok(await ends(running));
      assert.deepEqual(made.rows().map(({ place }) => place), kind === 'merge' ? [] : ['merge', 'inner']);
    });
  }
});

test('the first of the line killed, or stopped by Ctrl-Z, holds nobody back; the stopped one goes in its turn once it moves', async (t) => {
  const made = machine(t);
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  const start = async (name, count) => {
    const running = made.heavy(...made.work(name));
    await made.waiting(count);
    return [running]; // alone, it would be waited for
  };
  const [[killed], [stopped], [next]] = [await start('b', 1), await start('c', 2), await start('d', 3)];
  killed.child.kill('SIGKILL');
  await killed;
  await freeze(stopped.child, made.state);
  const { id } = made.rows().find(({ process }) => JSON.parse(process).pid === stopped.child.pid);
  const silent = (seconds) => made.change('UPDATE work SET seen = ? WHERE id = ?', Date.now() - seconds * 1000, id);
  // 20 seconds without a sign: it keeps its rank, and the one behind it waits.
  silent(20);
  made.free('a');
  ok(await a);
  await looksAgain(made, next);
  assert.deepEqual(made.names(), ['begin a', 'end a']);
  made.hold('d');
  silent(31);
  await made.began('d');
  const [last] = await start('e', 2);
  stopped.child.kill('SIGCONT');
  await until('its sign of life', () => made.rows().find((row) => row.id === id).seen > Date.now() - 20_000);
  made.free('d');
  for (const one of [next, stopped, last]) ok(await one);
  assert.deepEqual(made.names().slice(2), ['begin d', 'end d', 'begin c', 'end c', 'begin e', 'end e'], 'its rank was kept');
});

test('a call inside a heavy command goes at once and gives nothing back before that one ends', async (t) => {
  const made = machine(t);
  ok(await ends(made.heavy(process.execPath, HEAVY, process.execPath, HEAVY, 'true'), 'three in one'));
  // The first one ends only its own command: what comes after it still runs, and holds the place.
  made.hold('b');
  const script = `"$0" "$1" sh -c 'echo $JORCH_HEAVY'; shift; echo $JORCH_HEAVY; exec "$@"`;
  const outer = made.heavy('sh', '-c', script, process.execPath, HEAVY, ...made.work('b'));
  await made.began('b');
  const other = made.heavy(...made.work('c'));
  await made.says(other, HUMAN);
  assert.equal(made.rows().filter((row) => row.at !== null).length, 1);
  made.free('b');
  const [inner, own] = ok(await outer).stdout.split('\n');
  assert.match(own, /^[0-9a-f]{32}$/);
  assert.equal(inner, own, 'the mark is kept as it is');
  ok(await other);
  assert.deepEqual(made.names(), ['begin b', 'end b', 'begin c', 'end c']);
});

test('the mark of a place that is over, or of another state folder, gives nothing', async (t) => {
  const [made, elsewhere] = [machine(t), machine(t)];
  const old = ok(await made.heavy('sh', '-c', 'echo $JORCH_HEAVY')).stdout.trim();
  elsewhere.hold('e');
  const there = elsewhere.heavy(...elsewhere.work('e'));
  await elsewhere.began('e');
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  for (const [index, mark] of [old, elsewhere.rows()[0].place].entries()) {
    const running = made.heavy('true', { JORCH_HEAVY: mark });
    await made.waiting(index + 1);
    await made.says(running, HUMAN);
  }
  // The one of the work that runs now lets it go at once.
  ok(await made.heavy('true', { JORCH_HEAVY: made.rows().find((row) => row.at !== null).place }));
  made.free('a');
  elsewhere.free('e');
  ok(await a);
  ok(await there);
  // It is kept beside the new one: the work that it names, elsewhere, still ends all that it has started.
  assert.match(ok(await made.heavy('sh', '-c', 'echo $JORCH_HEAVY', { JORCH_HEAVY: old })).stdout, new RegExp(`^${old} [0-9a-f]{32}\n$`));
  // Nor does the one of a work that was killed, for what it has left: that is stopped first.
  made.hold('k');
  const killed = made.heavy(...made.work('k'));
  const left = await made.began('k');
  const [{ place }] = made.rows();
  killed.child.kill('SIGKILL');
  await exited(killed);
  ok(await made.heavy('true', { JORCH_HEAVY: place }));
  assert.ok(!isLiving(left));
});

// What is killed, its command and all that this one has started: a child in its group, one that has left the group, `env -i` that has
// dropped the mark, and the same by a second `jorch-heavy`.
const CHILD = 'echo "begin child $$" >> "$1/log"; exec sleep 60';
const FORMS = {
  'its command': (root) => ['sh', '-c', `sh -c '${CHILD}' sh "$1" & wait`, 'sh', root],
  'a child that has left the group': (root) => ['sh', '-c', `setsid sh -c '${CHILD}' sh "$1" & sleep 60`, 'sh', root],
  'env -i': (root) => ['env', '-i', 'PATH=/usr/bin:/bin', 'sh', '-c', `sh -c '${CHILD}' sh "$1" & wait`, 'sh', root],
};
for (const [what, form] of Object.entries(FORMS)) {
  for (const inside of [false, true]) {
    const words = (root) => [...(inside ? ['env', '-u', 'NODE_OPTIONS', process.execPath, HEAVY] : []), ...form(root)];
    const name = `${what}${inside ? ', in a second jorch-heavy' : ''}`;

    test(`killed by SIGKILL: ${name} is gone before the next one begins`, async (t) => {
      const made = machine(t);
      const running = made.heavy(...words(made.root));
      const child = await made.began('child');
      running.child.kill('SIGKILL');
      await exited(running); // its outputs stay open as long as the child lives
      assert.ok(isLiving(child), 'it outlives the call');
      // Seen from inside the next command: nothing is left when it begins.
      const seen = 'if grep -qs "^State:[[:space:]]*[^ZX]" "/proc/$1/status"; then echo alive; else echo gone; fi';
      assert.equal(ok(await made.heavy('sh', '-c', seen, 'sh', String(child))).stdout, 'gone\n');
      assert.ok(!isLiving(child));
      assert.deepEqual(made.rows(), []);
    });

    test(`ended by a signal: ${name} is gone at its end`, async (t) => {
      for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
        const made = machine(t);
        const running = made.heavy(...words(made.root));
        const child = await made.began('child');
        running.child.kill(signal);
        assert.equal((await running).code, code);
        assert.ok(!isLiving(child), signal);
        assert.deepEqual(made.rows(), []);
        assert.equal(events(made).at(-1).code, code);
      }
    });

    test(`after 60 minutes: ${name} is gone, and it says so`, async (t) => {
      const made = machine(t);
      const late = delays(made.root);
      const running = made.heavy(...words(made.root), { ...late.env, JORCH_SESSION: 'S4' });
      const child = await made.began('child');
      assert.deepEqual(late.asked().filter((delay) => delay > 30_000), [60 * MINUTE]);
      late.pass(60 * MINUTE);
      const { code, stderr } = await running;
      assert.equal(code, 124);
      assert.match(stderr, /^jorch-heavy: killed after 60 minutes, with all that it had started: [^\n]+\n$/);
      assert.ok(!isLiving(child));
      const last = events(made).at(-1);
      assert.deepEqual([last.act, last.session, last.code], ['heavy-ended', 'S4', 124]);
    });
  }
}

test('what a command leaves in the background is gone at its end, and its code is the one of the command', async (t) => {
  const made = machine(t);
  for (const start of ['', 'setsid ']) {
    rmSync(made.at('log'), { force: true });
    const script = `${start}sh -c '${CHILD}' sh "$1" & while [ ! -e "$1/log" ]; do sleep 0.02; done; exit 5`;
    assert.equal((await made.heavy('sh', '-c', script, 'sh', made.root)).code, 5);
    assert.ok(!isLiving(await made.began('child')), start);
  }
});

test('a signal while it waits: it goes, with nothing run nor left', async (t) => {
  const made = machine(t);
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  const waiting = made.heavy(...made.work('b'));
  await made.says(waiting, HUMAN);
  waiting.child.kill('SIGTERM');
  assert.equal((await waiting).code, 143);
  assert.equal(made.rows().length, 1);
  made.free('a');
  ok(await a);
  assert.deepEqual(made.names(), ['begin a', 'end a']);
});

test('the limit of each kind counts from the moment it has its place: 55 minutes for a check, 60 for a merge and a command', async (t) => {
  for (const [kind, minutes] of [['check', 55], ['merge', 60], ['command', 60]]) {
    const made = machine(t);
    const place = await takePlace(made.state, { kind });
    const [{ at, deadline }] = made.rows();
    await place.leave();
    assert.equal(deadline - at, minutes * MINUTE, kind);
    assert.deepEqual(made.rows(), []);
  }
});

test('a second check of the same session says nothing while the first one begins, or is about to, and speaks after a minute', async (t) => {
  const made = machine(t);
  const later = Date.now() + 60 * MINUTE; // that minute has not passed, however slow the machine is
  // The first one, whose process is the one of this test: at work, after a first yes.
  await (await takePlace(made.state, { kind: 'check' })).leave(); // makes the file
  made.change(`INSERT INTO work (place, process, session, kind, inside, since, seen, at, deadline, yes)
    VALUES ('first', ?1, 'S9', 'check', 0, ?2, ?2, ?2, ?2, 1)`, identity(), later);
  const second = takes(t, made, 'check');
  await until('its row', () => made.rows().length === 2);
  await looksAgain(made, second);
  assert.equal(second.said, '');
  made.change("UPDATE work SET at = NULL, yes = NULL WHERE place = 'first'");
  await looksAgain(made, second);
  assert.equal(second.said, '');
  made.change("UPDATE work SET since = ? WHERE place = 'first'", Date.now() - MINUTE);
  await made.says(second, 'waiting for the check of S9\n');
});

test('a check that needed no turn, and needs one once it reads again to take its reservation: it waits for its turn', async (t) => {
  const made = machine(t);
  const registry = { dir: made.state, all: () => [] }; // no check is under way
  let read = 0;
  const act = (turn) => (read++, turn(registry, {}), 'taken');
  const work = async (found, place) => [found, place !== null, made.rows().length];
  assert.deepEqual(await inTurn(registry, 'task', 'S2', () => true, act, work), ['taken', true, 1]);
  assert.deepEqual([read, made.rows()], [2, []]);
});

test('a signal while heavy.busy is asked: the command does not start', async (t) => {
  const made = programs(t, 1, 'while [ -e "$1/hold-busy" ]; do sleep 0.02; done');
  made.hold('busy');
  const running = made.heavy(...made.work('a'));
  await until('the question', () => made.asks() === 1);
  running.child.kill('SIGTERM');
  await pause(300); // the signal comes first, unless the machine is slow
  made.free('busy');
  assert.equal((await running).code, 143);
  assert.deepEqual([made.names(), made.rows(), events(made)], [[], [], []]);
});

test('one stopped by Ctrl-Z is left alone until 2 minutes past its limit, then it is killed with its command, and the next one goes', async (t) => {
  const made = machine(t);
  made.hold('a');
  const stopped = made.heavy(...made.work('a'));
  const group = await made.began('a');
  await freeze(stopped.child, made.state);
  const past = (ms) => made.change('UPDATE work SET deadline = ? WHERE at IS NOT NULL', Date.now() - ms);
  past(MINUTE);
  const next = made.heavy(...made.work('b'));
  await made.says(next, HUMAN);
  await looksAgain(made, next);
  assert.deepEqual([isLiving(stopped.child.pid), groupLives(group)], [true, true]);
  // Marked before it is stopped: one that wakes up meanwhile knows that it has lost its place.
  made.change('CREATE TABLE told (place TEXT, lost INTEGER)');
  made.change('CREATE TRIGGER telling AFTER DELETE ON work BEGIN INSERT INTO told VALUES (OLD.place, OLD.lost); END');
  const [{ place }] = made.rows();
  past(2 * MINUTE + 1);
  ok(await next);
  assert.equal(made.change('SELECT lost FROM told WHERE place = ?', place)[0].lost, 1);
  assert.equal((await stopped).signal, 'SIGKILL');
  assert.ok(!groupLives(group));
  assert.deepEqual(made.names(), ['begin a', 'begin b', 'end b']);
});

test('a command that begins just as its work loses its place is stopped by that work: the other one has not seen it', async (t) => {
  const made = machine(t);
  const place = await takePlace(made.state, { kind: 'check', session: 'S2' });
  t.after(() => place.leave());
  const begins = () => {
    const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    stopAtEnd(t, () => child.kill('SIGKILL'));
    place.started(identity(child.pid));
    return child;
  };
  const first = begins();
  made.change('UPDATE work SET lost = 1');
  const second = begins();
  await until('the end of the second one', () => second.signalCode === 'SIGKILL');
  assert.ok(isLiving(first.pid));
  assert.throws(() => place.check(), { code: 'reservation-lost' });
  // Nor does it start another one.
  let starts = 0;
  await assert.rejects(execute(['true'], made.root, process.env, MINUTE, () => starts++), { code: 'reservation-lost' });
  assert.equal(starts, 0);
});

test('a merge killed while it runs a command out of any checkout, as the scanner: that command is in its row, and is stopped', async (t) => {
  const made = machine(t);
  const at = (path) => JSON.stringify(new URL(path, import.meta.url).href);
  const script = `const [{ takePlace }, { execute }] = await Promise.all([import(${at('../src/heavy.mjs')}), import(${at('../src/git.mjs')})]);
    await takePlace(process.env.JORCH_STATE_DIR, { kind: 'merge', session: 'S9' });
    const play = (...command) => execute(command, '.', { PATH: process.env.PATH }, 60_000, () => {});
    await play('true');
    await play('sh', '-c', 'echo "begin scan $$" >> "$0"; exec sleep 60', process.argv[1]);`;
  const killed = run(process.execPath, ['--input-type=module', '-e', script, made.at('log')], { env: { JORCH_STATE_DIR: made.state } });
  const scan = await made.began('scan');
  stopAtEnd(t, () => isLiving(scan) && process.kill(scan, 'SIGKILL'));
  assert.deepEqual(JSON.parse(made.rows()[0].groups).map((group) => JSON.parse(group).pid), [scan], 'the one that has ended is out of it');
  killed.child.kill('SIGKILL');
  await exited(killed);
  ok(await made.heavy('true'));
  assert.ok(!isLiving(scan));
});

test('a check whose command leaves what does not end has its result, and does not give its place back', async (t) => {
  const made = machine(t);
  const place = await takePlace(made.state, { kind: 'check', session: 'S2' });
  const { end } = slowToDie(t, Infinity);
  stopAtEnd(t, end);
  let now = 0;
  t.mock.method(performance, 'now', () => (now += 1000)); // its 10 seconds pass at once
  const told = t.mock.method(process.stderr, 'write', () => true);
  const { code, stdout } = await execute(['sh', '-c', 'sleep 60 > /dev/null 2>&1 & echo $!; exit 3'], '.', process.env, MINUTE, () => {});
  await place.leave();
  told.mock.restore();
  const left = Number(stdout);
  assert.deepEqual([code, isLiving(left)], [3, true]);
  const [{ groups }, ...more] = made.rows();
  assert.deepEqual([JSON.parse(groups).length, more], [1, []]);
  assert.match(told.mock.calls[0].arguments[0], /^warning: the place of this work is not given back: the process group \d+ does not end, /);
  end();
  process.kill(left, 'SIGKILL');
});

test('a call inside a work that goes on starting commands while that work is stopped: each one that it has recorded is gone', async (t) => {
  const made = machine(t);
  const place = await takePlace(made.state, { kind: 'command' });
  // As a jorch-heavy inside does it. Each command drops the mark: only its group, in the row, tells of it.
  const script = `import { spawn } from 'node:child_process';
    import { appendFileSync } from 'node:fs';
    const { heavy } = await import(${JSON.stringify(new URL('./helpers/heavy.mjs', import.meta.url).href)});
    const { identity } = await import(${JSON.stringify(new URL('../src/hold.mjs', import.meta.url).href)});
    for (;;) {
      const { pid } = spawn('sleep', ['60'], { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH } });
      appendFileSync(process.argv[1], pid + '\\n');
      heavy(process.argv[2], "UPDATE work SET groups = json_insert(groups, '$[#]', ?)", identity(pid));
      appendFileSync(process.argv[3], pid + '\\n');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }`;
  const read = (name) => (existsSync(made.at(name)) ? readFileSync(made.at(name), 'utf8').trim().split('\n').map(Number) : []);
  const inner = spawn(process.execPath, ['--input-type=module', '-e', script, made.at('begun'), made.state, made.at('recorded')],
    { stdio: 'ignore', env: { ...process.env, ...place.mark } });
  stopAtEnd(t, () => {
    inner.kill('SIGKILL');
    for (const pid of read('begun').filter(isLiving)) process.kill(pid, 'SIGKILL');
  });
  await until('some commands', () => read('recorded').length > 5);
  await place.leave();
  assert.deepEqual(read('recorded').filter(isLiving), []);
  assert.ok(!isLiving(inner.pid));
});

test('what a killed check has left without a place, as when heavy.db was locked, is stopped before anything begins', async (t) => {
  const made = machine(t);
  const left = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
  stopAtEnd(t, () => left.kill('SIGKILL'));
  const folder = join(made.state, 'checkouts/0123456789ab');
  mkdirSync(folder, { recursive: true });
  const process = JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' });
  writeFileSync(join(folder, 'owner.json'), JSON.stringify({ process, repo: made.root, group: identity(left.pid) }));
  const look = 'case "$(cat "/proc/$0/stat" 2>/dev/null)" in ""|*") Z "*) echo gone;; esac';
  assert.equal(ok(await made.heavy('sh', '-c', look, `${left.pid}`)).stdout, 'gone\n');
  assert.ok(!existsSync(folder));
});

test('a dead one whose parent has not read its end counts as gone', async (t) => {
  // The parent never waits for its child, which stays a zombie in the group.
  const made = machine(t);
  const parent = killAtEnd(t, run('python3', ['-c', `import os, time
pid = os.fork()
if pid == 0:
  os.setsid()
  open(${JSON.stringify(made.at('log'))}, 'w').write('begin child %d\\n' % os.getpid())
  time.sleep(60)
time.sleep(60)`]));
  const child = await made.began('child');
  const start = performance.now();
  await ends(stopGroup(identity(child)), 'the end of the group');
  assert.ok(performance.now() - start < 8000, 'not after its limit of 10 seconds');
  assert.match(readFileSync(`/proc/${child}/stat`, 'utf8'), /\) Z /);
  parent.child.kill('SIGKILL');
});

// `heavy.busy` says what the file `busy` holds, and writes each time that it is asked.
function programs(t, places = 1, busy = 'cat "$1/busy"') {
  const made = machine(t);
  writeFileSync(join(made.state, 'config.json'), JSON.stringify({ heavy: { places, busy: ['sh', '-c', `echo asked >> "$1/asks"; ${busy}`, 'sh', made.root] } }));
  writeFileSync(made.at('busy'), 'a job\n');
  const late = delays(made.root);
  return Object.assign(made, {
    late,
    asks: () => (existsSync(made.at('asks')) ? readFileSync(made.at('asks'), 'utf8').split('\n').length - 1 : 0),
    yes: () => made.rows().map((row) => row.yes),
    ago: (minutes) => made.change('UPDATE work SET yes = ? WHERE yes IS NOT NULL', Date.now() - minutes * MINUTE),
  });
}

test('another program at work: it waits and says so, asks again after 10 seconds, and goes once that one has ended', async (t) => {
  const made = programs(t);
  const running = made.heavy(...made.work('a'), made.late.env);
  await made.says(running, PROGRAM);
  writeFileSync(made.at('busy'), '');
  await until('its next look', () => made.late.asked().includes(10_000));
  assert.deepEqual([made.asks(), made.names()], [1, []]);
  made.late.pass(10_000);
  assert.equal(ok(await running).stderr, PROGRAM);
  assert.equal(made.asks(), 2);
  assert.deepEqual(made.names(), ['begin a', 'end a']);
});

test('a program that never ends holds a work back for 30 minutes from its first yes, not one less', async (t) => {
  const made = programs(t);
  const running = made.heavy(...made.work('a'), made.late.env);
  await made.says(running, PROGRAM);
  made.ago(29);
  made.late.pass(10_000);
  const [first] = made.yes();
  await until('the next answers', () => made.asks() > 2);
  assert.deepEqual([made.names(), made.yes()], [[], [first]], 'the first yes stays');
  made.ago(30);
  const { stderr } = ok(await running);
  assert.equal(stderr, `${PROGRAM}30 minutes have passed since the first yes of heavy.busy: going beside the other program, if it still works\n`);
});

test('two that wait for a program that never ends: only the first one asks, and the second has its own 30 minutes', async (t) => {
  const made = programs(t);
  const first = made.heavy(...made.work('a'), made.late.env); // it does not ask again, however slow the machine is
  await made.says(first, PROGRAM);
  const second = made.heavy(...made.work('b'));
  await made.says(second, HUMAN);
  assert.equal(made.asks(), 1);
  assert.equal(made.yes()[1], null);
  made.hold('a');
  made.ago(30);
  await made.began('a');
  assert.deepEqual([made.asks(), made.yes()[1]], [1, null]);
  made.free('a');
  ok(await first);
  await made.says(second, PROGRAM);
  assert.ok(made.yes()[0] > Date.now() - 10 * MINUTE);
  assert.deepEqual(made.names(), ['begin a', 'end a']);
  made.ago(30);
  ok(await second);
});

test('with a stock of 2, the other program takes one place: one work goes beside it, a second one waits', async (t) => {
  const made = programs(t, 2);
  made.hold('a');
  const first = made.heavy(...made.work('a'));
  await made.began('a');
  assert.equal(made.asks(), 0, 'whatever the answer, there is a place');
  const second = made.heavy(...made.work('b'));
  await made.says(second, PROGRAM);
  assert.deepEqual(made.names(), ['begin a']);
  made.free('a');
  ok(await first);
  ok(await second);
  assert.equal(second.said, PROGRAM);
});

test('a place taken by another work, just as one was about to take it: what is then the last place is asked for', async (t) => {
  const made = programs(t, 2);
  ok(await made.heavy('true')); // makes the file
  const db = new DatabaseSync(join(made.state, 'heavy.db'), { timeout: 5000 });
  t.after(() => db.close());
  const works = (name) => db.prepare(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline)
    VALUES (?1, ?2, 'command', 0, ?3, ?3, ?3, ?3 + 3600000)`).run(name, identity(), Date.now());
  for (const name of ['one', 'two']) works(name);
  const running = made.heavy(...made.work('a'));
  await made.says(running, HUMAN);
  db.exec("DELETE FROM work WHERE place IN ('one', 'two'); BEGIN IMMEDIATE");
  await pause(1000); // it sees two places and waits for the lock, unless the machine is slow: the end is the same
  works('three');
  db.exec('COMMIT');
  await made.says(running, PROGRAM);
  assert.deepEqual(made.names(), []);
  writeFileSync(made.at('busy'), '');
  made.change("DELETE FROM work WHERE place = 'three'");
  ok(await running);
});

test('past the 30 minutes, a work that has a place left beside the other program has nothing to say of it', async (t) => {
  const made = programs(t, 2);
  made.hold('a');
  const first = made.heavy(...made.work('a'));
  const held = await made.began('a').then(() => made.rows()[0].id);
  const second = made.heavy(...made.work('b'));
  await made.says(second, PROGRAM);
  // At once: the first one takes no place any more, and the yes is old.
  made.change('UPDATE work SET inside = (id = ?), yes = CASE id WHEN ? THEN NULL ELSE ? END', held, held, Date.now() - 31 * MINUTE);
  assert.equal(ok(await second).stderr, PROGRAM);
  made.free('a');
  ok(await first);
});

test('a command that cannot tell, too slow, failed or missing, holds nothing back and is named; the error stream is no yes', async (t) => {
  const cases = {
    failed: [['sh', '-c', 'echo yes; echo broken >&2; exit 3'], 'exit code 3 broken'],
    missing: [['no-such-command'], 'cannot start spawn no-such-command ENOENT'],
    killed: [['sh', '-c', 'echo yes; kill -9 $$'], 'ended by SIGKILL'],
    // The token is built by the shell, and the cut of the warning would split it.
    secret: [['sh', '-c', `printf 'f%.0s' $(seq 270) >&2; echo >&2; echo "glpat""-${'a1B2c3D4'.repeat(3).slice(0, 20)}" >&2; exit 3`],
      `exit code 3 ${'f'.repeat(270)} <hidden: looks like a GitLab token>`.slice(0, 300)],
  };
  for (const [name, [busy, why]] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = machine(t, { heavy: { busy } });
      assert.equal(ok(await made.heavy('true')).stderr, `warning: heavy.busy says nothing, and counts as a no: ${why}\n`);
    });
  }
  await t.test('held', async (t) => {
    const made = machine(t, { heavy: { busy: ['sh', '-c', 'setsid sleep 4 & printf "waiting for part" >&2; sleep 0.5; exit 3'] } });
    const taken = 'stderr was not read to its end: its last word is taken out, as it may be the first part of a token';
    assert.equal(ok(await made.heavy('true')).stderr, `warning: heavy.busy says nothing, and counts as a no: exit code 3 waiting for; ${taken}\n`);
  });
  await t.test('hung', async (t) => {
    const made = programs(t, 1, 'echo "begin busy $$" >> "$1/log"; echo yes; exec sleep 60');
    const running = made.heavy('true', { ...made.late.env, OVER: '4000' });
    const hung = await made.began('busy');
    made.late.pass(5000);
    assert.equal(ok(await running).stderr, 'warning: heavy.busy says nothing, and counts as a no: ended by SIGKILL, out of time\n');
    assert.ok(!isLiving(hung));
  });
  await t.test('error stream only', async (t) => {
    const made = machine(t, { heavy: { busy: ['sh', '-c', 'echo yes >&2'] } });
    assert.equal(ok(await made.heavy('true')).stderr, '');
  });
});

test('a wrong setting holds nothing back: one line names it, and what is right beside it counts', async (t) => {
  const made = machine(t, { heavy: { places: 2, busy: 'docker ps' } });
  const file = join(made.state, 'config.json');
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  ok(await made.heavy(...made.work('b')));
  made.free('a');
  assert.equal(ok(await a).stderr, `warning: ${file}: heavy.busy must be a command, a list of words, not "docker ps": left out\n`);
  writeFileSync(file, '{ "heavy": ');
  const { stderr } = ok(await made.heavy('true'));
  assert.match(stderr, /^warning: heavy is left out: [^\n]*config\.json cannot be read: [^\n]+\n$/);
});

test('the start and the end of a command are two events, whoever calls', async (t) => {
  const made = machine(t);
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  const b = made.heavy('sh', '-c', 'exit 4', { JORCH_SESSION: 'S7', JORCH_ATTEMPT: '3' });
  await made.waiting(1);
  made.change('UPDATE work SET since = since');
  made.free('a');
  ok(await a);
  assert.equal((await b).code, 4);
  const [start, end] = events(made).filter(({ session }) => session === 'S7');
  const { waited, lasted } = end;
  const { held, beside, free, load, ...rest } = start;
  assert.deepEqual([rest, end], [
    { actor: 'T', act: 'heavy', session: 'S7', command: "sh -c 'exit 4'", waited },
    { actor: 'T', act: 'heavy-ended', session: 'S7', command: "sh -c 'exit 4'", waited, lasted, code: 4, ...('cpu' in end && { cpu: end.cpu }) },
  ]);
  assert.ok(held.place > 0 && beside === 0 && free > 0 && load >= 0, JSON.stringify(start));
  assert.ok(waited > 0 && Number.isInteger(lasted));
  assert.deepEqual(events(made).filter(({ session }) => session === null).map(({ act, code }) => [act, code]), [['heavy', undefined], ['heavy-ended', 0]]);
  ok(await made.heavy('true', { JORCH_SESSION: 'of something else' }));
  assert.equal(events(made).at(-1).session, null);
});

// The start of the last command, and the sum of the causes of its wait.
const lastStart = (made) => {
  const start = events(made).filter(({ act }) => act === 'heavy').at(-1);
  return { ...start, sum: Object.values(start.held ?? {}).reduce((one, other) => one + other, 0) };
};
const near = (one, other) => assert.ok(Math.abs(one - other) < 100, `${one} and ${other}`);

test('the start says how long each cause has held the command back, and how many others work beside it', async (t) => {
  const made = memoried(t, 2);
  for (const name of ['a', 'b']) made.hold(name);
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  made.begunAgo(MINUTE);
  const b = made.heavy(...made.work('b'), made.env);
  await made.began('b');
  assert.equal(lastStart(made).beside, 1);
  const c = made.heavy('true', made.env);
  await made.says(c, HUMAN);
  await pause(500); // held by the place, for longer than the start of a process takes
  made.available(KB);
  made.free('b');
  ok(await b);
  await made.says(c, SHORT('1.0'));
  await pause(500);
  made.available(9 * KB);
  ok(await c);
  const { held, beside, free, waited, sum } = lastStart(made);
  assert.ok(held.place >= 400 && held.memory >= 400, JSON.stringify(held));
  assert.ok(!('program' in held), JSON.stringify(held));
  assert.deepEqual([beside, free], [1, 9 * KB * 1024]);
  near(sum, waited);
  made.free('a');
  ok(await a);
});

test('the time that another program holds a command back is said apart', async (t) => {
  const made = machine(t);
  const busy = made.at('busy');
  writeFileSync(join(made.state, 'config.json'), JSON.stringify({ heavy: { busy: ['sh', '-c', `[ ! -e '${busy}' ] || echo yes`] } }));
  writeFileSync(busy, '');
  const running = made.heavy('true');
  await made.says(running, PROGRAM);
  rmSync(busy);
  ok(await running); // it asks again after 10 seconds
  const { held, waited, sum } = lastStart(made);
  assert.ok(held.program > 5000 && !held.place && !held.memory, JSON.stringify(held));
  near(sum, waited);
});

test('the end says the processor time that the group has used since the turn, and what cannot be read is left out in silence', async (t) => {
  const made = memoried(t);
  const stat = made.at('cpu.stat');
  const count = (ms) => `usage_usec ${ms * 1000}\nuser_usec 5\n`;
  writeFileSync(stat, count(7000));
  const env = { ...made.env, JORCH_CPU_STAT: stat };
  ok(await made.heavy('sh', '-c', `printf '${count(9500).replaceAll('\n', '\\n')}' > '${stat}'`, env));
  assert.equal(events(made).at(-1).cpu, 2500);
  const last = async (...words) => {
    const { code, stderr } = await made.heavy(...words, env);
    assert.deepEqual([code, stderr], [0, '']);
    return events(made).at(-1);
  };
  assert.ok(!('cpu' in await last('rm', stat)));
  writeFileSync(made.meminfo, 'odd\n');
  assert.ok(!('cpu' in await last('true')));
  assert.ok(!('free' in lastStart(made)));
});

test('a command inside a heavy one has waited for nobody: it names no cause, and counts none beside', async (t) => {
  const made = machine(t);
  ok(await made.heavy(process.execPath, HEAVY, 'true'));
  const [outer, inner] = events(made).filter(({ act }) => act === 'heavy');
  assert.equal(outer.beside, 0);
  assert.deepEqual(['held' in inner, 'beside' in inner, inner.load >= 0], [false, false, true]);
});

test('a merge inside a heavy command does not count that command beside it, and counts another one', async (t) => {
  const made = machine(t, { heavy: { places: 3 } });
  const outer = await takePlace(made.state, { kind: 'command' });
  here(t, outer.mark);
  const factsOf = async () => {
    const merge = await takePlace(made.state, { kind: 'merge' });
    await merge.leave();
    return merge.facts;
  };
  assert.equal((await factsOf()).beside, 0);
  made.change(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline)
    VALUES ('other', ?1, 'command', 0, ?2, ?2, ?2, ?3)`, identity(), Date.now(), Date.now() + 60 * MINUTE);
  assert.equal((await factsOf()).beside, 1);
  made.change("DELETE FROM work WHERE place = 'other'");
  await outer.leave();
});

test('the time to stop what a killed command has left is of no other work, whatever the stock', async (t) => {
  for (const places of [1, 2]) {
    await t.test(`a stock of ${places}`, async (t) => {
      const made = machine(t, { heavy: { places } });
      ok(await made.heavy('true')); // makes the file
      // Its group is there until the 20th SIGKILL.
      const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
      stopAtEnd(t, () => void child.kill('SIGKILL'));
      await until('its group', () => groupLives(child.pid));
      slowToDie(t, 20, { isSlow: (target) => Math.abs(target) === child.pid });
      made.change(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline, groups)
        VALUES ('killed', ?1, 'command', 0, ?2, ?2, ?2, ?3, ?4)`,
      JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' }), Date.now(), Date.now() + 60 * MINUTE, JSON.stringify([groupOf(child.pid)]));
      const place = await takePlace(made.state, { kind: 'command' });
      const { held } = place.facts;
      await place.leave();
      assert.ok(held.other > 100 && !(held.place > 50), JSON.stringify(held));
    });
  }
});

test('a registry that cannot be written changes neither the turn nor the code, and one line says so', async (t) => {
  const made = machine(t);
  writeFileSync(join(made.state, 'registry.db'), 'not a database, and long enough to be read as the header of one'.repeat(20));
  made.hold('a');
  const a = made.heavy(...made.work('a'));
  await made.began('a');
  const b = made.heavy('sh', '-c', 'exit 4');
  await made.says(b, HUMAN);
  made.free('a');
  ok(await a);
  const { code, stderr } = await b;
  assert.equal(code, 4);
  assert.equal(stderr, `${HUMAN}warning: jorch has not recorded this command: file is not a database\n`);
});

test('heavy.db that cannot be opened: the command goes without a turn, one line says so, and nothing is left of it', async (t) => {
  const cases = { 'a folder': (file) => mkdirSync(file), 'another file': (file) => writeFileSync(file, 'x'.repeat(5000)) };
  for (const [name, spoil] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = machine(t);
      spoil(join(made.state, 'heavy.db'));
      const script = `setsid sh -c '${CHILD}' sh "$1" & while [ ! -e "$1/log" ]; do sleep 0.02; done; exit 5`;
      const { code, stderr } = await made.heavy('sh', '-c', script, 'sh', made.root);
      assert.equal(code, 5);
      assert.match(stderr, /^warning: [^\n]*heavy\.db cannot be used: [^\n]+: this goes without a turn\n$/);
      assert.ok(!isLiving(await made.began('child')));
      assert.deepEqual(events(made).map(({ act }) => act), ['heavy', 'heavy-ended']);
    });
  }
});

test('heavy.db kept locked: tried again, for 30 seconds, then the command goes without a turn', async (t) => {
  const made = machine(t);
  ok(await made.heavy('true'));
  const late = delays(made.root);
  const db = new DatabaseSync(join(made.state, 'heavy.db'));
  t.after(() => db.close());
  const start = async (name) => {
    db.exec('BEGIN IMMEDIATE');
    const running = made.heavy(...made.work(name), late.env);
    await until('its first try', () => late.asked().includes(30_000));
    return [running];
  };
  const [patient] = await start('a');
  await pause(1200); // it has tried again since, unless the machine is slow: the end is the same
  assert.deepEqual(made.names(), []);
  db.exec('COMMIT');
  assert.equal(ok(await patient).stderr, '', 'only busy for a moment: its turn has come');
  rmSync(made.at('delays'));
  const [ended] = await start('c');
  ended.child.kill('SIGTERM');
  assert.equal((await ends(ended, 'its end, while the file is still locked')).code, 143);
  db.exec('COMMIT');
  rmSync(made.at('delays'));
  const [gone] = await start('b');
  late.pass(30_000);
  const { stderr } = ok(await gone);
  assert.match(stderr, /^warning: [^\n]*heavy\.db cannot be used: another process has kept it locked for 30 seconds: this goes without a turn\n$/);
  db.exec('COMMIT');
  assert.deepEqual(made.names(), ['begin a', 'end a', 'begin b', 'end b']);
});

test('the status shows what works and what waits, in the order in which it goes', async (t) => {
  const made = programs(t, 2);
  const status = async (...args) =>
    ok(await run(process.execPath, [CLI, 'status', ...args], { env: { JORCH_STATE_DIR: made.state, JORCH_ADAPTERS: FAKE } })).stdout;
  assert.equal(await status(), 'no session is open\n');
  assert.deepEqual(JSON.parse(await status('--json')).heavy, { used: 0, total: 2, works: [] });
  made.hold('a');
  const long = `it's\n${'x'.repeat(80)}`;
  const a = made.heavy(...made.work('a'), long, { JORCH_SESSION: 'S4' });
  await made.began('a');
  const b = made.heavy(...made.work('b'));
  await made.says(b, PROGRAM);
  const seen = JSON.parse(await status('--json')).heavy;
  const [first, second] = made.rows();
  const cut = `sh -c ${made.work('a')[2]}`.slice(0, 5);
  assert.deepEqual([seen.used, seen.total], [1, 2]);
  const { command, ...work } = seen.works[0];
  assert.deepEqual(work, { session: 'S4', kind: 'command', state: 'works', since: first.at });
  assert.ok(command.startsWith(cut) && command.endsWith('...') && !command.includes('\n'));
  assert.equal(command.length, 60);
  assert.deepEqual([seen.works[1].session, seen.works[1].state, seen.works[1].since], [null, 'program', second.since]);
  const time = (at) => new Date(at).toISOString();
  const shown = `heavy works: 1 of 2, at work the command of S4 ${JSON.stringify(command)} since ${time(first.at)}, waiting \
the command of the human ${JSON.stringify(seen.works[1].command)} since ${time(second.since)}, for another program at work on this machine (heavy.busy)`;
  assert.deepEqual((await status()).split('\n').filter((line) => line.startsWith('heavy')), [shown]);
  // Killed, or silent for 30 seconds: it is said, and the silent one goes last.
  for (const one of [a, b]) one.child.kill('SIGKILL');
  for (const one of [a, b]) await exited(one);
  const rest = 'INSERT INTO work (place, process, session, kind, command, inside, since, seen) VALUES (?, ?, ?, ?, ?, 0, ?, ?)';
  const now = Date.now();
  const add = (place, session, kind, seenAt) => made.change(rest, place, identity(), session, kind, null, now, seenAt);
  add('one', 'S1', 'merge', now - 31_000);
  add('two', 'S2', 'check', now + 60_000);
  add('three', 'S3', 'merge', now + 60_000);
  assert.deepEqual(JSON.parse(await status('--json')).heavy.works.map(({ session, kind, state }) => [session, kind, state]),
    [['S4', 'command', 'killed'], ['S3', 'merge', 'waits'], ['S2', 'check', 'waits'], ['S1', 'merge', 'stopped']]);
  writeFileSync(join(made.state, 'heavy.db'), 'x'.repeat(5000));
  const broken = JSON.parse(await status('--json'));
  assert.equal(broken.heavy, null);
  assert.match(broken.problems.join(), /^the heavy works cannot be shown, .*heavy\.db: /);
});

test('the status shows a command whole up to 60 characters, and a merge inside a heavy command as a part of it', async (t) => {
  const made = machine(t);
  ok(await made.heavy('true')); // makes the file
  const now = Date.now();
  const add = (place, kind, command, inside) => made.change(`INSERT INTO work (place, process, kind, command, inside, since, seen, at, deadline)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6, ?6 + 3600000)`, place, identity(), kind, command, inside, now);
  add('whole', 'command', 'x'.repeat(60), 0);
  add('cut', 'command', 'y'.repeat(61), 0);
  add('part', 'merge', null, 1);
  const one = { session: null, kind: 'command', state: 'works', since: now };
  const works = [{ ...one, command: 'x'.repeat(60) }, { ...one, command: `${'y'.repeat(57)}...` }];
  assert.deepEqual(heavyState(made.state), { used: 2, total: 1, works });
  // It has had a yes for the other program, but waits for these again.
  made.change(`INSERT INTO work (place, process, kind, inside, since, seen, yes) VALUES ('late', ?, 'check', 0, ?2, ?2, ?2)`, identity(), now);
  assert.equal(heavyState(made.state).works[2].state, 'waits');
  made.change('DELETE FROM work WHERE at IS NOT NULL');
  assert.equal(heavyState(made.state).works[0].state, 'program');
});

// ---- With `heavy.free`: a work goes beside another one only with enough memory free ----

const KB = 1024 ** 2; // one GB, in the unit of /proc/meminfo

// A machine that asks 8 GB free, with its own memory: `available(kB)` writes what the machine has, `env` names it for a process.
function memoried(t, places = 4, more = {}) {
  const made = machine(t, { heavy: { places, free: '8G', ...more } });
  const [meminfo, slices] = [made.at('meminfo'), made.at('slices')];
  const available = (kB) => writeFileSync(meminfo, `MemTotal: ${64 * KB} kB\nMemFree: 1 kB\nMemAvailable:    ${kB} kB\n`);
  available(32 * KB);
  return Object.assign(made, {
    meminfo, slices, available, env: { JORCH_MEMINFO: meminfo, JORCH_SLICES: slices },
    // The works at work have begun that long ago.
    begunAgo: (ms) => made.change('UPDATE work SET at = ? WHERE at IS NOT NULL', Date.now() - ms),
  });
}
const SHORT = (free, asked = '8.0') =>
  `waiting for memory: ${free} GB free, ${asked} GB asked, and none starts within 20 seconds of another\n`;

// The same variables for what this process does itself.
function here(t, env) {
  for (const [name, value] of Object.entries(env)) {
    const former = process.env[name];
    t.after(() => (former === undefined ? delete process.env[name] : (process.env[name] = former)));
    process.env[name] = value;
  }
}

test('with heavy.free, the first place never waits, and another one waits until that much is free, and says so once', async (t) => {
  const made = memoried(t);
  made.available(1);
  made.hold('a');
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  made.begunAgo(MINUTE);
  made.available(8 * KB - 1);
  const b = made.heavy(...made.work('b'), made.env);
  await made.says(b, SHORT('7.9'));
  made.available(2 * KB);
  await looksAgain(made, b);
  assert.deepEqual(made.names(), ['begin a']);
  made.available(8 * KB);
  await made.began('b');
  assert.equal(b.said, SHORT('7.9'));
  made.free('a');
  ok(await a);
  ok(await b);
});

test('what is asked is rounded up and what is free down', async (t) => {
  const made = memoried(t, 2, { free: '8100M' });
  made.hold('a');
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  made.available(Math.floor(1.96 * KB));
  const b = made.heavy('true', made.env);
  await made.says(b, SHORT('1.9'));
  made.free('a');
  ok(await a);
  ok(await b);
});

test('a work that waits for memory is passed by none behind it, and after a work has begun the next one waits for it to age', async (t) => {
  const made = memoried(t);
  for (const name of ['a', 'b', 'c']) made.hold(name);
  const a = made.heavy(...made.work('a'), { ...made.env, JORCH_SESSION: 'S4' });
  await made.began('a');
  const b = made.heavy(...made.work('b'), made.env);
  await made.says(b, SHORT('32.0')); // enough is free, but the first one has just begun
  const c = made.heavy(...made.work('c'), made.env);
  await made.says(c, HUMAN);
  made.begunAgo(MINUTE);
  await made.began('b');
  await made.says(c, SHORT('32.0'));
  assert.deepEqual(made.names(), ['begin a', 'begin b']);
  made.begunAgo(MINUTE);
  await made.began('c');
  for (const name of ['a', 'b', 'c']) made.free(name);
  for (const one of [a, b, c]) ok(await one);
  assert.equal(b.said, SHORT('32.0'));
  assert.equal(c.said, HUMAN + SHORT('32.0'));
});

test('memory that is gone while heavy.busy is asked: looked at again as the place is taken, the work waits', async (t) => {
  const made = memoried(t, 2);
  writeFileSync(join(made.state, 'config.json'), JSON.stringify({ heavy: {
    places: 2, free: '8G', busy: ['sh', '-c', 'echo "MemAvailable: 1048576 kB" > "$1"', 'sh', made.meminfo],
  } }));
  made.hold('a');
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  made.begunAgo(MINUTE);
  const b = made.heavy(...made.work('b'), made.env);
  await made.says(b, SHORT('1.0'));
  assert.deepEqual(made.names(), ['begin a']);
  made.available(32 * KB);
  await made.began('b');
  made.free('a');
  ok(await a);
  ok(await b);
});

test('with heavy.free, who goes: nobody passes a waiter that could have a place; a merge first; the silent are passed', async (t) => {
  const cases = [
    [[[AT_WORK, 'command', 'S1']], 'command', null],
    [[[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S2']], 'command', 'the merge of S2'],
    [[[AT_WORK, 'command', 'S1'], [WAITS, 'command', 'S2']], 'command', 'the command of S2'],
    [[[WAITS, 'command', 'S2']], 'command', 'the command of S2'],
    [[[AT_WORK, 'command', 'S1'], [WAITS, 'command', 'S2']], 'merge', null],
    [[[AT_WORK, 'command', 'S1'], [WAITS, 'command', 'S2', 'silent']], 'command', null],
    [[[AT_WORK, 'merge', 'S1'], [WAITS, 'merge', 'S2']], 'command', null],
    [[[AT_WORK, 'command', 'S1'], [WAITS, 'merge', 'S1', 'inside']], 'command', null],
  ];
  await Promise.all(cases.map(async ([others, kind, behind], index) => {
    const made = memoried(t);
    ok(await made.heavy('true', made.env)); // makes the file
    const now = Date.now();
    for (const [rank, [works, other, session, more]] of others.entries()) {
      made.change(`INSERT INTO work (place, process, session, kind, inside, since, seen, at, deadline) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `${rank}`, identity(), session, other, Number(more === 'inside'), now, more === 'silent' ? now - 31_000 : now + 3_600_000,
        works ? now - 61_000 : null, works ? now + 3_600_000 : null);
    }
    const running = takes(t, made, kind, made.env);
    if (behind) {
      await until(`case ${index} waits`, () => running.said !== '');
      made.change('DELETE FROM work WHERE process = ?', identity());
    }
    assert.equal(ok(await ends(running, `the end of case ${index}`)).stderr, behind ? `waiting for ${behind}\n` : '', `case ${index}`);
  }));
});

test('the status says who waits for memory, at the exact moment: 20 seconds after a start, and as much free as asked', async (t) => {
  const made = memoried(t, 4, { busy: ['true'] });
  here(t, made.env);
  ok(await made.heavy('true')); // makes the file
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const dead = JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' });
  // Each work: its kind, when it began, null while it waits, then what differs from a living one that stands by itself.
  const states = (...works) => {
    made.change('DELETE FROM work');
    for (const [rank, [kind, ago, { inside = 0, process = identity(), yes = null } = {}]] of works.entries()) {
      made.change(`INSERT INTO work (place, process, kind, inside, since, seen, at, deadline, yes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `${rank}`, process, kind, inside, now, now, ago === null ? null : now - ago, ago === null ? null : now + 3_600_000, yes);
    }
    return heavyState(made.state).works.map(({ state }) => state);
  };
  const [old, waits] = [['command', MINUTE], ['command', null]];
  assert.deepEqual(states(['command', 19_999], waits), ['works', 'memory']);
  assert.deepEqual(states(['command', 20_000], waits), ['works', 'waits']);
  assert.deepEqual(states(old, ['command', 0], waits), ['works', 'works', 'memory'], 'the last one that began counts');
  made.available(8 * KB - 1);
  assert.deepEqual(states(old, waits, waits), ['works', 'memory', 'waits'], 'the one behind waits for the one ahead');
  assert.deepEqual(states(old, ['command', null, { yes: 1 }]), ['works', 'memory'], 'before the other program');
  assert.deepEqual(states(waits), ['waits'], 'the first place');
  assert.deepEqual(states(['merge', MINUTE, { inside: 1 }], waits), ['waits'], 'the first place, beside a merge in a command');
  assert.deepEqual(states(['command', MINUTE, { process: dead }], waits), ['killed', 'waits'], 'what is killed is stopped first');
  made.available(8 * KB);
  assert.deepEqual(states(old, waits), ['works', 'waits']);
  assert.deepEqual(states(old, ['merge', 0, { inside: 1 }], waits), ['works', 'memory'], 'a merge in a command has begun too');
  assert.deepEqual(states(old, old, old, ['command', null, { yes: 1 }]), ['works', 'works', 'works', 'program']);
  made.available(1);
  assert.deepEqual(states(old, old, old, old, waits), ['works', 'works', 'works', 'works', 'waits'], 'no place: not the memory');
  states(old, waits);
  assert.ok(heavyLine(heavyState(made.state)).endsWith(`, waiting the command of the human since ${new Date(now).toISOString()}, for memory`));
});

test('free memory that cannot be read: the work goes as without heavy.free, and one line says so', async (t) => {
  const made = memoried(t);
  rmSync(made.meminfo);
  made.hold('a');
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  const b = made.heavy(...made.work('b'), made.env);
  await made.began('b'); // at once: the first one has just begun
  made.free('a');
  ok(await a);
  assert.match(ok(await b).stderr,
    /^warning: the free memory cannot be read, and heavy\.free is left out: ENOENT[^\n]*meminfo[^\n]*\n$/);
});

test('a slice at its limit holds a work back, whatever the machine has', async (t) => {
  const made = memoried(t);
  const registry = openRegistry({ dir: made.state });
  const slice = join(made.slices, `app-jorch-${registry.id}.slice`);
  registry.close();
  mkdirSync(slice, { recursive: true });
  const used = (bytes) => writeFileSync(join(slice, 'memory.current'), `${bytes}\n`);
  writeFileSync(join(slice, 'memory.max'), `${20 * 1024 ** 3}\n`);
  writeFileSync(join(slice, 'memory.stat'), 'anon 5\ninactive_file 0\n');
  used(15 * 1024 ** 3);
  made.hold('a');
  const a = made.heavy(...made.work('a'), made.env);
  await made.began('a');
  made.begunAgo(MINUTE);
  const b = made.heavy('true', made.env);
  await made.says(b, SHORT('5.0'));
  used(12 * 1024 ** 3);
  ok(await b);
  made.free('a');
  ok(await a);
});

test('what is free: the smaller of what the machine has and what the slice of the registry leaves; else it cannot be told', (t) => {
  const made = memoried(t);
  const G = 1024 ** 3;
  const free = () => freeMemory(made.state, made.env);
  made.available(10 * KB);
  assert.equal(free(), 10 * G, 'no registry');
  writeFileSync(join(made.state, 'registry.db'), '');
  assert.equal(free(), 10 * G, 'one that is just being made');
  const registry = openRegistry({ dir: made.state });
  const slice = join(made.slices, `app-jorch-${registry.id}.slice`);
  registry.close();
  assert.equal(free(), 10 * G, 'no slice at work');
  mkdirSync(slice, { recursive: true });
  assert.equal(free(), 10 * G, 'no controller of memory');
  const write = (name, text) => writeFileSync(join(slice, name), text);
  const files = (max, current, idle) => {
    write('memory.max', `${max}\n`);
    write('memory.current', `${current}\n`);
    write('memory.stat', `active_file 7\ninactive_file ${idle}\ninactive_anon 9\n`);
  };
  files('max', 9 * G, 0);
  assert.equal(free(), 10 * G, 'no limit');
  files(12 * G, 9 * G, 2 * G);
  assert.equal(free(), 5 * G, 'what is left, its idle cache counted');
  files(64 * G, G, 0);
  assert.equal(free(), 10 * G, 'the machine has less, as with a program that has left the slice');
  files(8 * G, 9 * G, 0);
  assert.equal(free(), 0, 'over a limit that was lowered');
  for (const [name, text] of [['memory.max', 'lots'], ['memory.current', 'odd'], ['memory.stat', 'anon 5'], ['memory.current', null],
    ['memory.stat', null], ['memory.max', null]]) {
    files(12 * G, 9 * G, 0);
    rmSync(join(slice, name));
    if (text !== null) write(name, `${text}\n`);
    else if (name === 'memory.max') mkdirSync(join(slice, name)); // there, and not to be read
    assert.throws(free, new RegExp(name === 'memory.max' && text === null ? 'EISDIR' : name), `${name} ${text}`);
    rmSync(join(slice, name), { recursive: true, force: true });
  }
  files(12 * G, 9 * G, 0);
  writeFileSync(made.meminfo, 'MemTotal: 5 kB\n');
  assert.throws(free, /meminfo does not hold/);
  made.available(10 * KB);
  writeFileSync(join(made.state, 'registry.db'), 'x'.repeat(5000));
  assert.equal(free(), 3 * G, 'the id, once read, is kept');
  const other = memoried(t);
  writeFileSync(join(other.state, 'registry.db'), 'x'.repeat(5000));
  assert.throws(() => freeMemory(other.state, other.env), /not a database/);
});

test('without a variable, the memory is read in /proc/meminfo and in the slice of the user', (t) => {
  const made = memoried(t);
  const registry = openRegistry({ dir: made.state });
  const { id } = registry;
  registry.close();
  const { readFileSync: read } = fs;
  const asked = [];
  fs.readFileSync = (file, ...rest) => (asked.push(file), file === '/proc/meminfo' ? 'MemAvailable: 7 kB\n' : read(file, ...rest));
  syncBuiltinESMExports();
  t.after(() => {
    fs.readFileSync = read;
    syncBuiltinESMExports();
  });
  assert.equal(freeMemory(made.state, {}), 7 * 1024);
  const root = '/sys/fs/cgroup/user.slice/user-1234.slice/user@1234.service/app.slice/app-jorch.slice';
  assert.equal(slicesOf(1234), root);
  assert.deepEqual(asked, ['/proc/meminfo', `${slicesOf(process.getuid())}/app-jorch-${id}.slice/memory.max`]);
});

// ---- Heavy works give way: nice 19 ----
// A process cannot come back from nice 19, and these tests may be played at it: what keeps its priority is compared with this process.

const MINE = os.getPriority();
const nicesOf = (group) => [...new Set(groupNices(group))];
const allYield = (group) => until(`all of group ${group} at nice 19`, () => `${nicesOf(group)}` === '19');

// A folder with a false `renice`, a shell script.
function renice(made, script) {
  const bin = made.at('bin');
  mkdirSync(bin, { recursive: true });
  rmSync(join(bin, 'renice'), { force: true });
  if (script !== null) writeFileSync(join(bin, 'renice'), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
  return bin;
}

test('a command plays at nice 19 from its start, its jorch-heavy waits at its own priority', async (t) => {
  const made = machine(t);
  // This one does nothing: the command must be born at 19, not moved there once it runs.
  const env = { PATH: `${renice(made, `echo "$*" >> '${made.at('reniced')}'`)}:${process.env.PATH}` };
  made.hold('a');
  made.hold('b');
  const a = made.heavy(...made.work('a'), env);
  const first = await made.began('a');
  assert.deepEqual(nicesOf(first), [19]);
  const b = made.heavy(...made.work('b'), env);
  await made.waiting(1);
  assert.equal(niceOf(b.child.pid), MINE);
  made.free('a');
  assert.deepEqual(nicesOf(await made.began('b')), [19]);
  made.free('b');
  ok(await a);
  ok(await b);
  assert.equal(existsSync(made.at('reniced')), false);
});

for (const [table, kind] of [['task', 'check'], ['integration', 'merge']]) {
  test(`what a ${kind} runs plays at nice 19, and its own process keeps its priority, while it waits and after`, async (t) => {
    const made = machine(t);
    const registry = openRegistry({ dir: made.state });
    t.after(() => registry.close());
    made.hold('a');
    made.hold(kind);
    const a = made.heavy(...made.work('a'));
    await made.began('a');
    const [command, ...args] = made.work(kind);
    const played = inTurn(registry, table, 'S2', () => false, () => null,
      () => execute([command, ...args], made.root, process.env, MINUTE, () => {}));
    await made.waiting(1);
    assert.equal(os.getPriority(), MINE);
    made.free('a');
    await allYield(await made.began(kind));
    assert.equal(os.getPriority(), MINE);
    made.free(kind);
    assert.equal((await played).code, 0);
    assert.equal(os.getPriority(), MINE);
    ok(await a);
  });
}

test('a work that goes without a turn gives way all the same', async (t) => {
  const made = machine(t);
  mkdirSync(join(made.state, 'heavy.db'));
  made.hold('a');
  made.hold('b');
  const a = made.heavy(...made.work('a'));
  assert.deepEqual(nicesOf(await made.began('a')), [19]);
  t.mock.method(process.stderr, 'write', () => true);
  const place = await takePlace(made.state, { kind: 'check', session: 'S2' });
  const [command, ...args] = made.work('b');
  const played = execute([command, ...args], made.root, process.env, MINUTE, () => {});
  await allYield(await made.began('b'));
  made.free('a');
  made.free('b');
  await played;
  await place.leave();
  ok(await a);
});

// A group of its own with a child and a thread, all started before it is given to a place. `getPriority` says 0, so that the group is
// moved even where these tests play at nice 19. Returns { place, group, said }.
async function moved(t, made, { PATH = process.env.PATH, over = false } = {}) {
  const script = `const { spawn } = require('node:child_process'); const { Worker } = require('node:worker_threads');
new Worker('setInterval(() => {}, 1000)', { eval: true }).once('online', () => {
  spawn('sleep', ['60'], { stdio: 'ignore' }).once('spawn', () => process.stdout.write('ready'));
});`;
  const child = spawn(process.execPath, over ? ['-e', ''] : ['-e', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  stopAtEnd(t, () => stopGroup(groupOf(child.pid)));
  const group = groupOf(child.pid);
  await new Promise((resolve) => (over ? child.once('exit', resolve) : child.stdout.once('data', resolve)));
  const former = { PATH: process.env.PATH, getPriority: os.getPriority };
  const said = [];
  const write = t.mock.method(process.stderr, 'write', (text) => (said.push(text), true));
  const place = await takePlace(made.state, { kind: 'check', session: 'S2' });
  Object.assign(process.env, { PATH });
  os.getPriority = () => 0;
  syncBuiltinESMExports();
  try {
    place.started(group);
  } finally {
    Object.assign(process.env, { PATH: former.PATH });
    os.getPriority = former.getPriority;
    syncBuiltinESMExports();
    write.mock.restore();
  }
  return { place, pid: child.pid, said };
}

test('all that a command has already started gives way with it, its threads too', async (t) => {
  const made = machine(t);
  const { place, pid, said } = await moved(t, made);
  assert.ok(groupNices(pid).length > 3, `${groupNices(pid)}`);
  assert.deepEqual([nicesOf(pid), said], [[19], []]);
  await place.leave();
});

const LEFT = (why) => `warning: renice has not worked (${why}): what a command has started at once may keep its priority\n`;
for (const [what, script, why] of [
  ['missing', null, 'ENOENT'],
  ['failing', 'exit 1', 'exit code 1'],
  ['ended by a signal', 'kill -9 $$', 'SIGKILL'],
  ['hung, deaf to a polite signal', "trap '' TERM; exec /bin/sleep 60", 'ETIMEDOUT'],
]) {
  test(`a renice that is ${what}: the command itself gives way, and one line says what may not`, async (t) => {
    const made = machine(t);
    const began = Date.now();
    const { place, pid, said } = await moved(t, made, { PATH: renice(made, script) });
    assert.ok(Date.now() - began < 20_000);
    assert.equal(niceOf(pid), 19);
    assert.deepEqual(said, [LEFT(why)]);
    await place.leave();
  });
}

test('the whole group is given to renice by its leader, and what it says it has done is not done again', async (t) => {
  const made = machine(t);
  const PATH = renice(made, `echo "$*" > '${made.at('reniced')}'`); // it moves nothing
  const { place, pid, said } = await moved(t, made, { PATH });
  assert.deepEqual([readFileSync(made.at('reniced'), 'utf8'), niceOf(pid), said], [`-n 19 -g ${pid}\n`, MINE, []]);
  await place.leave();
});

test('a command that is over before it could give way is no warning', async (t) => {
  const made = machine(t);
  const { place, said } = await moved(t, made, { PATH: renice(made, 'exit 2'), over: true });
  assert.deepEqual(said, []);
  await place.leave();
});

test('a priority that the system refuses to set is said, and the work goes on', async (t) => {
  const made = machine(t);
  const { setPriority } = os;
  stopAtEnd(t, () => {
    os.setPriority = setPriority;
    syncBuiltinESMExports();
  });
  os.setPriority = () => {
    throw new Error('not permitted');
  };
  syncBuiltinESMExports();
  const { place, said } = await moved(t, made, { PATH: renice(made, 'exit 1') });
  assert.deepEqual(said, ['warning: a command keeps its priority: not permitted\n']);
  await place.leave();
  // And in jorch-heavy, which sets its own.
  const refused = `data:text/javascript,import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
os.setPriority = () => { throw new Error('not permitted'); }; syncBuiltinESMExports();`;
  const env = { NODE_OPTIONS: `--import=${encodeURI(refused.replaceAll('\n', ' ')).replaceAll(' ', '%20')}` };
  const { code, stdout, stderr } = await made.heavy('sh', '-c', 'echo ran; exit 4', env);
  assert.deepEqual([code, stdout], [4, 'ran\n']);
  assert.match(stderr, /^warning: this command keeps its priority: not permitted$/m);
});
