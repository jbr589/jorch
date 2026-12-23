// An idea: one file added to the trunk by one commit, without any checkout, by the human or a session, beside whatever runs.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { seed } from './helpers/repo.mjs';
import { openRegistry } from '../src/registry.mjs';
import { ends, ok, refused, slowTest, startProject, testFile, WORK } from './helpers/e2e.mjs';

const ideas = (git) => git('ls-tree', '--name-only', 'dev', 'docs/ideas/').split('\n').filter(Boolean);
// Everything that a checkout would show to have moved.
const checkout = (git, repo) =>
  [git('rev-parse', 'HEAD'), git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(repo, '.git', 'index'))];

test('the human or a session adds one file by one commit, and no checkout nor index moves', async (t) => {
  const made = await startProject(t);
  const { git, repo, root, H, O } = made;
  writeFileSync(join(repo, 'work-in-progress'), 'mine');
  const [before, base] = [checkout(git, repo), git('rev-parse', 'dev')];
  const file = join(root, 'idea.txt');
  writeFileSync(file, 'Cache the plans.\n\nThey are read at every command.\n');

  const first = ok(await H('idea', 'Cache the plans: à côté!', '--file', file)).stdout;
  assert.match(first, /^docs\/ideas\/cache-the-plans-a-cote\.md is on dev of /);
  assert.equal(git('rev-parse', 'dev~1'), base);
  assert.equal(git('diff', '--name-status', base, 'dev'), 'A\tdocs/ideas/cache-the-plans-a-cote.md');
  assert.equal(git('cat-file', 'blob', 'dev:docs/ideas/cache-the-plans-a-cote.md'),
    '---\ntitle: Cache the plans: à côté!\nsource: human\nstate: open\n---\n\nCache the plans.\n\nThey are read at every command.');
  assert.deepEqual(checkout(git, repo), before);

  // A title that gives the same name gets a number, one without a letter a name.
  ok(await made.O.jorch('idea', 'cache the plans a cote'));
  ok(await H('idea', 'Cache the plans a cote'));
  ok(await H('idea', '???'));
  assert.deepEqual(ideas(git).map((path) => path.slice('docs/ideas/'.length)),
    ['cache-the-plans-a-cote-2.md', 'cache-the-plans-a-cote-3.md', 'cache-the-plans-a-cote.md', 'idea.md']);
  assert.match(git('cat-file', 'blob', 'dev:docs/ideas/cache-the-plans-a-cote-2.md'), /source: session\nstate: open\n---$/);
  const event = (await made.rows('event')).filter((row) => row.act === 'idea');
  assert.deepEqual(event.map(({ actor }) => actor), ['H', 'S1', 'H', 'H']);
  assert.equal(event[0].object, 'docs/ideas/cache-the-plans-a-cote.md');
  assert.equal((await O.jorch('idea', ' ')).code, 2);
});

test('two ideas at once give two files', async (t) => {
  const made = await startProject(t);
  const both = await Promise.all([made.H('idea', 'same'), made.H('idea', 'same'), made.H('idea', 'same')]);
  both.forEach(ok);
  assert.deepEqual(ideas(made.git), ['docs/ideas/same-2.md', 'docs/ideas/same-3.md', 'docs/ideas/same.md']);
});

test('an idea lands while a run plays its tests, and the run lands at its next round', async (t) => {
  const made = await startProject(t);
  await made.launch();
  const slow = slowTest(made);
  slow.free();
  await made.ready({ ...WORK, 'test/slow.test.mjs': slow.text });
  const [reached, freed] = ['reached', 'freed'].map((name) => join(made.root, name));
  rmSync(reached, { force: true });
  rmSync(freed);
  const landing = made.integrate();
  await slow.reached();
  ok(await made.H('idea', 'heard in passing'));
  slow.free();
  ok(await ends(landing));
  assert.equal(made.merges(), 1);
  assert.deepEqual(ideas(made.git), ['docs/ideas/heard-in-passing.md']);
  assert.match(made.git('log', '-1', '--format=%s', 'dev^1'), /^Idea: heard in passing$/);
  assert.equal(made.git('show', 'dev:src/hello.mjs'), WORK['src/hello.mjs'].trim());
});

test('an act of integration: refused to a session under an instruction, the human is reminded; a trunk checked out', async (t) => {
  const made = await startProject(t);
  const { git, H, O, state } = made;
  const registry = openRegistry({ dir: state });
  t.after(() => registry.close());
  seed(registry, (tx) => {
    const gate = tx.run(`INSERT INTO gate (session, type, target, question, options, state)
      VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`).lastInsertRowid;
    tx.run(`INSERT INTO instruction (words, scope, targets, blocks, gate, session)
      VALUES ('nothing lands tonight', 'all', '[]', 'integration', ?, 'S1')`, gate);
  });
  const base = git('rev-parse', 'dev');
  refused(await O.jorch('idea', 'not now'), 'instructed', /nothing lands tonight/);
  assert.equal(git('rev-parse', 'dev'), base);
  assert.match(ok(await H('idea', 'mine')).stderr, /^reminder: instruction I1 blocks every landing/);

  git('checkout', '-q', 'dev');
  refused(await H('idea', 'while checked out'), 'trunk-checked-out');
  git('checkout', '-q', 'main');
  assert.deepEqual(ideas(git), ['docs/ideas/mine.md']);
});
