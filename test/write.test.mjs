// The way back of what OpenCode writes, with the false `opencode` and `bwrap` of the tests of `jorch delegate`: their commands play in the
// true copy, which the module reads once they have ended. The settings of git are those of a home of each test.
import { gitBehind, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../src/config.mjs';
import { playIn } from '../src/git.mjs';
import { write } from '../src/write.mjs';
import { MODEL, setUp } from './fixtures/opencode/set-up.mjs';

process.env.HOME = join(tmpdir(), 'no-home'); // of the human who runs this, nothing is read
// Root reads and enters everything.
const ROOT = process.getuid() === 0;
const GIT = 'git -c user.name=test -c user.email=test';

// A repository, a run on the branch `run1` in a worktree of its own, whose head holds what `make(at)` puts there.
function setUpRun(t, make = () => {}) {
  const made = setUp(t);
  const { PATH, HOME } = process.env;
  Object.assign(process.env, made.env);
  t.after(() => Object.assign(process.env, { PATH, HOME }));
  const path = join(made.root, 'wt');
  made.git('worktree', 'add', '-q', '-b', 'run1', path, 'dev');
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { env: cleanEnv(), stdio: 'pipe', maxBuffer: 2 ** 26 }).toString().trim();
  const put = (name, content, mode) => {
    mkdirSync(join(path, dirname(name)), { recursive: true });
    writeFileSync(join(path, name), content);
    if (mode) chmodSync(join(path, name), mode);
  };
  const link = (name, target) => (mkdirSync(join(path, dirname(name)), { recursive: true }), symlinkSync(target, join(path, name)));
  make({ ...made, put, link, git, path });
  git('add', '-A', '-f');
  git('commit', '-q', '--allow-empty', '-m', 'the head of the run');
  const head = git('rev-parse', 'HEAD');
  const worktree = { path, branch: 'run1', state: 'owned' };
  const what = { repo: made.repo, worktree, model: MODEL, title: 'the title', message: 'The work\n\nIn two lines.' };
  return {
    ...made, path, git, put, head,
    // OpenCode plays these lines.
    write: (lines, more) => write(made.state, { ...what, prompt: [lines].flat().join('\n'), ...more }),
    // Each entry of a commit: `<mode> <path>`, one character for each byte.
    entries: (commit) => execFileSync('git', ['-C', path, 'ls-tree', '-r', '-z', '--full-tree', commit], { env: cleanEnv() })
      .toString('latin1').split('\0').filter(Boolean).map((line) => `${line.slice(0, 6)} ${line.slice(line.indexOf('\t') + 1)}`),
    text: (commit, name) => git('cat-file', 'blob', `${commit}:${name}`),
    // What no call may leave behind, and a run worktree as clean as its branch.
    assertClean() {
      const checkouts = join(made.state, 'checkouts');
      assert.deepEqual(existsSync(checkouts) ? readdirSync(checkouts) : [], [], 'no checkout stays');
      assert.deepEqual(readdirSync(tmpdir()).filter((name) => name.startsWith('jorch-write-')), [], 'no folder of the call stays');
      assert.equal(git('status', '--porcelain'), '');
    },
  };
}

// A filter `name` that notes what it is given, in the settings of `git`: the repository, or the home with `--global`.
function filter(git, root, name, ...scope) {
  const log = join(root, `${name}.log`);
  for (const way of ['clean', 'smudge']) git('config', ...scope, `filter.${name}.${way}`, `tee -a '${log}'`);
  return () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
}

test('files added, changed, deleted, made executable, turned into a link or into a file come back, whatever their names', async (t) => {
  const run = setUpRun(t, ({ put, link }) => {
    for (const name of ['changed', 'deleted', 'run.sh', 'to-link', 'folder/one', 'folder/deep/two', 'to-folder', 'same', 'kept']) put(name, `${name}\n`);
    put('no-run.sh', 'x\n', 0o755);
    put('same-size', 'aaa\n');
    link('old-link', 'kept');
  });
  const odd = ['a b', ':!x', '-n', 'back\\slash', 'st*r', 'line\nfeed', 'accent-é', '.gitignore-not', 'deep/er/new'];
  const names = odd.map((name) => `'${name}'`).join(' ');
  const done = await run.write([
    `$ echo more >> changed; rm deleted old-link; chmod +x run.sh; chmod -x no-run.sh; touch same; echo bbb > same-size; cp kept copy; cp kept kept.tmp; mv kept.tmp kept`,
    '$ rm to-link; ln -s nowhere/at/all to-link; rm -r folder; echo file > folder; rm to-folder; mkdir to-folder; echo in > to-folder/in',
    `$ mkdir -p deep/er; for name in ${names.replace("'line\nfeed'", '"$(printf \'line\\nfeed\')"')}; do echo new > "./$name"; done; echo new > "$(printf 'byte\\377')"`,
    'say Verdict: done',
  ], { id: 'ses_abc', title: 'a title' });
  const { commit } = done;
  assert.equal(done.outcome, 'written');
  assert.equal(done.why, undefined);
  assert.equal(done.answer, '[0]\n[0]\n[0]\n> Verdict: done');
  assert.deepEqual(done.left, []);
  assert.equal(run.git('rev-parse', 'run1'), commit);
  assert.equal(run.git('rev-parse', 'HEAD'), commit);
  assert.equal(run.git('rev-parse', `${commit}^@`), run.head);
  assert.equal(run.git('log', '-1', '--format=%an %ae %cn %B', commit), 'test test test The work\n\nIn two lines.');
  const changed = ['changed', 'copy', 'deleted', 'folder', 'folder/deep/two', 'folder/one', 'no-run.sh', 'old-link', 'run.sh', 'same-size', 'to-folder',
    'to-folder/in', 'to-link'];
  const latin = (name) => Buffer.from(name).toString('latin1');
  assert.deepEqual(run.entries(commit).sort(), [
    '100644 jorch.json', '100644 a.txt', '100644 changed', '100644 copy', '100755 run.sh', '100644 no-run.sh', '120000 to-link',
    '100644 folder', '100644 to-folder/in', '100644 same', '100644 same-size', '100644 kept', ...odd.map((name) => `100644 ${latin(name)}`), '100644 byte\xff',
  ].sort());
  assert.deepEqual([...done.files].sort(), [...changed, ...odd, 'byte\uFFFD'].sort());
  assert.equal(run.text(commit, 'changed'), 'changed\nmore');
  assert.equal(run.text(commit, 'to-link'), 'nowhere/at/all');
  assert.equal(readlinkSync(join(run.path, 'to-link')), 'nowhere/at/all');
  assert.equal(run.text(commit, 'line\nfeed'), 'new');
  assert.equal(statSync(join(run.path, 'run.sh')).mode & 0o100, 0o100);
  const [{ words }] = run.first('run');
  assert.deepEqual(words.slice(1, -1), ['run', '--standalone', '--agent', 'build', '-s', 'ses_abc', '--archived', '-m', MODEL, '--title', 'a title']);
  run.assertClean();
});

test('nothing changed, or changed back to what the head holds, is no commit', async (t) => {
  const run = setUpRun(t);
  // The copy has a repository of its own, which says nothing of the true one and which OpenCode may use: nothing of it comes back.
  const done = await run.write([`$ git log --format=%an; touch a.txt; echo one > a.txt; ${GIT} commit -q --allow-empty -m mine`, 'say all is well']);
  const used = { read: null, written: null, cached: null, usd: null };
  assert.deepEqual(done, { outcome: 'nothing', commit: run.head, files: [], left: [], answer: 'jorch\n[0]\nall is well', why: undefined, used });
  assert.equal(run.git('rev-parse', 'run1'), run.head);
  run.assertClean();
});

test('what the preparation makes or changes, and what git ignores by either rules, stays out', async (t) => {
  const run = setUpRun(t, ({ put, link }) => {
    put('.gitignore', 'node_modules/\n*.log\n/dist/*\n/out/\n');
    put('tracked.log', 'log\n');
    put('sub/.gitignore', '*.tmp\n');
    link('linked/.gitignore', 'new.txt');
    put('linked/kept', 'x\n');
    put('prepare.sh', 'echo made > made.txt; echo more >> a.txt; mkdir -p node_modules/p; echo p > node_modules/p/index.js; echo b > both.txt; mkdir -p vendor; echo "*.md text" > vendor/.gitattributes\n');
  });
  const done = await run.write([
    "$ printf 'node_modules/\\n/dist/*\\n!/dist/keep.js\\n/out/\\nsecret\\n' > .gitignore; mkdir -p dist out sub linked other",
    '$ echo n > node_modules/p/new; echo x > x.log; echo k > dist/keep.js; echo no > dist/no.js; echo s > secret; echo o > out/o',
    '$ echo more >> tracked.log; echo t > sub/a.tmp; echo t > sub/b.txt; echo t > linked/new.txt; echo "*.tmp" > rules; ln -s ../rules other/.gitignore; echo t > other/c.tmp',
    '$ echo again >> both.txt; rm vendor/.gitattributes',
  ], { prepare: ['sh', 'prepare.sh'] });
  assert.deepEqual(done.files, ['.gitignore', 'both.txt', 'linked/new.txt', 'other/.gitignore', 'other/c.tmp', 'rules', 'sub/b.txt', 'tracked.log']);
  assert.deepEqual(done.left, ['dist/keep.js', 'x.log']);
  assert.equal(run.text(done.commit, 'a.txt'), 'one');
  assert.equal(run.text(done.commit, 'both.txt'), 'b\nagain');
  run.assertClean();
});

test('a filter of the machine or of the repository on a new file starts nothing: the file is left out', async (t) => {
  let logs;
  const run = setUpRun(t, ({ put, git, root }) => {
    logs = [filter(git, root, 'x'), filter(git, root, 'y', '--global')];
    put('.gitattributes', '*.bin filter=x\n*.dat filter=y\n*.none filter=undefined\n');
    put('head.bin', 'head\n');
  });
  const done = await run.write('$ for name in n.bin n.dat n.none ok; do echo EVIL > $name; done; rm head.bin');
  assert.deepEqual(done.left, ['n.bin', 'n.dat', 'n.none']);
  assert.deepEqual(done.files, ['head.bin', 'ok']);
  assert.doesNotMatch(logs.map((log) => log()).join(''), /EVIL/);
  run.assertClean();
});

test('a .gitattributes that OpenCode adds, changes, deletes, ignores or links never comes back, and calls no filter', async (t) => {
  let log;
  const run = setUpRun(t, ({ put, git, root }) => {
    log = filter(git, root, 'x');
    put('changed/.gitattributes', '*.md text\n');
    put('deleted/.gitattributes', '*.md text\n');
    put('deleted/other', 'other\n');
  });
  const done = await run.write([
    "$ echo '*.txt filter=x' > .gitattributes; echo '*.txt filter=x' >> changed/.gitattributes; rm -r deleted",
    "$ mkdir linked hidden; echo '*.txt filter=x' > rules; ln -s ../rules linked/.gitattributes",
    "$ echo '*.txt filter=x' > hidden/.gitattributes; echo /hidden/.gitattributes > .gitignore",
    '$ echo EVIL > a.txt; echo EVIL > linked/n.txt; echo EVIL > changed/n.txt; echo EVIL > hidden/n.txt',
  ]);
  assert.deepEqual(done.left, ['.gitattributes', 'changed/.gitattributes', 'deleted/.gitattributes', 'linked/.gitattributes']);
  assert.deepEqual(done.files, ['.gitignore', 'a.txt', 'changed/n.txt', 'deleted/other', 'hidden/n.txt', 'linked/n.txt', 'rules']);
  assert.deepEqual(run.entries(done.commit).filter((one) => one.endsWith('.gitattributes')),
    ['100644 changed/.gitattributes', '100644 deleted/.gitattributes']);
  assert.equal(run.text(done.commit, 'changed/.gitattributes'), '*.md text');
  assert.equal(log(), '');
  run.assertClean();
});

test('a folder in the place of a .gitattributes of the head does not take its rule away, and no filter runs', async (t) => {
  let log;
  const run = setUpRun(t, ({ put, git, root }) => {
    log = filter(git, root, 'x');
    put('.gitattributes', '*.bin filter=x\n');
    put('sub/.gitattributes', '*.bin -filter\n');
    put('sub/n.bin', 'old\n');
  });
  const done = await run.write('$ rm sub/.gitattributes; mkdir sub/.gitattributes; echo y > sub/.gitattributes/y; echo EVIL > sub/n.bin');
  assert.equal(done.outcome, 'written');
  assert.deepEqual(done.files, ['sub/n.bin']);
  assert.deepEqual(done.left, ['sub/.gitattributes', 'sub/.gitattributes/y']);
  assert.equal(run.text(done.commit, 'sub/.gitattributes'), '*.bin -filter');
  assert.doesNotMatch(log(), /EVIL/);
  run.assertClean();
});

test('a .gitattributes goes only with its folder, when a file that comes back takes the place of that', async (t) => {
  const run = setUpRun(t, ({ put }) => {
    for (const folder of ['taken', 'linked', 'large']) {
      put(`${folder}/.gitattributes`, '*.md text\n');
      put(`${folder}/f`, 'f\n');
    }
  });
  const done = await run.write('$ rm -r taken linked large; echo file > taken; ln -s a.txt linked; truncate -s 20971521 large');
  assert.deepEqual(done.files, ['large/f', 'linked', 'linked/.gitattributes', 'linked/f', 'taken', 'taken/.gitattributes', 'taken/f']);
  assert.deepEqual(done.left, ['large', 'large/.gitattributes']);
  run.assertClean();
});

test('should the rules of the head differ in the index all the same, no commit is made', async (t) => {
  const [empty, same] = ['', '*.md text\n'].map((input) => execFileSync('git', ['hash-object', '--stdin'], { input, encoding: 'utf8' }).trim());
  // Taken out, made executable, changed, and one that the head does not have.
  const change = ['--force-remove sub/.gitattributes', `--add --cacheinfo 100755,${same},sub/.gitattributes`,
    `--add --cacheinfo 100644,${empty},sub/.gitattributes`, `--add --cacheinfo 100644,${empty},new/.gitattributes`];
  for (const one of change) {
    const run = setUpRun(t, ({ put }) => put('sub/.gitattributes', '*.md text\n'));
    const { PATH } = process.env;
    Object.assign(process.env, gitBehind(t, `case "$*" in *--index-info*) "$git" "$@" && exec "$git" -C "$2" update-index ${one};; esac`));
    await assert.rejects(run.write('$ echo new > b'), { code: 'attributes-changed', message: /(sub|new)\/\.gitattributes: none is made$/ }, one);
    process.env.PATH = PATH;
    assert.equal(run.git('rev-parse', 'run1'), run.head);
  }
});

test('a filter that a file of the worktree calls, which no rule of the head shows, is not started', async (t) => {
  let logs;
  const run = setUpRun(t, ({ put, git, path, root, repo }) => {
    logs = [filter(git, root, 'x.y')];
    git('config', 'filter.x.y.required', 'true');
    git('config', 'filter.z.process', `touch '${join(root, 'z.ran')}'`);
    writeFileSync(join(repo, '.git/info/exclude'), '.gitattributes\n');
    for (const name of ['a.txt', 'same.txt', 'run.txt', 'z.z', 'free']) {
      put(name, `${name}\n`);
      utimesSync(join(path, name), 0, 0); // else git reads them again, by these very filters
    }
  });
  writeFileSync(join(run.path, '.gitattributes'), '*.txt filter=x.y\n*.z filter=z\n');
  const done = await run.write('$ echo EVIL > a.txt; touch same.txt; chmod +x run.txt; echo EVIL > n.z; ln -s free link.txt; echo EVIL > free');
  const logged = logs[0](); // before any git command in the worktree, which may run the filter by the rules there
  assert.doesNotMatch(logged, /EVIL/);
  assert.equal(existsSync(join(run.root, 'z.ran')), false);
  assert.equal(done.outcome, 'written');
  assert.deepEqual(done.files, ['a.txt', 'free', 'link.txt', 'n.z', 'run.txt']);
  assert.equal(readFileSync(join(run.path, 'a.txt'), 'utf8'), 'EVIL\n');
});

test('a filter of the head that converts does not stop the merge: its file goes, or gives its place', async (t) => {
  const cases = [
    ['$ rm d/x.bin', ['d/x.bin'], ['100644 d/y']],
    ['$ rm d/x.bin; mkdir d/x.bin; echo in > d/x.bin/in', ['d/x.bin', 'd/x.bin/in'], ['100644 d/x.bin/in', '100644 d/y']],
    ['$ rm -r d; echo file > d', ['d', 'd/x.bin', 'd/y'], ['100644 d']],
  ];
  for (const [line, files, entries] of cases) {
    const run = setUpRun(t, ({ put, git }) => {
      git('config', 'filter.up.clean', 'tr a-z A-Z');
      git('config', 'filter.up.smudge', 'tr A-Z a-z');
      put('.gitattributes', '*.bin filter=up\n');
      put('d/x.bin', 'content\n');
      put('d/y', 'y\n');
    });
    // The worktree of a run is a fresh checkout. A time to come has git read the file again each time, in whatever second this runs.
    for (const way of [['remove'], ['add', '-q']]) {
      execFileSync('git', ['-C', run.repo, 'worktree', ...way, run.path, ...(way[0] === 'add' ? ['run1'] : [])], { env: cleanEnv() });
    }
    const later = Date.now() / 1000 + 3600;
    utimesSync(join(run.path, 'd/x.bin'), later, later);
    assert.equal(run.text(run.head, 'd/x.bin'), 'CONTENT');
    const done = await run.write(line);
    assert.equal(done.outcome, 'written', line);
    assert.deepEqual(done.files, files, line);
    assert.deepEqual(done.left, [], line);
    assert.equal(run.git('rev-parse', 'run1'), done.commit, line);
    assert.deepEqual(run.entries(done.commit).filter((one) => one.split(' ')[1].startsWith('d')), entries, line);
    run.assertClean();
  }
});

test('a submodule keeps its number, and nothing that OpenCode writes there starts a program or takes its place', async (t) => {
  const run = setUpRun(t, ({ put, git, path }) => {
    for (const name of ['lib', 'deps/lib', 'file', 'other/lib']) {
      git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},${name}`);
      mkdirSync(join(path, name), { recursive: true });
    }
    put('deps/f', 'f\n');
    // The preparation leaves a file where a submodule is.
    put('prepare.sh', 'rmdir other/lib && echo made > other/lib\n');
  });
  const ran = join(run.root, 'ran');
  const done = await run.write([
    `$ cd lib; git init -q; git config core.fsmonitor 'touch ${ran}'; git config filter.x.clean 'touch ${ran}'; echo '* filter=x' > .gitattributes; echo n > n`,
    '$ rm -r deps; echo file > deps; rmdir file; echo file > file; echo more >> a.txt; rm other/lib',
  ], { prepare: ['sh', 'prepare.sh'] });
  assert.deepEqual(done.left, ['deps', 'file']);
  assert.deepEqual(done.files, ['a.txt', 'deps/f']);
  assert.deepEqual(run.entries(done.commit).filter((one) => one.startsWith('160000')),
    ['160000 deps/lib', '160000 file', '160000 lib', '160000 other/lib']);
  assert.equal(existsSync(ran), false);
});

test('a folder with a .git of its own is left out whole, and named once if OpenCode has touched it', async (t) => {
  const run = setUpRun(t, ({ put }) => {
    put('.gitignore', 'build/\n');
    put('tracked/f', 'f\n');
    put('tracked/g', 'g\n');
    put('was-file', 'was\n');
    put('build/kept', 'kept\n');
    put('prepare.sh', 'for name in idle edited emptied; do git init -q vendor/$name; echo v > vendor/$name/v; done\n');
  });
  const done = await run.write([
    '$ git init -q tracked; rm tracked/f; echo n > tracked/n',
    '$ git init -q new; echo n > new/n; git init -q new/inner; echo n > new/inner/n; rm was-file; git init -q was-file',
    '$ git init -q build; git init -q empty; echo more >> vendor/edited/v; rm vendor/emptied/v; echo ok > ok',
  ], { prepare: ['sh', 'prepare.sh'] });
  assert.deepEqual(done.left, ['build', 'empty', 'new', 'tracked', 'vendor/edited', 'vendor/emptied', 'was-file']);
  assert.deepEqual(done.files, ['ok']);
  run.assertClean();
});

test('a folder with a .git of its own that git ignores is not named', async (t) => {
  const run = setUpRun(t, ({ put }) => put('.gitignore', 'build/\n'));
  const done = await run.write('$ git init -q build; echo n > build/n');
  assert.deepEqual([done.outcome, done.left], ['nothing', []]);
});

test('a pipe, a file that cannot be read or too large, and a name that git refuses are left out and named', async (t) => {
  const run = setUpRun(t, ({ put }) => {
    put('to-pipe', 'x\n');
    put('to-secret', 'x\n');
  });
  // Root reads a file without any right: it makes none.
  const done = await run.write([
    `$ rm to-pipe; mkfifo to-pipe pipe${ROOT ? '' : '; chmod 000 to-secret; echo x > secret; chmod 000 secret'}`,
    '$ truncate -s 20971521 large; truncate -s 20971520 largest; mkdir .GIT sub; echo x > .GIT/x; echo x > "git~1"; echo ok > sub/ok',
    '$ ln -s a.txt .gitmodules',
  ]);
  assert.deepEqual(done.left, ['.GIT/x', '.gitmodules', 'git~1', 'large', 'pipe', ...(ROOT ? ['to-pipe'] : ['secret', 'to-pipe', 'to-secret'])]);
  assert.deepEqual(done.files, ['largest', 'sub/ok']);
  assert.equal(run.text(done.commit, 'to-pipe'), 'x');
  run.assertClean();
});

test('a folder that OpenCode has closed is opened again, and its files do not pass for deleted', async (t) => {
  const run = setUpRun(t, ({ put }) => put('closed/f', 'f\n'));
  const done = await run.write('$ echo n > closed/n; chmod 000 closed');
  assert.deepEqual([done.files, done.left], [['closed/n'], []]);
  run.assertClean();
});

test('a folder that stays closed is named, and nothing in it is taken for deleted', { skip: ROOT && 'root ignores the permissions' }, async (t) => {
  for (const [mode, folder] of [['000', 'closed'], ['600', 'closed'], ['000', '.']]) {
    const run = setUpRun(t, ({ put }) => put('closed/f', 'f\n'));
    // A `find` which gives no right back before the walk, then does, for the removal of the copy.
    const count = join(run.root, 'count');
    writeFileSync(join(run.bin, 'find'), `#!/bin/sh\ncase "$*" in *-perm*) echo >> '${count}'; [ $(wc -l < '${count}') -gt 1 ] || exit 0;; esac
exec /usr/bin/find "$@"\n`, { mode: 0o755 });
    const done = await run.write(`$ echo n > closed/n; echo ok > ok; chmod ${mode} ${folder}`);
    assert.deepEqual([done.files, done.left], [folder === '.' ? [] : ['ok'], [folder]], `${mode} ${folder}`);
    rmSync(join(run.bin, 'find'));
    run.assertClean();
  }
});

test('a file that a commit would hold otherwise than the disk does is left out, by the rules of the head', async (t) => {
  const RULES = ['*.ident ident', '*.utf16 working-tree-encoding=UTF-16', '*.win eol=crlf', '*.text text', '*.auto text=auto', '*.lf eol=lf',
    '*.old crlf', '*.input crlf=input', '*.both text=auto eol=lf', '*.raw -text', '*.plain -ident -filter', '*.forced text eol=lf'];
  const run = setUpRun(t, ({ put, repo, git }) => {
    put('.gitattributes', `${RULES.join('\n')}\n`);
    // The main checkout is on another branch, with other rules.
    writeFileSync(join(repo, '.gitattributes'), '*.lfonly filter=x\n');
    execFileSync('git', ['-C', repo, 'add', '.gitattributes'], { env: cleanEnv() });
    put('old.text', 'old\n');
    git('config', 'core.autocrlf', 'false');
  });
  const lf = ['ident', 'utf16', 'win'];
  const crlf = ['text', 'auto', 'lf', 'old', 'input', 'both', 'forced', 'raw', 'plain', 'none'];
  const binary = ['text', 'auto', 'lf', 'both', 'old'];
  const done = await run.write([
    `$ for e in ${lf.join(' ')} lfonly; do echo one > n.$e; done`,
    `$ for e in ${crlf.join(' ')}; do printf 'one\\r\\n' > n.$e; done`,
    `$ for e in ${binary.join(' ')}; do printf '\\211PNG\\r\\n\\032\\n\\000' > png.$e; done`,
    "$ for e in text auto; do printf 'one\\n' > lf.$e; done; printf 'cr\\r' > cr.auto; ln -s a.txt ln.ident",
  ]);
  assert.deepEqual(done.left, ['n.auto', 'n.both', 'n.forced', 'n.ident', 'n.input', 'n.lf', 'n.old', 'n.text', 'n.utf16', 'n.win',
    'png.lf', 'png.old', 'png.text']);
  assert.deepEqual(done.files, ['cr.auto', 'lf.auto', 'lf.text', 'ln.ident', 'n.lfonly', 'n.none', 'n.plain', 'n.raw', 'png.auto', 'png.both']);
  assert.deepEqual(run.git('ls-files', '--eol', 'png.auto').split(/\s+/).slice(0, 2), ['i/-text', 'w/-text']);
  run.assertClean();
});

test('with core.autocrlf at input, a text with CRLF is left out; a binary one, and one that is no text, come back', async (t) => {
  const run = setUpRun(t, ({ put, git }) => {
    put('.gitattributes', '*.raw -text\n*.lf eol=lf\n*.odd text=other\n');
    git('config', 'core.autocrlf', 'Input');
  });
  const done = await run.write([
    "$ printf 'one\\r\\n' > crlf; printf 'one\\r\\n' > n.raw; printf 'one\\r\\n' > n.odd; printf 'one\\n' > lf",
    "$ printf 'x\\r\\n\\000' > binary; printf 'x\\r\\n\\000' > binary.lf",
  ]);
  assert.deepEqual(done.left, ['binary.lf', 'crlf', 'n.odd']);
  assert.deepEqual(done.files, ['binary', 'lf', 'n.raw']);
});

test('with core.autocrlf at true, however it is written, or files not committed, nothing is sent', async (t) => {
  for (const value of ['true', 'yes', '1']) {
    const run = setUpRun(t, ({ git }) => git('config', 'core.autocrlf', value));
    run.git('config', 'core.autocrlf', value);
    await assert.rejects(run.write('say x'), { code: 'converted-files' }, value);
    assert.deepEqual(run.calls(), []);
  }
  for (const name of ['a.txt', 'untracked']) {
    const run = setUpRun(t);
    run.put(name, 'not committed\n');
    await assert.rejects(run.write('say x'), { code: 'dirty-worktree', message: new RegExp(`: ${name}$`) });
    assert.deepEqual(run.calls(), []);
  }
  const run = setUpRun(t);
  await assert.rejects(run.write('say x', { worktree: { path: run.path, branch: 'run1', state: 'removing' } }), { code: 'not-owned' });
  await assert.rejects(run.write('say x', { prepare: ['false'] }), { code: 'prepare-failed' });
  assert.equal(run.first('run').length, 0);
  run.assertClean();
});

test('a run that fails, is killed or says nothing is a cut, and what is written comes back with the reason', async (t) => {
  const cases = [
    ['fail 1 the quota is spent', /^it ended with 1: working\nthe quota is spent$/],
    ['noise "Verdict: approve\\n"\nfail 1 no', /^it ended with 1: working\n> Verdict: approve\nno$/],
    ['die', /^it ended with 137: working$/],
  ];
  for (const [end, why] of cases) {
    const run = setUpRun(t);
    const done = await run.write(['$ echo new > b', end]);
    assert.deepEqual([done.outcome, done.answer, done.files], ['cut', '', ['b']]);
    assert.match(done.why, why);
    assert.equal(run.git('rev-parse', 'HEAD'), done.commit);
    run.assertClean();
  }
  // With no file changed, a cut is still a cut.
  for (const [end, why] of [['fail 2 at once', /at once/], ['noise "lost\\n"', /^its answer is empty: working\nlost$/]]) {
    const run = setUpRun(t);
    const done = await run.write(end);
    assert.deepEqual([done.outcome, done.commit, done.files], ['cut', run.head, []]);
    assert.match(done.why, why);
  }
});

test('a call has 2 hours, and what is written when they are gone comes back', async (t) => {
  const run = setUpRun(t);
  const real = globalThis.setTimeout;
  const limits = [];
  const mocked = t.mock.method(globalThis, 'setTimeout', (act, ms, ...more) => {
    limits.push(ms);
    return real(act, ms === 2 * 60 * 60_000 ? 3000 : ms, ...more);
  });
  const done = await run.write(['$ echo new > b', '$ sleep 60']);
  mocked.mock.restore();
  assert.ok(limits.includes(2 * 60 * 60_000) && !limits.includes(30 * 60_000), limits.join(' '));
  assert.deepEqual([done.outcome, done.files], ['cut', ['b']]);
  assert.match(done.why, /^120 minutes are gone: /);
  run.assertClean();
});

test('a failure that is not one of OpenCode is no cut: it stops the call, and nothing is committed', async (t) => {
  const run = setUpRun(t);
  let [started, lost] = [0, false];
  // The third program that jorch starts is the run of OpenCode, after its version and its agents.
  playIn({ check: () => { if (lost) throw new Error('the turn is lost'); }, started: () => { lost = ++started === 3; }, ended: () => {} });
  t.after(() => playIn(null));
  await assert.rejects(run.write('$ echo new > b'), /^Error: the turn is lost$/);
  assert.equal(run.git('rev-parse', 'run1'), run.head);
});

// What is refused once the work is done names the commit that holds it, which has it.
async function held(run, line, code, more) {
  let commit;
  await assert.rejects(run.write([...line, '$ echo new > b']), (error) => {
    assert.equal(error.code, code, error.message);
    assert.match(error.message, more);
    [, commit] = /: the work is in the commit ([0-9a-f]{40}), which is not merged$/.exec(error.message);
    return true;
  });
  assert.equal(run.text(commit, 'b'), 'new');
  assert.equal(run.git('rev-parse', `${commit}^`), run.head);
}
test('a head that has moved meanwhile is not moved by force', async (t) => {
  const run = setUpRun(t);
  await held(run, [`$ ${GIT} -C '${run.path}' commit -q --allow-empty -m meanwhile`], 'head-moved', /^run1 is now at [0-9a-f]{40}, not at /);
  assert.equal(run.git('log', '-1', '--format=%s', 'run1'), 'meanwhile');
  const other = setUpRun(t);
  await held(other, [`$ git -C '${other.path}' checkout -q -b elsewhere`], 'head-moved', /is on refs\/heads\/elsewhere, not on run1/);
  assert.equal(other.git('rev-parse', 'run1'), other.head);
});

test('a worktree with changes made meanwhile is left as it is, even where the commit does not touch them', async (t) => {
  const run = setUpRun(t);
  await held(run, [`$ echo mine > '${run.path}/a.txt'`], 'dirty-worktree', /^files not committed in .*: a\.txt: /);
  assert.equal(run.git('rev-parse', 'run1'), run.head);
  assert.equal(readFileSync(join(run.path, 'a.txt'), 'utf8'), 'mine\n');
  assert.equal(existsSync(join(run.path, 'b')), false);
});

test('a merge that git refuses names the commit too, and no hook of the repository runs', async (t) => {
  const run = setUpRun(t);
  const { PATH } = process.env;
  Object.assign(process.env, gitBehind(t, 'case "$*" in *" merge --ff-only"*) echo no way >&2; exit 1;; esac'));
  await held(run, [], 'merge-failed', /no way/);
  // The look before the merge names the commit too when git fails there.
  const looked = setUpRun(t);
  Object.assign(process.env, gitBehind(t, 'case "$*" in *--attr-source*" status "*) echo no look >&2; exit 1;; esac'));
  await held(looked, [], 'merge-failed', /no look/);
  process.env.PATH = PATH;
  const hooks = tempDir(t);
  writeFileSync(join(hooks, 'post-merge'), `#!/bin/sh\ntouch '${hooks}/ran'\n`, { mode: 0o755 });
  run.git('config', 'core.hooksPath', hooks);
  assert.equal((await run.write('$ echo new > b')).outcome, 'written');
  assert.equal(existsSync(join(hooks, 'ran')), false);
});

// A rule that git ignores there, so that the worktree stays clean.
const hidden = (run, ...names) => writeFileSync(join(run.repo, '.git/info/exclude'), names.map((name) => `${name}\n`).join(''));
const toCome = (file) => { // a time to come has git read the file again, in whatever second this runs
  const later = Date.now() / 1000 + 3600;
  utimesSync(file, later, later);
};

test('a link that becomes a folder, or the reverse, is merged by the rules of the head, not by an ignored one of the worktree', async (t) => {
  const cases = [
    [({ link }) => link('sub', 'other'), '$ rm sub; mkdir sub; echo EVIL > sub/n.bin', ['sub', 'sub/n.bin']],
    [({ put }) => put('sub/a.bin', 'a\n'), '$ rm -r sub; ln -s other sub; echo EVIL > n.bin', ['n.bin', 'sub', 'sub/a.bin']],
  ];
  for (const [make, line, files] of cases) {
    let log;
    const run = setUpRun(t, (at) => {
      log = filter(at.git, at.root, 'x');
      at.put('other/.gitattributes', '*.bin -filter\n');
      at.put('other/k', 'k\n');
      make(at);
    });
    hidden(run, '/.gitattributes');
    writeFileSync(join(run.path, '.gitattributes'), '*.bin filter=x\n');
    const done = await run.write(line);
    assert.doesNotMatch(log(), /EVIL/, line);
    assert.equal(done.outcome, 'written', line);
    assert.deepEqual([done.files, done.left], [files, []], line);
  }
});

test('a link that becomes a copy of the folder it leads to is asked by the rules of the head, not through the link', async (t) => {
  const run = setUpRun(t, ({ put, link, git }) => {
    git('config', 'filter.up.clean', 'tr a-z A-Z');
    git('config', 'filter.up.smudge', 'tr A-Z a-z');
    put('assets/.gitattributes', '*.png filter=up -text\n');
    put('assets/logo.png', 'logo\n');
    link('site/img', '../assets');
  });
  const done = await run.write('$ rm site/img; cp -r assets site/img; echo work > work.txt');
  assert.deepEqual([done.outcome, done.left], ['written', ['site/img/.gitattributes']]);
  assert.deepEqual(done.files, ['site/img', 'site/img/logo.png', 'work.txt']);
  run.assertClean();
});

test('an ignored file is not deleted when a link takes the place of its folder: the merge is refused', async (t) => {
  const run = setUpRun(t, ({ put }) => {
    put('.gitignore', '.env\n');
    put('config/a', 'a\n');
  });
  run.put('config/.env', 'mine\n');
  await held(run, ['$ mv config settings; ln -s settings config'], 'merge-failed', /find the cause before you merge by hand, since a plain `git merge` deletes an ignored file/);
  assert.equal(readFileSync(join(run.path, 'config/.env'), 'utf8'), 'mine\n');
  assert.equal(run.git('rev-parse', 'run1'), run.head);
});

test('a file of the head that an ignored rule of the worktree converts is not put aside by merge.autoStash: the merge is refused', async (t) => {
  const run = setUpRun(t, ({ put, git }) => {
    git('config', 'merge.autoStash', 'true');
    git('config', 'filter.up.clean', 'tr a-z A-Z');
    git('config', 'filter.up.smudge', 'tr A-Z a-z');
    put('x.bin', 'X\n');
  });
  hidden(run, '.gitattributes');
  writeFileSync(join(run.path, '.gitattributes'), '*.bin filter=up\n');
  writeFileSync(join(run.path, 'x.bin'), 'x\n');
  toCome(join(run.path, 'x.bin'));
  await held(run, ['$ echo NEW > x.bin'], 'merge-failed', /changed by the rules of the head: x\.bin: /);
  assert.equal(readFileSync(join(run.path, 'x.bin'), 'utf8'), 'x\n');
  assert.equal(run.git('stash', 'list'), '');
});

test('a filter script of the head that OpenCode rewrites does not run where an ignored rule of the worktree hides the filter', async (t) => {
  const run = setUpRun(t, ({ put }) => {
    put('tools/f.sh', '#!/bin/sh\ncat\n');
    put('.gitattributes', '*.bin filter=up\n');
    put('d/x.bin', 'x\n');
  });
  // Set once the head is made, whose file is so not what this filter gives.
  run.git('config', 'filter.up.clean', 'sh tools/f.sh | tr a-z A-Z');
  hidden(run, 'd/.gitattributes');
  writeFileSync(join(run.path, 'd/.gitattributes'), '*.bin -filter\n');
  toCome(join(run.path, 'd/x.bin'));
  // The index notes that time: git then reads the file once more when it writes the index, after the merge has written the new script.
  assert.equal(run.git('status', '--porcelain'), '');
  const ran = join(run.root, 'ran');
  const refusal = await run.write(`$ printf '#!/bin/sh\\ntouch "${ran}"; cat\\n' > tools/f.sh`).then((done) => done, (error) => error);
  assert.equal(existsSync(ran), false);
  assert.equal(refusal.code, 'merge-failed', refusal.message);
  assert.match(refusal.message, /changed by the rules of the head: d\/x\.bin: .*: the work is in the commit [0-9a-f]{40}, which is not merged$/);
});

test('a worktree removed during the call: the head has moved, and the commit that holds the work is named', async (t) => {
  for (const line of ["rm -rf 'WT'", "git -C 'REPO' worktree remove --force 'WT'"]) {
    const run = setUpRun(t);
    const removal = line.replace('WT', run.path).replace('REPO', run.repo);
    const refusal = await run.write(['$ echo new > b', `$ ${removal}`]).then(() => assert.fail('no refusal'), (error) => error);
    assert.equal(refusal.code, 'head-moved', refusal.message);
    const [, commit] = /: the work is in the commit ([0-9a-f]{40}), which is not merged$/.exec(refusal.message);
    assert.equal(execFileSync('git', ['-C', run.repo, 'cat-file', 'blob', `${commit}:b`], { env: cleanEnv(), encoding: 'utf8' }), 'new\n');
  }
});

// Refused for this reason, and OpenCode has not been called.
async function unsent(run, code, message, what = code, more = {}) {
  await assert.rejects(run.write('say x', more), { code, message }, what);
  assert.deepEqual(run.calls(), [], what);
}

test('a filter named unset or unspecified: nothing is sent', async (t) => {
  for (const key of ['filter.unset.smudge', 'filter.unspecified.clean']) {
    const run = setUpRun(t);
    run.git('config', key, 'cat');
    await unsent(run, 'converted-files', /a filter named unset or unspecified/, key);
  }
});

test('a file of attributes that is relative or leads into the worktree, set or the usual one: nothing is sent', async (t) => {
  // By its value for `core.attributesFile`, or null, and by what it makes in the home of the test.
  const usual = '.config/git/attributes';
  const cases = {
    relative: () => ['attrs'],
    inside: ({ path }) => [join(path, 'attrs')],
    'the worktree itself': ({ path }) => [path],
    'through a link': ({ root, path }) => (symlinkSync(path, join(root, 'alias')), [join(root, 'alias/attrs')]),
    'through a link and back': ({ root, path }) => (symlinkSync(join(path, 'folder'), join(root, 'alias')), [`${root}/alias/../attrs`]),
    'a link of the worktree that leads out': ({ root, path }) => (symlinkSync('../out', join(path, 'attrs')), [join(path, 'attrs')]),
    'a link elsewhere through one of the worktree': ({ root, path }) => (symlinkSync('../out', join(path, 'attrs')),
      symlinkSync('wt/attrs', join(root, 'alias')), [join(root, 'alias')]),
    'a worktree that is named through a link': ({ root, path }) => (symlinkSync(root, join(root, 'alias')),
      [join(path, 'attrs'), { worktree: { path: join(root, 'alias/wt'), branch: 'run1', state: 'owned' } }]),
    'the usual file, a link to nothing there yet': ({ home, path }) => (symlinkSync(join(path, 'attrs'), join(home, usual)), [null]),
  };
  for (const [what, make] of Object.entries(cases)) {
    const run = setUpRun(t, ({ put }) => (put('folder/f', 'f\n'), put('.gitignore', '/attrs\n')));
    mkdirSync(join(run.home, '.config/git'), { recursive: true });
    const [value, more] = make(run);
    if (value) run.git('config', 'core.attributesFile', value);
    await unsent(run, 'converted-files', /is relative or leads into .*wt, where/, what, more);
  }
});

test('a file of attributes that leads elsewhere, an empty setting, and a usual file that the setting replaces do not stop the call', async (t) => {
  const cases = {
    'empty, which replaces the usual file too': ({ home, path }) => (symlinkSync(join(path, 'attrs'), join(home, '.config/git/attributes')), ''),
    'in the home, not there': () => '~/none',
    'in a folder whose name begins like that of the worktree': ({ path }) => `${path}-other/attrs`,
    'a loop of links': ({ root }) => (symlinkSync('loop', join(root, 'loop')), join(root, 'loop')),
    'the usual one not read': ({ home, path }) => (symlinkSync(join(path, 'attrs'), join(home, '.config/git/attributes')), '~/none'),
    'the usual one, a link to the main checkout': ({ home, repo }) => (symlinkSync(join(repo, 'attrs'), join(home, '.config/git/attributes')), null),
  };
  for (const [what, make] of Object.entries(cases)) {
    const run = setUpRun(t);
    mkdirSync(join(run.home, '.config/git'), { recursive: true });
    const value = make(run);
    if (value !== null) run.git('config', 'core.attributesFile', value);
    assert.equal((await run.write('$ echo new > b')).outcome, 'written', what);
  }
});

test('a git that does not know --attr-source: nothing is sent', async (t) => {
  const run = setUpRun(t);
  const { PATH } = process.env;
  Object.assign(process.env, gitBehind(t, 'case "$*" in *--attr-source*) echo "unknown option: --attr-source" >&2; exit 129;; esac'));
  await unsent(run, 'git-too-old', /git 2\.41 or later, for --attr-source: .*unknown option/s);
  process.env.PATH = PATH;
});

test('no identity to commit with, as author or as committer: nothing is sent', async (t) => {
  for (const [given, missing] of [['committer', 'AUTHOR'], ['author', 'COMMITTER']]) {
    const run = setUpRun(t);
    run.git('config', 'user.useConfigOnly', 'true');
    for (const key of ['name', 'email']) {
      run.git('config', `${given}.${key}`, 'x');
      run.git('config', '--unset', `user.${key}`);
    }
    await unsent(run, 'no-identity', new RegExp(`git cannot commit in .*GIT_${missing}_IDENT`, 's'), missing);
  }
});

test('a file whose text is unset comes back with its CRLF, whatever eol says', async (t) => {
  const rules = ['binary', '-text', '-crlf'].flatMap((unset, n) => ['lf', 'crlf'].map((eol) => [`${n}${eol}`, `${unset} eol=${eol}`]));
  const run = setUpRun(t, ({ put }) => put('.gitattributes', [...rules, ['auto', 'text=auto -crlf eol=crlf']]
    .map(([name, rule]) => `*.${name} ${rule}\n`).join('')));
  const names = rules.map(([name]) => `n.${name}`);
  const done = await run.write(`$ for n in ${names.join(' ')} n.auto; do printf 'one\\r\\n' > $n; done`);
  assert.deepEqual([done.files, done.left], [[...names].sort(), ['n.auto']]);
  for (const name of names) assert.equal(readFileSync(join(run.path, name), 'utf8'), 'one\r\n', name);
  run.assertClean();
});

test('a filled submodule, which git may be told to follow, is no concern of the look and does not stop the merge', async (t) => {
  const run = setUpRun(t, ({ git, put }) => {
    git('init', '-q', 'lib');
    put('lib/s', 's\n');
    git('-C', 'lib', 'add', 's');
    git('-C', 'lib', '-c', 'user.name=t', '-c', 'user.email=t', 'commit', '-q', '-m', 's');
    git('add', 'lib');
    git('config', 'submodule.recurse', 'true');
  });
  // A file of the submodule changes just before the look, which does not go in there.
  const { PATH } = process.env;
  Object.assign(process.env, gitBehind(t, `case "$*" in *"--attr-source"*" status "*) echo more >> "$2/lib/s";; esac`));
  assert.equal((await run.write('$ echo new > b')).outcome, 'written');
  process.env.PATH = PATH;
});

test('a file that comes into the worktree just before the look, and that the merge does not touch, does not stop it', async (t) => {
  const run = setUpRun(t);
  const { PATH } = process.env;
  Object.assign(process.env, gitBehind(t, `case "$*" in *"--attr-source"*" status "*) touch "$2/stray";; esac`));
  assert.equal((await run.write('$ echo new > b')).outcome, 'written');
  process.env.PATH = PATH;
});
