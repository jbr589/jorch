import { makeRepo, PROJECT, run, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { test } from 'node:test';
import { cleanEnv, heavyOf, heldOf, loadAdapters, memoryOf, pushOf, readProject, restartCommand, runGit, stateDir } from '../src/config.mjs';
import { openRegistry } from '../src/registry.mjs';
import { slotsOf } from '../src/slots.mjs';

const refused = (code) => (error) => error.name === 'Error' && error.code === code;

test('the state folder comes from JORCH_STATE_DIR, else XDG_STATE_HOME, else the home folder', () => {
  assert.equal(stateDir({ JORCH_STATE_DIR: '/a', XDG_STATE_HOME: '/b' }), '/a');
  assert.equal(stateDir({ XDG_STATE_HOME: '/b' }), '/b/jorch');
  assert.equal(stateDir({}), join(homedir(), '.local/state/jorch'));
});

test('the command that starts the orchestrator again gives its words to a shell, whatever its paths hold', () => {
  const words = (row) => {
    const script = `jorch() { printf '%s\\n' "$@"; }\n${restartCommand({ permission_mode: 'manual', ...row })}`;
    return execFileSync('sh', ['-c', script], { encoding: 'utf8' }).trimEnd().split('\n');
  };
  const [repo, key] = ["/my code/it's  $HOME/repo", "/my keys/the key's file"];
  assert.deepEqual(words({ repo, key_file: null }), ['start', repo, '--permission-mode', 'manual', '--replace']);
  assert.deepEqual(words({ repo, key_file: key }),
    ['start', repo, '--permission-mode', 'manual', '--api-key-file', key, '--replace']);
});

test('the clean environment is a closed list', (t) => {
  const before = { ...process.env };
  t.after(() => {
    process.env = before;
  });
  const set = { JORCH_SESSION: 'S1', GIT_DIR: '/x', NODE_TEST_CONTEXT: 'child', NODE_OPTIONS: '--x', LC_ALL: 'C', TERM: 'dumb' };
  Object.assign(process.env, set, { XDG_RUNTIME_DIR: '/run/x' });
  const allowed = ['HOME', 'LANG', 'LC_ALL', 'PATH', 'SHELL', 'TERM', 'TMPDIR', 'USER', 'XDG_RUNTIME_DIR'];
  const env = cleanEnv();
  assert.deepEqual(Object.keys(env).filter((name) => !allowed.includes(name) && !name.startsWith('LC_')), []);
  assert.equal(env.LC_ALL, 'C');
  assert.equal(env.XDG_RUNTIME_DIR, '/run/x');
  assert.equal(cleanEnv({ JORCH_SESSION: 'S2' }).JORCH_SESSION, 'S2');
});

test('the project file is read at the given commit, not in the checkout', (t) => {
  const { repo, git, commit } = makeRepo(t);
  const old = git('rev-parse', 'dev');
  const changed = commit({ 'jorch.json': JSON.stringify({ ...PROJECT, prepare: ['make'] }) });
  writeFileSync(join(repo, 'jorch.json'), 'not even JSON');
  assert.deepEqual(readProject(repo, old), PROJECT);
  assert.deepEqual(readProject(repo, changed).prepare, ['make']);
});

test('a project file that is missing or wrong is refused', (t) => {
  const { repo, git, commit } = makeRepo(t);
  assert.throws(() => readProject(repo, git('rev-parse', 'main')), refused('no-project-file'));
  const { test: tests, ...noTest } = PROJECT;
  const { prepare, ...noPrepare } = PROJECT;
  const cases = {
    'not JSON': '{',
    'not an object': 'null',
    'unknown key': JSON.stringify({ ...PROJECT, extra: 1 }),
    'unknown test key': JSON.stringify({ ...PROJECT, test: { ...tests, extra: 1 } }),
    'a test key out of its place': JSON.stringify({ ...noTest, 'test.command': tests.command, 'test.match': tests.match }),
    'no test': JSON.stringify(noTest),
    'no prepare': JSON.stringify(noPrepare),
    'a command as a string': JSON.stringify({ ...PROJECT, prepare: 'npm ci' }),
    'an empty command': JSON.stringify({ ...PROJECT, test: { ...tests, command: [] } }),
    'a word that is not a string': JSON.stringify({ ...PROJECT, notCode: [1] }),
  };
  for (const [name, text] of Object.entries(cases)) {
    const at = commit({ 'jorch.json': text }, name);
    assert.throws(() => readProject(repo, at), refused('bad-project-file'), name);
  }
});

test('documents, what a framing may land, is a list that may be left out', (t) => {
  const { repo, commit } = makeRepo(t);
  const at = (documents) => commit({ 'jorch.json': JSON.stringify({ ...PROJECT, documents }) }, JSON.stringify(documents));
  assert.deepEqual(readProject(repo, at(['docs/**/*.md'])).documents, ['docs/**/*.md']);
  assert.deepEqual(readProject(repo, at([])).documents, []);
  for (const wrong of ['docs/**', [1], [''], null]) assert.throws(() => readProject(repo, at(wrong)), refused('bad-project-file'));
});

test('texts, the command played on a text before it lands, is a command that may be left out', (t) => {
  const { repo, commit } = makeRepo(t, { 'jorch.json': JSON.stringify(PROJECT) });
  const at = (texts) => commit({ 'jorch.json': JSON.stringify({ ...PROJECT, texts }) }, JSON.stringify(texts));
  assert.deepEqual(readProject(repo, at(['node', 'check.mjs'])).texts, ['node', 'check.mjs']);
  for (const wrong of [[], 'node check.mjs', [1], [''], null]) {
    assert.throws(() => readProject(repo, at(wrong)), refused('bad-project-file'), JSON.stringify(wrong));
  }
});

test('suite, the whole suite played on the merge of a run, is a command that may be left out', (t) => {
  const { repo, commit } = makeRepo(t);
  const at = (suite) => commit({ 'jorch.json': JSON.stringify({ ...PROJECT, suite }) }, JSON.stringify(suite) ?? 'none');
  assert.deepEqual(readProject(repo, at(['npm', 'test'])).suite, ['npm', 'test']);
  assert.equal(readProject(repo, at(undefined)).suite, undefined);
  for (const wrong of [[], 'npm test', [1], [''], null]) {
    assert.throws(() => readProject(repo, at(wrong)), refused('bad-project-file'), JSON.stringify(wrong));
  }
});

test('a pattern that no file can match is refused by name, not the forms that look like one', (t) => {
  const { repo, commit } = makeRepo(t);
  const at = (key, glob) => {
    const project = structuredClone({ ...PROJECT, documents: [] });
    (key === 'match' ? project.test.match : project[key]).push(glob);
    return commit({ 'jorch.json': JSON.stringify(project) }, `${key} ${glob}`);
  };
  const dead = ['!docs/secret/**', './test/*.test.mjs', '/docs/**', '../docs/**', 'docs/', '!!a.md'];
  for (const key of ['match', 'notCode', 'documents']) for (const glob of dead) {
    assert.throws(() => readProject(repo, at(key, glob)), (error) => refused('bad-project-file')(error) && error.message.includes(` ${glob} `));
  }
  for (const glob of ['!(vendor)/**', '.github/**', '**', 'LICENSE', '.gitignore', 'a/./b.md']) readProject(repo, at('notCode', glob));
});

test('a framing of this repository lands its documentation and its plans, never a script, a test nor a sheet', (t) => {
  const { repo, commit } = makeRepo(t);
  const own = readFileSync(new URL('../jorch.json', import.meta.url), 'utf8');
  const { documents } = readProject(repo, commit({ 'jorch.json': own }));
  const lands = (file) => documents.some((glob) => matchesGlob(file, glob));
  const [yes, no] = [['docs/plans/new.md', 'docs/spec/model.md', 'docs/registry.md', 'README.md'], [
    ...['src/report.mjs', 'scripts/check.mjs', 'docs/script.mjs', 'test/plan.test.mjs', 'test/fixtures/a.md', 'package.json'],
    ...['setup/model-policy.toml', '.claude/commands/run.md', '.claude/agents/test.md', 'jorch.json'],
  ]];
  assert.deepEqual([...yes, ...no].filter(lands), yes);
});

test('looking at a checkout takes no lock: a commit of its session must not fail meanwhile', (t) => {
  const { repo, git } = makeRepo(t);
  // git writes the index by renaming index.lock over it: a new inode. Its time would not do, a file clock is coarse.
  const index = () => statSync(join(repo, '.git/index'), { bigint: true }).ino;
  git('checkout', '-q', 'dev');
  utimesSync(join(repo, 'jorch.json'), 1, 1); // git would write down that it is unchanged
  const before = index();
  assert.equal(runGit(repo, ['status', '--porcelain']).stdout, '');
  assert.equal(index(), before);
  git('status');
  assert.notEqual(index(), before, 'nothing to write down: this test proves nothing');
});

test('the adapters are the module named by JORCH_ADAPTERS', async (t) => {
  const file = join(tempDir(t), 'fake.mjs');
  writeFileSync(file, 'export const harness = "fake";');
  process.env.JORCH_ADAPTERS = file;
  t.after(() => delete process.env.JORCH_ADAPTERS);
  assert.equal((await loadAdapters()).harness, 'fake');
});

test('a wrong command is a usage error, a refusal has its own code and one line', async (t) => {
  const { state, jorch } = makeRepo(t);
  for (const args of [[], ['nothing'], ['../cli'], ['export', '--nothing'], ['export', 'extra']]) {
    const { code, stderr } = await jorch(args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^usage: /);
  }
  // Each verb but the hook, which never complains, gives its own usage, before it opens anything.
  const verbs = readdirSync(join(import.meta.dirname, '../src/commands')).map((name) => name.replace('.mjs', ''));
  for (const verb of verbs.filter((name) => name !== 'hook')) {
    const { code, stderr } = await jorch([verb, ...'a b c d'.split(' ')]);
    assert.deepEqual([code, stderr.startsWith(`usage: jorch ${verb}`)], [2, true], stderr);
  }
  const { code, stdout, stderr } = await jorch(['export']);
  assert.equal(code, 3);
  assert.equal(stdout, '');
  assert.match(stderr, /^refused: no-registry: [^\n]+\n$/);
  assert.equal(existsSync(state), false, 'a read creates nothing');
});

test('an internal error exits 1', async (t) => {
  const { state, jorch, registry } = makeRepo(t);
  registry();
  writeFileSync(join(state, 'registry.db'), 'this is not a database, and it is long enough to be read as one'.repeat(20));
  const { code, stderr } = await jorch(['export']);
  assert.equal(code, 1);
  assert.doesNotMatch(stderr, /^(refused|usage):/);
});

test('the suites give the same result, and write nothing outside, inside a session of jorch', async (t) => {
  if (process.env.INNER_RUN) return;
  const dir = tempDir(t);
  const elsewhere = join(dir, 'state');
  openRegistry({ dir: elsewhere }).close();
  const before = readdirSync(elsewhere);
  const git = join(dir, 'nowhere');
  const env = { INNER_RUN: '1', JORCH_SESSION: 'S1', JORCH_ATTEMPT: '7', JORCH_STATE_DIR: elsewhere, GIT_DIR: git, GIT_WORK_TREE: git };
  const files = ['registry', 'config'].map((name) => join(import.meta.dirname, `${name}.test.mjs`));
  const { code, stdout } = await run(process.execPath, ['--test', ...files], { env });
  assert.equal(code, 0, stdout);
  const { stdout: rows } = await run(process.execPath, [join(import.meta.dirname, '../src/cli.mjs'), 'export'], { env });
  assert.deepEqual(rows.trim().split('\n').map((line) => JSON.parse(line).table), ['meta'], 'nothing was written there');
  assert.deepEqual(readdirSync(elsewhere), before);
});

test('where the trunk of a repository is pushed: read at each call, whole or refused, and nothing without the setting', (t) => {
  const { state } = makeRepo(t);
  const setting = (value) => writeFileSync(join(state, 'config.json'), JSON.stringify(value));
  const good = { remote: 'origin', address: 'git@forge.example:acme/widget.git', forge: 'gitlab' };
  assert.equal(pushOf(state, 'repo'), undefined, 'no state folder yet');
  mkdirSync(state);
  for (const value of [{}, { slots: 0 }, { push: {} }, { push: { other: good } }, { push: { other: 'wrong' } }]) {
    setting(value);
    assert.equal(pushOf(state, 'repo'), undefined, JSON.stringify(value));
  }
  for (const forge of ['gitlab', 'github', 'none']) {
    setting({ slots: 'wrong', push: { repo: { ...good, forge } } });
    assert.deepEqual(pushOf(state, 'repo'), { ...good, forge });
  }
  const wrong = [null, 'origin', { ...good, remote: 1 }, { ...good, address: ' ' }, { ...good, forge: 'other' }, { remote: 'origin' }];
  const named = (error) => error.code === 'bad-config' && error.message.startsWith(`push in ${join(state, 'config.json')} must give { "repo": `);
  for (const push of [null, 3, 'origin', [good], ...wrong.map((repo) => ({ repo }))]) {
    setting({ push });
    assert.throws(() => pushOf(state, 'repo'), named, JSON.stringify(push));
  }
  writeFileSync(join(state, 'config.json'), '{ "push": ');
  assert.throws(() => pushOf(state, 'repo'), refused('bad-config'));
});

test('what the remote holds is read in the file of its repository; one that cannot be read counts as missing', (t) => {
  const { state } = makeRepo(t);
  assert.deepEqual(heldOf(state, 'repo'), {});
  mkdirSync(join(state, 'push'), { recursive: true });
  const seen = { folder: '/r', trunk: 'dev', address: 'a', commit: 'f'.repeat(40) };
  writeFileSync(join(state, 'push/repo.json'), JSON.stringify(seen));
  assert.deepEqual([heldOf(state, 'repo'), heldOf(state, 'web')], [seen, {}]);
  for (const text of ['', '{"commit": ', 'null']) {
    writeFileSync(join(state, 'push/repo.json'), text);
    assert.deepEqual(heldOf(state, 'repo'), {}, text);
  }
});

test('a wrong `heavy` is left out, key by key, and named in one line; the other keys are judged as before', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'config.json');
  const right = { places: 1, busy: null, free: null, wrong: null };
  assert.deepEqual(heavyOf(dir), right, 'no file');
  const places = (value) => `heavy.places must be a whole number above 0, not ${value}`;
  const busy = (value) => `heavy.busy must be a command, a list of words, not ${value}`;
  const object = (value) => `it must be { "places", "busy", "free" }, not ${value}`;
  const words = ['docker', 'ps', '-q'];
  for (const [heavy, found, wrong] of [
    [undefined, {}, null],
    [{}, {}, null],
    [{ places: 3, busy: words }, { places: 3, busy: words }, null],
    [{ places: 0, busy: words }, { busy: words }, places('0')],
    [{ places: 1.5 }, {}, places('1.5')],
    [{ places: '2' }, {}, places('"2"')],
    [{ places: null }, {}, places('null')],
    [{ places: 2, busy: 'docker ps' }, { places: 2 }, busy('"docker ps"')],
    [{ places: 2, busy: [] }, { places: 2 }, busy('[]')],
    [{ places: 2, busy: ['docker', 1] }, { places: 2 }, busy('["docker",1]')],
    [{ busy: null }, {}, busy('null')],
    [{ places: 2, place: 3 }, { places: 2 }, 'heavy.place is not a setting'],
    [{ places: -1, busy: 1 }, {}, `${places('-1')}; ${busy('1')}`],
  ]) {
    writeFileSync(file, JSON.stringify({ slots: 4, heavy }));
    assert.deepEqual(heavyOf(dir), { ...right, ...found, wrong: wrong && `${file}: ${wrong}: left out` }, JSON.stringify(heavy));
    assert.equal(slotsOf(dir), 4);
  }
  for (const heavy of [null, 2, [], ['docker']]) {
    writeFileSync(file, JSON.stringify({ heavy }));
    assert.deepEqual(heavyOf(dir), { ...right, wrong: `heavy is left out: ${object(JSON.stringify(heavy))}` });
  }
  writeFileSync(file, JSON.stringify({ slots: 0, heavy: { places: 2 } }));
  assert.deepEqual(heavyOf(dir), { ...right, places: 2 }, 'a wrong slots is nothing to it');
  assert.throws(() => slotsOf(dir), refused('bad-config'));
  for (const [text, why] of [['{ "heavy":', 'cannot be read: '], ['', 'cannot be read: '], ['[]', 'must hold a JSON object']]) {
    writeFileSync(file, text);
    const { wrong, ...rest } = heavyOf(dir);
    assert.deepEqual(rest, { places: 1, busy: null, free: null });
    assert.ok(wrong.startsWith(`heavy is left out: ${file} ${why}`) && !wrong.includes('\n'), wrong);
  }
});

const G = 1024 ** 3;

test('`heavy.free` takes the forms of `memory.total`; a wrong one is left out and named, and the other keys of `heavy` hold', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'config.json');
  const of = (heavy, machine = 16 * G) => {
    writeFileSync(file, JSON.stringify({ heavy }));
    return heavyOf(dir, machine);
  };
  const kept = { places: 4, busy: ['x'] };
  for (const [free, bytes] of [['8G', 8 * G], ['1G', G], ['1024M', G], ['25%', 4 * G], ['100%', 16 * G], ['none', null]]) {
    assert.deepEqual(of({ ...kept, free }), { ...kept, free: bytes, wrong: null }, free);
  }
  assert.equal(heavyOf(dir).free, null, 'the last one: none');
  writeFileSync(file, '{ "heavy": { "free": "50%" } }');
  assert.equal(heavyOf(dir).free, Math.floor(totalmem() / 2), 'of the memory of this machine');
  const form = 'a percentage from "1%" to "100%", a size in "G" or "M", or "none", that gives 1 GB at least';
  for (const free of ['8', 8, '8g', '8GB', '101%', '1023M', '0G', '6%', '', null, true, ['8G']]) {
    const wrong = `${file}: heavy.free must be ${form}, not ${JSON.stringify(free)}: left out`;
    assert.deepEqual(of({ ...kept, free }), { ...kept, free: null, wrong }, JSON.stringify(free));
  }
});

test('the limits of memory: 40% and 60% of the machine without a setting, never less than 1 GB, and each form of a setting', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'config.json');
  const of = (memory, machine = 8 * G) => {
    writeFileSync(file, JSON.stringify({ slots: 4, memory }));
    return memoryOf(dir, machine);
  };
  const share = (percent) => Math.floor((8 * G * percent) / 100);
  const right = { session: share(40), total: share(60), wrong: null };
  assert.deepEqual(memoryOf(dir, 8 * G), right, 'no file');
  assert.deepEqual(of(undefined, 2 * G), { session: G, total: Math.floor((2 * G * 60) / 100), wrong: null }, 'a small machine');
  assert.deepEqual(of(undefined, 1.5 * G), { session: G, total: G, wrong: null });
  for (const [memory, found] of [
    [{}, {}],
    [{ session: '12G' }, { session: 12 * G }],
    [{ total: '1536M' }, { total: 1.5 * G }],
    [{ session: '1024M', total: '1G' }, { session: G, total: G }],
    [{ session: '13%' }, { session: share(13) }],
    [{ session: '100%', total: '50%' }, { session: 8 * G, total: 4 * G }],
    [{ session: 'none' }, { session: null }],
    [{ total: 'none' }, { total: null }],
    [{ session: 'none', total: 'none' }, { session: null, total: null }],
  ]) assert.deepEqual(of(memory), { ...right, ...found }, JSON.stringify(memory));
});

test('a wrong setting of memory is named in one line, and its key counts as left out', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'config.json');
  const defaults = { session: Math.floor((8 * G * 40) / 100), total: Math.floor((8 * G * 60) / 100) };
  const form = 'a percentage from "1%" to "100%", a size in "G" or "M", or "none", that gives 1 GB at least';
  const must = (key, value) => `memory.${key} must be ${form}, not ${value}`;
  const object = (value) => `it must be { "session", "total" }, not ${value}`;
  for (const [memory, found, wrong] of [
    [{ session: '1023M' }, {}, must('session', '"1023M"')],
    [{ total: '12%' }, {}, must('total', '"12%"')], // less than 1 GB of 8
    [{ session: '101%' }, {}, must('session', '"101%"')],
    [{ session: '0%' }, {}, must('session', '"0%"')],
    [{ session: '12' }, {}, must('session', '"12"')],
    [{ session: '12g' }, {}, must('session', '"12g"')],
    [{ session: '1.5G' }, {}, must('session', '"1.5G"')],
    [{ session: '1T' }, {}, must('session', '"1T"')],
    [{ session: 12 }, {}, must('session', '12')],
    [{ session: null }, {}, must('session', 'null')],
    [{ session: ['2G'] }, {}, must('session', '["2G"]')],
    [{ total: '99999999999999999G' }, {}, must('total', '"99999999999999999G"')],
    [{ session: '2G', total: 'lots' }, { session: 2 * G }, must('total', '"lots"')],
    [{ sessions: '2G', total: '2G' }, { total: 2 * G }, 'memory.sessions is not a setting'],
    [{ session: 'x', total: 'y' }, {}, `${must('session', '"x"')}; ${must('total', '"y"')}`],
  ]) {
    writeFileSync(file, JSON.stringify({ memory }));
    const line = `${file}: ${wrong}: left out`;
    assert.deepEqual(memoryOf(dir, 8 * G), { ...defaults, ...found, wrong: line }, JSON.stringify(memory));
  }
  for (const memory of ['2G', ['2G'], null]) {
    writeFileSync(file, JSON.stringify({ memory }));
    const line = `memory is left out: ${object(JSON.stringify(memory))}`;
    assert.deepEqual(memoryOf(dir, 8 * G), { ...defaults, wrong: line }, JSON.stringify(memory));
  }
  writeFileSync(file, '{');
  const broken = memoryOf(dir, 8 * G);
  assert.deepEqual([broken.session, broken.total], [defaults.session, defaults.total]);
  assert.match(broken.wrong, /^memory is left out: .*config\.json cannot be read: [^\n]*$/);
});
