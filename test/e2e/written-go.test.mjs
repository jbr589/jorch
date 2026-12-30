// Criteria 1 to 6 and 10 of "A go in writing", as the human lives them: the orchestrator announces, or not, they write, and it
// launches. Only `jorch` commands and the orders of the harness; test/gates-answer.test.mjs covers each rule by itself. S1 is the
// orchestrator.
import { MODELS, addWeb, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

const PLANS = { 'p.md': planText('hello'), 'q.md': planText('more') };
const LEVEL = `Writes the work: implement, tier standard (${MODELS.standard} today), usual effort.\nEstimate: none given.\nTrial: none.`;
const NEED = 'Tidy the docs.';

const logOf = (repo) => join(repo, '.git/logs/refs/heads/dev');
// The trunk has had its files for an hour: a go by name reads what it had when the human wrote.
const backdate = (repo) =>
  writeFileSync(logOf(repo), readFileSync(logOf(repo), 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));

async function start(t, files = PLANS) {
  const project = await startProject(t, files);
  backdate(project.repo);
  const { O } = project;
  return Object.assign(project, {
    // The human reads it, then types: never in the same millisecond, as the fake harness could.
    async say(text) {
      await O.say(text);
      await pause(5);
    },
    announce: async (...args) => ok(await O.jorch('gate', 'ask', 'go', ...args, '--announce')).stdout,
    yes: (name, words) => O.jorch('gate', 'yes', name, '--words', words),
    // [type and state, asks] of each gate: an announced one that was never asked has 0.
    gates: async () => (await project.rows('gate')).map(({ id, state, asks }) => `G${id} ${state} ${asks}`),
    states: async () => (await project.rows('plan')).map(({ name, state }) => `${name} ${state}`).sort(),
  });
}

// What a refusal must leave as it was.
async function kept(project, act) {
  const read = async () => [await project.rows('gate'), await project.rows('plan'), (await project.rows('session')).length];
  const before = await read();
  await act();
  assert.deepEqual(await read(), before);
}

test('two plans announced, one "yes to both": both launched without a question; the same after a closure', async (t) => {
  const project = await start(t, { ...PLANS, 'r.md': planText('third') });
  const { O, announce, yes } = project;
  assert.match(await announce('p.md'), /^G1 is announced: no question shows/);
  await announce('q.md');
  await project.say('Ready: G1 hello and G2 more. "Yes" starts both.');
  await O.type('yes to both');
  const given = ok(await yes('G1', 'yes to both')).stdout;
  assert.equal(given, `G1: go given to plan hello.\n${LEVEL}\nNext: run jorch launch hello\n`);
  ok(await yes('G2', 'yes to both'));
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S2 runs hello/);
  assert.match(ok(await O.jorch('launch', 'more')).stdout, /^S3 runs more/);

  // The run ends, its report wakes the orchestrator, which closes it and announces the next one.
  await O.endTurn();
  await project.finish('S2');
  await O.type('report S2', { origin: 'task-notification' });
  ok(await O.jorch('close', 'S2'));
  await announce('r.md');
  await project.say('Ready: G3 third. "Yes" starts it.');
  await O.type('yes');
  ok(await yes('G3', 'yes'));
  assert.match(ok(await O.jorch('launch', 'third')).stdout, /^S4 runs third/);
  assert.deepEqual(await project.gates(), ['G1 decided 0', 'G2 decided 0', 'G3 decided 0'], 'no question was ever asked');
  // A plan that is done takes no go any more.
  await O.type('go for hello');
  await kept(project, async () => refused(await yes('hello', 'go for hello'), 'plan-over'));
});

test('a yes counts only when the human typed it here, after a text that gives the number and the plan', async (t) => {
  const project = await start(t);
  const { H, O, announce, yes } = project;
  await O.type('yes'); // typed before the announcement
  await announce('p.md');
  const no = (code, name = 'G1') => kept(project, async () => refused(await yes(name, 'yes'), code));
  await no('not-shown');

  // In the words of others, or nowhere: a task, another session, an author that nothing names, a dialog, a talk.
  const other = await start(t);
  await other.announce('p.md');
  await other.say('G1 hello');
  const notSaid = () => kept(other, async () => refused(await other.yes('G1', 'yes'), 'not-said'));
  await notSaid();
  await other.O.type('yes', { origin: 'task-notification' });
  await other.O.type('yes', { origin: 'peer' });
  await other.O.type('yes', { origin: null });
  await other.O.answer({ questions: [{ header: 'x', question: 'Start?', options: [{ label: 'yes' }] }] }, 'yes');
  ok(await other.H('talk', 'CHAT'));
  // The human themselves, in the window of the talk: by its number or by name, that is not said here.
  await other.harness('S2').type('yes');
  await notSaid();
  await other.harness('S2').type('go for hello');
  await kept(other, async () => refused(await other.yes('hello', 'go for hello'), 'not-said'));

  // After a text that does not say it all.
  for (const text of ['hello is ready.', 'G1 is ready.']) {
    await project.say(text);
    await O.type('yes');
    await no('not-shown');
  }
  // Typed while the turn that announces is at work: its row comes after the text, with the time of its typing.
  const typed = new Date().toISOString();
  await project.say('Ready: G1 hello.');
  await O.type('yes', { during: true, rest: { timestamp: typed } });
  await no('not-shown');

  // Only an announced go: neither a go asked by its question, nor another gate.
  ok(await O.jorch('gate', 'ask', 'go', 'q.md'));
  ok(await O.jorch('gate', 'ask', 'closure', '--ahead'));
  await project.say('G1 hello, G2 more, G3.');
  await O.type('yes');
  await no('unknown-gate', 'G2');
  await no('unknown-gate', 'G3');
  assert.match(ok(await yes('G1', 'yes')).stdout, /^G1: go given to plan hello\./);
  ok(await H('gate', 'list'));
});

test('what was read is what runs: a changed plan, another level or a question take another number', async (t) => {
  const project = await start(t);
  const { O, announce, yes, commitOnTrunk } = project;
  const number = async (...args) => (await announce(...args)).split(' ')[0];
  assert.equal(await number('p.md'), 'G1');
  assert.equal(await number('q.md'), 'G2');
  await project.say('G1 hello, G2 more.');
  await O.type('yes to both');
  commitOnTrunk({ 'p.md': planText('hello', { dod: ['it says goodbye'] }) });
  await kept(project, async () => refused(await yes('G1', 'yes to both'), 'revision-changed'));
  ok(await yes('G2', 'yes to both'));

  assert.deepEqual([await number('p.md'), await number('p.md')], ['G3', 'G3'], 'the same announcement again');
  assert.equal(await number('p.md', '--tier', 'deep'), 'G4');
  await project.say('G3 hello, G4 hello.');
  await O.type('yes');
  await kept(project, async () => refused(await yes('G3', 'yes'), 'gate-over'));
  // G4 is asked at a level that the text leaves out.
  await kept(project, async () => refused(await yes('G4', 'yes'), 'not-shown'));
  const [question] = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', 'p.md')).stdout).questions;
  assert.equal(question.header, 'G5');
  await project.say('G4 hello, deep.');
  await O.type('yes');
  await kept(project, async () => refused(await yes('G4', 'yes'), 'gate-over'));
  assert.deepEqual(await project.states(), ['hello no go', 'more queued']);
});

test('every go: two plans of one name, a need and a level, each on its own number and in its own repository', async (t) => {
  const project = await start(t, { 'p.md': planText('hello') });
  const { O, announce, yes } = project;
  const web = await addWeb(t, project, { 'p.md': planText('hello') });
  await announce('repo:p.md');
  await announce('web:p.md', '--tier', 'deep');
  await announce('--type', 'talk', '--name', 'READ-CI', '--need', NEED, '--repo', 'web', '--effort', 'high');
  // By its bare name, neither.
  await project.say('G1 hello, G2 hello, deep, and G3, a talk with effort high.');
  await O.type('yes to all, go hello');
  for (const gate of ['G1', 'G2', 'G3']) await kept(project, async () => refused(await yes(gate, 'yes to all'), 'not-shown'));
  await kept(project, async () => refused(await yes('hello', 'go hello'), 'ambiguous-plan', /repo:p\.md, web:p\.md/));
  // Two needs, then their texts swapped, then their names; two plans swapped, with a sentence on the order after them.
  const other = 'Sweep the code.';
  await announce('--type', 'talk', '--name', 'NIGHT-2', '--need', other, '--repo', 'web', '--effort', 'high');
  const swapped = [
    [['G3', 'G4'], `G3, READ-CI, effort high: ${other} G4, NIGHT-2, effort high: ${NEED}`],
    [['G3', 'G4'], `G3, NIGHT-2, effort high: ${NEED} G4, READ-CI, effort high: ${other}`],
    [['G1', 'G2'], 'G1 web:hello. G2 repo:hello, deep. They share no file: repo:hello goes first, web:hello next.'],
  ];
  for (const [gates, text] of swapped) {
    await project.say(text);
    await O.type('yes to all');
    for (const gate of gates) await kept(project, async () => refused(await yes(gate, 'yes to all'), 'not-shown'));
  }
  await project.say(`G1 repo:hello, G2 web:hello, deep, and G3, a talk READ-CI in web with effort high: ${NEED}`);
  await O.type('yes to all three');
  ok(await yes('G1', 'yes to all three'));
  assert.match(ok(await yes('G2', 'yes to all three')).stdout, /^G2: go given to plan web:hello\.\nWrites the work: .*tier deep/);
  assert.match(ok(await yes('G3', 'yes to all three')).stdout, new RegExp(`effort high\\.\\n${NEED}\\n`));
  ok(await O.jorch('launch', 'web:hello'));
  ok(await O.jorch('launch', '--gate', '3'));
  assert.deepEqual((await project.rows('gate')).map(({ repo }) => repo), [project.repo, web.repo, web.repo, web.repo]);
  assert.equal((await project.rows('session')).at(-1).name, 'READ-CI');
  assert.deepEqual((await project.rows('session')).slice(1).map(({ repo }) => repo), [web.repo, web.repo]);
});

test('an announcement is over with a withdrawal, a go given or a handover; a compaction and an instruction leave it',
  async (t) => {
    const project = await start(t, { ...PLANS, 'r.md': planText('third'), 's.md': planText('fourth') });
    const { H, O, announce, yes } = project;
    await announce('p.md');
    await project.say('G1 hello.');
    await O.compact();
    await O.type('yes');
    ok(await yes('G1', 'yes'));
    await kept(project, async () => refused(await yes('G1', 'yes'), 'gate-over'));

    await announce('q.md');
    await project.say('G2 more.');
    await O.type('yes');
    ok(await H('gate', 'withdraw', 'more'));
    await kept(project, async () => refused(await yes('G2', 'yes'), 'gate-over'));

    await announce('r.md');
    await announce('s.md');
    await project.say('G3 third, G4 fourth.');
    await O.type('yes to third');
    await project.instruct({ words: 'start nothing today', blocks: 'launch' });
    assert.match(ok(await yes('G3', 'yes to third')).stdout, /\nNext: nothing to launch yet: .*"start nothing today"/);
    assert.equal((await project.plan('third')).state, 'queued');
    refused(await O.jorch('launch', 'third'), 'instructed');

    // Handed over between the announcement and the yes.
    await O.type('yes');
    ok(await O.jorch('handover', '--note', project.text('Nothing to add.')));
    await O.endTurn();
    const N = project.harness('S2');
    ok(await N.jorch('takeover'));
    await N.type('yes');
    const late = (harness) => harness.jorch('gate', 'yes', 'G4', '--words', 'yes');
    await kept(project, async () => refused(await late(O), 'relieved'));
    await kept(project, async () => refused(await late(N), 'unknown-gate'));
    assert.equal((await project.plan('fourth'))?.state, 'no go');
    assert.deepEqual(JSON.parse(ok(await H('status', '--json')).stdout).announced, []);
  });

test('an announced go waits for nobody: no notice, no waiting, a line of its own in the status', async (t) => {
  const project = await start(t);
  const { H, O, announce } = project;
  await announce('p.md');
  await project.say('G1 hello.');
  await O.endTurn();
  project.later(3 * 3600_000);
  const status = ok(await H('status')).stdout;
  assert.match(status, /^announced, still open: G1 hello$/m);
  assert.doesNotMatch(status, /waits for you|\bwaiting\b|G1 \(go\)/);
  const json = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual([json.announced, json.human], [[{ gate: 1, plan: 'hello', session: 'S1', closes: null }], []]);
  assert.deepEqual(await project.rows('notice'), []);
  ok(await H('gate', 'withdraw', 'hello'));
  assert.doesNotMatch(ok(await H('status')).stdout, /announced, still open/);
});

test('plans that the human names by themselves, in two repositories and one message: launched, never asked', async (t) => {
  const project = await start(t);
  const { O, yes } = project;
  const web = await addWeb(t, project, { 'l.md': planText('lone') });
  backdate(web.repo);
  const words = 'I give you the go for more and lone';
  await O.type(words);
  const given = ok(await yes('more', words)).stdout;
  assert.equal(given, `G1: go given to plan repo:more.\n${LEVEL}\nNext: run jorch launch repo:more\n`);
  assert.match(ok(await yes('lone', words)).stdout, new RegExp(`^G2: go given to plan web:lone\\.\\n.*${MODELS.standard}`));
  ok(await O.jorch('launch', 'more'));
  ok(await O.jorch('launch', 'lone'));
  assert.deepEqual((await project.rows('gate')).map(({ question, asks, entry }) => [question, asks, entry]),
    [['', 0, words], ['', 0, words]]);
  assert.deepEqual(await project.states(), ['lone running', 'more running']);
});

test('a go by name is refused, and changes nothing, unless the message is the last word on this version of one plan',
  async (t) => {
    const project = await start(t);
    const { H, O, announce, yes, commitOnTrunk, repo } = project;
    const no = (code, words, name = 'hello') => kept(project, async () => refused(await yes(name, words), code));
    await O.type('go for hello-2');
    await no('not-named', 'go for hello-2');

    await O.type('go for hello');
    ok(await yes('hello', 'go for hello'));
    await no('gate-over', 'go for hello'); // the same message again

    await O.type('go for hello, second time');
    await project.go('p.md', 'Not now');
    await no('not-last', 'go for hello, second time');

    await O.type('go for hello, third time');
    ok(await O.jorch('gate', 'ask', 'go', 'p.md'));
    await no('not-last', 'go for hello, third time'); // asked since

    await O.type('go for hello, fourth time');
    refused(await H('gate', 'withdraw', 'hello'), 'no-go'); // not given yet: recorded all the same
    await no('not-last', 'go for hello, fourth time');

    await announce('q.md', '--tier', 'deep');
    await O.type('go for more');
    await no('not-last', 'go for more', 'more'); // a level of its own

    commitOnTrunk({ 'q.md': planText('more', { dod: ['it says more'] }) });
    await no('revision-changed', 'go for more', 'more');
    rmSync(logOf(repo)); // nobody can tell what was named
    await O.type('go again for more');
    await no('revision-changed', 'go again for more', 'more');
    assert.deepEqual(await project.states(), ['hello no go', 'more no go']);
  });
