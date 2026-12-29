// Criteria 1 to 5, 9, 11 and 12 of increment 5, scenario R among them: several runs at a time, from the go to the closure. Only
// `jorch` commands, the orders of the harness and the setting of the human.
import { NOTHING, ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const work = (name) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name) });
const only = (name) => planText(name).replace('["src/**", "test/**"]', JSON.stringify([`src/${name}.mjs`, `test/${name}.test.mjs`]));
const plans = (...names) => Object.fromEntries(names.map((name) => [`${name}.md`, planText(name)]));
const setting = (project, text) => writeFileSync(join(project.state, 'config.json'), text);
const slots = (project, number) => setting(project, JSON.stringify({ slots: number }));
const status = async (project) => ok(await project.H('status')).stdout;
const json = async (project) => JSON.parse(ok(await project.H('status', '--json')).stdout);
const liveRuns = async (project) => (await project.rows('run')).filter((run) => run.live).map((run) => run.session);
const texts = async (project, kind) => (await project.rows('notice')).filter((row) => row.kind === kind).map(({ text }) => text);
// The orchestrator, as a process that a test can stop, or leave waiting.
const main = (project) => project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
const stoppedAt = ({ child }) =>
  until('the pause of the launcher', () => {
    assert.equal(child.exitCode, null, 'the launcher ended before its pause');
    return / T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'));
  });

// The one open `slot-free`, as the lines of its plans; none once nobody has anything to be told.
async function told(project) {
  await status(project); // any command looks at the queue
  const open = (await project.rows('notice')).filter((row) => row.kind === 'slot-free' && !row.handled);
  assert.ok(open.length < 2, 'never two open');
  return open[0]?.text.replaceAll(` (${project.repo})`, '') ?? null;
}

async function finish(project, name, address) {
  await project.ready(work(name), address);
  ok(await project.integrate(address));
  ok(await project.report({}, address));
  await project.harness(address).endTurn();
}

test('three plans, two of them launched at once, a talk beside them: three merges, three closures, nothing left', async (t) => {
  const project = await startProject(t, { 'a.md': only('a'), 'b.md': only('b'), 'c.md': planText('c') });
  const { H, O, git } = project;
  ok(await H('talk', 'CHAT'));
  for (const name of ['a', 'b', 'c']) await project.go(`${name}.md`);
  assert.match(ok(await O.jorch('launch', 'a')).stdout, /^S3 runs a\. See it with: [^\n]+\nwarning: the quota is unknown: it is not read yet\n$/);
  const launched = await Promise.all([H('launch', 'b'), O.jorch('launch', 'c')]);
  const [b, c] = launched.map((result) => ok(result).stdout);
  const addresses = [b, c].map((text) => /^S\d+/.exec(text)[0]);
  assert.deepEqual([...addresses].sort(), ['S4', 'S5']);
  // Only scopes that hold the same files are named, at the launch and in the status.
  assert.match(c, /warning: S3 \(a\) may change the same files: src\/a\.mjs, test\/a\.test\.mjs/);
  assert.doesNotMatch(b, /S3 \(a\)/);
  assert.deepEqual((await json(project)).slots, { used: 3, total: 3 }, 'a talk takes no slot');
  assert.match(await status(project), /\nslots: 3 of 3, held by S3 \(a\), S\d \([bc]\), S\d \([bc]\)\n/);

  const runs = [['a', 'S3'], ['b', addresses[0]], ['c', addresses[1]]];
  await Promise.all(runs.map(([name, address]) => finish(project, name, address)));
  for (const [, address] of runs) ok(await O.jorch('close', address));
  for (const [, address] of runs) assert.deepEqual(project.left(address), NOTHING);
  assert.equal(project.merges(), 3);
  for (const [name] of runs) assert.equal(git('show', `dev:test/${name}.test.mjs`), testFile(name).trim());
  const left = await status(project);
  assert.match(left, /^S1 JORCH: active\n {2}context: unknown\nS2 talk CHAT: active\n/);
  assert.doesNotMatch(left, /slots:|S[3-5] /, 'no run is left');
  // Nothing of it is in a table or a column of its own: the schema has moved since for other reasons.
  const [{ schema }] = await project.rows('meta');
  assert.equal(schema, 10);
});

test('scenario R: two launches for one slot make one run; the other waits, and the orchestrator is told when', async (t) => {
  const project = await startProject(t, plans('a', 'b', 'c', 'd', 'e'));
  const { H, fake } = project;
  const O = main(project);
  slots(project, 1);
  await project.go('a.md');
  await project.go('b.md');
  const calls = ['a', 'b'].map((name) => O('launch', name, { POINT: 'preflight:SIGSTOP' }));
  await Promise.all(calls.map(stoppedAt));
  calls.forEach(({ child }) => child.kill('SIGCONT'));
  const results = await Promise.all(calls);
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 3], results.map(({ stderr }) => stderr).join(''));
  refused(results.find(({ code }) => code === 3), 'no-slot', /by S2 /);
  const winner = results.findIndex(({ code }) => code === 0);
  const [won, lost] = [['a', 'b'][winner], ['a', 'b'][1 - winner]];
  assert.equal((await project.plan(lost)).state, 'queued');
  assert.deepEqual(await liveRuns(project), ['S2']);
  assert.equal(project.heads().match(/^worktree /gm).length, 2);
  assert.equal(project.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/S*'), 'S2');

  // A go given meanwhile says what its plan waits for; one withdrawn takes its plan out of the queue.
  await project.go('c.md');
  assert.match((await texts(project, 'gate-decided')).at(-1), /\nNext: nothing to launch yet: no slot is free, 1 taken of 1, by S2/);
  await project.go('d.md');
  ok(await H('gate', 'withdraw', 'd'));
  refused(await O('launch', 'd'), 'no-go');
  assert.equal(await told(project), null);

  // The run is closed: the plans that can start are named, in the order of their gos.
  await finish(project, won, 'S2');
  ok(await O('close', 'S2'));
  const next = `Next: jorch launch ${lost}, then jorch launch c, until no-slot`;
  assert.equal(await told(project), `the queue, in order:\nplan ${lost} can start\nplan c can start\n${next}`);

  // Abandoned by the human in a terminal: the slot is free, and the wait of the orchestrator says so.
  ok(await O('launch', lost));
  assert.equal(await told(project), null);
  ok(await H('abandon', 'S3'));
  const { stderr } = await O('wait', '--hook', '86400');
  assert.match(stderr, /slot-free \d+\nthe queue, in order:\nplan c [^\n]+ can start\nNext: /);
  ok(await O('ack', /notice (\d+): slot-free/.exec(stderr)[1]));

  // A start that fails gives the slot back, and the plan whose go came meanwhile is named.
  fake.set({ hold: true });
  const failing = O('launch', 'c');
  await until('the reservation of the slot', async () => (await liveRuns(project)).length === 1);
  await project.go('e.md');
  assert.equal(await told(project), null);
  fake.set({ start: 'die' });
  refused(await failing, 'start-failed');
  fake.set({});
  assert.deepEqual(await liveRuns(project), []);
  assert.match(await told(project), /\nplan c can start\nplan e can start\n/);

  // A setting half written holds the orchestrator back, by the name of the file, not the human, who is told.
  setting(project, '{"slots":');
  refused(await O('launch', 'c'), 'bad-config', /config\.json/);
  assert.match(ok(await H('launch', 'c')).stdout, /\nwarning: [^\n]*config\.json/);
  assert.match(await status(project), /^waits for you, config\.json: /);
  slots(project, 1);
  assert.match(ok(await H('launch', 'e')).stdout, /\nwarning: no slot is free, 1 taken of 1, by /);
});

test('a dead run keeps its slot; a plan waits for its prerequisite, then is named; a changed one waits for the human', async (t) => {
  const files = {
    ...plans('base', 'other', 'third'),
    'dep.md': planText('dep', { requires: 'base' }),
    'lost.md': planText('lost', { requires: 'never' }),
    'self.md': planText('self', { requires: 'self' }),
  };
  const project = await startProject(t, files);
  const { H, O } = project;
  refused(await O.jorch('gate', 'ask', 'go', 'self.md'), 'plan-requires');
  for (const name of ['dep', 'lost', 'base', 'other', 'third']) await project.go(`${name}.md`);
  refused(await H('launch', 'dep'), 'prerequisite', /: not done yet: base$/m);
  refused(await H('launch', 'lost'), 'prerequisite', /: not done yet: never$/m);
  ok(await O.jorch('launch', 'base'));
  ok(await O.jorch('launch', 'other'));

  await project.harness('S2').die();
  const observed = async () => (await json(project)).sessions.find(({ address }) => address === 'S2').observed;
  await until('the end of the harness', async () => (await observed()) === 'interrupted');
  slots(project, 1);
  assert.match(await status(project), /\nslots: 2 of 1, held by S2 \(base\), S3 \(other\)\n/);
  refused(await O.jorch('launch', 'third'), 'no-slot', /by S2 \(base\), S3 \(other\)/);
  ok(await O.jorch('resume', 'S2')); // it needs no free slot
  await until('the turn of the resumed session', async () => (await project.session()).turn === 1);
  ok(await H('abandon', 'S3'));
  slots(project, 3);

  // Its report makes the plan done, while its run is still open.
  assert.doesNotMatch((await told(project)) ?? '', /plan dep /);
  await finish(project, 'base', 'S2');
  assert.match(await told(project), /\nplan dep can start\n/);
  ok(await H('launch', 'dep'));
  refused(await H('launch', 'lost'), 'prerequisite');

  // A plan changed on the trunk waits for the human: named with its reason, and refused to everybody.
  project.commitOnTrunk({ 'third.md': planText('third', { more: 'changed' }) });
  const reason = /third\.md is no longer on dev as authorized/;
  assert.match(await told(project), reason);
  assert.match(await status(project), /\nplan third has its go and waits: third\.md is no longer on dev/);
  refused(await H('launch', 'third'), 'revision-changed');
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left('S2'), NOTHING);
});

test('gates open in two runs and in the orchestrator: all shown with their session, the oldest first', async (t) => {
  const project = await startProject(t, plans('a', 'b', 'c'));
  const { H, O, root } = project;
  await project.launch('a.md', 'a');
  await project.launch('b.md', 'b');
  const ask = async (address) => {
    const file = join(root, `choice-${address}.json`);
    const options = [{ label: '80', description: 'one' }, { label: '8080', description: 'the other' }];
    writeFileSync(file, JSON.stringify({ about: address, subject: 'port', question: 'Which port?', options }));
    return JSON.parse(ok(await project.harness(address).jorch('gate', 'ask', 'arbitration', '--file', file)).stdout);
  };
  const second = await ask('S3');
  await ask('S2');
  ok(await O.jorch('gate', 'ask', 'go', 'c.md'));
  const gates = async () => (await json(project)).human.filter(({ kind }) => kind === 'gate').map(({ about }) => about);
  assert.deepEqual(await gates(), ['S3', 'S2', 'S1']);
  assert.match(await status(project), /^waits for you, S3: [^\n]+\nwaits for you, S2: [^\n]+\nwaits for you, S1: /);
  await project.harness('S3').answer(second, '8080');
  ok(await H('gate', 'list')); // any command judges what has been answered
  assert.deepEqual(await gates(), ['S2', 'S1']);
  ok(await H('abandon', 'S2'));
  assert.deepEqual(await gates(), ['S1']);
});
