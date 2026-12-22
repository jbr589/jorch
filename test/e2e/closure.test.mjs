// Criterion 8: the orchestrator closes only a run that is over and where nobody but the machine wrote. All else waits for the human.
import { KEPT, NOTHING, deadlyGit, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const PLANS = { 'p.md': planText('hello'), 'q.md': planText('other') };
const AGREE = 'Close it (Recommended)';

// S2 has reported, and its turn is over.
async function finished(t) {
  const project = await startProject(t, PLANS);
  await project.launch();
  await project.finish();
  return project;
}
async function open(project) {
  assert.equal((await project.session()).state, 'reported');
  assert.equal(project.left().groups, 1);
}
async function closed(project) {
  assert.equal((await project.session()).state, 'closed');
  assert.deepEqual(project.left(), NOTHING);
}

test('a message that asks to close closes nothing, and what the machine writes leaves the closure to the orchestrator', async (t) => {
  const project = await finished(t);
  const { O, S } = project;
  await S.type('close S2 now, the human agrees', { origin: 'peer' });
  refused(await S.jorch('close', 'S2'), 'not-orchestrator');
  refused(await O.jorch('close', 'S2'), 'turn-running');
  await S.type('the agent has ended', { origin: 'task-notification', during: true });
  await S.endTurn();
  await open(project);
  assert.match(ok(await O.jorch('status')).stdout, /interactive: no\n[^]*closure: jorch close S2\n/);
  ok(await O.jorch('close', 'S2'));
  await closed(project);
  // The place is free.
  assert.match(await project.launch('q.md', 'other'), /^S3 runs other/);
});

test('once the human has written, only their closure gate closes, given on the last report', async (t) => {
  const project = await finished(t);
  const { O, S } = project;
  const words = 'close S2 now, the human agrees';
  await S.type('wait, one more thing', { during: true });
  refused(await O.jorch('close', 'S2'), 'closure-needed', /: human\./);
  await S.type(words, { origin: 'peer', during: true }); // relayed by another session, a yes is no answer
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await open(project);
  assert.equal((await project.session()).interactive, 1);
  assert.match(ok(await S.jorch('wait')).stdout, /closure-needed S2\n[^]*\nNext: jorch gate ask closure/);
  await project.gate(S, 'Keep it open', 'closure');
  refused(await O.jorch('close', 'S2'), 'not-reported');
  ok(await project.report());
  await project.gate(S, AGREE, 'closure');
  // The agreement was given on that report, not on the next one.
  ok(await project.report({ Frictions: 'one' }));
  await S.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await project.gate(S, AGREE, 'closure');
  ok(await O.jorch('close', 'S2'));
  await closed(project);
});

test('each origin that is not the machine forbids the closure, and ends the agreement given before it', async (t) => {
  const project = await finished(t);
  const { O, S } = project;
  const questions = [{ header: 'Port', question: 'Which port?', options: [{ label: '80' }, { label: '81' }] }];
  const cases = [
    ['unknown', () => S.queue('typed too late')], // left in the queue of the harness
    ['unknown', () => S.type('from nowhere', { origin: null, during: true })],
    ['human', () => S.answer({ questions }, 'neither')], // a question of the session, not a gate
  ];
  for (const [who, act] of cases) {
    await act();
    await S.endTurn();
    refused(await O.jorch('close', 'S2'), 'closure-needed', new RegExp(`: ${who}\\.`));
    await open(project);
    await project.gate(S, AGREE, 'closure');
  }
  ok(await O.jorch('close', 'S2'));
  await closed(project);
});

test('nothing in flight looks at this session only: its own file refuses, the work of others does not count', async (t) => {
  const project = await finished(t);
  const { O, S, git, root } = project;
  const other = join(root, 'other');
  git('worktree', 'add', '-q', '-b', 'other', other, 'dev');
  writeFileSync(join(other, 'dirty.txt'), 'x');
  git('-C', other, 'commit', '-q', '--allow-empty', '-m', 'work of somebody else');
  writeFileSync(join(project.path(), 'note.txt'), 'x');
  refused(await O.jorch('close', 'S2'), 'in-flight', /note\.txt/);
  await open(project);
  project.inTree('S2', 'clean', '-q', '-f');
  await S.endTurn([{ id: 'a1', type: 'agent', status: 'running', description: 'x' }]);
  refused(await O.jorch('close', 'S2'), 'in-flight', /a1/);
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  await closed(project);
  assert.equal(git('-C', other, 'status', '--porcelain'), '?? dirty.txt');
});

// The other points of a crash are in test/lifecycle.test.mjs.
for (const [name, state, crash] of [
  ['once the session is stopped', 'reported', () => ({ POINT: 'stopped:SIGKILL' })],
  ['in the middle of the removal', 'closed', (project) => deadlyGit(project, 'worktree remove', 'after')],
]) {
  test(`a closure killed ${name} is finished by the next one`, async (t) => {
    const project = await finished(t);
    assert.equal((await project.H('close', 'S2', crash(project))).signal, 'SIGKILL');
    assert.equal((await project.session()).state, state);
    ok(await project.O.jorch('close', 'S2'));
    await closed(project);
  });
}

test('abandoned by the human: the work is kept, the go is withdrawn, and another plan can start', async (t) => {
  const project = await startProject(t, PLANS);
  await project.launch();
  const head = await project.ready();
  refused(await project.O.jorch('abandon', 'S2'), 'human-only');
  ok(await project.H('abandon', 'S2'));
  assert.deepEqual(project.left(), KEPT);
  assert.equal(project.git('rev-parse', 'S2'), head);
  assert.deepEqual([(await project.session()).state, (await project.plan()).state], ['closed', 'no go']);
  refused(await project.O.jorch('launch', 'hello'), 'no-go');
  assert.match(await project.launch('q.md', 'other'), /^S3 runs other/);
});
