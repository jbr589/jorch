// Criteria 6 and 14 of increment 5: the checks, the merges of runs and the commands of `jorch-heavy` share one turn, and what a killed
// call has left is stopped before the next one begins. "Never two at work" is measured from inside the commands of the project.
import { CLI, PROJECT, gitBehind, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { getPriority } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHECK_DELAY, INTEGRATION_DELAY } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { openRegistry } from '../src/registry.mjs';
import { ends, ok, planText, refused, startProject, testFile, until } from './helpers/e2e.mjs';
import { HEAVY, commands, delays, freeze, groupLives, isLiving, niceOf } from './helpers/heavy.mjs';

// Every command of the project writes when it begins and ends, in the state folder, three folders above the one it is given.
// It waits there while the file `hold-<its kind>` exists, though not for ever. The path is resolved first: it must stay true of
// a command whose checkout is gone.
const mark = (kind) => `L=$(cd "$JORCH_STATE_DIR/../../.." && pwd -P); echo "begin ${kind} $$" >> "$L/log"; n=0
while [ -e "$L/hold-${kind}" ] && [ $n -lt 1000 ]; do sleep 0.02; n=$((n+1)); done; sleep 0.05; echo "end ${kind} $$" >> "$L/log"`;
const work = (name) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name) });
const tests = `${mark('tests').replace(/; echo "end .*/, '')}; node --test --test-reporter=junit "$@"; code=$?
echo "end tests $$" >> "$L/log"; exit $code`;

// The runs S2, S3... of the plans `a`, `b`..., each with its task started. `criterion`: the script of all of them. `config`: the settings
// of the state folder.
async function runs(t, names, { criterion = mark('criterion'), config } = {}) {
  const plans = names.map((name) => [`${name}.md`, planText(name, { criterion: ['sh', '-c', criterion] })]);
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
  if (config) writeFileSync(join(project.state, 'config.json'), JSON.stringify(config));
  const { at, log, heavy, ...own } = commands(t, project.state, project.state);
  const call = (address, ...args) => project.as({ JORCH_SESSION: address, JORCH_ATTEMPT: '1' })(...args);
  const addresses = names.map((_, index) => `S${index + 2}`);
  for (const address of addresses) ok(await call(address, 'task', 'start'));
  const made = {
    ...{ ...project, ...own, registry, at, log, heavy, call, addresses },
    check: (address, env = {}) => call(address, 'task', 'check', env),
    merge: (address, env = {}) => call(address, 'integrate', '--review', project.out('review.md', address), env),
    // A `jorch` command of a session, inside a heavy one.
    inside: (address, args, env = {}) => heavy('env', '-u', 'NODE_OPTIONS', process.execPath, CLI, ...args,
      { JORCH_SESSION: address, JORCH_ATTEMPT: '1', JORCH_ADAPTERS: join(project.root, 'points.mjs'), ...env }),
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
    // The check of another run holds the turn: its process is the one of this test.
    holds: (address) => own.change(`INSERT INTO work (place, process, session, kind, inside, since, seen, at, deadline)
      VALUES (?1, ?2, ?1, 'check', 0, ?3, ?3, ?3, ?4)`, address, identity(), Date.now(), Date.now() + CHECK_DELAY),
    gives: (address) => own.change('DELETE FROM work WHERE place = ?', address),
    // Past its limit by that much.
    past: (ms) => own.change('UPDATE work SET deadline = ? WHERE at IS NOT NULL', Date.now() - ms),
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

test('the criterion of a check and the tests of a merge play at nice 19, and jorch keeps its own priority, as while it waits', async (t) => {
  const made = await runs(t, ['a']);
  const mine = getPriority(); // 19 already where these tests play as a heavy work
  ok(await made.heavy('true')); // makes the file
  const played = async (name, start) => {
    made.holds('S9');
    const running = start();
    await made.waits(running);
    assert.equal(niceOf(running.child.pid), mine);
    made.hold(name);
    made.gives('S9');
    const pid = await made.began(name);
    await until(`the ${name} at nice 19`, () => niceOf(pid) === 19);
    assert.equal(niceOf(running.child.pid), mine);
    made.free(name);
    ok(await running);
  };
  const head = made.commit(work('S2'), 'S2');
  await played('criterion', () => made.check('S2'));
  made.review(head, 'S2');
  await played('tests', () => made.merge('S2'));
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
  made.gives('S2');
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
  assert.ok(!groupLives(leader));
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
  assert.ok(groupLives(leader), 'its command outlives the call');
  const result = await made.merge('S3');
  assert.equal(result.code, 3, result.stderr);
  assert.ok(!groupLives(leader));
  assert.equal(made.log().filter((line) => line.startsWith('begin tests ')).length, 0);
});

test('the place is held before the reservation: one that comes in between waits, and never both go', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  made.commit(work('S2'), 'S2');
  // A git first in PATH: it stops the second time that the head of the worktree is asked, once the turn has come.
  const [asked, reached, free] = ['asked', 'reached', 'free'].map((name) => join(made.root, name));
  const env = gitBehind(t, `case "$*" in *symbolic-full-name*)
  echo >> '${asked}'
  if [ "$(wc -l < '${asked}')" = 2 ]; then touch '${reached}'; n=0
    while [ ! -e '${free}' ] && [ $n -lt 1000 ]; do sleep 0.02; n=$((n+1)); done; fi;;
esac`);
  const merged = made.merge('S3', env);
  await until('the reading of the head', () => existsSync(reached));
  const before = made.log().length;
  const checked = made.check('S2');
  await made.waits(checked);
  assert.deepEqual([made.integrations(), made.log().length], [[], before]);
  writeFileSync(free, '');
  ok(await merged);
  assert.equal(ok(await checked).stderr, 'waiting for the merge of S3\n');
  oneByOne(made.log());
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'integrate'").n, 1);
});

test('a check and a merge say in their own events how long they have waited, why, and the processor time used since', async (t) => {
  const made = await runs(t, ['a']);
  const stat = join(made.root, 'cpu.stat');
  writeFileSync(stat, 'usage_usec 5000000\n');
  ok(await made.heavy('true')); // `heavy.db` is there
  const env = { JORCH_CPU_STAT: stat };
  const details = (act) => made.registry.all('SELECT detail FROM event WHERE act = ? ORDER BY id', act).map(({ detail }) => JSON.parse(detail));
  // Both wait behind the check of another run, and the processor time grows once their command has begun.
  const waited = async (start, kind) => {
    writeFileSync(stat, 'usage_usec 5000000\n');
    writeFileSync(join(made.state, `hold-${kind}`), '');
    made.holds('S9');
    const running = start();
    await made.waits(running);
    made.gives('S9');
    await until(`the ${kind} at work`, () => made.log().at(-1)?.startsWith(`begin ${kind} `));
    writeFileSync(stat, 'usage_usec 8000000\n');
    rmSync(join(made.state, `hold-${kind}`));
    return running;
  };
  const isStart = ({ held, waited: time, beside, load, free }) =>
    assert.ok(held.place > 0 && held.place <= time && beside === 0 && load >= 0 && free > 0, JSON.stringify(held));
  const head = made.commit(work('S2'), 'S2');
  ok(await waited(() => made.check('S2', env), 'criterion'));
  isStart(details('task-check').at(-1));
  assert.deepEqual(details('task-checked').at(-1), { green: true, cpu: 3000 });
  ok(await made.check('S2', env)); // known already: it takes no turn, so it says nothing of one
  assert.equal(details('task-check').at(-1), null);
  made.review(head, 'S2');
  ok(await waited(() => made.merge('S2', env), 'tests'));
  isStart(details('integrate').at(-1));
  assert.deepEqual([...details('prepared'), ...details('integrated')].map(({ cpu }) => cpu), [0, 3000, 3000]);
});

test('a merge that is refused says its processor time beside its code', async (t) => {
  const made = await runs(t, ['a']);
  const stat = join(made.root, 'cpu.stat');
  writeFileSync(stat, 'usage_usec 5000000\n');
  made.review(made.commit(work('S2'), 'S2'), 'S2');
  refused(await made.merge('S2', { JORCH_CPU_STAT: stat }), 'not-checked');
  const { detail } = made.registry.get("SELECT detail FROM event WHERE act = 'integration-refused'");
  assert.deepEqual(JSON.parse(detail), { code: 'not-checked', cpu: 0 });
});

test('a refusal after the wait gives the place back, and records nothing', async (t) => {
  const made = await runs(t, ['a']);
  made.write({ 'src/loose.mjs': '' });
  refused(await made.check('S2'), 'dirty-worktree');
  assert.deepEqual(made.rows(), []);
});

// ---- With the commands of `jorch-heavy` ----

// What every command does first: it takes one of `places` locks, which its children keep, and says when none is left.
const locked = (places, folder) => {
  const fds = [7, 8, 9].slice(0, places);
  return `exec ${fds.map((fd) => `${fd}>>"${folder}/lock-${fd}"`).join(' ')}; ${fds.map((fd) => `flock -n ${fd}`).join(' || ')} \
|| echo "clash $$" >> "${folder}/log"`;
};

for (const places of [1, 2]) {
  test(`40 commands at once, each with two children, beside a check and a merge: never more than ${places} at work`, async (t) => {
    const lock = `L=$(cd "$JORCH_STATE_DIR/../../.." && pwd -P); ${locked(places, '$L')}`;
    const made = await runs(t, ['a', 'b'], { criterion: `${lock}; ${mark('criterion')}`, config: { heavy: { places } } });
    await made.done('S3');
    made.commit(work('S2'), 'S2');
    // One child in the background, which the end of the command does not wait for, and one in front.
    const script = `${locked(places, made.state)}; (echo "begin behind $$" >> "$0/log"; exec sleep 60) &
sh -c 'echo "begin front $$" >> "$0/log"; sleep 0.02' "$0"; echo "end own $$" >> "$0/log"`;
    const all = Array.from({ length: 40 }, () => made.heavy('sh', '-c', script, made.state));
    const beside = [made.check('S2'), made.merge('S3')];
    for (const one of [...all, ...beside]) ok(await ends(one, 'the end of all', 120));
    const count = (what) => made.log().filter((line) => line.startsWith(what)).length;
    assert.deepEqual(['clash', 'begin front', 'end own', 'begin criterion', 'begin tests'].map(count), [0, 40, 40, 2, 1], made.log().join('\n'));
    assert.ok(count('begin behind') > 0);
    assert.deepEqual([made.rows(), made.merges()], [[], 1]);
  });
}

test('the measure itself: two commands beside each other are seen as a clash', async (t) => {
  const made = await runs(t, []);
  writeFileSync(join(made.state, 'config.json'), '{ "heavy": { "places": 2 } }');
  made.hold('a');
  const [, , script, ...words] = made.work('a');
  const both = [1, 2].map(() => made.heavy('sh', '-c', `${locked(1, made.state)}; ${script}`, ...words));
  await made.began('a', 2);
  assert.equal(made.log().filter((line) => line.startsWith('clash')).length, 1);
  made.free('a');
  for (const one of both) ok(await one);
});

test('with a stock of 2, a check and a command are at work at the same moment, and a third work waits', async (t) => {
  const made = await runs(t, ['a', 'b'], { config: { heavy: { places: 2 } } });
  made.commit(work('S2'), 'S2');
  made.commit(work('S3'), 'S3');
  for (const name of ['criterion', 'x']) made.hold(name);
  const first = made.check('S2');
  await made.began('criterion');
  const second = made.heavy(...made.work('x'), { JORCH_SESSION: 'S3' });
  await made.began('x');
  const third = made.check('S3');
  await made.waits(third);
  assert.equal(made.log().filter((line) => line.startsWith('begin criterion')).length, 1);
  made.free('x');
  ok(await second);
  await made.began('criterion', 2);
  made.free('criterion');
  ok(await first);
  assert.equal(ok(await third).stderr, 'waiting for the check of S2\n');
});

test('a check inside a heavy command takes no place of its own: with a stock of 2, the second one is free', async (t) => {
  const made = await runs(t, ['a'], { config: { heavy: { places: 2 } } });
  const head = made.commit(work('S2'), 'S2');
  made.hold('criterion');
  const outer = made.inside('S2', ['task', 'check']);
  await made.began('criterion');
  assert.equal(made.rows().length, 1);
  ok(await made.heavy('true'));
  made.free('criterion');
  assert.match(ok(await outer).stdout, new RegExp(`^green: ${head}\n`));
  assert.equal(outer.said, '');
});

test('a session closed, relieved or under an instruction that blocks everything runs its command', async (t) => {
  const made = await runs(t, ['a']);
  await made.instruct({ words: 'Do nothing more.', blocks: 'all' });
  refused(await made.call('S2', 'task', 'start'), 'instructed');
  const plays = async () => assert.equal(ok(await made.heavy('echo', 'played', { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' })).stdout, 'played\n');
  await plays();
  for (const state of ['relieved', 'closed']) {
    seed(made.registry, (tx) => tx.run('UPDATE session SET state = ? WHERE address = ?', state, 'S2'));
    refused(await made.call('S2', 'task', 'start'), state === 'closed' ? 'no-run' : 'relieved');
    await plays();
  }
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act LIKE 'heavy%'").n, 6, 'and each is recorded');
});

test('a check, a command and a merge that wait, in this order: the merge goes, then the check, then the command', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  made.commit(work('S2'), 'S2');
  const from = made.log().length;
  made.hold('x');
  const first = made.heavy(...made.work('x'));
  await made.began('x');
  const all = [];
  for (const start of [() => made.check('S2'), () => made.heavy(...made.work('y')), () => made.merge('S3')]) {
    all.push(start());
    await made.waiting(all.length);
  }
  made.free('x');
  for (const one of [first, ...all]) ok(await one);
  const order = made.names().slice(from).filter((line) => /^begin (?!prepare)/.test(line));
  assert.deepEqual(order, ['begin x', 'begin tests', 'begin criterion', 'begin y']);
});

test('one merge at a time whatever the stock, one inside a heavy command too, and it holds back nobody behind it', async (t) => {
  const made = await runs(t, ['a', 'b', 'c'], { config: { heavy: { places: 4 } } });
  for (const address of made.addresses) await made.done(address);
  made.hold('tests');
  const first = made.merge('S2');
  await made.began('tests');
  const second = made.merge('S3');
  await made.waits(second);
  const third = made.inside('S4', ['integrate', '--review', made.out('review.md', 'S4')]);
  await made.says(third, 'waiting for the merge of S2\n');
  ok(await made.heavy('true')); // it began to wait after the second one
  assert.equal(made.log().filter((line) => line.startsWith('begin tests')).length, 1);
  made.free('tests');
  for (const one of [first, second, third]) ok(await one);
  assert.equal(made.merges(), 3);
  const merges = made.log().filter((line) => / tests /.test(line));
  oneByOne(merges);
});

test('a merge inside a heavy command keeps the others from beginning beside it', async (t) => {
  const made = await runs(t, ['a', 'b'], { config: { heavy: { places: 2 } } });
  for (const address of made.addresses) await made.done(address);
  made.hold('tests');
  const inner = made.inside('S2', ['integrate', '--review', made.out('review.md', 'S2')]);
  await made.began('tests');
  const other = made.merge('S3');
  await made.waits(other);
  assert.equal(made.rows().filter((row) => row.at !== null && !row.inside).length, 1);
  assert.equal(ok(await made.heavy('true')).stderr, '', 'it has no place of its own: the second one is free');
  made.free('tests');
  ok(await inner);
  assert.equal(ok(await other).stderr, 'waiting for the merge of S2\n');
});

test('a heavy command killed while the merge inside it waits for another one: the next work stops that merge and goes at once', async (t) => {
  const made = await runs(t, ['a', 'b'], { config: { heavy: { places: 2 } } });
  for (const address of made.addresses) await made.done(address);
  made.hold('tests');
  const first = made.merge('S2');
  await made.began('tests');
  const outer = made.inside('S3', ['integrate', '--review', made.out('review.md', 'S3')]);
  await made.says(outer, 'waiting for the merge of S2\n');
  const inner = JSON.parse(made.rows().find((row) => row.inside).process).pid;
  outer.child.kill('SIGKILL');
  await until('the end of the killed call', () => outer.child.signalCode !== null);
  assert.ok(isLiving(inner));
  ok(await ends(made.heavy('true'), 'the end of the next work'));
  assert.ok(!isLiving(inner));
  assert.deepEqual(made.rows().filter((row) => row.at !== null).map(({ session }) => session), ['S2'], 'the other merge still works');
  made.free('tests');
  ok(await first);
  assert.equal(made.merges(), 1);
});

test('a merge inside a heavy command does not wait for one outside, which waits for that command', async (t) => {
  const made = await runs(t, ['a', 'b']);
  for (const address of made.addresses) await made.done(address);
  made.hold('outer');
  const [shell, option, script, ...words] = made.work('outer');
  const inner = made.heavy(shell, option, `${script}; shift 2; env -u NODE_OPTIONS "$@"`, ...words,
    process.execPath, CLI, 'integrate', '--review', made.out('review.md', 'S2'),
    { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', JORCH_ADAPTERS: join(made.root, '../points.mjs') });
  await made.began('outer');
  const other = made.merge('S3');
  await made.waits(other);
  made.free('outer');
  assert.equal(ok(await ends(inner, 'the end of the merge inside')).stderr, '');
  assert.ok(ok(await other).stderr.startsWith('waiting for the command of S2\n'));
  assert.equal(made.merges(), 2);
});

const CALL = `'${process.execPath}' '${HEAVY}'`;
test('a criterion that calls jorch-heavy does not wait for itself, nor do two of which the first ends after the second', async (t) => {
  const made = await runs(t, ['a'], {
    criterion: `cd "$JORCH_STATE_DIR"; ${CALL} sh -c 'while [ ! -e second ]; do sleep 0.02; done; echo first' & ${CALL} touch second; wait $! && [ ! -e registry.db ]`,
  });
  made.commit(work('S2'), 'S2');
  const checked = ok(await ends(made.check('S2'), 'the end of the check'));
  assert.match(checked.stdout, /^green: /);
  assert.equal(checked.stderr, '');
  // Whatever works beside it: its state folder is the one of a checkout. Nothing is recorded there, which its tests may use, nor here.
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act LIKE 'heavy%'").n, 0);
});

// A criterion whose command has left its group by a `jorch-heavy`.
const LEAVES = `L=$(cd "$JORCH_STATE_DIR/../../.." && pwd -P); export L; ${CALL} sh -c 'echo "begin deep $$" >> "$L/log"; exec sleep 60'`;
test('a criterion whose jorch-heavy still works at its limit of time, or at its end: gone before the place is given back', async (t) => {
  const cases = {
    'at its limit': [LEAVES, /^red: [^\n]+SIGKILL, out of time/],
    'at its end': [`${LEAVES} & while ! grep -qs deep "$L/log"; do sleep 0.02; done`, /^green: /],
  };
  for (const [name, [criterion, answer]] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = await runs(t, ['a'], { criterion });
      made.commit(work('S2'), 'S2');
      const late = delays(made.root);
      const checked = made.check('S2', late.env);
      const deep = await made.began('deep');
      if (name === 'at its limit') late.pass(15 * 60_000);
      assert.match(ok(await checked).stdout, answer);
      assert.ok(!isLiving(deep));
      assert.deepEqual(made.rows(), []);
    });
  }
  // The same command, in the merge that plays the criterion again.
  await t.test('in a merge', async (t) => {
    const made = await runs(t, ['a'], { criterion: `[ -e src/beside.mjs ] || exit 0; ${LEAVES}` });
    await made.done('S2');
    made.commitOnTrunk({ 'src/beside.mjs': '' });
    const late = delays(made.root);
    const merged = made.merge('S2', late.env);
    const deep = await made.began('deep');
    late.pass(15 * 60_000);
    refused(await merged, 'tests-red', /out of time/);
    assert.ok(!isLiving(deep));
    assert.deepEqual([made.rows(), made.merges()], [[], 0]);
  });
});

test('a check or a merge killed while a jorch-heavy of its criterion works: gone before the next one begins', async (t) => {
  for (const kind of ['check', 'merge']) {
    await t.test(kind, async (t) => {
      const made = await runs(t, ['a'], { criterion: `[ -e src/beside.mjs ] || exit 0; ${LEAVES}` });
      if (kind === 'merge') {
        await made.done('S2');
        made.commitOnTrunk({ 'src/beside.mjs': '' });
      } else made.commit({ ...work('S2'), 'src/beside.mjs': '' }, 'S2');
      const killed = made[kind]('S2');
      const deep = await made.began('deep');
      killed.child.kill('SIGKILL');
      await killed;
      assert.ok(isLiving(deep), 'it outlives the call');
      const seen = 'if kill -0 "$1" 2>/dev/null; then echo alive; else echo gone; fi';
      assert.equal(ok(await made.heavy('sh', '-c', seen, 'sh', String(deep))).stdout, 'gone\n');
      assert.deepEqual(readdirSync(made.at('checkouts')), []);
    });
  }
});

test('jorch-heavy jorch task check, killed, ended by a signal or after 60 minutes: the criterion is gone too', async (t) => {
  const cases = {
    SIGKILL: async (made, outer) => {
      outer.child.kill('SIGKILL');
      ok(await made.heavy('true'));
    },
    SIGTERM: async (made, outer) => {
      outer.child.kill('SIGTERM');
      assert.equal((await outer).code, 143);
    },
    '60 minutes': async (made, outer, late) => {
      late.pass(60 * 60_000);
      assert.equal((await outer).code, 124);
    },
  };
  for (const [name, end] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = await runs(t, ['a']);
      made.commit(work('S2'), 'S2');
      made.hold('criterion');
      const late = delays(made.root);
      const outer = made.inside('S2', ['task', 'check'], late.env);
      const leader = await made.began('criterion');
      await end(made, outer, late);
      assert.ok(!groupLives(leader));
      assert.deepEqual([made.rows(), readdirSync(made.at('checkouts'))], [[], []]);
    });
  }
});

test('a check stopped by Ctrl-Z past its limit: its criterion is gone, the next one goes; let go on, it plays and records nothing', async (t) => {
  const made = await runs(t, ['a', 'b']);
  const head = made.commit(work('S2'), 'S2');
  made.hold('criterion');
  const stopped = made.check('S2');
  const leader = await made.began('criterion');
  await freeze(stopped.child, made.state);
  made.past(2 * 60_000 + 1);
  assert.equal(ok(await made.heavy('true')).stderr, 'waiting for the check of S2\n');
  assert.ok(!groupLives(leader));
  assert.ok(stopped.child.exitCode === null && stopped.child.signalCode === null, 'a check is not killed');
  const played = made.log().length;
  stopped.child.kill('SIGCONT');
  refused(await stopped, 'reservation-lost');
  assert.equal(made.log().length, played, 'the second try of a red beside another live run is not played');
  const task = () => ({ ...made.registry.get("SELECT state, failures, results FROM task JOIN run ON run.id = run WHERE session = 'S2'") });
  assert.deepEqual(task(), { state: 'running', failures: 0, results: '{}' });
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'task-checked'").n, 0);
  assert.deepEqual(readdirSync(made.at('checkouts')), []);
  // The same command can be run again.
  made.free('criterion');
  assert.match(ok(await made.check('S2')).stdout, new RegExp(`^green: ${head}\n`));
});

test('a merge stopped by Ctrl-Z past its limit: its tests are gone, the next one goes; let go on, it lands nothing', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S2');
  made.hold('tests');
  const stopped = made.merge('S2');
  const leader = await made.began('tests');
  await freeze(stopped.child, made.state);
  const trunk = made.git('rev-parse', 'dev');
  made.past(2 * 60_000 + 1);
  ok(await made.heavy('true'));
  assert.ok(!groupLives(leader));
  stopped.child.kill('SIGCONT');
  refused(await stopped, 'reservation-lost');
  assert.equal(made.git('rev-parse', 'dev'), trunk);
  assert.deepEqual(made.integrations().map(({ state }) => state), ['prepared'], 'no refusal is recorded');
  made.free('tests');
  ok(await made.merge('S2'));
  assert.deepEqual([made.merges(), made.integrations().length], [1, 1]);
});

// For a shell: a place is lost as another work does it, which marks the place, stops what is there, then takes it out.
const lose = (folder, sql) => `node -e 'const { DatabaseSync } = require("node:sqlite");
new DatabaseSync(process.argv[1] + "/heavy.db", { timeout: 5000 }).exec("${sql}")' "${folder}"`;

test('a place lost during the last command, or once it has ended: nothing is recorded, nothing lands', async (t) => {
  for (const when of ['during', 'after']) {
    await t.test(when, async (t) => {
      const made = await runs(t, ['a'], { criterion: `${mark('criterion')}; [ ! -e "$L/during" ] || ${lose('$L', 'UPDATE work SET lost = 1')}` });
      // A git first in PATH: jorch removes the checkout once the last command has ended.
      const script = `case "$*" in *"worktree remove"*) [ ! -e "${made.at('after')}" ] || ${lose(made.state, 'DELETE FROM work')};; esac`;
      const env = gitBehind(t, script);
      const stolen = async (act) => {
        writeFileSync(made.at(when), '');
        refused(await act(), 'reservation-lost');
        rmSync(made.at(when));
      };
      made.commit(work('S2'), 'S2');
      await stolen(() => made.check('S2', env));
      const { results, failures } = made.registry.get('SELECT results, failures FROM task');
      assert.deepEqual([results, failures], ['{}', 0]);
      await made.done('S2', work('other'));
      made.commitOnTrunk({ 'src/beside.mjs': '' }); // the criterion is then played by the merge too
      await stolen(() => made.merge('S2', env));
      assert.deepEqual([made.merges(), made.integrations().map(({ state }) => state)], [0, ['prepared']]);
      assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'integration-refused'").n, 0);
      ok(await made.merge('S2', env));
    });
  }
});

test('a place lost, then a refusal or a failure: nothing is recorded, nobody is told, and the same command is judged again', async (t) => {
  const made = await runs(t, ['a'], { criterion: `${mark('criterion')}; [ ! -e "$L/red" ]` });
  // A git first in PATH: the place is lost at the command that holds the words of the file `steal`, which fails if `fails` is there.
  const env = gitBehind(t, `if [ -e "${made.at('steal')}" ]; then case "$*" in *"$(cat "${made.at('steal')}")"*)
  rm "${made.at('steal')}"; ${lose(made.state, 'DELETE FROM work')}; [ ! -e "${made.at('fails')}" ] || exit 9;;
esac; fi`);
  const stolen = async (words, act) => {
    writeFileSync(made.at('steal'), words);
    refused(await act(env), 'reservation-lost');
    assert.ok(!existsSync(made.at('steal')), 'the place was lost there');
  };
  const recorded = () => [
    made.integrations().map(({ state }) => state),
    made.registry.all("SELECT detail FROM event WHERE act = 'integration-refused' ORDER BY id").map(({ detail }) => JSON.parse(detail).code),
    made.registry.all("SELECT recipient FROM notice WHERE kind = 'integration-blocked'").map(({ recipient }) => recipient),
  ];
  const merge = (env) => made.merge('S2', env);
  const check = (env) => made.check('S2', env);

  // Before the reservation: what a check reads first.
  made.write(work('S2'));
  await stolen('status', check);
  refused(await check(), 'dirty-worktree');

  // After the last command: the criterion is red once merged.
  await made.done('S2');
  made.commitOnTrunk({ 'src/beside.mjs': '' });
  writeFileSync(made.at('red'), '');
  await stolen('worktree remove', merge);
  assert.deepEqual(recorded(), [['prepared'], [], []]);
  refused(await merge(), 'tests-red');
  assert.deepEqual(recorded(), [['refused'], ['tests-red'], []]);
  rmSync(made.at('red'));

  // Without any command: a git that fails, then a refusal of which the orchestrator is told.
  writeFileSync(made.at('fails'), '');
  await stolen('commit-tree', merge);
  rmSync(made.at('fails'));
  made.commitOnTrunk(work('S2'));
  await stolen('merge-tree', merge);
  assert.deepEqual(recorded(), [['refused', 'requested'], ['tests-red'], []]);
  refused(await merge(), 'nothing-to-merge');
  assert.deepEqual(recorded(), [['refused', 'refused'], ['tests-red', 'nothing-to-merge'], ['S0']]);
  assert.equal(made.merges(), 0);
});

// `heavy.busy` says what the file `busy` holds, and writes each time that it is asked.
const program = (made) => {
  const busy = ['sh', '-c', 'echo asked >> "$1/asks"; cat "$1/busy"', 'sh', made.state];
  writeFileSync(join(made.state, 'busy'), 'a job\n');
  writeFileSync(join(made.state, 'config.json'), JSON.stringify({ heavy: { busy } }));
};
const HALF_HOUR = 30 * 60_000;
const PASSED = '30 minutes have passed since the first yes of heavy.busy: going beside the other program, if it still works\n';

test('a check or a merge called twice while the first call waits: the second one says so, then is refused once the first is at work', async (t) => {
  const made = await runs(t, ['a']);
  await made.done('S2');
  program(made);
  made.commit(work('last'));
  for (const [kind, command, act] of [['check', 'criterion', made.check], ['merge', 'tests', made.merge]]) {
    if (kind === 'merge') made.review(made.inTree('S2', 'rev-parse', 'HEAD'));
    const before = made.log().filter((line) => line.startsWith(`begin ${command} `)).length;
    const first = act('S2');
    await until('its first yes', () => made.rows()[0]?.yes);
    const second = act('S2');
    await made.waits(second);
    made.hold(command);
    made.change('UPDATE work SET yes = ?', Date.now() - HALF_HOUR);
    await made.began(command, before + 1);
    const { code, stderr } = await second;
    assert.equal(code, 3);
    assert.match(stderr, new RegExp(`^waiting for the ${kind} of S2\nrefused: in-progress: [^\n]+\n$`));
    made.free(command);
    ok(await first);
  }
});

test('a check that has had its first yes, then a merge that goes first and lasts: the check goes at once after it', async (t) => {
  const made = await runs(t, ['a', 'b']);
  await made.done('S3');
  made.commit(work('S2'), 'S2');
  program(made);
  const checked = made.check('S2');
  await until('its first yes', () => made.rows()[0]?.yes);
  const merged = made.merge('S3');
  await until('the first yes of the merge', () => made.rows()[1]?.yes);
  made.hold('tests');
  const pass = (session) => made.change('UPDATE work SET yes = ? WHERE session = ?', Date.now() - HALF_HOUR, session);
  pass('S3');
  await made.began('tests');
  pass('S2');
  const asks = () => readFileSync(made.at('asks'), 'utf8');
  const before = asks();
  made.free('tests');
  assert.ok(ok(await merged).stderr.endsWith(PASSED));
  assert.ok(ok(await checked).stderr.endsWith(PASSED));
  assert.equal(asks(), before, 'nobody asks any more');
});

test('a merge played again in a second round: one yes for both', async (t) => {
  const made = await runs(t, ['a']);
  await made.done('S2');
  program(made);
  const merged = made.merge('S2');
  await until('its first yes', () => made.rows()[0]?.yes);
  made.hold('tests');
  const first = Date.now() - HALF_HOUR;
  made.change('UPDATE work SET yes = ?', first);
  await made.began('tests');
  const asked = readFileSync(made.at('asks'), 'utf8');
  made.commitOnTrunk({ 'src/beside.mjs': '' }); // the trunk moves meanwhile
  made.free('tests');
  assert.ok(ok(await merged).stderr.endsWith(PASSED));
  assert.equal(made.log().filter((line) => line.startsWith('begin tests')).length, 2);
  assert.equal(readFileSync(made.at('asks'), 'utf8'), asked);
});
