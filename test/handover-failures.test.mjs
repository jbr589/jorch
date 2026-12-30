// What becomes of a handover that goes wrong. Whatever dies, and wherever, one session holds the job, and one command of whoever is
// left brings it back: the outgoing one before the transfer, the incoming one after it. Here `S1` hands over to `S2`; for a run, at the
// end, `S2` to `S3`.
import { seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal } from '../src/config.mjs';
import { isAlive } from '../src/hold.mjs';
import { ACTS } from '../src/names.mjs';
import { begun, ok, refused, startProject, until } from './helpers/e2e.mjs';

const GO = 'Give the go (Recommended)';
const ID = (address, attempt) => ({ JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });
const preload = (code, more) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}`, ...more });

// The clock of a command, stopped at `now`.
const CLOCK = (now) => `Date.now = () => ${now};`;
// A command that sends itself a signal at one of its transactions: `at` is `<act>:<before or after>`, its commit.
const cut = (at, signal = 'SIGKILL') => preload(`import { DatabaseSync, StatementSync } from 'node:sqlite';
const [[act, when], { run }, { exec }] = [process.env.AT.split(':'), StatementSync.prototype, DatabaseSync.prototype];
let here = false;
StatementSync.prototype.run = function (...values) {
  here ||= this.sourceSQL.startsWith('INSERT INTO event') && values[3] === act;
  return run.apply(this, values);
};
DatabaseSync.prototype.exec = function (sql) {
  const now = here && sql === 'COMMIT';
  if (now) here = false;
  if (now && when === 'before') process.kill(process.pid, '${signal}');
  exec.call(this, sql);
  if (now && when === 'after') process.kill(process.pid, '${signal}');
};`, { AT: at });

const paused = ({ child }) =>
  until('the pause of the command', () => / T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8')));

async function setUp(t) {
  const project = await startProject(t);
  const note = project.text('Look at the parser.');
  const move = (sql, ...values) => seed(project.registry(), (tx) => void tx.run(sql, ...values));
  const own = {
    ...project,
    move,
    hand: (more = {}, from = ID('S1', 1)) => project.as(from)('handover', '--note', note, more),
    expire: () => move("UPDATE handover SET deadline = 0 WHERE state = 'open'"),
    die: (...all) => Promise.all(all.map(async (address) => {
      await project.harness(address).die();
      await until(`the end of ${address}`, async () => !isAlive((await project.session(address)).process));
    })),
    // `act`, killed once the window of `address` has claimed the start, which its harness reports after that only.
    async claimed(address, act) {
      project.fake.set({ start: 'silent' });
      const [from, running] = [project.startedIn(address).length, act()];
      await until(`the harness of ${address}`, () => project.startedIn(address).length > from);
      running.child.kill('SIGKILL');
      await running;
      project.fake.set({});
      await project.harness(address).report();
      return running;
    },
    given: async () => (await project.rows('handover')).map(({ state }) => state),
    held: async () => (await project.rows('lease')).filter(({ state }) => ['active', 'handing-over'].includes(state))
      .map(({ session, state }) => `${session} ${state}`),
    failures: async (to) => (await project.rows('notice')).filter((row) => row.kind === 'handover-failed' && row.recipient === to),
    // `address` holds the job and acts. The others are over, or `relieved`: they can do nothing, and only these still run.
    async leads(address, ...relieved) {
      const sessions = await project.rows('session');
      const running = [];
      for (const { address: it, attempt, state, process } of sessions) {
        const act = await project.as(ID(it, attempt))('gate', 'ask', 'go', 'p.md');
        if (it === address) ok(act);
        else refused(act, relieved.includes(it) ? 'relieved' : 'session-closed');
        if (it === address || relieved.includes(it)) assert.notEqual(state, 'closed');
        if (isAlive(process)) running.push(`${it}-${attempt}`);
      }
      assert.deepEqual(await own.held(), [`${address} active`]);
      assert.deepEqual(project.fake.groups(), running);
      assert.ok(running.some((name) => name.startsWith(`${address}-`)));
      assert.ok(!(await own.given()).includes('open'));
    },
  };
  return own;
}

// ---- Killed at a point, then one command ----

const [OPEN, CLAIMED] = [{ POINT: 'open:SIGKILL' }, { POINT: 'claim' }]; // the window is there; it has taken the start over
const [STATUS, TAKEOVER, RESUME_1, RESUME_2] = [['status'], ['takeover'], ['resume', 'S1'], ['resume', 'S2']];

// Where the command is killed; who dies with it; the command that follows; who holds the job then; how its harness starts.
const KILLS = [
  // Nothing is written yet: there is no handover.
  ['handover', cut('handover:before'), [], STATUS, 'S1'],
  ['handover', cut('handover:before'), ['S1'], RESUME_1, 'S1'],
  // The incoming session is reserved, and never starts.
  ['handover', cut('handover:after'), [], STATUS, 'S1'],
  ['handover', cut('handover:after'), ['S1'], RESUME_1, 'S1'],
  ['handover', cut('opening:after'), [], STATUS, 'S1'],
  ['handover', cut('opening:after'), ['S1'], RESUME_1, 'S1'],
  ['handover', OPEN, [], STATUS, 'S1'],
  ['handover', OPEN, ['S1'], RESUME_1, 'S1'],
  // It dies at once, and the command is killed while it clears what is left.
  ['handover', cut('release:after'), [], STATUS, 'S1', { start: 'die' }],
  ['handover', cut('release:after'), ['S1'], RESUME_1, 'S1', { start: 'die' }],
  ['handover', cut('released:after'), [], STATUS, 'S1', { start: 'die' }],
  ['handover', cut('released:after'), ['S1'], RESUME_1, 'S1', { start: 'die' }],
  // It has started: the transfer goes on without the command, and without the outgoing session.
  ['handover', CLAIMED, [], TAKEOVER, 'S2'],
  ['handover', CLAIMED, ['S1'], TAKEOVER, 'S2'],
  ['handover', CLAIMED, ['S2'], STATUS, 'S1'],
  ['handover', CLAIMED, ['S1', 'S2'], RESUME_1, 'S1'],
  ['takeover', cut('takeover:before'), [], TAKEOVER, 'S2'],
  ['takeover', cut('takeover:before'), ['S1'], TAKEOVER, 'S2'],
  ['takeover', cut('takeover:before'), ['S2'], STATUS, 'S1'],
  ['takeover', cut('takeover:before'), ['S1', 'S2'], RESUME_1, 'S1'],
  // One instant after the transfer: only the incoming one comes back.
  ['takeover', cut('takeover:after'), [], TAKEOVER, 'S2'],
  ['takeover', cut('takeover:after'), ['S1'], TAKEOVER, 'S2'],
  ['takeover', cut('takeover:after'), ['S2'], RESUME_2, 'S2'],
  ['takeover', cut('takeover:after'), ['S1', 'S2'], RESUME_2, 'S2'],
];

const named = (point) => point.AT ?? point.POINT;

test('a handover or a takeover killed at any point, and any of the two sessions with it: one command, one holder', { concurrency: 3 }, (t) =>
  Promise.all(KILLS.map(([act, point, dead, next, holder, options = {}]) =>
    t.test(`${act} killed at ${named(point)}, ${dead.join(' and ') || 'nobody'} dead: ${next.join(' ')}`, async (t) => {
      const project = await setUp(t);
      const { H, O, hand, as } = project;
      project.fake.set(options);
      if (act === 'takeover') {
        ok(await hand());
        await O.endTurn();
      }
      const kill = () => (act === 'handover' ? hand(point) : as(ID('S2', 2))('takeover', point));
      assert.equal((await (point === CLAIMED ? project.claimed('S2', kill) : kill())).signal, 'SIGKILL');
      project.fake.set({});
      if (act === 'handover' && !dead.includes('S1')) await O.endTurn();
      await project.die(...dead);
      assert.equal((await project.held()).length, 1);
      if (next === RESUME_2) refused(await H('resume', 'S1'), 'relieved', /S1 has been relieved, and S2 holds .*: if it is gone, jorch resume S2/);
      ok(await (next === TAKEOVER ? as(ID('S2', 2)) : H)(...next));
      await project.leads(holder, ...(holder === 'S2' ? ['S1'] : []));
    }))));

test('the next handover goes on from the one that was cut', async (t) => {
  const project = await setUp(t);
  assert.equal((await project.hand(cut('handover:after'))).signal, 'SIGKILL');
  ok(await project.hand());
  await project.O.endTurn();
  ok(await project.harness('S3').jorch('takeover'));
  await project.leads('S3', 'S1');
});

// The giving up is two transactions, with a stop between them.
const GIVING_UP = [
  cut('give-up:before'), cut('give-up:after'), { POINT: 'stop:SIGKILL' }, { POINT: 'stopped:SIGKILL' }, cut('given-up:before'),
  cut('given-up:after'),
];

test('a giving up killed at any point is ended by the next command, told once', { concurrency: 3 }, (t) =>
  Promise.all(GIVING_UP.flatMap((point) => [[], ['S1']].map((dead) =>
    t.test(`killed at ${named(point)}, ${dead[0] ?? 'nobody'} dead`, async (t) => {
      const project = await setUp(t);
      const { H, O, hand } = project;
      ok(await hand());
      await O.endTurn();
      await project.die(...dead);
      project.expire();
      assert.equal((await H('status', point)).signal, 'SIGKILL');
      assert.equal((await project.held()).length, 1);
      ok(await H(...(dead.length ? RESUME_1 : STATUS)));
      await project.leads('S1');
      const [{ text }, ...more] = await project.failures('S1');
      assert.match(text, /^S2 does not relieve S1, which keeps its job: S2 has not taken over in time\. What runs in S1: /);
      assert.deepEqual([more, await project.failures('H')], [[], []]);
    })))));

test('a replacement or a resume killed at any point is ended by the same command', { concurrency: 3 }, (t) => {
  const start = (project, ...more) => project.H('start', project.repo, '--permission-mode', 'manual', ...more);
  const replace = (project, point) => start(project, '--replace', point);
  const cases = [
    // The incoming session lives, and nobody to relieve is left.
    [cut('start:after'), [], replace, (project) => start(project), 'S4'],
    [{ POINT: 'stop:SIGKILL' }, [], replace, replace, 'S4'],
    [CLAIMED, [], replace, (project) => project.H('status'), 'S3'],
    [cut('resume:after'), ['S1', 'S2'], (project, point) => project.H('resume', 'S1', point),
      (project) => project.H('resume', 'S1'), 'S1'],
    [OPEN, ['S1', 'S2'], (project, point) => project.H('resume', 'S1', point), (project) => project.H('resume', 'S1'), 'S1'],
    [CLAIMED, ['S1', 'S2'], (project, point) => project.H('resume', 'S1', point), (project) => project.H('status'), 'S1'],
  ];
  return Promise.all(cases.map(([point, dead, first, next, holder], index) => t.test(`${index}: ${named(point)}`, async (t) => {
    const project = await setUp(t);
    ok(await project.hand());
    await project.die(...dead);
    const kill = () => first(project, point);
    assert.equal((await (point === CLAIMED ? project.claimed(holder, kill) : kill())).signal, 'SIGKILL');
    ok(await next(project, {}));
    await project.leads(holder);
  })));
});

// ---- When it is given up, and by whom ----

test('a turn that never ends: given up at the deadline, not one millisecond before, and the outgoing session goes on', async (t) => {
  const project = await setUp(t);
  const { H, O, hand } = project;
  await begun(project); // it says below that this turn runs
  ok(await hand());
  const [{ deadline }] = await project.rows('handover');
  const status = (now) => H('status', preload(CLOCK(now)));
  ok(await status(deadline - 1));
  assert.deepEqual([await project.given(), await project.held()], [['open'], ['S1 handing-over']]);
  assert.deepEqual(project.fake.groups(), ['S1-1', 'S2-2']);
  for (const one of await Promise.all([1, 2, 3].map(() => status(deadline)))) ok(one); // whoever sees it, it is given up once
  assert.deepEqual(await project.given(), ['given-up']);
  assert.equal((await project.failures('S1')).length, 1);
  assert.match(ok(await O.jorch('gate', 'ask', 'go', 'p.md')).stderr,
    /^notice \d+: handover-failed S1\n.*has not taken over in time.*What runs in S1: turn running, background unknown\nNext: go on with the job/m);
  await project.leads('S1');
});

test('a transfer made just before the giving up is not undone: nobody stops the new holder', async (t) => {
  const project = await setUp(t);
  const { H, O, S, hand } = project;
  ok(await hand());
  await O.endTurn();
  const [{ deadline }] = await project.rows('handover');
  // It has seen the deadline pass, and stops before the first thing that it writes.
  const late = H('status', preload(`import { DatabaseSync } from 'node:sqlite';
${CLOCK(deadline)}
const { exec } = DatabaseSync.prototype;
DatabaseSync.prototype.exec = function (sql) {
  if (sql === 'BEGIN IMMEDIATE') {
    DatabaseSync.prototype.exec = exec;
    process.kill(process.pid, 'SIGSTOP');
  }
  return exec.call(this, sql);
};`));
  await paused(late);
  ok(await S.jorch('takeover'));
  late.child.kill('SIGCONT');
  ok(await late);
  assert.deepEqual([await project.given(), await project.failures('S1')], [['transferred'], []]);
  await project.leads('S2', 'S1');
});

test('past the deadline no transfer is made: the incoming session gives itself up, and its own stop kills it', async (t) => {
  const project = await setUp(t);
  const { H, O, S, hand } = project;
  ok(await hand());
  await O.endTurn();
  project.expire();
  const taken = await S.jorch('takeover'); // undefined when its harness goes with it
  assert.notEqual(taken?.code, 0);
  assert.deepEqual([await project.given(), await project.held()], [['given-up'], ['S1 active']]);
  assert.equal((await project.session('S2')).state, 'active', 'nobody was left to close it');
  assert.match(ok(await H('status')).stdout, /^S1 JORCH: active, no wait\n {2}context: unknown\nready, no go: hello \(p\.md\)\n$/);
  await project.leads('S1');
});

test('a deadline that passes while the takeover waits refuses the transfer', async (t) => {
  const project = await setUp(t);
  ok(await project.hand());
  const taking = project.as(ID('S2', 2))('takeover');
  await until('its first look', async () => (await project.rows()).some(({ act, actor }) => act === 'takeover' && actor === 'S2')
    || (await project.session('S2')).turn_at);
  await pause(1500);
  project.expire();
  await project.O.endTurn();
  refused(await taking, 'given-up', /S1 is not to be relieved any more/);
  assert.deepEqual(await project.held(), ['S1 handing-over'], 'left to the next command');
});

test('an agent that never confirms: the wait of the outgoing session gives up and wakes it once, and it launches', async (t) => {
  const project = await setUp(t);
  const { O, hand, fake } = project;
  await project.go();
  fake.listen();
  await O.type('Hand over.');
  ok(await hand());
  await O.endTurn();
  await project.S.endTurn();
  project.expire();
  const woken = async () => (await O.woken()).join('\n').match(/: handover-failed S1$/gm)?.length ?? 0;
  await until('the outgoing session is woken', woken);
  await O.endTurn(); // the wait that this arms ends what the one of the incoming session, killed by its own stop, had begun
  await until('the end of the incoming one', async () => (await project.session('S2')).state === 'closed');
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S3 runs hello/);
  await O.endTurn();
  await pause(1500);
  assert.deepEqual([await woken(), fake.groups()], [1, ['S1-1', 'S3-1']]);
});

test('the wait of a run gives up too: after its own items, and a group that does not stop never ends it', async (t) => {
  const project = await setUp(t);
  const { H, O, S, fake, hand, text } = project;
  await project.launch();
  ok(await O.jorch('request', 'hello', 'act', '--file', text('Look here.')));
  ok(await hand());
  await project.die('S1', 'S3');
  // The clock of the wait is what this file says.
  const [clock, start] = [join(project.root, 'clock'), Date.now()];
  writeFileSync(clock, String(start));
  const held = `import { readFileSync } from 'node:fs'; Date.now = () => Number(readFileSync('${clock}', 'utf8')) || ${start};`;
  const wait = (more = {}) => project.as(ID('S2', 1))('wait', '--hook', '86400', more);
  fake.set({ stuck: 'S3' });
  assert.match((await wait()).stderr, /Look here/);
  assert.deepEqual(await project.given(), ['open'], 'its own items come first');
  const waiting = wait(preload(held));
  await until('the first of its two transactions', async () => (await project.given())[0] === 'given-up');
  assert.deepEqual([(await project.session('S3')).state, await project.held()], ['active', ['S1 active']]);
  assert.match(ok(await H('status')).stdout, /^S3, which relieves nobody any more, cannot be ended: the group of S3 does not stop$/m);
  await pause(500);
  fake.set({});
  await pause(2000); // it looks every second, and stops nothing again before a minute
  assert.equal((await project.session('S3')).state, 'active');
  writeFileSync(clock, String(start + 61_000));
  await until('the second one', async () => (await project.session('S3')).state === 'closed');
  ok(await H('gate', 'withdraw', 'hello'));
  assert.match((await waiting).stderr, /^notice \d+: go-withdrawn hello /m);
  // Nobody but the status speaks for a dead orchestrator: nothing false is told of the one that never was one.
  const about = (await project.rows('notice')).filter(({ object, kind }) => object === 'S3' || kind === 'interrupted');
  assert.deepEqual([about, (await project.failures('S1')).length], [[], 1]);
  assert.match(ok(await H('status')).stdout, /^waits for you, S1: the orchestrator is gone: jorch resume S1, or if that fails: jorch start/m);
  ok(await H('resume', 'S1'));
  assert.equal((await S.jorch('status')).code, 0);
  assert.deepEqual(fake.groups(), ['S1-2', 'S2-1']);
  assert.match(ok(await O.jorch('status')).stderr, /handover-failed S1/);
});

// ---- A start that fails ----

test('an incoming session that cannot start leaves nothing, and its outgoing one is told and goes on; twice, so is the human', async (t) => {
  const project = await setUp(t);
  const { H, O, fake, hand } = project;
  const closed = join(project.root, 'closed.mjs');
  const [points, config] = ['./points.mjs', new URL('../src/config.mjs', import.meta.url).href];
  writeFileSync(closed, `import { refuse } from ${JSON.stringify(config)};
export * from ${JSON.stringify(points)};
export const open = () => refuse('no-window', 'the test said so');
`);
  const silent = async () => {
    fake.set({ start: 'silent' });
    const handing = hand();
    await until('the silent harness', async () => project.startedIn('S4').length);
    project.move("UPDATE session SET deadline = 0 WHERE address = 'S4'");
    return handing;
  };
  const ways = [
    ['no-window', () => hand({ JORCH_ADAPTERS: closed })],
    ['start-failed', () => (fake.set({ start: 'die' }), hand())],
    ['start-failed', silent],
  ];
  for (const [index, [code, act]] of ways.entries()) {
    const address = `S${index + 2}`;
    refused(await act(), code, new RegExp(`notice \\d+: handover-failed S1\\n${address} does not relieve S1.* has not started`));
    assert.equal((await project.session(address)).state, 'closed');
    assert.equal((await project.failures('S1')).length, index + 1);
    assert.equal((await project.failures('H')).length, index);
    refused(await H('resume', address), 'not-orchestrator', /S\d is not the orchestrator, and S1 holds the job now/);
    await project.leads('S1');
  }
  assert.match(ok(await H('status')).stdout, /^waits for you, S1: notice \d+: S3 does not relieve S1.*Given up 2 times in a row/m);
  // A handover that succeeds ends what was said of the others.
  fake.set({});
  ok(await hand());
  assert.deepEqual((await project.failures('S1')).filter(({ handled }) => !handled), [], 'it has done what they ask');
  await O.endTurn();
  assert.doesNotMatch(ok(await project.harness('S5').jorch('takeover')).stderr, /handover-failed/);
  assert.deepEqual((await project.failures('H')).filter(({ handled }) => !handled), []);
  await project.leads('S5', 'S1');
});

test('an incoming session whose failed start another call gives up first: the command still says why it failed', async (t) => {
  const project = await setUp(t);
  const { H, fake, hand } = project;
  for (const [address, start, why] of [['S2', 'die', /has not started.*: exit code 1$/m], ['S3', 'silent', /has not started/]]) {
    fake.set({ start });
    const handing = hand({ POINT: 'open:SIGSTOP' });
    await paused(handing);
    await until('the harness', () => project.startedIn(address).length);
    if (start === 'silent') project.move('UPDATE session SET deadline = 0 WHERE address = ?', address);
    else await until('its end', () => !fake.groups().some((name) => name.startsWith(`${address}-`)));
    ok(await H('status'));
    assert.equal((await project.given()).at(-1), 'given-up');
    handing.child.kill('SIGCONT');
    refused(await handing, 'start-failed', why);
  }
  await project.leads('S1');
});

// ---- One holder ----

test('two takeovers at once make one transfer', async (t) => {
  const project = await setUp(t);
  ok(await project.hand());
  await project.O.endTurn();
  const take = project.as(ID('S2', 2));
  const first = take('takeover', cut('takeover:before', 'SIGSTOP'));
  await paused(first);
  const second = take('takeover'); // it still reads the handover as open, then waits for the registry
  await pause(1000);
  first.child.kill('SIGCONT');
  for (const one of await Promise.all([first, second])) assert.match(ok(one).stdout, /^note of S1/m);
  assert.deepEqual((await project.rows('lease')).map(({ session, state }) => `${session} ${state}`), ['S1 relieved', 'S2 active']);
  await project.leads('S2', 'S1');
});

test('--replace during a handover gives it up and stops both sessions; the one relieved before goes on', async (t) => {
  const project = await setUp(t);
  const { H, O, S, fake, hand } = project;
  ok(await hand());
  await O.endTurn();
  ok(await S.jorch('takeover'));
  fake.set({ start: 'die' });
  for (const code of [3, 3]) assert.equal((await hand({}, ID('S2', 2))).code, code);
  assert.equal((await project.failures('H')).length, 1);
  fake.set({});
  ok(await hand({}, ID('S2', 2)));
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2', 'S5-3']);
  ok(await H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  assert.equal((await project.rows('handover')).at(-1).reason, 'S2 has been resumed, replaced or ended meanwhile');
  assert.deepEqual((await project.rows('notice')).filter(({ handled }) => !handled), [], 'nobody is left to be told');
  await project.leads('S6', 'S1');
});

test('a dead orchestrator whose relief goes on is not resumed; relieved, it never is, and the note is shown again', async (t) => {
  const project = await setUp(t);
  const { H, S } = project;
  ok(await project.hand());
  await project.die('S1');
  assert.doesNotMatch(ok(await H('status')).stdout, /waits for you/);
  refused(await H('resume', 'S1'), 'handing-over', /S2 takes its job over, or this is given up at \d{4}-/);
  ok(await S.jorch('takeover'));
  refused(await H('resume', 'S1'), 'relieved');
  await project.die('S2');
  assert.match(ok(await H('status')).stdout, /^waits for you, S2: the orchestrator is gone: jorch resume S2, or if that fails: jorch start/);
  ok(await H('resume', 'S2'));
  assert.match(project.startedIn('S2').at(-1).prompt, /^You are session S2 .*resumed[^]*jorch status[^]*jorch takeover again.*S1/);
  assert.match(ok(await S.jorch('takeover')).stdout, /^note of S1[^]*> Look at the parser\.$/m);
  await project.leads('S2', 'S1');
});

const EVENTS = 'SessionStart UserPromptSubmit Stop StopFailure PostToolUse Interrupt PermissionRequest';
// Which acts the registry takes from the outgoing session, then from the incoming one, while the handover is open; and the same once
// it is transferred. What it takes from both gives no right. An act added to ACTS without its line here is red.
const RIGHTS = [
  [EVENTS, '11 11'],
  ['claim sign listen', '11 01'],
  ['stopping takeover', '11 01'], // of the outgoing one, refused by the command: it relieves nobody
  ['start talk frame withdraw abandon reopen repo idea-drop update try put-off put-off-over', '00 00'], // the human's
  [`launch resume handover integrate integrated idea brief task-start task-write opening release released close removing removed abandoned ceiling
    gate-ask gate-answer task-check task-checked task-failed task-written prepared merge-found integration-refused report ack decide handled
    observed interactive closure-needed deliver request answer request-withdraw request-lapse note give-up given-up push pushed
    push-failed cost heavy heavy-ended refused trial trial-end`, '10 01'],
];

const taken = new Error('the act is accepted, and undone');
// What the registry answers to every act of each session, in this order: `1`, taken, or `0`.
const tried = (registry, ...sessions) => Object.fromEntries(ACTS.map((act) => [act, sessions.map(([session, attempt]) => {
  try {
    return registry.write({ session, attempt }, act, () => { throw taken; });
  } catch (error) {
    if (error !== taken) assert.ok(error instanceof Refusal, error.stack);
    return error === taken ? '1' : '0';
  }
}).join('')]));
const expected = new Map(RIGHTS.flatMap(([acts, rights]) => acts.split(/\s+/).map((act) => [act, rights])));
const rights = (column) => Object.fromEntries(ACTS.map((act) => [act, expected.get(act)?.split(' ')[column]]));

test('every act, tried by both sessions: none is taken from the two but what gives no right', async (t) => {
  const project = await setUp(t);
  const { O, S, hand } = project;
  const registry = project.registry();
  const all = (...sessions) => tried(registry, ...sessions);
  assert.deepEqual(ACTS.filter((act) => !expected.has(act)), []);

  ok(await hand());
  assert.deepEqual(all(['S1', 1], ['S2', 2]), rights(0));
  refused(await O.jorch('takeover'), 'no-handover');
  await O.endTurn();
  ok(await S.jorch('takeover'));
  assert.deepEqual(all(['S1', 1], ['S2', 2]), rights(1));
  // Given up, and not stopped yet: the incoming one, which still runs, can do nothing at all, under its number or the new one.
  ok(await hand({}, ID('S2', 2)));
  project.expire();
  assert.equal((await project.H('status', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.ok(project.fake.groups().includes('S3-3'));
  assert.deepEqual([...new Set(Object.values(all(['S3', 3])))], ['0']);
  assert.deepEqual(all(['S3', 4]), Object.fromEntries(Object.entries(rights(0)).map(([act, taken]) => [act, taken[1]])));
  assert.deepEqual(all(['S1', 1], ['S2', 2]), rights(1));
});

test('an act of the outgoing session that comes in the middle of the transfer is refused', async (t) => {
  const project = await setUp(t);
  const { O, hand, as } = project;
  ok(await hand());
  await O.endTurn();
  const taking = as(ID('S2', 2))('takeover', cut('takeover:before', 'SIGSTOP'));
  await paused(taking); // not committed
  assert.deepEqual(await project.held(), ['S1 handing-over']);
  const late = as(ID('S1', 1))('gate', 'ask', 'go', 'p.md');
  await pause(1000); // it waits for the registry, for 5 seconds at most
  taking.child.kill('SIGCONT');
  refused(await late, 'relieved', /S2 holds the job now/);
  ok(await taking);
  await project.leads('S2', 'S1');
});

// ---- The same for a run, whose former session is stopped between two transactions ----

async function setUpRun(t) {
  const project = await setUp(t);
  await project.launch();
  project.write({ 'src/half.mjs': 'half done\n' });
  return {
    ...project,
    N: project.harness('S3'),
    hand: (more = {}, from = ID('S2', 1)) => project.hand(more, from),
    // `address` has the run, its worktree as it was, and acts. The others are over, and nothing of them runs.
    async carries(address, attempts = 1) {
      const sessions = (await project.rows('session')).slice(1);
      for (const { address: it, attempt, state } of sessions) {
        const act = await project.as(ID(it, attempt))('request', 'JORCH', 'act', '--file', project.text('x'));
        if (it === address) assert.deepEqual([ok(act).code, state], [0, 'active']);
        else refused(act, 'session-closed');
      }
      const own = async (table) => (await project.rows(table)).map(({ session, live = 1 }) => `${session} ${live}`);
      assert.deepEqual([await own('run'), await own('worktree')], [[`${address} 1`], [`${address} 1`]]);
      const { attempt } = sessions.find((row) => row.address === address);
      assert.deepEqual(project.fake.groups(), ['S1-1', `${address}-${attempt}`]);
      assert.partialDeepStrictEqual(await project.plan(), { state: 'running', attempts });
      assert.equal(project.read('src/half.mjs'), 'half done\n');
      assert.ok(!(await project.given()).includes('open'));
    },
  };
}

const RESUME_3 = ['resume', 'S3'];
const [BEFORE_STOP, STOPPED] = [{ POINT: 'stop:SIGKILL' }, { POINT: 'stopped:SIGKILL' }];
const both = (act, point, options) => [[act, point, [], STATUS, 'S2', options], [act, point, ['S2'], RESUME_2, 'S2', options]];
const RUN_KILLS = [
  ...['handover:before', 'handover:after', 'opening:after'].flatMap((at) => both('handover', cut(at))),
  ...both('handover', OPEN),
  ...['release:after', 'released:after'].flatMap((at) => both('handover', cut(at), { start: 'die' })),
  // The incoming session has started; then nothing is stopped yet, and `S2` still has the run, alive.
  ...[['handover', CLAIMED], ['takeover', cut('stopping:before')], ['takeover', cut('stopping:after')], ['takeover', BEFORE_STOP]]
    .flatMap(([act, point]) => [
      [act, point, [], TAKEOVER, 'S3'], [act, point, ['S2'], TAKEOVER, 'S3'],
      [act, point, ['S3'], STATUS, 'S2'], [act, point, ['S2', 'S3'], RESUME_2, 'S2'],
    ]),
  // `S2` is stopped, and still has the run: the next takeover goes on, or its resume brings it back.
  ...[STOPPED, cut('takeover:before')].flatMap((point) => [
    ['takeover', point, [], TAKEOVER, 'S3'], ['takeover', point, ['S3'], RESUME_2, 'S2'],
  ]),
  ['takeover', cut('takeover:after'), [], TAKEOVER, 'S3'],
  ['takeover', cut('takeover:after'), ['S3'], RESUME_3, 'S3'],
];

test('a run: a handover or a takeover killed at any point, and any of the two with it: one command, one holder', { concurrency: 3 }, (t) =>
  Promise.all(RUN_KILLS.map(([act, point, dead, next, holder, options = {}]) =>
    t.test(`${act} killed at ${named(point)}, ${dead.join(' and ') || 'nobody'} dead: ${next.join(' ')}`, async (t) => {
      const project = await setUpRun(t);
      const { H, S, hand, as, fake } = project;
      fake.set(options);
      if (act === 'takeover') {
        ok(await hand());
        await S.endTurn();
      }
      const kill = () => (act === 'handover' ? hand(point) : as(ID('S3', 2))('takeover', point));
      assert.equal((await (point === CLAIMED ? project.claimed('S3', kill) : kill())).signal, 'SIGKILL');
      fake.set({});
      const stopped = !fake.groups().includes('S2-1');
      assert.equal(stopped, point === STOPPED || /^takeover:/.test(point.AT ?? ''));
      if (act === 'handover' && !dead.includes('S2')) await S.endTurn();
      await project.die(...dead);
      const [{ session }] = await project.rows('run');
      assert.equal(session, point.AT === 'takeover:after' ? 'S3' : 'S2');
      if (next === RESUME_3) refused(await H('resume', 'S2'), 'relieved', /S2 has been relieved: look at S3 for its job/);
      ok(await (next === TAKEOVER ? as(ID('S3', 2)) : H)(...next));
      const last = project.startedIn(holder).at(-1).prompt;
      if (next === RESUME_3) assert.match(last, /^Run jorch takeover again: it shows the state, then the note that S2 left you\.$/m);
      if (next === RESUME_2) assert.doesNotMatch(last, /takeover/);
      await project.carries(holder, next[0] === 'resume' ? 2 : 1);
    }))));

test('a run: the stop moves the deadline one minute away at least; past it, S2 is resumed, unless the transfer comes first', async (t) => {
  const project = await setUpRun(t);
  const { H, S, as, move } = project;
  const taking = (point) => as(ID('S3', 2))('takeover', point);
  ok(await project.hand());
  await S.endTurn();
  move('UPDATE handover SET deadline = ?', Date.now() + 20_000);
  assert.equal((await taking(BEFORE_STOP)).signal, 'SIGKILL');
  const [{ stopping, deadline }] = await project.rows('handover');
  assert.equal(deadline - stopping, 60_000);
  assert.equal((await taking(STOPPED)).signal, 'SIGKILL');
  const status = (now) => H('status', preload(CLOCK(now)));
  ok(await status(deadline - 1));
  assert.deepEqual(await project.given(), ['open']);
  refused(await H('resume', 'S2'), 'handing-over', /S3 takes its job over/);
  ok(await status(deadline));
  assert.deepEqual(await project.given(), ['given-up']);
  ok(await H('resume', 'S2'));
  await project.carries('S2', 2);
  // The deadline passes during the stop, and nobody has looked at it yet.
  ok(await project.hand({}, ID('S2', 2)));
  await S.endTurn();
  const late = as(ID('S4', 3))('takeover', { POINT: 'stopped:SIGSTOP' });
  await paused(late);
  project.expire();
  late.child.kill('SIGCONT');
  ok(await late);
  await project.carries('S4', 2);
});

test('a run: a turn that begins once the takeover was cut is not cut in its turn, and a report then ends the handover', async (t) => {
  const project = await setUpRun(t);
  const { H, S, as } = project;
  const taking = (address, attempt, point) => as(ID(address, attempt))('takeover', point ?? {});
  ok(await project.hand());
  await S.endTurn();
  assert.equal((await taking('S3', 2, BEFORE_STOP)).signal, 'SIGKILL');
  await S.type('One more thing.');
  const waiting = taking('S3', 2);
  await pause(1000);
  assert.deepEqual([waiting.child.exitCode, project.fake.groups()], [null, ['S1-1', 'S2-1', 'S3-2']]);
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'no disk' }));
  await S.endTurn();
  refused(await waiting, 'given-up');
  ok(await H('status'));
  assert.equal((await project.session('S2')).state, 'reported');
  ok(await project.O.jorch('ack', 'S2', '--send-back', 'go on'));
  ok(await project.hand());
  await S.endTurn();
  assert.equal((await taking('S4', 2, BEFORE_STOP)).signal, 'SIGKILL');
  await S.type('One more thing.');
  const last = taking('S4', 2);
  await S.endTurn();
  ok(await last);
  await project.carries('S4');
});

test('a run: no transfer while the former session cannot be stopped; two takeovers at once then make one', async (t) => {
  const project = await setUpRun(t);
  ok(await project.hand());
  await project.S.endTurn();
  const take = project.as(ID('S3', 2));
  project.fake.set({ stuck: 'S2' });
  const failed = await take('takeover');
  assert.deepEqual([failed.code, await project.given()], [1, ['open']]);
  assert.match(failed.stderr, /the group of S2 does not stop/);
  project.fake.set({});
  const first = take('takeover', cut('takeover:before', 'SIGSTOP'));
  await paused(first);
  const second = take('takeover'); // it still reads the handover as open, then waits for the registry
  await pause(1000);
  first.child.kill('SIGCONT');
  for (const one of await Promise.all([first, second])) assert.match(ok(one).stdout, /^note of S2/m);
  assert.deepEqual(await project.given(), ['transferred']);
  await project.carries('S3');
});

test('a run whose two sessions are dead: past the deadline, JORCH is told of both by its own wait, and only the former one is resumed', async (t) => {
  const project = await setUpRun(t);
  const { O } = project;
  ok(await project.hand());
  await project.die('S2');
  assert.doesNotMatch(ok(await O.jorch('status')).stderr, /interrupted/, 'its relief can still be made');
  await project.die('S3');
  project.expire();
  const { code, stderr } = await project.as(ID('S1', 1))('wait', '--hook', '86400');
  assert.equal(code, 2);
  assert.match(stderr, /^notice \d+: interrupted S2\nS2 no longer runs[^]*jorch resume S2$/m);
  assert.match(stderr, /^notice \d+: interrupted S3$/m);
  refused(await O.jorch('resume', 'S3'), 'given-up');
  assert.match(ok(await O.jorch('resume', 'S2')).stdout, /^S2 goes on/);
  await project.carries('S2', 2);
});

test('a run: every act, tried by both sessions: none is taken from the two but what gives no right', async (t) => {
  const project = await setUpRun(t);
  const registry = project.registry();
  ok(await project.hand());
  const all = () => tried(registry, ['S2', 1], ['S3', 2]);
  assert.deepEqual(all(), rights(0));
  await project.S.endTurn();
  ok(await project.N.jorch('takeover'));
  // Closed, the former one is refused even what its harness says.
  assert.deepEqual(all(), Object.fromEntries(Object.entries(rights(1)).map(([act, taken]) => [act, `0${taken[1]}`])));
});
