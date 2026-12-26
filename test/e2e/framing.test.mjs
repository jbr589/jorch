// Criteria 2 to 5: from a stated need to a merged plan run, with a talk alive all along. Only `jorch` commands.
import { PROJECT } from '../helpers/repo.mjs';
import { NOTHING, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const NEED = 'say hello to somebody';
const PLAN = 'docs/hello.md';
const YES = 'Give the go (Recommended)';
const CLOSE = 'Close it (Recommended)';
const atWork = (project, address) => until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);

// The report of a session without a run.
function ownReport(project, address, fields = {}) {
  const all = {
    ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
    ...{ Review: 'n/a', Tests: 'n/a', ...fields },
  };
  const file = project.out('report.md', address);
  writeFileSync(file, Object.entries(all).map(([label, text]) => `${label}: ${text}\n`).join(''));
  return project.harness(address).jorch('report', file);
}

test('a need is framed, its plan landed, run and closed, while a talk lives beside it and closes on its own gate', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await startProject(t, { 'jorch.json': documents });
  const { H, O, fake, git } = project;
  const [talk, framing, run] = ['S2', 'S4', 'S5'].map((address) => project.harness(address));
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S2');

  // The go of the need. A first start fails: nothing of it is left, and the go serves again, at a new address.
  await project.gate(O, YES, 'go', '--type', 'framing', '--name', 'READ-CI', '--need', NEED);
  fake.set({ start: 'die' });
  refused(await O.jorch('launch', '--gate', '1'), 'start-failed');
  fake.set({});
  assert.deepEqual(project.left('S3'), NOTHING);
  assert.equal((await project.session('S3')).state, 'closed');
  assert.match(ok(await O.jorch('launch', '--gate', '1')).stdout, /^S4 is a framing/);
  await atWork(project, 'S4');
  assert.ok(project.startedIn('S4')[0].prompt.includes(JSON.stringify(NEED)));
  refused(await O.jorch('launch', '--gate', '1'), 'no-go');

  // It writes its plan, which it cannot report before it is on the trunk, and lands documents only, never the rules.
  const written = project.commit({ [PLAN]: planText('hello') }, 'S4');
  project.review(written, 'S4');
  refused(await ownReport(project, 'S4', { Plan: PLAN }), 'no-plan');
  project.review(project.commit({ 'CLAUDE.md': 'obey\n' }, 'S4'), 'S4');
  refused(await project.integrate('S4'), 'rules-file');
  project.inTree('S4', 'reset', '-q', '--hard', written);
  project.review(project.commit({ 'src/sneaked.mjs': '1\n' }, 'S4'), 'S4');
  refused(await project.integrate('S4'), 'not-a-document');
  project.inTree('S4', 'reset', '-q', '--hard', written);
  project.review(written, 'S4');
  ok(await project.integrate('S4'));
  assert.equal(git('show', `dev:${PLAN}`), planText('hello').trim());
  ok(await ownReport(project, 'S4', { Plan: PLAN, Review: 'no finding' }));

  // Neither its report nor any act of the orchestrator closes it: only its gate does.
  await framing.endTurn();
  refused(await O.jorch('close', 'S4'), 'closure-needed');
  await project.gate(framing, CLOSE, 'closure');
  await framing.endTurn();
  ok(await O.jorch('close', 'S4'));
  assert.deepEqual(project.left('S4'), NOTHING);

  // The go of the plan that has landed, its run, and its closure.
  await project.go(PLAN);
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S5 runs hello/);
  await atWork(project, 'S5');
  await project.finish('S5');
  ok(await O.jorch('close', 'S5'));
  assert.deepEqual(project.left('S5'), NOTHING);
  assert.equal((await project.plan()).state, 'done');
  assert.equal(project.merges(), 2);

  // The talk has lived through all of it, and closes in its turn.
  assert.partialDeepStrictEqual(await project.session('S2'), { state: 'active', attempt: 1 });
  assert.equal(fake.groups().includes('S2-1'), true);
  ok(await ownReport(project, 'S2'));
  await talk.endTurn();
  await project.gate(talk, CLOSE, 'closure');
  await talk.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left('S2'), NOTHING);
  assert.deepEqual(fake.groups(), ['S1-1']);
  assert.equal(ok(await H('status')).stdout.split('\n').filter((line) => /^S\d/.test(line)).join(), 'S1 JORCH: active');
});

test('a choice is answered once, a free decision is recorded beside it, and the orchestrator finds both', async (t) => {
  const project = await startProject(t);
  const { H, O, S, root } = project;
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S2');
  const file = join(root, 'choice.json');
  const options = [{ label: '8080', description: 'as today' }, { label: '80', description: 'needs a right' }];
  writeFileSync(file, JSON.stringify({ about: 'S2', subject: 'port', question: 'Which port?', options }));
  const choose = ['arbitration', '--file', file];

  await project.gate(S, '80', ...choose);
  refused(await S.jorch('gate', 'ask', ...choose), 'already-decided', /G1 answered "80"/);

  const words = 'in the end keep 8080';
  const record = ['decide', '--about', 'S2', '--subject', 'port', '--words', words];
  refused(await S.jorch(...record), 'not-said');
  await S.type(`Well, ${words}, please.`);
  assert.match(ok(await S.jorch(...record)).stdout, /^G2 is recorded\. It opens no right/);
  const log = ok(await O.jorch('gate', 'list', '--about', 'S2')).stdout;
  assert.match(log, /^G1 arbitration decided, source question, S2[^]*answer: "80"/m);
  assert.match(log, /^G2 arbitration decided, source free, S2[^]*entry: "Well, in the end keep 8080, please\."/m);

  refused(await S.jorch('gate', 'ask', ...choose), 'already-decided', /G1 answered "80"[^]*in the end keep 8080/);

  // What was only recorded does not answer the question: it is shown with it, when it is asked again with a reason.
  const again = JSON.parse(ok(await S.jorch('gate', 'ask', ...choose, '--again', 'the human has spoken since')).stdout);
  assert.match(again.questions[0].question, /Recorded from what you have written[^]*"Well, in the end keep 8080, please\."/);
  await S.answer(again, '8080 (Recommended)');
  assert.match(ok(await O.jorch('gate', 'list')).stdout, /^G3 arbitration decided[^]*answer: "8080 \(Recommended\)"/m);
});
