// Version 4a: a plan that asks it is merged once the human has tried its work and said yes to that very commit.
import { NOTHING, WORK, ok, planText, refused, slowTest, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY, SILENCE_DELAY } from '../../src/config.mjs';

const YES = 'Accept it (Recommended)';
const NO = 'Not as it is';
const plan = (id, header = {}) => planText(id, { acceptance: 'yes', ...header });
// What the run asks, and what the human answers in its window: `accept(harness, YES)`.
const asking = (project) => (harness, option) =>
  project.gate(harness, option, 'acceptance', '--file', project.text('Open the page.\nNew: the greeting.'));

test('a plan with an acceptance, from the go to the closure: a no, its fix, a yes, one merge', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { O, S, git } = project;
  const accept = asking(project);
  await project.launch();
  const base = git('rev-parse', 'dev');
  await project.ready();
  refused(await project.integrate(), 'not-accepted', /jorch gate ask acceptance --file/);
  await accept(S, NO);
  refused(await project.integrate(), 'not-accepted', /Not as it is/);

  // The human says what is missing in the window; the run corrects, has it checked and reviewed, then asks again.
  await S.type('it must also say goodbye');
  const head = project.commit({ 'src/bye.mjs': "export const bye = 'bye';\n", 'test/bye.test.mjs': testFile('says goodbye') });
  refused(await S.jorch('gate', 'ask', 'acceptance', '--file', project.text('Again.')), 'not-checked');
  ok(await S.jorch('task', 'check'));
  project.review(head);
  refused(await project.integrate(), 'not-accepted');
  assert.deepEqual([git('rev-parse', 'dev'), project.merges()], [base, 0]);
  await accept(S, YES);
  ok(await project.integrate());
  assert.equal(project.merges(), 1);
  const gates = (await project.rows('gate')).filter(({ type }) => type === 'acceptance');
  assert.deepEqual(gates.map(({ state, decision }) => [state, decision]), [['decided', null], ['decided', 'accept']]);
  assert.equal(gates[1].subject, head);
  const landed = (await project.rows('integration')).filter(({ state }) => state === 'integrated');
  assert.deepEqual(landed.map(({ evidence }) => JSON.parse(evidence).accepted), [`G${gates[1].id}`]);
  // The run alone was told of both answers. What it did next closed each one: it acknowledges nothing.
  const told = (await project.rows('notice')).filter(({ kind, object }) => kind === 'gate-decided' && object !== 'G1');
  assert.deepEqual(told.map(({ recipient, handled }) => [recipient, handled]), [['S2', 1], ['S2', 1]]);

  // No failure is counted for the no. The human wrote in the window, so its closure is theirs.
  const [task] = await project.rows('task');
  assert.deepEqual([task.state, task.failures], ['done', 0]);
  ok(await project.report());
  await S.endTurn();
  assert.equal((await project.plan()).state, 'done');
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await project.gate(S, 'Close it (Recommended)', 'closure');
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), NOTHING);
});

test('an acceptance not answered: asked again once, then shown; the slot is held, others go on, dependents wait', async (t) => {
  const files = { 'p.md': plan(), 'q.md': planText('other'), 'r.md': planText('after', { requires: 'hello' }) };
  const project = await startProject(t, files);
  const { H, O, S } = project;
  await project.launch();
  await project.ready();
  const words = ['gate', 'ask', 'acceptance', '--file', project.text('Open the page.')];
  const asked = JSON.parse(ok(await S.jorch(...words)).stdout);
  const told = async (kind) => (await project.rows('notice')).filter((one) => one.kind === kind).map((one) => one.recipient);
  for (const times of [1, 2, 3]) {
    await S.answer(asked);
    await S.endTurn();
    assert.deepEqual(await told('gate-unanswered'), ['S2'], `${times}`);
    if (times === 1) assert.deepEqual(JSON.parse(ok(await S.jorch(...words)).stdout), asked);
  }
  project.later(SILENCE_DELAY - 60_000);
  ok(await H('status'));
  assert.deepEqual(await told('gate-waiting'), []);
  project.later(60_000);
  assert.match(ok(await H('status')).stdout, /^waits for you, S2: G2 \(acceptance\) waits for your answer since /m);
  assert.deepEqual(await told('gate-waiting'), ['H']);

  await project.go('r.md');
  refused(await O.jorch('launch', 'after'), 'prerequisite', /hello/);
  assert.match(await project.launch('q.md', 'other'), /^S3 runs other\./);
  assert.match(ok(await H('status')).stdout, /\nslots: 2 of 3, held by S2 \(hello\), S3 \(other\)\n/);

  // Answered at last: merged, closed without another question, and the plan that required it starts.
  await S.answer(asked, YES);
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  ok(await O.jorch('launch', 'after'));
});

// A commit of the run, checked green and reviewed, its task already started.
async function checked(project, files, address) {
  const head = project.commit(files, address);
  assert.match(ok(await project.harness(address).jorch('task', 'check')).stdout, /^green: /);
  project.review(head, address);
  return head;
}

test('a yes holds for one commit and the last question counts; what others land without a conflict asks nothing', async (t) => {
  const project = await startProject(t, { 'p.md': plan(), 'q.md': planText('other') });
  const { git } = project;
  const accept = asking(project);
  const words = () => ['gate', 'ask', 'acceptance', '--file', project.text('Open the page.')];
  const gates = async () => (await project.rows('gate')).filter(({ type }) => type === 'acceptance');

  // A plan that asks for none has no such question, and merges without one, as before.
  await project.launch('q.md', 'other');
  await project.ready({ 'src/other.mjs': '1;\n', 'test/other.test.mjs': testFile('other') });
  refused(await project.S.jorch(...words()), 'no-acceptance');
  ok(await project.integrate());
  const [landed] = await project.rows('integration');
  assert.deepEqual([await gates(), 'accepted' in JSON.parse(landed.evidence)], [[], false]);

  await project.launch();
  const S = project.harness('S3');
  const merge = () => project.integrate('S3');
  await project.ready(WORK, 'S3');
  project.write({ 'left.txt': 'x\n' }, 'S3');
  refused(await S.jorch(...words()), 'not-checked', /left\.txt/);
  rmSync(join(project.path('S3'), 'left.txt'));
  // Left unanswered, a question about a former commit is over with the next one.
  const former = JSON.parse(ok(await S.jorch(...words())).stdout);
  await S.answer(former);
  await S.endTurn();
  await checked(project, { 'src/hello.mjs': "export const hello = 'hi';\n" }, 'S3');
  await S.type('Go on.');
  await accept(S, YES);
  assert.deepEqual((await gates()).map(({ state }) => state), ['lapsed', 'decided']);
  // The human has a doubt: asked again about the same commit, their last word counts.
  await accept(S, NO);
  refused(await merge(), 'not-accepted', /Not as it is/);
  await accept(S, YES);

  // What the trial leaves in the worktree is named, and the yes is still there once it is gone.
  project.write({ 'trial.log': 'x\n' }, 'S3');
  refused(await merge(), 'dirty-worktree', /trial\.log/);
  rmSync(join(project.path('S3'), 'trial.log'));
  await checked(project, { 'src/hello.mjs': "export const hello = 'hey';\n" }, 'S3');
  refused(await merge(), 'not-accepted', /jorch gate ask acceptance --file/);
  await accept(S, YES);

  // A conflict solved is another work.
  project.commitOnTrunk({ 'src/hello.mjs': "export const hello = 'yo';\n" });
  refused(await merge(), 'merge-conflict');
  project.inTree('S3', 'merge', '-q', '-s', 'ours', '-m', 'solved', 'dev');
  await checked(project, { 'src/solved.mjs': '1;\n' }, 'S3');
  refused(await merge(), 'not-accepted');
  await accept(S, YES);
  const asked = (await gates()).length;
  const trunk = project.commitOnTrunk({ 'other.txt': 'x\n' });
  ok(await merge());
  assert.deepEqual([git('rev-parse', 'dev^1'), (await gates()).length, project.merges()], [trunk, asked, 2]);
});

test('a yes given before another entry of the changelog landed is still the one that merges: no gate is asked again', async (t) => {
  const changelog = (...entries) => `## [Unreleased]\n\n${entries.join('')}- old\n`;
  const project = await startProject(t, { 'p.md': plan(), 'CHANGELOG.md': changelog() });
  const { S, git } = project;
  await project.launch();
  const head = await project.ready({ ...WORK, 'CHANGELOG.md': changelog('- mine\n') });
  await asking(project)(S, YES);
  const gates = await project.rows('gate');
  const trunk = project.commitOnTrunk({ 'CHANGELOG.md': changelog('- theirs\n') });
  ok(await project.integrate());
  assert.deepEqual([git('rev-parse', 'dev^1'), git('rev-parse', 'dev^2'), project.merges()], [trunk, head, 1]);
  assert.equal(git('show', 'dev:CHANGELOG.md'), changelog('- mine\n', '- theirs\n').trimEnd());
  assert.deepEqual(await project.rows('gate'), gates);
  const landed = (await project.rows('integration')).filter(({ state }) => state === 'integrated');
  assert.deepEqual(landed.map(({ evidence }) => JSON.parse(evidence).accepted), [`G${gates.at(-1).id}`]);
});

test('a doubt once the work is merged: jorch says that it is on the trunk; a later commit may still be asked', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { S } = project;
  const accept = asking(project);
  const again = () => S.jorch('gate', 'ask', 'acceptance', '--file', project.text('Look again.'));
  await project.launch();
  const head = await project.ready();
  await accept(S, YES);
  ok(await project.integrate());
  refused(await again(), 'already-merged', new RegExp(`${head} is on dev already: go on to the report; what is missing`));
  const more = { 'src/bye.mjs': "export const bye = 'bye';\n", 'test/bye.test.mjs': testFile('says goodbye') };
  const later = await checked(project, more, 'S2');
  await accept(S, YES);
  ok(await project.integrate());
  refused(await again(), 'already-merged', new RegExp(later));
  ok(await project.report());
  assert.deepEqual([(await project.plan()).state, project.merges()], ['done', 2]);
});

// The hook of the question tool has received the answer, and nothing says yet who gave it. Returns what writes the row that does.
async function received(project, asked, label) {
  const [{ question }] = asked.questions;
  const result = { ...asked, answers: { [question]: label }, annotations: {} };
  const { harness_id: id, attempt } = await project.session('S2');
  const { path } = (await project.rows('transcript')).find((row) => row.harness_id === id);
  const env = { ...project.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(attempt) };
  const call = { tool_name: 'AskUserQuestion', tool_input: asked, tool_response: result, tool_use_id: 'toolu_late' };
  const input = JSON.stringify({ session_id: id, transcript_path: path, hook_event_name: 'PostToolUse', ...call });
  ok(await project.jorch(['hook'], { env, input }));
  const content = [{ type: 'tool_result', tool_use_id: 'toolu_late', content: 'answered' }];
  const row = { sessionId: id, type: 'user', message: { role: 'user', content }, toolUseResult: result };
  const permissionDecision = { decision: 'accept', source: 'user_temporary' };
  return () => appendFileSync(path, `${JSON.stringify({ ...row, timestamp: new Date().toISOString(), permissionDecision })}\n`);
}
for (const way of ['comes late', 'never comes']) {
  test(`a yes whose row ${way}: refused until it is judged, then the run is woken after its turn, and merges`, async (t) => {
    const project = await startProject(t, { 'p.md': plan() });
    const { H, S } = project;
    project.fake.listen();
    await project.launch();
    await project.ready();
    const words = ['gate', 'ask', 'acceptance', '--file', project.text('Open the page.')];
    const row = await received(project, JSON.parse(ok(await S.jorch(...words)).stdout), YES);
    refused(await project.integrate(), 'not-accepted', /the answer to G2 is not judged yet/);
    refused(await S.jorch(...words), 'answered', /end your turn, jorch tells what it gives/);
    if (way === 'comes late') {
      row();
      ok(await H('gate', 'list')); // somebody else reads it, the run being still in its turn
    }
    await S.endTurn();
    const what = /gate-decided G2\nG2 \(acceptance, S2\): "Accept it \(Recommended\)"\nNext: run jorch integrate\n/;
    await until('S2 woken with its yes', async () =>
      (await S.woken()).some((text) => what.test(text)) && (await project.session()).turn === 1);
    ok(await project.integrate());
    const told = (await project.rows('notice')).filter(({ kind, object }) => kind === 'gate-decided' && object === 'G2');
    assert.deepEqual(told.map(({ recipient, handled }) => [recipient, handled]), [['S2', 1]]);
    assert.equal(project.merges(), 1);
  });
}

// How many notices of its yes, G2, the run still has to act on.
const left = async (project) =>
  (await project.rows('notice')).filter((one) => one.kind === 'gate-decided' && one.object === 'G2' && !one.handled).length;

test('a yes, then a conflict that takes long to solve: the run is not told again to merge, nor said to be late', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { H, S } = project;
  await project.launch();
  await project.ready();
  await asking(project)(S, YES);
  assert.equal(await left(project), 1);
  project.commitOnTrunk({ 'src/hello.mjs': "export const hello = 'yo';\n" });
  const result = await project.integrate();
  refused(result, 'merge-conflict');
  assert.doesNotMatch(result.stderr, /gate-decided/);
  await S.endTurn();
  for (const times of [1, 2, 3]) {
    project.later(DELIVERY_DELAY + 1000);
    ok(await H('status'));
    assert.doesNotMatch(ok(await S.jorch('gate', 'list')).stderr, /gate-decided/, `${times}`);
    await S.endTurn();
  }
  assert.deepEqual((await project.rows('notice')).filter(({ kind, object }) => kind === 'late' && object === 'S2'), []);
});

test('a yes, then instructions that refuse the asking of the merge: the run still has its yes to act on', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { S } = project;
  await project.launch();
  await project.ready();
  await asking(project)(S, YES);
  await project.instruct({ words: 'keep the logs short' });
  refused(await project.integrate(), 'unacknowledged');
  assert.equal(await left(project), 1);
  ok(await S.jorch('ack', 'I1'));
  await project.instruct({ words: 'no merge before noon', blocks: 'integration' });
  refused(await project.integrate(), 'instructed');
  assert.equal(await left(project), 1);
  await project.instruct({ lift: '2' });
  ok(await project.integrate());
  assert.deepEqual([await left(project), project.merges()], [0, 1]);
});

// What takes the yes back while the merge is at work, too late for its first reading of it.
const TAKEN_BACK = {
  'a no': (project) => asking(project)(project.S, NO),
  'the go withdrawn and given again': async (project) => {
    ok(await project.H('gate', 'withdraw', 'hello'));
    await project.go();
  },
};
for (const [way, act] of Object.entries(TAKEN_BACK)) {
  test(`${way} while the merge is tested takes the yes back: nothing lands`, async (t) => {
    const project = await startProject(t, { 'p.md': plan() });
    const base = project.git('rev-parse', 'dev');
    const slow = slowTest(project);
    await project.launch();
    await project.ready({ ...WORK, 'test/slow.test.mjs': slow.text });
    await asking(project)(project.S, YES);
    const merging = project.integrate();
    await slow.reached();
    await act(project);
    slow.free();
    refused(await merging, 'not-accepted');
    assert.deepEqual([project.git('rev-parse', 'dev'), project.merges()], [base, 0]);
  });
}

test('missing tests, then a conflict: the question is refused and nothing is asked, until corrected and checked', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { S, git } = project;
  const words = () => ['gate', 'ask', 'acceptance', '--file', project.text('Open the page.')];
  const gates = async () => (await project.rows('gate')).filter(({ type }) => type === 'acceptance');
  await project.launch();
  ok(await S.jorch('task', 'start'));
  project.commit({ 'src/hello.mjs': WORK['src/hello.mjs'] });
  refused(await S.jorch(...words()), 'not-checked'); // first, whatever the merge would say
  ok(await S.jorch('task', 'check'));
  refused(await S.jorch(...words()), 'no-tests', /no test changed, none named by the criterion, for src\/hello\.mjs\n/);
  await checked(project, { 'test/hello.test.mjs': WORK['test/hello.test.mjs'] }, 'S2');
  project.commitOnTrunk({ 'src/hello.mjs': "export const hello = 'yo';\n" });
  const head = project.inTree('S2', 'rev-parse', 'HEAD');
  refused(await S.jorch(...words()), 'merge-conflict', new RegExp(`${head} conflicts with the trunk in: src/hello\\.mjs\n`));
  assert.deepEqual(await gates(), []);
  project.inTree('S2', 'merge', '-q', '-X', 'ours', '-m', 'solved', 'dev');
  await checked(project, { 'src/solved.mjs': '1;\n' }, 'S2');
  await asking(project)(S, YES);
  assert.equal((await gates()).length, 1);
  // Born after the yes, a conflict is refused by the merge.
  project.commitOnTrunk({ 'src/hello.mjs': "export const hello = 'hey';\n" });
  refused(await project.integrate(), 'merge-conflict');
  project.inTree('S2', 'merge', '-q', '-X', 'ours', '-m', 'solved again', 'dev');
  await checked(project, { 'src/more.mjs': '1;\n' }, 'S2');
  await asking(project)(S, YES);
  ok(await project.integrate());
  assert.equal(project.merges(), 1);
  assert.equal(git('show', 'dev:src/hello.mjs'), WORK['src/hello.mjs'].trimEnd());
});

test('the question names the files outside the scope, five at most, one that a later commit takes out too', async (t) => {
  const project = await startProject(t, { 'p.md': plan() });
  const { S } = project;
  await project.launch();
  await project.ready();
  const question = async () => {
    const asked = JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance', '--file', project.text('Open the page.'))).stdout);
    return asked.questions[0].question;
  };
  const expected = (line = '') => {
    const head = project.inTree('S2', 'rev-parse', 'HEAD').slice(0, 12);
    return `Accept the work of plan hello, commit ${head} of S2? Nothing is merged yet.${line}\n\nOpen the page.`;
  };
  const outside = (files) => `\nOutside the scope of the plan, in the commits of the branch: ${files}.`;
  const add = async (...names) => checked(project, Object.fromEntries(names.map((name) => [name, 'x\n'])), 'S2');
  assert.equal(await question(), expected());
  await add('a.txt', 'docs/b.md');
  assert.equal(await question(), expected(outside('a.txt, docs/b.md')));
  project.inTree('S2', 'rm', '-q', 'a.txt');
  await add();
  assert.equal(await question(), expected(outside('a.txt, docs/b.md')));
  await add('c1', 'c2', 'c3');
  assert.equal(await question(), expected(outside('c1, c2, c3, a.txt, docs/b.md')));
  await add('d1', 'd2');
  assert.equal(await question(), expected(outside('d1, d2, c1, c2, c3, and 2 more')));
});
