// Scenario V: a small task proves larger than its brief while its run works. Nothing is merged, its branch is kept, and another brief
// takes its place with a new go. Only `jorch` commands.
import { KEPT, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const FILE = 'docs/briefs/tidy.md';

test('scenario V: the run reports blocked, the trunk stays where it was; abandoned, the brief is written over and has a new go', async (t) => {
  const project = await startProject(t, {});
  const { H, O, S, git, text } = project;
  const brief = (...more) => O.jorch('brief', '--file', text(planText('tidy', ...more)));
  ok(await brief());
  await project.launch(FILE, 'tidy');
  const base = git('rev-parse', 'dev');
  ok(await S.jorch('task', 'start'));
  const head = project.commit({ 'src/half.mjs': 'half\n' });
  const found = 'the parser must change too';
  ok(await project.report({ Verdict: 'blocked', 'Open points': found, Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' }));
  await S.endTurn();

  // The run widens nothing, and nobody writes over what it still holds.
  assert.equal(git('rev-parse', 'dev'), base);
  assert.equal(JSON.parse((await project.rows('report'))[0].fields)['Open points'], found);
  const larger = { more: 'Change the parser too.\n' };
  refused(await brief(larger), 'plan-held', /is running, run by S2/);
  ok(await H('abandon', 'S2'));
  assert.deepEqual([project.left(), project.merges(), git('rev-parse', 'S2')], [KEPT, 0, head]);
  assert.equal((await project.plan('tidy')).state, 'no go');
  refused(await O.jorch('launch', 'tidy'), 'no-go');

  ok(await brief(larger));
  assert.equal(git('diff', '--name-status', base, 'dev'), `M\t${FILE}`);
  refused(await O.jorch('launch', 'tidy'), 'no-go');
  assert.match(await project.launch(FILE, 'tidy'), /^S3 runs tidy/);
  await project.finish('S3');
  ok(await O.jorch('close', 'S3'));
  assert.deepEqual([(await project.plan('tidy')).state, project.merges()], ['done', 1]);
  assert.deepEqual(project.left(), KEPT);
});
