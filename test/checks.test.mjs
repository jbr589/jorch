// The repository checks, run as commands on a temporary repository, and the imports of src/, which make no circle. Planted texts are
// built by joining: written whole, they would be findings of the real check in this very file.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { test } from 'node:test';

const SCRIPTS = join(import.meta.dirname, '..', 'scripts');
// Without NODE_TEST_CONTEXT, a `node --test` started from here plays its files. The git settings of the user do not reach the tests.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|JORCH_|CI$|NODE_TEST_CONTEXT$)/.test(name))),
  GIT_CONFIG_GLOBAL: '/dev/null',
};

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'jorch-checks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'repo');
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir, env });
  execFileSync('git', ['add', '-A'], { cwd: dir, env });
  return dir;
}

function run(script, dir, extra = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(SCRIPTS, script)], {
    cwd: dir, env: { ...env, ...extra }, encoding: 'utf8',
  });
  return { status, output: stdout + stderr };
}

// Outside the repository, as in CI.
function terms(dir, text) {
  const file = join(dir, '..', 'terms.txt');
  writeFileSync(file, text);
  return { JORCH_PRIVATE_TERMS: file };
}

const planted = [
  ['home-path', ['cd /ho', 'me/someone/work']],
  ['home-path', ['file:///ho', 'me/someone']],
  ['home-path', ['open /Us', 'ers/someone/work']],
  ['home-path', ['cat /ro', 'ot/.profile']],
  ['home-path', ['C:\\Us', 'ers\\someone']],
  ['home-path', ['projects/-ho', 'me-someone-work']],
  ['email', ['write to some.one', '@mail.somewhere.net now']],
  ['private-host', ['ping 10.', '1.2.3']],
  ['private-host', ['ping 172.', '20.0.1']],
  ['private-host', ['ping 192.', '168.1.10:8080']],
  ['private-host', ['ping 100.', '101.1.1']],
  ['private-host', ['ping fd', '12:3456::1']],
  ['private-host', ['ssh box', '.lan']],
  ['private-host', ['https://forge', '.internal/group']],
  ['private-host', ['curl box', '.local:8080']],
  ['private-host', ['http://box', ':3000/']],
];
for (const [rule, parts] of planted) {
  test(`content: ${rule} found in "${parts.join('|')}"`, (t) => {
    const { status, output } = run('check-content.mjs', repo(t, { 'src/a.mjs': `fine\n${parts.join('')}\n` }));
    assert.equal(status, 1);
    assert.match(output, new RegExp(`^src/a\\.mjs:2: ${rule}$`, 'm'));
    assert.ok(!output.includes(parts.join('')), 'the text found is not printed');
  });
}

test('content: ordinary code gives no finding', (t) => {
  const { status, output } = run('check-content.mjs', repo(t, {
    'src/a.mjs': [
      'npm i package@1.2.3 @scope/name@1.2.3-beta.rc', 'git clone git@github.com:group/project.git',
      'git config user.email test@example.com', 'a@jorch.test', 'systemctl status user@1000.service',
      '~/.local/state/jorch', '$HOME/work', 'join(root, "home", "x")', 'https://example.org/home/page',
      'http://127.0.0.1:80 http://localhost:80', 'config.local ?? state.internal', '.claude/settings.local.json', 'node 24.15.0.1',
      'on 2026-01-02',
    ].join('\n'),
  }));
  assert.equal(output.replace(/^check-content: .*\n/m, ''), '');
  assert.equal(status, 0);
});

test('content: a date is refused in the spec and the plans only', (t) => {
  const day = ['2026-', '01-02'].join('');
  const { status, output } = run('check-content.mjs', repo(t, {
    'docs/spec/a.md': day, 'docs/plans/b.md': day, 'docs/guide.md': day, [`docs/plans/${day}.md`]: '',
  }));
  assert.equal(status, 1);
  assert.match(output, /^docs\/spec\/a\.md:1: iso-date$/m);
  assert.match(output, /^docs\/plans\/b\.md:1: iso-date$/m);
  assert.match(output, /-02\.md:0: iso-date$/m);
  assert.match(output, / 3 findings/);
});

test('content: LICENSE is exempt from the e-mail rule only', (t) => {
  const text = `me${'@'}somewhere.net\n/ho${'me/someone'}\n`;
  const { status, output } = run('check-content.mjs', repo(t, { LICENSE: text, 'docs/LICENSE': text }));
  assert.equal(status, 1);
  assert.doesNotMatch(output, /^LICENSE:\d+: email/m);
  assert.match(output, /^LICENSE:2: home-path$/m);
  assert.match(output, /^docs\/LICENSE:1: email$/m);
});

test('content: a file not added yet and the target of a link are read', (t) => {
  const dir = repo(t, {});
  writeFileSync(join(dir, 'new.md'), `/ho${'me/someone'}`);
  symlinkSync(`/ho${'me/someone/file'}`, join(dir, 'link'));
  const { output } = run('check-content.mjs', dir);
  assert.match(output, /^new\.md:1: home-path$/m);
  assert.match(output, /^link:1: home-path$/m);
});

test('private terms: a finding gives the place, never the pattern nor the text', (t) => {
  const dir = repo(t, { 'a.md': 'one\nabout Zebrafish\n', 'docs/zebrafish.md': 'fine\nzebrafish\n' });
  const { status, output } = run('check-content.mjs', dir, terms(dir, '\r\nzebra\\p{L}+\r\n'));
  assert.equal(status, 1);
  assert.match(output, /^a\.md:2: private-term$/m);
  assert.match(output, /^\(name withheld, entry 2 of git ls-files\):0: private-term$/m);
  assert.match(output, / 3 findings, 1 private patterns/);
  assert.doesNotMatch(output, /zebra|p\{L/i);
});

test('private terms: an empty line matches nothing', (t) => {
  const dir = repo(t, { 'a.md': 'some text\n\n' });
  const { status, output } = run('check-content.mjs', dir, { CI: 'true', ...terms(dir, '\n\nabsent\n \n') });
  assert.equal(status, 0, output);
  assert.match(output, / 0 findings, 1 private patterns/);
});

test('private terms: an invalid pattern fails and is named by its line only', (t) => {
  const dir = repo(t, { 'a.md': 'fine' });
  const { status, output } = run('check-content.mjs', dir, terms(dir, 'fine too\n\nzebra(\n'));
  assert.equal(status, 1);
  assert.match(output, /invalid pattern at line 3 /);
  assert.doesNotMatch(output, /zebra/);
});

test('private terms: without the file, a failure in CI and a clear notice elsewhere', (t) => {
  const dir = repo(t, { 'a.md': 'fine' });
  const local = run('check-content.mjs', dir);
  assert.equal(local.status, 0);
  assert.match(local.output, /private terms NOT checked/);
  assert.equal(run('check-content.mjs', dir, { CI: 'true' }).status, 1);
  assert.equal(run('check-content.mjs', dir, { CI: 'true', ...terms(dir, '\n') }).status, 1, 'a file without any pattern');
  const absent = run('check-content.mjs', dir, { JORCH_PRIVATE_TERMS: join(dir, 'zebra') });
  assert.equal(absent.status, 1);
  assert.doesNotMatch(absent.output, /zebra/);
});

test('publication gate: green only with a public license, listed files and clean content', (t) => {
  const lists = JSON.stringify({ public: ['LICENSE', 'publish.json', 'docs/**'], private: ['docs/plans/**'] });
  const files = { LICENSE: 'MIT License\n', 'publish.json': lists, 'docs/a.md': 'fine', 'docs/plans/b.md': 'fine' };
  const gate = (changes, withTerms = true) => {
    const dir = repo(t, { ...files, ...changes });
    return run('check-publish.mjs', dir, withTerms ? terms(dir, 'zebra') : {});
  };
  const green = gate({});
  assert.equal(green.status, 0, green.output);
  assert.match(green.output, /3 public files, 1 private/);
  for (const [changes, reason] of [
    [{ 'notes.txt': 'fine' }, /^notes\.txt: in neither list/m],
    [{ LICENSE: 'All rights reserved.\nNot the MIT License\n' }, /^LICENSE: not a public license/m],
    [{ 'docs/a.md': 'a zebra' }, /^content check: failed/m],
  ]) {
    const red = gate(changes);
    assert.equal(red.status, 1);
    assert.match(red.output, reason);
  }
  assert.equal(gate({}, false).status, 1, 'private terms that cannot be checked');
});

// The static imports of a module, `export ... from` included, read in its text: the paths as they are written. Not `import(...)`, which
// ties nothing when the modules load.
const IMPORT = /(?:^|;)\s*(?:import|export)\b(?:(?:\/\/.*\n|\/\*[^]*?\*\/|[^'";/])*\bfrom)?\s*(['"])(\.[^'"]+)\1/gm;

// The first circle of imports among these modules, { path: text }, as `a > b > a`; null when there is none.
function circle(modules) {
  const seen = new Set();
  const look = (file, way) => {
    if (way.includes(file)) return [...way.slice(way.indexOf(file)), file].join(' > ');
    if (seen.has(file) || !Object.hasOwn(modules, file)) return null;
    seen.add(file);
    for (const [, , path] of modules[file].matchAll(IMPORT)) {
      const found = look(posix.join(posix.dirname(file), path), [...way, file]);
      if (found) return found;
    }
    return null;
  };
  for (const file of Object.keys(modules)) {
    const found = look(file, []);
    if (found) return found;
  }
  return null;
}

test('no module of src/ imports itself, directly or through others', () => {
  const root = join(SCRIPTS, '..');
  const files = globSync('src/**/*.mjs', { cwd: root }).sort();
  const modules = Object.fromEntries(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]));
  assert.ok(modules['src/commands/start.mjs'], 'the modules are read');
  const found = circle(modules);
  assert.equal(found, null, `a circle of imports: ${found}`);
});

test('a circle is seen through each form of static import, its modules in order; an import at run time makes none', () => {
  const others = { 'src/a.mjs': "import './b.mjs';\n", 'src/b.mjs': "import { c } from './sub/c.mjs';\n" };
  const back = (text) => circle({ ...others, 'src/sub/c.mjs': text });
  for (const text of [
    "import { a } from '../a.mjs';", 'import a from "../a.mjs";', "import * as a from '../a.mjs';", "import '../a.mjs';",
    "import x, { a } from '../a.mjs';", "export { a } from '../a.mjs';", "export * from '../a.mjs';", "export * as a from '../a.mjs';",
    "import'../a.mjs';", "// First.\nimport { a } from '../a.mjs';", "import { a /* it's here */ } from '../a.mjs';",
    "import {\n  a, // it's here\n  b,\n} from '../a.mjs';", "export {\n  a,\n  b,\n} from '../a.mjs';",
    "import { x } from 'node:x'; import { a } from '../a.mjs';",
    "import { x } from './x.mjs';\n\nexport const y = 1;\nimport { a } from '../a.mjs';",
  ]) assert.equal(back(text), 'src/a.mjs > src/b.mjs > src/sub/c.mjs > src/a.mjs', text);
  assert.equal(back("import { c } from './c.mjs';"), 'src/sub/c.mjs > src/sub/c.mjs', 'itself');
  assert.equal(back("import { b } from '../b.mjs';"), 'src/b.mjs > src/sub/c.mjs > src/b.mjs', 'without the module that leads to it');
  for (const text of [
    "const { a } = await import('../a.mjs');", "export const a = '../a.mjs';", "// import { a } from '../a.mjs';",
    "import { a } from '../a.mjs.bak';", "import { a } from './a.mjs';", "import 'c.mjs';", "import {\n  a, // from '../a.mjs'\n} from './a.mjs';",
    "export const a = b // from '../a.mjs'\n", "export const a = 1;\nconst text = `from '../a.mjs'`;", "export const a = 'x' + `from '../a.mjs'`;", '',
  ]) assert.equal(back(text), null, text);
  // Reached twice, and no circle.
  assert.equal(circle({ 'a.mjs': "import './b.mjs';\nimport './c.mjs';", 'b.mjs': "import './c.mjs';", 'c.mjs': '' }), null);
});

// `npm run check`, scripts/check.mjs.
const FIXED = [
  'test/agents.test.mjs', 'test/checks.test.mjs', 'test/concepts.test.mjs', 'test/e2e/coverage.test.mjs', 'test/e2e/nominal.test.mjs',
  'test/e2e/red.test.mjs', 'test/names.test.mjs', 'test/plan.test.mjs', 'test/version.test.mjs',
];
// A test that says by its name that its file has been played.
const played = (file, body = '') => `import { test } from 'node:test';\ntest('ran ${file}', () => {${body}});\n`;
const suite = (...files) => Object.fromEntries(files.map((file) => [file, played(file)]));

function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
}

const gitIn = (dir) => (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: 'pipe' }).trim();

// A repository on the branch `work`, made from `dev`, with the files of the fixed list and `files`.
function project(t, files = {}) {
  const dir = repo(t, {});
  const git = gitIn(dir);
  const commit = (changes = {}) => {
    write(dir, changes);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  const config = { 'user.name': 'test', 'user.email': 'test', 'commit.gpgsign': 'false', 'core.hooksPath': '/dev/null' };
  for (const [key, value] of Object.entries(config)) git('config', key, value);
  git('checkout', '-q', '-b', 'dev');
  commit({ ...suite(...FIXED), ...files });
  git('checkout', '-q', '-b', 'work');
  return { dir, git, commit };
}

// What `check.mjs` says, and the test files that it has played, as their tests say.
function check(dir, args = [], extra = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(SCRIPTS, 'check.mjs'), ...args], {
    cwd: dir, env: { ...env, LC_ALL: 'C', ...extra }, encoding: 'utf8', timeout: 60_000,
  });
  const ran = [...new Set([...stdout.matchAll(/ran (test\/[\w./-]+\.test\.mjs)/g)].map(([, file]) => file))].sort();
  const listed = [...stdout.matchAll(/^  (test\/\S+\.test\.mjs)$/gm)].map(([, file]) => file);
  return { status, stdout, stderr, output: stdout + stderr, ran, listed };
}
const short = (sha) => sha.slice(0, 12);

test('check: it plays the tests tied to the change, committed or not, and says which and what no test is named after', (t) => {
  const code = (name) => `export const ${name} = 1;\n`;
  const src = ['alpha', 'sub/beta', 'gamma', 'loose', 'moved'].map((name) => [`src/${name}.mjs`, code(name.split('/').at(-1))]);
  const { dir, git, commit } = project(t, {
    '.gitignore': 'test/ignored.test.mjs\n', 'src/runner/tabs.conf': 'one\n', ...Object.fromEntries(src),
    ...suite('test/alpha.test.mjs', 'test/alpha-more.test.mjs', 'test/alphabet.test.mjs', 'test/e2e/alpha-run.test.mjs'),
    ...suite('test/beta.test.mjs', 'test/e2e/beta.test.mjs', 'test/gamma.test.mjs', 'test/delta.test.mjs', 'test/moved.test.mjs'),
    ...suite('test/edited.test.mjs', 'test/removed.test.mjs', 'test/epsilon.test.mjs', 'test/trunk.test.mjs', 'test/untouched.test.mjs'),
    ...suite('test/host/alpha.test.mjs', 'test/host/edited.test.mjs'),
  });
  const left = git('rev-parse', 'HEAD');
  // The trunk has moved since: what it holds is not of this change.
  git('checkout', '-q', 'dev');
  commit({ 'src/trunk.mjs': code('trunk') });
  git('checkout', '-q', 'work');
  commit({ 'src/alpha.mjs': code('other'), 'test/host/alpha.test.mjs': played('test/host/alpha.test.mjs', ' ') });
  write(dir, { 'src/sub/beta.mjs': code('staged') });
  git('add', 'src/sub/beta.mjs');
  git('mv', 'src/gamma.mjs', 'src/delta.mjs'); // under both names
  write(dir, {
    'src/moved.mjs': code('unstaged'), 'src/loose.mjs': code('changed'), 'src/runner/tabs.conf': 'two\n',
    'src/epsilon.mjs': code('untracked'), ...suite('test/ignored.test.mjs', 'test/e2e/new.test.mjs'),
    'test/edited.test.mjs': played('test/edited.test.mjs', ' '), 'test/host/edited.test.mjs': played('test/host/edited.test.mjs', ' '),
  });
  unlinkSync(join(dir, 'test/removed.test.mjs'));

  const chosen = [...FIXED, 'test/alpha.test.mjs', 'test/alpha-more.test.mjs', 'test/e2e/alpha-run.test.mjs', 'test/beta.test.mjs',
    'test/e2e/beta.test.mjs', 'test/gamma.test.mjs', 'test/delta.test.mjs', 'test/moved.test.mjs', 'test/epsilon.test.mjs',
    'test/edited.test.mjs', 'test/e2e/new.test.mjs'].sort();
  const said = [
    `check: the tests tied to the change since ${short(left)}, where HEAD left dev`,
    `check: ${chosen.length} of 24 test files:`, ...chosen.map((file) => `  ${file}`),
    'check: changed in src/, with no test file named after it: src/loose.mjs, src/runner/tabs.conf',
    'check: the whole suite is `npm run check:all`', '',
  ].join('\n');
  const listed = check(dir, ['--list']);
  assert.deepEqual([listed.status, listed.stdout, listed.stderr], [0, said, '']);
  const run = check(dir);
  assert.equal(run.status, 0, run.output);
  assert.ok(run.stdout.startsWith(said), run.stdout);
  assert.match(run.stdout, /^check-content: \d+ files, 0 findings/m);
  assert.deepEqual(run.ran, chosen);
});

test('check: a red test or content check ends it, and nothing is played after', (t) => {
  const red = (file) => played(file, " throw new Error('red'); ");
  const { dir } = project(t, { 'src/a.mjs': '\n', 'test/other.test.mjs': red('test/other.test.mjs') });
  write(dir, { 'src/a.mjs': '// changed\n' });
  const green = check(dir);
  assert.equal(green.status, 0, `a red test that is not chosen: ${green.output}`);
  write(dir, { 'test/a.test.mjs': red('test/a.test.mjs') });
  const failed = check(dir);
  assert.equal(failed.status, 1, failed.output);
  assert.ok(failed.ran.includes('test/a.test.mjs'));
  write(dir, { 'test/a.test.mjs': played('test/a.test.mjs'), 'note.txt': `/ho${'me/someone'}` });
  const content = check(dir);
  assert.equal(content.status, 1, content.output);
  assert.match(content.output, /^note\.txt:1: home-path$/m);
  assert.deepEqual(content.ran, []);
  unlinkSync(join(dir, 'note.txt'));
  // The parent of a test file is the `node --test` that check.mjs has started.
  write(dir, { 'test/a.test.mjs': played('test/a.test.mjs', " process.kill(process.ppid, 'SIGKILL'); ") });
  const killed = check(dir);
  assert.equal(killed.status, 1, `a command killed by a signal: ${killed.output}`);
});

test('check: the trunk is the first of dev, origin/dev, main and origin/main', (t) => {
  const trunks = ['dev', 'origin/dev', 'main', 'origin/main'];
  const { dir, git, commit } = project(t);
  git('branch', '-q', '-D', 'dev');
  const bases = trunks.map((name, index) => commit({ [`src/c${index}.mjs`]: '\n' })).reverse();
  commit({ 'src/last.mjs': '\n' });
  const ref = (name) => (name.startsWith('origin/') ? `refs/remotes/${name}` : `refs/heads/${name}`);
  trunks.forEach((name, index) => git('update-ref', ref(name), bases[index]));
  git('tag', 'dev', 'HEAD'); // a tag is not a trunk
  for (const [index, name] of trunks.entries()) {
    const { stdout } = check(dir, ['--list']);
    assert.ok(stdout.startsWith(`check: the tests tied to the change since ${short(bases[index])}, where HEAD left ${name}\n`), stdout);
    git('update-ref', '-d', ref(name));
  }
  assert.match(check(dir, ['--list']).stdout, /^check: everything is played: the change cannot be told: none of dev, origin\/dev, main, origin\/main exists$/m);
});

test('check: without a change, or when it cannot be told, everything but test/host is played, and it says why', (t) => {
  const { dir, git } = project(t, suite('test/untouched.test.mjs', 'test/host/paid.test.mjs'));
  const all = [...FIXED, 'test/untouched.test.mjs'].sort();
  const everything = (why, args, extra) => {
    const said = check(dir, args, extra);
    assert.match(said.stdout, why);
    assert.deepEqual(said.listed, all, said.output);
    return said;
  };
  const none = everything(/^check: everything is played: there is no change since [0-9a-f]{12}, where HEAD left dev$/m);
  assert.equal(none.status, 0, none.output);
  assert.deepEqual(none.ran, all);
  const unknown = everything(/^check: everything is played: the change cannot be told: git rev-parse: spawnSync git ENOENT$/m, ['--list'], { PATH: dir });
  assert.equal(unknown.status, 0, unknown.output);
  assert.doesNotMatch(unknown.stdout, /changed in src/);
  git('checkout', '-q', '--orphan', 'alone');
  git('commit', '-q', '-m', 'alone');
  everything(/^check: everything is played: the change cannot be told: HEAD and dev have no common commit$/m, ['--list']);
  renameSync(join(dir, '.git'), join(dir, '..', 'away'));
  everything(/^check: everything is played: the change cannot be told: git rev-parse: fatal: not a git repository/m, ['--list'], { GIT_CEILING_DIRECTORIES: dirname(dir) });
});

test('check --merge: everything, unless the merge changes only texts from its first parent', (t) => {
  const { dir, git, commit } = project(t, { 'src/a.mjs': 'export const a = 1;\n', ...suite('test/a.test.mjs', 'test/untouched.test.mjs') });
  const all = [...FIXED, 'test/a.test.mjs', 'test/untouched.test.mjs'].sort();
  const start = git('rev-parse', 'HEAD');
  // The merge of a branch made of `changes` into a trunk that has meanwhile changed its code: only the first parent gives the work.
  const merged = (changes, then = () => {}) => {
    git('checkout', '-q', '-B', 'work', start);
    then();
    commit(changes);
    git('checkout', '-q', '-B', 'trunk', start);
    commit({ 'tools/theirs.mjs': '\n' });
    git('merge', '-q', '--no-ff', '-m', 'merge', 'work');
    return check(dir, ['--merge', '--list']);
  };
  const texts = merged({ 'README.md': 'new\n', 'docs/deep/page.md': 'new\n' });
  assert.match(texts.stdout, /^check: the tests tied to the change since the first parent of HEAD$/m);
  assert.deepEqual(texts.listed, FIXED, texts.output);
  // What a criterion has changed on the disk is not of the merge.
  write(dir, { 'src/a.mjs': 'export const a = 2;\n' });
  const played = check(dir, ['--merge']);
  assert.equal(played.status, 0, played.output);
  assert.deepEqual(played.ran, FIXED);
  git('checkout', '-q', '--', 'src/a.mjs');
  const more = (said, why = 'the merge changes more than texts') => {
    assert.match(said.stdout, new RegExp(`^check: everything is played: ${why}`, 'm'));
    assert.deepEqual(said.listed, all, said.output);
  };
  for (const file of ['src/a.mjs', 'docs/script.mjs', '.claude/sheet.md', 'test/fixtures/page.md', 'docs/page.mdx', 'docs/page-md', 'notes.txt']) {
    more(merged({ 'README.md': 'new\n', [file]: 'new\n' }));
  }
  more(merged({}, () => {
    mkdirSync(join(dir, 'docs'), { recursive: true });
    git('mv', 'src/a.mjs', 'docs/a.md');
  }));
  git('checkout', '-q', '-B', 'work', start);
  commit({ 'README.md': 'one parent\n' });
  more(check(dir, ['--merge', '--list']), 'the change cannot be told: HEAD is not a merge commit');
  git('checkout', '-q', '-B', 'other', start);
  commit();
  git('merge', '-q', '--no-ff', '-s', 'ours', '-m', 'nothing', 'work');
  more(check(dir, ['--merge', '--list']), 'there is no change since the first parent of HEAD');
});

test('check: a file of the fixed list that is gone is an error, and so is an unknown option', (t) => {
  const { dir } = project(t);
  const wrong = check(dir, ['--mrege']);
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [2, '', 'usage: node scripts/check.mjs [--list] [--merge]\n']);
  unlinkSync(join(dir, 'test/e2e/red.test.mjs'));
  for (const args of [[], ['--list'], ['--merge']]) {
    const gone = check(dir, args);
    assert.deepEqual([gone.status, gone.stdout], [1, '']);
    assert.equal(gone.stderr, 'check: in the fixed list of scripts/check.mjs, and gone: test/e2e/red.test.mjs\n');
  }
});

test('the repository names its checks: the short one, the whole one, the suite of a merge and the two ways of the CI', () => {
  const read = (file) => readFileSync(join(SCRIPTS, '..', file), 'utf8');
  const { scripts } = JSON.parse(read('package.json'));
  assert.equal(scripts.check, 'node scripts/check.mjs');
  assert.equal(scripts['check:all'],
    'node scripts/check-content.mjs && node --test "test/*.test.mjs" "test/e2e/*.test.mjs"');
  assert.deepEqual(JSON.parse(read('jorch.json')).suite, ['node', 'scripts/check.mjs', '--merge']);
  // Private (publish.json): the published repository does not hold it.
  if (!existsSync(join(SCRIPTS, '..', '.gitlab-ci.yml'))) return;
  const ci = read('.gitlab-ci.yml');
  assert.match(ci, /^ +node scripts\/check-content\.mjs\n +node --test test\/concepts\.test\.mjs test\/names\.test\.mjs test\/plan\.test\.mjs test\/version\.test\.mjs test\/e2e\/coverage\.test\.mjs\n +else\n +npm run check:all\n +fi$/m);
});
