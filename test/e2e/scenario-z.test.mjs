// Scenario Z, with criterion 11: the human gives a go, then wants another level, while the question shows or once the run works.
// Only `jorch` commands; the fake harness says what each start was given.
import { MODELS, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

const GO = 'Give the go (Recommended)';
const at = (tier, effort) => `tier ${tier} (${MODELS[tier]} today), effort ${effort}`;
const atWork = (project, address) => until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
async function dies(project, address) {
  await atWork(project, address);
  await project.dies(address);
}

test('scenario Z: the last go answered gives the level of the next start; a go withdrawn takes its level with it', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['tier: deep', 'effort: high'] }) });
  const { H, O, git } = project;
  const ask = async (...level) => JSON.parse(ok(await O.jorch('gate', 'ask', 'go', 'p.md', ...level)).stdout);
  const says = (asked, line) => assert.equal(asked.questions[0].question.split('\n').find((it) => it.startsWith('Writes the work: ')),
    `Writes the work: implement, ${line}.`);
  const give = async (asked) => {
    await O.answer(asked, GO);
    ok(await H('gate', 'list'));
  };
  const writes = (tier, effort) => assert.deepEqual(project.level(), ['none none', `${MODELS[tier]} ${effort}`, true]);
  const revision = git('rev-parse', 'dev:p.md');

  // Another level is asked while the first question still shows.
  says(await ask(), at('deep', 'high'));
  const other = await ask('--tier', 'fast', '--effort', 'low');
  says(other, `${at('fast', 'low')}, instead of ${at('deep', 'high')}`);
  await give(other);
  assert.equal((await project.plan()).revision, revision);
  assert.equal(git('rev-parse', 'dev:p.md'), revision);
  ok(await O.jorch('launch', 'hello'));
  writes('fast', 'low');

  // Once the run works: it goes on as it is until its next resume.
  const later = await ask('--tier', 'standard', '--effort', 'max');
  says(later, `${at('standard', 'max')}, instead of ${at('fast', 'low')}. S2 has it from its next resume`);
  await give(later);
  assert.equal(project.startedIn('S2').length, 1);
  writes('fast', 'low');
  await dies(project, 'S2');
  ok(await O.jorch('resume', 'S2'));
  writes('standard', 'max');

  // Withdrawn, the run has no right to go on; given again without a level, the one of the plan.
  await dies(project, 'S2');
  ok(await H('gate', 'withdraw', 'hello'));
  refused(await O.jorch('resume', 'S2'), 'no-go');
  const again = await ask();
  says(again, at('deep', 'high'));
  await give(again);
  ok(await O.jorch('resume', 'S2'));
  writes('deep', 'high');
});

test('the level of a talk is the one of its session at its start, at a resume and at a reopening', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  const talk = project.harness('S2');
  const has = (start) => {
    assert.equal(project.startedIn('S2').length, start);
    assert.equal(project.level()[0], `${MODELS.deep} low`);
  };
  ok(await H('talk', 'CHAT', '--tier', 'deep', '--effort', 'low'));
  await atWork(project, 'S2');
  has(1);
  await dies(project, 'S2');
  ok(await O.jorch('resume', 'S2'));
  has(2);

  // Closed on its report and the agreement of the human, then reopened by them.
  await atWork(project, 'S2');
  const fields = ['Verdict: done', 'Integration: n/a', 'SHA: n/a', 'Open points: none', 'Detail: said', 'Frictions: none',
    'Review: n/a', 'Tests: n/a'];
  writeFileSync(project.out('report.md'), `${fields.join('\n')}\n`);
  ok(await talk.jorch('report', project.out('report.md')));
  await project.gate(talk, 'Close it (Recommended)', 'closure');
  await talk.endTurn();
  ok(await O.jorch('close', 'S2'));
  ok(await H('reopen', 'S2'));
  await atWork(project, 'S2');
  has(3);
});
