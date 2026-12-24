// Criterion 5: what is red stays red, whoever says otherwise. One retry, then the human decides; nothing lands without a green test.
import { KEPT, WORK, ok, planText, refused, startProject, testFile } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PROJECT } from '../helpers/repo.mjs';

const CRITERION = ['grep', '-q', 'hello', 'src/hello.mjs'];
const question = (stdout) => JSON.parse(stdout.slice(stdout.indexOf('\n{\n')));

test('red, then a stop without a commit: the human decides, the orchestrator carries it out, the place is free', async (t) => {
  const plans = { 'p.md': planText('hello', { criterion: CRITERION }), 'q.md': planText('other') };
  const project = await startProject(t, plans);
  const { O, S } = project;
  await project.launch();
  const task = async () => {
    const [{ state, failures }] = await project.rows('task');
    return [state, failures];
  };
  ok(await S.jorch('task', 'start'));
  const head = project.commit({ 'src/hello.mjs': 'bye\n' });
  assert.match(ok(await S.jorch('task', 'check')).stdout, new RegExp(`^red: ${head}: [^]*First failure`));
  assert.deepEqual(await task(), ['failed', 1]);
  // Judged once: asked again, the same commit is not a second failure.
  assert.match(ok(await S.jorch('task', 'check')).stdout, /^red: /);
  refused(await S.jorch('gate', 'ask', 'arbitration'), 'not-failed-twice');
  project.review(head);
  refused(await project.integrate(), 'not-checked');

  ok(await S.jorch('task', 'start'));
  const second = ok(await S.jorch('task', 'failed', 'no', 'idea')).stdout;
  assert.match(second, /^Second failure/);
  assert.deepEqual(await task(), ['failed', 2]);
  refused(await S.jorch('task', 'start'), 'failed-twice');
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'failed twice', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' }));
  refused(await O.jorch('abandon', 'S2'), 'human-only');
  refused(await O.jorch('close', 'S2'), 'not-done');
  await S.answer(question(second), 'Rewrite the plan (Recommended)');
  ok(await O.jorch('abandon', 'S2'));
  assert.deepEqual([(await project.session()).state, (await project.plan()).state], ['closed', 'no go']);
  assert.deepEqual(project.left(), KEPT);
  assert.equal(project.merges(), 0);

  // The run is over: another plan can start.
  assert.match(await project.launch('q.md', 'other'), /^S3 runs other/);
});

test('a run that rewrites its criterion and the project file is judged by the authorized ones', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { criterion: CRITERION }) });
  const { S } = project;
  await project.launch();
  const easy = {
    'p.md': planText('hello'),
    'jorch.json': JSON.stringify({ ...PROJECT, test: { command: ['true'], match: ['nothing/**'] }, notCode: ['**'] }),
  };
  ok(await S.jorch('task', 'start'));
  project.commit({ ...easy, 'src/hello.mjs': 'bye\n' });
  assert.match(ok(await S.jorch('task', 'check')).stdout, /^red: /);
  ok(await S.jorch('task', 'start'));
  const head = project.commit({ ...WORK, 'test/hello.test.mjs': testFile('says hello', "throw new Error('no');") });
  assert.match(ok(await S.jorch('task', 'check')).stdout, /^green: /);
  project.review(head);
  refused(await project.integrate(), 'tests-red', /says hello/);
  assert.equal(project.merges(), 0);
});

test('no proof, no merge: red, without a test, with none that ran, unreadable, or not committed', async (t) => {
  const project = await startProject(t);
  const { S, git } = project;
  await project.launch();
  const next = async (files) => {
    const head = project.commit(files);
    assert.match(ok(await S.jorch('task', 'check')).stdout, /^green: /);
    project.review(head);
    return head;
  };
  const nothing = async (code, words) => {
    const before = git('rev-parse', 'dev');
    refused(await project.integrate(), code, words);
    assert.equal(git('rev-parse', 'dev'), before);
  };
  ok(await S.jorch('task', 'start'));
  await next({ 'src/hello.mjs': WORK['src/hello.mjs'] });
  await nothing('no-tests', /src\/hello\.mjs/);
  await next({ 'test/hello.test.mjs': testFile('says hello', "throw new Error('no');") });
  await nothing('tests-red', /says hello/);
  await next({ 'test/hello.test.mjs': "import { test } from 'node:test';\ntest.skip('later', () => {});\n" });
  await nothing('tests-not-run');
  await next({ 'test/hello.test.mjs': "console.log('no test here');\n" });
  await nothing('tests-not-run');
  const head = await next(WORK);
  // The trunk has a test command whose result is not one.
  project.commitOnTrunk({ 'jorch.json': JSON.stringify({ ...PROJECT, test: { ...PROJECT.test, command: ['echo'] } }) });
  await nothing('tests-unreadable');
  project.commitOnTrunk({ 'jorch.json': JSON.stringify(PROJECT) });
  writeFileSync(join(project.path(), 'note.txt'), 'x');
  await nothing('dirty-worktree', /note\.txt/);
  project.inTree('S2', 'clean', '-q', '-f');
  assert.match(ok(await project.integrate()).stdout, new RegExp(`^${head} is integrated`));
  assert.equal(project.merges(), 1);
});
