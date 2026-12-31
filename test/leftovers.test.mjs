// `jorch leftovers` and the notice of the week, on repositories, a state folder and a temporary folder of each test: never the
// temporary folder of the machine, and no large file. The registry is seeded: what past sessions have left.
import { breakSubmodule, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync,
  writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv, tryOr } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { lastFriday, tellLeftovers } from '../src/leftovers.mjs';
import { killAtEnd, stopAtEnd } from './helpers/cleanup.mjs';
import { until } from './helpers/e2e.mjs';
import { approveAll, useFake } from './helpers/fake-harness.mjs';

const VERBS = readdirSync(new URL('../src/commands/', import.meta.url)).map((name) => name.replace('.mjs', ''));
const COMMAND = new RegExp(`\\bgit |\\bjorch (${VERBS.join('|')})\\b`);
const ESC = String.fromCharCode(27);

const at = (folder) => (...args) => execFileSync('git', ['-C', folder, ...args],
  { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();
function write(folder, name, content = name) {
  mkdirSync(join(folder, name, '..'), { recursive: true });
  writeFileSync(join(folder, name), content);
}
function commitIn(folder, name, subject, content = name) {
  write(folder, name, content);
  at(folder)('add', '-A', '-f', name);
  at(folder)('commit', '-q', '-m', subject);
  return at(folder)('rev-parse', '--short', 'HEAD');
}

function setUp(t, files = { '.gitignore': 'node_modules/\ndist/\nbuild/\n*.env\n' }) {
  const made = makeRepo(t, files);
  const root = realpathSync(made.root);
  const [repo, tmp] = [join(root, 'repo'), join(root, 'tmp')];
  mkdirSync(tmp);
  const registry = made.registry();
  const state = join(root, 'state');
  const sql = (text, ...values) => seed(registry, (tx) => tx.run(text, ...values));
  const addRepo = (path, label, rootCommit = null) =>
    sql('INSERT INTO repo (path, trunk, label, root) VALUES (?, ?, ?, ?)', path, 'dev', label, rootCommit);
  addRepo(repo, 'app', made.git('rev-list', '--max-parents=0', 'dev'));
  const world = {
    ...made, root, repo, tmp, state, registry, sql, addRepo,
    path: (address) => join(state, 'worktrees', address),
    own: (address) => join(tmp, `jorch-${registry.id}`, address),
    // A session with its row `worktree`, unless `tree` is null, and with its folder and branch, unless `made` is false.
    session(address, { type = 'run', status = 'closed', tree = 'removed', on = repo, make = true, holder = null } = {}) {
      sql('INSERT INTO session (address, name, repo, type, state, holder) VALUES (?, ?, ?, ?, ?, ?)',
        address, address, on, type, status, holder);
      if (tree === null) return null;
      const path = world.path(address);
      sql("INSERT INTO worktree (session, path, branch, base, state) VALUES (?, ?, ?, 'b', ?)", address, path, address, tree);
      if (make) at(on)('worktree', 'add', '-q', '-b', address, path, 'dev');
      return path;
    },
    temporary(address, content = 'x') {
      write(world.own(address), 'left', content);
      return world.own(address);
    },
    // The text of the command, which shows no command: names of files and commits apart, and none of those of these tests has one.
    async list(env = {}) {
      const { code, stdout, stderr } = await made.jorch(['leftovers'], { env: { TMPDIR: tmp, ...env } });
      assert.equal(code, 0, stderr);
      assert.equal(stderr, '');
      assert.doesNotMatch(stdout, COMMAND);
      return stdout.replace(/\n$/, '').replace(/\d+(\.\d)? [kMG]B\b/g, '<size>');
    },
  };
  return world;
}

// The lines under the one that begins with `start`, which is the only one.
function block(text, start) {
  const lines = text.split('\n');
  const found = lines.flatMap((line, index) => (line.startsWith(start) ? [index] : []));
  assert.equal(found.length, 1, `${start} in:\n${text}`);
  const end = lines.findIndex((line, index) => index > found[0] && !line.startsWith('  '));
  return lines.slice(found[0] + 1, end < 0 ? lines.length : end);
}

const END = 'As it is now. jorch removes none of it.';
const UNREAD = 'would be lost cannot be told: a folder or a file of it cannot be read';
// Root reads and enters everything.
const ROOT = process.getuid() === 0;
const AS_USER = { skip: ROOT && 'root ignores the permissions' };

// Takes every right on a path until the end of the test, before its folders are removed.
function close(t, path, mode = 0) {
  const before = lstatSync(path).mode;
  chmodSync(path, mode);
  const open = () => void tryOr(() => chmodSync(path, before));
  stopAtEnd(t, open);
  return open;
}

function identify(folder) {
  for (const [key, value] of [['user.name', 'test'], ['user.email', 'test'], ['commit.gpgsign', 'false']]) at(folder)('config', key, value);
}

test('D1: with nothing left, one line says so', async (t) => {
  const { list, session } = setUp(t);
  session('S1', { status: 'active', tree: null });
  assert.equal(await list(), 'nothing is left behind by the sessions');
});

test('D1, D2: each closed session that has left something, with what its removal would lose, and no other', async (t) => {
  const world = setUp(t);
  const { session, temporary, list, path, own, git, commit } = world;
  const orchestrator = temporary('S1');
  session('S1', { type: 'orchestrator', tree: null });
  session('S2');
  const same = commitIn(path('S2'), 'whale.md', 'Open with the whale');
  const only = commitIn(path('S2'), 'only.md', 'Only here');
  commit({ 'whale.md': 'whale.md' }, 'the whale, again');
  session('S3');
  write(path('S3'), `no${ESC}tes.md`);
  write(path('S3'), 'node_modules/a/index.js');
  write(path('S3'), 'dist/out.js');
  session('S4');
  temporary('S4');
  session('S5');
  rmSync(path('S5'), { recursive: true });
  session('S6');
  git('worktree', 'remove', path('S6'));
  session('S7', { status: 'reported', tree: 'owned' });
  write(path('S7'), 'open.md');
  temporary('S7');
  session('S8', { tree: 'removing' });
  write(path('S8'), 'kept.md');
  session('S9', { tree: 'removing' });
  rmSync(join(path('S9'), 'jorch.json')); // what the removal had deleted already
  session('S10', { tree: 'removing', holder: identity() });
  temporary('S10');
  session('S11');
  git('worktree', 'remove', path('S11'));
  git('branch', '-D', 'S11');
  session('S12', { tree: null });
  renameSync(temporary('S12'), `${own('S12')}.gone`);

  const left = (folder) => `temporary folder ${folder}, <size>: jorch removes it at the next closure or start, but for a link or a \
folder of another user, which stays`;
  const head = (address, where = `worktree ${path(address)}, <size>; `) => `${address} (app): ${where}branch ${address}`;
  assert.equal(await list(), [
    'left by closed sessions of jorch:',
    `S1 (app): ${left(orchestrator)}`,
    head('S2'),
    `  would be lost: 2 commits missing from dev: ${only} Only here, ${same} Open with the whale (the same change is on dev)`,
    head('S3'),
    '  would be lost: 1 file not committed: no\uFFFDtes.md; ignored files: dist/, node_modules/',
    head('S4'),
    '  nothing would be lost',
    `  ${left(own('S4'))}`,
    head('S5', `worktree ${path('S5')}, gone from the disk; `),
    '  nothing would be lost',
    head('S6', ''),
    '  nothing would be lost',
    head('S8'),
    '  its removal is not over; would be lost: 1 file not committed: kept.md',
    head('S9'),
    '  its removal is not over; nothing would be lost',
    `S12 (app): ${left(`${own('S12')}.gone`)}`,
    '',
    END,
  ].join('\n'));
});

test('D2: ignored files alone, and five names at most', async (t) => {
  const { session, path, list } = setUp(t);
  session('S2');
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) write(path('S2'), `${name}.env`);
  session('S3');
  for (const name of ['1', '2', '3', '4', '5', '6', '7']) commitIn(path('S3'), name, `commit ${name}`);
  const text = await list();
  assert.deepEqual(block(text, 'S2 '), ['  nothing would be lost but ignored files: a.env, b.env, c.env, d.env, e.env, and 2 more']);
  assert.match(block(text, 'S3 ')[0], /^ {2}would be lost: 7 commits missing from dev: \w+ commit 7, .* \w+ commit 3, and 2 more$/);
});

test('D2: a closed session that git alone still records is there', async (t) => {
  const { session, path, list, git } = setUp(t);
  session('S2');
  at(path('S2'))('checkout', '-q', '--detach');
  git('branch', '-D', 'S2');
  rmSync(path('S2'), { recursive: true });
  assert.match(await list(), new RegExp(`^S2 \\(app\\): worktree ${path('S2')}, gone from the disk\\n  nothing would be lost$`, 'm'));
});

test('D2: an operation under way is never nothing to lose: a rebase that holds the only copy of a change', async (t) => {
  const { session, path, list, commit } = setUp(t);
  session('S2');
  const here = at(path('S2'));
  commitIn(path('S2'), 'a.md', 'mine', 'mine');
  commit({ 'a.md': 'theirs' }, 'theirs');
  write(path('S2'), 'jorch.json', 'set aside by the rebase');
  assert.throws(() => here('rebase', '--autostash', 'dev'));
  here('checkout', '--theirs', 'a.md');
  here('add', 'a.md');
  assert.equal(here('status', '--porcelain', 'jorch.json'), '', 'the change is set aside, not shown');
  assert.match(block(await list(), 'S2 ')[0], /would be lost: .*a rebase is under way/);
  // Once the folder is gone, the git folder still says it.
  rmSync(path('S2'), { recursive: true });
  assert.match(block(await list(), 'S2 ')[0], /would be lost: .*a rebase is under way/);
});

test('D2: each operation that git leaves under way is named', async (t) => {
  const world = setUp(t);
  const cases = [['MERGE_HEAD', 'a merge'], ['MERGE_AUTOSTASH', 'a merge'], ['CHERRY_PICK_HEAD', 'a cherry-pick'],
    ['REVERT_HEAD', 'a revert'], ['BISECT_LOG', 'a bisect'], ['rebase-apply', 'a rebase'], ['rebase-merge', 'a rebase']];
  cases.forEach(([file], index) => {
    world.session(`S${index + 2}`);
    const folder = at(world.path(`S${index + 2}`))('rev-parse', '--absolute-git-dir');
    write(folder, file, at(world.repo)('rev-parse', 'dev'));
  });
  const text = await world.list();
  cases.forEach(([file, what], index) => {
    assert.deepEqual(block(text, `S${index + 2} `), [`  would be lost: ${what} is under way`], file);
  });
});

test('D2: another worktree below a folder that git ignores, a lock and a process that is there', async (t) => {
  const { session, path, list, git, root, addRepo, sql } = setUp(t);
  session('S2');
  const inner = join(path('S2'), 'build', 'inner');
  git('worktree', 'add', '-q', '--detach', inner, 'dev');
  git('worktree', 'lock', '--reason', `held${ESC} by me`, path('S2'));
  const child = spawn('sleep', ['60'], { cwd: join(path('S2'), 'build'), stdio: 'ignore' });
  stopAtEnd(t, () => void child.kill('SIGKILL'));
  session('S3');
  git('worktree', 'lock', path('S3'));
  const there = spawn('sleep', ['60'], { cwd: path('S3'), stdio: 'ignore' });
  stopAtEnd(t, () => void there.kill('SIGKILL'));
  // One of another known repository, and one that only a row of the registry says.
  const other = join(root, 'other');
  execFileSync('git', ['clone', '-q', '--branch', 'dev', join(root, 'repo'), other], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(other, 'bbb');
  session('S4');
  const theirs = join(path('S4'), 'build', 'theirs');
  at(other)('worktree', 'add', '-q', '--detach', theirs, 'dev');
  session('S5');
  session('S6', { status: 'active', tree: null });
  const recorded = join(path('S5'), 'build', 'recorded');
  mkdirSync(recorded, { recursive: true });
  sql("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S6', ?, 'S6', 'b', 'owned')", recorded);
  assert.deepEqual(block(await list(), 'S2 '), [
    `  would be lost: another worktree is below it: ${inner}; ignored files: build/`,
    '  locked: held\uFFFD by me',
    '  a process of yours has its present folder there',
  ]);
  const text = await list();
  assert.deepEqual(block(text, 'S3 '), ['  nothing would be lost', '  locked, without a reason',
    '  a process of yours has its present folder there']);
  assert.deepEqual(block(text, 'S4 '), [`  would be lost: another worktree is below it: ${theirs}; ignored files: build/`]);
  assert.deepEqual(block(text, 'S5 '), [`  would be lost: another worktree is below it: ${recorded}`]); // an empty folder
});

test('D2: the files, the commits and the ignored files of a submodule, and one that cannot be read', async (t) => {
  const { session, path, list, root } = setUp(t);
  const lib = join(root, 'lib');
  mkdirSync(lib);
  at(lib)('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'test'], ['user.email', 'test'], ['commit.gpgsign', 'false']]) at(lib)('config', key, value);
  commitIn(lib, '.gitignore', 'ignore', '*.env\n');
  session('S2');
  at(path('S2'))('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'lib');
  at(path('S2'))('commit', '-q', '-m', 'the submodule');
  const sub = join(path('S2'), 'lib');
  for (const [key, value] of [['user.name', 'test'], ['user.email', 'test'], ['commit.gpgsign', 'false']]) at(sub)('config', key, value);
  const made = commitIn(sub, 'new.md', 'In the submodule');
  write(sub, 'draft.md');
  write(sub, 'key.env');
  const [line] = block(await list(), 'S2 ');
  assert.match(line, /2 files not committed: lib, lib\/draft\.md; /);
  assert.ok(line.includes(`; 1 commit of submodules that no remote has: ${made} In the submodule, in lib; `), line);
  assert.ok(line.endsWith('; ignored files: lib/key.env'), line);
  session('S4');
  const inside = join(path('S4'), 'inner');
  mkdirSync(inside);
  at(inside)('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'test'], ['user.email', 'test'], ['commit.gpgsign', 'false']]) at(inside)('config', key, value);
  const own = commitIn(inside, 'i.md', 'Inside');
  at(path('S4'))('add', 'inner');
  at(path('S4'))('commit', '-q', '-m', 'a repository as a submodule');
  const [second] = block(await list(), 'S4 ');
  assert.ok(second.includes(`1 commit of submodules that no remote has: ${own} Inside, in inner`), second);
  session('S3');
  breakSubmodule(path('S3'));
  const [broken] = block(await list(), 'S3 ');
  assert.match(broken, /what else would be lost cannot be told: a submodule of it cannot be read$/);
  assert.match(broken, /1 commit missing from dev/);
});

test('D3: the other worktrees of a repository, with what is lost with each', async (t) => {
  const { session, path, list, git, repo, state } = setUp(t);
  session('S2', { status: 'active', tree: 'owned' });
  const other = (name) => join(realpathSync(repo), '..', name);
  git('worktree', 'add', '-q', '--detach', other('old'), 'dev');
  for (const name of ['a.txt', 'b.txt']) write(other('old'), name);
  const lost = commitIn(other('old'), 'c.md', 'Nowhere else');
  git('worktree', 'add', '-q', '-b', 'side', other('side'), 'dev');
  commitIn(other('side'), 's.md', 'stays with the branch');
  git('worktree', 'add', '-q', '--detach', other('held'), 'dev');
  commitIn(other('held'), 'h.md', 'held by a tag');
  at(other('held'))('tag', 'held');
  git('worktree', 'add', '-q', '--detach', other('sent'), 'dev');
  commitIn(other('sent'), 'p.md', 'held by a remote branch');
  git('update-ref', 'refs/remotes/origin/sent', at(other('sent'))('rev-parse', 'HEAD'));
  git('worktree', 'add', '-q', '--detach', other('kept'), 'side');
  git('worktree', 'add', '-q', '--detach', other('gone'), 'dev');
  rmSync(other('gone'), { recursive: true });
  git('worktree', 'add', '-q', '--detach', join(state, 'checkouts', 'aaa', 'tree'), 'dev');
  git('worktree', 'add', '-q', '--detach', '--lock', '--reason', 'initializing', other('making'), 'dev');
  const head = (name) => at(other(name))('rev-parse', 'HEAD').slice(0, 7);
  const dev = git('rev-parse', 'dev').slice(0, 7);
  const text = await list();
  const trees = text.split('\n').filter((line) => line.startsWith('app: worktree '));
  assert.deepEqual(trees.sort(), [
    `app: worktree ${other('gone')}, gone from the disk, at ${dev}, on no branch`,
    `app: worktree ${other('held')}, <size>, at ${head('held')}, on no branch`,
    `app: worktree ${other('kept')}, <size>, at ${head('kept')}, on no branch`,
    `app: worktree ${other('old')}, <size>, at ${head('old')}, on no branch`,
    `app: worktree ${other('sent')}, <size>, at ${head('sent')}, on no branch`,
    `app: worktree ${other('side')}, <size>, at ${head('side')}, on branch side`,
  ]);
  assert.deepEqual(block(text, `app: worktree ${other('old')},`), [
    `  would be lost: 2 files not committed: a.txt, b.txt; 1 commit on no branch, remote branch or tag: ${lost} Nowhere else`]);
  assert.ok(!text.includes('only here') && !text.includes('commits that are'), text);
  for (const name of ['side', 'held', 'gone', 'sent', 'kept']) {
    assert.deepEqual(block(text, `app: worktree ${other(name)},`), ['  nothing would be lost'], name);
  }
});

test('D3: the branches in three counts, those only here named, ten at most and the newest first; never the trunk or the main', async (t) => {
  const { list, git, commit, repo, session } = setUp(t);
  const branch = (name, when) => {
    const env = cleanEnv({ GIT_COMMITTER_DATE: `${1_700_000_000 + when * 86_400} +0000` });
    const tree = git('rev-parse', 'dev^{tree}');
    const made = execFileSync('git', ['-C', repo, 'commit-tree', tree, '-p', 'dev', '-m', name], { env, encoding: 'utf8' }).trim();
    git('branch', name, made);
    return made;
  };
  session('S2', { status: 'active', tree: 'owned', make: false });
  branch('S2', 50);
  git('branch', 'merged-a', 'dev');
  git('branch', 'master', 'dev');
  git('branch', 'trunk-of-origin', 'dev');
  git('update-ref', 'refs/remotes/origin/trunk-of-origin', 'dev');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk-of-origin');
  git('update-ref', 'refs/remotes/other/x', branch('pushed', 1));
  for (let index = 1; index <= 12; index++) branch(`feat/${index}`, index);
  commit({ 'x.md': 'x' }); // merged-a stays wholly on the trunk
  git('checkout', '-q', '-b', 'elsewhere', 'dev'); // the branch of the main checkout, which leaves `main` to its name
  const day = (index) => new Date((1_700_000_000 + index * 86_400) * 1000).toLocaleDateString('sv');
  const named = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((index) => `  only here: feat/${index}, 1 commit, last on ${day(index)}`);
  assert.equal(await list(), ['other worktrees and branches:',
    'app: 1 branch wholly on dev, 1 pushed but not on dev, 12 with commits that are only here', ...named, '  and 2 more only here',
    '', END].join('\n'));
});

test('D1: the temporary folder in families, the twelve largest first, without the folder of this registry', async (t) => {
  const { tmp, list, temporary } = setUp(t);
  const when = new Date(2026, 2, 10, 12);
  const put = (name, size) => {
    write(tmp, name, 'x'.repeat(size));
    utimesSync(join(tmp, name), when, when);
  };
  for (const name of ['jorch-test-Ab12cD', 'jorch-test-zz9abc', 'jorch-test-QqWwEe']) put(name, 40_000);
  put('tmp.Xy1234abcd', 200_000);
  put('my-folder', 5000); // not a random end
  put('my-things', 5000);
  put('claude-1000', 300_000);
  for (let index = 0; index < 10; index++) put(`big${index}`, 20_000 + index * 4096);
  temporary('S1', 'x'.repeat(900_000));
  symlinkSync('/nowhere', join(tmp, 'a-link'));
  const lines = (await list()).split('\n');
  assert.match(lines[0], new RegExp(`^temporary folder ${tmp}: <size> in 18 entries$`));
  assert.equal(lines.length, 16, lines.join('\n'));
  assert.equal(lines[1], '<size>  claude-1000, changed on 2026-03-10');
  assert.equal(lines[2], '<size>  tmp.Xy1234abcd, changed on 2026-03-10');
  assert.equal(lines[3], '<size>  jorch-test-*, 3 entries, changed on 2026-03-10');
  assert.equal(lines[4], '<size>  big9, changed on 2026-03-10');
  assert.equal(lines[13], '<size> in 4 other families');
});

test('D6: what cannot be read of a size or of the temporary folder is said, and the rest is printed', async (t) => {
  const { tmp, list, session, path, root } = setUp(t);
  session('S2');
  write(path('S2'), 'build/closed/x');
  write(path('S2'), 'build/out');
  write(tmp, 'entry/closed/x');
  for (const folder of [join(path('S2'), 'build', 'closed'), join(tmp, 'entry', 'closed')]) {
    chmodSync(folder, 0);
    stopAtEnd(t, () => chmodSync(folder, 0o700));
  }
  // Root reads the closed folders all the same: only what follows from them is left out.
  if (!ROOT) {
    const text = await list();
    assert.match(text, /^S2 \(app\): worktree \S+, at least <size>; branch S2$/m);
    assert.match(text, new RegExp(`^<size>  entry, changed on .*\\npart of ${tmp} cannot be read: its sizes are short$`, 'm'));
  }
  const bin = join(root, 'bin');
  write(bin, 'du', '#!/bin/sh\nkill -9 $$\n');
  chmodSync(join(bin, 'du'), 0o700);
  const without = await list({ PATH: `${bin}:${process.env.PATH}` });
  assert.match(without, /^S2 \(app\): worktree \S+, size unknown; branch S2$/m);
  if (!ROOT) assert.deepEqual(block(without, 'S2 '), [`  would be lost: ignored files: build/; what else ${UNREAD}`]);
  assert.match(without, new RegExp(`^temporary folder ${tmp} cannot be read$`, 'm'));
  const missing = await list({ TMPDIR: join(root, 'none') });
  assert.match(missing, new RegExp(`^temporary folder ${join(root, 'none')} cannot be read$`, 'm'));
});

// Every file of these folders with what it holds and when it was written, the folders of git included.
function snapshot(folder) {
  return readdirSync(folder, { recursive: true }).sort().flatMap((name) => {
    const stat = lstatSync(join(folder, name));
    if (name.includes('registry.db')) return [];
    const content = stat.isFile() ? createHash('sha256').update(readFileSync(join(folder, name))).digest('hex') : '';
    return [`${name} ${stat.isDirectory() ? '' : stat.mtimeMs} ${content}`];
  });
}

test('D5: the command writes nothing: no file, no ref, no index, no row of the registry', async (t) => {
  const { session, path, list, temporary, repo, state, tmp, registry, git, sql } = setUp(t);
  session('S1', { type: 'orchestrator', status: 'active', tree: null });
  sql('UPDATE session SET attempt = 1');
  sql("INSERT INTO lease (session) VALUES ('S1')");
  sql("INSERT INTO notice (recipient, kind, object, text) VALUES ('S1', 'answer', 'Q1', 'an item that waits')");
  session('S2', { tree: 'removing' });
  temporary('S2');
  session('S3', { make: false });
  git('branch', 'S3', 'dev');
  utimesSync(join(path('S2'), 'jorch.json'), new Date(0), new Date(0)); // git would write the index again
  at(path('S2'))('update-index', '--assume-unchanged', '.gitignore');
  commitIn(repo, 'on-main.md', 'in the main checkout');
  utimesSync(join(repo, 'on-main.md'), new Date(0), new Date(0));
  const take = () => [snapshot(repo), snapshot(state), snapshot(tmp), registry.dump()];
  const before = take();
  await list();
  await list({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }); // it hands over nothing: nobody would read it in what it shows
  assert.deepEqual(take(), before);
});

test('D6: a repository whose folder is gone takes one line, and the rest is listed', async (t) => {
  const { session, list, addRepo, root, path, sql, temporary, own } = setUp(t);
  const gone = join(root, 'gone');
  addRepo(gone, 'aaa');
  session('S2', { on: gone, make: false });
  session('S3', { on: gone, make: false });
  mkdirSync(path('S3'), { recursive: true });
  temporary('S3');
  session('S4');
  write(path('S4'), 'n.md');
  const other = join(root, 'plain');
  mkdirSync(other);
  addRepo(other, 'bbb');
  sql('INSERT INTO repo (path, trunk, label, root) VALUES (?, ?, ?, ?)', join(root, 'twin'), 'dev', 'ccc', '0'.repeat(40));
  execFileSync('git', ['clone', '-q', join(root, 'repo'), join(root, 'twin')], { env: cleanEnv(), stdio: 'pipe' });
  const broken = join(root, 'broken');
  execFileSync('git', ['clone', '-q', '--branch', 'dev', join(root, 'repo'), broken], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(broken, 'ddd');
  write(broken, '.git/packed-refs', 'no ref at all\n');
  // Root enters every folder: it has no repository of this kind.
  if (!ROOT) {
    write(root, 'closed/repo/x');
    addRepo(join(root, 'closed', 'repo'), 'eee');
    chmodSync(join(root, 'closed'), 0);
    stopAtEnd(t, () => chmodSync(join(root, 'closed'), 0o700));
  }
  const text = await list();
  assert.deepEqual(text.split('\n').filter((line) => /^(aaa|bbb|ccc|ddd|eee):/.test(line)), [
    `aaa: not read, its folder ${gone} is gone`,
    `bbb: not read, there is no repository in ${other}`,
    `ccc: not read, another repository stands in ${join(root, 'twin')}`,
    `ddd: not read, ${broken} cannot be read`,
    ...(ROOT ? [] : [`eee: not read, its folder ${join(root, 'closed', 'repo')} cannot be entered`]),
  ]);
  assert.ok(!text.includes('S2 '), text);
  assert.deepEqual(block(text, `S3 (aaa): worktree ${path('S3')}, <size>`), [
    '  what would be lost cannot be told: its repository cannot be read',
    `  temporary folder ${own('S3')}, <size>: jorch removes it at the next closure or start, but for a link or a folder of \
another user, which stays`]);
  assert.deepEqual(block(text, 'S4 '), ['  would be lost: 1 file not committed: n.md']);
});

test('D6: branches that cannot be walked take one line, and the rest is listed', async (t) => {
  const { list, repo, git, root, addRepo } = setUp(t);
  const cut = join(root, 'cut');
  execFileSync('git', ['clone', '-q', '--no-local', '--branch', 'dev', repo, cut], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(cut, 'aaa');
  lostHistory(cut);
  git('branch', 'merged', 'dev');
  assert.deepEqual((await list()).split('\n').slice(1, 3), ['aaa: its branches cannot be read', 'app: 1 branch wholly on dev']);
});

test('D6: a repository without its trunk says so', async (t) => {
  const { list, git } = setUp(t);
  git('branch', '-m', 'dev', 'other');
  assert.match(await list(), /^app: not read, there is no branch dev in /m);
});

test('D6: a removal cut once the `.git` file was gone: what is left cannot be read, and the file is not put back', async (t) => {
  const { session, path, list, root } = setUp(t);
  session('S2', { tree: 'removing' });
  const made = commitIn(path('S2'), 'a.md', 'work');
  rmSync(join(path('S2'), '.git'));
  // Even inside a repository, which would answer for this folder.
  at(root)('init', '-q');
  write(path('S2'), 'left.md');
  assert.deepEqual(block(await list(), 'S2 '), [`  its removal is not over; would be lost: 1 commit missing from dev: ${made} work; \
what else would be lost cannot be told: what is left in its folder cannot be read`]);
  assert.ok(!existsSync(join(path('S2'), '.git')));
});

test('D6: a folder that git passes over is never nothing to lose: untracked, tracked or of a submodule', AS_USER, async (t) => {
  const { session, path, list, root } = setUp(t);
  session('S2');
  write(path('S2'), 'data/x');
  close(t, join(path('S2'), 'data'));
  session('S3');
  commitIn(path('S3'), 'src/priv/kept', 'kept');
  write(path('S3'), 'src/priv/draft.md');
  close(t, join(path('S3'), 'src', 'priv'));
  const lib = join(root, 'lib');
  mkdirSync(lib);
  at(lib)('init', '-q', '-b', 'main');
  identify(lib);
  commitIn(lib, 'l.md', 'lib');
  session('S4');
  at(path('S4'))('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'lib');
  at(path('S4'))('commit', '-q', '-m', 'the submodule');
  write(path('S4'), 'lib/draft.md');
  close(t, join(path('S4'), 'lib'));
  // A file of rules that git says it cannot read: every folder is open, only git's own word says it.
  session('S5');
  write(path('S5'), 'sub/.gitignore', '*.tmp\n');
  close(t, join(path('S5'), 'sub', '.gitignore'));
  const text = await list();
  assert.deepEqual(block(text, 'S2 '), [`  what ${UNREAD}`]);
  assert.match(block(text, 'S3 ').join('\n'), /^ {2}would be lost: 1 commit missing from dev: \w+ kept; .*what else would be lost cannot be told: a folder or a file of it cannot be read$/);
  assert.match(block(text, 'S4 ').join('\n'), /what else would be lost cannot be told: a folder or a file of it cannot be read$/);
  assert.deepEqual(block(text, 'S5 '), ['  would be lost: 1 file not committed: sub/; what else would be lost cannot be told: \
not all of it could be read']);
});

test('D6: a worktree below a folder that cannot be entered is not gone, and not nothing to lose', AS_USER, async (t) => {
  const { session, path, list, git, root, state, own, temporary } = setUp(t);
  session('S2');
  write(path('S2'), 'draft.md');
  temporary('S2');
  const old = join(root, 'par', 'old');
  git('worktree', 'add', '-q', '--detach', old, 'dev');
  close(t, join(state, 'worktrees'));
  close(t, join(root, 'par'));
  close(t, join(own('S2'), '..'));
  const text = await list();
  assert.deepEqual(block(text, `S2 (app): worktree ${path('S2')}, cannot be entered; branch S2`), [
    '  what would be lost cannot be told: its folder cannot be entered',
    `  temporary folder ${own('S2')} cannot be entered`,
    `  temporary folder ${own('S2')}.gone cannot be entered`]);
  assert.deepEqual(block(text, `app: worktree ${old}, cannot be entered, at `),
    ['  what would be lost cannot be told: its folder cannot be entered']);
});

test('D2: a folder that is not this worktree any more is not looked at as it: another repository, or a clone', async (t) => {
  const { session, path, list, git, repo, root } = setUp(t);
  const there = (folder) => {
    identify(folder);
    commitIn(folder, 'z.md', 'Nowhere else');
  };
  const clone = (folder) => {
    execFileSync('git', ['clone', '-q', '--branch', 'dev', repo, folder], { env: cleanEnv(), stdio: 'pipe' });
    there(folder);
  };
  session('S2');
  rmSync(join(path('S2'), '.git'));
  at(path('S2'))('init', '-q');
  at(path('S2'))('add', '.');
  there(path('S2'));
  session('S3');
  git('worktree', 'remove', path('S3'));
  clone(path('S3'));
  const old = join(root, 'old');
  git('worktree', 'add', '-q', '--detach', old, 'dev');
  rmSync(old, { recursive: true });
  clone(old);
  // The git folder of another worktree of this repository is not this one's either.
  session('S4');
  git('worktree', 'add', '-q', '--detach', join(root, 'twin'), 'dev');
  writeFileSync(join(path('S4'), '.git'), readFileSync(join(root, 'twin', '.git')));
  const text = await list();
  const other = '  what would be lost cannot be told: another checkout stands in its folder';
  for (const start of ['S2 ', 'S3 ', 'S4 ', `app: worktree ${old},`]) assert.deepEqual(block(text, start), [other], start);
});

test('D2: the worktrees and the main checkout of a repository that cannot be read count below a worktree', async (t) => {
  const { session, path, list, root, repo, addRepo } = setUp(t);
  const clone = (folder) => {
    execFileSync('git', ['clone', '-q', repo, folder], { env: cleanEnv(), stdio: 'pipe' });
    return folder;
  };
  session('S2');
  const other = clone(join(root, 'oth')); // it has no branch `dev`
  addRepo(other, 'bbb');
  const theirs = join(path('S2'), 'build', 'theirs');
  at(other)('worktree', 'add', '-q', '--detach', theirs);
  session('S3');
  const main = clone(join(path('S3'), 'build', 'mainco'));
  addRepo(main, 'ccc');
  const text = await list();
  assert.match(text, /^bbb: not read, there is no branch dev /m);
  assert.deepEqual(block(text, 'S2 '), [`  would be lost: another worktree is below it: ${theirs}; ignored files: build/`]);
  assert.deepEqual(block(text, 'S3 '), [`  would be lost: another worktree is below it: ${main}; ignored files: build/`]);
});

test('D6: what a repository keeps and cannot be read is said, never passed over', AS_USER, async (t) => {
  const { session, path, list, git, repo, root } = setUp(t);
  const PART = 'app: not wholly read, part of what its repository keeps cannot be read: branches and worktrees may be missing here';
  session('S2');
  const old = join(root, 'old');
  git('worktree', 'add', '-q', '--detach', old, 'dev');
  git('branch', 'feat/one', 'dev');
  const check = async (what) => {
    const text = await list();
    assert.ok(text.split('\n').includes(PART), `${what}:\n${text}`);
    // Other looks may fail beside this one, and say so too.
    assert.match(block(text, 'S2 ').join('\n'), /^ {2}what would be lost cannot be told: .*part of what its repository keeps cannot be read/, what);
  };
  for (const [what, name] of [['a folder of refs', 'refs/heads/feat'], ['a ref', 'refs/heads/feat/one'],
    ['the folder of a worktree, which git then leaves out', 'worktrees/old/gitdir']]) {
    const open = close(t, join(repo, '.git', name));
    await check(what);
    open();
  }
  write(repo, '.git/refs/heads/broken', 'no commit\n'); // all can be read: git says that it passes one over
  await check('a broken ref');
});

test('D6: a repository that keeps what cannot be read is not said to have no repository, or no trunk', AS_USER, async (t) => {
  const { list, root, repo, addRepo, git } = setUp(t);
  const other = join(root, 'oth');
  execFileSync('git', ['clone', '-q', '--branch', 'dev', repo, other], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(other, 'bbb');
  close(t, join(other, '.git'));
  close(t, join(repo, '.git', 'refs', 'heads', 'dev'));
  git('branch', '--list');
  assert.deepEqual((await list()).split('\n').filter((line) => /^(app|bbb):/.test(line)),
    [`app: not read, ${repo} cannot be read`, `bbb: not read, ${other} cannot be read`]);
});

test('D2: a removal that was cut, whose holder is dead, is there', async (t) => {
  const { session, path, list } = setUp(t);
  session('S2', { tree: 'removing', holder: JSON.stringify({ ...JSON.parse(identity()), starttime: '1' }) });
  write(path('S2'), 'kept.md');
  assert.deepEqual(block(await list(), 'S2 '), ['  its removal is not over; would be lost: 1 file not committed: kept.md']);
});

// Options of node that run `code` before jorch does, for what no test can set on the machine.
function preload(root, code) {
  const file = join(root, `preload-${code.length}.mjs`);
  writeFileSync(file, code);
  return `--import=${file}`;
}

function fakeDu(root, script) {
  const bin = join(root, 'bin');
  write(bin, 'du', `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, 'du'), 0o700);
  return `${bin}:${process.env.PATH}`;
}

test('D1, D6: the temporary folder: your own entries, on one file system, one that goes away, and a `du` that hangs', async (t) => {
  const { tmp, list, root } = setUp(t);
  write(tmp, 'mine', 'x');
  const args = join(root, 'args');
  const gone = fakeDu(root, `echo "$@" > '${args}'\ncat > /dev/null\nprintf '5000\\t0\\t/x/kept\\0'
echo "du: cannot access 'gone': No such file or directory" >&2\nexit 1`);
  const text = await list({ PATH: gone });
  assert.equal(text, `temporary folder ${tmp}: <size> in 1 entry\n<size>  kept, changed on ${new Date(0).toLocaleDateString('sv')}\n\n${END}`);
  assert.ok(readFileSync(args, 'utf8').split(' ').includes('-x'));
  const other = preload(root, 'const own = process.getuid(); process.getuid = () => own + 1;');
  assert.equal(await list({ NODE_OPTIONS: other }), 'nothing is left behind by the sessions');
  // The limit of a minute, cut to a second: what is measured is that there is one, and that it ends a `du` that does not.
  const short = preload(root, `import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawnSync = child.spawnSync;
child.spawnSync = (command, args, options) => spawnSync(command, args,
  command === 'du' && options.timeout === 60_000 ? { ...options, timeout: 1000 } : options);
syncBuiltinESMExports();`);
  const hung = fakeDu(root, `cat > /dev/null\nsleep 8\nprintf '5000\\t0\\t/x/late\\0'`);
  assert.equal(await list({ PATH: hung, NODE_OPTIONS: short }), `temporary folder ${tmp} cannot be read\n\n${END}`);
});

test('D6: a temporary folder whose entries cannot be looked at is not empty', AS_USER, async (t) => {
  const { tmp, list } = setUp(t);
  write(tmp, 'entry', 'x');
  close(t, tmp, 0o600);
  assert.equal(await list(), `temporary folder ${tmp} cannot be read\n\n${END}`);
});

test('D5: the command takes no argument, and makes no registry where there is none', async (t) => {
  const { jorch, root } = setUp(t);
  assert.equal((await jorch(['leftovers', 'all'])).code, 2);
  const empty = join(root, 'empty');
  mkdirSync(empty, { mode: 0o700 });
  const { code, stderr } = await jorch(['leftovers'], { env: { JORCH_STATE_DIR: empty } });
  assert.notEqual(code, 0);
  assert.match(stderr, /there is no registry/);
  assert.deepEqual(readdirSync(empty), []);
});

// ---- The notice of the week ----

const FRIDAY = new Date(2026, 2, 13, 9).getTime(); // a Friday
const DAY = 86_400_000;

test('D7: the last Friday, by the calendar of this machine, also where the clock changes', (t) => {
  const zone = process.env.TZ;
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  process.env.TZ = 'Europe/Paris';
  const of = (...date) => lastFriday(new Date(...date).getTime());
  assert.equal(of(2026, 2, 12, 23, 59), '2026-03-06'); // a Thursday
  assert.equal(of(2026, 2, 13, 0, 0), '2026-03-13');
  assert.equal(of(2026, 2, 14), '2026-03-13');
  assert.equal(of(2026, 2, 16), '2026-03-13');
  assert.equal(of(2026, 2, 29, 0, 30), '2026-03-27'); // the Sunday whose night lost an hour
  assert.equal(of(2026, 9, 25, 23, 30), '2026-10-23'); // the one that has 25 hours
});

// The orchestrator S1, and a talk S9. `tools`: a `du` and a `git` first in PATH that note each call, `du` answering `bytes`.
function weekly(t) {
  const world = setUp(t);
  const { session, sql, tmp, root, registry } = world;
  session('S1', { type: 'orchestrator', status: 'active', tree: null });
  session('S9', { type: 'talk', status: 'active', tree: null });
  sql("INSERT INTO lease (session) VALUES ('S1')");
  write(tmp, 'one', 'x');
  const [bin, calls] = [join(root, 'bin'), join(root, 'calls')];
  const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  mkdirSync(bin);
  const tool = (name, script) => writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> '${calls}'\n${script}\n`, { mode: 0o700 });
  tool('git', `exec '${git}' "$@"`);
  const size = (bytes) => tool('du', `cat > /dev/null\nprintf '%s\\t0\\t/x\\0' ${bytes}`);
  size(0);
  const [path, temporary] = [process.env.PATH, process.env.TMPDIR];
  Object.assign(process.env, { PATH: `${bin}:${path}`, TMPDIR: tmp });
  t.after(() => Object.assign(process.env, { PATH: path, TMPDIR: temporary }));
  return {
    ...world,
    size,
    env: { PATH: `${bin}:${path}`, TMPDIR: tmp },
    called: () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []),
    forget: () => rmSync(calls, { force: true }),
    tell: (now, address = 'S1') => tellLeftovers(registry, { session: address }, now),
    notices: () => registry.all("SELECT recipient, object, handled, text FROM notice WHERE kind = 'leftovers' ORDER BY id").map((row) => ({ ...row })),
  };
}
const TEXT = `what the sessions leave behind is to be shown to the human, as each week
Next: jorch leftovers, then give its text to the human, unchanged. Ask nothing, remove nothing`;

test('D7: one notice for each week, from its Friday on, which closes the former one', (t) => {
  const { git, tell, notices, called, forget } = weekly(t);
  git('branch', 'merged', 'dev');
  const thursday = FRIDAY - DAY;
  assert.equal(tell(thursday), true); // a new registry: the one of the Friday before is due
  assert.deepEqual(notices(), [{ recipient: 'S0', object: '2026-03-06', handled: 0, text: TEXT }]);
  forget();
  assert.equal(tell(thursday), true);
  assert.deepEqual(called(), [], 'nothing is read while the week is not due');
  assert.equal(tell(FRIDAY), true);
  const second = [{ recipient: 'S0', object: '2026-03-06', handled: 1, text: TEXT },
    { recipient: 'S0', object: '2026-03-13', handled: 0, text: TEXT }];
  assert.deepEqual(notices(), second);
  forget();
  assert.equal(tell(FRIDAY + 3 * DAY), true); // the Monday of the same week
  assert.equal(tell(FRIDAY + 4 * DAY), true);
  assert.deepEqual([notices(), called()], [second, []]);
});

test('D7: a week that has been told, and closed, or a later one, is not told again', (t) => {
  const { git, tell, notices, sql } = weekly(t);
  git('branch', 'merged', 'dev');
  tell(FRIDAY);
  sql('UPDATE notice SET handled = 1');
  tell(FRIDAY + DAY);
  tell(FRIDAY - 7 * DAY); // a clock that has been set back
  assert.equal(notices().length, 1);
});

test('D7: only the session that holds the role looks', (t) => {
  const { git, tell, notices, called, forget, sql } = weekly(t);
  git('branch', 'merged', 'dev');
  forget();
  assert.equal(tell(FRIDAY, 'S9'), true);
  assert.deepEqual([notices(), called()], [[], []]);
  sql("INSERT INTO lease (session, state) VALUES ('S9', 'closed')"); // it has held the role
  assert.equal(tell(FRIDAY, 'S9'), true);
  assert.deepEqual([notices(), called()], [[], []]);
  sql("UPDATE lease SET state = 'handing-over' WHERE session = 'S1'");
  tell(FRIDAY);
  assert.equal(notices().length, 1);
});

test('D7: with nothing worth it, no notice and a later look: what is pushed, and under 1 GB, counts for nothing', (t) => {
  const { git, tell, notices, size, session, path } = weekly(t);
  const tree = git('rev-parse', 'dev^{tree}');
  git('update-ref', 'refs/remotes/o/pushed', git('commit-tree', tree, '-p', 'dev', '-m', 'p'));
  git('branch', 'pushed', 'refs/remotes/o/pushed');
  session('S2');
  git('worktree', 'remove', path('S2'));
  git('branch', '-D', 'S2');
  session('S3', { tree: 'removing', holder: identity() });
  size(999_999_999);
  assert.equal(tell(FRIDAY), false);
  assert.deepEqual(notices(), []);
  size(1_000_000_000);
  assert.equal(tell(FRIDAY), true);
  assert.equal(notices().length, 1);
});

test('D7: what is worth it, each alone, and the temporary folder is not read once something is found', async (t) => {
  const cases = {
    'the folder of a closed session': ({ session, temporary }) => (session('S2', { tree: null }), temporary('S2')),
    'the worktree of a closed session': ({ session }) => session('S2'),
    'a folder left by a closed session whose repository is gone': ({ session, path, addRepo, root }) => {
      addRepo(join(root, 'gone'), 'aaa');
      session('S2', { on: join(root, 'gone'), make: false });
      mkdirSync(path('S2'), { recursive: true });
    },
    'a worktree that git alone still records': ({ session, git, path }) => {
      session('S2');
      at(path('S2'))('checkout', '-q', '--detach');
      git('branch', '-D', 'S2');
      rmSync(path('S2'), { recursive: true });
    },
    'its branch alone': ({ session, git, path }) => (session('S2'), git('worktree', 'remove', path('S2'))),
    'another worktree': ({ git, root }) => git('worktree', 'add', '-q', '-b', 'side', join(root, 'side'), 'dev'),
    'a branch wholly on the trunk': ({ git }) => git('branch', 'merged', 'dev'),
    'a branch that is only here': ({ git }) => git('branch', 'only', git('commit-tree', git('rev-parse', 'dev^{tree}'), '-m', 'o')),
  };
  for (const [what, make] of Object.entries(cases)) {
    await t.test(what, (one) => {
      const world = weekly(one);
      make(world);
      world.forget();
      assert.equal(world.tell(FRIDAY), true);
      assert.equal(world.notices().length, 1);
      assert.ok(!world.called().includes('du'), 'the temporary folder has not been read');
    });
  }
});

// A repository whose branches can be listed, but not walked: the commit under the tip of one of them is lost.
function lostHistory(path) {
  const git = at(path);
  const tree = git('rev-parse', 'dev^{tree}');
  const lost = git('-c', 'user.name=t', '-c', 'user.email=t', 'commit-tree', tree, '-m', 'lost');
  git('branch', 'cut', git('-c', 'user.name=t', '-c', 'user.email=t', 'commit-tree', tree, '-p', lost, '-m', 'tip'));
  rmSync(join(path, '.git', 'objects', lost.slice(0, 2), lost.slice(2)));
}

test('D6, D7: a repository that cannot be read ends nothing: the look goes on with the next one', (t) => {
  const { git, tell, notices, addRepo, root, session } = weekly(t);
  addRepo(join(root, 'gone'), 'aaa');
  session('S2', { on: join(root, 'gone'), make: false });
  const broken = join(root, 'broken');
  execFileSync('git', ['clone', '-q', join(root, 'repo'), broken], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(broken, 'abb');
  at(broken)('branch', 'dev', 'origin/dev');
  write(broken, '.git/packed-refs', 'no ref at all\n');
  const cut = join(root, 'cut');
  execFileSync('git', ['clone', '-q', '--no-local', '--branch', 'dev', join(root, 'repo'), cut], { env: cleanEnv(), stdio: 'pipe' });
  addRepo(cut, 'abc');
  lostHistory(cut);
  git('branch', 'merged', 'dev');
  assert.equal(tell(FRIDAY), true);
  assert.equal(notices().length, 1);
});

test('D7: a failure ends nothing: it is looked at again later', (t) => {
  const { git, tell, notices, size, sql } = weekly(t);
  size('none'); // an answer that is no size
  assert.equal(tell(FRIDAY), false);
  git('branch', 'merged', 'dev');
  sql('ALTER TABLE worktree RENAME TO other');
  assert.equal(tell(FRIDAY), false);
  assert.deepEqual(notices(), []);
});

test('D7: a week that another one has told while this look was at work is not told twice', (t) => {
  const { tell, notices, size, registry } = weekly(t);
  const file = join(registry.dir, 'registry.db');
  const insert = `new (require('node:sqlite').DatabaseSync)(${JSON.stringify(file)}).exec("INSERT INTO notice \
(recipient, kind, object, text) VALUES ('S0', 'leftovers', '2026-03-13', 'told')")`;
  const script = join(registry.dir, 'tell.cjs');
  writeFileSync(script, insert);
  size(`2000000000; '${process.execPath}' '${script}'`);
  assert.equal(tell(FRIDAY), true);
  assert.deepEqual(notices().map(({ text }) => text), ['told']);
});

await approveAll();

// The wait of the orchestrator, with the fake harness.
function listening(t, world) {
  const fake = useFake(t, world.state);
  world.sql('UPDATE session SET process = ?, attempt = 1', identity());
  return killAtEnd(t, world.jorch(['wait', '--hook', '86400'],
    { env: { ...fake.env, ...world.env, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } }));
}

test('D7: the wait of the orchestrator gives the notice of the week', async (t) => {
  const world = weekly(t);
  world.git('branch', 'merged', 'dev');
  const { code, stderr } = await listening(t, world);
  assert.equal(code, 2, stderr);
  assert.ok(stderr.startsWith(`notice 1: leftovers ${lastFriday(Date.now())}\n${TEXT}\n`), stderr);
});

test('D7: a wait that finds nothing worth it looks again an hour later, not each second', async (t) => {
  const world = weekly(t);
  world.size(5);
  const waiting = listening(t, world);
  await until('the first look', () => world.called().includes('du'));
  await pause(3500);
  assert.equal(world.called().filter((name) => name === 'du').length, 1);
  assert.equal(waiting.child.exitCode, null);
});

test('D7: the wait looks again once an hour has passed, and not before', async (t) => {
  const world = weekly(t);
  world.size(5);
  const clock = join(world.root, 'later');
  writeFileSync(clock, '0');
  // The clock of the wait, moved forward by the minutes of a file. A timer reads it, so it never moves inside a look: `du` is noted
  // before the look is over, and the hour to the next one is counted from its end.
  world.env.NODE_OPTIONS = preload(world.root, `import { readFileSync } from 'node:fs';
const now = Date.now;
let later = 0;
setInterval(() => (later = Number(readFileSync(${JSON.stringify(clock)}, 'utf8')) * 60_000), 20).unref();
Date.now = () => now() + later;`);
  const looks = () => world.called().filter((name) => name === 'du').length;
  world.sql("DELETE FROM session WHERE address = 'S9'"); // an hour later, it would be an item of the wait
  listening(t, world);
  await until('the first look', () => looks() === 1);
  writeFileSync(clock, '59');
  await pause(2500);
  assert.equal(looks(), 1);
  writeFileSync(clock, '61');
  await until('the second look', () => looks() === 2);
});
