// Criterion 7: a run whose window dies goes on at the same place, and nothing of what ran before can act any more.
import { WORK, ok, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';

const seen = async (project) => /^S2 run HELLO: (.*)$/m.exec(ok(await project.H('status')).stdout)[1]; // the human looks: nothing is given to O

// `jorch resume` answers once the harness has started: its first turn begins just after, and until then it is idle without a wait.
const atWork = (project) => until('the turn of the resumed session', async () => (await project.session()).turn === 1);

// A run with a commit and a file in no commit, whose harness has died.
async function killed(t) {
  const project = await startProject(t);
  await project.launch();
  ok(await project.S.jorch('task', 'start'));
  const head = project.commit(WORK);
  project.write({ 'src/draft.mjs': 'half\n', 'src/hello.mjs': 'changed\n' });
  const kept = () => {
    assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
    assert.equal(project.inTree('S2', 'status', '--porcelain'), 'M src/hello.mjs\n?? src/draft.mjs');
    assert.deepEqual([project.read('src/draft.mjs'), project.read('src/hello.mjs')], ['half\n', 'changed\n']);
  };
  const log = await project.S.detach();
  await project.S.die();
  await until('the interruption', async () => (await seen(project)) === 'active, interrupted');
  return { ...project, head, kept, log };
}

test('killed with files not committed: resumed at the same address and place, nothing lost, the old one is silent', async (t) => {
  const project = await killed(t);
  const { O, S, fake, log } = project;
  const size = statSync(log).size;
  await until('the detached child still writes', () => statSync(log).size > size);
  assert.match(ok(await O.jorch('wait')).stdout, /interrupted S2\n[^]*\nNext: jorch resume S2\n/);
  assert.match(ok(await O.jorch('resume', 'S2')).stdout, /^S2 goes on/);
  const written = readFileSync(log, 'utf8');
  project.kept();
  const [first, second] = project.startedIn('S2');
  assert.deepEqual([second.attempt, second.cwd, second.id, second.resumed], [2, first.cwd, first.id, true]);
  await atWork(project);
  assert.deepEqual([await seen(project), (await project.plan()).attempts], ['active', 2]);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2']);

  // An act that comes from before is refused, whichever it is, and the present session goes on to the end.
  const old = project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' });
  for (const words of [['integrate', '--review', 'x'], ['task', 'failed', 'x'], ['gate', 'ask', 'closure'], ['wait']]) {
    refused(await old(...words), 'old-attempt');
  }
  assert.equal(readFileSync(log, 'utf8'), written);
  const head = project.commit({ 'src/hello.mjs': WORK['src/hello.mjs'] });
  refused(await old('task', 'check'), 'old-attempt');
  assert.match(ok(await S.jorch('task', 'check')).stdout, new RegExp(`^green: ${head}\n`));
  project.review(head);
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
});

test('two resumes at the same time: one harness', async (t) => {
  const project = await killed(t);
  const { H, O, fake } = project;
  fake.set({ hold: true }); // the window of the winner waits, so the loser is the first to end
  const calls = [H('resume', 'S2'), O.jorch('resume', 'S2')];
  refused(await Promise.race(calls), 'not-interrupted');
  fake.set({});
  assert.deepEqual((await Promise.all(calls)).map(({ code }) => code).sort(), [0, 3]);
  assert.deepEqual(project.startedIn('S2').map(({ attempt }) => attempt), [1, 2]);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2']);
  project.kept();
});

test('a resume whose harness never reports, or whose launcher dies: interrupted again, nothing lost', async (t) => {
  const project = await killed(t);
  const { H, O, fake } = project;
  fake.set({ start: 'die' });
  refused(await O.jorch('resume', 'S2'), 'start-failed');
  assert.equal(await seen(project), 'active, interrupted');
  project.kept();
  fake.set({ hold: true });
  assert.equal((await H('resume', 'S2', { POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  fake.set({});
  await until('the end of the late window', () => project.left().groups === 0);
  assert.equal(await seen(project), 'active, interrupted');
  assert.deepEqual(project.startedIn('S2').map(({ attempt }) => attempt), [1, 2], 'the late window has started no harness');
  ok(await O.jorch('resume', 'S2'));
  assert.equal(project.startedIn('S2').at(-1).attempt, 4);
  await atWork(project);
  assert.equal(await seen(project), 'active');
  project.kept();
});
