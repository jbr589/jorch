// Criteria 4 and 6: a run cannot say that it is done without the evidence, nor before its work is on the trunk.
import { WORK, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// Refused, the report changes nothing, and the orchestrator can close nothing.
async function stays(project, result, code, words) {
  refused(result, code, words);
  assert.equal((await project.session()).state, 'active');
  assert.equal((await project.plan()).state, 'running');
  assert.deepEqual(await project.rows('report'), []);
  refused(await project.O.jorch('close', 'S2'), 'not-reported');
}

test('scenario D: done on an empty branch with the task to do is refused, and nobody can close the session', async (t) => {
  const project = await startProject(t);
  await project.launch();
  const SHA = project.git('rev-parse', 'S2');
  await stays(project, await project.report({ SHA }), 'task-not-done', /todo/);
  ok(await project.S.jorch('task', 'start'));
  await stays(project, await project.report({ SHA }), 'task-not-done', /running/);
  await project.S.endTurn();
  assert.match(ok(await project.O.jorch('status')).stdout, /\n  closure: refused: not-reported: /);
  assert.equal(project.left().groups, 1);
});

test('a report before the integration is refused, and names what is not merged', async (t) => {
  const project = await startProject(t);
  await project.launch();
  const head = await project.ready();
  await stays(project, await project.report({ SHA: head }), 'not-integrated', new RegExp(head));
  ok(await project.integrate());
  ok(await project.report());
  assert.equal((await project.plan()).state, 'done');
});

test('done without the evidence of an item, without the deviations, or on something else than what is merged', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { dod: ['it says hello', 'it is tested'] }) });
  await project.launch();
  const head = await project.ready();
  ok(await project.integrate());
  const good = '\n- D1: src/hello.mjs\n- D2: test/hello.test.mjs\n- Deviations: none';
  const wrong = [
    [{ Detail: good.replace(/\n- D2.*/, '') }, /D2/],
    [{ Detail: good.replace('test/hello.test.mjs', 'none') }, /D2/],
    [{ Detail: good.replace(/\n- Deviations.*/, '') }, /Deviations/],
    [{ Detail: good.replace('none', '') }, /Deviations/],
    [{ Detail: good, Tests: undefined }, /Tests/],
    [{ Detail: good, SHA: project.git('rev-parse', 'dev') }, new RegExp(head)],
    [{ Detail: good, Integration: 'n/a' }, /Integration/],
  ];
  for (const [changes, words] of wrong) await stays(project, await project.report(changes), 'bad-report', words);
  writeFileSync(join(project.path(), 'note.txt'), 'x');
  await stays(project, await project.report({ Detail: good }), 'dirty-worktree', /note\.txt/);
  const late = project.commit(WORK);
  await stays(project, await project.report({ Detail: good }), 'not-integrated', new RegExp(late));
  // Dropped by the session, the late commit is no obstacle any more.
  project.inTree('S2', 'reset', '-q', '--hard', head);
  ok(await project.report({ Detail: good }));
  assert.deepEqual([(await project.session()).state, (await project.plan()).state], ['reported', 'done']);
});
