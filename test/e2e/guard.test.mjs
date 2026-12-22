// Criteria 9 and 10: what this version does not run is refused before anything exists, and no act touches a checkout of somebody else.
import { WORK, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

test('outside the profile: each case is refused, without a worktree nor a reservation', async (t) => {
  const cases = {
    'plan-size': planText('large', { size: 'M' }),
    'plan-requires': planText('after', { requires: 'hello' }),
    'plan-acceptance': planText('shown', { acceptance: 'yes' }),
    'plan-publication': planText('public', { publication: 'yes' }),
    'plan-not-ready': planText('draft', { status: 'draft' }),
    'plan-key': planText('typed', { type: 'talk' }),
    'plan-tasks': planText('two', { more: '\n## Task 2\n\n- role: implement\n' }),
  };
  const files = Object.fromEntries(Object.entries(cases).map(([code, text]) => [`${code}.md`, text]));
  const project = await startProject(t, { 'p.md': planText(), 'q.md': planText('other'), ...files });
  const { H, O } = project;
  const heads = project.heads();
  for (const code of Object.keys(cases)) {
    refused(await O.jorch('gate', 'ask', 'go', `${code}.md`), code);
    refused(await H('launch', `${code}.md`), 'unknown-plan');
  }
  refused(await H('launch', 'hello'), 'unknown-plan'); // no go was asked
  for (const table of ['plan', 'gate', 'run', 'worktree']) assert.deepEqual(await project.rows(table), [], table);

  // Authorized, then changed on the trunk into what this version does not run.
  await project.go();
  project.commitOnTrunk({ 'p.md': cases['plan-size'].replace('large', 'hello') });
  refused(await O.jorch('launch', 'hello'), 'revision-changed');
  assert.deepEqual([(await project.rows('session')).length, project.heads()], [1, heads]);

  // A second run, with its own go.
  await project.launch('q.md', 'other');
  project.commitOnTrunk({ 'p.md': planText() });
  await project.go();
  refused(await O.jorch('launch', 'hello'), 'run-live', /S2/);
  assert.deepEqual([(await project.rows('session')).length, (await project.plan()).attempts], [2, 0]);
  assert.equal(project.heads().match(/^worktree /gm).length, 2);
});

test('a checkout that the session does not own: every act is refused before any HEAD changes', async (t) => {
  const project = await startProject(t);
  const { H, O, S, git, repo, root } = project;
  await project.launch();
  const head = await project.ready();
  const report = () => project.report({ SHA: head });
  const acts = [() => S.jorch('task', 'check'), () => project.integrate(), report];
  const untouched = async (code) => {
    const before = [project.heads(), git('rev-parse', 'dev')];
    for (const act of acts) refused(await act(), code);
    assert.deepEqual([project.heads(), git('rev-parse', 'dev')], before);
  };
  // The branch of somebody else in its folder, or no branch at all.
  project.inTree('S2', 'checkout', '-q', '-b', 'mine');
  await untouched('not-owned');
  project.inTree('S2', 'checkout', '-q', '--detach');
  await untouched('not-owned');
  await S.die();
  refused(await O.jorch('resume', 'S2'), 'not-owned');
  project.inTree('S2', 'checkout', '-q', 'S2');
  git('branch', '-q', '-D', 'mine');
  ok(await O.jorch('resume', 'S2'));
  // The checkout of the human, behind the path of the session.
  const aside = join(root, 'aside');
  renameSync(project.path(), aside);
  symlinkSync(repo, project.path());
  await untouched('not-owned');
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  rmSync(project.path());
  renameSync(aside, project.path());
  // Its own again, it is integrated, but not on a trunk that somebody has checked out.
  const other = join(root, 'other');
  git('worktree', 'add', '-q', other, 'dev');
  refused(await project.integrate(), 'trunk-checked-out');
  assert.equal(git('-C', other, 'status', '--porcelain', '-b'), '## dev');
  assert.equal(project.merges(), 0);
  git('worktree', 'remove', other);
  ok(await project.integrate());
  assert.equal(git('show', 'dev:src/hello.mjs'), WORK['src/hello.mjs'].trim());
  ok(await report());
  await S.endTurn();
  ok(await H('close', 'S2'));
});

test('a launch takes neither a branch nor a folder that is already there, nor a trunk that is checked out', async (t) => {
  const project = await startProject(t);
  const { O, git, root } = project;
  await project.go();
  git('checkout', '-q', 'dev');
  refused(await O.jorch('launch', 'hello'), 'trunk-checked-out');
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'dev');
  git('checkout', '-q', '-b', 'S2', 'main');
  refused(await O.jorch('launch', 'hello'), 'worktree-conflict');
  git('checkout', '-q', 'main');
  git('worktree', 'add', '-q', join(root, 'mine'), 'S2');
  refused(await O.jorch('launch', 'hello'), 'worktree-conflict');
  assert.equal(git('-C', join(root, 'mine'), 'rev-parse', '--abbrev-ref', 'HEAD'), 'S2');
  assert.deepEqual([(await project.rows('session')).length, (await project.plan()).attempts], [1, 0]);
});
