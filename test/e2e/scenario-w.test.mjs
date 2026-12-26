// Scenario W: a brief is written over while the question of its go shows. Only `jorch` commands.
import { ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const FILE = 'docs/briefs/tidy.md';
const GO = 'Give the go (Recommended)';

test('scenario W: the answer given to the former text lapses and starts nothing; asked again, the question has the new one', async (t) => {
  const project = await startProject(t, {});
  const { H, O, git, text } = project;
  const [former, next] = ['', 'Say goodbye too.\n'].map((more) => planText('tidy', { more }));
  const brief = (words) => O.jorch('brief', '--file', text(words));
  const ask = async () => JSON.parse(ok(await O.jorch('gate', 'ask', 'go', FILE)).stdout);
  ok(await brief(former));
  const shown = await ask();
  assert.ok(shown.questions[0].question.endsWith(`\n\n${former.trimEnd()}`));
  ok(await brief(next));
  await O.answer(shown, GO);
  ok(await H('gate', 'list'));
  assert.equal((await project.rows('gate'))[0].state, 'lapsed');
  assert.equal((await project.plan('tidy')).state, 'no go');
  assert.ok((await project.rows('notice')).some(({ kind, object }) => kind === 'gate-lapsed' && object === 'G1'));
  refused(await O.jorch('launch', 'tidy'), 'no-go');

  const again = await ask();
  assert.equal(again.questions[0].header, 'G2');
  assert.ok(again.questions[0].question.endsWith(`\n\n${next.trimEnd()}`));
  await O.answer(again, GO);
  ok(await H('gate', 'list'));
  assert.partialDeepStrictEqual(await project.plan('tidy'), { state: 'queued', revision: git('rev-parse', `dev:${FILE}`) });
  assert.match(ok(await O.jorch('launch', 'tidy')).stdout, /^S2 runs tidy/);
});
