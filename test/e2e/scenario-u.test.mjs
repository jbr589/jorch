// Scenario U: a session is killed outright, resumed, then closed. The harness has recorded nothing for the first stretch: the amount
// is said to be at least that, with the tokens. The closure is the one of any run.
import { NOTHING, begun, ok, planText, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('scenario U: killed outright, resumed, then closed, a run says at least, with its tokens, and closes as any other', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['estimate: 40 min, 3 $'] }) });
  const { O, S } = project;
  await project.launch();
  await begun(project);
  await S.spend({ usd: 1, read: 200_000, written: 5000 });
  await S.spend({ usd: 2, read: 990_000, written: 30_000, agent: true, model: 'agent' });
  await project.dies('S2');
  ok(await O.jorch('resume', 'S2'));
  await begun(project);
  // The agents of the second stretch write more than was lost: only the time of the resume tells it.
  await S.spend({ usd: 3.1, read: 10_000, written: 123 });
  await S.spend({ usd: 0.5, read: 1000, written: 90_000, agent: true, model: 'agent' });
  await project.finish();
  const { stdout, stderr } = ok(await O.jorch('close', 'S2'));
  assert.equal(stderr, '');
  assert.match(stdout, /^S2 is closed\nused: \d+ min, at least 3\.60 \$ \(1\.2M tokens read, 125k written\), resumed once; estimated 40 min, 3 \$\n$/);
  assert.deepEqual([project.left(), project.merges(), (await project.plan()).state], [NOTHING, 1, 'done']);
});
