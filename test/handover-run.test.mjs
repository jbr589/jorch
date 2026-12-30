// The relief of a run by a new session: same run, same task, same worktree. `S1` is the orchestrator and `S2` the run of `hello`, which
// hands over to `S3`. T stops `S2` at the transfer, so everything that could refuse it has to do so before.
import { seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { DELIVERY_DELAY as D } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { MODELS, NOTHING, WORK, begun, ok, planText, refused, startProject, testFile, until } from './helpers/e2e.mjs';

const ID = (address, attempt) => ({ JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });
const NOTE = 'Look at the parser.';
const TWO = { 'p.md': planText(), 'q.md': planText('other') };
const TASK = { id: 'b1', type: 'shell', status: 'running', description: 'the server', command: 'npm start' };

async function setUp(t, files) {
  const project = await startProject(t, files);
  await project.launch();
  const { harness } = project;
  const move = (sql, ...values) => seed(project.registry(), (tx) => void tx.run(sql, ...values));
  const own = {
    ...project,
    move,
    N: harness('S3'),
    hand: (from = 'S2', note = NOTE) => harness(from).jorch('handover', '--note', project.text(note)),
    // From one session to the next. Returns what `jorch takeover` gives to the new one.
    async relieve(from = 'S2', to = 'S3', note = NOTE) {
      ok(await own.hand(from, note));
      await harness(from).endTurn();
      return ok(await harness(to).jorch('takeover'));
    },
    expire: () => move("UPDATE handover SET deadline = 0 WHERE state = 'open'"),
    dead: (address) => until(`the end of ${address}`, async () => !project.fake.groups().some((name) => name.startsWith(`${address}-`))),
    states: async () => (await project.rows('session')).map(({ address, state }) => `${address} ${state}`),
    handovers: async () => (await project.rows('handover')).map(({ outgoing, incoming, state }) => `${outgoing} ${incoming} ${state}`),
    carrier: async () => (await project.rows('run')).map(({ session, live }) => `${session} ${live}`),
    open: async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind && !row.handled),
    // A choice that a session words itself, answered by the human, or left open.
    async choose(address, subject, option) {
      const options = [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }];
      const file = project.text(JSON.stringify({ about: 'hello', subject, question: `Which ${subject}?`, options }));
      const asked = JSON.parse(ok(await harness(address).jorch('gate', 'ask', 'arbitration', '--file', file)).stdout);
      if (option) await harness(address).answer(asked, option);
      ok(await project.H('gate', 'list')); // judged
      return asked;
    },
    // A second failure, and the question that it asks.
    async failTwice(address = 'S2') {
      const asked = [];
      for (const reason of ['no idea', 'still none']) {
        ok(await harness(address).jorch('task', 'start'));
        asked.push(ok(await harness(address).jorch('task', 'failed', reason)).stdout);
      }
      return JSON.parse(asked[1].slice(asked[1].indexOf('{')));
    },
    // The work of `address` in the worktree of the first one, to its merge.
    async land(address, files) {
      const head = project.commit(files);
      assert.match(ok(await harness(address).jorch('task', 'check')).stdout, new RegExp(`^green: ${head}\n`));
      ok(await harness(address).jorch('integrate', '--review', project.review(head, address)));
      return head;
    },
  };
  return own;
}

function inOrder(text, ...parts) {
  let at = 0;
  for (const part of parts) {
    const found = text.slice(at).search(part);
    assert.ok(found >= 0, `${part} is not there, or too early, in:\n${text}`);
    at += found + 1;
  }
}

// ---- The path ----

test('the whole way: merges of both, files as they were, one slot, one attempt, and the worktree goes with the last one', async (t) => {
  const project = await setUp(t);
  const { H, O, S, N, fake, path, inTree } = project;
  ok(await S.jorch('task', 'start'));
  await project.land('S2', { ...WORK, 'NOTES.md': 'out of the scope\n' });
  // Modified, staged, staged then modified, untracked, none of them text for git.
  project.write({ 'src/hello.mjs': 'half\0 done\r\n', 'src/staged.mjs': 'a\n', 'src/both.mjs': 'b\n' });
  inTree('S2', 'add', 'src/staged.mjs', 'src/both.mjs');
  project.write({ 'src/both.mjs': 'c\n', 'test/new.test.mjs': '\u00e9\0' });
  const files = ['src/hello.mjs', 'src/staged.mjs', 'src/both.mjs', 'test/new.test.mjs'];
  const print = () => [inTree('S2', 'status', '--porcelain'), inTree('S2', 'ls-files', '--stage'),
    ...files.map((name) => createHash('sha256').update(readFileSync(join(path(), name))).digest('hex'))];
  const trace = await S.detach();
  const [before, task, plan] = [print(), await project.rows('task'), await project.plan()];

  assert.match(ok(await project.hand()).stdout, /^S3 takes over as soon as you have ended your turn/);
  const [run] = project.startedIn('S3');
  assert.equal(run.cwd, path());
  inOrder(run.prompt, /^You are session S3 of jorch\. You relieve S2, which runs the plan hello \(p\.md, revision \w{40}\)\.$/m,
    /^Run jorch takeover, again .*outgoing-busy.*S2 holds the job\.$/m, /jorch:run/, /git cat-file blob \w{40}$/m,
    /^Your worktree is .*\/worktrees\/S2, on the branch S2, made from the trunk dev: write nowhere else\.$/m);
  const during = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual(during.sessions.map(({ address, run, relieves }) => [address, run?.plan ?? null, relieves]),
    [['S1', null, undefined], ['S2', 'hello', undefined], ['S3', null, 'S2']]);
  assert.equal(during.slots.used, 1);
  assert.match(ok(await H('status')).stdout, /^S3 run HELLO: active, relieves S2[^]*^slots: 1 of 3, held by S2 \(hello\)$/m);
  assert.deepEqual([await project.carrier(), (await project.rows('worktree')).length], [['S2 1'], 1]);
  await S.endTurn();
  // What the orchestrator is given now, under an attempt number equal to the one of S2, is no turn of S2 that begins.
  project.move("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'worktree-kept', 'x', 'x')");
  assert.match(ok(await O.jorch('status')).stderr, /worktree-kept x/);
  const { stdout } = ok(await N.jorch('takeover'));
  assert.deepEqual([print(), await project.rows('task'), await project.plan()], [before, task, plan]);
  assert.deepEqual([await project.states(), await project.carrier()], [['S1 active', 'S2 closed', 'S3 active'], ['S3 1']]);
  assert.deepEqual(fake.groups(), ['S1-1', 'S3-2']);
  const { size } = statSync(trace);
  await pause(200);
  assert.equal(statSync(trace).size, size, 'a detached child of the former one writes nothing more');
  inOrder(stdout, /^S3 run HELLO: active(?!, relieves)/m, /^slots: 1 of 3, held by S3 \(hello\)$/m,
    /^task: done, 0 of 2 tries failed$/m,
    /^files not committed: .*src\/both\.mjs.*test\/new\.test\.mjs$/m, /^commits since the base \w{12}:\n {2}> \w+ work$/m,
    /^decided by the human in S2, /m, /^files of S2: .*\/out\/S2$/m, /^note of S2, written at .*:\n {2}> Look at the parser\.$/m);
  assert.doesNotMatch(stdout, /^S2 |^lapsed at|after its note/m);
  assert.equal(ok(await N.jorch('takeover')).stdout, stdout, 'run again, it prints the same');

  const head = await project.land('S3', { 'src/hello.mjs': WORK['src/hello.mjs'], 'test/new.test.mjs': testFile('new') });
  assert.equal((await project.rows('integration')).filter(({ session, state }) => session === 'S3' && state === 'integrated').length, 2);
  ok(await project.report({ SHA: head }, 'S3'));
  assert.match((await project.rows('report'))[0].anomalies, /outside the scope: NOTES\.md/, 'the merge of S2 is counted too');
  await N.endTurn();
  assert.partialDeepStrictEqual(await project.plan(), { state: 'done', attempts: 1 });
  ok(await O.jorch('ack', 'S3'));
  assert.match(ok(await O.jorch('close', 'S3')).stdout, /^S3 is closed\nused: \d+ min, at least 0 tokens read, 0 written; no estimate\n$/);
  assert.deepEqual(project.left('S2'), NOTHING);
  assert.equal((await project.rows()).filter(({ act }) => act === 'removed').length, 1);
  assert.deepEqual((await project.rows('worktree')).map(({ session, state }) => `${session} ${state}`), ['S3 removed']);
  // Reopened, it finds the folder and the branch of the first one again.
  ok(await H('reopen', 'S3'));
  assert.match(project.startedIn('S3').at(-1).prompt, /worktrees\/S2, on the branch S2: write/);
});

test('each run and the orchestrator hand over at the same time: as many transfers, and what each one waits for is its own', async (t) => {
  const project = await setUp(t, TWO);
  const { O, S, harness } = project;
  await project.go('q.md');
  ok(await O.jorch('launch', 'other'));
  const all = [['S1', 1], ['S2', 1], ['S3', 1]];
  for (const one of await Promise.all(all.map(([address]) => project.hand(address)))) ok(one);
  const [relieved, relieving] = [(await project.rows('handover')).map(({ outgoing }) => outgoing), ['S4', 'S5', 'S6']];
  await Promise.all([O, S, harness('S3')].map((one) => one.endTurn()));
  const attempts = (await project.rows('session')).slice(3).map(({ attempt }) => attempt);
  const taking = relieving.map((address, index) => project.as(ID(address, attempts[index]))('takeover'));
  for (const one of await Promise.all(taking)) ok(one);
  const heir = (address) => relieving[relieved.indexOf(address)];
  assert.deepEqual((await project.rows('lease')).map(({ session, state }) => `${session} ${state}`), ['S1 relieved', `${heir('S1')} active`]);
  assert.deepEqual(await project.carrier(), [`${heir('S2')} 1`, `${heir('S3')} 1`]);
  assert.deepEqual((await project.states()).slice(0, 3), ['S1 relieved', 'S2 closed', 'S3 closed']);
});

// ---- What it is told ----

test('the choices of the human, before and after the note, reach every later session, and wake nobody', async (t) => {
  const project = await setUp(t);
  const { O, S, N } = project;
  await project.choose('S2', 'port', 'One (Recommended)');
  await S.type('Keep the old parser.');
  ok(await S.jorch('decide', '--about', 'hello', '--subject', 'parser', '--words', 'Keep the old parser.'));
  await project.choose('S2', 'name');
  ok(await project.hand());
  await project.choose('S2', 'colour', 'Two');
  await S.type('And be quick.');
  await S.endTurn();
  const { stdout, stderr } = ok(await N.jorch('takeover'));
  inOrder(stdout, /^decided by the human in S2, /m, /^G2 .*"port"/m, /^ {2}answer: "One \(Recommended\)"/m, /entry: "Keep the old parser\."/,
    /^G5 .*"colour"/m, /^ {2}given after the note$/m, /^lapsed at the transfer, .* at once /m, /^G4 .*"name"/m,
    /^ {2}option: "Two": "The second\."$/m, /^the human wrote in S2 after its note$/m);
  assert.doesNotMatch(stdout, /^G1 /m, 'the go of its plan is in the state');
  assert.doesNotMatch(stderr, /gate-/);
  const told = (await project.rows('notice')).filter(({ kind }) => kind === 'gate-decided');
  assert.deepEqual(told.map(({ recipient, object, handled }) => `${recipient} ${object} ${handled}`), ['S0 G1 1', 'S0 G2 1', 'S0 G5 1']);
  assert.doesNotMatch(ok(await O.jorch('status')).stderr, /gate-decided/);
  assert.match(ok(await O.jorch('gate', 'list')).stdout, /^G5 arbitration decided[^\n]*on "colour"/m);
  // Asked again, answered in the new window; the third session reads all of it.
  await project.choose('S3', 'name', 'Two');
  const next = (await project.relieve('S3', 'S4', 'Go on.')).stdout;
  inOrder(next, /^decided by the human in S2, S3, /m, /^G2 .*"port"/m, /Keep the old parser/, /^G5 .*"colour"/m, /^G6 .*"name"/m, /> Go on\.$/m);
  assert.doesNotMatch(next, /^lapsed at/m);
});

test('the status lists under a run what the human answered there, also during a handover and after it', async (t) => {
  const project = await setUp(t);
  const { H, S, N } = project;
  const lines = async () => ok(await H('status')).stdout.split('\n').filter((line) => /decided there|^S\d/.test(line));
  const answers = async () => JSON.parse(ok(await H('status', '--json')).stdout).sessions
    .map(({ address, decided }) => [address, decided]);
  assert.deepEqual(await answers(), [['S1', undefined], ['S2', []]], 'none before');
  await project.choose('S2', 'cut\nS9 it', 'One (Recommended)');
  await project.choose('S2', 'place', 'Two');
  await project.choose('S2', 'open');
  const [cut, place] = ['G2 cut S9 it "One"', 'G3 place "Two"'];
  const shown = await lines();
  assert.match(shown.at(-2), /^S2 /, shown.join('\n'));
  assert.equal(shown.at(-1), `  decided there: ${cut}; ${place}`, 'one line, under the run');
  ok(await project.hand());
  const during = await lines();
  assert.deepEqual(during.filter((line) => line.includes('decided there')), [`  decided there: ${cut}; ${place}`], during.join('\n'));
  await S.endTurn();
  ok(await N.jorch('takeover'));
  await project.choose('S3', 'colour', 'One (Recommended)');
  const after = await lines();
  assert.deepEqual(after.filter((line) => line.includes('decided there')), [`  decided there: ${cut}; ${place}; G5 colour "One"`]);
  assert.match(after[after.findIndex((line) => line.includes('decided there')) - 1], /^S3 /);
  const own = (await answers()).find(([address]) => address === 'S3')[1];
  assert.deepEqual(own[0], { gate: 2, type: 'arbitration', subject: 'cut\nS9 it', answer: 'One' });
});

test('a merge that JORCH has to settle, and has not read, is given to it under the new address', async (t) => {
  const project = await setUp(t);
  const { O, git } = project;
  git('branch', '-f', 'dev', await project.ready()); // landed by hand
  refused(await project.integrate(), 'conflict');
  await project.relieve();
  assert.deepEqual((await project.open('integration-blocked')).map(({ recipient, object }) => `${recipient} ${object}`), ['S0 S3']);
  assert.match(ok(await O.jorch('status')).stderr, /^notice \d+: integration-blocked S3$/m);
});

test('a third session after a first failure: its red result is told, and one more failure asks the human, in its window', async (t) => {
  const project = await setUp(t, { 'p.md': planText('hello', { criterion: ['test', '-e', 'src/right.mjs'] }) });
  const { O, S } = project;
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'hear them'); // for JORCH alone
  ok(await S.jorch('task', 'start'));
  const head = project.commit(WORK);
  assert.match(ok(await S.jorch('task', 'check')).stdout, /^red: /);
  const red = new RegExp(`^task: failed, 1 of 2 tries failed\nwho writes next: a fresh agent\nred at ${head}:\n {2}> the criterion ended with 1`, 'm');
  const { stdout } = await project.relieve();
  assert.match(stdout, red);
  assert.doesNotMatch(stdout, /hear them/);
  assert.match((await project.relieve('S3', 'S4')).stdout, /^task: failed, 1 of 2 tries failed$/m);
  const L = project.harness('S4');
  ok(await L.jorch('task', 'start'));
  const asked = ok(await L.jorch('task', 'failed', 'no idea')).stdout;
  await L.answer(JSON.parse(asked.slice(asked.indexOf('{'))), 'Abandon the plan');
  ok(await project.H('gate', 'list'));
  assert.match(ok(await project.O.jorch('abandon', 'S4')).stdout, /^S4 is closed\. Only the human removes what is kept: .*worktrees\/S2/);
  assert.equal((await project.plan()).state, 'abandoned');
});

// ---- Items, requests, instructions ----

test('open requests, in both directions, take the new address; an answer not read is given again, and a done waits for them', async (t) => {
  const project = await setUp(t);
  const { O, S, N, text, harness } = project;
  await project.ready();
  ok(await project.integrate());
  const send = async (from, to, type, words) => ok(await from.jorch('request', to, type, '--file', text(words)));
  await send(S, 'JORCH', 'question', 'Which port?'); // Q1, answered before the handover
  await send(S, 'JORCH', 'question', 'Which name?'); // Q2
  await send(S, 'JORCH', 'act', 'Tell the other run.'); // Q3
  await send(O, 'hello', 'question', 'Is it slow?'); // Q4
  await send(O, 'hello', 'act', 'Write it down.'); // Q5
  ok(await O.jorch('answer', '1', '--file', text('8080')));
  assert.match(ok(await S.jorch('status')).stderr, /request Q4[^]*request Q5[^]*answer Q1/, 'given to the former one');
  const { stdout, stderr } = await project.relieve();
  inOrder(stdout, /^request Q2 \(question\) from hello \(S3\) to JORCH: open/m, /^request Q3 \(act\) from hello \(S3\)/m,
    /^request Q4 \(question\) from JORCH to hello \(S3\)/m, /^request Q5 /m);
  assert.deepEqual([...stderr.matchAll(/^notice \d+: (.*)$/gm)].map(([, what]) => what), ['request Q4', 'request Q5', 'answer Q1']);
  const ends = async () => (await project.rows('request')).map(({ sender, addressee, state }) => `${sender} ${addressee} ${state}`);
  assert.deepEqual(await ends(), ['S3 S0 answered', 'S3 S0 open', 'S3 S0 open', 'S0 S3 open', 'S0 S3 open']);
  const [{ id }] = await project.open('answer');
  refused(await project.report({}, 'S3'), 'pending', new RegExp(`jorch ack ${id}; Q4 waits.*Q5 waits.*your question Q2 is open`));
  ok(await N.jorch('ack', String(id)));
  for (const one of ['4', '5']) ok(await N.jorch('answer', one, '--file', text('Yes.')));
  ok(await N.jorch('request', '--withdraw', '2'));
  ok(await project.report({}, 'S3'));
  assert.deepEqual((await ends()).slice(1), ['S3 S0 withdrawn', 'S3 S0 open', 'S0 S3 answered', 'S0 S3 answered']);
  assert.match(ok(await harness('S1').jorch('status')).stderr, /hello \(S3\) answers Q4/);
});

test('an instruction and the notes of the plan are given to the new one, which acknowledges it; nobody says that S2 is late', async (t) => {
  const project = await setUp(t);
  const { H, S, N, text } = project;
  await project.instruct({ words: 'no push today', scope: ['hello'], blocks: 'push' });
  ok(await S.jorch('ack', 'I1'));
  ok(await H('note', 'hello', '--file', text('The parser moved.')));
  assert.match(ok(await S.jorch('status')).stderr, /The parser moved/);
  const { stderr } = await project.relieve();
  assert.match(stderr, /^notice \d+: instruction I1$[^]*> no push today[^]*> The parser moved\./m);
  refused(await N.jorch('task', 'start'), 'unacknowledged');
  await N.endTurn();
  project.later(3 * D);
  ok(await H('status'));
  assert.deepEqual((await project.open('late')).map(({ object }) => object), ['S3']);
  ok(await N.jorch('ack', 'I1'));
  ok(await N.jorch('task', 'start'));
});

// ---- When the former one is at rest ----

test('a task in the background that never ends: no transfer, then given up with its name, and the former one goes on', async (t) => {
  const project = await setUp(t);
  const { H, S } = project;
  ok(await project.hand());
  await S.endTurn([TASK]);
  const taking = project.as(ID('S3', 2))('takeover');
  await pause(1500);
  assert.deepEqual([taking.child.exitCode, await project.handovers()], [null, ['S2 S3 open']]);
  project.expire();
  refused(await taking, 'given-up');
  ok(await H('status'));
  assert.deepEqual([await project.handovers(), project.fake.groups()], [['S2 S3 given-up'], ['S1-1', 'S2-1']]);
  assert.match(ok(await S.jorch('task', 'start')).stderr, /handover-failed S2\nS3 .* in time\. What runs in S2: turn over, background .*npm start/);
  // Once it is over, it wakes its session, whose next turn ends with nothing left.
  ok(await project.hand());
  await S.endTurn();
  ok(await project.harness('S4').jorch('takeover'));
});

test('a check or a merge under way refuses the handover, and holds the transfer back when it began after it, even of a dead one', async (t) => {
  const project = await setUp(t);
  const { S, N } = project;
  await project.ready();
  ok(await project.integrate());
  const hold = (table) => project.move(`UPDATE ${table} SET holder = ?, deadline = ?`, identity(), Date.now() + 600_000);
  const free = (table) => project.move(`UPDATE ${table} SET holder = NULL, deadline = NULL`);
  for (const table of ['task', 'integration']) {
    hold(table);
    refused(await project.hand(), 'in-progress', /a check, a writing by OpenCode or a merge of S2 is under way/);
    free(table);
  }
  assert.deepEqual([await project.states(), await project.handovers()], [['S1 active', 'S2 active'], []]);
  ok(await project.hand());
  await S.endTurn();
  hold('task');
  const taking = N.jorch('takeover');
  await pause(1000);
  assert.ok(project.fake.groups().includes('S2-1'), 'not stopped');
  hold('integration');
  free('task');
  await S.die();
  await pause(500);
  assert.deepEqual(await project.handovers(), ['S2 S3 open']);
  free('integration');
  ok(await taking);
  assert.deepEqual(await project.carrier(), ['S3 1']);
});

test('a check that waits behind the merge of another run is work in the background: no transfer before its result', async (t) => {
  const project = await setUp(t, TWO);
  const { O, S } = project;
  await project.go('q.md');
  ok(await O.jorch('launch', 'other'));
  ok(await S.jorch('task', 'start'));
  const head = project.commit(WORK);
  project.move(`INSERT INTO integration (session, run, head, holder, deadline) VALUES ('S3', 2, 'x', ?, ?)`, identity(), Date.now() + 600_000);
  ok(await project.hand());
  const checking = S.jorch('task', 'check');
  await S.endTurn([{ ...TASK, command: 'jorch task check' }]);
  const taking = project.as(ID('S4', 2))('takeover');
  await pause(1500);
  assert.deepEqual([taking.child.exitCode, await project.handovers()], [null, ['S2 S4 open']]);
  project.move("UPDATE integration SET state = 'refused', holder = NULL");
  assert.match(ok(await checking).stdout, new RegExp(`^green: ${head}`));
  assert.deepEqual(await project.handovers(), ['S2 S4 open']);
  await S.type('The check is over.', { origin: 'task-notification' });
  await S.endTurn();
  assert.match(ok(await taking).stdout, /^task: done, /m);
});

test('a turn that the human stops leaves what works in the background: no transfer before its end, and an empty list proves nothing', async (t) => {
  const project = await setUp(t);
  const { S } = project;
  const background = async () => (await project.session('S2')).background;
  await S.endTurn();
  await S.type('Have the server started.');
  await S.interrupt();
  assert.equal(await background(), null, 'this turn may have started something');
  ok(await project.hand());
  await S.endTurn([TASK]);
  const taking = project.as(ID('S3', 2))('takeover');
  await S.type('How far are you?');
  await S.interrupt();
  await pause(1500);
  assert.deepEqual([taking.child.exitCode, await project.handovers(), JSON.parse(await background())], [null, ['S2 S3 open'], [TASK]]);
  assert.ok(project.fake.groups().includes('S2-1'), 'not stopped');
  await S.type('The server is stopped.', { origin: 'task-notification' });
  await S.endTurn();
  ok(await taking);
  assert.deepEqual(await project.carrier(), ['S3 1']);
});

test('a turn that ends on an error, and a dead harness, tell nothing of the background: the transfer goes on', async (t) => {
  const project = await setUp(t);
  const { S, N, harness } = project;
  ok(await project.hand());
  await S.failTurn('overloaded');
  ok(await N.jorch('takeover'));
  ok(await project.hand('S3'));
  await N.endTurn([TASK]);
  await N.die();
  ok(await harness('S4').jorch('takeover'));
  assert.deepEqual([await project.carrier(), project.fake.groups()], [['S4 1'], ['S1-1', 'S4-3']]);
  assert.deepEqual((await project.open('turn-failed')), []);
});

// ---- What the human decides meanwhile ----

test('the go withdrawn while the takeover waits: given up, and S2 lives, commits and reports', async (t) => {
  const project = await setUp(t);
  const { H, S } = project;
  ok(await project.hand());
  const taking = project.as(ID('S3', 2))('takeover');
  await until('its first look', async () => (await project.session('S3')).turn_at);
  await pause(500);
  ok(await H('gate', 'withdraw', 'hello'));
  ok(await H('status'));
  assert.deepEqual([await project.handovers(), project.fake.groups()], [['S2 S3 given-up'], ['S1-1', 'S2-1']]);
  refused(await taking, 'given-up', /S2 is not to be relieved any more/);
  const { stderr } = ok(await S.jorch('status'));
  assert.match(stderr, /go-withdrawn hello[^]*S3 does not relieve S2, which keeps its job: plan hello has no go any more/);
  assert.match(stderr, /does not relieve .*\nNext: commit, and report blocked$/m);
  refused(await project.hand(), 'no-go', /report blocked/);
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'no go any more' }));
  refused(await project.hand(), 'reported');
});

test('the go withdrawn once the stop has begun, or once S2 is dead: the transfer goes on, and the new one is told', async (t) => {
  for (const dead of [false, true]) {
    await t.test(dead ? 'S2 is dead' : 'S2 is dying, and JORCH looks', async (t) => {
      const project = await setUp(t);
      const { H, O, S, N } = project;
      ok(await project.hand());
      await S.endTurn();
      let taking;
      if (dead) await S.die();
      else {
        taking = project.as(ID('S3', 2))('takeover', { POINT: 'stop:SIGSTOP' });
        await until('the stop begins', async () => (await project.rows('handover'))[0].stopping);
      }
      ok(await H('gate', 'withdraw', 'hello'));
      for (let looks = 3; looks; looks--) ok(await O.jorch('status'));
      assert.deepEqual(await project.handovers(), ['S2 S3 open']);
      taking?.child.kill('SIGCONT');
      const { stderr } = ok(await (taking ?? N.jorch('takeover')));
      assert.match(stderr, /^notice \d+: go-withdrawn hello /m);
      assert.deepEqual([await project.carrier(), (await project.plan()).state], [['S3 1'], 'no go']);
      refused(await N.jorch('task', 'start'), 'no-go');
      ok(await project.report({ Verdict: 'blocked', 'Open points': 'no go any more' }, 'S3'));
    });
  }
});

test('"Abandon the plan", answered while S2 is being relieved, alive or dead before it is judged: JORCH carries it out on S2', async (t) => {
  for (const dead of [false, true]) {
    await t.test(dead ? 'dead, not judged' : 'alive', async (t) => {
      const project = await setUp(t);
      const { O, S } = project;
      const asked = await project.failTwice();
      ok(await project.hand());
      await S.answer(asked, 'Abandon the plan');
      await (dead ? S.die() : S.endTurn());
      if (dead) {
        // Killed before its harness has written who answered.
        const { path } = (await project.rows('transcript')).find(({ session }) => session === 'S2');
        writeFileSync(path, readFileSync(path, 'utf8').trim().split('\n').slice(0, -1).join('\n'));
      }
      // Its 90 seconds pass 200 times faster: one that waits for the answer to be judged says so, instead of never ending.
      const fast = 'const at = Date.now(); Date.now = () => at + Math.round(performance.now() * 200);';
      const env = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(fast)}` };
      refused(await project.as(ID('S3', 2))('takeover', env), 'given-up'); // not in the group of S3, which this may stop
      assert.match(ok(await O.jorch('status')).stderr, /run jorch abandon S2/);
      assert.deepEqual(await project.handovers(), ['S2 S3 given-up']);
      assert.match((await project.rows('handover'))[0].reason, /^the human has decided "Abandon the plan": .* on S2$/);
      assert.match((await project.open('handover-failed'))[0].text, /\nNext: report blocked$/);
      if (!dead) refused(await project.hand(), 'already-decided', /JORCH carries it out on S2/);
      ok(await O.jorch('abandon', 'S2'));
      assert.equal((await project.plan()).state, 'abandoned');
      assert.deepEqual(project.fake.groups(), ['S1-1']);
    });
  }
});

test('"Abandon the plan", answered in S2 once a takeover had begun its stop: JORCH can still carry it out', async (t) => {
  // S2 lives and has another turn: its group did not stop, or the takeover was killed just before.
  const ways = [
    ['the stop has failed', { stuck: 'S2' }, {}, { code: 1, signal: null }],
    ['the takeover was killed', {}, { POINT: 'stop:SIGKILL' }, { code: null, signal: 'SIGKILL' }],
  ];
  for (const [name, options, point, cut] of ways) {
    await t.test(name, async (t) => {
      const project = await setUp(t);
      const { O, S, fake } = project;
      const asked = await project.failTwice();
      ok(await project.hand());
      await S.endTurn();
      fake.set(options);
      assert.partialDeepStrictEqual(await project.as(ID('S3', 2))('takeover', point), cut);
      fake.set({});
      assert.ok((await project.rows('handover'))[0].stopping);
      await S.type('One more thing.');
      await S.answer(asked, 'Abandon the plan');
      await S.endTurn();
      refused(await project.as(ID('S3', 2))('takeover'), 'given-up');
      assert.match(ok(await O.jorch('status')).stderr, /run jorch abandon S2/);
      assert.deepEqual([await project.handovers(), fake.groups()], [['S2 S3 given-up'], ['S1-1', 'S2-1']]);
      ok(await O.jorch('abandon', 'S2'));
      assert.equal((await project.plan()).state, 'abandoned');
    });
  }
});

test('an answer that cannot be judged yet: S2 is not stopped for a transfer that would wait, stop begun or not', async (t) => {
  for (const cut of [false, true]) {
    await t.test(cut ? 'a takeover was killed before the stop' : 'before any stop', async (t) => {
      const project = await setUp(t);
      const { S, move } = project;
      const asked = await project.failTwice();
      ok(await project.hand());
      await begun(project); // the first turn of S3 judges what is answered, before the options are broken below
      if (cut) {
        await S.endTurn();
        assert.equal((await project.as(ID('S3', 2))('takeover', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
        await S.type('One more thing.');
      }
      await S.answer(asked, 'Abandon the plan');
      const [{ id, options }] = (await project.rows('gate')).filter(({ tool_use: call, state }) => call && state === 'asked');
      move("UPDATE gate SET options = 'not JSON' WHERE id = ?", id);
      await S.endTurn();
      const taking = project.as(ID('S3', 2))('takeover');
      await pause(1500); // several looks, none of which writes anything
      const [{ stopping }] = await project.rows('handover');
      assert.deepEqual([project.fake.groups().includes('S2-1'), stopping !== null], [true, cut]);
      move('UPDATE gate SET options = ? WHERE id = ?', options, id);
      refused(await taking, 'given-up');
      assert.ok(project.fake.groups().includes('S2-1'));
    });
  }
});

test('a run whose done report is sent back hands nothing over: it is told that only its report is left', async (t) => {
  const project = await setUp(t);
  const { O, S } = project;
  await project.finish();
  ok(await O.jorch('ack', 'S2', '--send-back', 'say what the test proves'));
  await S.think(212_345);
  const { stderr } = ok(await S.jorch('status'));
  assert.match(stderr, /: context 200000\n.*\nNext: only the report is left: correct it, then jorch report$/m);
  const refusal = await project.hand();
  refused(refusal, 'plan-done', /plan hello is done: only the report is left: correct it, then jorch report/);
  assert.doesNotMatch(stderr + refusal.stderr, /jorch handover|has no go any more|report blocked/);
  assert.deepEqual(await project.handovers(), []);
});

test('S2 has reported meanwhile: the handover is given up, and nothing tells it to go on with its job', async (t) => {
  const project = await setUp(t);
  ok(await project.hand());
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'no disk' }));
  ok(await project.H('status'));
  assert.deepEqual(await project.handovers(), ['S2 S3 given-up']);
  assert.deepEqual(await project.states(), ['S1 active', 'S2 reported', 'S3 closed']);
  assert.deepEqual(await project.open('handover-failed'), []);
});

test('a question about the session that asked it, asked again by the new one, is no longer told as one to ask', async (t) => {
  const project = await setUp(t);
  const { harness } = project;
  const about = async (address) => {
    const options = [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }];
    const file = project.text(JSON.stringify({ about: address, subject: 'port', question: 'Which port?', options }));
    ok(await harness(address).jorch('gate', 'ask', 'arbitration', '--file', file));
  };
  ok(await project.H('talk', 'CHAT'));
  await project.failTwice(); // G2
  await about('S2'); // G3
  const lapsed = (text) => [...text.matchAll(/^(G\d+) arbitration lapsed/gm)].map(([, id]) => id);
  assert.deepEqual(lapsed((await project.relieve('S2', 'S4')).stdout), ['G2', 'G3']);
  await about('S3'); // G4, of the talk: another question
  const again = async () => lapsed(ok(await harness('S4').jorch('takeover')).stdout);
  assert.deepEqual(await again(), ['G2', 'G3']);
  ok(await harness('S4').jorch('gate', 'ask', 'arbitration')); // G5
  assert.deepEqual(await again(), ['G3']);
  await about('S4'); // G6
  assert.deepEqual(await again(), []);
  await harness('S4').endTurn();
  assert.deepEqual(lapsed((await project.relieve('S4', 'S5')).stdout), ['G5', 'G6']);
});

test('the closure that a run had asked for itself, before it was sent back to work, is told to the next one as one to ask', async (t) => {
  const project = await setUp(t);
  const { O, S, N } = project;
  ok(await S.jorch('task', 'start'));
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'no disk' }));
  ok(await S.jorch('gate', 'ask', 'closure'));
  ok(await O.jorch('ack', 'S2', '--send-back', 'there is room again'));
  inOrder((await project.relieve()).stdout, /^lapsed at the transfer, .* at once /m, /^G2 closure lapsed, .*, S2, about "S2" /m,
    /^ {2}question: "Close session S2 \(plan hello\)\?"$/m, /^ {2}option: "Keep it open": /m, /^files of S2: /m);
  // Asked by the new one about itself, it is no longer to be asked.
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'no disk' }, 'S3'));
  ok(await N.jorch('gate', 'ask', 'closure'));
  assert.doesNotMatch(ok(await N.jorch('takeover')).stdout, /^lapsed at/m);
});

// ---- Who closes it ----

test('where the human wrote, or nobody can tell, before the handover: only their closure gate closes the run', async (t) => {
  const ways = {
    human: [({ S }) => S.type('Be quick.'), 'human'],
    unknown: [({ S }) => S.type('Who said that?', { origin: null }), 'human'],
    machine: [({ S }) => S.type('Done.', { origin: 'task-notification' }), null],
  };
  await Promise.all(Object.entries(ways).map(([name, [write, who]]) => t.test(name, async (t) => {
    const project = await setUp(t);
    const { O, N } = project;
    await write(project);
    await project.relieve();
    assert.equal((await project.session('S3')).interactive, Number(Boolean(who)));
    ok(await N.jorch('task', 'start'));
    await project.land('S3', WORK);
    ok(await project.report({}, 'S3'));
    await N.endTurn();
    if (who) {
      refused(await O.jorch('close', 'S3'), 'closure-needed', new RegExp(`wrote: ${who}`));
      await project.gate(N, 'Close it (Recommended)', 'closure');
    }
    assert.match(ok(await O.jorch('close', 'S3')).stdout, /^S3 is closed$/m);
    assert.deepEqual(project.left('S2'), NOTHING);
  })));
});

// ---- What is refused, and what the new one takes from the former one ----

test('a run hands nothing over under an instruction that blocks launches, nor a session without a job: nothing is left', async (t) => {
  const project = await setUp(t);
  const { H, O, S, harness, fake } = project;
  ok(await H('talk', 'CHAT'));
  refused(await project.hand('S3'), 'not-orchestrator');
  await project.instruct({ words: 'nothing starts tonight', blocks: 'launch' });
  refused(await project.hand(), 'instructed', /nothing starts tonight/);
  ok(await S.jorch('ack', 'I1'));
  refused(await project.hand(), 'instructed');
  await project.instruct({ lift: 'I1' });
  // A folder that is no longer the one of the outgoing session: nothing starts in it.
  project.inTree('S2', 'checkout', '-q', '-b', 'mine');
  refused(await project.hand(), 'not-owned', /not on S2/);
  project.inTree('S2', 'checkout', '-q', 'S2');
  assert.deepEqual([fake.groups(), await project.handovers()], [['S1-1', 'S2-1', 'S3-1'], ['S2 S4 given-up']]);
  assert.deepEqual([(await project.states()).at(-1), (await project.plan()).attempts], ['S4 closed', 1]);
  // Reopened, a run has no plan any more.
  ok(await H('abandon', 'S2'));
  ok(await H('reopen', 'S2'));
  refused(await harness('S2').jorch('handover', '--note', project.text(NOTE)), 'not-orchestrator');
  ok(await O.jorch('status'));
});

test('the payer and the permission mode are those of the outgoing run, not those of the present orchestrator', async (t) => {
  const project = await setUp(t);
  const key = join(project.root, 'key');
  writeFileSync(key, 'false-key-of-the-handover-tests\n', { mode: 0o600 });
  ok(await project.H('start', project.repo, '--permission-mode', 'plan', '--api-key-file', key, '--replace'));
  ok(await project.hand());
  assert.partialDeepStrictEqual(await project.session('S4'), { type: 'run', name: 'HELLO', key_file: null, permission_mode: 'manual' });
  await project.S.endTurn();
  ok(await project.harness('S4').jorch('takeover'));
  assert.deepEqual(await project.carrier(), ['S4 1']);
});

test('close, reopen, resume and abandon: the former session and one that is to relieve it get an answer', async (t) => {
  const project = await setUp(t);
  const { H, O, fake } = project;
  // The conversation of a session, brought back by hand in the place of its window.
  const byHand = async (address) => H('status', { CLAUDE_CODE_SESSION_ID: (await project.session(address)).harness_id });
  // Before the transfer.
  ok(await project.hand());
  const report = project.out('report.md', 'S3');
  writeFileSync(report, 'Verdict: blocked\n');
  const early = [['report', report], ['integrate', '--review', 'x'], ['task', 'start'], ['task', 'check']];
  for (const act of early) refused(await project.N.jorch(...act), 'not-yet', /S2 holds the job until you have taken it over/);
  refused(await O.jorch('close', 'S3'), 'not-reported');
  refused(await H('reopen', 'S3'), 'handing-over', /S3 is there to relieve S2/);
  refused(await H('resume', 'S3'), 'handing-over');
  refused(await O.jorch('abandon', 'S3'), 'human-only');
  assert.match(ok(await H('abandon', 'S3')).stdout, /^S3 is closed\nused: \d+ min, at least 0 tokens read, 0 written\n$/);
  assert.deepEqual([await project.handovers(), await project.states(), fake.groups()],
    [['S2 S3 given-up'], ['S1 active', 'S2 active', 'S3 closed'], ['S1-1', 'S2-1']]);
  assert.equal((await project.plan()).state, 'running');
  for (const act of ['resume', 'reopen']) refused(await H(act, 'S3'), 'given-up', /S3 never took the job of S2 over/);
  assert.match(ok(await H('close', 'S3')).stdout, /^S3 is closed\nused: \d+ min, at least 0 tokens read, 0 written\n$/);
  refused(await H('abandon', 'S3'), 'session-closed', /S3 is already closed: look at S2 for its run/);
  refused(await byHand('S3'), 'resumed-by-hand', /S3 does not hold the job: look at S2, and leave this one/);
  // After it, once and twice: each names who has the run now.
  await project.relieve('S2', 'S4');
  await project.relieve('S4', 'S5');
  for (const address of ['S2', 'S4']) {
    for (const act of ['resume', 'reopen']) refused(await H(act, address), 'relieved', new RegExp(`${address} has been relieved: look at S5 for`));
    assert.equal(ok(await O.jorch('close', address)).stdout, `${address} is closed\n`);
    refused(await H('abandon', address), 'session-closed', new RegExp(`${address} is already closed: look at S5 for its run`));
    refused(await byHand(address), 'resumed-by-hand', new RegExp(`${address} does not hold the job: look at S5, and leave this one`));
    refused(await project.as(ID(address, (await project.session(address)).attempt))('report', report), 'no-run');
  }
  // The outgoing one is abandoned: both end, and its work stays.
  ok(await project.hand('S5'));
  assert.deepEqual(fake.groups(), ['S1-1', 'S5-3', 'S6-4']);
  assert.match(ok(await H('abandon', 'S5')).stdout, /^S5 is closed\. Only the human removes what is kept: .*S2/);
  assert.deepEqual([(await project.states()).slice(1).filter((one) => !one.endsWith('closed')), fake.groups()], [[], ['S1-1']]);
  assert.deepEqual((await project.handovers()).at(-1), 'S5 S6 given-up');
  refused(await H('abandon', 'S5'), 'session-closed', /^refused: session-closed: S5 is already closed$/m);
});

test('the session that relieves a run writes at the level of the last go, before and after its transfer', async (t) => {
  const project = await setUp(t, { 'p.md': planText('hello', { level: ['effort: high'] }) });
  const go = (...level) => project.gate(project.O, 'Give the go (Recommended)', 'go', 'p.md', ...level);
  const agent = (address, tier, effort) => assert.deepEqual(project.level(address), ['none none', `${MODELS[tier]} ${effort}`, true]);
  agent('S2', 'standard', 'high');
  await go('--tier', 'deep');
  await project.relieve();
  agent('S3', 'deep', 'high');
  // The one that has it now, resumed, then relieved in its turn.
  await go('--tier', 'fast', '--effort', 'low');
  await project.dies('S3');
  ok(await project.O.jorch('resume', 'S3'));
  agent('S3', 'fast', 'low');
  await project.relieve('S3', 'S4');
  agent('S4', 'fast', 'low');
  // The relief of the orchestrator has none.
  ok(await project.O.jorch('handover', '--note', project.text(NOTE)));
  assert.deepEqual(project.level('S5'), ['none none', `${MODELS.standard} none`, false]);
});

test('the time of a run handed over, twice, counts from the launch of its first session', async (t) => {
  const project = await setUp(t);
  const first = Date.now() - 90 * 60_000;
  project.move("UPDATE event SET at = ? WHERE act = 'launch' AND object = 'S2'", first);
  await project.relieve();
  await project.relieve('S3', 'S4');
  const { sessions } = JSON.parse(ok(await project.H('status', '--json')).stdout);
  assert.equal(sessions.find(({ address }) => address === 'S4').run.since, first);
  assert.match(ok(await project.H('status')).stdout, /; plan hello: running, .* attempts, launched 90 min ago; /);
});
