// Criterion 5 of increment 6a-1, for what a scan says: the cases that the real scanner plays too in `test/host`, then what only a false
// one can do.
import { makeRepo } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../src/config.mjs';
import { scan, strays } from '../src/scan.mjs';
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
  const [git, dir, ...others] = calls();
  assert.deepEqual(others, []);
  assert.match(git, new RegExp(`^git --log-opts=--root --text --remerge-diff ${base}\\.\\.${head} \\. --redact --ignore-gitleaks-allow -c `));
  assert.match(dir, /^stdin --redact --ignore-gitleaks-allow -c /);
});

test('a scan that fails says so, whatever the exit code, repeats no text, and leaves nothing', async (t) => {
  const says = (level, text) => `echo '1:00PM ${level} ${text}' >&2`;
  const cases = {
    'an error line, exit 0': [`${says('ERR', 'boom')}; echo '[]'; exit 0`, /gitleaks failed: 1:00PM ERR boom$/],
    'a fatal line': [`${says('FTL', 'boom')}; exit 1`, /gitleaks failed: 1:00PM FTL boom$/],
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
  await t.test('cut short', async (t) => {
    install(t, WELL);
    const { repo, base, head } = branch(t);
    const input = 'a line of a long message\n'.repeat(3_000_000);
    const long = execFileSync('git', ['-C', repo, 'commit-tree', `${head}^{tree}`, '-p', head], { env: cleanEnv(), input, encoding: 'utf8' });
    await assert.rejects(scan(repo, base, long.trim(), base), /^Error: the messages of the commits are too long to be read$/);
  });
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
    await assert.rejects(ends(made.scan(3000), 'the limit of the scan', 60), /out of time/);
    assert.deepEqual(made.left(), []);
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
