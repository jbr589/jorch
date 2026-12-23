// Criterion 10: a registry that the released increment 1 wrote is upgraded without losing a row, never during a run, and a
// harness that was started before can do nothing until it is started again.
import { CLI, makeRepo, run, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { HOOKS } from '../src/config.mjs';
import { take } from '../src/hold.mjs';
import { ok, refused, startProject } from './helpers/e2e.mjs';

const OLD = readFileSync(new URL('./fixtures/registry-1.sql', import.meta.url), 'utf8');
const MAIN = { session: 'S1', attempt: 1 };

// Works on the file as sqlite alone does.
function onFile(state, fn) {
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

// A state folder that holds the old registry, changed by `more`.
function old(t, more = '') {
  const made = makeRepo(t);
  mkdirSync(made.state, { mode: 0o700 });
  onFile(made.state, (db) => db.exec(`${OLD}\n${more}`));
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
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const [table, rows] of Object.entries(before)) {
    const cut = (row, index) => Object.fromEntries(Object.keys(rows[index] ?? {}).map((key) => [key, row[key]]));
    const kept = after[table].map(cut);
    const expected = rows.map((row) => ({ ...row, ...(table === 'meta' && { schema: 2, tool: after.meta[0].tool }) }));
    assert.deepEqual(kept, expected, table);
    for (const row of after[table]) {
      for (const [key, value] of Object.entries(row)) {
        if (/(_at|^at)$/.test(key) && !(key in (rows[0] ?? {}))) assert.equal(value, null, `${table}.${key}`);
      }
    }
  }
  // The fixture holds what the upgrade must carry.
  const gates = after.gate.map(({ state, target, asks }) => [state, target, asks]);
  assert.deepEqual(gates, [['lapsed', 'other', 1], ['decided', 'hello', 1]]);
  assert.deepEqual(after.integration.map(({ session, run }) => [session, run]), [['S2', 1]]);
  assert.deepEqual(after.session.map(({ state, hooks }) => [state, hooks]), [['active', null], ['closed', null]]);
  assert.deepEqual(after.notice.map(({ handled }) => handled), [1, 0, 1]);
  assert.deepEqual(onFile(made.state, (db) => db.prepare('PRAGMA foreign_key_check').all()), []);
});

// Criterion 12 of increment 5: version 2a, which knows schema 2 and these tables, opens what several runs have written.
test('several runs change neither the number of the schema nor the tables', (t) => {
  const made = makeRepo(t);
  made.registry();
  assert.equal(schema(made.state), 2);
  const tables = ['event', 'gate', 'integration', 'lease', 'meta', 'notice', 'plan', 'repo', 'report', 'run', 'sent_prompt'];
  assert.deepEqual(Object.keys(everyRow(made.state)), [...tables, 'session', 'task', 'transcript', 'worktree']);
});

test('a live run holds the upgrade back', (t) => {
  const made = old(t, 'UPDATE run SET live = 1;');
  assert.throws(made.registry, (error) => error.code === 'live-run');
  assert.equal(schema(made.state), 1);
});

test('processes that upgrade at once make one upgrade', async (t) => {
  const code = `import { openRegistry } from '${new URL('../src/registry.mjs', import.meta.url).href}';\nopenRegistry().close();`;
  for (let round = 0; round < 4; round++) {
    const { state } = old(t);
    const env = { JORCH_STATE_DIR: state };
    const one = () => run(process.execPath, ['--input-type=module', '-e', code], { env });
    const ends = await Promise.all(Array.from({ length: 5 }, one));
    assert.deepEqual(ends.map(({ code, stderr }) => code || stderr), Array(5).fill(''));
    assert.equal(schema(state), 2);
  }
});

test('a session started before the upgrade can do nothing, and is told the way out', async (t) => {
  const made = old(t);
  const registry = made.registry();
  const way = /jorch start \/tmp\/jorch-fixture\/repo --permission-mode manual --replace/;
  assert.throws(() => registry.write(MAIN, 'handled', () => assert.fail('it ran')), { code: 'old-hooks', message: way });
  const env = { JORCH_STATE_DIR: made.state, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const before = everyRow(made.state);
  refused(await run(process.execPath, [CLI, 'ack', '2'], { env }), 'old-hooks', way);
  const input = JSON.stringify({ session_id: 'x', transcript_path: 'x', hook_event_name: 'Stop' });
  const hook = await run(process.execPath, [CLI, 'hook'], { env, input });
  assert.deepEqual([hook.code, hook.stdout, hook.stderr], [0, '', '']);
  assert.deepEqual(everyRow(made.state), before);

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

test('the orchestrator that was alive acts again once the human has replaced it', async (t) => {
  const project = await startProject(t);
  onFile(project.state, (db) => db.exec('UPDATE session SET hooks = NULL'));
  refused(await project.O.jorch('gate', 'ask', 'go', 'p.md'), 'old-hooks', /--replace/);
  ok(await project.H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  ok(await project.harness('S2').jorch('gate', 'ask', 'go', 'p.md'));
});

test('a patch version stops nobody: only the number of the hooks counts', (t) => {
  const made = old(t);
  made.registry();
  onFile(made.state, (db) => db.exec(`UPDATE session SET hooks = ${HOOKS}; UPDATE meta SET tool = '0.0.0-before'`));
  made.registry().write(MAIN, 'handled', () => {});
});
