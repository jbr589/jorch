// A serious finding from end to end: the merge is held, the run asks, the human says to deliver as it is, another session takes the
// run over, merges on that yes and reports it. S1 is the orchestrator, S2 the run, S3 the session that relieves it.
import { WORK, ok, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

test('a merge held on a serious finding lands on the yes of the human, even taken over; the report names it', async (t) => {
  const project = await startProject(t);
  const { O, S } = project;
  const N = project.harness('S3');
  await project.launch();
  const head = await project.ready(WORK);
  const review = project.out('review.md');
  const found = 'critical src/hello.mjs:1 - says nothing\nmajor src/hello.mjs:1 - says it once\n';
  writeFileSync(review, `${found}\nVerdict: 2 findings, commit ${head}\n`);
  refused(await project.integrate(), 'serious-findings', /holds 1 critical and 1 major findings on /);

  const options = [{ label: 'Go on', description: 'Fix.' }, { label: 'Deliver as it is', description: 'As is.', deliver: true }];
  const choice = project.text(JSON.stringify({ about: 'S2', subject: 'review-2', question: 'What now?', options }));
  await project.gate(S, 'Deliver as it is', 'arbitration', '--file', choice, '--review', review);
  const [{ id, decision, subject }] = await project.rows('gate').then((rows) => rows.filter((row) => row.type === 'arbitration'));
  assert.equal(decision, 'deliver');
  assert.match(ok(await S.jorch('status')).stderr, new RegExp(`G${id} \\(arbitration, S2\\).*\\n(.*\\n)*.*Next: run jorch integrate`));
  const answered = `G${id} ${subject} "Deliver as it is"`;
  assert.match(ok(await project.H('status')).stdout, new RegExp(`^  decided there: ${answered}$`, 'm'));

  await S.think(200_000);
  ok(await S.jorch('handover', '--note', project.text('The yes is given: integrate.')));
  await S.endTurn();
  const { stdout } = ok(await N.jorch('takeover'));
  assert.match(stdout, new RegExp(`^G${id} arbitration decided, .*"${subject}"`, 'm'));
  assert.match(ok(await project.H('status')).stdout, new RegExp(`^  decided there: ${answered}$`, 'm'));

  assert.match(ok(await N.jorch('integrate', '--review', review)).stdout, new RegExp(`^${head} is integrated: `));
  ok(await project.report({ SHA: head }, 'S3'));
  const [{ anomalies }] = await project.rows('report');
  assert.deepEqual(JSON.parse(anomalies),
    [`review: Verdict: 2 findings, commit ${head} (delivered on G${id} with 1 critical and 1 major findings)`]);
  await N.endTurn();
  assert.match(ok(await O.jorch('ack', 'S3')).stdout, /\(delivered on G\d+ with 1 critical and 1 major findings\)/);
});
