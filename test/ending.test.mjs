// The last transaction of a session.
import { ok } from './helpers/e2e.mjs';
import { setUp, started } from './helpers/launch.mjs';
import { seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endSession } from '../src/ending.mjs';

test('the end of a session changes nothing once its rights were taken again, and requeues only a running plan', async (t) => {
  const project = setUp(t);
  ok(await project.launch());
  await started(project);
  const { attempt } = project.session();
  const end = (number) => seed(project.registry, (tx) => endSession(tx, 'S2', number));
  assert.equal(end(attempt - 1), false);
  assert.deepEqual([project.session().state, project.plan().state], ['active', 'running']);
  assert.equal(end(attempt), true);
  assert.deepEqual([project.session().state, project.plan().state], ['closed', 'queued']);
  project.fixture("UPDATE plan SET state = 'running'"); // by another run, since
  assert.equal(end(attempt), false);
  assert.equal(project.plan().state, 'running');
});
