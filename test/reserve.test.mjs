// A reservation begins: refused while another process holds it, free once this one dies or its deadline passes.
import { makeRepo } from './helpers/repo.mjs';
import { killedAt, pausedAt, refused, reserve } from './helpers/reserve.mjs';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { START_DELAY } from '../src/config.mjs';
import { finish, isMine } from '../src/hold.mjs';
import { TOOL } from '../src/registry.mjs';
import { take } from '../src/reserve.mjs';

test('a reservation holds until its process dies or its deadline passes', async (t) => {
  const { state, registry: open } = makeRepo(t);
  const registry = open();
  reserve(registry);
  const start = (tx) => take(tx, 'task', 1, START_DELAY);
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const first = registry.write(TOOL, 'task-check', start);
  assert.throws(() => registry.write(TOOL, 'task-check', start), refused('in-progress'));
  mock.timers.setTime(1_000_000 + START_DELAY - 1);
  assert.throws(() => registry.write(TOOL, 'task-check', start), refused('in-progress'));
  mock.timers.setTime(1_000_000 + START_DELAY);
  assert.ok(isMine(registry, 'task', first), 'past its deadline it stays its own until somebody takes it');
  const second = registry.write(TOOL, 'task-check', start);
  assert.equal(isMine(registry, 'task', first), false);
  assert.throws(() => registry.write(TOOL, 'task-checked', (tx) => finish(tx, 'task', first)), refused('reservation-lost'));
  registry.write(TOOL, 'task-checked', (tx) => finish(tx, 'task', second));
  mock.timers.reset();

  await killedAt(t, state, `openRegistry().write(TOOL, 'task-check', (tx) => take(tx, 'task', 1, ${START_DELAY})); pause();`);
  assert.ok(registry.get('SELECT deadline FROM task').deadline > Date.now());
  registry.write(TOOL, 'task-check', start);
});

test('a reservation held by another living process is refused', async (t) => {
  const { state, registry: open } = makeRepo(t);
  const registry = open();
  reserve(registry);
  await pausedAt(t, state, `openRegistry().write(TOOL, 'task-check', (tx) => take(tx, 'task', 1, ${START_DELAY})); pause();`);
  assert.throws(() => registry.write(TOOL, 'task-check', (tx) => take(tx, 'task', 1, START_DELAY)), refused('in-progress'));
});
