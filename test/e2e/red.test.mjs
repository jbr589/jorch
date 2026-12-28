// Criterion 5: what is red stays red. One retry, then the human decides.
import { KEPT, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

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
