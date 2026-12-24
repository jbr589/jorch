// Scenario T, criterion 10 of increment 5: the orchestrator dies while runs work. They go on to their report and keep their
// slots, nothing starts, and the new one gets every report and is told what can start.
import { NOTHING, ok, planText, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const work = (name) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name) });

test('two runs report to a dead orchestrator, a third plan does not start; the new one closes both and launches it', async (t) => {
  const project = await startProject(t, Object.fromEntries(['a', 'b', 'c'].map((name) => [`${name}.md`, planText(name)])));
  const { H, O, repo, state, fake } = project;
  writeFileSync(join(state, 'config.json'), '{"slots": 2}');
  for (const name of ['a', 'b', 'c']) await project.go(`${name}.md`);
  ok(await O.jorch('launch', 'a'));
  ok(await O.jorch('launch', 'b'));
  await O.die();
  await until('the end of the orchestrator', () => !fake.groups().includes('S1-1'));

  for (const [name, address] of [['a', 'S2'], ['b', 'S3']]) {
    await project.ready(work(name), address);
    ok(await project.integrate(address));
    ok(await project.report({}, address));
    await project.harness(address).endTurn();
  }
  const seen = ok(await H('status')).stdout;
  assert.match(seen, /\nslots: 2 of 2, held by S2 \(a\), S3 \(b\)\nplan c has its go and waits: no slot is free/);
  assert.deepEqual((await project.rows('run')).map(({ session }) => session), ['S2', 'S3'], 'nothing starts by itself');

  assert.match(ok(await H('start', repo, '--permission-mode', 'manual', '--replace')).stdout, /^S4 is the orchestrator/);
  const next = project.harness('S4');
  const given = ok(await next.jorch('wait')).stdout;
  assert.match(given, /: report S2\nS2 reports done/);
  assert.match(given, /: report S3\nS3 reports done/);
  ok(await next.jorch('close', 'S2'));
  ok(await next.jorch('close', 'S3'));
  assert.match(ok(await next.jorch('status')).stdout, /\nplan c has its go and waits: jorch launch c\n/);
  assert.match(ok(await next.jorch('launch', 'c')).stdout, /^S5 runs c/);
  for (const address of ['S2', 'S3']) assert.deepEqual(project.left(address), NOTHING);
  assert.equal(project.merges(), 2);
});
