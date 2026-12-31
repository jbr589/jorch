// `jorch-mutate`: the mutations of a list are played in copies of the working tree, several at once, as one heavy work.
import './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { identity } from '../src/hold.mjs';
import { killAtEnd, stopAtEnd } from './helpers/cleanup.mjs';
import { ends, until } from './helpers/e2e.mjs';
import { commands, delays, isLiving, rows } from './helpers/heavy.mjs';
import { HOLDS_ONE, MUTATE, SUMMARY, cores, one, project, sh, writeAll } from './helpers/mutate.mjs';
import { run } from './helpers/repo.mjs';

const lines = (text) => text.trim().split('\n');
const verdicts = (text) => lines(text).filter((line) => /^(seen|not seen|not played): /.test(line));
const summary = (text) => SUMMARY.exec(text)?.slice(1);
// Waits while `root/hold` exists, though not for ever.
const HELD = (root) => `n=0; while [ -e '${root}/hold' ] && [ $n -lt 1500 ]; do sleep 0.02; n=$((n+1)); done`;

test('each mutation is seen, not seen or not played with its reason, and it ends with 0 only when all are seen', async (t) => {
  const made = project(t, { 'a.txt': '1 bbb\n' });
  const list = made.list([
    one('caught'),
    one('unnoticed', { old: 'bbb', new: 'ccc' }),
    one('absent', { old: 'zzz' }),
    one('twice', { old: 'b' }),
    one('overlapping', { old: 'bb' }),
    one('no file', { file: 'other.txt' }),
    one('a folder', { file: '.' }),
  ], sh('grep -q 1 a.txt || exit 4'));
  const { code, stdout, stderr } = await made.mutate([list, '--jobs', '1']);
  assert.deepEqual([verdicts(stdout), stderr], [[
    'seen: caught',
    'not seen: unnoticed',
    'not played: absent: the text is 0 times in a.txt, not exactly once',
    'not played: twice: the text is 3 times in a.txt, not exactly once',
    'not played: overlapping: the text is 2 times in a.txt, not exactly once',
    'not played: no file: other.txt cannot be read (ENOENT)',
    'not played: a folder: . is not a file',
  ], '']);
  assert.deepEqual([code, summary(stdout)], [1, ['7', '1', '1 seen, 1 not seen, 5 not played']]);
  const all = await made.mutate([made.list([one('caught'), one('again', { new: '3' })], HOLDS_ONE)]);
  assert.deepEqual([all.code, summary(all.stdout)[2]], [0, '2 seen, 0 not seen, 0 not played']);
  for (const [name, mutations] of [['unnoticed', [one('a', { old: 'bbb', new: 'c' })]], ['not played', [one('b', { old: 'z' })]]]) {
    assert.equal((await made.mutate([made.list(mutations, HOLDS_ONE)])).code, 1, name);
  }
});

test('a file that cannot be read is not played, with its reason', { skip: process.getuid() === 0 && 'root reads any file' }, async (t) => {
  const made = project(t, { 'a.txt': '1\n', 'closed.txt': '1\n' });
  // Closed just as it is read: a tree with a closed file cannot be copied, and what a run does to a copy does not last.
  const hook = join(made.root, 'closes.mjs');
  writeFileSync(hook, `import fs from 'node:fs/promises';
import { chmodSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.readFile;
fs.readFile = async (file, ...rest) => {
  if (String(file).endsWith('closed.txt')) chmodSync(file, 0);
  return real(file, ...rest);
};
syncBuiltinESMExports();
`);
  const list = made.list([one('closed', { file: 'closed.txt' })], HOLDS_ONE);
  const { code, stdout } = await made.mutate([list], { env: { NODE_OPTIONS: `--import=${hook}` } });
  assert.equal(code, 1);
  assert.match(verdicts(stdout).join('\n'), /^not played: closed: EACCES: [^\n]*closed\.txt'$/);
});

test('the command is node --test unless the list says otherwise, and the tests of each mutation follow it', async (t) => {
  const test = (expected) => `import { test } from 'node:test';
import assert from 'node:assert';
import { value } from './a.mjs';
test('value', () => assert.equal(value, ${expected}));
`;
  const made = project(t, { 'a.mjs': 'export const value = 1;\n', 'one.test.mjs': test(1), 'loose.test.mjs': test('value') });
  const list = made.list([
    one('the test of one', { file: 'a.mjs', tests: ['one.test.mjs'] }),
    one('the loose test', { file: 'a.mjs', tests: ['loose.test.mjs'] }),
  ]);
  const { stdout } = await made.mutate([list, '--jobs', '1']);
  assert.deepEqual(verdicts(stdout), ['seen: the test of one', 'not seen: the loose test']);
});

test('the new text is written as it is, in the place of the old one only, and each mutation starts from the file as it was', async (t) => {
  const made = project(t, { 'a.txt': 'é one\r\ntwo\n' });
  const script = sh(`od -An -c a.txt | tr -s ' \\n' ' ' >> '${made.root}/log'; echo >> '${made.root}/log'`);
  const list = made.list([
    one('dollar', { old: 'one', new: "$& $' $$" }),
    one('empty', { old: 'two', new: '' }),
  ], script);
  await made.mutate([list, '--jobs', '1']);
  const bytes = (text) => execFileSync('od', ['-An', '-c'], { input: text, encoding: 'utf8' }).replace(/[ \n]+/g, ' ');
  assert.deepEqual(made.log().map((line) => line.trim()), [
    'é one\r\ntwo\n', "é $& $' $$\r\ntwo\n", 'é one\r\n\n',
  ].map((text) => bytes(text).trim()));
});

test('the copy has what is not committed and what is ignored, without .git, and the tree of the caller is not changed', async (t) => {
  const made = project(t, { '.gitignore': 'lib/\n', 'a.txt': '1\n' });
  execFileSync('git', ['init', '-q'], { cwd: made.tree });
  execFileSync('git', ['add', '.'], { cwd: made.tree });
  // Ignored, not committed, a submodule, links of the two kinds, a pipe, a file and a folder that cannot be written in.
  writeAll(made.tree, { 'lib/value': '1\n', 'new.test': 'here\n', 'sub/.git': 'gitdir: x\n', 'sub/kept': '', 'ro/in': '1\n' });
  symlinkSync('lib/value', join(made.tree, 'near'));
  symlinkSync(join(made.tree, 'a.txt'), join(made.tree, 'far'));
  execFileSync('mkfifo', [join(made.tree, 'pipe')]);
  chmodSync(join(made.tree, 'ro/in'), 0o444);
  chmodSync(join(made.tree, 'ro'), 0o555);
  stopAtEnd(t, () => chmodSync(join(made.tree, 'ro'), 0o755));
  const script = `[ -e lib/value ] && [ -e new.test ] && [ -e sub/kept ] || exit 1
[ -e .git ] || [ -e sub/.git ] || [ -e pipe ] && exit 1
[ "$(readlink near)" = lib/value ] && [ "$(stat -c %a ro ro/in | tr '\\n' ' ')" = '555 444 ' ] || exit 1
grep -q 1 lib/value && grep -q 1 ro/in`;
  const list = made.list([
    one('ignored', { file: 'lib/value' }),
    one('through a near link', { file: 'near' }),
    one('read only', { file: 'ro/in' }),
    one('its mode is as it was', { file: 'ro/in', new: '11' }),
    one('a link back to the caller', { file: 'far' }),
    one('out of the tree', { file: '../../../list.json', old: 'command', new: 'x' }),
  ], sh(script));
  const { code, stdout, stderr } = await ends(made.mutate([list, '--jobs', '1']), 'the end, with a pipe in the tree');
  assert.deepEqual([verdicts(stdout), stderr], [[
    'seen: ignored',
    'seen: through a near link',
    'seen: read only',
    'not seen: its mode is as it was',
    'not played: a link back to the caller: far is not in the copy of the tree',
    'not played: out of the tree: ../../../list.json is not in the copy of the tree',
  ], '']);
  assert.equal(code, 1);
  assert.deepEqual(['lib/value', 'a.txt', 'ro/in'].map((name) => readFileSync(join(made.tree, name), 'utf8')), ['1\n', '1\n', '1\n']);
  assert.equal(readlinkSync(join(made.tree, 'far')), join(made.tree, 'a.txt'));
  assert.equal(statSync(join(made.tree, 'ro/in')).mode & 0o777, 0o444);
  assert.deepEqual(made.copies(), []);
});

test('the working tree is the folder that holds .git, and paths are from where the command is called', async (t) => {
  const made = project(t, { 'top.txt': '1\n', 'sub/a.txt': '1\n', 'sub/.keep': '' });
  mkdirSync(join(made.tree, '.git'));
  const list = made.list([one('below'), one('above', { file: '../top.txt' })], sh('grep -q 1 a.txt && grep -q 1 ../top.txt'));
  const { code, stdout } = await made.mutate([list, '--jobs', '1'], { cwd: join(made.tree, 'sub') });
  assert.deepEqual([code, verdicts(stdout)], [0, ['seen: below', 'seen: above']]);
});

test('the copies go in the temporary folder or where --where says, even in the tree, and each run has a temporary folder there', async (t) => {
  const made = project(t);
  const where = join(made.tree, 'where');
  mkdirSync(where);
  // Each run notes where it is, and leaves a file, and a folder that cannot be written in, in its temporary folder.
  const script = `echo "$PWD $TMPDIR $(ls "$TMPDIR" | wc -l) $(ls where | grep -c '^jm-')" >> '${made.root}/log'
mkdir "$TMPDIR/left"; touch "$TMPDIR/left/file"; chmod 500 "$TMPDIR/left"; grep -q 1 a.txt`;
  for (const [args, folder] of [[[], made.temporary], [['--where', where], where], [['--where', 'where'], where]]) {
    rmSync(join(made.root, 'log'), { force: true });
    const { code, stderr } = await made.mutate([made.list([one('a'), one('b')], sh(script)), '--jobs', '1', ...args]);
    assert.deepEqual([code, stderr], [0, '']);
    assert.equal(made.log().length, 3);
    for (const line of made.log()) {
      const [cwd, temporary, left, copiesInCopy] = line.split(' ');
      assert.match(cwd, new RegExp(`^${folder}/jm-[0-9a-z]+-[0-9a-z]+-\\w{6}/0-copy$`));
      assert.equal(temporary, cwd.replace(/-copy$/, ''));
      // Short: a Unix socket of the tests takes 107 characters at most.
      assert.ok(temporary.length - folder.length <= 26, temporary);
      assert.deepEqual([left, copiesInCopy], ['0', '0'], 'nothing left by the run before, and no copy in a copy');
    }
    assert.deepEqual(made.copies(folder), []);
  }
});

test('the tests are told in PWD the folder of their copy', async (t) => {
  const made = project(t);
  const script = 'process.exit(process.env.PWD === process.cwd() ? 0 : 1)';
  const { stdout } = await made.mutate([made.list([one('a')], ['node', '-e', script])]);
  assert.deepEqual(verdicts(stdout), ['not seen: a']);
});

test('each writing of the file has a second of its own, so that a cache by date takes no content for another', async (t) => {
  const made = project(t);
  const list = made.list([one('a'), one('b', { new: '3' }), one('c', { new: '4' })], sh(`stat -c %Y a.txt >> '${made.root}/log'; true`));
  await made.mutate([list, '--jobs', '1']);
  const [, first, second, third] = made.log().map(Number);
  assert.ok(second > first + 1 && third > second + 1, `the writing back has one between them: ${made.log()}`);
});

// Builds `a.out` from `a.src` when it is newer, as make does, and is red unless it has "one".
const BUILD = `import { readFileSync, statSync, writeFileSync } from 'node:fs';
const date = (file) => statSync(file, { bigint: true }).mtimeNs;
if (date('a.src') > date('a.out')) writeFileSync('a.out', readFileSync('a.src'));
process.exit(readFileSync('a.out', 'utf8').includes('one') ? 0 : 1);
`;

test('a mutated file is newer than what the tree had built, so a build by date builds it again', async (t) => {
  const made = project(t, { 'build.mjs': BUILD, 'a.src': 'one\n', 'a.out': 'one\n' });
  // The clock stands still, and the tree was built in that very second: only a date after it is newer. A second ahead of the real
  // one, so that a file left with the date of its writing is older too.
  const second = Math.floor(Date.now() / 1000) + 1000;
  utimesSync(join(made.tree, 'a.src'), second - 10, second - 10);
  utimesSync(join(made.tree, 'a.out'), second + 0.5, second + 0.5);
  const clock = join(made.root, 'clock.mjs');
  writeFileSync(clock, `Date.now = () => ${second * 1000 + 900};\n`);
  const list = made.list([one('broken', { file: 'a.src', old: 'one', new: 'two' })], ['node', 'build.mjs']);
  const { stdout } = await made.mutate([list, '--jobs', '1'], { env: { NODE_OPTIONS: `--import=${clock}` } });
  assert.deepEqual(verdicts(stdout), ['seen: broken']);
});

// A repository with a line that is not committed, and an ignored folder `tmp` for the copies.
function repository(t) {
  const made = project(t, { '.gitignore': 'tmp/\n', 'a.txt': '1\n', 'tmp/.keep': '' });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b', ...args], { cwd: made.tree });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'a');
  writeFileSync(join(made.tree, 'a.txt'), '1\nnot committed\n');
  return made;
}

// Notes that the tests have run, then does what would lose the line, with a git that inherits nothing.
const RESETS = (root) => sh(`echo tests >> '${root}/log'; env -i PATH="$PATH" git reset -q --hard; grep -q 1 a.txt`);
const kept = (made) => assert.equal(readFileSync(join(made.tree, 'a.txt'), 'utf8'), '1\nnot committed\n');

test('a folder for the copies that is in a repository, once links are resolved, is refused before anything is copied', async (t) => {
  const made = repository(t);
  const deep = join(made.tree, 'tmp', 'deep');
  // A worktree has a file `.git`.
  const worktree = join(made.root, 'worktree');
  writeAll(worktree, { '.git': 'gitdir: x\n', 'tmp/.keep': '' });
  mkdirSync(deep);
  symlinkSync(deep, join(made.root, 'link'));
  const list = made.list([one('a')], RESETS(made.root));
  for (const [args, env, where, repo] of [
    [['--where', made.tree], {}, made.tree, made.tree],
    [['--where', 'tmp/deep'], {}, deep, made.tree],
    [['--where', join(made.root, 'link')], {}, join(made.root, 'link'), made.tree],
    [['--where', join(worktree, 'tmp')], {}, join(worktree, 'tmp'), worktree],
    [[], { TMPDIR: join(made.tree, 'tmp') }, join(made.tree, 'tmp'), made.tree],
  ]) {
    const { code, stdout, stderr } = await made.mutate([list, ...args], { env });
    assert.equal(lines(stderr)[0], `jorch-mutate: ${where}, the folder of the copies, is in the git repository ${repo}: git in a copy \
could change it. Name a folder outside any repository with --where`);
    assert.deepEqual([code, stdout, made.log(), made.copies(where), rows(made.state)], [2, '', [], [], []], where);
    kept(made);
  }
  const { code, stdout } = await made.mutate([list]);
  assert.deepEqual([code, verdicts(stdout), made.log()], [0, ['seen: a'], ['tests', 'tests']], stdout);
  kept(made);
});

test('the variables of git that lead to the repository of the caller, as in a hook, are not passed to the tests', async (t) => {
  const made = repository(t);
  const git = join(made.tree, '.git');
  const env = {
    GIT_DIR: git, GIT_WORK_TREE: made.tree, GIT_INDEX_FILE: join(git, 'index'), GIT_COMMON_DIR: git,
    GIT_OBJECT_DIRECTORY: join(git, 'objects'), GIT_SHALLOW_FILE: join(git, 'shallow'), GIT_CONFIG: join(git, 'config'),
  };
  const names = Object.keys(env);
  const script = `${names.map((name) => `echo "${name}=\${${name}-unset}" >> '${made.root}/log'`).join('; ')}
git reset -q --hard; grep -q 1 a.txt`;
  const { code, stdout } = await made.mutate([made.list([one('a')], sh(script))], { env });
  const unset = names.map((name) => `${name}=unset`);
  assert.deepEqual([code, verdicts(stdout), made.log()], [0, ['seen: a'], [...unset, ...unset]], stdout);
  kept(made);
});

test('each set of tests is played without any change as many times at once as its mutations will be, each in its copy', async (t) => {
  const made = project(t);
  // Unchanged, each run notes its set and its copy, then waits: those at work at once are counted while they do.
  const script = `grep -q 1 a.txt || exit 1; echo "$1 $(basename "$PWD")" >> '${made.root}/log'
n=0; while [ -e '${made.root}/hold-'$1 ] && [ $n -lt 1500 ]; do sleep 0.02; n=$((n+1)); done`;
  const of = (name, count) => Array.from({ length: count }, (_, index) => one(`${name}${index}`, { tests: [name] }));
  for (const name of ['many', 'two']) writeFileSync(join(made.root, `hold-${name}`), '');
  const list = made.list([...of('two', 2), ...of('lone', 1), ...of('many', 5)], sh(script));
  const running = made.mutate([list, '--jobs', '4'], { env: cores(t, 20) });
  const seen = () => made.log().slice().sort();
  await until('the two at once', () => made.log().length === 3);
  assert.deepEqual(seen(), ['lone 0-copy', 'two 0-copy', 'two 1-copy']);
  rmSync(join(made.root, 'hold-two'));
  await until('the four at once', () => made.log().length === 7);
  assert.deepEqual(seen().slice(1, 5), ['many 0-copy', 'many 1-copy', 'many 2-copy', 'many 3-copy']);
  rmSync(join(made.root, 'hold-many'));
  assert.equal((await running).code, 0);
  assert.equal(made.log().length, 7);
});

test('tests that do not bear being played at once are said so, and nothing is mutated; --jobs 1 plays them alone', async (t) => {
  const made = project(t);
  // A run that finds another one at work fails, as on a port that is taken. It waits to see one.
  const script = `echo "$*" >> '${made.root}/log'
if ! mkdir '${made.root}/port' 2>/dev/null; then touch '${made.root}/clash'; echo "the port is taken"; exit 4; fi
n=0; while [ -e '${made.root}/meet' ] && [ ! -e '${made.root}/clash' ] && [ $n -lt 1500 ]; do sleep 0.02; n=$((n+1)); done
rmdir '${made.root}/port'; grep -q 1 a.txt`;
  const harmless = (name) => one(name, { new: '11', tests: ['x', 'y'] });
  const list = made.list([harmless('a'), harmless('b')], sh(script));
  writeFileSync(join(made.root, 'meet'), '');
  const { code, stdout } = await made.mutate([list, '--jobs', '2'], { env: cores(t, 20) });
  const said = lines(stdout);
  // The command is written on the four lines of its script.
  assert.deepEqual([code, said[0], said[1], said.at(-2)], [
    1,
    'the tests fail when played 2 times at once, so nothing is mutated: x, y',
    'they may not bear being played at once: --jobs 1 plays them alone',
    'the port is taken',
  ]);
  assert.match(said.at(-3), / sh x y: exit code 4$/);
  assert.match(said[2], /^"command" and "tests": sh -c /);
  assert.equal(said.length, 8);
  // Twice at once, and once alone to tell it from a test that fails; no test is played by itself.
  assert.deepEqual([made.log(), made.copies()], [['x y', 'x y', 'x y'], []]);
  rmSync(join(made.root, 'meet'));
  const alone = await made.mutate([list, '--jobs', '1']);
  assert.deepEqual(verdicts(alone.stdout), ['not seen: a', 'not seen: b']);
});

test('tests that fail at once and alone are said to fail without any change, as they fail alone', async (t) => {
  const made = project(t);
  // The first two runs, which are at once, end with code 4, the next ones with code 5.
  const script = `echo x >> '${made.root}/log'; if [ $(wc -l < '${made.root}/log') -gt 2 ]; then code=5; else code=4; fi
for one in "$@"; do [ $one != red ] || exit $code; done`;
  const tests = { tests: ['green', 'red'] };
  const { code, stdout } = await made.mutate([made.list([one('a', tests), one('b', tests)], sh(script)), '--jobs', '2'], { env: cores(t, 20) });
  const said = lines(stdout);
  assert.deepEqual([code, said[0]], [1, 'the tests fail without any change, so nothing is mutated: red']);
  assert.match(said.at(-2), / sh green red: exit code 5$/);
  assert.ok(!stdout.includes('at once'), stdout);
});

test('the tests are first played without any change: when one fails, nothing is mutated, and it is said which', async (t) => {
  const made = project(t);
  const script = `echo "$*" >> '${made.root}/log'; for one in "$@"; do [ $one != red ] || { echo "why $one is red"; exit 4; }; done`;
  const failed = async (mutations) => {
    rmSync(join(made.root, 'log'), { force: true });
    const { code, stdout } = await made.mutate([made.list(mutations, sh(script)), '--jobs', '1']);
    assert.equal(code, 1);
    assert.deepEqual(verdicts(stdout), []);
    assert.equal(summary(stdout), undefined);
    assert.deepEqual(made.copies(), []);
    return lines(stdout);
  };
  const long = await made.mutate([made.list([one('a')], sh('echo $((40+2))first; yes line | head -n 2000; echo last; exit 1'))]);
  assert.deepEqual([long.stdout.includes('42first'), long.stdout.includes('line\nlast\n'), long.stdout.length < 4600], [false, true, true]);
  const alone = await failed([one('a', { tests: ['green'] }), one('b', { tests: ['red'] })]);
  assert.deepEqual([alone[0], alone[2], alone[3]], [
    'the tests fail without any change, so nothing is mutated: red',
    'why red is red',
    `the copies are in ${made.temporary}: for tests that refuse to run there, name another folder, outside any repository, with --where`,
  ]);
  assert.match(alone[1], /^"command" and "tests": sh -c '.*' sh red: exit code 4$/s);
  assert.deepEqual(made.log(), ['green', 'red']);
  const [among] = await failed([one('a', { tests: ['green', 'red', 'other'] })]);
  assert.equal(among, 'the tests fail without any change, so nothing is mutated: red');
  const together = await made.mutate([made.list([one('a', { tests: ['x', 'y'] })], sh('[ $# -lt 2 ]'))]);
  assert.equal(lines(together.stdout)[0], 'the tests fail without any change, so nothing is mutated: x, y, which fail only together');
  const none = await made.mutate([made.list([one('a')], ['no-such-command'])]);
  assert.deepEqual(lines(none.stdout).slice(0, 2), [
    'the tests fail without any change, so nothing is mutated: the command of the list',
    '"command" and "tests": no-such-command: the tests cannot start: spawn no-such-command ENOENT',
  ]);
});

test('one at a time, each set of tests is played once without any change, however many mutations have it', async (t) => {
  const made = project(t);
  const tests = (name) => ({ tests: [name] });
  const list = made.list([one('a', tests('x')), one('b', tests('x')), one('c', tests('y'))], sh(`echo "$1 $(cat a.txt)" >> '${made.root}/log'`));
  await made.mutate([list, '--jobs', '1']);
  assert.deepEqual(made.log(), ['x 1', 'y 1', 'x 2', 'x 2', 'y 2']);
});

test('tests over their time limit, 15 minutes unless told, are stopped with all that they have started', async (t) => {
  const made = project(t);
  // Mutated, the tests leave a process, and wait for ever.
  const script = `grep -q 1 a.txt && exit 0; sleep 1000 & echo "$$ $!" >> '${made.root}/log'; wait`;
  const slow = delays(made.root);
  const running = made.mutate([made.list([one('hangs')], sh(script))], { env: slow.env });
  // The limit of a run is set once its tests are started: they may write before.
  const limits = () => slow.asked().filter((delay) => delay > 60_000 && delay !== 3_600_000);
  const asTold = () => slow.asked().filter((delay) => delay === 12_500);
  await until('the mutated tests at work, their limit set', () => made.log().length === 1 && limits().length === 2);
  // Once without any change, once mutated.
  assert.deepEqual(limits(), [900_000, 900_000]);
  slow.pass(900_000);
  const { code, stdout } = await running;
  assert.deepEqual([code, verdicts(stdout)], [1, ['not played: hangs: the tests went over their time limit of 900 seconds']]);
  for (const pid of made.log()[0].split(' ')) assert.ok(!isLiving(pid), pid);

  // A limit that is told. It passes when the test says so, not by the clock: the unchanged tests may be slow.
  rmSync(join(made.root, 'log'));
  rmSync(join(made.root, 'delays'));
  const told = made.mutate([made.list([one('hangs')], sh(script)), '--timeout', '12.5'], { env: slow.env });
  await until('the mutated tests at work, their limit set', () => made.log().length === 1 && asTold().length === 2);
  assert.deepEqual(limits(), []);
  slow.pass(12_500);
  assert.deepEqual(verdicts((await told).stdout), ['not played: hangs: the tests went over their time limit of 12.5 seconds']);
  // These never end: the limit is over however slow the machine is.
  const before = await made.mutate([made.list([one('a')], sh('sleep 1000')), '--timeout', '0.3']);
  assert.equal(lines(before.stdout)[1], '"command" and "tests": sh -c \'sleep 1000\' sh: the tests went over their time limit of 0.3 seconds');
});

test('tests that are killed tell nothing of the change, and what the tests leave is stopped after each run', async (t) => {
  const made = project(t);
  // Each run first sees that the process left by the one before is gone.
  const script = `last=$(tail -n 1 '${made.root}/log' 2>/dev/null)
if [ -n "$last" ]; then s=$(cut -d' ' -f3 /proc/$last/stat 2>/dev/null); [ -z "$s" ] || [ $s = Z ] || exit 9; fi
sleep 1000 & echo "$!" >> '${made.root}/log'
grep -q 1 a.txt && exit 0; grep -q 2 a.txt && kill -KILL $$; grep -q 3 a.txt && exit 137; exit 1`;
  const list = made.list([one('by a signal'), one('by the shell', { new: '3' }), one('red', { new: '4' })], sh(script));
  const { stdout } = await made.mutate([list, '--jobs', '1']);
  assert.deepEqual(verdicts(stdout), [
    'not played: by a signal: the tests were killed (SIGKILL)',
    'not played: by the shell: the tests were killed (exit code 137)',
    'seen: red',
  ]);
  assert.equal(made.log().length, 4);
  for (const pid of made.log()) assert.ok(!isLiving(pid), pid);
});

test('each verdict is printed as it comes', async (t) => {
  const made = project(t);
  writeFileSync(join(made.root, 'hold'), '');
  const list = made.list([one('quick'), one('slow', { new: '3' })], sh(`grep -q 3 a.txt && { ${HELD(made.root)}; }; grep -q 1 a.txt`));
  const running = made.mutate([list, '--jobs', '1']);
  await until('the first verdict', () => running.shown === 'seen: quick\n');
  rmSync(join(made.root, 'hold'));
  assert.equal((await running).code, 0);
});

test('4 at once unless told, never more than half of the cores', async (t) => {
  const made = project(t);
  const mutations = Array.from({ length: 12 }, (_, index) => one(`m${index}`));
  // Mutated, the tests wait: those at work at once are counted while they do.
  const list = made.list(mutations, sh(`grep -q 1 a.txt && exit 0; echo x >> '${made.root}/log'; ${HELD(made.root)}; exit 1`));
  for (const [count, args, expected] of [
    [20, [], 4], [20, ['--jobs', '2'], 2], [20, ['--jobs', '7'], 7], [6, [], 3], [8, ['--jobs', '10'], 4], [9, ['--jobs', '10'], 4],
    [1, [], 1],
  ]) {
    rmSync(join(made.root, 'log'), { force: true });
    writeFileSync(join(made.root, 'hold'), '');
    const running = made.mutate([list, ...args], { env: cores(t, count) });
    await until(`${expected} at work, ${count} cores ${args}`, () => made.log().length >= expected).catch((error) => {
      throw new Error(`${error.message}: ${made.log().length} ${running.shown} ${running.said}`);
    });
    const folders = readdirSync(join(made.temporary, made.copies()[0])).filter((name) => name.endsWith('-copy'));
    assert.equal(folders.length, expected, `${count} cores ${args}`);
    assert.equal(made.log().length, expected, `${count} cores ${args}`);
    rmSync(join(made.root, 'hold'));
    const { stdout } = await running;
    assert.deepEqual(summary(stdout), ['12', String(expected), '12 seen, 0 not seen, 0 not played']);
  }
});

test('no more copies than mutations', async (t) => {
  const made = project(t);
  const { stdout } = await made.mutate([made.list([one('a'), one('b')], HOLDS_ONE)], { env: cores(t, 20) });
  assert.equal(summary(stdout)[1], '2');
});

// The tests of a mutation wait, with a process that they have left: the folder `root/log` then has the two.
const WAITS = (root) => sh(`grep -q 1 a.txt && exit 0; sleep 1000 & echo "$$ $!" >> '${root}/log'; wait`);

test('stopped by a signal, the tests are stopped, the copies removed, and the tree is as it was', async (t) => {
  const made = project(t);
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    rmSync(join(made.root, 'log'), { force: true });
    const running = made.mutate([made.list([one('a'), one('b')], WAITS(made.root)), '--jobs', '1']);
    await until('the tests at work', () => made.log().length === 1);
    assert.equal(made.copies().length, 1);
    running.child.kill(signal);
    const end = await ends(running, `the end after ${signal}`);
    assert.deepEqual([end.code, end.stdout, end.stderr], [code, '', `jorch-mutate: stopped by ${signal}: the mutations without a verdict above are not played\n`]);
    assert.deepEqual([made.copies(), made.log().length, rows(made.state)], [[], 1, []]);
    for (const pid of made.log()[0].split(' ')) assert.ok(!isLiving(pid), pid);
    assert.equal(readFileSync(join(made.tree, 'a.txt'), 'utf8'), '1\n');
  }
});

test('stopped while the tests are first played, nothing is said to fail', async (t) => {
  const made = project(t);
  // The last one plays them twice at once.
  for (const [tests, uses] of [[['x'], 1], [['x', 'y'], 1], [['x'], 2]]) {
    rmSync(join(made.root, 'log'), { force: true });
    const mutations = Array.from({ length: uses }, (_, index) => one(`m${index}`, { tests }));
    const running = made.mutate([made.list(mutations, sh(`echo x >> '${made.root}/log'; sleep 1000`))], { env: cores(t, 20) });
    await until('the tests at work', () => made.log().length === uses);
    running.child.kill('SIGTERM');
    const { code, stdout } = await ends(running, 'the end');
    assert.deepEqual([code, stdout, made.copies(), made.log().length], [143, '', [], uses]);
  }
});

test('killed, the tree is as it was, and the next call removes the copies of the dead, and those only', async (t) => {
  const made = project(t);
  const where = join(made.root, 'where');
  mkdirSync(where);
  const killed = async (args) => {
    rmSync(join(made.root, 'log'), { force: true });
    const running = made.mutate([made.list([one('a')], WAITS(made.root)), ...args]);
    await until('the tests at work', () => made.log().length === 1);
    running.child.kill('SIGKILL');
    await running.catch(() => {});
    await until('its end', () => running.child.signalCode !== null);
    for (const pid of made.log()[0].split(' ')) process.kill(Number(pid), 'SIGKILL'); // as `jorch-heavy` and the next heavy work do
  };
  await killed([]);
  assert.equal(made.copies().length, 1);
  await killed(['--where', where]); // it sweeps the temporary folder too
  assert.deepEqual([made.copies().length, made.copies(where).length], [0, 1]);
  assert.equal(readFileSync(join(made.tree, 'a.txt'), 'utf8'), '1\n');

  const { starttime } = JSON.parse(identity());
  const named = (pid, start) => `jm-${pid.toString(36)}-${start.toString(36)}-abc123`;
  const living = named(process.pid, starttime);
  const others = [living, 'jm-mine', 'other'];
  // A number that another process has now, and one that none has.
  const dead = [named(process.pid, starttime + 1), named(2 ** 30, starttime)];
  for (const name of [...others, ...dead]) writeAll(join(made.temporary, name), { file: '' });
  writeAll(join(where, dead[0]), { file: '' });
  symlinkSync(made.tree, join(made.temporary, named(1, 1)));
  const { code } = await made.mutate([made.list([one('a')], HOLDS_ONE), '--where', where]);
  assert.equal(code, 0);
  assert.deepEqual(readdirSync(made.temporary).sort(), [...others, named(1, 1)].sort());
  assert.deepEqual(readdirSync(where), []);
  assert.ok(existsSync(join(made.tree, 'a.txt')));
});

test('the copies of a process that cannot be read stay, and those of a dead one go', async (t) => {
  const made = project(t);
  const [unreadable, dead] = [2 ** 30, 2 ** 30 + 1].map((pid) => `jm-${pid.toString(36)}-1-abc123`);
  for (const name of [unreadable, dead]) writeAll(join(made.temporary, name), { file: '' });
  const hidden = join(made.root, 'hidden.mjs');
  writeFileSync(hidden, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const read = fs.readFileSync;
fs.readFileSync = (file, ...rest) => {
  if (file === '/proc/${2 ** 30}/stat') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
  return read(file, ...rest);
};
syncBuiltinESMExports();
`);
  const { code } = await made.mutate([made.list([one('a')], HOLDS_ONE)], { env: { NODE_OPTIONS: `--import=${hidden}` } });
  assert.deepEqual([code, made.copies()], [0, [unreadable]]);
});

test('a copy keeps the dates of the files', async (t) => {
  // Not empty: the copy of an empty file has its date by itself.
  const made = project(t, { 'a.txt': '1\n', 'old.txt': 'x', 'new.txt': 'x' });
  utimesSync(join(made.tree, 'old.txt'), 1_000_000_000, 1_000_000_000);
  utimesSync(join(made.tree, 'new.txt'), 1_500_000_000, 1_500_000_000);
  await made.mutate([made.list([one('a')], sh(`stat -c %Y old.txt new.txt >> '${made.root}/log'`)), '--jobs', '1']);
  assert.deepEqual(made.log(), ['1000000000', '1500000000', '1000000000', '1500000000']);
});

test('whoever read the verdicts is gone: the mutations go on, and the copies are removed', async (t) => {
  const made = project(t);
  const list = made.list([one('a'), one('b'), one('c', { new: '3' })], sh(`cat a.txt >> '${made.root}/log'; grep -q 1 a.txt`));
  const running = made.mutate([list, '--jobs', '1']);
  running.child.stdout.destroy();
  running.child.stderr.destroy();
  assert.equal((await running).code, 0);
  assert.deepEqual([made.log(), made.copies()], [['1', '2', '2', '3'], []]);
});

test('a tree that cannot be copied is said, and leaves nothing', async (t) => {
  const made = project(t);
  // A path that just fits in the tree is too long in a copy, for any user.
  let deep = made.tree;
  while (deep.length < 3870) deep = join(deep, 'd'.repeat(200));
  writeAll(deep, { ['f'.repeat(4080 - deep.length)]: '' });
  const { code, stdout } = await made.mutate([made.list([one('a')], HOLDS_ONE)]);
  assert.equal(code, 1);
  assert.match(stdout, /^the tree cannot be copied, so nothing is mutated: ENAMETOOLONG: /);
  assert.deepEqual(made.copies(), []);
});

test('a copy that cannot be put back serves no more, and the mutations left have no verdict', async (t) => {
  const made = project(t);
  const list = made.list([one('spoils'), one('after')], sh('grep -q 1 a.txt && exit 0; rm a.txt; mkdir a.txt; exit 1'));
  const { code, stdout, stderr } = await made.mutate([list, '--jobs', '1']);
  assert.deepEqual([code, verdicts(stdout)], [1, ['seen: spoils']]);
  assert.equal(summary(stdout)[2], '1 seen, 0 not seen, 0 not played, 1 without a verdict');
  assert.match(stderr, /^jorch-mutate: the copy cannot be put back: EISDIR/);
  assert.deepEqual(made.copies(), []);
});

// The tests make a folder, which only a run that ends well removes: in a copy where it is left, the next run fails.
const LEAVES = (script) => sh(`mkdir fixture || exit 9; ${script}; rmdir fixture`);
const harmless = (name = 'harmless') => one(name, { new: '11' });

test('after a run stopped by its time limit, the next mutation of the worker starts from a clean copy', async (t) => {
  const made = project(t);
  const list = made.list([one('hangs'), harmless()], LEAVES('! grep -q 2 a.txt || sleep 1000'));
  const { stdout } = await made.mutate([list, '--jobs', '1', '--timeout', '3']);
  assert.deepEqual(verdicts(stdout), [
    'not played: hangs: the tests went over their time limit of 3 seconds',
    'not seen: harmless',
  ]);
});

test('after a mutation that is seen, the next one of the worker starts from a clean copy, however the tests have locked it', async (t) => {
  const made = project(t);
  // The next run notes what is beside its copy: the old one is gone. A red run leaves a folder that cannot be emptied.
  const script = `ls .. > '${made.root}/log'; [ ! -e locked ] || exit 9; grep -q 1 a.txt || { mkdir locked; touch locked/f; chmod 500 locked; exit 1; }`;
  const { code, stdout, stderr } = await made.mutate([made.list([one('real'), harmless()], sh(script)), '--jobs', '1']);
  assert.deepEqual([code, verdicts(stdout), stderr], [1, ['seen: real', 'not seen: harmless'], '']);
  assert.deepEqual([made.log(), made.copies()], [['0', '0-copy', '0-log', 'start'], []]);
});

test('every run starts from a copy that no run has used, the first without any change included, and no copy is made twice', async (t) => {
  const made = project(t);
  const hook = join(made.root, 'copies.mjs');
  // The tree has one file: each line `copy` is one copy of it.
  writeFileSync(hook, `import fs from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.copyFile;
fs.copyFile = async (...args) => {
  appendFileSync(${JSON.stringify(join(made.root, 'log'))}, 'copy\\n');
  return real(...args);
};
syncBuiltinESMExports();
`);
  // The second mutation is not played: the copy made for it serves the third one.
  const list = made.list([harmless('a'), one('absent', { old: 'zzz' }), harmless('b')],
    sh(`echo run >> runs; echo "run $(wc -l < runs)" >> '${made.root}/log'`));
  await made.mutate([list, '--jobs', '1'], { env: { NODE_OPTIONS: `--import=${hook}` } });
  // The start and the copy of the worker, then one copy after each run that another one follows.
  assert.deepEqual(made.log(), ['copy', 'copy', 'run 1', 'copy', 'run 1', 'copy', 'run 1']);
});

test('what a mutation that is not seen leaves in the copy is not there for the next one', async (t) => {
  const made = project(t);
  // Only the first mutation leaves the file, and each run that finds it is red.
  const script = '[ ! -e left ] || exit 1; ! grep -q 3 a.txt || touch left';
  const { stdout } = await made.mutate([made.list([one('leaves', { new: '3' }), harmless()], sh(script)), '--jobs', '1']);
  assert.deepEqual(verdicts(stdout), ['not seen: leaves', 'not seen: harmless']);
});

test('a copy made again shows the tree as it was at the start, not as the caller has changed it since', async (t) => {
  const made = project(t, { 'a.txt': '1\n', 'b.txt': 'at the start\n' });
  // The first mutation changes the tree of the caller, as the caller may, and is seen.
  const edit = `echo later > '${made.tree}/b.txt'; touch '${made.tree}/new.txt'`;
  const script = `grep -q 1 a.txt || { ${edit}; exit 1; }; grep -q 'at the start' b.txt && [ ! -e new.txt ]`;
  const { stdout } = await made.mutate([made.list([one('real'), harmless()], sh(script)), '--jobs', '1']);
  assert.deepEqual(verdicts(stdout), ['seen: real', 'not seen: harmless']);
  assert.equal(readFileSync(join(made.tree, 'b.txt'), 'utf8'), 'later\n');
});

test('the copies of the workers are made from the tree as it was at the start, even when the caller changes it meanwhile', async (t) => {
  const made = project(t, { 'a.txt': '1\n', 'b.txt': 'at the start\n' });
  const hook = join(made.root, 'edits.mjs');
  // The start takes two files: the caller changes one of them as the third file is copied.
  writeFileSync(hook, `import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.copyFile;
let count = 0;
fs.copyFile = async (...args) => {
  if (++count === 3) writeFileSync(${JSON.stringify(join(made.tree, 'b.txt'))}, 'later\\n');
  return real(...args);
};
syncBuiltinESMExports();
`);
  const list = made.list([harmless()], sh(`grep -q 'at the start' b.txt`));
  const { stdout } = await made.mutate([list], { env: { NODE_OPTIONS: `--import=${hook}` } });
  assert.deepEqual(verdicts(stdout), ['not seen: harmless']);
  assert.equal(readFileSync(join(made.tree, 'b.txt'), 'utf8'), 'later\n');
});

test('played alone after a failure at once, the tests start from a clean copy', async (t) => {
  const made = project(t);
  // The two runs at once fail and leave their folder, the third one passes if it does not find it.
  const script = `echo x >> '${made.root}/log'; [ $(wc -l < '${made.root}/log') -gt 2 ] || exit 4`;
  const list = made.list([harmless('a'), harmless('b')], LEAVES(script));
  const { stdout } = await made.mutate([list, '--jobs', '2'], { env: cores(t, 20) });
  assert.equal(lines(stdout)[0], 'the tests fail when played 2 times at once, so nothing is mutated: the command of the list');
});

test('each test file played by itself after a failure starts from a clean copy', async (t) => {
  const made = project(t);
  const list = made.list([one('a', { tests: ['red', 'green'] })], LEAVES('case "$*" in *red*) exit 1 ;; esac'));
  const { stdout } = await made.mutate([list, '--jobs', '1']);
  assert.equal(lines(stdout)[0], 'the tests fail without any change, so nothing is mutated: red');
});

// Notes how each removal by `rm` ends; `first` is played in place of the first one.
function removals(made, first = '') {
  const file = join(made.root, 'removals.mjs');
  writeFileSync(file, `import fs from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.rm;
const note = (word) => appendFileSync(${JSON.stringify(join(made.root, 'log'))}, word + '\\n');
let count = 0;
fs.rm = async (...args) => {
  if (++count === 1) { ${first} }
  return real(...args).then(() => note('removed'), (error) => { note(error.code); throw error; });
};
syncBuiltinESMExports();
`);
  return { NODE_OPTIONS: `--import=${file}` };
}

// `rm` fails at once on a locked folder, with other deletions still under way: it must meet none, as a second try would cross them.
test('the folders of a copy are unlocked before it is removed, those that the tests lock deep in it too', async (t) => {
  const made = project(t, { 'a.txt': '1\n', 'ro/in': '1\n' });
  chmodSync(join(made.tree, 'ro'), 0o555);
  stopAtEnd(t, () => chmodSync(join(made.tree, 'ro'), 0o755));
  const locks = 'mkdir -p x/shut x/kept && touch x/shut/f x/kept/f && chmod 0 x/shut && chmod 500 x/kept x; grep -q 1 a.txt';
  const { stdout, stderr } = await made.mutate([made.list([harmless('a'), harmless('b')], sh(locks)), '--jobs', '1'],
    { env: removals(made) });
  assert.deepEqual([verdicts(stdout), stderr, made.copies()], [['not seen: a', 'not seen: b'], '', []]);
  assert.deepEqual(made.log(), ['removed', 'removed']);
});

test('a removal that fails is said and not tried again at once, but before the next mutation', async (t) => {
  const made = project(t);
  const env = removals(made, "note('failed'); throw new Error('busy');");
  const { stdout } = await made.mutate([made.list([harmless('a'), harmless('b')], HOLDS_ONE), '--jobs', '1'], { env });
  assert.deepEqual(verdicts(stdout), ['not played: a: the copy cannot be made again: busy', 'not seen: b']);
  assert.deepEqual(made.log(), ['failed', 'removed']);
});

test('a copy that is not there, after a failure to make it, is made before the next mutation', async (t) => {
  const made = project(t);
  const hook = join(made.root, 'fails.mjs');
  // The second time that the folder of the copy is made is the first copy made again, before `a`.
  writeFileSync(hook, `import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.mkdir;
let count = 0;
fs.mkdir = async (path, ...rest) => {
  if (String(path).endsWith('0-copy') && ++count === 2) throw new Error('no room');
  return real(path, ...rest);
};
syncBuiltinESMExports();
`);
  const { stdout } = await made.mutate([made.list([harmless('a'), harmless('b')], HOLDS_ONE), '--jobs', '1'],
    { env: { NODE_OPTIONS: `--import=${hook}` } });
  assert.deepEqual(verdicts(stdout), ['not played: a: the copy cannot be made again: no room', 'not seen: b']);
});

test('a copy that cannot be made again is said, and made again before the next mutation', async (t) => {
  const made = project(t, { 'a.txt': '1\n', b: '' });
  const hook = join(made.root, 'fails.mjs');
  // The start and the copy of the worker take two files each, and so does the copy made again before `real`: the eighth file copied
  // is the second one of the copy made again before `a`.
  writeFileSync(hook, `import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.copyFile;
let count = 0;
fs.copyFile = async (...args) => {
  if (++count === 8) throw new Error('no room');
  return real(...args);
};
syncBuiltinESMExports();
`);
  const list = made.list([one('real'), harmless('a'), harmless('b')], sh('[ -e b ] && grep -q 1 a.txt'));
  const { code, stdout } = await made.mutate([list, '--jobs', '1'], { env: { NODE_OPTIONS: `--import=${hook}` } });
  assert.deepEqual([code, verdicts(stdout)], [1, ['seen: real', 'not played: a: the copy cannot be made again: no room', 'not seen: b']]);
});

test('stopped while a copy is made again, it copies no more, runs no more tests and removes the copies', async (t) => {
  const made = project(t, { 'a.txt': '1\n', b: '', c: '' });
  const list = made.list([one('a'), one('b')], sh(`echo tests >> '${made.root}/log'; grep -q 1 a.txt`));
  // Three files to the start, three to the copy of the worker, three to the copy made again before `a`: the tenth is the first one
  // of the copy made again before `b`.
  const { code, stdout } = await made.mutate([list, '--jobs', '1'], { env: signalAt(made, 'copyFile', 9) });
  assert.deepEqual([code, verdicts(stdout), made.copies()], [143, ['seen: a'], []]);
  assert.deepEqual(made.log(), ['tests', 'tests', 'copyFile 19']);
  // The same while the unchanged tests are played again after a failure: nothing is said to fail.
  rmSync(join(made.root, 'log'));
  const red = made.list([one('a', { tests: ['x', 'y'] })], sh(`echo tests >> '${made.root}/log'; exit 1`));
  const early = await made.mutate([red, '--jobs', '1'], { env: signalAt(made, 'copyFile', 6) });
  assert.deepEqual([early.code, early.stdout, made.copies()], [143, '', []]);
  assert.equal(early.stderr, 'jorch-mutate: stopped by SIGTERM: the mutations without a verdict above are not played\n');
  assert.deepEqual(made.log(), ['tests', 'copyFile 19']);
});

test('a list or an option that is wrong is refused with its reason, before anything begins', async (t) => {
  const made = project(t);
  const file = join(made.root, 'list.json');
  const refused = async (args, reason) => {
    const { code, stdout, stderr } = await made.mutate(args);
    assert.deepEqual([code, stdout, lines(stderr)[1]?.slice(0, 26)], [2, '', 'usage: jorch-mutate <list>'], stderr);
    assert.ok(lines(stderr)[0].includes(reason), `${reason}: ${stderr}`);
  };
  const lists = [
    ['nothing', 'cannot be read'],
    ['[]', 'is not a list: an object'],
    ['{"comand": [], "mutations": []}', 'the list has the unknown key "comand"'],
    ['{"command": [], "mutations": []}', '"command" is not a list of words'],
    ['{"command": "npm test", "mutations": []}', '"command" is not a list of words'],
    ['{"command": [""], "mutations": []}', '"command" is not a list of words'],
    ['{}', '"mutations" is not a list of at least one mutation'],
    ['{"mutations": []}', '"mutations" is not a list of at least one mutation'],
    ['{"mutations": "all"}', '"mutations" is not a list of at least one mutation'],
  ];
  const mutation = [
    [null, 'mutation 2 is not an object'],
    [one('a', { olds: '1' }), 'mutation 2 has the unknown key "olds"'],
    [one(''), 'mutation 2 has no "name"'],
    [one('a', { file: 3 }), 'mutation 2 has no "file"'],
    [one('a', { old: '' }), 'mutation 2 has no "old"'],
    [one('a', { new: null }), 'mutation 2 has no "new"'],
    [one('a', { tests: 'a.test.mjs' }), 'mutation 2 has no "tests"'],
    [one('a', { tests: [1] }), 'mutation 2 has no "tests"'],
    [one('a', { file: join(made.tree, 'a.txt') }), 'mutation 2 has an absolute path'],
    [one('a', { tests: ['x', '/x'] }), 'mutation 2 has an absolute path'],
  ];
  for (const [text, reason] of [...lists, ...mutation.map(([one_, reason]) => [JSON.stringify({ mutations: [one('ok'), one_] }), reason])]) {
    writeFileSync(file, text);
    await refused([file], reason);
  }
  await refused([join(made.root, 'none.json')], 'cannot be read');
  execFileSync('mkfifo', [join(made.root, 'pipe')]);
  await ends(refused([join(made.root, 'pipe')], 'is not a file'), 'the refusal of a pipe');
  made.list([one('a')], HOLDS_ONE);
  await refused([], 'one list is needed');
  await refused([file, file], 'one list is needed');
  await refused([file, '--job', '2'], "Unknown option '--job'");
  for (const jobs of ['0', '1.5', 'many']) await refused([file, '--jobs', jobs], '--jobs takes a whole number');
  for (const timeout of ['0', '2000001', 'long']) await refused([file, '--timeout', timeout], '--timeout takes a number of seconds');
  for (const where of ['none', file]) await refused([file, '--where', where], `${where} is not a folder`);
  const secret = `ghp_${'a1B2'.repeat(9)}`;
  const { code, stderr } = await made.mutate([file, '--where', secret]);
  assert.deepEqual([code, stderr.startsWith('refused: '), stderr.includes(secret)], [3, true, false]);
  assert.deepEqual([made.copies(), rows(made.state)], [[], []]);
});

test('without jorch-heavy it takes its turn as one heavy work, and inside one it takes no second place', async (t) => {
  const made = project(t);
  const heavy = commands(t, made.root, made.state);
  heavy.hold('a');
  const first = heavy.heavy(...heavy.work('a'));
  await heavy.began('a');
  writeFileSync(join(made.root, 'hold'), '');
  const list = made.list([one('a'), one('b')], sh(`echo "$JORCH_HEAVY $(nice)" >> '${made.root}/log.mutate'; ${HELD(made.root)}; grep -q 1 a.txt`));
  const running = made.mutate([list, '--jobs', '2'], { env: { JORCH_SESSION: 'S4', ...cores(t, 20) } });
  await heavy.says(running, 'waiting for the command of the human');
  assert.deepEqual(made.copies(), [], 'nothing is copied before its turn');
  assert.deepEqual(heavy.rows().map(({ kind, session, command }) => [kind, session, command])[1], ['command', 'S4', `jorch-mutate ${list} --jobs 2`]);
  heavy.free('a');
  await first;
  const logged = () => (existsSync(join(made.root, 'log.mutate')) ? lines(readFileSync(join(made.root, 'log.mutate'), 'utf8')) : []);
  // The group of a run is written once it is started: its tests may write before. Unchanged, two are played at once.
  const groups = () => JSON.parse(heavy.rows()[0].groups).length;
  await until('the tests at work, their groups written', () => logged().length === 2 && groups() === 2);
  // Its tests are of its place, and give way.
  const [row] = heavy.rows();
  assert.deepEqual(logged(), [`${row.place} 19`, `${row.place} 19`]);
  const second = heavy.heavy(...heavy.work('b'));
  await heavy.says(second, 'waiting for the command of S4');
  rmSync(join(made.root, 'hold'));
  assert.equal((await running).code, 0);
  await second;
  assert.deepEqual(heavy.rows(), []);

  // Inside: with one place, taken by the `jorch-heavy` that runs it, a second one would never come.
  const inner = made.list([one('a')], HOLDS_ONE);
  const inside = heavy.heavy('sh', '-c', 'cd "$1" && exec "$2" "$3" "$4"', 'sh', made.tree, process.execPath, MUTATE, inner);
  inside.child.stdout.on('data', (text) => (inside.said += text));
  await heavy.says(inside, 'seen: a');
  assert.equal((await inside).code, 0);
  assert.doesNotMatch(inside.said, /waiting/);

  // The limit of 60 minutes is then the one of the `jorch-heavy` alone, and a session that is none is not written.
  const slow = delays(made.root);
  const again = heavy.heavy('sh', '-c', 'cd "$1" && exec "$2" "$3" "$4"', 'sh', made.tree, process.execPath, MUTATE, inner, slow.env);
  assert.equal((await again).code, 0);
  assert.equal(slow.asked().filter((delay) => delay === 3_600_000).length, 1);
  writeFileSync(join(made.root, 'hold'), '');
  const unnamed = made.mutate([list], { env: { JORCH_SESSION: 'S4x' } });
  await until('at work', () => heavy.rows().length === 1);
  assert.equal(heavy.rows()[0].session, null);
  rmSync(join(made.root, 'hold'));
  await unnamed;
});

// In the environment of a call: the first `name` of `node:fs/promises` after `skip` of them brings SIGTERM, and each one from it on is
// noted with its priority.
function signalAt(made, name, skip = 0) {
  const file = join(made.root, `${name}.mjs`);
  writeFileSync(file, `import fs from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
const real = fs.${name};
let count = 0;
fs.${name} = async (...args) => {
  if (count++ < ${skip}) return real(...args);
  appendFileSync(${JSON.stringify(join(made.root, 'log'))}, '${name} ' + os.getPriority() + '\\n');
  process.kill(process.pid, 'SIGTERM');
  await new Promise((done) => setTimeout(done, 100));
  return real(...args);
};
syncBuiltinESMExports();
`);
  return { NODE_OPTIONS: `--import=${file}` };
}

test('stopped while the tree is copied, it copies no more, runs no test and removes what it has copied', async (t) => {
  const made = project(t, { 'a.txt': '1\n', b: '', c: '' });
  const list = made.list([one('a')], sh(`echo tests >> '${made.root}/log'`));
  const { code, stdout, stderr } = await made.mutate([list], { env: signalAt(made, 'copyFile') });
  assert.deepEqual([code, stdout, made.log(), made.copies()], [143, '', ['copyFile 19'], []], stderr);
});

test('stopped as a mutation is written, its tests do not start', async (t) => {
  const made = project(t);
  const list = made.list([one('a'), one('b')], sh(`echo tests >> '${made.root}/log'`));
  const running = made.mutate([list, '--jobs', '1'], { env: signalAt(made, 'writeFile') });
  const { code, stdout } = await ends(running, 'the end');
  assert.deepEqual([code, stdout, made.log().filter((line) => line === 'tests'), made.copies()], [143, '', ['tests'], []]);
});

test('a folder where no copy can be made is said, and the turn is given back', async (t) => {
  const made = project(t);
  // Nothing is made in /proc, even by root.
  const { code, stderr } = await made.mutate([made.list([one('a')], HOLDS_ONE), '--where', '/proc']);
  assert.equal(code, 1);
  assert.match(stderr, /^jorch-mutate: ENOENT: [^\n]*mkdtemp '\/proc\/jm-/);
  assert.deepEqual(rows(made.state), []);
});

test('stopped while it waits for its turn, it leaves with nothing', async (t) => {
  const made = project(t);
  const heavy = commands(t, made.root, made.state);
  heavy.hold('a');
  const first = heavy.heavy(...heavy.work('a'));
  await heavy.began('a');
  const running = made.mutate([made.list([one('a')], HOLDS_ONE)]);
  await heavy.says(running, 'waiting for the command of the human');
  running.child.kill('SIGINT');
  const { code, stdout } = await running;
  assert.deepEqual([code, stdout, made.copies(), heavy.rows().length], [130, '', [], 1]);
  heavy.free('a');
  await first;
});

test('with its own place, it is stopped after 60 minutes as a command of jorch-heavy, with the verdicts that it has', async (t) => {
  const made = project(t);
  const slow = delays(made.root);
  const list = made.list([one('quick'), one('hangs', { new: '3' })], sh(`grep -q 3 a.txt && { echo x >> '${made.root}/log'; sleep 1000; }; grep -q 1 a.txt`));
  const running = made.mutate([list, '--jobs', '1'], { env: slow.env });
  await until('the second one at work', () => made.log().length === 1 && running.shown !== '');
  slow.pass(3_600_000);
  const { code, stdout, stderr } = await running;
  assert.deepEqual([code, stdout], [124, 'seen: quick\n']);
  assert.match(stderr, /^jorch-mutate: killed after 60 minutes: jorch-mutate .*list\.json --jobs 1: the mutations without a verdict/);
  assert.deepEqual([made.copies(), rows(made.state)], [[], []]);
});

test('the command of jorch-mutate is a file that runs by itself, and package.json names it', async (t) => {
  const made = project(t);
  const { bin } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const file = new URL(`../${bin['jorch-mutate']}`, import.meta.url).pathname;
  const env = { JORCH_STATE_DIR: made.state, TMPDIR: made.temporary };
  const { code } = await killAtEnd(t, run(file, [made.list([one('a')], HOLDS_ONE)], { cwd: made.tree, env }));
  assert.equal(code, 0);
});
