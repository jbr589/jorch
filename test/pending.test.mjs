// Delivery: what is due and when, then the command that waits, the hooks and the signals. A delay passes by moving the recorded
// times back, or as the time given to the function that compares it: none is waited for. A test of the last instant before a delay
// gives the time, counted from the recorded one: the test itself takes some.
import { makeRepo, run, seed, CLI } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { seen } from '../src/hold.mjs';
import { observedState } from '../src/observed.mjs';
import { DELIVERY_DELAY as D, OWN_DELAY as OWN, SILENCE_DELAY as S, VERSION } from '../src/config.mjs';
import { identity, isAlive } from '../src/hold.mjs';
import { take as reserve } from '../src/reserve.mjs';
import { due, evaluate, take } from '../src/pending.mjs';
import { newAddress, notify } from '../src/registry.mjs';
import { ends, planText, until } from './helpers/e2e.mjs';
import * as fakeAdapters from './helpers/fake-harness.mjs';
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { choice, reply } from './helpers/gates.mjs';
import { killAtEnd } from './helpers/cleanup.mjs';

const APPROVED = await fakeAdapters.approveAll();

const MIN = 60_000;

// ---- `due`, pure ----

const T = 1_000_000_000;
const IDLE = { attempt: 1, turn: 0, turn_at: T - MIN, alive: true };
const NEW = { recipient: 'S1', kind: 'sent-back', handled: 0, at: T, since: T, marks: 0, marked_at: null, mark_attempt: null, signalled: 0 };
const MARKED = { ...NEW, marks: 1, marked_at: T - MIN, mark_attempt: 1 };
const TWICE = { ...MARKED, marks: 2, marked_at: T + D };
const OFTEN = { ...TWICE, marks: 9, marked_at: T + 5 * S };
const MAIN_IDLE = { ...IDLE, type: 'orchestrator' };
const running = (at) => ({ ...IDLE, turn: 1, turn_at: at });
const LOST = running(T); // its end of turn is never told
const DEAD = { ...LOST, alive: false };
const [deliver, again, signal] = ['deliver', 'again', 'signal'];

const CASES = [
  // [what, item, session, time since T, what is due]
  ['never delivered', NEW, IDLE, 0, [deliver]],
  ['never delivered, just before', NEW, IDLE, D - 1, [deliver]],
  ['never delivered, at the delay', NEW, IDLE, D, [deliver, signal]],
  ['nobody holds the role', NEW, undefined, D, [deliver, signal]],
  ['created in a turn that runs', { ...NEW, since: null }, running(T + 5 * D), 5 * D, [deliver]],
  ['created before the turn that runs', NEW, running(T + D), D, [deliver, signal]],
  ['delivered, just before', MARKED, IDLE, D - 1, []],
  ['delivered, at the delay', MARKED, IDLE, D, [again]],
  ['nobody takes the second delivery, just before', MARKED, IDLE, 2 * D - 1, [again]],
  ['nobody takes the second delivery', MARKED, IDLE, 2 * D, [again, signal]],
  ['delivered twice, just before', TWICE, IDLE, 2 * D - 1, []],
  ['delivered twice', TWICE, IDLE, 2 * D, [signal]],
  ['delivered a second time late, just before', { ...TWICE, marked_at: T + 3 * D }, IDLE, 4 * D - 1, []],
  ['delivered a second time late', { ...TWICE, marked_at: T + 3 * D }, IDLE, 4 * D, [signal]],
  ['the last turn stopped late, just before', MARKED, { ...IDLE, turn_at: T + 3 * D }, 4 * D - 1, [again]],
  ['the last turn stopped late', MARKED, { ...IDLE, turn_at: T + 3 * D }, 4 * D, [again, signal]],
  ['turns that follow each other, just before', MARKED, { ...IDLE, turn_at: T + S }, S - 1, [again]],
  ['turns that follow each other, at the silence delay', MARKED, { ...IDLE, turn_at: T + S }, S, [again, signal]],
  ['delivered, a turn runs for hours', MARKED, running(T + 5 * S), 5 * S, []],
  ['marked by an old attempt', { ...MARKED, mark_attempt: 0 }, IDLE, 0, [deliver]],
  ['lost end of turn, still taken for running', { ...MARKED, since: null, marked_at: T }, LOST, S - 1, []],
  ['lost end of turn, delivered: again', { ...MARKED, since: null, marked_at: T }, LOST, S, [again]],
  ['lost end of turn, then the signal, just before', { ...MARKED, since: null, marked_at: T }, LOST, S + D - 1, [again]],
  ['lost end of turn, then the signal', { ...MARKED, since: null, marked_at: T }, LOST, S + D, [again, signal]],
  ['lost end of turn, delivered twice, just before', { ...TWICE, since: null, marked_at: T + S }, LOST, S + D - 1, []],
  ['lost end of turn, delivered twice', { ...TWICE, since: null, marked_at: T + S }, LOST, S + D, [signal]],
  ['lost end of turn, never delivered, just before', { ...NEW, since: null }, LOST, S - 1, [deliver]],
  ['lost end of turn, never delivered', { ...NEW, since: null }, LOST, S, [deliver, signal]],
  ['harness dead in a turn, never delivered', { ...NEW, since: null }, DEAD, D, [deliver, signal]],
  ['harness dead in a turn, delivered', { ...MARKED, since: null, marked_at: T }, DEAD, D, [again]],
  ['signalled already', { ...NEW, signalled: 1 }, IDLE, S, [deliver]],
  ['signalled, delivered once', { ...MARKED, signalled: 1 }, IDLE, D, [again]],
  ['signalled, delivered twice', { ...TWICE, signalled: 1 }, IDLE, 9 * S, []],
  ['orchestrator, delivered twice, just before', { ...TWICE, signalled: 1 }, MAIN_IDLE, D + S - 1, []],
  ['orchestrator, delivered twice', { ...TWICE, signalled: 1 }, MAIN_IDLE, D + S, [again]],
  ['orchestrator, delivered often, just before', { ...OFTEN, signalled: 1 }, MAIN_IDLE, 6 * S - 1, []],
  ['orchestrator, delivered often', { ...OFTEN, signalled: 1 }, MAIN_IDLE, 6 * S, [again]],
  ['orchestrator, delivered often, a turn runs', { ...OFTEN, signalled: 1 }, { ...running(T + 6 * S), type: 'orchestrator' }, 7 * S - 1, []],
  ['orchestrator, a signal delivered twice', { ...TWICE, kind: 'silent' }, MAIN_IDLE, 9 * S, []],
  ['a signal is never signalled', { ...NEW, kind: 'late' }, IDLE, S, [deliver]],
  ['for the human', { ...NEW, recipient: 'H' }, undefined, S, []],
  ['closed', { ...NEW, handled: 1 }, IDLE, S, []],
];

test('what is due, just before and at each delay', () => {
  for (const [what, item, session, after, expected] of CASES) assert.deepEqual(due(item, session, T + after), expected, what);
});

// ---- On a registry ----

const MAIN = { session: 'S1', attempt: 1 };
const RUN = { session: 'S2', attempt: 1 };
const HELD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' }); // a process that does not run

// `S1` is the orchestrator, `S2` runs a plan, `S3` is a talk; all idle. The process of the test stands for their harnesses.
function setUp(t) {
  const made = makeRepo(t);
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?, ?, ?, 'active', 1, ?, 0, ?, 'manual')`;
  for (const [address, type] of [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'talk']]) {
    fixture(session, address, type.toUpperCase(), made.repo, type, identity(), Date.now());
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'p', 'p.md', 'running')", made.repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S2', 'r', ?)", VERSION);

  const env = (address, attempt = 1) => ({ JORCH_STATE_DIR: made.state, JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });
  const project = {
    ...made,
    registry,
    fixture,
    env,
    one: (sql, ...values) => registry.get(sql, ...values),
    tell: (to, text = 'do it', kind = 'sent-back') =>
      seed(registry, (tx) => void notify(tx, to, kind, to, text, 'do it')),
    signals: () => registry.all("SELECT recipient, object, handled FROM notice WHERE kind = 'late' ORDER BY id").map(Object.values),
    // Everything recorded is that much older.
    pass(ms) {
      fixture('UPDATE notice SET at = at - ?1, since = since - ?1, marked_at = marked_at - ?1', ms);
      fixture('UPDATE session SET turn_at = turn_at - ?', ms);
    },
    async hook(address, event, more = {}) {
      const input = JSON.stringify({ session_id: 'c', transcript_path: '/c', hook_event_name: event, ...more });
      const done = await run(process.execPath, [CLI, 'hook'], { env: env(address), input });
      assert.deepEqual([done.code, done.stdout, done.stderr], [0, '', '']);
    },
    // What `take` gives now to a session, as ids.
    take: (address, attempt = 1, now = undefined) => take(registry, { session: address, attempt }, now).map(({ id }) => id),
    marked: () => registry.get('SELECT marked_at FROM notice WHERE id = 1').marked_at,
    look: (now) => evaluate(registry, now),
    // The command itself, in the background of its session.
    wait: (address, hook = '86400', attempt = 1) =>
      killAtEnd(t, run(process.execPath, [CLI, 'wait', '--hook', hook], { env: env(address, attempt), cwd: made.repo })),
    listener: (address) => registry.get('SELECT listener FROM session WHERE address = ?', address).listener,
    events: () => registry.get('SELECT count(*) AS n FROM event').n,
    // A plan of the queue, with its file on the trunk.
    queue(name, header = {}) {
      made.commit({ [`${name}.md`]: planText(name, header) });
      const sql = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, 'queued')";
      fixture(sql, made.repo, name, `${name}.md`, made.git('rev-parse', `dev:${name}.md`));
    },
  };
  return project;
}

const stays = async (running, time = 2500) => assert.equal(await Promise.race([running, pause(time, 'silent')]), 'silent');
// What a wait started by a hook gives: exit code 2, and everything on the error stream.
async function woken(running) {
  const { code, stdout, stderr } = await ends(running);
  assert.deepEqual([code, stdout], [2, ''], stderr);
  return stderr;
}

test('an item is given once to an attempt, and an old attempt marks nothing', (t) => {
  const made = setUp(t);
  made.tell('S2');
  assert.deepEqual(made.take('S2', 0), []);
  assert.equal(made.one('SELECT marks FROM notice').marks, 0);
  assert.deepEqual(made.take('S2'), [1]);
  assert.deepEqual(made.take('S2'), []);
  assert.deepEqual(made.take('S3'), []);
  assert.partialDeepStrictEqual(made.one('SELECT * FROM notice'), { marks: 1, mark_attempt: 1, since: null });
});

test('nothing to say: an hour of looking leaves no event, and takes no lock', (t) => {
  const made = setUp(t);
  made.fixture('UPDATE session SET listener = ?', identity()); // each has its wait: nothing is to be noted about them
  const other = new DatabaseSync(join(made.state, 'registry.db'));
  t.after(() => other.close());
  other.exec('BEGIN IMMEDIATE'); // a writer would be refused
  const before = made.events();
  for (let at = Date.now(), end = at + 60 * MIN; at < end; at += 1000) {
    evaluate(made.registry, at);
    assert.equal(take(made.registry, RUN, at).length + take(made.registry, MAIN, at).length, 0);
  }
  other.exec('ROLLBACK');
  assert.equal(made.events(), before);
});

test('a late item is signalled once, to the orchestrator, whether or not the signal is acknowledged; then closed', (t) => {
  const made = setUp(t);
  made.tell('S2');
  made.tell('S2', 'and that', 'gate-lapsed');
  made.pass(D - MIN);
  made.look();
  assert.deepEqual(made.signals(), []);
  made.pass(MIN);
  made.look();
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S2', 0]]);
  assert.equal(made.one("SELECT count(*) AS n FROM notice WHERE signalled = 1").n, 2);
  assert.equal(made.one("SELECT actor FROM event WHERE act = 'observed'").actor, 'T');
  made.fixture("UPDATE notice SET handled = 1 WHERE kind = 'late'"); // acknowledged, the cause lasting
  made.pass(S);
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S2', 1]]);
  // Its session is started again: the marks are gone, and ignored again it is signalled again.
  seed(made.registry, (tx) => void reserve(tx, 'session', 'S2', MIN));
  assert.partialDeepStrictEqual(made.one('SELECT * FROM notice WHERE id = 1'), { marks: 0, mark_attempt: null, signalled: 0 });
  made.pass(D);
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S2', 1], ['S0', 'S2', 0]]);
  // T closes a signal whose cause is over.
  made.fixture("UPDATE notice SET handled = 1 WHERE kind <> 'late'");
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S2', 1], ['S0', 'S2', 1]]);
});

test('an acceptance that nobody answers is shown to the human at the silence delay, not before, and once', (t) => {
  const made = setUp(t);
  const asked = Date.now();
  made.fixture(`INSERT INTO gate (session, type, plan, revision, target, subject, question, options, asked_at)
    VALUES ('S2', 'acceptance', 1, 'r', 'p', 'c', 'q', '[]', ?)`, asked);
  const shown = () => made.registry.all("SELECT recipient, object, text FROM notice WHERE kind = 'gate-waiting'");
  made.look(asked + S - 1);
  assert.deepEqual(shown(), []);
  made.look(asked + S);
  made.look(asked + 2 * S);
  const text = 'G1 (acceptance) waits for your answer in S2\nNext: answer it in the window of S2';
  assert.deepEqual(shown().map((one) => ({ ...one })), [{ recipient: 'H', object: 'G1', text }]);
  assert.deepEqual(made.registry.all("SELECT object FROM notice WHERE kind = 'silent' AND object = 'S2'"), [], 'it is not stuck');
});

test('the orchestrator dead for a day: one signal for the human', (t) => {
  const made = setUp(t);
  made.fixture("UPDATE session SET process = ?, turn = 1 WHERE address = 'S1'", HELD);
  made.tell('S0', 'a report', 'report'); // in the turn it was killed in
  const { since } = made.one('SELECT since FROM notice');
  made.look(since + D - 1);
  assert.deepEqual(made.signals(), []);
  made.look(since + D);
  assert.deepEqual(made.signals(), [['H', 'S1', 0]]);
  for (let hour = 0; hour < 24; hour++) {
    made.tell('S0', `news ${hour}`, 'gate-decided');
    made.pass(60 * MIN);
    made.look();
  }
  assert.deepEqual(made.signals(), [['H', 'S1', 0]]);
});

test('a go that waits for the slot of a live run is not late; its delay starts once that run is closed and it is named', (t) => {
  const made = setUp(t);
  const go = (id, plan, target) => {
    made.fixture(`INSERT INTO gate (id, session, type, plan, target, question, options, state, decision)
      VALUES (?, 'S1', 'go', ?, ?, 'q', '[]', 'decided', 'go')`, id, plan, target);
    seed(made.registry, (tx) => void notify(tx, 'S0', 'gate-decided', `G${id}`, 'go', 'launch it'));
  };
  writeFileSync(join(made.state, 'config.json'), '{"slots": 1}');
  made.queue('q');
  go(1, 2, 'q');
  made.pass(S);
  made.look();
  assert.deepEqual(made.signals(), [], 'S2 holds the slot');
  made.fixture("UPDATE plan SET state = 'done' WHERE id = 1");
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  const { closed_at: free } = made.one("SELECT closed_at FROM session WHERE address = 'S2'");
  made.look(free + D - 1);
  assert.deepEqual(made.signals(), []);
  // Named by `slot-free` just after the closure: the delay starts there. That notice is late too, from its `since`, which may be
  // a moment before its `at`.
  const { since: named } = made.one("SELECT since FROM notice WHERE kind = 'slot-free'");
  made.look(named + D - 1);
  assert.deepEqual(made.signals(), []);
  made.look(named + D);
  assert.deepEqual(made.signals(), [['H', 'S1', 0]], 'the slot is free, and nothing was launched');
  // Another run takes the slot: the signal is over, and comes back once the slot is free again.
  made.fixture("UPDATE session SET state = 'active', closed_at = NULL WHERE address = 'S2'");
  made.fixture('UPDATE run SET live = 1');
  made.look();
  made.look(); // what is over is seen at the next look
  assert.deepEqual(made.signals(), [['H', 'S1', 1]]);
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  made.look();
  made.look(Date.now() + D);
  assert.deepEqual(made.signals(), [['H', 'S1', 1], ['H', 'S1', 0]]);
});

test('a go told by its own notice alone is not late until a while after the last closure of a run', (t) => {
  const made = setUp(t);
  writeFileSync(join(made.state, 'config.json'), '{"slots": 1}');
  made.queue('q');
  made.fixture(`INSERT INTO gate (session, type, plan, target, question, options, state, decision)
    VALUES ('S1', 'go', 2, 'q', 'q', '[]', 'decided', 'go')`);
  // Its own notice says to launch it: `slot-free` never names it, and only the closure holds it back.
  seed(made.registry, (tx) => void notify(tx, 'S0', 'gate-decided', 'G1', 'go', 'run jorch launch q'));
  made.pass(S);
  made.fixture("UPDATE plan SET state = 'done' WHERE id = 1");
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  const { closed_at: free } = made.one("SELECT closed_at FROM session WHERE address = 'S2'");
  made.look(free + D - 1);
  assert.deepEqual(made.signals(), []);
  assert.equal(made.one("SELECT 1 FROM notice WHERE kind = 'slot-free'"), undefined);
  made.look(free + D);
  assert.deepEqual(made.signals(), [['H', 'S1', 0]]);
});

test('during a run, what the orchestrator can do is late as before: the go of a talk, a go already used', (t) => {
  for (const [plan, state] of [[null, 'queued'], [1, 'running']]) {
    const made = setUp(t);
    made.fixture(`INSERT INTO gate (session, type, plan, target, question, options, state, decision)
      VALUES ('S1', 'go', ?, 'x', 'q', '[]', 'decided', 'go')`, plan);
    seed(made.registry, (tx) => void notify(tx, 'S0', 'gate-decided', 'G1', 'go', 'do it'));
    made.pass(D);
    made.look();
    assert.deepEqual(made.signals(), [['H', 'S1', 0]], state);
  }
});

test('a report marked by an orchestrator killed later in that turn: one signal for the human, after its last sign', async (t) => {
  const made = setUp(t);
  await made.hook('S1', 'UserPromptSubmit');
  made.tell('S0', 'a report', 'report');
  assert.deepEqual(made.take('S1'), [1]);
  made.fixture("UPDATE session SET process = ? WHERE address = 'S1'", HELD);
  made.look(made.marked() + D - 1);
  assert.deepEqual(made.signals(), []);
  made.pass(2 * D); // its second delivery has nobody to take it
  made.look();
  made.look();
  assert.deepEqual(made.signals(), [['H', 'S1', 0]]);
});

test('no second delivery and no signal before the end of a turn, however long, that has received the item', async (t) => {
  const made = setUp(t);
  const quiet = () => {
    assert.deepEqual(made.take('S2'), []);
    made.look();
    assert.deepEqual(made.signals(), []);
  };
  // Received at work, then by a delivery between two turns, then by the second delivery.
  await made.hook('S2', 'UserPromptSubmit');
  made.tell('S2');
  assert.deepEqual(made.take('S2'), [1]);
  made.pass(40 * MIN);
  quiet();
  await made.hook('S2', 'Stop', { background_tasks: [] });
  made.fixture('UPDATE notice SET handled = 1');

  made.tell('S2');
  assert.deepEqual(made.take('S2'), [2]); // the wait of an idle session
  await made.hook('S2', 'UserPromptSubmit'); // the turn that its delivery starts
  made.pass(40 * MIN);
  quiet();
  await made.hook('S2', 'Stop', { background_tasks: [] });
  made.pass(D);
  assert.deepEqual(made.take('S2'), [2]);
  await made.hook('S2', 'UserPromptSubmit');
  made.pass(40 * MIN);
  quiet();
});

test('stopped between the mark and the delivery: the turn that receives the item holds everything back', async (t) => {
  const made = setUp(t);
  await made.hook('S2', 'UserPromptSubmit');
  made.tell('S2');
  assert.deepEqual(made.take('S2'), [1]);
  await made.hook('S2', 'Interrupt', { source: 'user', reason: 'stop' });
  await made.hook('S2', 'UserPromptSubmit');
  made.fixture("UPDATE notice SET handled = 1 WHERE kind = 'turn-failed'");
  made.pass(40 * MIN);
  assert.deepEqual(made.take('S2'), []);
  made.look();
  assert.deepEqual(made.signals(), []);
  await made.hook('S2', 'Stop', { background_tasks: [] });
  assert.deepEqual(made.take('S2'), [1]); // second delivery at that end
  made.look(made.marked() + D - 1);
  assert.deepEqual(made.signals(), []);
  made.look(made.marked() + D);
  assert.deepEqual(made.signals(), [['S0', 'S2', 0]]);
});

test('a talk where the human writes every 8 minutes: an ignored item is delivered again, then signalled', async (t) => {
  const made = setUp(t);
  made.tell('S3');
  const seen = [];
  for (let time = 0; time <= 40; time += 8) {
    await made.hook('S3', 'UserPromptSubmit');
    await made.hook('S3', 'Stop', { background_tasks: [] });
    seen.push([time, made.take('S3').length]);
    made.look();
    if (made.signals().length) break;
    made.pass(8 * MIN);
  }
  // Its delays start at the end of the first turn after the mark, at 8 minutes.
  assert.deepEqual(seen, [[0, 1], [8, 0], [16, 0], [24, 1], [32, 0], [40, 0]]);
  assert.deepEqual(made.signals(), [['S0', 'S3', 0]]);
});

test('a wait that never arms, an item marked by a command, a human every 8 minutes: signalled after 2 hours', async (t) => {
  const made = setUp(t);
  made.tell('S3');
  await made.hook('S3', 'UserPromptSubmit');
  assert.deepEqual(made.take('S3'), [1]);
  await made.hook('S3', 'Stop', { background_tasks: [] });
  for (let time = 8; time < 120; time += 8) {
    made.pass(8 * MIN);
    await made.hook('S3', 'UserPromptSubmit');
    await made.hook('S3', 'Stop', { background_tasks: [] });
    made.look();
    assert.deepEqual(made.signals(), [], `at ${time} minutes`);
  }
  made.pass(8 * MIN);
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S3', 0]]);
});

test('a lost end of turn: once silent for 2 hours, delivered again, then signalled 10 minutes later', async (t) => {
  const made = setUp(t);
  await made.hook('S2', 'UserPromptSubmit');
  made.tell('S2');
  assert.deepEqual(made.take('S2'), [1]);
  made.tell('S3');
  made.fixture("UPDATE session SET turn = 1 WHERE address = 'S3'");
  made.fixture("UPDATE notice SET since = NULL WHERE recipient = 'S3'"); // created during that turn
  made.pass(S);
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S3', 0]]);
  assert.deepEqual(made.take('S2'), [1]);
  made.look(made.marked() + D - 1);
  assert.equal(made.signals().length, 1);
  made.look(made.marked() + D);
  assert.deepEqual(made.signals().at(-1), ['S0', 'S2', 0]);
});

test('every command of a session gives it what is due, after its output and on the error stream', async (t) => {
  const made = setUp(t);
  made.tell('S2');
  const status = (more) => made.jorch(['status'], { env: { ...APPROVED, JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', ...more } });
  const first = await status();
  assert.equal(first.stderr, 'notice 1: sent-back S2\ndo it\nNext: do it\n\nOnce this is done: jorch ack 1\n');
  assert.match(first.stdout, /^S1 ORCHESTRATOR: active/);
  assert.doesNotMatch(first.stdout, /notice/);
  assert.equal((await status()).stderr, '');
  // Given by a command, it is not given again by a wait, but is after a compaction, a clear or a resume.
  const waiting = made.wait('S2');
  await stays(waiting);
  await made.hook('S2', 'SessionStart', { source: 'compact' });
  assert.match(await woken(waiting), /^notice 1: /);
  const second = made.wait('S2');
  await stays(second);
  await made.hook('S2', 'SessionStart', { source: 'resume' }); // the reservation erases, not this
  await stays(second, 1500);
  await made.hook('S2', 'SessionStart', { source: 'clear' });
  assert.match(await woken(second), /^notice 1: /);
  seed(made.registry, (tx) => void reserve(tx, 'session', 'S2', MIN));
  assert.match(await woken(made.wait('S2', '86400', 2)), /^notice 1: /);
});

test('a refused command gives what is due too, after its refusal; a wrong usage gives nothing', async (t) => {
  const made = setUp(t);
  made.tell('S2');
  const run = (...args) => made.jorch(args, { env: { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' } });
  const wrong = await run('ack');
  assert.deepEqual([wrong.code, wrong.stderr.includes('notice')], [2, false], wrong.stderr);
  const refused = await run('ack', '99');
  assert.equal(refused.code, 3);
  assert.match(refused.stderr, /^refused: unknown-notice: [^\n]+\nnotice 1: sent-back S2\n/);
  assert.deepEqual(await run('ack', '1'), { ...refused, code: 0, stdout: 'notice 1 is closed\n', stderr: '' });
});

test('one wait per session; it records itself, and ends once its attempt is over', async (t) => {
  const made = setUp(t);
  made.fixture("UPDATE session SET deaf_since = 1 WHERE address = 'S2'");
  const both = [made.wait('S2'), made.wait('S2')];
  const second = await ends(Promise.race(both));
  assert.deepEqual([second.code, second.stdout, second.stderr], [0, '', '']);
  await until('the listener', () => isAlive(made.listener('S2')));
  assert.equal(made.one("SELECT deaf_since FROM session WHERE address = 'S2'").deaf_since, null);
  const living = both.find((one) => one.child.exitCode === null);
  assert.equal(JSON.parse(made.listener('S2')).pid, living.child.pid);
  await stays(living);
  const byHand = await made.jorch(['wait'], { env: { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' } });
  assert.deepEqual([byHand.code, byHand.stdout, byHand.stderr], [0, '', '']);
  made.tell('S2');
  assert.match(await woken(living), /^notice 1: /);
  const next = made.wait('S2');
  await until('the next listener', () => made.listener('S2') && JSON.parse(made.listener('S2')).pid === next.child.pid);
  made.fixture("UPDATE session SET attempt = 2 WHERE address = 'S2'");
  const over = await ends(next);
  assert.deepEqual([over.code, over.stderr], [0, '']);
});

test('a wait ends by itself one hour before the timeout of its hook, and says so', async (t) => {
  const made = setUp(t);
  assert.equal(await woken(made.wait('S2', '3601')), 'nothing is pending, end your turn\n');
  await stays(made.wait('S2', '3660'));
});

test('a wait that ends by itself gives what is still open, however often it was given', async (t) => {
  const made = setUp(t);
  made.tell('S2');
  made.tell('S1', 'for somebody else');
  const now = Date.now();
  made.fixture("UPDATE notice SET marks = 2, mark_attempt = 1, marked_at = ?1, since = ?1 WHERE recipient = 'S2'", now);
  await stays(made.wait('S2', '3660'));
  made.fixture("UPDATE session SET listener = NULL WHERE address = 'S2'");
  assert.equal(await woken(made.wait('S2', '3600')), 'notice 1: sent-back S2\ndo it\nNext: do it\n\nOnce this is done: jorch ack 1\n');
  assert.equal(made.one('SELECT marks FROM notice WHERE id = 1').marks, 3);
});

test('a wait killed between its mark and its exit: the item is delivered again after 10 minutes', (t) => {
  const made = setUp(t);
  made.tell('S2');
  assert.deepEqual(made.take('S2'), [1]); // and nothing comes of it
  const first = made.marked();
  assert.deepEqual(made.take('S2', 1, first + D - 1), []);
  assert.deepEqual(made.take('S2', 1, first + D), [1]);
  assert.deepEqual(made.take('S2', 1, first + D + S), [], 'never a third time');
});

test('a registry locked for 20 seconds: the wait lives, and delivers', async (t) => {
  const made = setUp(t);
  const waiting = made.wait('S2');
  await until('the listener', () => made.listener('S2'));
  // Before the lock, which the wait may meet first; closed by the transaction that creates it, or the wait may give it at once.
  seed(made.registry, (tx) => {
    notify(tx, 'S2', 'sent-back', 'S2', 'do it', 'do it');
    tx.run('UPDATE notice SET handled = 1');
  });
  const other = new DatabaseSync(join(made.state, 'registry.db'), { timeout: 5000 });
  t.after(() => other.close());
  other.exec('BEGIN EXCLUSIVE');
  other.exec('UPDATE notice SET handled = 0');
  await stays(waiting, 20_000);
  other.exec('COMMIT');
  assert.match(await woken(waiting), /^notice 1: /);
});

// ---- With the fake harness, whose hooks start the waits ----

// A run whose harness listens.
async function listening(t) {
  const made = setUp(t);
  const fake = fakeAdapters.useFake(t, made.state);
  fake.listen();
  made.fixture('DELETE FROM run');
  made.fixture("DELETE FROM session WHERE address <> 'S1'");
  const session = seed(made.registry, (tx) => {
    const address = newAddress(tx);
    const sql = "INSERT INTO session (address, name, repo, type, permission_mode) VALUES (?, 'P', ?, 'run', 'manual')";
    tx.run(sql, address, made.repo);
    tx.run("INSERT INTO run (plan, session, revision, version) VALUES (1, ?, 'r', ?)", address, VERSION);
    return reserve(tx, 'session', address, 5 * MIN);
  });
  fakeAdapters.open(made.registry, session, { cwd: made.repo, prompt: 'Follow the plan.' });
  const harness = fake.harness('S2');
  const armed = () => until('a wait that lives', () => isAlive(made.listener('S2')));
  await until('the start', () => made.one("SELECT turn FROM session WHERE address = 'S2'")?.turn === 1);
  await armed();
  const turn = () => made.one("SELECT turn FROM session WHERE address = 'S2'").turn;
  const given = (count) => until(`${count} wake-ups`, async () => (await harness.woken()).length >= count);
  return { ...made, fake, harness, armed, turn, given };
}

test('an idle session is woken, a new wait is armed and keeps quiet about what was given (scenario J)', async (t) => {
  const made = await listening(t);
  await made.harness.endTurn([]);
  made.tell('S2');
  await made.given(1);
  await until('the turn', () => made.turn() === 1);
  await made.armed();
  assert.match((await made.harness.woken())[0], /^notice 1: sent-back S2\n/);
  const listener = made.listener('S2');
  await pause(2000);
  assert.equal((await made.harness.woken()).length, 1);
  assert.equal(made.listener('S2'), listener);
  made.tell('S2', 'more');
  await made.given(2);
  assert.match((await made.harness.woken())[1], /^notice 2: /);
});

test('an item that ends the wait just before a stop by the human: another wait lives (scenario K)', async (t) => {
  const made = await listening(t);
  const first = made.listener('S2');
  made.tell('S2');
  await made.given(1);
  await until('the end of the first wait', () => !isAlive(first));
  await made.harness.interrupt();
  assert.equal(made.turn(), 1); // the text starts a turn at once
  await made.armed();
  assert.notEqual(made.listener('S2'), first);
});

test('a killed wait, then an item: signalled once, and armed again at the next turn (scenario L)', async (t) => {
  const made = await listening(t);
  await made.harness.endTurn([]);
  await made.armed();
  await pause(2000); // the wait of the end of the turn has seen the living one, and ended
  process.kill(JSON.parse(made.listener('S2')).pid, 'SIGKILL');
  await until('the end of the wait', () => !isAlive(made.listener('S2')));
  made.tell('S2');
  await pause(1500);
  assert.deepEqual([made.turn(), await made.harness.woken()], [0, []]);
  made.pass(D);
  made.look();
  made.look();
  assert.deepEqual(made.signals(), [['S0', 'S2', 0]]);
  await made.harness.type('Go on');
  await made.given(1);
});

test('the end of a harness ends its wait, and no other starts', async (t) => {
  const made = await listening(t);
  const listener = made.listener('S2');
  await made.harness.die();
  await until('the end of the wait', () => !isAlive(listener));
});

test('after a compaction or a clear, the wait that lives gives again what was given', async (t) => {
  const made = await listening(t);
  made.tell('S2');
  await made.given(1);
  await made.harness.endTurn([]);
  await made.harness.endTurn([]); // of the turn that the text has started
  await made.armed();
  await made.harness.compact();
  await made.given(2);
  await made.harness.endTurn([]);
  await made.armed();
  await made.harness.clear();
  await made.given(3);
});

test('an item of T for a run whose window died is told by any command', async (t) => {
  const made = setUp(t);
  made.fixture("UPDATE session SET process = ? WHERE address = 'S2'", HELD);
  await made.jorch(['status']);
  assert.equal(made.one('SELECT kind FROM notice').kind, 'interrupted');
});

test('the notice of a session whose window has noted a kill for lack of memory says so; no other attempt nor session does', async (t) => {
  for (const [file, why] of [
    ['S2/killed-1', ': its agent was most likely killed for lack of memory'],
    ['S2/killed-2', ''], ['S3/killed-1', ''], [null, ''],
  ]) {
    const made = setUp(t);
    made.fixture("UPDATE session SET process = ? WHERE address = 'S2'", HELD);
    if (file) {
      mkdirSync(join(made.state, 'out', dirname(file)), { recursive: true });
      writeFileSync(join(made.state, 'out', file), '');
    }
    await made.jorch(['status']);
    const [line] = made.one("SELECT text FROM notice WHERE kind = 'interrupted'").text.split('\n');
    assert.equal(line, `S2 no longer runs, or never started${why}`, String(file));
  }
  // A start that never reported is told as before.
  const made = setUp(t);
  made.fixture("UPDATE session SET process = ?, state = 'launched' WHERE address = 'S2'", HELD);
  mkdirSync(join(made.state, 'out/S2'), { recursive: true });
  writeFileSync(join(made.state, 'out/S2/killed-1'), '');
  made.look();
  const [line] = made.one("SELECT text FROM notice WHERE kind = 'failed-start'").text.split('\n');
  assert.equal(line, 'S2 no longer runs, or never started');
});

// The item of a go whose plan `q` waits for its launch, as T writes it.
function goOf(made, name = 'q', next = `run jorch launch ${name}`) {
  const { id } = made.one('SELECT id FROM plan WHERE name = ?', name);
  made.fixture(`INSERT INTO gate (id, session, type, plan, target, question, options, state, decision)
    VALUES (1, 'S1', 'go', ?, ?, 'q', '[]', 'decided', 'go')`, id, name);
  seed(made.registry, (tx) => void notify(tx, 'S0', 'gate-decided', 'G1', 'go', next));
}

test('a go that can start and is left beside a live run is late; without a free slot it never is', (t) => {
  for (const [slots, expected] of [[2, [['H', 'S1', 0]]], [1, []]]) {
    const made = setUp(t);
    writeFileSync(join(made.state, 'config.json'), JSON.stringify({ slots }));
    made.queue('q');
    goOf(made);
    made.pass(2 * D);
    made.look();
    assert.deepEqual(made.signals(), expected, `${slots} slots`);
    made.fixture("UPDATE notice SET handled = 1 WHERE kind = 'late'");
  }
});

test('with several repositories, what T tells of a plan names it in full: a launch to do again, a go withdrawn left too long', (t) => {
  const made = setUp(t);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  made.fixture("UPDATE session SET state = 'launched', process = NULL, deadline = 0 WHERE address = 'S2'");
  made.look();
  const text = (kind, about) => made.one('SELECT text FROM notice WHERE kind = ? AND object = ?', kind, about).text;
  assert.match(text('failed-start', 'S2'), /\nNext: jorch launch repo:p, which clears what is left of this start$/);
  seed(made.registry, (tx) => void notify(tx, 'S3', 'go-withdrawn', `p in ${made.repo}`, 'it has no go', 'stop'));
  made.pass(D);
  made.look();
  assert.match(text('late', 'S3'), /^S3 is late: go-withdrawn repo:p has waited too long for it\n/);
  const [item] = take(made.registry, { session: 'S3', attempt: 1 });
  assert.equal(item.object, 'repo:p');
  assert.equal(made.one("SELECT object FROM notice WHERE kind = 'go-withdrawn'").object, `p in ${made.repo}`, 'the key stays');
});

test('a prerequisite done, its run still open, names the dependent plan, whose go is late only from then', (t) => {
  const made = setUp(t);
  made.queue('q', { requires: 'p' });
  // A go given again while a run lived: its notice stays open while the plan is back in the queue.
  goOf(made, 'q', 'S3 may go on, resume it if interrupted; if closed, jorch launch q');
  const told = () => made.registry.all("SELECT object, at FROM notice WHERE kind = 'slot-free' AND handled = 0");
  made.pass(S);
  made.look();
  assert.deepEqual([told(), made.signals()], [[], []]);
  made.fixture("UPDATE plan SET state = 'done' WHERE name = 'p'");
  made.look();
  const [{ object, at }] = told();
  assert.equal(object, '2');
  made.fixture("UPDATE notice SET handled = 1 WHERE kind = 'slot-free'");
  made.look(at + D - 1);
  assert.deepEqual(made.signals(), []);
  made.look(at + D);
  assert.deepEqual(made.signals(), [['H', 'S1', 0]]);
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  made.look(at + D);
  assert.deepEqual(told(), [], 'closed, its run names it no second time');
});

test('a go announced holds nothing back: no reminder at the end of a turn, no wait for the human, no notice later', async (t) => {
  const made = setUp(t);
  const asked = Date.now();
  made.fixture(`INSERT INTO gate (session, type, plan, revision, target, question, options, asks, asked_at)
    VALUES ('S1', 'go', 1, 'r', 'p', 'q', '[]', 0, ?)`, asked);
  await made.hook('S1', 'Stop', { background_tasks: [] });
  made.look(asked + S);
  const items = "SELECT 1 FROM notice WHERE kind IN ('gate-unanswered', 'gate-waiting')";
  assert.deepEqual(made.registry.all(items), []);
  assert.equal(observedState(made.registry, seen(made.one("SELECT * FROM session WHERE address = 'S1'"))), null);
});

// A decision, G1, about a gate that `session` asked, told to the orchestrator: answered at `T0`, and its turn over at `since`,
// or still running, or never recorded, when it is null.
function answered(made, { session = 'S1', since = null, kind = 'gate-decided', decided = 0 } = {}) {
  const T0 = Date.now();
  made.fixture('DELETE FROM notice');
  made.fixture('DELETE FROM gate');
  made.fixture(`INSERT INTO gate (id, session, type, target, question, options, state, decided_at)
    VALUES (1, ?, 'closure', 'S3', 'q', '[]', 'decided', ?)`, session, T0 - decided);
  made.fixture("INSERT INTO notice (recipient, kind, object, text, at, since) VALUES ('S0', ?, 'G1', 'x', ?, ?)",
    kind, T0, since === null ? null : T0 + since);
  made.fixture('UPDATE session SET turn = ?, turn_at = ? WHERE address = ?', Number(since === null), T0, 'S1');
  return T0;
}
// What a `wait` of the orchestrator gives at `now`, then, with `waiting` false, what a command gives.
const given = (made, now, waiting = true, all = false) => take(made.registry, MAIN, now, all, waiting).length;

test('a wait keeps back the answer given in its own window: for the turn, then 5 seconds, or 10 minutes after the answer', (t) => {
  const made = setUp(t);
  let T0 = answered(made);
  assert.deepEqual([given(made, T0), given(made, T0 + D - 1)], [0, 0], 'its turn runs');
  assert.equal(given(made, T0 + D), 1, 'its end may be lost');
  T0 = answered(made);
  assert.equal(given(made, T0, false), 1, 'a command gives it at once');
  T0 = answered(made);
  assert.equal(given(made, T0, true, true), 1, 'the last look of a wait gives everything');
  T0 = answered(made, { since: 0 });
  assert.deepEqual([given(made, T0 + OWN - 1), given(made, T0 + OWN)], [0, 1]);
  T0 = answered(made, { since: 0 });
  made.fixture("UPDATE session SET turn = 1, turn_at = ? WHERE address = 'S1'", T0 + 1000);
  assert.equal(given(made, T0 + OWN), 1, 'another turn holds nothing back');
  T0 = answered(made, { decided: D });
  assert.equal(given(made, T0), 1, 'told about an answer given long before');
});

test('nothing else is kept back: another kind, or the answer to a gate that another session asked', (t) => {
  const made = setUp(t);
  made.fixture("UPDATE session SET turn = 1, turn_at = ? WHERE address = 'S1'", Date.now());
  for (const session of ['S2', 'S4']) {
    if (session === 'S4') {
      made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S4', 'M', ?, 'orchestrator', 'relieved', 1)`,
        made.repo);
    }
    assert.equal(given(made, answered(made, { session })), 1, `asked by ${session}`);
  }
  assert.equal(given(made, answered(made, { kind: 'gate-lapsed' })), 1);
});

test('being kept back makes no notice late sooner: a turn begun within the 5 seconds, or one whose end is never recorded', (t) => {
  const made = setUp(t);
  // The minute at which `late` is first said, looked at for 200 of them.
  const late = (waiting, scenario) => {
    const T0 = scenario();
    for (let minute = 0; minute <= 200; minute++) {
      const now = T0 + minute * MIN;
      take(made.registry, MAIN, now, false, waiting);
      made.look(now);
      if (made.signals().some(([to, object]) => to === 'H' && object === 'S1')) return minute;
    }
    return Infinity;
  };
  const again = () => {
    const T0 = answered(made, { since: 0 });
    made.fixture("UPDATE session SET turn = 1, turn_at = ? WHERE address = 'S1'", T0 + 2000);
    return T0;
  };
  for (const scenario of [again, () => answered(made)]) {
    const [kept, plain] = [late(true, scenario), late(false, scenario)];
    assert.ok(plain < Infinity && kept >= plain, `late at ${kept} min, without the hold at ${plain}`);
  }
});

// ---- Free words to a question ----

// The choices that the run asks, one of each subject.
const choices = (made, ...subjects) => subjects.map((subject) =>
  ask(made.registry, RUN, 'arbitration', choice(made.root, { about: 'S2', subject })));
const told = (made, kind, handled = 0) =>
  made.registry.all('SELECT object FROM notice WHERE kind = ? AND handled = ? ORDER BY id', kind, handled).map(({ object }) => object);
const stateOf = (made) => observedState(made.registry, seen(made.one("SELECT * FROM session WHERE address = 'S2'")));

test('D1: after free words, no reminder at the end of the turn nor to the human; with no answer at all, both', async (t) => {
  const made = setUp(t);
  const [words] = choices(made, 'colour', 'size');
  answer(made.registry, RUN, reply(words, 'Why not green?'));
  await made.hook('S2', 'Stop', { background_tasks: [] });
  assert.deepEqual(told(made, 'gate-unanswered'), ['G2']);
  made.look(Date.now() + S);
  assert.deepEqual(told(made, 'gate-waiting'), ['G2']);
});

test('D1: two hours after free words, the session still waits for the human: never silent', async (t) => {
  const made = setUp(t);
  const [words] = choices(made, 'colour');
  answer(made.registry, RUN, reply(words, 'Why not green?'));
  await made.hook('S2', 'Stop', { background_tasks: [] });
  made.look(Date.now() + 2 * 60 * MIN);
  assert.equal(stateOf(made), 'waiting');
  const sql = "SELECT kind, object FROM notice WHERE kind IN ('gate-unanswered', 'gate-waiting') OR kind = 'silent' AND object = 'S2'";
  assert.deepEqual(made.registry.all(sql), []);
  assert.equal(made.one('SELECT state FROM gate').state, 'asked');
});

test('D1: free words close the reminder to the human that is there, and not the one of another question', (t) => {
  const made = setUp(t);
  const [words] = choices(made, 'colour', 'size');
  made.look(Date.now() + S);
  assert.deepEqual(told(made, 'gate-waiting'), ['G1', 'G2']);
  answer(made.registry, RUN, reply(words, 'Why not green?'));
  made.look();
  assert.deepEqual([told(made, 'gate-waiting'), told(made, 'gate-waiting', 1)], [['G2'], ['G1']]);
});

test('D1: asked again after free words, an answer that a hook gives is still told', (t) => {
  const made = setUp(t);
  const [words] = choices(made, 'colour');
  answer(made.registry, RUN, reply(words, 'Why not green?'));
  answer(made.registry, RUN, reply(words, 0, 'toolu_2'), 'hook');
  made.look();
  assert.deepEqual(told(made, 'gate-unanswered'), ['G1']);
});
