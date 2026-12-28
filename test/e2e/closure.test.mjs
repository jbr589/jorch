// Criterion 8: a question that nobody answers about what is over holds no closure. The other cases of a closure are in
// test/lifecycle.test.mjs.
import { ok, planText, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const PLANS = { 'p.md': planText('hello'), 'q.md': planText('other') };
const AGREE = 'Close it (Recommended)';

// A choice with two answers about `about`, asked by the session of `harness`, and left without one.
async function asked(project, harness, about) {
  const file = join(project.root, 'choice.json');
  const options = ['a', 'b'].map((label) => ({ label, description: label }));
  writeFileSync(file, JSON.stringify({ about, subject: 'port', question: 'Which?', options }));
  await harness.answer(JSON.parse(ok(await harness.jorch('gate', 'ask', 'arbitration', '--file', file)).stdout));
}

test('a choice left open about a target that is over lapses with it, and holds no closure', async (t) => {
  const project = await startProject(t, PLANS);
  const { H, O, S } = project;
  await project.launch();
  await asked(project, S, 'hello');
  await S.endTurn();
  await S.type('go on');
  await project.finish();
  const states = async () => (await project.rows('gate')).filter((row) => row.type === 'arbitration').map((row) => row.state);
  assert.deepEqual(await states(), ['lapsed']);
  ok(await O.jorch('status'));
  const left = (await project.rows('notice')).filter((row) => row.kind.startsWith('gate-un') && !row.handled);
  assert.deepEqual(left, []);
  await project.gate(S, AGREE, 'closure'); // the human wrote there
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));

  // A talk: a choice about another session that is abandoned, and one about itself, which the yes passes over.
  ok(await H('talk', 'A'));
  ok(await H('talk', 'B'));
  const talk = project.harness('S3');
  await until('the talk', async () => (await project.session('S3')).turn === 1);
  await asked(project, talk, 'S4');
  ok(await H('abandon', 'S4'));
  assert.deepEqual(await states(), ['lapsed', 'lapsed']);
  await asked(project, talk, 'S3');
  const fields = ['Verdict: done', 'Integration: n/a', 'SHA: n/a', 'Open points: none', 'Detail: x', 'Frictions: none'];
  writeFileSync(project.out('report.md', 'S3'), [...fields, 'Review: n/a', 'Tests: n/a', ''].join('\n'));
  ok(await talk.jorch('report', project.out('report.md', 'S3')));
  await project.gate(talk, AGREE, 'closure');
  await talk.endTurn();
  ok(await O.jorch('close', 'S3'));
});
