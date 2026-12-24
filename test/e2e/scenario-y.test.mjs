// Scenario Y, with criterion 4 of several repositories: the folder of a repository is moved while one of its runs works, then
// other folders are given in its place. Only `jorch` commands. `web` moves: the orchestrator runs in the other one.
import { makeRepo } from '../helpers/repo.mjs';
import { NOTHING, WORK, addWeb, begun, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const FILES = { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') };
const cp = (from, to) => (execFileSync('cp', ['-a', from, to]), to);

// S2 runs web:kiwi, its commit checked green and a file not committed; web:plum and repo:plum have their go. `before` is a copy
// made while the run had committed nothing. Then `web` moves.
async function moved(t) {
  const project = await startProject(t, FILES);
  const web = await addWeb(t, project, FILES);
  for (const file of ['web:kiwi.md', 'web:plum.md', 'repo:plum.md']) await project.go(file);
  ok(await project.O.jorch('launch', 'web:kiwi'));
  const before = cp(web.repo, join(project.root, 'before the commit'));
  const head = await project.ready(WORK);
  project.write({ 'src/draft.mjs': 'draft\n' });
  const place = web.moveTo(join(project.root, 'web moved'));
  return { ...project, web, head, before, place };
}
// Once every session has begun, all but the log, the notices, and what is noted of the life of the sessions.
async function kept(project) {
  await begun(project);
  return (await project.rows()).filter(({ table }) => !['event', 'notice'].includes(table))
    .map(({ turn_at: turn, deaf_since: deaf, listener, ...row }) => row);
}

test('scenario Y: the status says that it is gone, its plans wait, the others go on; no copy takes its place', async (t) => {
  const project = await moved(t);
  const { H, O, web, root, head, before, place } = project;
  const gone = 'waits for you, web: it is no longer there: jorch repo move web <its new path>';
  assert.ok(ok(await H('status')).stdout.split('\n').includes(gone));
  assert.throws(() => project.inTree('S2', 'status'));
  refused(await O.jorch('launch', 'web:plum'), 'moved', /jorch repo move web <its new path>/);
  assert.match(ok(await O.jorch('launch', 'repo:plum')).stdout, /^S3 runs repo:plum\. /);

  // While something of jorch is missing in a folder, it is not the repository: no row follows it.
  const clone = join(root, 'a clone');
  execFileSync('git', ['clone', '-q', place, clone]);
  execFileSync('git', ['-C', clone, 'branch', 'dev', 'origin/dev']);
  const other = makeRepo(t).repo;
  const lookalike = makeRepo(t, FILES).repo; // the same text of the plan that waits, another first commit
  const unchanged = await kept(project);
  for (const [folder, why] of [[before, new RegExp(`lacks .*${head} \\(checked in S2\\)`)], [clone, /does not know the worktree /],
    [other, /does not hold [0-9a-f]{40}, the first commit of web/], [lookalike, /does not hold [0-9a-f]{40}, /]]) {
    refused(await H('repo', 'move', 'web', folder), 'other-repository', why);
  }
  // A copy, while the folder that it was made from is back: that one still holds the repository.
  const copy = cp(place, join(root, 'a copy'));
  web.moveTo(web.repo);
  refused(await H('repo', 'move', 'web', copy), 'not-moved', /still holds web/);
  web.moveTo(place);
  assert.deepEqual(await kept(project), unchanged);
});

test('scenario Y, the right folder: rows and worktrees follow, the work not committed is there, the run ends', async (t) => {
  const project = await moved(t);
  const { H, O, S, web, head, place } = project;
  assert.equal(ok(await H('repo', 'move', 'web', place)).stdout, `web: ${place}, trunk dev\n`);
  assert.doesNotMatch(ok(await H('status')).stdout, /no longer there/);
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
  assert.equal(project.inTree('S2', 'status', '--porcelain', '-uall'), '?? src/draft.mjs');
  assert.equal(project.read('src/draft.mjs'), 'draft\n');
  rmSync(join(project.path(), 'src/draft.mjs'));
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.equal(web.git('rev-list', '--merges', '--count', 'dev'), '1');
  assert.equal(web.git('branch', '--list', 'S2'), '');
  assert.deepEqual(project.left(), NOTHING);
  assert.match(ok(await O.jorch('launch', 'web:plum')).stdout, /^S3 runs web:plum\. /);
  assert.equal((await project.session('S3')).repo, place);
});
