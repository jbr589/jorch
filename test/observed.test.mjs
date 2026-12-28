// What is seen of a session beyond its stored state.
import { DEAD, setUp } from './helpers/launch.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { identity } from '../src/hold.mjs';
import { observedState } from '../src/observed.mjs';

test('the observed states', (t) => {
  const { registry, fixture, session } = setUp(t);
  const [alive, later] = [identity(), Date.now() + 60_000];
  const cases = [
    // stored state, holder, deadline, process of the harness, observed
    ['launched', alive, later, null, null],
    ['launched', alive, 0, alive, 'failed-start'],
    ['launched', DEAD, later, null, 'failed-start'],
    ['launched', null, null, null, 'failed-start'],
    ['active', null, null, alive, null],
    ['active', null, null, DEAD, 'interrupted'],
    ['reported', null, null, DEAD, 'interrupted'],
    ['active', alive, later, null, null],
    ['active', alive, later, DEAD, null],
    ['active', alive, 0, alive, 'interrupted'],
    ['reported', alive, 0, alive, 'interrupted'],
    ['active', DEAD, later, null, 'interrupted'],
    ['closed', null, null, DEAD, null],
  ];
  const observed = () => observedState(registry, session('S1'));
  for (const [state, holder, deadline, process, expected] of cases) {
    fixture('UPDATE session SET state = ?, holder = ?, deadline = ?, process = ?', state, holder, deadline, process);
    assert.equal(observed(), expected, `${state}, ${holder}, ${deadline}, ${process}`);
  }
  fixture("UPDATE session SET state = 'active', holder = NULL, deadline = NULL, process = ?", alive);
  const gate = 'INSERT INTO gate (session, type, plan, revision, target, question, options)';
  fixture(`${gate} VALUES ('S1', 'go', 1, 'r', 'P', 'q', '[]')`);
  assert.equal(observed(), 'waiting');
  fixture('UPDATE session SET process = ?', DEAD);
  assert.equal(observed(), 'interrupted');
  fixture("UPDATE gate SET state = 'decided'");
  fixture('UPDATE session SET process = ?', alive);
  assert.equal(observed(), null);
});
