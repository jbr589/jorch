// Criterion 5 of increment 6a-1, for what a scan says: the cases that the real scanner plays too in `test/host`, then what only a false
// one can do.
import { makeRepo } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../src/config.mjs';
import { scan, scanLeaving, strays } from '../src/scan.mjs';
import { ends } from './helpers/e2e.mjs';
import { playCases } from './helpers/scan-cases.mjs';
import { falseScanner, planted } from './helpers/scanner.mjs';

const { PATH, TMPDIR } = process.env;
// The false scanner for this test, first in the PATH of this process.
function install(t, lines) {
  const scanner = falseScanner(t, lines);
  process.env.PATH = scanner.env.PATH;
  t.after(() => (process.env.PATH = PATH));
  return scanner;
}

playCases((name, play) => test(name, (t) => {
  install(t);
  return play(t);
}));

// A branch of one commit that holds a secret, and a temporary folder of its own.
function branch(t) {
  const made = makeRepo(t, { 'a.txt': 'one\n' });
  const base = made.git('rev-parse', 'dev');
  const secret = planted();
  const head = made.commit({ 'token.txt': `${secret}\n` }, `add ${secret}`);
  const temporary = join(made.root, 'tmp');
  mkdirSync(temporary);
  process.env.TMPDIR = temporary;
  t.after(() => (TMPDIR === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = TMPDIR)));
  return { ...made, base, head, secret, left: () => readdirSync(temporary), scan: (limit) => scan(made.repo, base, head, base, [], limit) };
}

test('the scanner gets the range as commit identifiers, hides what it finds, and nothing of its work is left', async (t) => {
  const { calls } = install(t);
  const { base, head, left, scan: of, secret } = branch(t);
  const { findings } = await of();
  assert.equal(findings.length, 2);
  assert.ok(!findings.join().includes(secret));
  assert.deepEqual(left(), []);
  const [git, dir, identity, ...others] = calls(); // the message, then the identity of the commit
  assert.deepEqual(others, []);
  assert.match(identity, /^stdin /);
  assert.match(git, new RegExp(`^git --log-opts=--root --text --remerge-diff ${base}\\.\\.${head} \\. --redact --ignore-gitleaks-allow -c `));
  assert.match(dir, /^stdin --redact --ignore-gitleaks-allow -c /);
});

test('a scan that fails says so, whatever the exit code, repeats no text, and leaves nothing', async (t) => {
  const says = (level, text) => `echo '1:00PM ${level} ${text}' >&2`;
  const cases = {
    'an error line, exit 0': [`${says('ERR', 'boom')}; echo '[]'; exit 0`, /gitleaks failed: ERR boom$/],
    'a fatal line': [`${says('FTL', 'boom')}; exit 1`, /gitleaks failed: FTL boom$/],
    'an exit code': ['echo broken >&2; exit 2', /gitleaks failed: \(2\) broken$/],
    'no result': [`${says('INF', '1 commits scanned.')}; exit 0`, /result that cannot be read$/],
    'a result cut short': [`${says('INF', '1 commits scanned.')}; echo '[{"Secret": "hidden'; exit 0`, /result that cannot be read$/],
    'nothing read': [`${says('INF', '0 commits scanned.')}; echo '[]'; exit 0`, /has read nothing, where git counts added lines$/],
    'no count': ["echo '[]'; exit 0", /has read nothing, where git counts added lines$/],
  };
  for (const [name, [lines, why]] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const { calls } = install(t, lines);
      const made = branch(t);
      await assert.rejects(made.scan(), (error) => why.test(error.message) && !error.message.includes('hidden'));
      assert.equal(calls().length, 1);
      assert.deepEqual(made.left(), []);
    });
  }
});

test('the reason of a failed scan holds nothing that another try would change: a time, the temporary folder, an address', async (t) => {
  // `$*` names the files of the temporary folder, and `$$` is another number at each call.
  const cases = {
    'an error line': ['echo "$(($$ % 12 + 1)):$(($$ % 50 + 10))AM ERR unable to open $7" >&2; exit 1',
      'gitleaks failed: ERR unable to open jorch-scan/rules.toml'],
    'no line of its own': [`echo "10:$(($$ % 50 + 10))PM INF scanned in $$ms" >&2; echo "12:00:$(($$ % 50 + 10)) WRN slow $$" >&2
echo "panic: at 0x$$ in goroutine $$ of $7" >&2; exit 2`, 'gitleaks failed: (2) panic: at 0x? in goroutine ? of jorch-scan/rules.toml'],
    'a time without a half of the day': ['echo "23:$(($$ % 50 + 10)) broken" >&2; exit 2', 'gitleaks failed: (2) broken'],
  };
  for (const [name, [lines, reason]] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      install(t, lines);
      const made = branch(t);
      for (const _ of [1, 2]) await assert.rejects(made.scan(), { message: reason });
    });
  }
});

// A scanner that finds nothing, and says that it has read all that it was given.
const WELL = 'echo "1:00PM INF 1 commits scanned, scanned ~$(wc -c) bytes" >&2; echo "[]"; exit 0';

test('a message that the scanner does not say to have read whole is a failed scan, and so are messages that git gives cut short', async (t) => {
  await t.test('read in part', async (t) => {
    for (const said of ['', ', scanned ~100000 bytes']) {
      install(t, `echo '1:00PM INF 1 commits scanned${said}' >&2; echo '[]'; exit 0`);
      const made = branch(t);
      await assert.rejects(made.scan(), new RegExp(`^Error: gitleaks has not read the whole message of ${made.head}$`));
      assert.deepEqual(made.left(), []);
    }
  });
  await t.test('a text of a header', async (t) => {
    // All but the identity is read as the true scanner would say: whole.
    install(t, `[ "$1" = stdin ] || { ${WELL}; }
file=$(mktemp "\${7%/*}/XXXXXX"); cat > "$file"; bytes=$(wc -c < "$file"); grep -q '<test>' "$file" && bytes=1
echo "1:00PM INF scanned ~$bytes bytes" >&2; echo "[]"; exit 0`);
    const made = branch(t);
    await assert.rejects(made.scan(), { message: `gitleaks has not read the whole (author) of ${made.head}` });
  });
  await t.test('cut short', async (t) => {
    install(t, WELL);
    const { repo, base, head } = branch(t);
    const input = 'a line of a long message\n'.repeat(3_000_000);
    const long = execFileSync('git', ['-C', repo, 'commit-tree', `${head}^{tree}`, '-p', head], { env: cleanEnv(), input, encoding: 'utf8' });
    await assert.rejects(scan(repo, base, long.trim(), base), /^Error: the messages of the commits are too long to be read$/);
  });
});

test('a text is read once, however many commits hold it, and the failure given is the one of the first text', async (t) => {
  await t.test('once', async (t) => {
    const { calls } = install(t, WELL);
    const made = branch(t);
    let head = made.head;
    // Each with a date of its own: the identity is one text all the same.
    for (const [second, message] of ['same', 'same', 'other'].entries()) {
      const date = `170000000${second} +0100`;
      const env = cleanEnv({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      const args = ['-C', made.repo, 'commit-tree', `${head}^{tree}`, '-p', head, '-m', message];
      head = execFileSync('git', args, { env, encoding: 'utf8' }).trim();
    }
    await scan(made.repo, made.base, head, made.base);
    // The messages `add <secret>`, `same`, `other`, and one identity.
    assert.equal(calls().filter((call) => call.startsWith('stdin')).length, 4);
  });
  await t.test('first', async (t) => {
    // Every text fails to be read; the first one is the last to say so.
    install(t, `[ "$1" = git ] && { ${WELL}; }
if grep -q newest; then sleep 1; fi
echo "1:00PM INF scanned ~1 bytes" >&2; echo "[]"; exit 0`);
    const made = branch(t);
    const [second, newest] = [made.commit({ b: 'b\n' }, 'second'), made.commit({ c: 'c\n' }, 'newest')];
    assert.notEqual(second, newest);
    await assert.rejects(scan(made.repo, made.base, newest, made.base), { message: `gitleaks has not read the whole message of ${newest}` });
  });
});

test('a commit that git does not give whole is a failed scan, however git says it, or does not', async (t) => {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // A git that ends without reading its input may break the pipe first: spawnSync then gives EPIPE in place of what git said.
  const cases = {
    missing: ['while read id; do echo "$id missing"; done', /^git has not given the commit \w{40} whole$/],
    'cut short': [`'${real}' "$@" | head -c 100`, /^git has not given the commit \w{40} whole$/],
    'nothing at all': ['cat >/dev/null', /^git has not given the commit \w{40} whole$/],
    'an exit code': ['cat >/dev/null; echo "fatal: broken in $PWD" >&2; exit 128', /^git failed: fatal: broken in jorch-scan\/empty$/],
    'no end': ['exec sleep 600', /^the scan did not end within its limit: SIGKILL, out of time$/],
  };
  for (const [name, [lines, why]] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      install(t, WELL);
      const made = branch(t);
      const bin = join(made.root, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'git'), `#!/bin/sh\n[ "$1 $2" = 'cat-file --batch' ] || exec '${real}' "$@"\n${lines}\n`, { mode: 0o700 });
      process.env.PATH = `${bin}:${process.env.PATH}`;
      await assert.rejects(ends(made.scan(name === 'no end' ? 3000 : undefined), 'the end of the scan', 60), (error) => why.test(error.message));
      assert.deepEqual(made.left(), []);
    });
  }
});

test('a file of the temporary folder that cannot be written is said without the random name of the folder', async (t) => {
  // `$7` is a file of that folder: the reader of the first text finds a folder where it writes.
  install(t, `[ "$1" = git ] && mkdir -p "\${7%/*}/message-0"; ${WELL}`);
  const made = branch(t);
  const message = "EISDIR: illegal operation on a directory, open 'jorch-scan/message'";
  await assert.rejects(made.scan(), { message });
  assert.deepEqual(made.left(), []);
});

test('a range that git cannot read is a failed scan, though the scanner says that all is well', async (t) => {
  install(t, WELL);
  const { repo, head, base } = branch(t);
  assert.deepEqual((await scan(repo, base, head, base)).findings, []);
  await assert.rejects(scan(repo, 'f'.repeat(40), head, base), /^Error: git failed: /);
});

test('no scanner is said by its name, and one that never ends is stopped at the limit', async (t) => {
  await t.test('missing', async (t) => {
    const made = branch(t);
    const bin = join(made.root, 'bin');
    mkdirSync(bin);
    symlinkSync(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
    process.env.PATH = bin;
    t.after(() => (process.env.PATH = PATH));
    await assert.rejects(made.scan(), /^Error: gitleaks is not on this machine: install it$/);
  });
  await t.test('endless', async (t) => {
    install(t, 'sleep 600');
    const made = branch(t);
    await assert.rejects(ends(made.scan(3000), 'the limit of the scan', 60), { message: 'the scan did not end within its limit: SIGKILL, out of time' });
    assert.deepEqual(made.left(), []);
  });
});

test('what leaves is given in one order, by file, the new content first, then line and rule, whatever the order of the scanner', async (t) => {
  install(t);
  const made = makeRepo(t, { 'a.txt': 'one\n', '.gitleaks.toml': '[extend]\nuseDefault = true\n' });
  const needle = ['nee', 'dle12345678'].join('');
  const rules = made.commit({ '.gitleaks.toml': `[extend]\nuseDefault = true\n\n[[rules]]\nid = "own"\nregex = '''needle[0-9]{8}'''\n` });
  const base = made.commit({ 'b.txt': `${planted()}\nx\n` });
  // The scanner gives the rules of the repository first, so line 10 before line 2; both rules on line 10, its own one first.
  const head = made.commit({ 'b.txt': 'x\n', 'c.txt': `\n${planted()}\n${'\n'.repeat(7)}${needle} ${planted()}\n`, 'a.txt': `${needle}\n` });
  const { findings: found } = await scanLeaving(made.repo, head, base, rules);
  assert.deepEqual(found.map(({ file, line, rule, ofBase }) => `${ofBase ? '-' : ''}${file}:${line}:${rule}`),
    ['a.txt:1:own', '-b.txt:1:gitlab-pat', 'c.txt:2:gitlab-pat', 'c.txt:10:gitlab-pat', 'c.txt:10:own']);
});

test('a look at what leaves that fails says why, without the temporary folder, and never takes a cut answer of git for a whole one', async (t) => {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  await t.test('no temporary folder', async (t) => {
    install(t);
    const made = branch(t);
    process.env.TMPDIR = join(made.root, 'gone');
    await assert.rejects(scanLeaving(made.repo, made.head, null, made.base),
      { message: "ENOENT: no such file or directory, mkdtemp 'jorch-scan'" });
  });
  // Cut, an answer keeps its whole lines only: it is then far shorter than the limit, and without a line feed nothing is left of it.
  for (const [name, first] of [['git says too much, without a line feed', ''], ['git says too much after a whole line', 'echo line\n']]) {
    await t.test(name, async (t) => {
      install(t);
      const made = branch(t);
      const bin = join(made.root, 'bin');
      mkdirSync(bin);
      const lines = `#!/bin/sh\n[ "$1" = diff-tree ] || exec '${real}' "$@"\n${first}head -c 70000000 /dev/zero\n`;
      writeFileSync(join(bin, 'git'), lines, { mode: 0o700 });
      process.env.PATH = `${bin}:${process.env.PATH}`;
      await assert.rejects(scanLeaving(made.repo, made.head, made.base, made.base), { message: 'git says more than can be read' });
      assert.deepEqual(made.left(), []);
    });
  }
  await t.test('endless', async (t) => {
    install(t, 'sleep 600');
    const made = branch(t);
    await assert.rejects(ends(scanLeaving(made.repo, made.head, null, made.base, 3000), 'the limit of the scan', 60),
      { message: 'the scan did not end within its limit: SIGKILL, out of time' });
  });
});

test('the files to look at: those that no pattern of the scope matches, and those that change what the scanner excuses', () => {
  const files = ['src/a.mjs', 'private.txt', 'src/a.mjs', '.gitleaks.toml', 'docs/.gitleaksignore', '.gitleaksignore', 'private.txt'];
  const scope = ['src/**', '.gitleaks.toml', 'docs/**/.*'];
  const read = { 'outside the scope': 'private.txt, .gitleaksignore', 'what the scanner excuses': '.gitleaks.toml, .gitleaksignore' };
  assert.deepEqual(strays(files, scope), read);
  assert.deepEqual(strays(files), { ...read, 'outside the scope': 'none' });
  assert.equal(strays(['a\nwarning: b'], ['src/**'])['outside the scope'], 'a warning: b', 'a name makes no line of its own');
});
