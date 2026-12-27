import { makeRepo, run, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mock, test } from 'node:test';
import { START_DELAY, VERSION, refuse } from '../src/config.mjs';
import { claim, finish, holds, identity, isAlive, isMine, take, takeRights } from '../src/hold.mjs';
import { TOOL, caller, newAddress, notify, openRegistry } from '../src/registry.mjs';
import { evaluate } from '../src/pending.mjs';
import { killAtEnd } from './helpers/cleanup.mjs';
import { ok, planText, refused as refusal, startProject } from './helpers/e2e.mjs';

const HUMAN = caller({});
const as = (session, attempt) => caller({ JORCH_SESSION: session, JORCH_ATTEMPT: String(attempt) });
const refused = (code) => (error) => error.code === code;
const events = (registry) => registry.all('SELECT * FROM event');
const src = new URL('../src/', import.meta.url).href;

// A run as a launch reserves it, by this process: plan P, session S1, attempt 1.
function reserve(registry, delay = START_DELAY) {
  return seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r')");
    tx.run("INSERT INTO plan (id, repo, name, path, revision, state) VALUES (1, '/r', 'P', 'p.md', 'r1', 'running')");
    const address = newAddress(tx);
    tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'P', '/r', 'run')", address);
    tx.run("INSERT INTO run (id, plan, session, revision, version) VALUES (1, 1, ?, 'r1', ?)", address, VERSION);
    tx.run('INSERT INTO task (run) VALUES (1)');
    return take(tx, 'session', address, delay);
  });
}
const session = (registry, address = 'S1') => registry.get('SELECT * FROM session WHERE address = ?', address);

// Edits the file as another version, or a clock, would have: the only way around `write`.
function edit(state, sql, ...values) {
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 });
  db.prepare(sql).run(...values);
  db.close();
}

// A module of its own process, with the registry and the reservation at hand.
const script = (state, code, env) =>
  run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { writeSync } from 'node:fs';
      import { openRegistry, caller, TOOL } from '${src}registry.mjs';
      import { take, claim } from '${src}hold.mjs';
      const pause = () => { writeSync(1, 'ready'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); };
      ${code}`,
    ],
    { env: { JORCH_STATE_DIR: state, ...env } },
  );

// Runs `code` up to its `pause()`. A script that ends before is a failure, not a test that hangs.
async function pausedAt(t, state, code, env) {
  const running = killAtEnd(t, script(state, code, env));
  await Promise.race([
    once(running.child.stdout, 'data'),
    running.then(({ stderr }) => assert.fail(`it ended before the pause: ${stderr}`)),
  ]);
  return { child: running.child, end: () => running }; // a promise returned as it is would be waited for
}

// The same, then really kills the process there.
async function killedAt(t, state, code) {
  const { child, end } = await pausedAt(t, state, code);
  child.kill('SIGKILL');
  assert.equal((await end()).signal, 'SIGKILL');
}

test('a new registry is the one of schema 8, byte for byte', (t) => {
  // Changed with a new schema only, never by an edit of one that was released.
  const rows = makeRepo(t).registry().all('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name');
  const digest = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  assert.equal(digest, 'b2c7c3c575cde5298f18afd629874af9cee66f9255242e16271f9469a28f27a5');
});

test('five processes on a fresh registry: one reservation, four refusals, no lock error', async (t) => {
  for (let round = 0; round < 8; round++) {
    const { state } = makeRepo(t);
    // No check before the insertion: the index alone decides.
    const code = `
      const registry = openRegistry();
      try {
        registry.write(TOOL, 'launch', (tx) => {
          tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r') ON CONFLICT DO NOTHING");
          tx.run("INSERT INTO plan (id, repo, name, path) VALUES (1, '/r', 'P', 'p.md') ON CONFLICT DO NOTHING");
          tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'P', '/r', 'run')", 'S' + process.pid);
          tx.run("INSERT INTO run (plan, session, revision, version) VALUES (1, ?, 'r1', '0.0.0')", 'S' + process.pid);
        });
        console.log('won');
      } catch (error) {
        console.log(error.code + ': ' + error.message);
      }`;
    const ends = await Promise.all(Array.from({ length: 5 }, () => script(state, code)));
    const said = ends.map(({ stdout, stderr }) => (stdout + stderr).trim()).sort();
    assert.deepEqual(said, [...Array(4).fill('taken: another one already holds this run.plan'), 'won']);
    const registry = openRegistry({ dir: state });
    assert.equal(registry.all('SELECT * FROM session').length, 1, 'a refusal leaves nothing');
    assert.equal(events(registry).length, 1);
    registry.close();
  }
});

test('the folder and the file are for their owner only', (t) => {
  const { state, registry } = makeRepo(t);
  registry();
  assert.equal(statSync(state).mode & 0o777, 0o700);
  assert.equal(statSync(join(state, 'registry.db')).mode & 0o777, 0o600);
  chmodSync(state, 0o750);
  assert.throws(registry, refused('open-folder'));
});

test('an accepted act leaves one event, a refused or failed one leaves nothing', (t) => {
  const registry = makeRepo(t).registry();
  const add = (tx) => tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r')");
  const done = registry.write(HUMAN, 'ack', (tx, event) => {
    add(tx);
    Object.assign(event, { object: 'repo', detail: { why: 'test' } });
    return 42;
  });
  assert.equal(done, 42);
  const failures = [
    [(tx) => tx.run("UPDATE repo SET trunk = 'x'") && refuse('no', 'not today'), refused('no')],
    [(tx) => tx.run("UPDATE repo SET trunk = 'x'") && null.x, TypeError],
    [(tx) => tx.run("UPDATE repo SET trunk = 'x'") && add(tx), refused('taken')],
    [async (tx) => tx.run("UPDATE repo SET trunk = 'x'"), /cannot wait/],
    [(tx) => tx.run("UPDATE repo SET trunk = 'x'") && registry.write(TOOL, 'opening', add), /within a transaction/],
  ];
  for (const [fn, expected] of failures) {
    assert.throws(() => registry.write(HUMAN, 'ack', fn), expected);
    assert.equal(registry.get('SELECT trunk FROM repo').trunk, 'dev');
  }
  const [event, ...others] = events(registry);
  assert.equal(others.length, 0);
  assert.deepEqual([event.actor, event.act, event.object, event.detail], ['H', 'ack', 'repo', '{"why":"test"}']);
  assert.ok(Math.abs(Date.now() - event.at) < 60_000);
});

test('nothing writes outside `write`', (t) => {
  const registry = makeRepo(t).registry();
  const insert = "INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r') RETURNING path";
  assert.throws(() => registry.get(insert), /readonly/);
  registry.write(TOOL, 'opening', (tx) => tx.get(insert));
  assert.throws(() => registry.all("DELETE FROM repo RETURNING path"), /readonly/);
});

test('a process killed inside a transaction leaves neither state nor event', async (t) => {
  const { state, registry, jorch } = makeRepo(t);
  reserve(registry());
  const before = (await jorch(['export'])).stdout;
  // More than the page cache holds: part of it is already in the file when the process dies.
  await killedAt(t, state, `openRegistry().write(TOOL, 'opening', (tx) => {
    tx.run("UPDATE plan SET state = 'done'");
    const text = 'x'.repeat(100_000);
    for (let i = 0; i < 100; i++) tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'k', 'o', ?)", text);
    pause();
  });`);
  assert.ok(statSync(join(state, 'registry.db')).size > 1_000_000, 'the file held part of the transaction');
  const { code, stdout, stderr } = await jorch(['export']);
  assert.equal(code, 0, stderr);
  assert.equal(stdout, before);
});

test('an act needs the current attempt number of an open session', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  registry.write(as('S1', 1), 'ack', () => {});
  registry.write(TOOL, 'resume', (tx) => take(tx, 'session', 'S1', START_DELAY));
  const count = events(registry).length;
  for (const actor of [as('S1', 1), as('S1', 3), as('S9', 1), caller({ JORCH_SESSION: 'S1' })]) {
    assert.throws(() => registry.write(actor, 'ack', () => assert.fail('it ran')), refused('old-attempt'));
  }
  registry.write(as('S1', 2), 'ack', () => {});
  seed(registry, (tx) => tx.run("UPDATE session SET state = 'closed'"));
  assert.throws(() => registry.write(as('S1', 2), 'ack', () => {}), refused('session-closed'));
  assert.equal(events(registry).length, count + 1);
});

test('an act of the human is refused from a session, unless a decided gate asks for it', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  const actor = as('S1', 1);
  for (const act of ['start', 'withdraw', 'abandon']) {
    assert.throws(() => registry.write(actor, act, () => {}), refused('human-only'));
    registry.write(HUMAN, act, () => {});
  }
  process.env.JORCH_SESSION = 'S1';
  t.after(() => delete process.env.JORCH_SESSION);
  assert.throws(() => registry.write(HUMAN, 'abandon', () => {}), refused('human-only'), 'the environment tells, not the caller');

  seed(registry, (tx) => {
    const gate = `INSERT INTO gate (session, type, plan, revision, target, question, options)
      VALUES ('S1', 'arbitration', 1, 'r1', 'S1', '?', '[]')`;
    tx.run(gate);
  });
  const abandon = () => registry.write(actor, 'abandon', (tx) => tx.run('UPDATE gate SET executed = 1'), { gate: 1 });
  assert.throws(abandon, refused('human-only'), 'an open gate allows nothing');
  seed(registry, (tx) => tx.run("UPDATE gate SET state = 'decided', decision = 'withdraw'"));
  assert.throws(abandon, refused('human-only'), 'nor does a gate that decided something else');
  seed(registry, (tx) => tx.run("UPDATE gate SET decision = 'abandon'"));
  abandon();
  assert.throws(abandon, refused('human-only'), 'a gate is executed once');
});

test('the first act of a launched session makes it active and ends its reservation; its claim does not', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  claim(registry, as('S1', 1));
  assert.equal(session(registry).state, 'launched');
  assert.ok(holds(session(registry)));
  assert.throws(() => registry.write(as('S1', 1), 'ack', () => refuse('no', 'refused')), refused('no'));
  assert.equal(session(registry).state, 'launched', 'a refused act reports nothing');
  registry.write(as('S1', 1), 'ack', () => {});
  assert.deepEqual([session(registry).state, session(registry).holder, session(registry).deadline], ['active', null, null]);
  assert.equal(session(registry).process, identity());

  seed(registry, (tx) => tx.run("UPDATE session SET state = 'reported'"));
  registry.write(TOOL, 'resume', (tx) => take(tx, 'session', 'S1', START_DELAY));
  assert.equal(session(registry).process, null, 'the former process is not the harness of this start');
  registry.write(as('S1', 2), 'ack', () => {});
  assert.deepEqual([session(registry).state, session(registry).holder], ['reported', null]);
});

test('closing a session ends its run, its lease, its reservation, its open gates and its items', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  seed(registry, (tx) => {
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
    const gate = `INSERT INTO gate (session, type, plan, revision, target, question, options, state)
      VALUES ('S1', ?, 1, 'r1', 'S1', '?', '[]', ?)`;
    tx.run(gate, 'go', 'decided');
    tx.run(gate, 'closure', 'asked');
    for (const to of ['S1', 'S0']) notify(tx, to, 'sent-back', 'S1', 'what', 'next');
  });
  seed(registry, (tx) => tx.run("UPDATE session SET state = 'closed'"));
  assert.equal(registry.get('SELECT live FROM run').live, 0);
  assert.equal(registry.get('SELECT state FROM lease').state, 'closed');
  assert.deepEqual(registry.all('SELECT state FROM gate ORDER BY id').map(({ state }) => state), ['decided', 'lapsed']);
  assert.equal(session(registry).holder, null);
  // Nobody will read what was sent to it.
  assert.deepEqual(registry.all('SELECT handled FROM notice ORDER BY id').map(({ handled }) => handled), [1, 0]);
});

test('each time is given by the database, once', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  const set = (sql) => seed(registry, (tx) => void tx.run(sql));
  const time = (column, table) => registry.get(`SELECT ${column} AS at FROM ${table}`).at;
  const began = Date.now() - 1000;
  set(`INSERT INTO gate (session, type, plan, revision, target, question, options) VALUES ('S1', 'go', 1, 'r1', 'P', '?', '[]')`);
  set("INSERT INTO integration (session, run, head) VALUES ('S1', 1, 'c')");
  set("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S1', 1, 'done', '{}', '', 'OK')");
  set("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'report', 'S1', '')");
  set("UPDATE task SET state = 'running'");
  assert.equal(time('ended_at', 'task'), null);
  set("UPDATE task SET state = 'failed', failures = 1");
  assert.equal(time('ended_at', 'task'), null, 'there is one more try');
  set("UPDATE task SET state = 'done'");
  set("UPDATE session SET state = 'closed'");
  const times = [['asked_at', 'gate'], ['at', 'integration'], ['at', 'report'], ['at', 'notice'], ['started_at', 'task']];
  times.push(['ended_at', 'task'], ['closed_at', 'session']);
  for (const [column, table] of times) assert.ok(time(column, table) >= began && time(column, table) <= Date.now() + 1, table);
  for (const [column, table] of times) set(`UPDATE ${table} SET ${column} = 1`);
  set("UPDATE task SET state = 'running'");
  set("UPDATE task SET state = 'done'");
  set("UPDATE session SET state = 'closed'");
  for (const [column, table] of times) assert.equal(time(column, table), 1, `${table}.${column}`);

  set("UPDATE task SET state = 'todo', started_at = NULL, ended_at = NULL, failures = 1");
  set("UPDATE task SET state = 'failed', failures = 2");
  assert.ok(time('ended_at', 'task') > 1, 'the second failure ends the task');
});

test('every act of a session is a sign of its life, and a refused one is not', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  const seen = () => session(registry).turn_at;
  assert.equal(seen(), null);
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  claim(registry, as('S1', 1));
  assert.equal(seen(), 1_000_000);
  mock.timers.setTime(1_000_500);
  assert.throws(() => registry.write(as('S1', 1), 'ack', () => refuse('no', 'refused')), refused('no'));
  assert.equal(seen(), 1_000_000);
  registry.write(as('S1', 1), 'Stop', () => {});
  assert.equal(seen(), 1_000_500);
});

test('the database itself refuses a second holder and a state that is not stored', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  seed(registry, (tx) =>
    tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'Q', '/r', 'run')", newAddress(tx)),
  );
  const twice = {
    lease: ["INSERT INTO lease (session) VALUES ('S1')", "INSERT INTO lease (session) VALUES ('S2')"],
    worktree: ['S1', 'S2'].map((s) => `INSERT INTO worktree (session, path, branch, base) VALUES ('${s}', '/w', '${s}', 'c')`),
    gate: Array(2).fill(
      `INSERT INTO gate (session, type, plan, revision, target, question, options)
        VALUES ('S1', 'go', 1, 'r1', 'P', '?', '[]')`,
    ),
    integration: Array(2).fill("INSERT INTO integration (session, head) VALUES ('S1', 'c')"),
  };
  for (const [name, [first, second]] of Object.entries(twice)) {
    registry.write(TOOL, 'opening', (tx) => tx.run(first));
    assert.throws(() => registry.write(TOOL, 'opening', (tx) => tx.run(second)), refused('taken'), name);
  }
  for (const state of ['waiting', 'interrupted']) {
    const stored = (tx) => tx.run('UPDATE session SET state = ?', state);
    assert.throws(() => registry.write(TOOL, 'opening', stored), /CHECK constraint/);
  }
});

test('the same question may be open for two repositories, once for each; two repositories never have the same name', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  const act = (sql) => () => registry.write(TOOL, 'opening', (tx) => tx.run(sql));
  const add = (path, label) => act(`INSERT INTO repo (path, trunk, label) VALUES ('${path}', 'dev', '${label}')`);
  assert.throws(add('/s', 'r'), refused('taken'));
  add('/s', 's')();
  const ask = (repo) => act(`INSERT INTO gate (session, type, target, question, options, repo) VALUES ('S1', 'go', 'P', '?', '[]', '${repo}')`);
  ask('/r')();
  ask('/s')();
  for (const repo of ['/r', '/s']) assert.throws(ask(repo), refused('taken'), repo);
});

test('one session holds the lease, whatever the state of its handover; the one it has relieved may still be there', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  const act = (sql) => () => registry.write(TOOL, 'opening', (tx) => tx.run(sql));
  seed(registry, (tx) => tx.run("INSERT INTO session (address, name, repo, type) VALUES ('S2', 'Q', '/r', 'orchestrator')"));
  act("INSERT INTO lease (session, state) VALUES ('S1', 'handing-over')")();
  for (const state of ['active', 'handing-over']) {
    assert.throws(act(`INSERT INTO lease (session, state) VALUES ('S2', '${state}')`), refused('taken'), state);
  }
  act("UPDATE lease SET state = 'relieved'")();
  act("INSERT INTO lease (session) VALUES ('S2')")();
  assert.throws(act("UPDATE lease SET state = 'handing-over'"), refused('taken'));
});

test('a session has one handover open, another session may have its own, and nobody comes in twice', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  seed(registry, (tx) => {
    for (const address of ['S2', 'S3', 'S4', 'S5']) {
      tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'Q', '/r', 'run')", address);
    }
  });
  const act = (sql) => () => registry.write(TOOL, 'opening', (tx) => tx.run(sql));
  const open = (outgoing, incoming) => act(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, deadline)
    VALUES ('${outgoing}', 1, '${incoming}', 'n', 1)`);
  open('S1', 'S3')();
  open('S2', 'S4')();
  assert.throws(open('S1', 'S5'), refused('taken'));
  act("UPDATE handover SET state = 'given-up', reason = 'r' WHERE outgoing = 'S1'")();
  assert.throws(open('S1', 'S3'), refused('taken'));
  open('S1', 'S5')();
  const rows = registry.all('SELECT * FROM handover ORDER BY id');
  assert.deepEqual(rows.map(({ outgoing, incoming, state }) => `${outgoing} ${incoming} ${state}`),
    ['S1 S3 given-up', 'S2 S4 open', 'S1 S5 open']);
  assert.deepEqual(rows.map(({ at, ended_at: ended }) => [at > 0, ended > 0]), [[true, true], [true, false], [true, false]]);
});

test('closing a session lapses the question of its closure, whoever has asked it', (t) => {
  const registry = makeRepo(t).registry();
  reserve(registry);
  seed(registry, (tx) => {
    for (const address of ['S2', 'S3']) {
      tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'Q', '/r', 'orchestrator')", address);
    }
    for (const [type, target] of [['closure', 'S2'], ['closure', 'S3'], ['green-light', 'S2']]) {
      tx.run("INSERT INTO gate (session, type, target, question, options) VALUES ('S3', ?, ?, '?', '[]')", type, target);
    }
    tx.run("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  });
  const gates = registry.all('SELECT type, target, state FROM gate ORDER BY id').map((row) => Object.values(row).join(' '));
  assert.deepEqual(gates, ['closure S2 lapsed', 'closure S3 asked', 'green-light S2 asked']);
});

test('an orchestrator whose handover is open keeps the role, with every right', async (t) => {
  const project = await startProject(t, { 'p.md': planText(), 'q.md': planText('other') });
  const { H, O, S, state, repo, text } = project;
  await project.launch();
  edit(state, "UPDATE lease SET state = 'handing-over'");
  // It is asked as JORCH during its own turn, is given what is sent to the role, and answers it.
  ok(await S.jorch('request', 'JORCH', 'question', '--file', text('which port?')));
  const [{ since }] = (await project.rows('notice')).filter(({ kind }) => kind === 'request');
  assert.equal(since, null, 'the delays of an item start at the end of the turn of its reader');
  assert.match(ok(await O.jorch('status')).stderr, /^notice \d+: request Q1\n/);
  ok(await O.jorch('answer', '1', '--file', text('8080')));
  ok(await O.jorch('request', 'hello', 'question', '--file', text('is it free?')));
  assert.deepEqual((await project.rows('request')).map(({ sender, state: now }) => `${sender} ${now}`), ['S2 answered', 'S0 open']);
  await project.go('q.md');
  ok(await O.jorch('launch', 'other'));
  refusal(await H('start', repo, '--permission-mode', 'manual'), 'lease-held', /S1 is the orchestrator/);
  // Late, it is named, and the human is told, for the items of the role as for its own.
  await O.endTurn();
  const registry = project.registry();
  seed(registry, (tx) => {
    tx.run("UPDATE notice SET handled = 1 WHERE recipient <> 'S0'");
    notify(tx, 'S1', 'sent-back', 'S1', 'what', 'next');
  });
  evaluate(registry, Date.now() + 60 * 60_000);
  const late = registry.all("SELECT recipient, object FROM notice WHERE kind = 'late' ORDER BY id").map(Object.values);
  assert.deepEqual(late, [['H', 'S1']]);
});

test('a registry or a live run of a newer version is refused, also by a process that is already open', async (t) => {
  const { state, registry, jorch } = makeRepo(t);
  const open = registry();
  reserve(open);
  edit(state, "UPDATE run SET version = '99.10.0'");
  assert.throws(registry, refused('newer-run'));
  edit(state, 'UPDATE run SET live = 0');
  registry();
  edit(state, 'UPDATE run SET live = 1, version = ?', VERSION);
  edit(state, "UPDATE meta SET schema = 99, tool = '99.10.0'");
  assert.throws(registry, refused('newer-registry'));
  assert.throws(() => open.write(TOOL, 'ack', () => {}), refused('newer-registry'));
  assert.match((await jorch(['export'])).stderr, /^refused: newer-registry: /);
});

test('the schema is not upgraded while a run is live', (t) => {
  const { state, registry } = makeRepo(t);
  reserve(registry());
  edit(state, 'UPDATE meta SET schema = schema - 1');
  // The tables are already those of this version: the refusal comes before anything looks at them.
  assert.throws(registry, refused('live-run'));
});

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

test('the window claims its start, once, and the launcher does not take that for a loss', async (t) => {
  const { state, registry: open } = makeRepo(t);
  const registry = open();
  const taken = reserve(registry);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const window = await pausedAt(t, state, 'claim(openRegistry(), caller()); pause();', env);
  const { holder, process: harness } = session(registry);
  assert.equal(JSON.parse(holder).pid, window.child.pid);
  assert.equal(harness, holder);
  assert.ok(isMine(registry, 'session', taken));
  assert.match((await script(state, 'claim(openRegistry(), caller());', env)).stderr, /already runs S1/);
});

test('a claim is refused when the reservation no longer holds or the attempt is old', async (t) => {
  const cases = {
    'deadline passed': [(registry) => reserve(registry, 0), 'reservation-lost'],
    'rights taken away': [(registry) => reserve(registry) && seed(registry, (tx) => takeRights(tx, 'S1')), 'old-attempt'],
    'new start': [
      (registry) => reserve(registry, 0) && seed(registry, (tx) => take(tx, 'session', 'S1', START_DELAY)),
      'old-attempt',
    ],
    'start already reported': [
      (registry) => reserve(registry) && registry.write(as('S1', 1), 'ack', () => {}),
      'reservation-lost',
    ],
  };
  for (const [name, [prepare, code]] of Object.entries(cases)) {
    const registry = makeRepo(t).registry();
    prepare(registry);
    const count = events(registry).length;
    assert.throws(() => claim(registry, as('S1', 1)), refused(code), name);
    assert.equal(session(registry).process, null, name);
    assert.equal(events(registry).length, count, name);
  }
  const { state, registry: open } = makeRepo(t);
  const registry = open();
  reserve(registry, 0);
  await killedAt(t, state, `openRegistry().write(TOOL, 'opening', (tx) => take(tx, 'session', 'S1', ${START_DELAY})); pause();`);
  assert.throws(() => claim(registry, as('S1', 2)), refused('reservation-lost'), 'launcher dead');
});

test('a process is its number, its start in the clock of the kernel and the boot', async (t) => {
  const mine = JSON.parse(identity());
  const ticks = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
  const uptime = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
  assert.ok(Math.abs(mine.starttime / ticks - (uptime - process.uptime())) < 5, 'counted from the boot, not a date');
  assert.equal(mine.boot_id, readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim());
  assert.ok(isAlive(identity()));
  assert.equal(isAlive(JSON.stringify({ ...mine, starttime: mine.starttime + 1 })), false, 'same number, another process');
  assert.equal(isAlive(JSON.stringify({ ...mine, boot_id: 'another' })), false);
  assert.equal(isAlive(null), false);

  // A name with spaces and brackets must not shift the fields.
  const named = await pausedAt(t, '/dev/null', "process.title = 'a) S (b'; pause();");
  assert.match(readFileSync(`/proc/${named.child.pid}/stat`, 'utf8'), /\(a\) S \(b\)/);
  const { starttime } = JSON.parse(identity(named.child.pid));
  assert.ok(starttime >= mine.starttime && starttime / ticks < uptime + 60);
});

test('a zombie is dead', async (t) => {
  // The shell becomes a program that never collects its child.
  const parent = spawn('sh', ['-c', 'sleep 0.2 & echo $!; exec sleep 60'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => parent.kill('SIGKILL'));
  const pid = Number(String((await once(parent.stdout, 'data'))[0]));
  const known = identity(pid);
  assert.ok(isAlive(known));
  while (!/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(isAlive(known), false);
});

test('the export gives every table, in a stable order', async (t) => {
  const { registry: open, jorch } = makeRepo(t);
  const registry = open();
  reserve(registry);
  const { code, stdout } = await jorch(['export']);
  assert.equal(code, 0);
  const rows = stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(rows.map(({ table }) => table), ['meta', 'plan', 'repo', 'run', 'session', 'task']);
  assert.deepEqual(rows.find(({ table }) => table === 'repo'), { table: 'repo', path: '/r', trunk: 'dev', label: 'r', root: null });
  assert.equal((await jorch(['export'])).stdout, stdout);
  assert.equal(events(registry).length, 0, 'an export is not an act');
});
