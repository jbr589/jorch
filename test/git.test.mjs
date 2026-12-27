import { makeRepo, run } from './helpers/repo.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync,
  writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { git as gitIn, tryOr } from '../src/config.mjs';
import * as jorch from '../src/git.mjs';
import { identity } from '../src/hold.mjs';
import { readJunit } from '../src/integrate.mjs';
import { killAtEnd, stopAtEnd } from './helpers/cleanup.mjs';
import { ends } from './helpers/e2e.mjs';
import { groupLives, isLiving, slowToDie } from './helpers/heavy.mjs';

const MODULE = new URL('../src/git.mjs', import.meta.url).href;
const refused = (code) => (error) => error.code === code || assert.fail(`${code} expected, got ${error.stack}`);

// A repository with the worktree of one session, on its own branch. `work` commits there and returns the commit.
function setUp(t, files) {
  const base = makeRepo(t, files);
  const row = { path: join(realpathSync(base.root), 'S1'), branch: 'S1', base: base.git('rev-parse', 'dev'), state: 'owned' };
  jorch.createWorktree(base.repo, row);
  function work(changes, message = 'work') {
    for (const [name, text] of Object.entries(changes)) writeFileSync(join(row.path, name), text);
    gitIn(row.path, ['add', '-A']);
    gitIn(row.path, ['commit', '-q', '--allow-empty', '-m', message]);
    return jorch.commitOf(row.path, 'HEAD');
  }
  const dev = () => base.git('rev-parse', 'dev');
  const prepare = (head, expected = dev()) => jorch.prepareMerge({ repo: base.repo, expected, head, run: 7, attempt: 3 });
  const land = (commit, expected) => jorch.land({ repo: base.repo, trunk: 'dev', commit, expected });
  const seen = (head, merge = null) => jorch.observeMerge({ repo: base.repo, trunk: 'dev', base: row.base, head, merge });
  const at = (commit, command, fn) => jorch.atCommit({ repo: base.repo, dir: base.state, commit, prepare: command }, fn);
  return { ...base, row, work, dev, prepare, land, seen, at, checkouts: join(base.state, 'checkouts') };
}

test('a worktree is created from the commit asked, observed, then removed with its branch', async (t) => {
  const { repo, git, commit, row } = setUp(t);
  const other = { repo, path: join(row.path, '..', 'S2'), branch: 'S2', base: row.base };
  commit({ 'later.txt': 'x' });
  assert.equal(jorch.observeWorktree(other), 'absent');
  jorch.createWorktree(repo, other);
  assert.equal(jorch.observeWorktree(other), 'done');
  assert.equal(git('rev-parse', 'S2'), row.base);
  assert.equal(jorch.observeWorktree({ ...other, branch: 'S1' }), 'conflict');
  jorch.removeWorktree(repo, { ...other, state: 'owned' }, 'dev');
  assert.equal(jorch.observeWorktree(other), 'absent');
  assert.equal(jorch.observeWorktree({ repo, ...row }), 'done');
});

test('something else at the wanted place is a conflict, and what git cannot say is unknown', async (t) => {
  const { repo, git, root } = setUp(t);
  const wanted = { repo, path: join(realpathSync(root), 'S2'), branch: 'S2' };
  mkdirSync(wanted.path);
  assert.equal(jorch.observeWorktree(wanted), 'conflict');
  rmSync(wanted.path, { recursive: true });
  git('branch', 'S2');
  assert.equal(jorch.observeWorktree(wanted), 'conflict');
  assert.equal(jorch.observeMerge({ repo: root, trunk: 'dev', head: 'S1' }), 'unknown');
});

test('a removal is refused with work in flight, and finishes what a crash left', (t) => {
  const { repo, git, row, work, prepare, land, dev } = setUp(t);
  const remove = (state = 'removing') => jorch.removeWorktree(repo, { ...row, state }, 'dev');
  writeFileSync(join(row.path, 'new.txt'), 'x');
  assert.throws(remove, refused('in-flight'));
  const head = work({});
  assert.throws(remove, refused('in-flight'));
  assert.equal(git('rev-parse', 'S1'), head);
  land(prepare(head), dev());
  assert.throws(() => remove('wanted'), refused('not-owned'));
  assert.ok(existsSync(row.path));
  // The folder went away, not what git knows of it; then the worktree is gone but not the branch; then nothing is left.
  rmSync(row.path, { recursive: true });
  remove();
  assert.equal(git('branch', '--list', 'S1'), '');
  assert.equal(git('worktree', 'list').split('\n').length, 1);
  git('branch', 'S1', head);
  remove();
  assert.equal(git('branch', '--list', 'S1'), '');
  remove();
});

test('a removal stopped inside git is finished, with or without the file .git; what is changed or new still refuses it', (t) => {
  const { repo, git, row, work, prepare, land, dev } = setUp(t, { 'a.txt': 'a', 'b.txt': 'b' });
  land(prepare(work({ 'c.txt': 'c' })), dev());
  const remove = (state) => jorch.removeWorktree(repo, { ...row, state }, 'dev');
  const [link, other] = [join(row.path, '.git'), join(row.path, '..', 'mine')];
  git('worktree', 'add', '-q', '-b', 'mine', other);
  rmSync(join(other, '.git'));
  rmSync(join(row.path, 'a.txt'));
  assert.throws(() => remove('owned'), refused('in-flight'), 'its session has deleted it');
  rmSync(link);
  assert.throws(() => remove('owned'), refused('not-owned'));
  for (const [name, text] of [['b.txt', 'changed'], ['new.txt', 'x']]) {
    writeFileSync(join(row.path, name), text);
    assert.throws(() => remove('removing'), refused('in-flight'));
    rmSync(join(row.path, name));
    rmSync(link);
  }
  remove('removing');
  assert.deepEqual([existsSync(row.path), git('branch', '--list', 'S1')], [false, '']);
  assert.ok(!existsSync(join(other, '.git')), 'the other worktrees are left as they are');
  // A folder that git no longer knows: nobody can tell what is there.
  mkdirSync(row.path);
  assert.throws(() => remove('removing'), refused('not-owned'));
});

test('a removal stopped once a `.gitignore` is gone is finished: what it ignored is not taken for new files, in a submodule too', (t) => {
  const files = { '.gitignore': 'built/\n', 'src/.gitignore': 'made\n', 'src/a.txt': 'a' };
  const { repo, row, work, prepare, land, dev } = setUp(t, files);
  gitIn(row.path, ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', '-b', 'dev', repo, 'lib']);
  land(prepare(work({})), dev());
  const remove = (state) => jorch.removeWorktree(repo, { ...row, state }, 'dev');
  const cut = () => ['.gitignore', 'src', 'lib/.gitignore'].forEach((name) => rmSync(join(row.path, name), { recursive: true }));
  for (const name of ['built', 'src/made', 'lib/built']) {
    mkdirSync(join(row.path, name));
    writeFileSync(join(row.path, name, 'x'), 'x');
  }
  cut();
  mkdirSync(join(row.path, 'src/made'), { recursive: true });
  writeFileSync(join(row.path, 'src/made/x'), 'x');
  assert.throws(() => remove('owned'), refused('in-flight'), 'its session has deleted them');
  assert.ok(!existsSync(join(row.path, '.gitignore')), 'left as the session has it');
  writeFileSync(join(row.path, 'new.txt'), 'x');
  assert.throws(() => remove('removing'), (error) => error.code === 'in-flight' && error.message.endsWith(': new.txt'));
  rmSync(join(row.path, 'new.txt'));
  rmSync(join(row.path, '.gitignore'));
  writeFileSync(join(row.path, '.gitignore'), 'built/\nmine\n');
  assert.throws(() => remove('removing'), (error) => error.code === 'in-flight' && error.message.endsWith(': .gitignore'));
  rmSync(join(row.path, '.gitignore'));
  remove('removing');
  assert.ok(!existsSync(row.path));
});

test('a `.gitignore` that cannot be put back, in a folder whose name is not UTF-8, does not hold a removal back', (t) => {
  const { repo, row, work, prepare, land, dev } = setUp(t, { '.gitignore': 'built\n' });
  const odd = Buffer.concat([Buffer.from(join(row.path, 'caf')), Buffer.from([0xe9])]);
  mkdirSync(odd);
  writeFileSync(Buffer.concat([odd, Buffer.from('/.gitignore')]), 'x\n');
  land(prepare(work({})), dev());
  writeFileSync(join(row.path, 'built'), 'x');
  rmSync(join(row.path, '.gitignore'));
  rmSync(odd, { recursive: true });
  jorch.removeWorktree(repo, { ...row, state: 'removing' }, 'dev');
  assert.ok(!existsSync(row.path));
});

test('a submodule that git cannot read stops a removal, not the work in a worktree that stays', (t) => {
  const { repo, git, row, work, prepare, land, dev } = setUp(t);
  const lib = join(row.path, 'lib');
  git('init', '-q', lib);
  gitIn(lib, ['-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'x']);
  land(prepare(work({})), dev());
  const breaks = [() => mkdirSync(join(lib, '.git')), () => writeFileSync(join(lib, '.git'), 'gitdir: /nowhere\n')];
  for (const act of breaks) {
    rmSync(join(lib, '.git'), { recursive: true });
    act();
    assert.deepEqual(jorch.inFlight(repo, row, 'dev', false), { files: [], commits: [] });
    assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), /cannot read every submodule/);
    assert.ok(existsSync(lib));
  }
  // Its `.git` deleted by a removal that stopped there: what has changed since cannot be told.
  rmSync(join(lib, '.git'));
  writeFileSync(join(lib, 'new.txt'), 'x');
  assert.throws(() => jorch.removeWorktree(repo, { ...row, state: 'removing' }, 'dev'), /cannot read every submodule/);
  rmSync(join(lib, 'new.txt'));
  jorch.removeWorktree(repo, { ...row, state: 'removing' }, 'dev');
});

test('a worktree with a submodule is removed when it is clean, and refused when the submodule has work', (t) => {
  const { repo, root, git, row, work, prepare, land, dev } = setUp(t);
  const sub = join(root, 'sub');
  git('init', '-q', sub);
  git('-C', sub, '-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'x');
  gitIn(row.path, ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(row.path, ['config', '-f', '.gitmodules', 'submodule.lib.ignore', 'all']); // hides the work from a plain status
  land(prepare(work({})), dev());
  writeFileSync(join(row.path, 'lib', 'new.txt'), 'x');
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  rmSync(join(row.path, 'lib', 'new.txt'));
  jorch.removeWorktree(repo, row, 'dev');
  assert.ok(!existsSync(row.path));
  assert.equal(git('branch', '--list', 'S1'), '');
});

test('a removal never loses a commit of a submodule that no remote has', (t) => {
  const { repo, root, git, row, work, prepare, land, dev } = setUp(t);
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const [sub, inner] = ['sub', 'inner'].map((name) => join(root, name));
  for (const one of [sub, inner]) {
    git('init', '-q', '-b', 'main', one);
    gitIn(one, [...local, 'commit', '-q', '--allow-empty', '-m', 'x']);
    gitIn(one, ['config', 'receive.denyCurrentBranch', 'ignore']);
  }
  gitIn(sub, [...local, 'submodule', '--quiet', 'add', inner, 'nested']);
  gitIn(sub, ['config', '-f', '.gitmodules', 'submodule.nested.ignore', 'all']);
  gitIn(sub, [...local, 'commit', '-q', '-a', '-m', 'nested']);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init', '--recursive']);
  const lib = join(row.path, 'lib');
  const nested = join(lib, 'nested');
  const inLib = (...args) => gitIn(lib, [...local, ...args]);
  const save = () => land(prepare(work({})), dev());
  const commits = () => jorch.inFlight(repo, row, 'dev').commits.map((text) => text.split(' ')[0]);
  const kept = (...expected) => {
    assert.deepEqual(commits(), expected);
    assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  };
  save();
  assert.deepEqual(jorch.inFlight(repo, row, 'dev'), { files: [], commits: [] });

  // Its number is on the trunk, the commit itself nowhere else; then a remote has it.
  inLib('commit', '-q', '--allow-empty', '-m', 'pointed at');
  save();
  kept(inLib('rev-parse', 'HEAD'));
  inLib('push', '-q', 'origin', 'HEAD:main');
  assert.deepEqual(commits(), []);

  // Made on a detached HEAD that has moved away since: only the reflog still names it.
  inLib('checkout', '-q', '--detach');
  inLib('commit', '-q', '--allow-empty', '-m', 'left behind');
  const left = inLib('rev-parse', 'HEAD');
  inLib('checkout', '-q', 'main');
  kept(left);
  inLib('push', '-q', 'origin', `${left}:refs/heads/left`);

  // One level down: files that a setting hides, then a commit.
  writeFileSync(join(nested, 'new.txt'), 'x');
  assert.deepEqual(jorch.inFlight(repo, row, 'dev').files, ['lib/nested/new.txt']);
  rmSync(join(nested, 'new.txt'));
  gitIn(nested, [...local, 'commit', '-q', '--allow-empty', '-m', 'deep']);
  const deep = gitIn(nested, ['rev-parse', 'HEAD']);
  gitIn(nested, ['checkout', '-q', 'HEAD~1']);
  kept(deep);

  // Neither a `deinit` nor the loss of the folder hides it: git still keeps the repository, and would delete it.
  gitIn(row.path, ['submodule', '--quiet', 'deinit', '-f', 'lib']);
  kept(deep);
  rmSync(row.path, { recursive: true });
  kept(deep);
});

test('a submodule whose commits come from its remote, under a tag or in a shallow copy, holds back no removal', (t) => {
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const past = { GIT_COMMITTER_DATE: '2001-02-03T00:00:00Z' }; // older than the worktree
  for (const way of ['a tag', 'the pin', 'shallow', 'shallow, at its first commit', 'nested']) {
    const { repo, root, git } = makeRepo(t);
    const [sub, inner] = ['sub', 'inner'].map((name) => {
      const path = join(root, name);
      git('init', '-q', '-b', 'main', path);
      gitIn(path, ['config', 'uploadpack.allowReachableSHA1InWant', 'true']);
      const commit = (text) => gitIn(path, [...local, 'commit', '-q', '--allow-empty', '-m', text], '', past) || gitIn(path, ['rev-parse', 'HEAD']);
      const first = commit('one');
      commit('more');
      return { path, commit, first };
    });
    // A release, which only its tag still holds.
    const release = ({ path, commit }) => {
      gitIn(path, ['switch', '-q', '-c', 'release']);
      const id = commit('release');
      gitIn(path, ['tag', 'v1']);
      gitIn(path, ['switch', '-q', 'main']);
      gitIn(path, ['branch', '-q', '-D', 'release']);
      return id;
    };
    const add = (at, from, id, ...more) => {
      gitIn(at, [...local, 'submodule', '--quiet', 'add', from, 'lib']);
      for (const [key, value] of more) gitIn(at, ['config', '-f', '.gitmodules', `submodule.lib.${key}`, value]);
      gitIn(at, ['add', '.gitmodules']);
      gitIn(at, ['update-index', '--cacheinfo', `160000,${id},lib`]);
      gitIn(at, [...local, 'commit', '-q', '-m', 'lib'], '', past);
      gitIn(at, [...local, 'submodule', '--quiet', 'update', '--init', '--recursive']);
    };
    let id = gitIn(sub.path, ['rev-parse', 'HEAD']);
    if (way === 'nested') {
      add(sub.path, inner.path, release(inner));
      id = gitIn(sub.path, ['rev-parse', 'HEAD']);
    } else {
      const released = release(sub);
      if (way === 'the pin') id = released;
      if (way.endsWith('first commit')) id = sub.first;
    }
    sub.commit('two');
    git('checkout', '-q', '--detach', 'dev');
    add(repo, `file://${sub.path}`, id, ...(way.startsWith('shallow') ? [['shallow', 'true']] : []));
    git('branch', '-f', 'dev', 'HEAD');
    git('checkout', '-q', 'main');

    const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
    jorch.createWorktree(repo, row);
    gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init', '--recursive']);
    const lib = join(row.path, 'lib');
    assert.equal(gitIn(lib, ['rev-parse', 'HEAD']), id, way);
    assert.deepEqual(jorch.inFlight(repo, row, 'dev'), { files: [], commits: [] }, way);

    // Its own commit there is still seen, even with a tag as its only name, which not even the reflog has.
    const at = way === 'nested' ? join(lib, 'lib') : lib;
    const tagged = gitIn(at, [...local, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'tagged']);
    gitIn(at, ['tag', 'tagged', tagged]);
    assert.deepEqual(jorch.inFlight(repo, row, 'dev').commits.map((text) => text.split(' ')[0]), [tagged], way);
    gitIn(at, ['tag', '-d', 'tagged']);
    gitIn(at, [...local, 'commit', '-q', '--allow-empty', '-m', 'mine']);
    const mine = gitIn(at, ['rev-parse', 'HEAD']);
    gitIn(at, ['tag', 'mine']);
    gitIn(at, ['checkout', '-q', 'HEAD~1']);
    assert.deepEqual(jorch.inFlight(repo, row, 'dev').commits.map((text) => text.split(' ')[0]), [mine], way);
    assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
    gitIn(at, [...local, 'push', '-q', 'origin', `${mine}:refs/heads/mine`]);
    gitIn(at, [...local, 'fetch', '-q', 'origin', '+refs/heads/mine:refs/remotes/origin/mine']); // a shallow copy follows one branch
    jorch.removeWorktree(repo, row, 'dev');
    assert.ok(!existsSync(row.path));
  }
});

test('a commit of a submodule that the base pins and that no remote has is kept: this worktree may hold its only copy', (t) => {
  const { repo, root, git } = makeRepo(t);
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const sub = join(root, 'sub');
  git('init', '-q', '-b', 'main', sub);
  gitIn(sub, [...local, 'commit', '-q', '--allow-empty', '-m', 'one']);
  git('checkout', '-q', '--detach', 'dev');
  gitIn(repo, [...local, 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(join(repo, 'lib'), [...local, 'commit', '-q', '--allow-empty', '-m', 'only here']);
  const own = gitIn(join(repo, 'lib'), ['rev-parse', 'HEAD']);
  git('add', 'lib');
  git('commit', '-q', '-m', 'lib');
  git('branch', '-f', 'dev', 'HEAD');
  const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
  jorch.createWorktree(repo, row);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init', '--no-fetch', '--reference', join(repo, 'lib')]);
  assert.equal(gitIn(join(row.path, 'lib'), ['rev-parse', 'HEAD']), own);
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  assert.ok(existsSync(row.path));
});

test('a removal stopped once git no longer knows when the worktree was made is finished, but not over a commit under a tag', (t) => {
  const { repo, root, git } = makeRepo(t);
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const sub = join(root, 'sub');
  git('init', '-q', '-b', 'main', sub);
  gitIn(sub, [...local, 'commit', '-q', '--allow-empty', '-m', 'one']);
  git('checkout', '-q', '--detach', 'dev');
  gitIn(repo, [...local, 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(repo, ['commit', '-q', '-m', 'lib']);
  git('branch', '-f', 'dev', 'HEAD');
  const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
  jorch.createWorktree(repo, row);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init']);
  const kept = join(repo, '.git/worktrees/S1');
  const lib = join(kept, 'modules/lib');
  const own = (...args) => gitIn(lib, ['--git-dir=.', '--work-tree=.', ...local, ...args]);
  own('tag', 'mine', own('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'mine'));
  rmSync(row.path, { recursive: true });
  rmSync(join(kept, 'commondir'));
  assert.throws(() => jorch.removeWorktree(repo, { ...row, state: 'removing' }, 'dev'), refused('in-flight'));
  own('tag', '-d', 'mine');
  jorch.removeWorktree(repo, { ...row, state: 'removing' }, 'dev');
  assert.ok(!existsSync(kept) && !jorch.commitOf(repo, 'refs/heads/S1'));
});

test('a base dated by a clock that is ahead does not make the commits of the session older than its worktree', (t) => {
  const { repo, root, git } = makeRepo(t);
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const dated = (minutes) => ({ GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) + minutes * 60} +0000` });
  const sub = join(root, 'sub');
  git('init', '-q', '-b', 'main', sub);
  gitIn(sub, [...local, 'commit', '-q', '--allow-empty', '-m', 'one']);
  git('checkout', '-q', '--detach', 'dev');
  gitIn(repo, [...local, 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(repo, ['commit', '-q', '-m', 'lib'], '', dated(60));
  git('branch', '-f', 'dev', 'HEAD');
  const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
  jorch.createWorktree(repo, row);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init']);
  const lib = join(row.path, 'lib');
  gitIn(lib, ['tag', 'mine', gitIn(lib, [...local, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'mine'], '', dated(1))]);
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  gitIn(lib, ['tag', '-d', 'mine']);
  jorch.removeWorktree(repo, row, 'dev');
  assert.ok(!existsSync(row.path));
});

test('a repository copied without its dates, or whose log has lost its first lines, does not take the commits of a session for older ones', (t) => {
  const { repo, root, git } = makeRepo(t);
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const now = Math.floor(Date.now() / 1000);
  const dated = (seconds) => ({ GIT_COMMITTER_DATE: `${now + seconds} +0000` });
  const sub = join(root, 'sub');
  git('init', '-q', '-b', 'main', sub);
  gitIn(sub, [...local, 'commit', '-q', '--allow-empty', '-m', 'one'], '', dated(-3600));
  gitIn(sub, [...local, 'commit', '-q', '--allow-empty', '-m', 'release'], '', dated(-3600));
  const release = gitIn(sub, ['rev-parse', 'HEAD']);
  gitIn(sub, ['tag', 'v1']);
  gitIn(sub, ['reset', '-q', '--hard', 'HEAD~1']);
  git('checkout', '-q', '--detach', 'dev');
  gitIn(repo, [...local, 'submodule', '--quiet', 'add', sub, 'lib']);
  gitIn(repo, ['commit', '-q', '-m', 'lib']);
  git('branch', '-f', 'dev', 'HEAD');
  const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
  jorch.createWorktree(repo, row);
  gitIn(row.path, [...local, 'submodule', '--quiet', 'update', '--init']);
  const lib = join(row.path, 'lib');
  const [file, log] = ['commondir', 'logs/HEAD'].map((name) => join(repo, '.git/worktrees/S1', name));
  const text = readFileSync(log, 'utf8');
  const held = (what, ...ids) => {
    assert.deepEqual(jorch.inFlight(repo, row, 'dev').commits.map((one) => one.split(' ')[0]).sort(), ids.sort(), what);
    if (ids.length) assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'), what);
  };
  held('the release is older than both dates');
  const mine = gitIn(lib, [...local, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'mine'], '', dated(60));
  gitIn(lib, ['tag', 'mine', mine]);
  utimesSync(file, now + 600, now + 600);
  held('only the log knows it', mine);
  utimesSync(file, now, now);
  // A name may look like a date, and the message of a later line too.
  writeFileSync(log, text.replace(/^(\S+ \S+) .*$/m, `$1 a > 1 +0000 <a@b> ${now + 600} +0000\tcommit: b> 1 +0000`));
  held('only the file knows it', mine);
  writeFileSync(log, ''); // git drops every line once they are 90 days old
  held('the file alone is left', mine);
  rmSync(log);
  held('one of the two is missing', mine, release);
  writeFileSync(log, text);
  gitIn(lib, ['tag', '-d', 'mine']);
  jorch.removeWorktree(repo, row, 'dev');
  assert.ok(!existsSync(row.path));
});

test('the repository of a submodule that lives in the worktree itself is looked at too', (t) => {
  const { repo, git, row, work, prepare, land, dev } = setUp(t);
  const lib = join(row.path, 'lib');
  git('init', '-q', lib);
  gitIn(lib, ['-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'x']);
  land(prepare(work({})), dev());
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  assert.ok(existsSync(lib));
});

test('a detached commit is kept when the folder of its worktree is gone', (t) => {
  const { repo, row } = setUp(t);
  gitIn(row.path, ['checkout', '-q', '--detach']);
  gitIn(row.path, ['commit', '-q', '--allow-empty', '-m', 'detached']);
  const head = jorch.commitOf(row.path, 'HEAD');
  rmSync(row.path, { recursive: true });
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  assert.deepEqual(jorch.inFlight(repo, row, 'dev').commits, [head]);
});

test('a branch with unmerged commits is kept even when its worktree is gone', (t) => {
  const { repo, git, row, work } = setUp(t);
  const head = work({ 'a.txt': 'a' });
  rmSync(row.path, { recursive: true });
  assert.throws(() => jorch.removeWorktree(repo, row, 'dev'), refused('in-flight'));
  assert.equal(git('rev-parse', 'S1'), head);
});

test('a mutation is refused on any checkout the session does not own, before HEAD moves', (t) => {
  const { repo, git, root, row } = setUp(t);
  jorch.assertOwned(row);
  const main = realpathSync(repo);
  const before = git('rev-parse', 'HEAD', 'main', 'S1', 'dev');
  const inside = join(row.path, 'folder');
  mkdirSync(inside);
  const foreign = [
    undefined,
    { ...row, state: 'wanted' },
    { ...row, state: 'removed' },
    { ...row, path: main, branch: 'main' },
    { ...row, path: inside },
    { ...row, path: realpathSync(root) },
    { ...row, path: join(root, 'missing') },
    { ...row, branch: 'S2' },
  ];
  for (const one of foreign) assert.throws(() => jorch.assertOwned(one), refused('not-owned'));
  assert.throws(() => jorch.removeWorktree(repo, { ...row, path: main, branch: 'main' }, 'dev'), refused('not-owned'));
  gitIn(row.path, ['checkout', '-q', '--detach']);
  assert.throws(() => jorch.assertOwned(row), refused('not-owned'));
  assert.equal(git('rev-parse', 'HEAD', 'main', 'S1', 'dev'), before);
  assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/main');
});

test('the git variables of the caller do not move a command to another repository', (t) => {
  const { repo, git, row, dev } = setUp(t);
  const other = makeRepo(t);
  t.after(() => ['GIT_DIR', 'GIT_WORK_TREE'].forEach((name) => delete process.env[name]));
  Object.assign(process.env, { GIT_DIR: join(other.repo, '.git'), GIT_WORK_TREE: other.repo });
  assert.equal(jorch.commitOf(repo, 'dev'), dev());
  jorch.assertOwned(row);
  jorch.removeWorktree(repo, row, 'dev');
  assert.equal(git('branch', '--list', 'S1'), '');
});

test('in flight: the files and the commits of this branch only', (t) => {
  const { repo, git, commit, row, work } = setUp(t, { '.gitignore': 'ignored\n', 'old.txt': 'old' });
  git('branch', 'dirty', commit({ 'other.txt': 'x' }));
  git('checkout', '-q', 'dirty');
  git('commit', '-q', '--allow-empty', '-m', 'elsewhere');
  writeFileSync(join(repo, 'other.txt'), 'changed');
  writeFileSync(join(row.path, 'ignored'), 'x');
  assert.deepEqual(jorch.inFlight(repo, row, 'dev'), { files: [], commits: [] });
  jorch.nothingInFlight(repo, row, 'dev');
  const head = work({ 'a.txt': 'a' });
  writeFileSync(join(row.path, 'old.txt'), 'changed');
  writeFileSync(join(row.path, 'été.txt'), 'x');
  assert.deepEqual(jorch.inFlight(repo, row, 'dev'), { files: ['old.txt', 'été.txt'], commits: [head] });
  // Commits made off the branch are work too.
  gitIn(row.path, ['checkout', '-q', '--detach']);
  gitIn(row.path, ['commit', '-q', '-a', '-m', 'detached']);
  assert.equal(jorch.inFlight(repo, row, 'dev').commits.length, 2);
});

// `git status` says nothing of it, whatever it holds. In a folder that is not tracked, it names that folder.
test('a repository made in a tracked folder is in flight, in a submodule too, and is not removed', (t) => {
  const { repo, git, row, work, prepare, land, dev } = setUp(t, { 'vendor/x/a.txt': 'a' });
  gitIn(row.path, ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', '-b', 'dev', repo, 'lib']);
  land(prepare(work({})), dev());
  jorch.nothingInFlight(repo, row, 'dev');
  for (const folder of ['vendor/x', 'vendor', 'lib/vendor/x']) {
    const dir = join(row.path, folder);
    gitIn(row.path, ['init', '-q', dir]);
    gitIn(dir, ['-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'only here']);
    assert.equal(gitIn(row.path, ['status', '--porcelain']), '');
    for (const whole of [true, false]) assert.deepEqual(jorch.inFlight(repo, row, 'dev', whole).files, [`${folder}/.git`]);
    for (const state of ['owned', 'removing']) {
      assert.throws(() => jorch.removeWorktree(repo, { ...row, state }, 'dev'), refused('in-flight'));
    }
    assert.ok(existsSync(join(dir, '.git')));
    rmSync(join(dir, '.git'), { recursive: true });
  }
  jorch.removeWorktree(repo, row, 'dev');
  assert.ok(!existsSync(row.path));
});

// Each setting, of the repository or of a submodule, that has been seen to hide a file from `git status`, and what it hides.
const HIDES = {
  'core.ignoreCase=true': (dir) => writeFileSync(join(dir, 'Code.js'), 'new'), // beside `code.js`
  'core.untrackedCache=true': (dir) => { // it keeps the list of new files that another setting has made
    gitIn(dir, ['config', 'core.ignoreCase', 'true']);
    writeFileSync(join(dir, 'Code.js'), 'new');
    const past = new Date(Date.now() - 60_000); // of a folder that has just changed, it keeps nothing
    utimesSync(dir, past, past);
    gitIn(dir, ['status'], '', { GIT_OPTIONAL_LOCKS: '1' });
  },
  'core.ignoreStat=true': (dir) => writeFileSync(join(dir, 'code.js'), 'changed'),
  'core.fsmonitor=MUTE': (dir) => writeFileSync(join(dir, 'code.js'), 'changed'),
  'core.trustctime=false': sameTimes,
  'core.checkStat=minimal': sameTimes,
  'sparse.expectFilesOutsideOfPatterns=true': (dir) => {
    gitIn(dir, ['update-index', '--skip-worktree', 'code.js']);
    writeFileSync(join(dir, 'code.js'), 'changed');
  },
};
// Another content of the same length, under the time of the former one.
function sameTimes(dir) {
  const file = join(dir, 'code.js');
  const { atime, mtime } = statSync(file);
  writeFileSync(file, 'edoc');
  utimesSync(file, atime, mtime);
}
for (const [setting, hide] of Object.entries(HIDES)) {
  test(`in flight, and not removed, in a submodule too, whatever the repository says: ${setting}`, async (t) => {
    const { repo, git, root } = makeRepo(t, { 'code.js': 'code' });
    const mute = join(root, 'mute');
    writeFileSync(mute, '#!/bin/sh\nprintf "token\\0"\n', { mode: 0o700 }); // a monitor that never tells of a change
    const [key, value] = setting.replace('MUTE', mute).split('=');
    const row = { path: join(realpathSync(root), 'S1'), branch: 'S1', base: git('rev-parse', 'dev'), state: 'owned' };
    const lib = join(row.path, 'lib');
    const past = new Date(Date.now() - 60_000); // a file as recent as its index is read again, whatever the settings
    git('config', key, value);
    jorch.createWorktree(repo, row);
    git('init', '-q', lib);
    for (const [name, one] of [['user.name', 'test'], ['user.email', 'test'], [key, value]]) gitIn(lib, ['config', name, one]);
    writeFileSync(join(lib, 'code.js'), 'code');
    gitIn(lib, ['add', '-A']);
    gitIn(lib, ['commit', '-q', '-m', 'x']);
    gitIn(row.path, ['add', 'lib']);
    gitIn(row.path, ['commit', '-q', '-m', 'lib']);
    for (const dir of [row.path, lib]) {
      utimesSync(join(dir, 'code.js'), past, past);
      gitIn(dir, ['-c', 'core.ignoreStat=false', 'status'], '', { GIT_OPTIONAL_LOCKS: '1' });
    }
    assert.deepEqual(jorch.inFlight(repo, row, 'dev', false).files, []);
    if (hide === sameTimes) await pause(1100); // git compares the seconds of a time
    for (const dir of [row.path, lib]) hide(dir);
    const name = existsSync(join(lib, 'Code.js')) ? 'Code.js' : 'code.js';
    assert.deepEqual(jorch.inFlight(repo, row, 'dev', false).files, [name, `lib/${name}`]);
    assert.throws(() => jorch.removeWorktree(repo, row, 'dev', true), refused('in-flight'));
    assert.ok(existsSync(join(row.path, name)));
  });
}

test('a file changed as soon as the index was written is seen under a mark too: its time says nothing, it is read', (t) => {
  const { repo, row } = setUp(t, { 'code.js': 'code' });
  gitIn(row.path, ['update-index', '--assume-unchanged', 'code.js']);
  const index = gitIn(row.path, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  const past = new Date(Date.now() - 60_000);
  utimesSync(join(row.path, 'code.js'), past, past);
  gitIn(row.path, ['update-index', '--really-refresh']);
  sameTimes(row.path);
  utimesSync(index, past, past); // as recent as the file: git reads it again, and would not with the time of a copy made now
  assert.deepEqual(jorch.inFlight(repo, row, 'dev').files, ['code.js']);
});

test('without the case, nothing is hidden but what the repository ignores, and nothing that its own git shows is left out', (t) => {
  const ignore = 'Build/\n*.LOG\n*.env\n!Example.env\nnotes\n';
  const { repo, git, row } = setUp(t, { '.gitignore': ignore, 'code.js': 'code', 'sub/a.js': 'a', 'sub/b.js': 'b' });
  const files = () => jorch.inFlight(repo, row, 'dev').files;
  const ignored = ['build/out.o', 'run.log', 'logs/run.log', 'prod.env'];
  const lost = { 'Sub/a.js': 'Sub/', 'Lib/new.js': 'Lib/' }; // and how git names it
  for (const name of ['Code.js', 'example.env', ':notes', ':!x']) lost[name] = name;
  const lib = join(row.path, 'lib'); // a submodule
  git('init', '-q', lib);
  gitIn(lib, ['-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'x']);
  gitIn(row.path, ['add', 'lib']);
  gitIn(row.path, ['commit', '-q', '-m', 'lib']);
  git('config', 'core.ignoreCase', 'true');
  for (const name of ignored) {
    mkdirSync(dirname(join(row.path, name)), { recursive: true });
    writeFileSync(join(row.path, name), 'x');
  }
  assert.deepEqual(files(), []);
  for (const [name, shown] of Object.entries(lost)) {
    mkdirSync(dirname(join(row.path, name)), { recursive: true });
    writeFileSync(join(row.path, name), 'x');
    assert.deepEqual(files(), [shown]);
    assert.throws(() => jorch.removeWorktree(repo, row, 'dev', true), refused('in-flight'));
    rmSync(join(row.path, name.split('/')[0]), { recursive: true });
  }
});

test('the new commit of a submodule is a changed file, whatever a setting says to ignore', (t) => {
  const { repo, git, row } = setUp(t);
  const link = (commit) => {
    gitIn(row.path, ['update-index', '--add', '--cacheinfo', `160000,${commit},lib`]);
    gitIn(row.path, ['commit', '-q', '-m', 'link']);
    return jorch.commitOf(row.path, 'HEAD');
  };
  const from = link(row.base);
  const to = link(from);
  const modules = '[submodule "lib"]\n\tpath = lib\n\turl = ./lib\n';
  writeFileSync(join(repo, '.gitmodules'), `${modules}\tignore = all\n`);
  assert.deepEqual(jorch.changedFiles(repo, from, to), ['lib']);
  writeFileSync(join(repo, '.gitmodules'), modules);
  git('config', 'submodule.lib.ignore', 'all');
  assert.deepEqual(jorch.changedFiles(repo, from, to), ['lib']);
});

test('of a merge where a file was in the way of a folder, the files touched have the names of the commits, not those of its trial', (t) => {
  // The file `p` of the trunk is one that the merge takes out.
  for (const [mine, theirs, touched] of [['p', 'p/q.txt', ['p', 'private.txt']], ['p/q.txt', 'p', ['p', 'p/q.txt', 'private.txt']]]) {
    const { repo, row, work, commit, dev } = setUp(t);
    mkdirSync(dirname(join(row.path, mine)), { recursive: true });
    work({ [mine]: 'mine\n' }, 'a/b ~1 (x)');
    commit({ [theirs]: 'theirs\n' }, 'a/b ~1 (x)');
    assert.throws(() => gitIn(row.path, ['merge', '-q', 'dev']));
    for (const name of readdirSync(row.path)) if (name.startsWith('p~')) rmSync(join(row.path, name));
    const head = work({ 'private.txt': 'x\n' }, 'merge');
    assert.equal(gitIn(row.path, ['ls-tree', '-r', '--name-only', head]), 'jorch.json\np/q.txt\nprivate.txt');
    assert.deepEqual(jorch.touchedFiles(repo, dev(), head).sort(), touched);
  }
});

test('a file in the way of a folder keeps its whole name, one that holds what follows such a name too', async (t) => {
  // In the second one, the trunk also has a file that bears the start of the name.
  const cases = [['notes~2024 (final)'], ['a~1 (x)', 'a'], ['~1 (x)'], ['d~1 (x)/p']];
  for (const [name, beside] of cases) {
    await t.test(name, (t) => {
      const { repo, row, work, commit, dev } = setUp(t);
      mkdirSync(join(row.path, name), { recursive: true });
      work({ [`${name}/q.txt`]: 'mine\n' });
      commit({ [name]: 'theirs\n', ...(beside && { [beside]: 'theirs\n' }) });
      assert.throws(() => gitIn(row.path, ['merge', '-q', 'dev']));
      const folder = dirname(join(row.path, name));
      for (const one of readdirSync(folder)) if (one.startsWith(`${basename(name)}~`)) rmSync(join(folder, one));
      const head = work({}, 'merge');
      const held = gitIn(row.path, ['ls-tree', '-r', '--name-only', head]).split('\n');
      assert.deepEqual(held.sort(), ['jorch.json', `${name}/q.txt`, ...(beside ? [beside] : [])].sort());
      assert.deepEqual(jorch.touchedFiles(repo, dev(), head).sort(), [name, `${name}/q.txt`].sort());
    });
  }
});

test('a name of the trial merge that no commit holds is not a file touched: a folder that the trunk has renamed', (t) => {
  const { repo, row, work, commit, dev } = setUp(t, { 'old/a.txt': 'a\nb\nc\n' });
  work({ 'old/n': 'mine\n' });
  commit({ 'old/a.txt': null, 'new/a.txt': 'a\nb\nc\n' });
  assert.throws(() => gitIn(row.path, ['merge', '-q', 'dev']));
  mkdirSync(join(row.path, 'old'), { recursive: true });
  writeFileSync(join(row.path, 'old/n'), 'mine\n');
  rmSync(join(row.path, 'new/n'), { force: true });
  const head = work({}, 'merge');
  const trial = gitIn(repo, ['log', '--remerge-diff', '--format=', '--name-only', '--no-renames', '-1', head]);
  assert.equal(trial, 'new/n\nold/n');
  assert.deepEqual(jorch.touchedFiles(repo, dev(), head), ['old/n']);
});

test('a real file whose name reads as one of the trial merge keeps it, beside the file that bears the start of that name', (t) => {
  const { repo, row, work, commit, dev } = setUp(t, { 'p~1 (x)': 'one\n' });
  work({ 'p~1 (x)': 'mine\n', p: 'mine\n' });
  commit({ 'p~1 (x)': 'theirs\n' });
  assert.throws(() => gitIn(row.path, ['merge', '-q', 'dev']));
  const head = work({ 'p~1 (x)': 'both\n' }, 'merge');
  assert.deepEqual(jorch.touchedFiles(repo, dev(), head).sort(), ['p', 'p~1 (x)']);
});

test('a merge is prepared without moving anything, then landed once', async (t) => {
  const { git, commit, row, work, dev, prepare, land, seen } = setUp(t);
  const head = work({ 'a.txt': 'a' });
  const expected = commit({ 'b.txt': 'b' });
  const refs = git('for-each-ref');
  const merge = prepare(head);
  assert.equal(git('for-each-ref'), refs);
  assert.equal(git('log', '-1', '--format=%P', merge), `${expected} ${head}`);
  assert.equal(git('log', '-1', '--format=%(trailers:only,unfold)', merge), 'Jorch-Run: 7\nJorch-Attempt: 3');
  assert.equal(git('ls-tree', '--name-only', merge), 'a.txt\nb.txt\njorch.json');
  assert.equal(seen(head, merge), 'absent');
  assert.equal(seen(head, '1'.repeat(40)), 'absent');
  land(merge, expected);
  assert.equal(dev(), merge);
  assert.equal(seen(head, merge), 'done');
  assert.throws(() => prepare(head), refused('nothing-to-merge'));
  assert.equal(jorch.commitOf(row.path, 'HEAD'), head);
});

test('a conflict names its files', (t) => {
  const { commit, work, prepare, dev } = setUp(t, { 'é a.txt': '1', 'b.txt': '1', 'c.txt': '1' });
  const head = work({ 'é a.txt': '2', 'b.txt': '2', 'c.txt': '2' });
  const expected = commit({ 'é a.txt': '3', 'b.txt': '3' });
  assert.throws(() => prepare(head), (error) => refused('merge-conflict')(error) && /in: b\.txt, é a\.txt$/.test(error.message));
  assert.equal(dev(), expected);
});

test('a head without work, or whose work is already there, gives no merge', async (t) => {
  const { git, commit, row, work, prepare, seen } = setUp(t);
  commit({ 'b.txt': 'b' });
  assert.throws(() => prepare(row.base), refused('nothing-to-merge'));
  assert.equal(seen(row.base), 'absent');
  const head = work({ 'a.txt': 'a' });
  commit({ 'a.txt': 'a' }, 'the same change by hand');
  assert.throws(() => prepare(head), refused('nothing-to-merge'));
  git('checkout', '-q', 'dev');
  git('merge', '-q', '--no-ff', '-m', 'by hand', head);
  git('checkout', '-q', 'main');
  assert.throws(() => prepare(head), refused('nothing-to-merge'));
  assert.equal(seen(head), 'conflict');
  assert.equal(seen(head, git('commit-tree', '-m', 'recorded', '-p', head, `${head}^{tree}`)), 'conflict');
});

test('a trunk that moved after the preparation is not overwritten', async (t) => {
  const { commit, work, prepare, land, dev, seen } = setUp(t);
  const expected = dev();
  const head = work({ 'a.txt': 'a' });
  const merge = prepare(head);
  const moved = commit({ 'b.txt': 'b' });
  assert.throws(() => land(merge, expected), refused('trunk-moved'));
  assert.equal(dev(), moved);
  assert.equal(seen(head, merge), 'absent');
  land(prepare(head), moved);
});

test('a trunk that git cannot move, although it has not moved, is not said to have moved', (t) => {
  const { repo, work, prepare, land, dev } = setUp(t);
  const expected = dev();
  const merge = prepare(work({ 'a.txt': 'a' }));
  writeFileSync(join(repo, '.git/refs/heads/dev.lock'), '');
  assert.throws(() => land(merge, expected), (error) => error.code === undefined && /dev\.lock/.test(error.message));
  assert.equal(dev(), expected);
});

test('a trunk checked out somewhere is not moved', (t) => {
  const { git, root, work, prepare, land, dev } = setUp(t);
  const expected = dev();
  const merge = prepare(work({ 'a.txt': 'a' }));
  git('worktree', 'add', '-q', join(root, 'trunk'), 'dev');
  assert.throws(() => land(merge, expected), refused('trunk-checked-out'));
  assert.equal(dev(), expected);
});

for (const [when, answer] of [['before', 'absent'], ['after', 'done']]) {
  test(`killed just ${when} landing, the recorded commit tells: ${answer}`, async (t) => {
    const { repo, work, dev, prepare, land, seen } = setUp(t);
    const expected = dev();
    const head = work({ 'a.txt': 'a' });
    const merge = prepare(head);
    const kill = "process.kill(process.pid, 'SIGKILL');";
    const act = `land(${JSON.stringify({ repo, trunk: 'dev', commit: merge, expected })});`;
    const script = `import { land } from ${JSON.stringify(MODULE)}; ${when === 'before' ? kill + act : act + kill}`;
    const { signal, stderr } = await run(process.execPath, ['--input-type=module', '-e', script]);
    assert.equal(signal, 'SIGKILL', stderr);
    assert.equal(seen(head, merge), answer);
    if (answer === 'absent') land(merge, expected);
    else assert.throws(() => land(merge, expected), refused('trunk-moved'));
    assert.equal(dev(), merge);
  });
}

test('a commit is checked in a prepared checkout of its own, removed in every case', async (t) => {
  const { git, commit, at, checkouts } = setUp(t);
  const old = commit({ 'a.txt': 'old' });
  commit({ 'a.txt': 'new' });
  const refs = git('for-each-ref');
  const list = git('worktree', 'list');
  let place;
  const result = await at(old, ['sh', '-c', 'echo ready > prepared'], async ({ path, run: execute }) => {
    place = path;
    return [await execute(['cat', 'a.txt', 'prepared']), await execute(['sh', '-c', 'echo no >&2; exit 4'])];
  });
  assert.deepEqual(result, [
    { code: 0, signal: null, stdout: 'oldready\n', stderr: '' },
    { code: 4, signal: null, stdout: '', stderr: 'no\n' },
  ]);
  assert.ok(place.startsWith(checkouts));
  const gone = () => assert.deepEqual([readdirSync(checkouts), git('worktree', 'list'), git('for-each-ref')], [[], list, refs]);
  gone();
  await assert.rejects(at(old, ['true'], () => Promise.reject(new Error('stop'))), /stop/);
  gone();
  const missing = await at(old, ['true'], ({ run: execute }) => execute(['no-such-command']));
  assert.equal(missing.code, null);
  assert.match(missing.stderr, /ENOENT/);
});

test('a command that the system refuses to start has a result too', async (t) => {
  const { at, dev } = setUp(t, { bin: 'a file' });
  const words = [['./bin/check'], ['true', 'a\0b'], ['true', 'x'.repeat(2 ** 22)]];
  const results = await at(dev(), ['true'], ({ run: execute }) => Promise.all(words.map(execute)));
  assert.deepEqual(results.map(({ code }) => code), [null, null, null]);
  assert.match(results[0].stderr, /ENOTDIR/);
  await assert.rejects(at(dev(), ['./bin/prepare'], () => {}), refused('prepare-failed'));
});

test('an output too long to be kept is cut, and can no longer be read as a whole result', async (t) => {
  const { at, dev } = setUp(t);
  const text = `<testcase name="${'x'.repeat(4096 - 19)}"/>`; // cut at the end of any block, what is left is well formed
  assert.equal(text.length, 4096);
  const script = `const text = '${text}'.repeat(2 ** 9); const end = Date.now() + 100_000;
    (function more(n) { if (n && Date.now() < end) process.stdout.write(text, () => more(n - 1)); })(40);`;
  const { code, stdout } = await at(dev(), ['true'], ({ run: execute }) => execute([process.execPath, '-e', script]));
  assert.equal(code, 0);
  assert.ok(stdout.length < 2 ** 26 + 2 ** 21);
  assert.ok(readJunit(stdout) === null); // not `equal`: to show the difference, it would take all the memory of the machine
  assert.ok(readJunit(text.repeat(9)));
});

test('a checkout with a read-only folder is removed too', async (t) => {
  const { at, dev, checkouts } = setUp(t);
  const prepare = ['sh', '-c', 'mkdir -p a/b && echo x > a/b/c && chmod 500 a/b a && mkdir z && chmod 0 z'];
  let folders;
  await at(dev(), prepare, ({ path }) => (folders = ['a', 'a/b', 'z'].map((name) => join(path, name))));
  // Else a red test would leave them for ever: this runs before the removal of the test folder.
  stopAtEnd(t, () => folders.forEach((folder) => existsSync(folder) && chmodSync(folder, 0o700)));
  assert.deepEqual(readdirSync(checkouts), []);
});

test('a checkout without its owner file is being made by another call: left alone', async (t) => {
  const { at, dev, checkouts } = setUp(t);
  mkdirSync(join(checkouts, 'mine', 'tree'), { recursive: true });
  await at(dev(), ['true'], () => {});
  assert.deepEqual(readdirSync(join(checkouts, 'mine')), ['tree']);
});

test('a checkout left without its owner file by a killed call goes after one hour, not before', async (t) => {
  const { at, dev, checkouts } = setUp(t);
  const aged = (name, minutes) => {
    mkdirSync(join(checkouts, name, 'state'), { recursive: true });
    const then = new Date(Date.now() - minutes * 60_000);
    utimesSync(join(checkouts, name), then, then);
  };
  aged('young', 59);
  aged('old', 61);
  await at(dev(), ['true'], () => {});
  assert.deepEqual(readdirSync(checkouts), ['young']);
});

test('what a command leaves behind neither blocks its result nor survives it', async (t) => {
  const { root, at, dev } = setUp(t);
  const file = join(root, 'pids');
  const start = Date.now(); // the bound below is far from both ends: what the commands take, and what they leave behind lasts
  const [server, daemon] = await at(dev(), ['true'], async ({ run: execute }) => [
    await execute(['sh', '-c', `sleep 90 & echo $! >> '${file}'; echo red; exit 3`]),
    // This one has left the group: it is not waited for, and lives until the checkout goes.
    await execute(['sh', '-c', `setsid sh -c 'echo $$ >> "$0"; exec sleep 90' '${file}' & sleep 0.5; echo green`]),
    assert.ok(isLiving(readFileSync(file, 'utf8').split('\n')[1])),
  ]);
  const [left, away] = readFileSync(file, 'utf8').split('\n');
  assert.ok(Date.now() - start < 60_000);
  assert.deepEqual([server.code, server.stdout, daemon.code, daemon.stdout], [3, 'red\n', 0, 'green\n']);
  assert.deepEqual([left, away].map(isLiving), [false, false]);
});

test('a checkout that cannot be prepared has its own answer, and judges nothing', async (t) => {
  const { dev, at, checkouts } = setUp(t);
  const never = () => assert.fail('must not run');
  await assert.rejects(at(dev(), ['sh', '-c', 'echo broken >&2; exit 1'], never), refused('prepare-failed'));
  await assert.rejects(at(dev(), ['no-such-command'], never), refused('prepare-failed'));
  assert.deepEqual(readdirSync(checkouts), []);
});

test('nothing of the caller reaches the commands: a red test is red, the registry is out of reach', async (t) => {
  const red = "import { test } from 'node:test'; test('red', () => { throw new Error('red'); });";
  const { at, dev, state } = setUp(t, { 'test/red.test.mjs': red });
  const mine = { NODE_TEST_CONTEXT: 'child-v8', JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', JORCH_STATE_DIR: state, GIT_DIR: '/' };
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(mine)) delete process.env[name];
    Object.assign(process.env, before);
  });
  Object.assign(process.env, mine);
  // `prepare` leaves its environment in a file: it must be as clean as the one of the commands.
  const [first, second, tested] = await at(dev(), ['sh', '-c', 'env > prepare.env'], async ({ run: execute }) => [
    await execute(['cat', 'prepare.env']),
    await execute(['sh', '-c', 'env; ls -A "$JORCH_STATE_DIR"']),
    await execute([process.execPath, '--test', 'test/red.test.mjs']),
  ]);
  for (const { stdout } of [first, second]) {
    const found = stdout.split('\n').filter((line) => /^(JORCH|GIT|NODE_TEST)_/.test(line));
    assert.equal(found.length, 1, found.join());
    assert.match(found[0], /^JORCH_STATE_DIR=.*\/checkouts\/\w+\/state$/);
  }
  assert.equal(tested.code, 1, tested.stdout);
  assert.match(tested.stdout, /fail 1/);
});

test('the checkout of a live process is left alone, the one of a dead process is removed', async (t) => {
  const { repo, state, dev, at, git, checkouts } = setUp(t);
  const asked = JSON.stringify({ repo, dir: state, commit: dev(), prepare: ['true'] });
  const script = `import { atCommit } from ${JSON.stringify(MODULE)};
    await atCommit(${asked}, ({ path }) => { console.log(path); return new Promise(() => setInterval(() => {}, 1000)); });`;
  const other = killAtEnd(t, run(process.execPath, ['--input-type=module', '-e', script]));
  const ended = other.then(({ stderr }) => assert.fail(`ended too early: ${stderr}`));
  const printed = new Promise((resolve) => other.child.stdout.once('data', (text) => resolve(text.trim())));
  const path = await Promise.race([printed, ended]);
  ended.catch(() => {});
  await at(dev(), ['true'], () => {});
  assert.ok(existsSync(join(path, 'jorch.json')));
  other.child.kill('SIGKILL');
  await other;
  assert.ok(existsSync(path));
  await at(dev(), ['true'], () => {});
  assert.deepEqual(readdirSync(checkouts), []);
  assert.equal(git('worktree', 'list').split('\n').length, 2);
});

// A leader that leaves a member of its group behind, after a moment: it is read while it lives.
const ORPHANS = 'sleep 30 &\nsleep 0.3';

// A command in a group of its own, left by a call that was killed: its folder names it as `record` gives it. Resolves once the
// folder has been cleared, to whether something of the group is still there.
async function leftBehind(t, script, record = (leader) => leader) {
  const { state, repo } = setUp(t);
  const child = spawn('sh', ['-c', script], { detached: true, stdio: 'ignore' });
  stopAtEnd(t, () => tryOr(() => process.kill(-child.pid, 'SIGKILL'), null));
  const leader = JSON.parse(identity(child.pid));
  if (script.endsWith('&\nsleep 0.3')) await new Promise((resolve) => child.on('exit', resolve)); // the leader is gone, not its group
  const folder = join(state, 'checkouts', 'left');
  mkdirSync(folder, { recursive: true });
  const group = JSON.stringify(record(leader));
  const owner = { process: JSON.stringify({ ...leader, pid: 2 ** 30 }), repo, group };
  writeFileSync(join(folder, 'owner.json'), JSON.stringify(owner));
  await jorch.discardLeftovers(state);
  assert.ok(!existsSync(folder));
  return groupLives(child.pid);
}

test('the group of the command of a killed call is stopped and seen gone, its leader dead or not', async (t) => {
  assert.equal(await leftBehind(t, 'sleep 30 & sleep 30'), false);
  assert.equal(await leftBehind(t, ORPHANS), false);
});

test('the command of a call killed before it could record it is stopped too, and the one of another checkout is not', async (t) => {
  const { repo, state, dev, checkouts } = setUp(t);
  const marker = join(state, 'begun');
  const command = ['sh', '-c', `echo $$ > '${marker}.new'; mv '${marker}.new' '${marker}'; sleep 30 & sleep 30`];
  // The call dies between the start of its second command, once that one has begun, and its record. The first one is recorded.
  const script = `import child from 'node:child_process';
    import { existsSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const { spawn } = child;
    let starts = 0;
    child.spawn = (...args) => {
      const started = spawn(...args);
      if (++starts === 1) return started;
      const turn = new Int32Array(new SharedArrayBuffer(4));
      for (let turns = 1000; !existsSync(${JSON.stringify(marker)}) && turns > 0; turns--) Atomics.wait(turn, 0, 0, 10);
      process.kill(process.pid, 'SIGKILL');
    };
    syncBuiltinESMExports();
    const { atCommit } = await import(${JSON.stringify(MODULE)});
    const asked = ${JSON.stringify({ repo, dir: state, commit: dev(), prepare: ['sleep', '0.2'] })};
    await atCommit(asked, ({ run }) => run(${JSON.stringify(command)}));`;
  const { signal, stderr } = await killAtEnd(t, run(process.execPath, ['--input-type=module', '-e', script]));
  assert.equal(signal, 'SIGKILL', stderr);
  const env = { ...process.env, JORCH_STATE_DIR: join(checkouts, 'other', 'state') };
  const other = spawn('sleep', ['30'], { detached: true, stdio: 'ignore', env });
  const groups = [Number(readFileSync(marker, 'utf8')), other.pid];
  for (const group of groups) stopAtEnd(t, () => tryOr(() => process.kill(-group, 'SIGKILL'), null));
  const alive = () => groups.map(groupLives);
  assert.deepEqual(alive(), [true, true], 'its command outlives the call');
  await jorch.discardLeftovers(state);
  assert.deepEqual([alive(), readdirSync(checkouts)], [[false, true], []]);
});

// A checkout `name` whose call `owner` runs a command: one process in the recorded group, and one that has left it.
async function started(t, { repo, checkouts, root }, name, process) {
  const env = { ...globalThis.process.env, JORCH_STATE_DIR: join(checkouts, name, 'state') };
  const file = join(root, `away-${name}`);
  const script = `setsid sh -c 'echo $$ > "$0"; exec sleep 60' '${file}' & exec env -i sleep 60`;
  const child = spawn('sh', ['-c', script], { detached: true, stdio: 'ignore', env });
  stopAtEnd(t, () => [child.pid, away].filter(Boolean).forEach((pid) => tryOr(() => globalThis.process.kill(pid, 'SIGKILL'), null)));
  let away;
  while (!(away = Number(tryOr(() => readFileSync(file, 'utf8'), '')))) await pause(10);
  mkdirSync(join(checkouts, name), { recursive: true });
  writeFileSync(join(checkouts, name, 'owner.json'), JSON.stringify({ process, repo, group: jorch.groupOf(child.pid) }));
  return () => [child.pid, away].map(isLiving);
}
const DEAD = JSON.stringify({ pid: 2 ** 30, starttime: 1, boot_id: 'x' });

test('what a killed call has left is found by its group and by its state folder; of a living one, only when it is named', async (t) => {
  const made = setUp(t);
  const mine = await started(t, made, 'mine', identity());
  const dead = await started(t, made, 'dead', DEAD);
  assert.deepEqual([mine(), dead()], [[true, true], [true, true]]);
  await jorch.discardLeftovers(made.state);
  assert.deepEqual([mine(), dead(), readdirSync(made.checkouts)], [[true, true], [false, false], ['mine']]);
  await jorch.discardLeftovers(made.state, identity());
  assert.deepEqual([mine(), readdirSync(made.checkouts)], [[false, false], ['mine']], 'its checkout is left to it');
});

test('two that look at the same time for what killed calls have left: neither fails', async (t) => {
  const made = setUp(t);
  const all = [await started(t, made, 'one', DEAD), await started(t, made, 'two', DEAD)];
  await Promise.all([1, 2, 3].map(() => jorch.discardLeftovers(made.state)));
  assert.deepEqual([all.map((one) => one()), readdirSync(made.checkouts)], [[[false, false], [false, false]], []]);
});

test('a process found by its variable goes with its group, a child that has dropped the variable included', async (t) => {
  const { root } = setUp(t);
  const file = join(root, 'child');
  const env = { ...process.env, MINE: root };
  const leader = spawn('sh', ['-c', 'env -i sleep 60 & echo $! > "$0"; wait', file], { detached: true, stdio: 'ignore', env });
  stopAtEnd(t, () => tryOr(() => process.kill(-leader.pid, 'SIGKILL'), null));
  let child;
  while (!(child = Number(tryOr(() => readFileSync(file, 'utf8'), ''))) || readFileSync(`/proc/${child}/environ`, 'utf8') !== '') await pause(10);
  await jorch.stopGiven('all', (one) => one === `MINE=${root}`);
  assert.deepEqual([leader.pid, child].map(isLiving), [false, false]);
});

// A process with the variable MINE, that leads its group, a child in it without the variable, and what stops them.
async function marked(t, root) {
  const leader = spawn('sh', ['-c', 'env -i sleep 60 & echo $! > "$0"; exec sleep 60', join(root, 'child')],
    { detached: true, stdio: 'ignore', env: { ...process.env, MINE: root } });
  stopAtEnd(t, () => tryOr(() => process.kill(-leader.pid, 'SIGKILL'), null));
  let child;
  const isBare = () => tryOr(() => readFileSync(`/proc/${child}/cmdline`, 'utf8'), '').startsWith('sleep');
  while (!(child = Number(tryOr(() => readFileSync(join(root, 'child'), 'utf8'), ''))) || !isBare()) await pause(10);
  return { leader: leader.pid, child, stop: () => jorch.stopGiven('all', (one) => one === `MINE=${root}`) };
}

test('a process found by its variable is seen gone, though it has no variable any more as soon as it dies', async (t) => {
  const { leader, child, stop } = await marked(t, setUp(t).root);
  const { killed } = slowToDie(t, 10, { isSlow: (pid) => pid === leader });
  await stop();
  assert.deepEqual([leader, child].map(isLiving), [false, false]);
  assert.equal(killed.length, 10);
});

test('the group of a process found by its variable is seen gone, though that process is gone before', async (t) => {
  const { leader, child, stop } = await marked(t, setUp(t).root);
  slowToDie(t, 10, { isSlow: (pid) => pid === child });
  await stop();
  assert.deepEqual([leader, child].map(isLiving), [false, false]);
});

test('nothing found is looked at twice: a process that came while the first reading was made is stopped too', async (t) => {
  const { leader, child, stop } = await marked(t, setUp(t).root);
  const { readdirSync: read } = fs;
  let readings = 0;
  t.after(() => {
    fs.readdirSync = read;
    syncBuiltinESMExports();
  });
  // The first reading of /proc is over before they are there.
  fs.readdirSync = (folder, ...rest) => {
    const names = read(folder, ...rest);
    return folder === '/proc' && ++readings === 1 ? names.filter((name) => ![leader, child].includes(Number(name))) : names;
  };
  syncBuiltinESMExports();
  await stop();
  assert.deepEqual([leader, child].map(isLiving), [false, false]);
});

test('what was killed is waited for during 10 seconds, no less and no more, then said not to end', async (t) => {
  const { leader } = await marked(t, setUp(t).root);
  const group = jorch.groupOf(leader);
  const { killed, end } = slowToDie(t, Infinity);
  stopAtEnd(t, end);
  const times = [5000, 15_000, 15_001];
  t.mock.method(performance, 'now', () => times.shift());
  await assert.rejects(ends(jorch.stopProcess(group), 'the end of the wait', 10), { message: `the process ${leader} does not end, though it was killed` });
  assert.deepEqual([killed, times], [[leader, leader], []], 'killed again at 10 seconds, given up just after');
});

test('a number that another process has got, once the one found is gone, is neither killed again nor waited for', async (t) => {
  const { leader, child, stop } = await marked(t, setUp(t).root);
  const { killed } = slowToDie(t, Infinity, { isSlow: (pid) => pid === leader, reused: true });
  await stop();
  assert.deepEqual([killed, isLiving(leader)], [[leader], true]);
  assert.ok(!isLiving(child)); // found with the first one, before
});

test('a process whose first thread has ended lives as long as the others: it is stopped, and seen gone', async (t) => {
  const { root } = setUp(t);
  const file = join(root, 'ready');
  const script = `import ctypes, sys, threading, time
threading.Thread(target=time.sleep, args=(60,)).start()
open(sys.argv[1], 'w').close()
ctypes.CDLL(None).pthread_exit(None)`;
  for (const stop of [jorch.stopGroup, jorch.stopProcess]) {
    const child = spawn('python3', ['-c', script, file], { detached: true, stdio: 'ignore' });
    stopAtEnd(t, () => child.kill('SIGKILL'));
    const known = identity(child.pid);
    while (!/\) Z /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'))) await pause(10);
    assert.equal(identity(child.pid), known);
    slowToDie(t, 10);
    await stop(known);
    assert.ok(!isLiving(child.pid), stop.name);
  }
});

// As the place of a heavy work: whether each group that is told as ended lives then.
function placed(t) {
  const ended = [];
  jorch.playIn({ check() {}, started() {}, ended: (group) => void ended.push(groupLives(JSON.parse(group).pid)) });
  t.after(() => jorch.playIn(null));
  return ended;
}
const execute = (words, ...rest) => jorch.execute(words, '.', process.env, 60_000, () => {}, ...rest);
const LEAVES = 'sleep 60 > /dev/null 2>&1 & echo $!; exit 3';

test('the group of a command leaves the row of its place, and its result is given, once it is seen gone', async (t) => {
  const ended = placed(t);
  slowToDie(t, 10);
  const { code, stdout } = await execute(['sh', '-c', LEAVES]);
  assert.ok(!isLiving(Number(stdout)));
  assert.deepEqual([code, ended], [3, [false]]);
});

test('a command that stays in the group of its caller keeps what it leaves', async () => {
  // Here it makes itself a group of its own: were it stopped, that would be seen.
  const { code, stdout } = await execute(['setsid', 'sh', '-c', LEAVES], 'ignore', false);
  const left = Number(stdout);
  const lives = isLiving(left);
  process.kill(left, 'SIGKILL');
  assert.deepEqual([code, lives], [3, true]);
});

test('what does not end, though it was killed, hides no result: its group stays in the row, or its checkout is left', async (t) => {
  const { at, dev, checkouts, root } = setUp(t);
  const ended = placed(t);
  const { end } = slowToDie(t, Infinity);
  stopAtEnd(t, end);
  let now = 0;
  t.mock.method(performance, 'now', () => (now += 1000)); // its 10 seconds pass at once
  const { code, stdout } = await execute(['sh', '-c', LEAVES]);
  assert.deepEqual([code, isLiving(Number(stdout)), ended], [3, true, []]);
  const file = join(root, 'away');
  const away = `setsid sh -c 'echo $$ > "$0.new"; mv "$0.new" "$0"; exec sleep 60' '${file}' > /dev/null 2>&1 &
    while [ ! -e '${file}' ]; do sleep 0.02; done; exit 4`;
  const result = await at(dev(), ['true'], ({ run: execute }) => execute(['sh', '-c', away]));
  const left = Number(readFileSync(file, 'utf8'));
  assert.deepEqual([result.code, isLiving(left), readdirSync(checkouts).length], [4, true, 1]);
  end();
  for (const pid of [Number(stdout), left]) process.kill(pid, 'SIGKILL');
});

test('a process that is inside what it stops does not stop itself', async (t) => {
  const { root } = setUp(t);
  const script = `import { spawn } from 'node:child_process';
    const { groupOf, stopGiven, stopGroup } = await import(${JSON.stringify(MODULE)});
    const beside = spawn('sleep', ['60'], { stdio: 'ignore' }); // in its group, and with its variable
    await stopGroup(groupOf(process.pid));
    await stopGiven('all', (one) => one === 'MINE=${root}');
    console.log(beside.pid);`;
  const running = spawn(process.execPath, ['--input-type=module', '-e', script], { detached: true, env: { ...process.env, MINE: root } });
  stopAtEnd(t, () => tryOr(() => process.kill(-running.pid, 'SIGKILL'), null));
  let out = '';
  running.stdout.on('data', (text) => (out += text));
  const code = await new Promise((resolve) => running.on('close', resolve));
  assert.equal(code, 0);
  assert.ok(!isLiving(Number(out)));
});

test('a group of a former boot, or whose living leader is not the recorded one, is left alive', async (t) => {
  assert.equal(await leftBehind(t, 'sleep 30', (leader) => ({ ...leader, boot_id: 'a former one' })), true);
  assert.equal(await leftBehind(t, ORPHANS, (leader) => ({ ...leader, boot_id: 'a former one' })), true);
  assert.equal(await leftBehind(t, 'sleep 30', (leader) => ({ ...leader, starttime: leader.starttime + 1 })), true);
});

test('a file is added by a commit on the expected trunk, in an index of its own', (t) => {
  const { repo, git, dev } = setUp(t);
  const [expected, index] = [dev(), readFileSync(join(repo, '.git', 'index'))];
  const message = 'Idea: x\n';
  const commit = jorch.addFile({ repo, expected, path: 'docs/ideas/x.md', text: 'x\r\ny', message });
  assert.equal(git('diff', '--name-status', expected, commit), 'A\tdocs/ideas/x.md');
  assert.equal(git('cat-file', 'blob', `${commit}:docs/ideas/x.md`), 'x\r\ny');
  assert.equal(git('rev-parse', `${commit}^`), expected);
  assert.equal(git('rev-parse', 'dev'), expected, 'nothing has moved yet');
  assert.deepEqual(readFileSync(join(repo, '.git', 'index')), index);
  assert.equal(git('status', '--porcelain'), '');
});
