// Criterion 10: a registry that the released increment 1 wrote is upgraded without losing a row, and a harness that was started
// before can do nothing until it is started again. That a live run holds the upgrade back is in test/update.test.mjs.
import { CLI, makeRepo, run, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HOOKS } from '../src/config.mjs';
import { fingerprint } from '../src/harness/claude-code.mjs';
import { isAlive } from '../src/hold.mjs';
import { take } from '../src/reserve.mjs';
import { ok, refused, startProject, until } from './helpers/e2e.mjs';

const read = (name) => readFileSync(new URL(`./fixtures/${name}.sql`, import.meta.url), 'utf8');
const [OLD, SECOND, THIRD, FOURTH, FIFTH, SIXTH, SEVENTH] = [1, 2, 3, 4, 5, 6, 7].map((version) => read(`registry-${version}`));
const MAIN = { session: 'S1', attempt: 1 };
// What schema 10 adds to a row: no go says where its trial stands.
const tenth = (table) => (table === 'gate' ? { trial: null } : {});
// What schemas 9 and 10 add: no go names a writer, and no task has one.
const ninth = (table) => ({ ...(['gate', 'task'].includes(table) && { writer: null }), ...tenth(table) });
// What schemas 8 to 10 add: nobody has Chrome, and no go gives it.
const eighth = (table) => ({ ...(['gate', 'session'].includes(table) && { chrome: 0 }), ...ninth(table) });
// What schemas 6 to 10 add to a row of a registry of one repository, whose folder is not there.
const sixth = (table) => ({
  ...(table === 'repo' && { label: 'repo', root: null }),
  ...(table === 'gate' && { repo: '/tmp/jorch-fixture/repo' }),
  ...(['gate', 'session'].includes(table) && { tier: null, effort: null }),
  ...(table === 'session' && { cost: null }),
  ...eighth(table),
});
const NEW = ['acknowledgement', 'handover', 'instruction', 'note', 'note_plan', 'request', 'trial']; // of schemas 3, 5 and 10

// Works on the file as sqlite alone does.
function onFile(state, fn) {
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

// Every row of `before` is in `after`, at schema 10, with what `added` puts in the rows of its table, and no other row.
function sameRows(before, after, added) {
  for (const [table, rows] of Object.entries(before)) {
    const expected = rows.map((row) => ({ ...row, ...(table === 'meta' && { schema: 10, tool: after.meta[0].tool }), ...added(table) }));
    assert.deepEqual(after[table].map((row) => ({ ...row })), expected, table);
  }
}

// A state folder that holds the old registry, changed by `more`.
function old(t, more = '', fixture = OLD) {
  const made = makeRepo(t);
  mkdirSync(made.state, { mode: 0o700 });
  onFile(made.state, (db) => db.exec(`${fixture}\n${more}`));
  return made;
}
const schema = (state) => onFile(state, (db) => db.prepare('SELECT schema FROM meta').get().schema);
const everyRow = (state) =>
  onFile(state, (db) => {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
    return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]));
  });

test('an old registry is upgraded with the same rows, and no time is made up for them', (t) => {
  const made = old(t);
  const before = everyRow(made.state);
  made.registry();
  const after = everyRow(made.state);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), ...NEW].sort());
  for (const [table, rows] of Object.entries(before)) {
    const cut = (row, index) => Object.fromEntries(Object.keys(rows[index] ?? {}).map((key) => [key, row[key]]));
    const kept = after[table].map(cut);
    const expected = rows.map((row) => ({ ...row, ...(table === 'meta' && { schema: 10, tool: after.meta[0].tool }) }));
    assert.deepEqual(kept, expected, table);
    for (const row of after[table]) {
      for (const [key, value] of Object.entries(row)) {
        if (/(_at|^at)$/.test(key) && !(key in (rows[0] ?? {}))) assert.equal(value, null, `${table}.${key}`);
      }
    }
  }
  assert.deepEqual([...after.gate, ...after.session].map(({ chrome }) => chrome), Array(4).fill(0));
  // The fixture holds what the upgrade must carry.
  const gates = after.gate.map(({ state, target, asks }) => [state, target, asks]);
  assert.deepEqual(gates, [['lapsed', 'other', 1], ['decided', 'hello', 1]]);
  assert.deepEqual(after.integration.map(({ session, run }) => [session, run]), [['S2', 1]]);
  assert.deepEqual(after.session.map(({ state, hooks }) => [state, hooks]), [['active', null], ['closed', null]]);
  assert.deepEqual(after.notice.map(({ handled }) => handled), [1, 0, 1]);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
});

// Several runs added no table to schema 2: what a new registry has is the tables of schema 2, those of 2b and the handover.
test('a new registry is at schema 10, with these tables and no other', (t) => {
  const made = makeRepo(t);
  made.registry();
  assert.equal(schema(made.state), 10);
  const tables = ['event', 'gate', 'integration', 'lease', 'meta', 'notice', 'plan', 'repo', 'report', 'run', 'sent_prompt'];
  const second = [...tables, 'session', 'task', 'transcript', 'worktree'];
  assert.deepEqual(Object.keys(everyRow(made.state)), [...second, ...NEW].sort());
});

test('processes that upgrade at once make one upgrade', async (t) => {
  const code = `import { openRegistry } from '${new URL('../src/registry.mjs', import.meta.url).href}';\nopenRegistry().close();`;
  for (let round = 0; round < 4; round++) {
    const { state } = old(t);
    const env = { JORCH_STATE_DIR: state };
    const one = () => run(process.execPath, ['--input-type=module', '-e', code], { env });
    const ends = await Promise.all(Array.from({ length: 5 }, one));
    assert.deepEqual(ends.map(({ code, stderr }) => code || stderr), Array(5).fill(''));
    assert.equal(schema(state), 10);
  }
});

test('a session started before the upgrade can do nothing, and is told the way out', async (t) => {
  const made = old(t);
  const registry = made.registry();
  const way = /jorch start '\/tmp\/jorch-fixture\/repo' --permission-mode manual --replace/;
  assert.throws(() => registry.write(MAIN, 'handled', () => assert.fail('it ran')), { code: 'old-hooks', message: way });
  const env = { JORCH_STATE_DIR: made.state, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const before = everyRow(made.state);
  refused(await run(process.execPath, [CLI, 'ack', '2'], { env }), 'old-hooks', way);
  const input = JSON.stringify({ session_id: 'x', transcript_path: 'x', hook_event_name: 'Stop' });
  const hook = await run(process.execPath, [CLI, 'hook'], { env, input });
  assert.deepEqual([hook.code, hook.stdout, hook.stderr], [0, '', '']);
  const { event, ...after } = everyRow(made.state);
  const { event: former, ...kept } = before;
  assert.deepEqual(after, kept);
  assert.deepEqual(event.slice(former.length).map(({ act }) => act), ['refused']);

  // Another session than the orchestrator is resumed, and the new start records the number of its hooks.
  seed(registry, (tx) => {
    tx.run("UPDATE session SET state = 'active' WHERE address = 'S2'");
    tx.run("UPDATE session SET hooks = 1 WHERE address = 'S2'");
  });
  const actor = { session: 'S2', attempt: 1 };
  const resume = { code: 'old-hooks', message: /close its window, then jorch resume S2$/ };
  assert.throws(() => registry.write(actor, 'report', () => {}), resume);
  const { attempt } = seed(registry, (tx) => take(tx, 'session', 'S2', 60_000));
  registry.write({ session: 'S2', attempt }, 'claim', () => {});
  assert.equal(registry.get("SELECT hooks FROM session WHERE address = 'S2'").hooks, HOOKS);
});

test('the orchestrator that was alive acts again, with its conversation, once its window is closed and it is resumed', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  onFile(project.state, (db) => db.exec('UPDATE session SET hooks = NULL'));
  const way = /the human closes its window, then runs: jorch resume S1, or if that fails: jorch start .* --replace$/m;
  refused(await O.jorch('gate', 'ask', 'go', 'p.md'), 'old-hooks', way);
  refused(await H('resume', 'S1'), 'not-interrupted');
  await O.die();
  await until('the end of its window', async () => !isAlive((await project.session('S1')).process));
  ok(await H('resume', 'S1'));
  ok(await O.jorch('gate', 'ask', 'go', 'p.md'));
  const [before, after] = project.startedIn('S1');
  assert.deepEqual([after.id, after.resumed, after.attempt], [before.id, true, 2]);
});

test('the orchestrator that was alive acts again once the human has replaced it', async (t) => {
  const project = await startProject(t);
  onFile(project.state, (db) => db.exec('UPDATE session SET hooks = NULL'));
  ok(await project.H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  ok(await project.harness('S2').jorch('gate', 'ask', 'go', 'p.md'));
});

test('a patch version stops nobody: only the number of the hooks counts', (t) => {
  const made = old(t);
  made.registry();
  onFile(made.state, (db) => db.exec(`UPDATE session SET hooks = ${HOOKS}; UPDATE meta SET tool = '0.0.0-before'`));
  made.registry().write(MAIN, 'handled', () => {});
});

test('a registry of schema 2 keeps every row and id, and its gates can then be of instructions', (t) => {
  const made = old(t, '', SECOND);
  const before = everyRow(made.state);
  const triggers = () => onFile(made.state, (db) =>
    db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger' ORDER BY name").all().map(({ name }) => name));
  const former = triggers();
  const registry = made.registry();
  const after = everyRow(made.state);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), ...NEW].sort());
  sameRows(before, after, (table) => ({ ...(table === 'session' && { noted: null, key_file: null }), ...sixth(table) }));
  const added = ['handover_at', 'handover_ended', 'instruction_at', 'note_at', 'request_at', 'trial_at', 'trial_ended'];
  assert.deepEqual(triggers(), [...former, ...added].sort());
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  seed(registry, (tx) => {
    tx.run("INSERT INTO gate (session, type, target, question, options) VALUES ('S3', 'instruction', 'x', 'q', '[]')");
    // The gate made again still ends with its session, and still gets its time.
    assert.notEqual(tx.get("SELECT asked_at FROM gate WHERE type = 'instruction'").asked_at, null);
    tx.run("UPDATE session SET state = 'closed' WHERE address = 'S3'");
    assert.equal(tx.get("SELECT state FROM gate WHERE type = 'instruction'").state, 'lapsed');
  });
});

test('a talk alive during the upgrade to schema 3 can do nothing until its window is closed and it is resumed', (t) => {
  const made = old(t, '', SECOND);
  const registry = made.registry();
  const actor = { session: 'S3', attempt: registry.get("SELECT attempt FROM session WHERE address = 'S3'").attempt };
  const way = { code: 'old-hooks', message: /close its window, then jorch resume S3$/ };
  assert.throws(() => registry.write(actor, 'note', () => assert.fail('it ran')), way);
  const { attempt } = seed(registry, (tx) => take(tx, 'session', 'S3', 60_000));
  registry.write({ session: 'S3', attempt }, 'claim', () => {});
  assert.equal(registry.get("SELECT hooks FROM session WHERE address = 'S3'").hooks, HOOKS);
});

test('a registry of schema 3 keeps every row, and every session of it is paid as Claude Code is set up', (t) => {
  const made = old(t, '', THIRD);
  const before = everyRow(made.state);
  made.registry();
  const after = everyRow(made.state);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), 'handover', 'trial'].sort());
  sameRows(before, after, (table) => ({ ...(table === 'session' && { key_file: null }), ...sixth(table) }));
  assert.deepEqual(after.session.map(({ type, state }) => `${type} ${state}`), ['orchestrator active', 'run closed', 'talk active']);
  // What the fixture holds for the upgrade to carry.
  const held = [after.request[0].state, after.note.length, after.note_plan.length, after.acknowledgement.length];
  assert.deepEqual(held, ['answered', 1, 1, 1]);
  // Its hooks are those of the former schema.
  const actor = { session: 'S3', attempt: 1 };
  const way = { code: 'old-hooks', message: /close its window, then jorch resume S3$/ };
  assert.throws(() => made.registry().write(actor, 'note', () => assert.fail('it ran')), way);
});

test('a registry of schema 4 keeps every row, and its lease can then be handed over', (t) => {
  const made = old(t, '', FOURTH);
  const before = everyRow(made.state);
  const registry = made.registry();
  const after = everyRow(made.state);
  assert.deepEqual({ ...after.meta[0] }, { ...before.meta[0], schema: 10, tool: after.meta[0].tool });
  for (const [table, rows] of Object.entries(before)) rows.forEach((row) => Object.assign(row, sixth(table)));
  assert.deepEqual({ ...after, meta: before.meta }, { ...before, handover: [], trial: [] });
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  // What the fixture holds for the upgrade to carry: a former orchestrator, one that a key pays, and an open question of closure.
  assert.deepEqual(after.lease.map(({ session, state }) => `${session} ${state}`), ['S1 closed', 'S2 active']);
  assert.deepEqual(after.session.map(({ key_file: key }) => key !== null), [false, true, true, true]);
  assert.deepEqual(after.gate.map(({ type, state }) => `${type} ${state}`), ['go decided', 'instruction decided', 'closure asked']);
  // Its hooks are those of the former schema, the orchestrator included.
  const act = (session, attempt) => () => registry.write({ session, attempt }, 'note', () => assert.fail('it ran'));
  assert.throws(act('S4', 1), { code: 'old-hooks', message: /close its window, then jorch resume S4$/ });
  assert.throws(act('S2', 3), { code: 'old-hooks', message: /--api-key-file '\/tmp\/jorch-fixture\/key' --replace$/ });
  seed(registry, (tx) => {
    tx.run("UPDATE lease SET state = 'handing-over' WHERE state = 'active'");
    assert.throws(() => tx.run("INSERT INTO lease (session) VALUES ('S4')"), /UNIQUE/);
  });
});

test('a registry of schema 5 with two repositories keeps every row: each has a name, and each gate its repository', (t) => {
  const made = old(t, '', FIFTH);
  const before = everyRow(made.state);
  const registry = made.registry();
  const after = everyRow(made.state);
  const [first, second] = ['first', 'second'].map((name) => `/tmp/jorch-fixture/${name}/repo`);
  assert.deepEqual(after.repo.map((row) => ({ ...row })), [
    { path: first, trunk: 'dev', label: 'repo', root: null }, { path: second, trunk: 'dev', label: 'repo-2', root: null }]);
  // Three of a plan and a need, then those that are of no plan: the one of their session.
  assert.deepEqual(after.gate.map(({ repo }) => repo), [...Array(5).fill(first), ...Array(3).fill(second)]);
  for (const [table, rows] of Object.entries(before)) {
    const kept = after[table].map((row, index) => Object.fromEntries(Object.keys(rows[index]).map((key) => [key, row[key]])));
    const expected = rows.map((row) => ({ ...row, ...(table === 'meta' && { schema: 10, tool: after.meta[0].tool }) }));
    assert.deepEqual(kept, expected, table);
  }
  assert.deepEqual([...after.gate, ...after.session].filter(({ tier, effort }) => tier !== null || effort !== null), []);
  assert.deepEqual([...new Set([...after.gate, ...after.session].map(({ chrome }) => chrome))], [0]);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  // What the fixture holds for the upgrade to carry: in each, a plan done and one in the queue; a go used, and one that is not.
  assert.deepEqual(after.plan.map(({ name, state }) => `${name} ${state}`), ['hello done', 'other queued', 'hello done', 'other queued']);
  const needs = after.gate.filter(({ type, plan }) => type === 'go' && plan === null);
  assert.deepEqual(needs.map(({ state, executed }) => `${state} ${executed}`), ['decided 1', 'decided 0', 'asked 0']);
  // Its hooks are those of the former schema. The question left open is still one, once its session may ask again.
  const O = { session: 'S4', attempt: 3 };
  assert.throws(() => registry.write(O, 'gate-ask', () => assert.fail('it ran')), { code: 'old-hooks', message: /jorch start '.*second/ });
  onFile(made.state, (db) => db.exec(`UPDATE session SET hooks = ${HOOKS}`));
  ask(registry, O, 'go', undefined, { need: 'read the logs', kind: 'talk', repo: 'repo-2' });
  assert.deepEqual(registry.all("SELECT repo, asks FROM gate WHERE state = 'asked'").map((row) => ({ ...row })), [{ repo: second, asks: 2 }]);
});

test('the upgrade notes the first commit of a repository whose folder can be read, and of no other', (t) => {
  const here = makeRepo(t);
  const made = old(t, '', FIFTH.replaceAll('/tmp/jorch-fixture/second/repo', here.repo));
  assert.deepEqual(made.registry().all('SELECT root FROM repo').map(({ root }) => root), [null, here.git('rev-parse', 'main')]);
});

// Their conversations are made here: what the fixture names is gone.
test('a registry of schema 6 keeps every row, and the sessions closed before get their cost, or are unknown, at the first jorch cost', async (t) => {
  const made = old(t, '', SIXTH);
  const before = everyRow(made.state);
  const registry = made.registry();
  const after = everyRow(made.state);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), 'trial'].sort());
  sameRows(before, after, (table) => ({ ...(table === 'session' && { cost: null }), ...eighth(table) }));
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  // What the fixture holds for the upgrade to carry.
  assert.deepEqual(after.session.map(({ address, type, state, closed_at: at }) => `${address} ${type} ${state} ${at !== null}`), [
    'S1 orchestrator active false', 'S2 run closed true', 'S3 talk closed true', 'S4 run closed true', 'S5 run closed true',
    'S6 run closed true', 'S7 talk closed true', 'S8 talk active false']);
  assert.deepEqual(after.handover.map(({ outgoing, incoming, state }) => `${outgoing} ${incoming} ${state}`), ['S4 S5 transferred']);
  // Its hooks are those of the former schema.
  const act = () => registry.write({ session: 'S8', attempt: 1 }, 'note', () => assert.fail('it ran'));
  assert.throws(act, { code: 'old-hooks', message: /close its window, then jorch resume S8$/ });

  // S2 has its conversation; the one of S3 did not begin with a prompt of jorch; the others are gone.
  const write = (name, first, usd) => {
    const rows = [
      { type: 'user', message: { content: first } }, { type: 'assistant', message: { id: 'a', usage: { output_tokens: 9 } } },
      { type: 'cost-state', totalCostUSD: usd, modelUsage: { small: { outputTokens: 9, costUSD: usd } }, hasUnknownModelCost: false },
    ];
    writeFileSync(join(made.root, name), rows.map((row) => JSON.stringify(row)).join('\n'));
    return join(made.root, name);
  };
  seed(registry, (tx) => {
    tx.run("UPDATE transcript SET path = ? WHERE session = 'S2'", write('two', 'go', 4.1));
    tx.run("UPDATE transcript SET path = ? WHERE session = 'S3'", write('three', 'my own words', 50));
    tx.run("UPDATE sent_prompt SET fingerprint = ? WHERE session IN ('S2', 'S3')", fingerprint('go'));
  });
  const env = { JORCH_STATE_DIR: made.state, JORCH_ADAPTERS: fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url)) };
  const { stdout, stderr } = ok(await run(process.execPath, [CLI, 'cost'], { env }));
  assert.equal(stderr, '');
  assert.deepEqual(stdout.split('\n'), [
    'S6 OTHER: used: 0 min, amount unknown; estimate unknown; amount unknown with the 1 other run of this plan',
    'S5 OTHER: used: 0 min, amount unknown; estimate unknown; amount unknown with the 1 other run of this plan',
    'S3 CHAT: used: amount unknown; reopened', 'S2 HELLO: used: 0 min, 4.10 $; estimate unknown', '']);
  assert.deepEqual(everyRow(made.state).session.map(({ cost }) => cost), [
    null, '{"usd":4.1,"models":{"small":4.1},"whole":true}', '{}', '{}', '{}', '{}', null, null]);
});

test('a registry of schema 7 keeps every row, and no session nor go of it has Chrome', (t) => {
  const made = old(t, '', SEVENTH);
  const before = everyRow(made.state);
  made.registry();
  const after = everyRow(made.state);
  assert.equal(schema(made.state), 10);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), 'trial'].sort());
  sameRows(before, after, eighth);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  // What the fixture holds for the upgrade to carry: sessions of each type but none with a run at work, and every kind of go.
  assert.deepEqual(after.session.map(({ address, type, state }) => `${address} ${type} ${state}`),
    ['S1 orchestrator active', 'S2 talk closed', 'S3 framing active', 'S4 run closed']);
  assert.deepEqual(after.gate.map(({ state, asks, executed }) => `${state} ${asks} ${executed}`),
    ['decided 1 1', 'decided 1 0', 'asked 0 0', 'decided 1 0']);
});

// Read before the upgrade: a row without the column has no key.
test('a conversation resumed by hand is told the way out by a registry that is not upgraded yet', async (t) => {
  const told = async (fixture, address, words) => {
    const { state } = old(t, '', fixture);
    const id = onFile(state, (db) => db.prepare('SELECT harness_id FROM session WHERE address = ?').get(address).harness_id);
    const done = await run(process.execPath, [CLI, 'status'], { env: { JORCH_STATE_DIR: state, CLAUDE_CODE_SESSION_ID: id } });
    refused(done, 'resumed-by-hand', words);
  };
  await told(THIRD, 'S1', /jorch start '\/tmp\/jorch-fixture\/repo' --permission-mode manual --replace/);
  // There is no table of handovers in it, and a replacement is known all the same.
  await told(FOURTH, 'S1', /S1 does not hold the job: look at S2, and leave this one/);
  await told(FOURTH, 'S3', /one of S3: .* jorch (resume|reopen) S3$/m);
});

test('a registry of schema 9 keeps every row, and its gates say nothing of a trial', (t) => {
  // The one that the version before wrote: schema 7 with its released steps.
  const made = old(t, `ALTER TABLE gate ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1));
    ALTER TABLE session ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1));
    ALTER TABLE gate ADD writer TEXT; ALTER TABLE task ADD writer TEXT;
    UPDATE gate SET writer = 'a/b' WHERE id = 1;
    UPDATE meta SET schema = 9;`, SEVENTH);
  const before = everyRow(made.state);
  assert.ok(before.gate.length && before.session.length, 'there are rows to keep');
  made.registry();
  const after = everyRow(made.state);
  assert.equal(schema(made.state), 10);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), 'trial'].sort());
  assert.deepEqual(after.trial, []);
  sameRows(before, after, tenth);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
});

test('a registry of schema 8 keeps every row, and no go of it names a writer, nor any task of it', (t) => {
  // The one that the version before wrote: schema 7 with its step, which is released.
  const made = old(t, `ALTER TABLE gate ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1));
    ALTER TABLE session ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1));
    UPDATE session SET chrome = 1 WHERE address = 'S3';
    UPDATE meta SET schema = 8;`, SEVENTH);
  const before = everyRow(made.state);
  assert.ok(before.gate.length && before.task.length, 'there are rows to keep');
  made.registry();
  const after = everyRow(made.state);
  assert.equal(schema(made.state), 10);
  assert.deepEqual(Object.keys(after), [...Object.keys(before), 'trial'].sort());
  sameRows(before, after, ninth);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
});
