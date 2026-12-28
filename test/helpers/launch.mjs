// What the tests of a start share: a repository whose orchestrator is there, with a plan that has its go.
import { planText as leveled, until, withPoints } from './e2e.mjs';
import { useFake } from './fake-harness.mjs';
import { makeRepo, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { identity } from '../../src/hold.mjs';

export const DEAD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' });
export const planText = (id, changes) => leveled(id, { scope: ['src/**'], ...changes });

// `S1` is the orchestrator, active, without a harness of its own; the plan `hello` has its go.
export function setUp(t, files = { 'p.md': planText() }) {
  const made = makeRepo(t, files);
  const fake = useFake(t, made.state);
  const env = { JORCH_ADAPTERS: withPoints(made.root) };
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const go = (name, path) => {
    const sql = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, 'queued')";
    fixture(sql, made.repo, name, path, made.git('rev-parse', `dev:${path}`));
  };
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const main = `INSERT INTO session (address, name, repo, type, state, attempt, process, permission_mode)
    VALUES ('S1', 'JORCH', ?, 'orchestrator', 'active', 1, ?, 'manual')`;
  fixture(main, made.repo, identity());
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  if (files['p.md']) go('hello', 'p.md');
  const branches = () => made.git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');
  const session = (address = 'S2') => registry.get('SELECT * FROM session WHERE address = ?', address);
  return {
    ...made,
    ...{ fake, env, registry, fixture, go, session, branches },
    plan: (name = 'hello') => registry.get('SELECT * FROM plan WHERE name = ?', name),
    notices: () => registry.all('SELECT recipient, kind, object, text FROM notice ORDER BY id'),
    path: (address = 'S2') => join(made.state, 'worktrees', address),
    // `more`: POINT, PATH, or the identity of a session.
    launch: (more = {}, name = 'hello') => made.jorch(['launch', name], { env: { ...env, ...more } }),
    expire: (address = 'S2') => fixture('UPDATE session SET deadline = 0 WHERE address = ?', address),
    // The first harness runs, and has read its options: they can change without reaching it.
    ran: () => until('the first harness', () => fake.runs().length === 1),
    // Nothing of these sessions is left, neither in git nor in the registry.
    gone(...addresses) {
      for (const address of addresses) {
        assert.equal(session(address).state, 'closed');
        assert.ok(!existsSync(join(made.state, 'worktrees', address)), `the folder of ${address} is left`);
        assert.ok(!branches().includes(address), `the branch of ${address} is left`);
        assert.ok(!made.git('worktree', 'list').includes(`/${address} `), `git still knows the worktree of ${address}`);
        assert.equal(registry.get('SELECT state FROM worktree WHERE session = ?', address).state, 'removed');
        assert.equal(registry.get('SELECT live FROM run WHERE session = ?', address).live, 0);
      }
    },
  };
}

export const started = (project, address = 'S2') => until(`the start of ${address}`, () => project.session(address)?.turn === 1);
