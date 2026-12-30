// The home that the host tests give themselves, test/helpers/host.mjs, seen from test files that start no harness. Each runs with a
// false "real" home: the true one is written by live sessions meanwhile, and a defect of the helper must not reach it.
import { run, tempDir } from './helpers/repo.mjs';
import { stopAtEnd } from './helpers/cleanup.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const url = (path) => new URL(path, import.meta.url).href;

// Every entry under `folder`, with what it holds.
const tree = (folder) => readdirSync(folder, { recursive: true }).sort().map((name) => {
  const path = join(folder, name);
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) return [name, 'link', readlinkSync(path)];
  return stat.isDirectory() ? [name, 'folder'] : [name, 'file', readFileSync(path, 'utf8')];
});

// Runs a test file made of `body`, after the import of the helper, as a host test is run. `seen` is the home of a process that the
// file starts as jorch starts one. The temporary folder of the file is `tmp`, so that what it leaves goes with the test.
async function play(t, body, how = ['--test']) {
  const root = tempDir(t);
  const [real, tmp, key, file, told] = ['real', 'tmp', 'key', 'child.test.mjs', 'seen'].map((name) => join(root, name));
  mkdirSync(join(real, '.claude'), { recursive: true });
  mkdirSync(tmp);
  writeFileSync(join(real, '.claude.json'), '{ "oauthAccount": "of the human" }');
  writeFileSync(join(real, '.claude/.credentials.json'), 'the login of the human');
  writeFileSync(key, 'a-false-key\n');
  writeFileSync(file, `import '${url('./helpers/repo.mjs')}'; // first, as a host test does: it removes its temporary folder at the end
import '${url('./helpers/host.mjs')}';
import { cleanEnv } from '${url('../src/config.mjs')}';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
const asked = spawnSync(process.execPath, ['-p', "require('node:os').homedir()"], { env: cleanEnv(), encoding: 'utf8' });
writeFileSync(${JSON.stringify(told)}, asked.stdout.trim());
${body}`);
  const before = tree(real);
  const env = { HOME: real, TMPDIR: tmp, HOST_CHECK_KEY_FILE: key };
  const done = await run(process.execPath, [...how, file], { cwd: root, env });
  return { ...done, real, tmp, seen: readFileSync(told, 'utf8'), untouched: () => assert.deepEqual(tree(real), before) };
}

test('a failed file keeps its home and names it: its own, with no login and no key, seen by what it starts', async (t) => {
  const { code, stdout, real, tmp, seen, untouched } = await play(t, `
test('red', () => { throw new Error('red'); });
test('green', () => {});`);
  assert.equal(code, 1, stdout);
  assert.notEqual(seen, real, 'the home of the real one');
  assert.equal(dirname(seen), tmp, 'not a temporary home');
  assert.ok(existsSync(seen), 'the home of a failed file is removed');
  assert.equal(stdout.split('\n').filter((line) => line.includes(seen)).length, 1, `not one line with ${seen}:\n${stdout}`);
  const quiet = { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1' };
  assert.deepEqual(tree(seen), [
    ['.claude', 'folder'],
    ['.claude.json', 'file', JSON.stringify({ hasCompletedOnboarding: true })],
    ['.claude/settings.json', 'file', JSON.stringify({ env: quiet })],
  ]);
  untouched();
});

test('a file whose tests all pass says what its conversations have cost, then removes its home', async (t) => {
  const { code, stdout, tmp, seen, untouched } = await play(t, `
test('green', () => {
  const folder = join(homedir(), '.claude', 'projects', 'a-project');
  mkdirSync(folder, { recursive: true });
  const message = { id: 'm1', model: 'claude-haiku-5-5', usage: { input_tokens: 10_000, output_tokens: 20_000 } };
  writeFileSync(join(folder, 'conversation.jsonl'), JSON.stringify({ type: 'assistant', message }));
});`);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /^cost of this file at list prices: 0\.0110 \$, 1 conversations$/m);
  assert.equal(dirname(seen), tmp, 'not a temporary home');
  assert.ok(!existsSync(seen), 'the home is left');
  untouched();
});

const root = process.getuid() === 0 && 'root removes it all the same';
test('a home that cannot be removed leaves a green file green', { skip: root }, async (t) => {
  const { code, stdout, seen } = await play(t, `
test('green', () => {
  mkdirSync(join(homedir(), 'held'));
  writeFileSync(join(homedir(), 'held', 'file'), '');
  chmodSync(join(homedir(), 'held'), 0o500);
});`);
  stopAtEnd(t, () => existsSync(join(seen, 'held')) && chmodSync(join(seen, 'held'), 0o700));
  assert.ok(existsSync(join(seen, 'held', 'file')), 'the home was removed');
  assert.equal(code, 0, stdout);
});

test('a file killed by SIGKILL leaves its conversation in its own home, and nothing in the real one', async (t) => {
  const { signal, stdout, seen, untouched } = await play(t, `
test('killed', () => {
  const folder = join(homedir(), '.claude', 'projects', 'a-project');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'conversation.jsonl'), 'said');
  process.kill(process.pid, 'SIGKILL');
});`, []); // without the runner, which would hide the signal
  assert.equal(signal, 'SIGKILL', stdout);
  untouched();
  assert.equal(readFileSync(join(seen, '.claude/projects/a-project/conversation.jsonl'), 'utf8'), 'said');
});
