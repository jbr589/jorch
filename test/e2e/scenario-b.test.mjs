// Criterion 3: whatever happens to a launch, there is one run at most, and a launch that fails gives its place back.
import { NOTHING, ok, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the human and the orchestrator launch at the same time: one reservation, one worktree, one harness', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  await project.go();
  fake.set({ hold: true }); // the window of the winner waits, so the loser is the first to end
  const calls = [H('launch', 'hello'), O.jorch('launch', 'hello')];
  refused(await Promise.race(calls), '(launch-in-progress|run-live)');
  fake.set({});
  const results = await Promise.all(calls);
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 3]);
  assert.match(results.find(({ code }) => code === 0).stdout, /^S2 runs hello/);
  assert.deepEqual((await project.rows('session')).map(({ address, state }) => [address, state]), [['S1', 'active'], ['S2', 'active']]);
  assert.deepEqual((await project.rows('run')).map(({ session, live }) => [session, live]), [['S2', 1]]);
  assert.equal((await project.plan()).attempts, 1);
  assert.equal(project.heads().match(/^worktree /gm).length, 2, 'the main checkout and one worktree');
  assert.deepEqual([project.startedIn('S2').length, fake.runs().length], [1, 2]);
  refused(await H('launch', 'hello'), 'run-live');
});

test('a launcher that dies before it creates anything: the orchestrator is told, the place comes back, nothing is left', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  await project.go();
  assert.equal((await H('launch', 'hello', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.equal((await project.session()).state, 'launched');
  assert.match(ok(await O.jorch('wait')).stdout, /failed-start S2\n[^]*\nNext: jorch launch hello/);
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S3 runs hello/);
  assert.equal((await project.session()).state, 'closed');
  assert.deepEqual(project.left(), NOTHING);
  assert.deepEqual((await project.rows('worktree')).map(({ session, state }) => [session, state]), [['S2', 'removed'], ['S3', 'owned']]);
  assert.deepEqual((await project.rows('run')).map(({ session, live }) => [session, live]), [['S2', 0], ['S3', 1]]);
});

test('a launcher that dies just after it opened the window: the late window starts no harness', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  await project.go();
  fake.set({ hold: true });
  assert.equal((await H('launch', 'hello', { POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  assert.deepEqual(project.left(), { folder: true, branch: true, listed: true, groups: 1 });
  fake.set({});
  await until('the end of the late window', () => project.left().groups === 0);
  assert.deepEqual(project.startedIn('S2'), []);
  ok(await O.jorch('launch', 'hello'));
  assert.deepEqual(project.left(), NOTHING);
  assert.equal(project.startedIn('S3').length, 1);
});

test('at the ceiling of attempts the go is withdrawn, and a new go starts again', async (t) => {
  const project = await startProject(t);
  const { O, fake } = project;
  await project.go();
  fake.set({ start: 'die' });
  const { ceiling } = await project.plan();
  let last;
  for (let n = 1; n <= ceiling; n += 1) {
    assert.equal((await project.plan()).state, 'queued');
    last = await O.jorch('launch', 'hello');
    refused(last, 'start-failed');
    assert.deepEqual(project.left(`S${n + 1}`), NOTHING);
  }
  fake.set({});
  assert.deepEqual([(await project.plan()).state, (await project.plan()).attempts], ['no go', ceiling]);
  refused(await O.jorch('launch', 'hello'), 'no-go');
  // The refused launch itself hands over what it wrote.
  assert.match(last.stderr, /go-withdrawn hello in .*\n.*has used its 5 attempts/);
  assert.match(await project.launch(), new RegExp(`^S${ceiling + 2} runs hello`));
});
