// The sign of a tab: its rule, on rows written in a registry, then with the hooks; no tmux here. What `jorch wait` writes of it
// is in tabs-wait.test.mjs, and the bar itself in tabs.test.mjs.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { CHECK_DELAY, SILENCE_DELAY, VERSION } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { take } from '../src/reserve.mjs';
import { approveAll, open, useFake } from './helpers/fake-harness.mjs';

await approveAll(); // before the import: the module takes its adapters when it is loaded
const { showStates, stateOf } = await import('../src/tabs.mjs');
const { looked } = await import('../src/observed.mjs');
const { dialogWaits } = await import('../src/adapters.mjs');

const ME = identity();
const DEAD = JSON.stringify({ ...JSON.parse(ME), starttime: 1 });
const row = (registry, address) => registry.get('SELECT * FROM session WHERE address = ?', address);
const sign = (registry, address) => stateOf(registry, looked(registry, row(registry, address), dialogWaits));

const stamp = (at, extra) => `${JSON.stringify({ timestamp: new Date(at).toISOString(), ...extra })}\n`;
const user = (kind, content) => ({ type: 'user', origin: { kind }, message: { role: 'user', content } });

// A registry with one repository and its plan; `add` writes a session and what goes with it.
function setup(t) {
  const { state, repo, ...project } = makeRepo(t);
  const registry = project.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    tx.run("INSERT INTO plan (repo, name, path, state) VALUES (?, 'P', 'p.md', 'running')", repo);
  });
  let count = 0;
  // `session` columns, then: `events`, `gate` (`asks`), `run` (`live`), `request`, `report` (verdict) and `talk`, the rows of its
  // conversation.
  function add({ events = [], gate, run, request, report, talk, ...columns } = {}) {
    const address = `S${++count}`;
    const session = { type: 'talk', state: 'active', attempt: 1, process: ME, turn: 0, turn_at: Date.now(), ...columns };
    const names = Object.keys(session);
    seed(registry, (tx) => {
      const values = names.map((name) => session[name]);
      tx.run(`INSERT INTO session (address, name, repo, ${names}) VALUES (?, 'N', ?, ${names.map(() => '?')})`, address, repo, ...values);
      for (const act of events) tx.run('INSERT INTO event (at, actor, act, object) VALUES (1, ?, ?, ?)', address, act, address);
      if (gate !== undefined) {
        const sql = "INSERT INTO gate (session, type, target, question, options, asks) VALUES (?, 'closure', ?, 'q', '[]', ?)";
        tx.run(sql, address, address, gate);
      }
      if (run !== undefined) {
        tx.run('INSERT INTO plan (repo, name, path) VALUES (?, ?, ?)', repo, `P${count}`, `p${count}.md`);
        const sql = `INSERT INTO run (plan, session, revision, version, live)
          VALUES ((SELECT max(id) FROM plan), ?, 'r1', ?, ?)`;
        tx.run(sql, address, VERSION, run);
      }
      if (request) {
        tx.run(`INSERT INTO request (sender, addressee, type, text, repo, deadline, state)
          VALUES (?, 'S0', 'question', 'x', ?, 0, ?)`, address, repo, request);
      }
      if (report) {
        tx.run(`INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES (?, 1, ?, '{}', 'x', 'OK')`,
          address, report);
      }
    });
    if (talk) {
      const path = join(registry.dir, `${address}.jsonl`);
      writeFileSync(path, talk.map(([at, extra]) => stamp(Date.now() + at, extra)).join(''));
      seed(registry, (tx) => tx.run('INSERT INTO transcript VALUES (?, ?, ?)', address, `id-${address}`, path));
      seed(registry, (tx) => tx.run('UPDATE session SET harness_id = ? WHERE address = ?', `id-${address}`, address));
    }
    return address;
  }
  return { registry, repo, state, add };
}

const MACHINE = [[10_000, user('task-notification', 'x')]];
const HUMAN = [[10_000, user('human', 'one more thing')]];
const dialog = (since = Date.now()) => JSON.stringify({ tool: 'Bash', since });
const BUSY = '[{"id":"a"}]';
// A row written well after a dialog of a minute ago: the dialog is answered.
const ANSWERED = [[0, user('human', 'x')]];

test('each point of the rule, and each order between two points', (t) => {
  const { registry, add } = setup(t);
  const reported = { state: 'reported', report: 'done', talk: MACHINE };
  const cases = [
    ['no harness lives', null, { process: DEAD, turn: 1 }],
    ['never claimed', null, { process: null, state: 'launched' }],
    ['closed', null, { state: 'closed', turn: 1 }],
    ['relieved, whatever else', 'done', { state: 'relieved', turn: 1, gate: 1, background: BUSY, events: ['Interrupt'] }],
    ['a gate shown, while a turn runs', 'waits', { gate: 1, turn: 1 }],
    ['a dialog, while the background holds something', 'waits', { dialog: dialog(), turn: 1, background: BUSY }],
    ['a gate shown to a reported one', 'waits', { ...reported, gate: 1 }],
    ['a gate shown to an orchestrator', 'waits', { type: 'orchestrator', gate: 1 }],
    ['a go only announced', 'done', { type: 'orchestrator', gate: 0 }],
    ['a dialog that is answered', 'works', { dialog: dialog(Date.now() - 60_000), turn: 1, talk: ANSWERED }],
    ['a turn runs', 'works', { turn: 1, events: ['UserPromptSubmit'] }],
    ['a turn runs, the former one stopped', 'works', { turn: 1, events: ['Interrupt'] }],
    ['a start not over', 'works', { holder: ME, deadline: Date.now() + CHECK_DELAY, turn: null, events: ['StopFailure'] }],
    ['a start not over, never reported', 'works', { state: 'launched', holder: ME, deadline: Date.now() + CHECK_DELAY }],
    ['a turn without a sign of life', 'waits', { turn: 1, turn_at: Date.now() - SILENCE_DELAY - 1000 }],
    ['that turn, with work behind', 'works', { turn: 1, turn_at: Date.now() - SILENCE_DELAY - 1000, background: BUSY }],
    ['stopped, the background named before', 'waits', { events: ['UserPromptSubmit', 'Interrupt'], background: BUSY, run: 1 }],
    ['an error of the model, an orchestrator', 'waits', { type: 'orchestrator', events: ['StopFailure'] }],
    ['stopped after its report', 'waits', { ...reported, events: ['Interrupt'] }],
    ['stopped, then a turn that ended', 'done', { type: 'orchestrator', events: ['Interrupt', 'UserPromptSubmit', 'Stop'] }],
    ['stopped, then the end of a turn alone', 'done', { type: 'orchestrator', events: ['Interrupt', 'Stop'] }],
    ['stopped, then a new prompt', 'done', { type: 'orchestrator', events: ['StopFailure', 'UserPromptSubmit'] }],
    ['a sign of another act after the stop', 'waits', { type: 'orchestrator', events: ['Interrupt', 'PostToolUse', 'deliver'] }],
    ['background, a talk', 'works', { background: BUSY }],
    ['background, an orchestrator', 'works', { type: 'orchestrator', background: BUSY }],
    ['background, after a report', 'works', { ...reported, background: BUSY }],
    ['an empty background', 'waits', { background: '[]' }],
    ['reported done, only the machine since', 'done', reported],
    ['reported done, by a run', 'done', { ...reported, type: 'run', run: 1 }],
    ['reported done, the human wrote since', 'waits', { ...reported, talk: HUMAN }],
    ['reported done, the human wrote before', 'done', { ...reported, talk: [[-60_000, user('human', 'x')], ...MACHINE] }],
    ['reported done, nobody knows who wrote', 'waits', { ...reported, talk: undefined }],
    ['reported blocked', 'waits', { ...reported, report: 'blocked', type: 'run', run: 1 }],
    ['reported a question', 'waits', { ...reported, report: 'question' }],
    ['reported, without a current report', 'waits', { state: 'reported', run: 1 }],
    ['an idle orchestrator', 'done', { type: 'orchestrator' }],
    ['an idle run', 'works', { type: 'run', run: 1 }],
    ['a reopened run', 'waits', { type: 'run', run: 0 }],
    ['an idle talk', 'waits', {}],
    ['an idle framing', 'waits', { type: 'framing' }],
    ['a request that it sent is open', 'works', { request: 'open' }],
    ['a request of it that is answered', 'waits', { request: 'answered' }],
  ];
  for (const [name, expected, session] of cases) assert.equal(sign(registry, add(session)), expected, name);
});

test('a conversation is read again only for another report or after a hook', (t) => {
  const { registry, add } = setup(t);
  const address = add({ state: 'reported', report: 'done', talk: MACHINE });
  const [{ path }] = registry.all('SELECT path FROM transcript WHERE session = ?', address);
  assert.equal(sign(registry, address), 'done');
  appendFileSync(path, stamp(Date.now() + 20_000, user('human', 'x')));
  assert.equal(sign(registry, address), 'done', 'nothing moved: not read');
  seed(registry, (tx) => tx.run('UPDATE session SET turn_at = turn_at + 1'));
  assert.equal(sign(registry, address), 'waits', 'a hook moved: read');
  writeFileSync(path, stamp(Date.now() + 20_000, user('task-notification', 'x')));
  assert.equal(sign(registry, address), 'waits');
  seed(registry, (tx) => {
    tx.run('UPDATE report SET stale = 1');
    tx.run(`INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES (?, 2, 'done', '{}', 'x', 'OK')`, address);
  });
  assert.equal(sign(registry, address), 'done', 'another report: read');
});

test('a look records nothing, whatever it sees of the human', (t) => {
  const { registry, add } = setup(t);
  add({ state: 'reported', report: 'done', talk: HUMAN });
  add({ dialog: dialog(), turn: 1 });
  const before = registry.dump();
  showStates(registry);
  assert.deepEqual(registry.dump(), before);
  assert.equal(row(registry, 'S1').interactive, 0);
  assert.doesNotThrow(() => showStates({ all: () => { throw new Error('database is locked'); } }));
});

// A run reserved and started by the fake harness, as in harness.test.mjs.
async function started(t) {
  const { registry, repo, state } = setup(t);
  const fake = useFake(t, state);
  const session = seed(registry, (tx) => {
    tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'P', ?, 'run', 'manual')", repo);
    tx.run("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S1', 'r1', ?)", VERSION);
    return take(tx, 'session', 'S1', CHECK_DELAY);
  });
  assert.equal(sign(registry, 'S1'), null, 'reserved: no harness yet');
  open(registry, session, { cwd: repo, prompt: 'Follow the plan.' });
  for (let turns = 750; row(registry, 'S1').turn !== 1; turns--, await pause(20)) assert.ok(turns, 'never started');
  return { registry, harness: fake.harness('S1') };
}

test('with the hooks, a run whose sub-agent has woken it, then is stopped by the human, waits', async (t) => {
  const { registry, harness } = await started(t);
  await harness.endTurn([{ id: 'a', type: 'subagent' }]);
  assert.equal(sign(registry, 'S1'), 'works');
  await harness.type('the agent is done', { origin: 'task-notification' });
  assert.equal(sign(registry, 'S1'), 'works');
  await harness.interrupt();
  assert.equal(JSON.parse(row(registry, 'S1').background).length, 1, 'the background of the former turn is still there');
  assert.equal(sign(registry, 'S1'), 'waits');
  await harness.type('go on');
  await harness.endTurn([]);
  assert.equal(sign(registry, 'S1'), 'works', 'a live run goes on');
  seed(registry, (tx) => tx.run('UPDATE run SET live = 0'));
  assert.equal(sign(registry, 'S1'), 'waits', 'a reopened run');
});

test('with the hooks, a framing that has reported done has finished, then waits once the human has written there', async (t) => {
  const { registry, harness } = await started(t);
  seed(registry, (tx) => {
    tx.run("UPDATE session SET type = 'framing' WHERE address = 'S1'");
    tx.run('DELETE FROM run');
  });
  await harness.endTurn([]);
  await harness.type('report now', { origin: 'peer' });
  seed(registry, (tx) => {
    tx.run(`INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S1', 1, 'done', '{}', 'x', 'OK')`);
    tx.run("UPDATE session SET state = 'reported' WHERE address = 'S1'");
  });
  await pause(5); // the report is dated to the millisecond: what follows it is after
  await harness.endTurn([]);
  assert.equal(sign(registry, 'S1'), 'done');
  await harness.type('one more thing');
  assert.equal(sign(registry, 'S1'), 'works');
  await harness.say('Done.');
  await harness.endTurn([]);
  assert.equal(row(registry, 'S1').state, 'reported');
  assert.equal(sign(registry, 'S1'), 'waits');
});
