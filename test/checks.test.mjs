// The repository checks, run as commands on a temporary repository. Planted texts are built by joining: written whole, they would
// be findings of the real check in this very file.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const SCRIPTS = join(import.meta.dirname, '..', 'scripts');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|JORCH_|CI$)/.test(name)));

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

test('core size: 4,883 lines pass in silence, the next one is warned about and fails nothing', (t) => {
  const dir = repo(t, { 'src/a.mjs': '\n'.repeat(4383), 'src/commands/b.mjs': `${'\n'.repeat(499)}last`, 'test/c.mjs': '\n' });
  const full = run('core-size.mjs', dir);
  assert.equal(full.status, 0, full.output);
  assert.match(full.output, /^ +500 src\/commands\/b\.mjs$/m);
  assert.match(full.output, /^ *4883 total/m);
  assert.doesNotMatch(full.output, /warning/);
  writeFileSync(join(dir, 'src/c.mjs'), '// one more');
  const over = run('core-size.mjs', dir);
  assert.equal(over.status, 0, over.output);
  assert.match(over.output, /^core-size: warning: 1 lines above the ceiling$/m);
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
