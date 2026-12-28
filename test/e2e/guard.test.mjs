// Criterion 10: no act touches a checkout of somebody else.
import { WORK, ok, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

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
