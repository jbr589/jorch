// What an instruction in force refuses: the table of the acts, and whom it holds.
import { WORDS, confirm, setUp } from './helpers/instruction.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guard, holding, obstructed, owes } from '../src/guard.mjs';
import { ACTS } from '../src/names.mjs';
import { TOOL } from '../src/registry.mjs';

const VALUES = ['launch', 'integration', 'push', 'all', 'none'];

// Every act, by the values of `blocks` that refuse it. An act added to ACTS without its line here is red.
const CELLS = {
  'talk frame reopen launch resume claim handover': ['launch', 'all'],
  'integrate integrated idea idea-drop brief': ['integration', 'all'],
  push: ['push', 'all'],
  'task-start task-write': ['all'],
  [`start withdraw abandon opening release released close removing removed abandoned ceiling SessionStart UserPromptSubmit Stop
    StopFailure PostToolUse gate-ask gate-answer task-check task-checked task-failed task-written sign prepared merge-found integration-refused
    report ack decide handled observed interactive closure-needed Interrupt PermissionRequest listen deliver request answer
    request-withdraw request-lapse note stopping takeover give-up given-up repo pushed push-failed cost heavy heavy-ended update refused trial try
    put-off put-off-over trial-end`]: [],
};
const cells = new Map(Object.entries(CELLS).flatMap(([acts, values]) => acts.split(/\s+/).map((act) => [act, values])));

test('the table of blocks and acts, cell by cell: refused to a session, never to the human nor to T', (t) => {
  const { registry, fixture } = setUp(t);
  assert.deepEqual(ACTS.filter((act) => !cells.has(act)), []);
  const [run, human] = [{ session: 'S2', attempt: 1 }, { name: 'H' }];
  for (const blocks of VALUES) {
    fixture('DELETE FROM acknowledgement');
    fixture('DELETE FROM instruction');
    confirm(registry, { blocks });
    const code = (act) => obstructed(registry, run, act, { session: 'S2' })?.[0] ?? null;
    for (const act of ACTS) {
      const [values, at] = [cells.get(act), `${act} under ${blocks}`];
      // Before its acknowledgement: all but what is never blocked, and the claim, which is judged as a launch only.
      const owed = values.length && act !== 'claim' ? 'unacknowledged' : null;
      assert.equal(code(act), values.includes(blocks) ? 'instructed' : owed, at);
      if (values.includes(blocks)) assert.match(guard(registry, human, act, { session: 'S2' }), /^reminder: instruction I\d+ /, at);
      else assert.equal(guard(registry, human, act, { session: 'S2' }), null, at);
      assert.equal(guard(registry, TOOL, act, { session: 'S2' }), null, at);
    }
    fixture(`INSERT INTO acknowledgement (instruction, session, acknowledged_at)
      SELECT id, 'S2', 1 FROM instruction`);
    for (const act of ACTS) {
      assert.equal(code(act), cells.get(act).includes(blocks) ? 'instructed' : null, `${act} under ${blocks}, acknowledged`);
    }
  }
});

test('the actor or what it touches is in the scope; JORCH and what the human starts pass', (t) => {
  const { registry, fixture, repo } = setUp(t);
  const code = (session, act, target) => obstructed(registry, { session, attempt: 1 }, act, target)?.[0] ?? null;
  confirm(registry, { scope: 'plans', targets: [3], blocks: 'launch' });
  assert.equal(code('S1', 'launch', { repo, plan: 3 }), 'instructed', 'by its target');
  assert.equal(code('S1', 'launch', { repo, plan: 1 }), null);
  confirm(registry, { scope: 'plans', targets: [1], blocks: 'all' });
  assert.equal(code('S2', 'integrate'), 'instructed', 'by its actor');
  assert.equal(code('S3', 'integrate', { session: 'S3' }), null, 'another plan');
  assert.equal(code('S1', 'resume', { session: 'S2' }), 'instructed');
  assert.deepEqual(owes(registry, 'S1'), [], 'a list of plans holds no JORCH');
  confirm(registry, { scope: 'repo', targets: ['/elsewhere'], blocks: 'all' });
  assert.equal(code('S4', 'task-start', { session: 'S4' }), null);
  confirm(registry, { blocks: 'all' });
  assert.equal(code('S1', 'resume', { session: 'S1' }), null, 'the resume of JORCH');
  assert.equal(code('S1', 'claim', { session: 'S1' }), null, 'the start of JORCH');
  assert.equal(code('S1', 'handover'), null, 'the handover of JORCH');
  assert.equal(code('S2', 'handover'), 'instructed', 'the one of a run');
  assert.equal(code('S4', 'claim', { session: 'S4' }), 'instructed');
  fixture("UPDATE session SET started_by = 'H' WHERE address = 'S4'");
  assert.equal(code('S4', 'claim', { session: 'S4' }), null, 'a talk that the human opens');
});

test('on one repository, what JORCH does counts by its target alone, wherever it runs; a session at work keeps its own', (t) => {
  const { registry, fixture, repo } = setUp(t);
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  const code = (session, act, target) => obstructed(registry, { session, attempt: 1 }, act, target)?.[0] ?? null;
  confirm(registry, { scope: 'repo', targets: [repo] });
  assert.equal(code('S1', 'launch', { repo: '/web', plan: 9 }), 'unacknowledged', 'it is in the scope all the same');
  fixture("INSERT INTO acknowledgement (instruction, session, acknowledged_at) VALUES (1, 'S1', 1)");
  for (const act of ['launch', 'talk', 'idea']) {
    assert.equal(code('S1', act, { repo: '/web' }), null, `${act} elsewhere`);
    assert.equal(code('S1', act, { repo }), 'instructed', `${act} there`);
  }
  assert.equal(code('S1', 'idea'), 'instructed', 'without a target, where it runs');
  assert.equal(holding(registry, { repo: '/web', id: 9 }), undefined);
  assert.equal(holding(registry, { repo, id: 3 }).id, 1);
  assert.equal(code('S4', 'idea', { repo: '/web' }), 'instructed', 'a session at work, by where it is');
  fixture("UPDATE session SET repo = '/web' WHERE address = 'S1'");
  assert.equal(code('S1', 'launch', { repo, plan: 3 }), 'instructed', 'from another repository');
  assert.equal(code('S1', 'resume', { session: 'S2' }), 'instructed');
  assert.deepEqual(owes(registry, 'S1'), []);
});

test('a refusal leaves nothing but that it happened; the human is reminded in one line', async (t) => {
  const { registry, signed, items } = setUp(t);
  const id = confirm(registry, { blocks: 'integration' });
  const events = () => registry.all('SELECT * FROM event WHERE act = ?', 'integrate').length;
  assert.throws(() => registry.write({ session: 'S2', attempt: 1 }, 'integrate', () => assert.fail('it ran')),
    { code: 'instructed', message: `instruction I${id} blocks every landing on the trunk: "${WORDS}"` });
  assert.equal(events(), 0);
  assert.ok(signed('S2').refused_at);
  assert.equal(signed('S2').acknowledged_at, null);
  const lines = [];
  t.mock.method(console, 'error', (line) => lines.push(line));
  registry.write({ name: 'H' }, 'integrate', () => {}, { target: { session: 'S2' } });
  assert.deepEqual(lines, [`reminder: instruction I${id} blocks every landing on the trunk: "${WORDS}"`]);
  assert.equal(events(), 1);
  assert.equal(items('S2', 'instruction').length, 0);
});
