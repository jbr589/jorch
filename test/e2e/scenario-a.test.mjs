// Criterion 2: an integration that is cut, repeated, doubled or overtaken never merges the work twice, and never loses a commit.
import { WORK, deadlyGit, ok, refused, slowTest, startProject, testFile } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const RUN = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
const integrated = async (project) => (await project.rows('integration')).filter((row) => row.state === 'integrated');

for (const [when, landed] of [['before', 0], ['after', 1]]) {
  test(`killed ${when} the trunk moves, asked again: one merge, the same range`, async (t) => {
    const project = await startProject(t);
    await project.launch();
    const base = project.git('rev-parse', 'dev');
    const head = await project.ready();
    const words = ['integrate', '--review', project.out('review.md')];
    const killed = await project.as(RUN)(...words, deadlyGit(project, 'update-ref', when));
    assert.equal(killed.signal, 'SIGKILL');
    assert.equal(project.merges(), landed);
    const [{ state, merge }] = await project.rows('integration');
    assert.equal(state, 'prepared');
    // The same call, by the session itself, as often as it wants.
    const answer = `${head} is integrated: ${base}..${merge}\n`;
    for (let i = 0; i < 2; i += 1) assert.equal(ok(await project.integrate()).stdout, answer);
    assert.deepEqual([project.merges(), project.git('rev-parse', 'dev')], [1, merge]);
    assert.equal((await integrated(project)).length, 1);
    ok(await project.report());
  });
}

test('a commit made after the merge is not lost under a done: checked, reviewed and merged in its turn', async (t) => {
  const project = await startProject(t);
  const { S } = project;
  await project.launch();
  const first = await project.ready();
  ok(await project.integrate());
  const middle = project.git('rev-parse', 'dev');
  const late = project.commit({ 'src/hello.mjs': 'export const hello = "hello!";\n', 'test/late.test.mjs': testFile('late') });
  refused(await project.report({ SHA: first }), 'not-integrated', new RegExp(late));
  assert.equal((await project.session()).state, 'active');
  refused(await project.integrate(), 'not-checked');
  ok(await S.jorch('task', 'check'));
  refused(await project.integrate(), 'not-reviewed'); // the review is the one of the first commit
  assert.equal(project.git('rev-parse', 'dev'), middle);
  project.review(late);
  ok(await project.integrate());
  assert.equal(project.merges(), 2);
  const base = project.git('rev-parse', `${middle}^`);
  assert.deepEqual((await integrated(project)).map((row) => [row.head, row.expected]), [[first, base], [late, middle]]);
  assert.match(project.git('show', 'dev:src/hello.mjs'), /hello!/);
  ok(await project.report());
  assert.equal((await project.plan()).state, 'done');
});

test('the work is on the trunk by another commit: the orchestrator is told, nothing is merged again', async (t) => {
  const project = await startProject(t);
  const { O, git } = project;
  await project.launch();
  const head = await project.ready();
  // Somebody merges the branch by hand.
  const merge = git('commit-tree', `${head}^{tree}`, '-p', 'dev', '-p', head, '-m', 'by hand');
  git('update-ref', 'refs/heads/dev', merge);
  refused(await project.integrate(), 'conflict');
  refused(await project.integrate(), 'conflict');
  assert.equal(git('rev-parse', 'dev'), merge);
  refused(await project.report({ SHA: head }), 'not-integrated');
  ok(await O.jorch('wait', '--handled', '1'));
  const told = (await project.rows('notice')).filter(({ kind }) => kind === 'integration-blocked');
  assert.deepEqual(told.map(({ recipient, object }) => [recipient, object]), [['S0', 'S2']]);
  // The way on of this version: the session says that it is blocked, and nobody closes it as done.
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'already on the trunk', Integration: 'n/a', Detail: 'n/a' }));
  await project.S.endTurn();
  ok(await O.jorch('ack', 'S2'));
  refused(await O.jorch('close', 'S2'), 'not-done');
});

test('two requests at the same time: one merge', async (t) => {
  const project = await startProject(t);
  const slow = slowTest(project);
  await project.launch();
  await project.ready({ ...WORK, 'test/slow.test.mjs': slow.text });
  const words = ['integrate', '--review', project.out('review.md')];
  const calls = [project.as(RUN)(...words), project.as(RUN)(...words)];
  // The tests of one are running, so the other one is the first to end.
  const second = await Promise.race(calls);
  refused(second, 'in-progress');
  await slow.reached();
  assert.equal(project.merges(), 0);
  slow.free();
  const codes = (await Promise.all(calls)).map(({ code }) => code).sort();
  assert.deepEqual(codes, [0, 3]);
  assert.deepEqual([project.merges(), (await integrated(project)).length], [1, 1]);
});

test('the trunk moves during the tests: the commit of the other one stays, and the work is merged on it', async (t) => {
  const project = await startProject(t);
  const slow = slowTest(project);
  await project.launch();
  const head = await project.ready({ ...WORK, 'test/slow.test.mjs': slow.text });
  const asked = project.integrate();
  await slow.reached();
  const other = project.commitOnTrunk({ 'other.txt': 'x' });
  slow.free();
  assert.match(ok(await asked).stdout, new RegExp(`^${head} is integrated: ${other}\\.\\.`));
  assert.equal(project.git('show', '-s', '--format=%P', 'dev'), `${other} ${head}`);
  assert.equal(project.merges(), 1);
});
