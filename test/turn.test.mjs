// Criterion 6 of increment 5: a check and the merge of a run are played one at a time, and what a killed call has left is stopped
// before the next one begins. "Never two at work" is measured from inside the commands of the project.
import { PROJECT, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { INTEGRATION_DELAY } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { openRegistry } from '../src/registry.mjs';
import { ok, planText, startProject, testFile, until } from './helpers/e2e.mjs';

// Every command of the project writes when it begins and ends, in the state folder, three folders above the one it is given.
// It waits there while the file `hold-<its kind>` exists, though not for ever. The path is resolved first: it must stay true of
// a command whose checkout is gone.
const mark = (kind) => `L=$(cd "$JORCH_STATE_DIR/../../.." && pwd -P); echo "begin ${kind} $$" >> "$L/log"; n=0
while [ -e "$L/hold-${kind}" ] && [ $n -lt 1000 ]; do sleep 0.02; n=$((n+1)); done; sleep 0.05; echo "end ${kind} $$" >> "$L/log"`;
const work = (name) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name) });
const tests = `${mark('tests').replace(/; echo "end .*/, '')}; node --test --test-reporter=junit "$@"; code=$?
echo "end tests $$" >> "$L/log"; exit $code`;

// The runs S2, S3... of the plans `a`, `b`..., each with its task started.
async function runs(t, names) {
  const plans = names.map((name) => [`${name}.md`, planText(name, { criterion: ['sh', '-c', mark('criterion')] })]);
  const project = await startProject(t, {
    ...Object.fromEntries(plans),
    'jorch.json': JSON.stringify({
      ...PROJECT, prepare: ['sh', '-c', mark('prepare')], test: { ...PROJECT.test, command: ['sh', '-c', tests, 'sh'] },
    }),
  });
  for (const name of names) await project.go(`${name}.md`);
  for (const name of names) ok(await project.O.jorch('launch', name));
  const registry = openRegistry({ dir: project.state });
  t.after(() => registry.close());
  const at = (name) => join(project.state, name);
  const call = (address, ...args) => project.as({ JORCH_SESSION: address, JORCH_ATTEMPT: '1' })(...args);
  const addresses = names.map((_, index) => `S${index + 2}`);
  for (const address of addresses) ok(await call(address, 'task', 'start'));
  const made = {
    ...{ ...project, registry, at, call, addresses },
    log: () => (existsSync(at('log')) ? readFileSync(at('log'), 'utf8').trim().split('\n') : []),
    began: (kind, count = 1) =>
      until(`${count} ${kind} at work`, () => made.log().filter((line) => line.startsWith(`begin ${kind} `)).length >= count),
    hold: (kind) => writeFileSync(at(`hold-${kind}`), ''),
    free: (kind) => rmSync(at(`hold-${kind}`)),
    check: (address) => call(address, 'task', 'check'),
    merge: (address) => call(address, 'integrate', '--review', project.out('review.md', address)),
    integrations: () => registry.all('SELECT session, state, expected, "merge", deadline FROM integration ORDER BY id'),
    // Committed, checked green and reviewed.
    async done(address, files = work(address)) {
      const head = project.commit(files, address);
      ok(await made.check(address));
      project.review(head, address);
      return head;
    },
    // What the call says while it waits.
    waits(running) {
      let said = '';
      running.child.stderr.on('data', (text) => (said += text));
      return until('the wait', () => /waiting for the /.test(said));
    },
    // The check of another run holds the turn, in the registry only: its process is the one of this test.
    holds: (address, deadline = Date.now() + 40 * 60_000) =>
      seed(registry, (tx) => {
        const sql = 'UPDATE task SET holder = ?, deadline = ? WHERE run = (SELECT id FROM run WHERE session = ?)';
        tx.run(sql, deadline ? identity() : null, deadline, address);
      }),
  };
  return made;
}

// One command at a time: each one that begins ends before the next one does.
const oneByOne = (log) => {
  for (let index = 0; index < log.length; index += 2) {
    assert.equal(log[index + 1], log[index].replace(/^begin/, 'end'), log.join('\n'));
  }
};

test('three runs that check and merge at once: never two commands at work, each merge on the one before', async (t) => {
  const made = await runs(t, ['a', 'b', 'c']);
  await Promise.all(made.addresses.map(async (address) => {
    await made.done(address);
    ok(await made.merge(address));
  }));
  oneByOne(made.log());
  const rows = made.integrations();
  assert.deepEqual(rows.map((row) => row.state), ['integrated', 'integrated', 'integrated']);
  assert.deepEqual(rows.slice(1).map((row) => row.expected), rows.slice(0, 2).map((row) => row.merge));
  assert.equal(made.merges(), 3);
});

test('one session that merges and checks at once does one after the other', async (t) => {
  const made = await runs(t, ['a']);
  await made.done('S2');
  made.hold('tests');
  const merged = made.merge('S2');
  await made.began('tests');
  made.commit({ 'src/more.mjs': '' });
  const checked = made.check('S2');
  await made.waits(checked);
  made.free('tests');
  ok(await merged);
  assert.match(ok(await checked).stderr, /^waiting for the merge of S2\n$/);
  oneByOne(made.log());

  // And the other way round: the merge waits for the check, then judges the head and the review of after the wait.
  const head = made.commit(work('last'));
  made.hold('criterion');
  const last = made.check('S2');
  await made.began('criterion', 3);
  const second = made.merge('S2');
  await made.waits(second);
  made.review(head);
  made.free('criterion');
  ok(await last);
  assert.match(ok(await second).stderr, /^waiting for the check of S2\n$/);
  assert.equal(made.merges(), 2);
  oneByOne(made.log());
});

test('the one that waits holds nothing: killed, it leaves nothing; a go withdrawn meanwhile is refused', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  made.commit(work('S2'));
  made.hold('criterion');
  const checked = made.check('S2');
  await made.began('criterion', 2);
  const killed = made.merge('S3');
  await made.waits(killed);
  assert.equal(readdirSync(made.at('checkouts')).length, 1);
  killed.child.kill('SIGKILL');
  await killed;
  assert.deepEqual(made.integrations(), []);
  const waiting = made.merge('S3');
  await made.waits(waiting);
  ok(await made.H('gate', 'withdraw', 'b'));
  made.free('criterion');
  ok(await checked);
  const result = await waiting;
  assert.equal(result.code, 3, result.stderr);
  assert.match(result.stderr, /\nrefused: no-go: /);
  assert.deepEqual([made.merges(), made.integrations().map((row) => row.state)], [0, ['refused']]);
});

test('the deadline is for the work: after a wait of 40 minutes, the whole of it is there', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  made.holds('S2');
  made.hold('tests');
  const merged = made.merge('S3');
  await made.waits(merged);
  const over = Date.now();
  made.holds('S2', 0);
  await made.began('tests');
  assert.ok(made.integrations()[0].deadline >= over + INTEGRATION_DELAY);
  made.free('tests');
  ok(await merged);
});

test('the holder killed: its command is stopped and seen gone, then the next one begins, within 5 seconds', async (t) => {
  const made = await runs(t, ['a', 'b']);
  made.commit(work('S2'), 'S2');
  made.commit(work('S3'), 'S3');
  made.hold('criterion');
  const first = made.check('S2');
  await made.began('criterion');
  const [, , leader] = made.log().at(-1).split(' ');
  const second = made.check('S3');
  await made.waits(second);
  const killedAt = performance.now(); // the monotonic clock: the wall one can be set forward meanwhile, by 3 seconds on WSL2
  first.child.kill('SIGKILL');
  await made.began('criterion', 2);
  assert.ok(performance.now() - killedAt < 5000);
  assert.throws(() => process.kill(-Number(leader), 0), { code: 'ESRCH' });
  made.free('criterion');
  ok(await second);
  assert.equal(made.log().filter((line) => line.startsWith(`end criterion ${leader}`)).length, 0);
});

test('a merge that is refused before any test stops what a killed call has left too', async (t) => {
  const made = await runs(t, ['a', 'b']);
  made.commit(work('S2'), 'S2');
  made.hold('criterion');
  const first = made.check('S2');
  await made.began('criterion');
  const [, , leader] = made.log().at(-1).split(' ');
  first.child.kill('SIGKILL');
  await first;
  assert.doesNotThrow(() => process.kill(-Number(leader), 0), 'its command outlives the call');
  const result = await made.merge('S3');
  assert.equal(result.code, 3, result.stderr);
  assert.throws(() => process.kill(-Number(leader), 0), { code: 'ESRCH' });
  assert.equal(made.log().filter((line) => line.startsWith('begin tests ')).length, 0);
});

test('a turn lost between the look and the reservation is a wait again, and leaves nothing', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  // A git first in PATH: it stops the second time that the head of the worktree is asked, after the wait.
  const bin = join(made.root, 'bin');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const [asked, reached, taken] = ['asked', 'reached', 'taken'].map((name) => join(made.root, name));
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh
case "$*" in *symbolic-full-name*)
  echo >> '${asked}'
  if [ "$(wc -l < '${asked}')" = 2 ]; then touch '${reached}'; n=0
    while [ ! -e '${taken}' ] && [ $n -lt 1000 ]; do sleep 0.02; n=$((n+1)); done; fi;;
esac
exec '${real}' "$@"
`, { mode: 0o700 });
  const env = { JORCH_SESSION: 'S3', JORCH_ATTEMPT: '1' };
  const merged = made.as(env)('integrate', '--review', made.out('review.md', 'S3'), { PATH: `${bin}:${process.env.PATH}` });
  const said = made.waits(merged);
  await until('the reading of the head', () => existsSync(reached));
  made.holds('S2');
  writeFileSync(taken, '');
  await said;
  assert.deepEqual(made.integrations(), []);
  made.holds('S2', 0);
  ok(await merged);
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'integrate'").n, 1);
});
