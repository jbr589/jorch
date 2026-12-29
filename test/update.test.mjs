// What `jorch update` refuses, what it asks, and what a process of the former code does once its registry is newer. The whole beside
// sessions at work is in test/e2e/update.test.mjs.
import { CLI, gitBehind, run, tempDir } from './helpers/repo.mjs';
import { ok, planText, refused, startProject } from './helpers/e2e.mjs';
import { BACK, EDITS, MOVE, SMALL, copiesIn, fileOf, leftIn, makeFolder, rowsIn } from './helpers/update.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { VERSION } from '../src/config.mjs';
import { openRegistry } from '../src/registry.mjs';

const preload = (code, more) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}`, ...more });
// The human runs a jorch of the folder, with a state folder that is not there yet.
function setUp(t) {
  const made = makeFolder(t);
  const state = join(tempDir(t), 'state');
  const jorch = (...args) => {
    const env = typeof args.at(-1) === 'object' ? args.pop() : {};
    return run(process.execPath, [made.cli, ...args], { env: { JORCH_STATE_DIR: state, ...env } });
  };
  return { ...made, state, jorch };
}
const onFile = (state, sql) => {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(state, 'registry.db'), { timeout: 5000 }); // the hook of a turn that begins may be writing
  db.exec(sql);
  db.close();
};
const everyRow = (state) => Object.fromEntries(rowsIn(state, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
  .map(({ name }) => [name, rowsIn(state, `SELECT * FROM ${name} ORDER BY rowid`)]));

test('beside a live run, the command upgrades each former registry without losing a row, and its copy is the one of before', async (t) => {
  const { base, state: root, jorch, place } = setUp(t);
  for (const version of [1, 2, 3, 4, 5, 6, 7]) {
    const state = join(root, String(version));
    const fixture = readFileSync(new URL(`./fixtures/registry-${version}.sql`, import.meta.url), 'utf8');
    onFile(state, `${fixture}\nUPDATE run SET live = 1 WHERE id = (SELECT min(id) FROM run);`);
    const [file, before] = [fileOf(state), everyRow(state)];
    refused(await jorch('status', { JORCH_STATE_DIR: state }), 'live-run', /, and ends none, with: jorch update HEAD$/m);
    assert.ok(file.equals(fileOf(state)));
    const { stdout } = ok(await jorch('update', 'HEAD', { JORCH_STATE_DIR: state }));
    const [copy, ...more] = copiesIn(state);
    assert.deepEqual([more, stdout.split('\n')[1]], [[], `The registry goes from schema ${version} to 10. Its copy of before: ${join(state, copy)}`]);
    assert.ok(copy.startsWith(`registry-${version}-`));
    assert.ok(file.equals(readFileSync(join(state, copy))));
    const after = everyRow(state);
    assert.deepEqual(JSON.parse(after.event.pop().detail), { from: base, to: base, schemas: [version, 10] });
    for (const [table, rows] of Object.entries(before)) {
      const kept = after[table].map((row, index) => Object.fromEntries(Object.keys(rows[index]).map((key) => [key, row[key]])));
      assert.deepEqual(kept, rows.map((row) => ({ ...row, ...(table === 'meta' && { schema: 10, tool: VERSION }) })), `${version} ${table}`);
    }
    assert.equal(after.run.some(({ live }) => live), true);
    assert.deepEqual(rowsIn(state, 'PRAGMA foreign_key_check'), []);
  }
  assert.deepEqual(place(), ['', base, '']);
});

test('any upgrade leaves a copy that its owner alone reads, and none is made of a new registry or for the same schema', (t) => {
  const state = join(tempDir(t), 'state');
  const open = () => openRegistry({ dir: state }).close();
  open();
  open();
  assert.deepEqual(copiesIn(state), []);
  rmSync(state, { recursive: true });
  onFile(state, readFileSync(new URL('./fixtures/registry-6.sql', import.meta.url), 'utf8'));
  const before = fileOf(state);
  open();
  open();
  const [copy, ...more] = copiesIn(state);
  assert.match(copy, /^registry-6-/);
  assert.deepEqual([more, statSync(join(state, copy)).mode & 0o777], [[], 0o600]);
  assert.ok(before.equals(readFileSync(join(state, copy))));
});

test('a copy that hangs is given up, and nothing is upgraded', async (t) => {
  const root = tempDir(t);
  const state = join(root, 'state');
  onFile(state, readFileSync(new URL('./fixtures/registry-6.sql', import.meta.url), 'utf8'));
  const before = fileOf(state);
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/cp'), '#!/bin/sh\nexec sleep 600\n', { mode: 0o700 });
  // The limit is 20 s: here they last 0.2.
  const quick = preload(`import child from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
const { spawnSync } = child;
child.spawnSync = (file, args, options) => spawnSync(file, args, { ...options, timeout: options.timeout && options.timeout / 100 });
syncBuiltinESMExports();`, { PATH: `${join(root, 'bin')}:${process.env.PATH}`, JORCH_STATE_DIR: state });
  refused(await run(process.execPath, [CLI, 'status'], { env: quick }), 'no-copy', /cannot be copied to .*ETIMEDOUT/);
  assert.deepEqual([before.equals(fileOf(state)), copiesIn(state)], [true, []]);
});

test('jorch that has never run is updated too, by a branch, and the leftovers of a killed update go', async (t) => {
  const { folder, state, base, target, git, inSource, jorch, place } = setUp(t);
  const commit = target('schema 11', [EDITS.step]);
  inSource('branch', 'fix', commit);
  git('fetch', '-q', 'origin', 'fix:fix');
  mkdirSync(state, { mode: 0o700 });
  const dead = run('true', []);
  await dead;
  for (const name of [`update-${dead.child.pid}`, `update-${process.pid}`, 'update-notes']) mkdirSync(join(state, name));
  writeFileSync(join(folder, 'mine.txt'), 'untracked, and in the way of nothing');
  const { stdout } = ok(await jorch('update', 'fix'));
  assert.equal(stdout, `jorch ${VERSION} is updated to ${VERSION}, commit ${commit.slice(0, 12)}: the next command of each session runs it.
The registry is at schema 11.\n`);
  assert.deepEqual([place(), copiesIn(state), leftIn(state)], [['', commit, ''], [], ['update-notes', `update-${process.pid}`].sort()]);
  assert.deepEqual(rowsIn(state, 'SELECT schema FROM meta'), [{ schema: 11 }]);
  assert.ok(existsSync(join(folder, 'mine.txt')));
  // The way back is not this command: the registry is newer than the former code.
  refused(await jorch('update', base), 'newer-registry', /: if jorch was updated meanwhile, run the same command again\. To go back to an older version, see "Update jorch" in docs\/getting-started\.md$/m);
  assert.deepEqual([place()[1], rowsIn(state, 'SELECT schema FROM meta')], [commit, [{ schema: 11 }]]);
});

test('beside a live run of the version installed, an older one with the same schema is refused, and goes in once that run has ended', async (t) => {
  const { state, base, target, jorch, place } = setUp(t);
  const older = target('older', [{ 'package.json': (text) => text.replace(`"version": "${VERSION}"`, '"version": "0.0.9"') }]);
  onFile(state, readFileSync(new URL('./fixtures/registry-6.sql', import.meta.url), 'utf8'));
  ok(await jorch('update', 'HEAD'));
  onFile(state, `UPDATE run SET live = 1, version = '${VERSION}' WHERE id = 1`);
  const words = `refused: newer-run: run 1 was started by jorch ${VERSION}, newer than 0.0.9: if jorch was updated meanwhile, run the same \
command again. To go back to an older version, the live runs that the newer one started have to end first\n`;
  for (const time of ['first', 'again']) {
    const result = await jorch('update', older);
    assert.deepEqual([result.code, result.stderr, place()[1]], [3, words, base], time);
  }
  onFile(state, 'UPDATE run SET live = 0 WHERE id = 1');
  ok(await jorch('update', older));
  assert.equal(place()[1], older);
});

test('what cannot be installed is refused before anything of it runs, with the way out, and no registry is made', async (t) => {
  const { folder, state, cli, target, git, jorch, place } = setUp(t);
  const commit = target('schema 11', [EDITS.step]);
  const without = target('old', [{ 'src/commands/update.mjs': () => null }]);
  const no = async (words, ...rest) => {
    const before = place();
    refused(await jorch('update', ...words), ...rest);
    assert.deepEqual([place(), existsSync(state) ? readdirSync(state) : []], [before, []]);
  };
  await no([without], 'older-version', /has no jorch update: "Update jorch" in docs\/getting-started\.md says how to go back$/m);
  const tag = `git does not know v9 .now in ${folder}. For a tag: git -C '${folder}' fetch origin tag 'v9 .now'. \
For a branch or a commit: git -C '${folder}' fetch origin <the branch>, then give FETCH_HEAD, or that commit`;
  const unknown = await jorch('update', 'v9 .now');
  assert.deepEqual([unknown.code, unknown.stderr], [3, `refused: unknown-commit: ${tag}\n`]);
  await no(['--', '--all'], 'unknown-commit', /git does not know --all in /);
  await no([git('rev-parse', 'HEAD:package.json')], 'unknown-commit'); // known, and no commit

  const readme = join(folder, 'package.json');
  const text = readFileSync(readme, 'utf8');
  writeFileSync(readme, `${text}\n`);
  git('rm', '-q', '--cached', 'src/slots.mjs');
  const back = `git -C '${folder}' restore --staged --worktree .`;
  const { stderr } = await jorch('update', commit);
  assert.equal(stderr, `refused: changed-files: files changed in ${folder}: package.json, src/slots.mjs. Then to lose what was changed, ${back}\n`);
  assert.deepEqual([place()[1], readdirSync(state)], [git('rev-parse', 'main'), []]);
  ok(await run('sh', ['-c', back]));
  const lock = join(folder, '.git/index.lock');
  writeFileSync(lock, '');
  await no([commit], 'changed-files', new RegExp(`: git is at work there, or was killed: ${lock}\\. Then if no git runs there, rm '${lock}'`));
  rmSync(lock);

  assert.equal((await jorch('update')).code, 2);
  assert.equal((await jorch('update', commit, 'more')).code, 2);
  assert.equal((await jorch('update', commit, '--into', folder)).code, 2, 'the code installed installs nothing by itself');
  // A copy of the files is no clone.
  const copy = join(dirname(folder), 'copy');
  git('worktree', 'add', '-q', '--detach', copy);
  rmSync(join(copy, '.git'));
  refused(await run(process.execPath, [cli.replace(folder, copy), 'update', 'HEAD'], { env: { JORCH_STATE_DIR: state } }), 'no-checkout');
  ok(await jorch('update', commit));
});

// The state of the whole folder, files that git does not track included, and the file of the registry.
async function atWork(t) {
  const made = setUp(t);
  const { folder, jorch, state, git, place } = made;
  ok(await jorch('gate', 'list'));
  const names = () => readdirSync(folder, { recursive: true }).filter((name) => !name.startsWith('.git/')).sort(); // git shows no empty folder
  return { ...made, all: () => [[place(), git('status', '--porcelain', '--ignored'), names()], fileOf(state), copiesIn(state), leftIn(state)] };
}
const FAILED = 'refused: update-failed: ';

test('a move that ends well and leaves the commit, the index or a file wrong is undone, with the files that it had made', async (t) => {
  const { folder, base, target, git, jorch, all } = await atWork(t);
  const [empty, commit] = [target('empty', []), target('schema 11', [EDITS.step, { 'new/deep/one.txt': () => 'one\n' }])];
  mkdirSync(join(folder, 'mine'));
  writeFileSync(join(folder, 'mine/new.txt'), 'of somebody');
  const before = all();
  const whole = (id, wrong) => `${FAILED}git has not put the whole of ${id.slice(0, 12)} in ${folder}: ${wrong}. Nothing is changed\n`;
  const cases = [
    [empty, 'exit 0', whole(empty, 'HEAD')],
    [commit, `"$git" "$@"; exec "$git" -C '${folder}' read-tree ${base}`, whole(commit, 'new/deep/one.txt, src/registry.mjs')],
    [commit, `"$git" "$@"; echo less > '${folder}/package.json'; echo a word >&2; exit 0`, whole(commit, 'package.json: a word')],
  ];
  const undone = async ([id, lines, said]) => {
    const { code, stdout, stderr } = await jorch('update', id, gitBehind(t, `case "$*" in ${MOVE}) ${lines};; esac`));
    assert.deepEqual([code, stdout, stderr], [3, '', said]);
    assert.deepEqual(all(), before);
  };
  for (const one of cases) await undone(one);
  git('tag', 'main', commit); // the name of the branch too, and it is the branch that comes back
  await undone(cases.at(-1));
  git('tag', '-d', 'main');
  git('switch', '-q', '--detach', base); // no branch to tell the two apart
  const still = await jorch('update', empty, gitBehind(t, `case "$*" in ${MOVE}) exit 0;; esac`));
  assert.deepEqual([still.code, still.stderr], [3, whole(empty, 'HEAD')]);
  git('switch', '-q', 'main');
  assert.deepEqual(all(), before);
  // The files are written, in part, and the index is not: git fails, does not know them, and would leave the new ones.
  const cut = await jorch('update', commit, gitBehind(t, `case "$*" in ${MOVE}) ${SMALL(2)};; esac`));
  refused(cut, 'update-failed', /unable to write file src\/registry\.mjs.*index.*\. Nothing is changed$/m);
  assert.deepEqual(all(), before);
  // git refuses both moves, and nothing has moved: another one is at work.
  const lock = join(folder, '.git/index.lock');
  const locked = await jorch('update', commit, gitBehind(t, `case "$*" in ${MOVE}) : > '${lock}';; esac`));
  refused(locked, 'update-failed', /index\.lock.*\. Nothing is changed$/ms);
  assert.deepEqual(all(), before);
  rmSync(lock);
  ok(await jorch('update', commit));
  assert.deepEqual([git('rev-parse', 'HEAD'), git('status', '--porcelain')], [commit, '?? mine/']);
});

test('a folder that git puts back in part, or not at all: the message says so, and its commands of git put it back', async (t) => {
  const { folder, target, git, jorch, all } = await atWork(t);
  const lock = join(folder, '.git/index.lock');
  const added = { "new/it's one.txt": () => 'one\n' };
  const base = target('big', [{ 'big.txt': () => 'x'.repeat(300_000) }]);
  git('merge', '-q', '--ff-only', base);
  const commit = target('schema 11', [EDITS.step, added], base);
  const broken = target('broken', [EDITS.broken, added, { 'big.txt': () => 'short\n' }], base);
  const before = all();
  const [main, clean] = [`git -C '${folder}' switch --discard-changes 'main'`, `git --literal-pathspecs -C '${folder}' clean -fdx -- 'new'`];
  const rest = `git has not put the whole of ${base.slice(0, 12)} in ${folder}: `;
  const failed = 'git -c core.hooksPath=/dev/null switch --quiet --discard-changes main failed in ';
  const cases = [
    // The file of before is longer than what can be written: git fails, or ends well all the same. Then the branch alone is lost.
    [broken, `${BACK}) ${SMALL(200)};;`, `${failed}${folder}: error: unable to write file big.txt`, [main]],
    [broken, `${BACK}) ${SMALL(200)}; "$git" "$@"; exit 0;;`, `${rest}big.txt: error: unable to write file big.txt`, [main]],
    [broken, `${BACK}) exec "$git" -C '${folder}' switch --quiet --discard-changes --detach main;;`, `${rest}HEAD`, [main]],
    // Neither the files nor the index can be written, in both.
    [commit, `${MOVE}|${BACK}) ${SMALL(2)};;`, failed, [main, clean]],
    // Killed, git leaves its lock.
    [commit, `${MOVE}) ulimit -c 0; ulimit -f 2;;`, failed, [`rm '${lock}'`, main, clean]],
  ];
  // git puts back what it knows, and the new file cannot be taken out.
  const kept = `${MOVE}) ${SMALL(2)};; ${BACK}) chmod 555 '${folder}/new';;`;
  if (process.getuid() === 0) t.diagnostic('not played: a new file that cannot be taken out, since root takes it out all the same');
  else cases.push([commit, kept, 'EACCES', [main, clean]]);
  // Last, since the tag stays: it has the name of the branch, and is on another commit.
  cases.push([broken, `${BACK}) echo no space left >&2; exit 128;;`, `${failed}${folder}: no space left`, [main, clean], () => git('tag', 'main', commit)]);
  for (const [id, lines, why, ways, first] of cases) {
    first?.();
    const { code, stdout, stderr } = await jorch('update', id, gitBehind(t, `case "$*" in ${lines} esac`));
    assert.deepEqual([code, stdout], [3, '']);
    assert.ok(stderr.startsWith(FAILED), stderr);
    assert.ok(stderr.includes(`. The folder could not be put back, and nothing else is changed: ${why}`), stderr);
    assert.ok(stderr.endsWith(`. Once the cause is gone: ${ways.join('; then ').replace(/^rm/, 'if no git runs there, rm')}\n`), stderr);
    assert.notDeepEqual(all(), before);
    assert.deepEqual(all().slice(1), before.slice(1));
    if (existsSync(join(folder, 'new'))) chmodSync(join(folder, 'new'), 0o755);
    for (const way of ways) ok(await run('sh', ['-c', way]));
    assert.deepEqual(all(), before);
  }
  ok(await jorch('update', commit));
});

test('a healthy folder is taken as it is: other dates, ends of lines that git changes, files that it ignores', async (t) => {
  const { folder, target, git, jorch, place } = await atWork(t);
  const commit = target('schema 11', [EDITS.step, { 'new/one.txt': () => 'one\n' }]);
  git('config', 'core.autocrlf', 'true');
  writeFileSync(join(folder, '.git/info/exclude'), 'mine.log\n');
  writeFileSync(join(folder, 'mine.log'), 'of somebody');
  utimesSync(join(folder, 'package.json'), 5, 5);
  ok(await jorch('update', commit));
  assert.deepEqual([place(), readFileSync(join(folder, 'new/one.txt'), 'utf8')], [['', commit, ''], 'one\r\n']);
  ok(await jorch('update', 'HEAD'));
  assert.equal(readFileSync(join(folder, 'mine.log'), 'utf8'), 'of somebody');
});

test('a change that git does not see is refused before the folder moves, with what shows it', async (t) => {
  const { folder, target, git, jorch, place, all } = await atWork(t);
  const commit = target('schema 11', [EDITS.step]);
  const [file, marked] = [join(folder, 'package.json'), join(folder, 'src/slots.mjs')];
  // The same length and the same date, on a folder where git looks at nothing else.
  git('config', 'core.trustctime', 'false');
  utimesSync(file, 5, 5);
  git('status');
  writeFileSync(file, readFileSync(file, 'utf8').replace(`"${VERSION}"`, `"${VERSION.replace(/.$/, (last) => (last === '9' ? '8' : '9'))}"`));
  utimesSync(file, 5, 5);
  git('update-index', '--assume-unchanged', 'src/slots.mjs');
  writeFileSync(marked, `${readFileSync(marked, 'utf8')}// mine\n`);
  assert.equal(place()[2], '');
  const before = all();
  const see = `git -C '${folder}' read-tree HEAD`;
  const { code, stderr } = await jorch('update', commit);
  const files = 'package.json, src/slots.mjs';
  assert.deepEqual([code, stderr], [3, `refused: changed-files: files changed in ${folder}, which git does not see: ${files}. To make git see them: ${see}\n`]);
  assert.deepEqual(all(), before);
  assert.match(readFileSync(marked, 'utf8'), /mine/);
  ok(await run('sh', ['-c', see]));
  refused(await jorch('update', commit), 'changed-files', new RegExp(`: ${files}\\. Then to lose what was changed, `));
  ok(await run('sh', ['-c', `git -C '${folder}' restore --staged --worktree .`]));
  ok(await jorch('update', commit));
});

test('the commands given for what git does not know bring it, and cut the history of no clone that is whole', async (t) => {
  const { folder, source, base, target, git, inSource } = makeFolder(t);
  const installed = target('schema 11', [EDITS.step]);
  git('switch', '-q', '--detach', installed);
  inSource('tag', 'v1', installed);
  const shallow = join(dirname(folder), 'shallow');
  git('clone', '-q', '--branch', 'v1', '--depth', '1', `file://${source}`, shallow);
  const commits = ['v2', 'late', 'by its id'].map((message) => target(message, [], installed));
  inSource('branch', 'fix', commits[1]);
  inSource('branch', 'other', commits[2]);
  // `target` has told the folder all of them: it forgets them.
  git('tag', '-d', 'v2', 'late', 'by-its-id');
  git('reflog', 'expire', '--expire=now', '--all');
  rmSync(join(folder, '.git/FETCH_HEAD'));
  git('gc', '-q', '--prune=now');

  for (const [place, history, depth] of [[folder, [installed, base], ''], [shallow, [installed], '--depth 1 ']]) {
    const inPlace = (...args) => git('-C', place, ...args);
    const update = (name) => run(process.execPath, [join(place, 'src/cli.mjs'), 'update', name], { env: { JORCH_STATE_DIR: `${place}-state` } });
    const cases = [['v2', '', 'v2'], ['fix', 'fix', 'FETCH_HEAD'], [commits[2], 'other', commits[2]]];
    for (const [index, [name, branch, then]] of cases.entries()) {
      const { code, stderr } = await update(name);
      const ways = [`git -C '${place}' fetch ${depth}origin tag '${name}'`, `git -C '${place}' fetch origin <the branch>`];
      const said = `git does not know ${name} in ${place}. For a tag: ${ways[0]}. For a branch or a commit: ${ways[1]}, then give FETCH_HEAD, or that commit`;
      assert.deepEqual([code, stderr], [3, `refused: unknown-commit: ${said}\n`]);
      ok(await run('sh', ['-c', branch ? ways[1].replace('<the branch>', branch) : ways[0]]));
      ok(await update(then));
      assert.equal(inPlace('rev-parse', 'HEAD'), commits[index]);
    }
    assert.equal(inPlace('rev-parse', '--is-shallow-repository'), String(place === shallow));
    assert.deepEqual(inPlace('rev-list', installed).split('\n'), history);
  }
});

test('the question says what the commit brings, what it takes away and what is not known, and is for the orchestrator', async (t) => {
  const made = makeFolder(t);
  const { target, source, inSource, base, folder } = made;
  const project = await startProject(t, { 'p.md': planText() }, folder);
  const { O, S, H } = project;
  const ids = [target('a "first" one', [])];
  for (let index = 2; index <= 12; index++) ids.push(target(`change ${index}`, [], ids.at(-1)));
  const asked = async (name) => JSON.parse(ok(await O.jorch('gate', 'ask', 'update', name)).stdout).questions[0];
  const { question, options } = await asked('change-12');
  const titles = Array.from({ length: 10 }, (_, index) => `  > change ${12 - index}`);
  assert.deepEqual(question.split('\n'), [
    `Update jorch to ${ids.at(-1).slice(0, 12)}, version ${VERSION}?`, '  > change 12',
    `Commits since the one installed, ${base.slice(0, 12)}: 12. The newest:`, ...titles, 'Open sessions, none of which is stopped: 1.']);
  assert.deepEqual(options.map(({ label }) => label), ['Update it (Recommended)', 'Not now']);
  // The same question again is the same gate; one about another commit ends it.
  const gates = () => project.rows('gate').then((rows) => rows.map(({ state, target: it, asks }) => [state, it, asks]));
  await asked(ids.at(-1));
  assert.deepEqual(await gates(), [['asked', ids.at(-1), 2]]);

  // Another branch, whose merge says its title for all that it brings.
  const side = target('one of the side', [], base);
  inSource('checkout', '-q', '-b', 'side', base);
  inSource('merge', '-q', '--no-ff', '-m', 'Merge the side', side);
  inSource('tag', 'side-merge');
  made.git('fetch', '-q', '--tags', 'origin');
  made.git('switch', '-q', '--detach', ids[1]);
  const merge = inSource('rev-parse', 'HEAD');
  assert.deepEqual((await asked('side-merge')).question.split('\n').slice(1), [
    '  > Merge the side', `Commits since the one installed, ${ids[1].slice(0, 12)}: 2. The newest:`, '  > Merge the side',
    'Commits installed now that it does not have: 2.', 'Open sessions, none of which is stopped: 1.']);
  assert.deepEqual(await gates(), [['lapsed', ids.at(-1), 2], ['asked', merge, 1]]);
  assert.deepEqual((await asked('HEAD')).question.split('\n')[2], 'This commit is in the folder already.');

  // A clone whose history is cut knows no distance.
  inSource('checkout', '-q', '--orphan', 'cut');
  inSource('commit', '-q', '--allow-empty', '-m', 'cut');
  made.git('fetch', '-q', source, 'cut:cut');
  assert.equal((await asked('cut')).question.split('\n')[2],
    `The commit installed is ${ids[1].slice(0, 12)}. The history here is cut, and does not say what is between the two.`);

  const broken = target('broken', [{ 'src/commands/version.mjs': () => "throw new Error('not today');" }]);
  refused(await O.jorch('gate', 'ask', 'update', broken), 'bad-version', /not today/);
  const lower = target('lower', [{ 'src/commands/version.mjs': (text) => text.replace('${SCHEMA}', '6') }]);
  refused(await O.jorch('gate', 'ask', 'update', lower), 'older-version', /knows schema 6, and the registry is at 10: it cannot read it/);
  const none = target('none', [{ 'src/commands/update.mjs': () => null }]);
  refused(await O.jorch('gate', 'ask', 'update', none), 'older-version', /has no jorch update/);
  refused(await H('gate', 'ask', 'update', 'HEAD'), 'no-session');
  await project.launch();
  refused(await S.jorch('gate', 'ask', 'update', 'HEAD'), 'not-orchestrator');
  assert.equal((await O.jorch('gate', 'ask', 'update')).code, 2);
  assert.equal((await O.jorch('gate', 'ask', 'update', 'HEAD', '--repo', 'repo')).code, 2);
  assert.deepEqual(leftIn(project.state), []);
});

// ---- A process of the former code ----

const hidden = "UPDATE meta SET schema = 99, tool = '99.0.0'";
// Its clock goes on a hundred times as fast, across what replaces it too. Each start leaves a line.
const fast = (log) => {
  const from = Date.now();
  return preload(`import { appendFileSync } from 'node:fs';
const now = Date.now;
Date.now = () => ${from} + (now() - ${from}) * 100;
if (process.argv[2] === 'wait' || process.argv[2] === 'hook') appendFileSync(${JSON.stringify(log)}, process.pid + '\\n');`);
};
const linesIn = (file) => readFileSync(file, 'utf8').trim().split('\n');

test('a wait whose folder stays older than the registry replaces itself for a minute, then ends without a word', async (t) => {
  const project = await startProject(t);
  const log = join(project.root, 'starts');
  onFile(project.state, hidden);
  const { code, stdout, stderr } = await project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('wait', '--hook', '90000', fast(log));
  assert.deepEqual([code, stdout, stderr], [0, '', '']);
  const starts = linesIn(log);
  assert.equal(new Set(starts).size, 1, 'one process');
  assert.ok(starts.length === 2 || starts.length === 3, `at once, then after a second: ${starts.length}`);
});

test('a hook whose folder stays older than the registry starts itself again once, and no more', async (t) => {
  const project = await startProject(t);
  const log = join(project.root, 'starts');
  onFile(project.state, hidden);
  const input = JSON.stringify({ session_id: 'x', transcript_path: 'x', hook_event_name: 'Stop' });
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...fast(log) };
  const { code, stdout, stderr } = await project.jorch(['hook'], { input, env });
  assert.deepEqual([code, stdout, stderr, linesIn(log).length], [0, '', '', 2]);
});

test('a hook beside a registry that nobody upgrades gives up after its patience', async (t) => {
  const project = await startProject(t);
  await project.launch();
  onFile(project.state, 'UPDATE meta SET schema = 6');
  const input = JSON.stringify({ session_id: 'x', transcript_path: 'x', hook_event_name: 'Stop' });
  const log = join(project.root, 'starts');
  const { code, stderr } = await project.jorch(['hook'], { input, env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...fast(log) } });
  assert.deepEqual([code, stderr, linesIn(log).length], [0, '', 1]);
});
