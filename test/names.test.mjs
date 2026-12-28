// The names that jorch publishes are those that it writes: docs/registry.md against the closed lists, both ways.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TOOL, notify } from '../src/registry.mjs';
import { ACTS, KINDS } from '../src/names.mjs';

const DOC = readFileSync(new URL('../docs/registry.md', import.meta.url), 'utf8');
// The first column of the table of a section, under its header.
const listed = (title) => {
  const section = DOC.split(/^## /m).find((part) => part.startsWith(title)) ?? assert.fail(`no section ${title}`);
  return [...section.split(/^\| --- .*$/m)[1].matchAll(/^\| `([\w-]+)` \|/gm)].map(([, name]) => name);
};
const same = (documented, written) => assert.deepEqual([...documented].sort(), [...written].sort());

test('every act and every kind of notice is published, and nothing else', () => {
  same(listed('Acts'), ACTS);
  same(listed('Kinds'), KINDS);
  assert.throws(() => same(listed('Acts').slice(1), ACTS), 'a name that the list misses');
  assert.throws(() => same(listed('Acts'), ACTS.slice(1)), 'a name that the code does not write');
});

test('every table is published, and nothing else', (t) => {
  const tables = makeRepo(t).registry().all("SELECT name FROM sqlite_schema WHERE type = 'table'");
  same(listed('Tables'), tables.map(({ name }) => name));
});

test('any other name is a defect, and leaves nothing', (t) => {
  const registry = makeRepo(t).registry();
  assert.throws(() => registry.write(TOOL, 'other', () => assert.fail('it ran')), /write knows no act other/);
  const tell = (tx) => notify(tx, 'S0', 'other', 'S1', 'what', 'next');
  assert.throws(() => registry.write(TOOL, 'observed', tell), /no kind of notice other/);
  assert.deepEqual(registry.all('SELECT * FROM event UNION ALL SELECT 1, 1, 1, 1, 1, 1, 1 FROM notice'), []);
});

test('an event of the harness that jorch does not know is harmless', async (t) => {
  const { registry: open, jorch } = makeRepo(t);
  const registry = open();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r')");
    tx.run("INSERT INTO session (address, name, repo, type, attempt) VALUES ('S1', 'X', '/r', 'talk', 1)");
  });
  const input = JSON.stringify({ session_id: 'a', transcript_path: 'b', hook_event_name: 'SomethingNew' });
  const { code, stdout, stderr } = await jorch(['hook'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }, input });
  assert.deepEqual([code, stdout, stderr], [0, '', '']);
  assert.deepEqual(registry.all('SELECT * FROM transcript'), []);
});
