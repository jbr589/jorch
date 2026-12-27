// The orchestrator is woken only when it has something to do: what each decision of the human leaves in its notice, and what a `wait`
// gives. Only `jorch` commands and the orders of the harness. S1 is the orchestrator.
import { addWeb, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import { DELIVERY_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

const GO = 'Give the go (Recommended)';
const NOT_NOW = 'Not now';
const CLOSE_ALL = 'Close them (Recommended)';
const KEEP_ALL = 'Keep them open';

const slots = (project, value) => writeFileSync(join(project.state, 'config.json'), JSON.stringify({ slots: value }));
// The last notice about a decision: whether it is closed already, then what it says to do next.
async function decided(project) {
  const { handled, text } = (await project.rows('notice')).filter((row) => row.kind === 'gate-decided').at(-1);
  return [handled, text.split('\nNext: ')[1]];
}
const needs = (project, name, option = GO) =>
  project.gate(project.O, option, 'go', '--type', 'talk', '--name', name, '--need', `${name}, please.`);
// The question of a choice that `address` words itself; the answer is given unless there is no option.
async function choose(project, address, option = 'One (Recommended)', subject = 'port', about = address) {
  const options = [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }];
  const file = project.text(JSON.stringify({ about, subject, question: `Which ${subject}?`, options }));
  const session = project.harness(address);
  const asked = JSON.parse(ok(await session.jorch('gate', 'ask', 'arbitration', '--file', file)).stdout);
  if (option) await session.answer(asked, option);
  if (option) ok(await project.H('gate', 'list'));
  return asked;
}
// A talk, S<n>, its first turn begun; `report` then says that it is finished, and ends its turn.
async function talk(project, name, address) {
  ok(await project.H('talk', name));
  await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
  return project.harness(address);
}
async function report(project, address) {
  const fields = { Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'x', Frictions: 'none' };
  const file = project.out('report.md', address);
  writeFileSync(file, Object.entries({ ...fields, Review: 'n/a', Tests: 'n/a' }).map(([key, value]) => `${key}: ${value}\n`).join(''));
  ok(await project.harness(address).jorch('report', file));
  await project.harness(address).endTurn();
}
const failTwice = async (project) => {
  for (const reason of ['no idea', 'still none']) {
    ok(await project.S.jorch('task', 'start'));
    ok(await project.S.jorch('task', 'failed', reason));
  }
  return JSON.parse(ok(await project.S.jorch('gate', 'ask', 'arbitration')).stdout);
};
// Every text that a `wait` has given to S1 about a decision.
const woken = async (project) => (await project.O.woken()).filter((text) => text.includes('gate-decided'));
const gateOf = (texts) => texts.join('\n').match(/gate-decided G\d+/g) ?? [];

const FILES = {
  'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('next', { requires: 'hello' }),
  'idle.md': planText('idle'), 's.md': planText('orphan', { requires: 'idle' }),
};

test('each decision, and whether its notice is closed at once or left to be told', async (t) => {
  const project = await startProject(t, FILES);
  const { O, S, H } = project;
  const told = () => decided(project);
  const expect = async (what, handled, next) => {
    const [closed, said] = await told();
    assert.deepEqual([closed, next.test(said) ? next : said], [handled, next], what);
  };
  slots(project, 1);
  await project.go('p.md');
  await expect('a go that can start', 0, /^run jorch launch hello$/);
  await project.go('q.md', NOT_NOW);
  await expect('a go refused', 1, /^nothing to do$/);
  await project.gate(O, CLOSE_ALL, 'closure', '--ahead');
  await expect('a yes given ahead', 1, /^nothing to wait for: /);
  await project.gate(O, 'Ask me each time', 'closure', '--ahead');
  await expect('a yes given ahead, refused', 1, /^nothing to do$/);
  await project.instruct({ words: 'Nothing is pushed tonight.' });
  await expect('an instruction confirmed', 1, /./);
  await project.instruct({ lift: '1' });
  await expect('an instruction lifted', 1, /./);
  await needs(project, 'ONE');
  await expect('the go of a need', 0, /^run jorch launch --gate \d+$/);
  await project.instruct({ words: 'No start tonight.', blocks: 'launch' });
  await needs(project, 'TWO');
  await expect('the go of a need held back', 1, /^nothing to launch yet: instruction I2 .*jorch tells when that changes$/);
  await project.instruct({ lift: '2' });
  assert.deepEqual((await told())[0], 0, 'the end of an instruction brings the command back');

  ok(await O.jorch('launch', 'hello'));
  // The only slot is taken from here.
  await project.go('q.md');
  await expect('a go that waits for a slot', 1, /^nothing to launch yet: no slot is free, .*jorch tells when that changes$/);
  await project.go('r.md');
  await expect('a go that waits for a prerequisite on its way', 1, /^nothing to launch yet: not done yet: hello\. /);
  await project.go('s.md');
  await expect('a go whose prerequisite has none', 0, /^tell the human what waits for them: abandoned or without a go: idle$/);
  const web = await addWeb(t, project);
  const question = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', 'web:p.md')).stdout);
  project.fake.set({ untrusted: [web.repo] });
  await O.answer(question, GO);
  ok(await H('gate', 'list'));
  await expect('a go of a repository that is not approved', 0, /^tell the human what waits for them: web is not approved /);
  project.fake.set({});
  await project.go('repo:p.md');
  await expect('a go given again to a live run', 0, /S2 may go on, resume it if interrupted/);

  await choose(project, 'S2', 'One (Recommended)', 'port', 'repo:hello');
  await expect('a choice of design', 1, /^nothing to do$/);
  const found = `${project.git('rev-parse', 'dev')}:src/x.mjs:some-rule:1`;
  for (const [option, next] of [['It is none', /^these findings are let through/], [/secret/, /^nothing is let through: /]]) {
    const asked = JSON.parse(ok(await S.jorch('gate', 'ask', 'secret', found)).stdout);
    await S.answer(asked, asked.questions[0].options.map(({ label }) => label).find((label) => label.match(option)));
    ok(await H('gate', 'list'));
    await expect(`a secret: ${option}`, 0, next);
  }
  const abandon = await failTwice(project);
  await S.answer(abandon, 'Abandon the plan');
  ok(await H('gate', 'list'));
  await expect('a run that failed twice', 0, /^run jorch abandon S2$/);
  // Whatever became of its notice, each decision is listed.
  const list = ok(await H('gate', 'list')).stdout.match(/^G\d+ \S+ decided/gm);
  assert.equal(list.length, (await project.rows('gate')).filter(({ state }) => state === 'decided').length);
});

test('a wait stays silent on a choice made elsewhere, and wakes on an abandon to run and on a closure', async (t) => {
  const project = await startProject(t);
  const { O, S, fake, H } = project;
  await project.launch();
  fake.listen();
  await O.endTurn();
  const other = await talk(project, 'ONE', 'S3');
  await choose(project, 'S3', 'Two', 'colour');
  const choice = `gate-decided G${(await project.rows('gate')).at(-1).id}`;
  const abandon = await failTwice(project);
  await S.answer(abandon, 'Abandon the plan');
  ok(await H('gate', 'list'));
  await until('the abandon', async () => (await woken(project)).join().includes('run jorch abandon S2'));
  await O.endTurn();
  await report(project, 'S3');
  await other.type('close me');
  await project.gate(other, 'Close it (Recommended)', 'closure');
  await until('the closure', async () => (await woken(project)).join().includes('run jorch close S3'));
  assert.ok(!gateOf(await woken(project)).includes(choice), (await woken(project)).join('\n'));
});

test('a session that has reported done and then asks a choice: the answer says that it may now be closed', async (t) => {
  const project = await startProject(t);
  const { O, fake } = project;
  await talk(project, 'ONE', 'S2');
  await report(project, 'S2');
  fake.listen();
  await O.endTurn();
  await choose(project, 'S2', 'One (Recommended)', 'colour');
  await until('the wake', async () => (await woken(project)).length > 0);
  assert.match((await woken(project))[0], /\nNext: S2 has reported done and may now be closed: jorch status says how\n/);
  await project.harness('S2').endTurn();
  const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'closure', '--all')).stdout);
  assert.match(asked.questions[0].question, /^S2 ONE, talk$/m);
});

test('a go whose notice gave its command and that has to wait is closed, and `slot-free` tells the rest', async (t) => {
  const project = await startProject(t, FILES);
  const { O, H } = project;
  slots(project, 1);
  await project.go('p.md');
  await project.go('q.md');
  assert.deepEqual(await decided(project), [0, 'run jorch launch other']);
  ok(await O.jorch('launch', 'hello'));
  ok(await H('status'));
  assert.deepEqual(await decided(project), [1, 'nothing to launch yet: no slot is free. jorch tells when that changes']);
  const free = async () => (await project.rows('notice')).filter((row) => row.kind === 'slot-free');
  assert.deepEqual(await free(), []);
  ok(await H('abandon', 'S2'));
  ok(await H('status'));
  assert.match((await free()).at(-1).text, /^plan other \S+ can start$/m);
});

test('the launch of a plan closes the notice of its go; a start that fails is told once by `slot-free`', async (t) => {
  const project = await startProject(t, FILES);
  const { O, H, fake } = project;
  const free = async () => (await project.rows('notice')).filter((row) => row.kind === 'slot-free');
  const fails = async (name) => refused(await O.jorch('launch', name), 'start-failed');
  await project.go('p.md');
  fake.set({ start: 'die' });
  await fails('hello');
  assert.equal((await decided(project))[0], 1, 'closed by the launch, though the start failed');
  ok(await H('status'));
  ok(await H('status'));
  assert.deepEqual((await free()).map(({ handled }) => handled), [0]);
  assert.match((await free())[0].text, /^plan hello \S+ can start$/m);
  ok(await O.jorch('ack', String((await free())[0].id)));
  await fails('hello');
  ok(await H('status'));
  assert.equal((await free()).length, 1, 'a second failure does not name it again');

  // One that `slot-free` had named before that start is named by nothing again.
  fake.set({});
  await project.go('q.md');
  ok(await O.jorch('ack', String((await project.rows('notice')).findLast((row) => row.kind === 'gate-decided').id)));
  ok(await H('status'));
  const named = (await free()).length;
  assert.match((await free()).at(-1).text, /^plan other \S+ can start$/m);
  ok(await O.jorch('ack', String((await free()).at(-1).id)));
  fake.set({ start: 'die' });
  await fails('other');
  ok(await H('status'));
  assert.equal((await free()).length, named);
});

// The orchestrator between two turns, told every report of its talks, with a `wait` that listens and has nothing left to give. `ask`
// begins a turn of its window, where the human answers the question of their closure.
async function atWork(t, names = ['ONE']) {
  const project = await startProject(t);
  const { O, fake } = project;
  // Answered once its first turn has begun, which thus starts no `wait`: the end of that turn starts the one that gives every report.
  await O.woken();
  fake.listen();
  const talks = names.map((name, index) => [name, `S${index + 2}`]);
  for (const [name, address] of talks) {
    await talk(project, name, address);
    await report(project, address);
  }
  await O.endTurn();
  await until('every report', async () => {
    const told = (await O.woken()).join('\n').match(/(?<=: report )S\d+$/gm) ?? [];
    return talks.every(([, address]) => told.includes(address));
  });
  // A `wait` ends with what it gives, and only a hook starts another one: a report still to be given would take, within a turn, the
  // `wait` that the test counts on. The reports have begun a turn, whose hook has started this one: it stays when that turn ends.
  await until('a wait that listens', async () => isAlive((await project.session('S1')).listener));
  await O.endTurn();
  const ask = async (address = 'S2', option = CLOSE_ALL) => {
    await O.type('close what is finished');
    const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'closure', '--session', `${address},${address}`)).stdout);
    await O.answer(asked, option);
    ok(await project.H('gate', 'list'));
  };
  return { ...project, ask };
}
const none = async (project, seconds) => {
  await pause(seconds * 1000);
  assert.deepEqual(await woken(project), []);
};

test('the yes given in its own window and carried out in that turn wakes the orchestrator about nothing', async (t) => {
  const project = await atWork(t);
  const { O, ask } = project;
  await ask();
  await none(project, 2.5);
  ok(await O.jorch('close', 'S2'));
  await O.endTurn();
  await none(project, 7);
});

test('left undone, that yes is told once, after the turn and 5 seconds more; a request is given at once meanwhile', async (t) => {
  const project = await atWork(t, ['ONE', 'TWO']);
  const { O, ask, harness } = project;
  await ask();
  ok(await harness('S3').jorch('request', 'JORCH', 'question', '--file', project.text('Which one?')));
  await until('the request', async () => (await O.woken()).some((text) => text.includes(': request ')));
  await none(project, 2.5);
  await O.endTurn();
  await none(project, 2.5);
  await until('the yes', async () => (await woken(project)).length === 1);
  await pause(2000);
  assert.equal((await woken(project)).length, 1);
});

test('a command of the session gives at once what its wait keeps back', async (t) => {
  const project = await atWork(t);
  const { O, ask } = project;
  await ask();
  assert.match(ok(await O.jorch('status')).stderr, /gate-decided G1\n[^\n]+\nNext: run jorch close S2\n/);
  await O.endTurn();
  await none(project, 6);
});

test('a turn begun within the 5 seconds does not hold the answer back for as long as it lasts', async (t) => {
  const project = await atWork(t);
  const { O, ask } = project;
  await ask();
  await O.endTurn();
  await O.type('and now something else, for hours');
  await until('the yes', async () => (await woken(project)).length === 1);
});

test('a turn whose end is never recorded holds the answer back for 10 minutes only', async (t) => {
  const project = await atWork(t);
  await project.ask();
  await none(project, 3);
  const older = 'UPDATE gate SET decided_at = decided_at - ?';
  seed(project.registry(), (tx) => void tx.run(older, DELIVERY_DELAY));
  await until('the yes', async () => (await woken(project)).length === 1);
});
