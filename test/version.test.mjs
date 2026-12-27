// `jorch version`: what a report of a problem quotes. It has to work where nothing else does, so it opens no registry.
import { run, tempDir, CLI } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { HOOKS, VERSION } from '../src/config.mjs';
import { SCHEMA, openRegistry } from '../src/registry.mjs';

const LINE = `jorch ${VERSION}, schema ${SCHEMA} of the registry, hooks ${HOOKS}\n`;
const version = (state, env = {}, ...words) =>
  run(process.execPath, [CLI, 'version', ...words], { env: { JORCH_STATE_DIR: state, ...env } });
const said = ({ code, stdout, stderr }) => ({ code, stdout, stderr });
const EXPECTED = { code: 0, stdout: LINE, stderr: '' };

test('it gives the version of package.json, the schema of a registry made now, and the number of the hooks', (t) => {
  const { version: written } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(written, /^\d+\.\d+\.\d+$/);
  assert.equal(VERSION, written);
  const registry = openRegistry({ dir: join(tempDir(t), 'state') });
  assert.equal(registry.get('SELECT schema FROM meta').schema, SCHEMA);
  registry.close();
});

test('it creates no file, in an empty state folder or without one', async (t) => {
  const root = tempDir(t);
  const state = join(root, 'state');
  assert.deepEqual(said(await version(state)), EXPECTED);
  assert.deepEqual(readdirSync(root), []);
  mkdirSync(state, { mode: 0o700 });
  assert.deepEqual(said(await version(state)), EXPECTED);
  assert.deepEqual(readdirSync(state), []);
});

// Of the three looks that src/cli.mjs takes at a registry, the one for a conversation would fail on this one. The two others hide
// their error, but they create the file: the test above sees them.
test('it answers beside a registry that cannot be opened, from a session, a terminal or a conversation', async (t) => {
  const state = tempDir(t);
  writeFileSync(join(state, 'registry.db'), 'not a registry');
  const session = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  for (const env of [{}, session, { CLAUDE_CODE_SESSION_ID: 'a' }]) assert.deepEqual(said(await version(state, env)), EXPECTED);
  assert.equal(readFileSync(join(state, 'registry.db'), 'utf8'), 'not a registry');
  assert.deepEqual(readdirSync(state), ['registry.db']);
});

test('it takes no argument', async (t) => {
  const { code, stderr } = await version(tempDir(t), {}, 'S1');
  assert.deepEqual([code, stderr], [2, 'usage: jorch version\n']);
});

// Each place that says which version this is. A new version changes them all, and nothing in this test.
test('package.json, its lock, the changelog, the README and the guide name one version', () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version], [VERSION, VERSION]);
  assert.ok(read('CHANGELOG.md').split('\n').includes(`## [${VERSION}]`), 'the changelog has a section for it');
  const [readme, guide] = [read('README.md'), read('docs/getting-started.md')];
  const [, from] = /^### From a version without the command$([^]*?)^### /m.exec(guide);
  const install = /git clone --branch v(\S+) --depth 1 https:\/\/github\.com\/jbr589\/jorch\.git/g;
  for (const [text, pattern, times] of [
    [readme, install, 1],
    [readme, /prints a line that starts with\s+`jorch ([^`]+)`/g, 1],
    [guide, install, 1],
    [guide, /Take the version `v([^`]+)`/g, 1],
    [guide, /The first prints `jorch ([^`]+)`/g, 1],
    [from, /`v(\d[^`]*)`|(?:tag|--detach) v(\S+)/g, 3],
  ]) {
    const found = [...text.matchAll(pattern)].map(([, one, other]) => one ?? other);
    assert.deepEqual(found, Array(times).fill(VERSION), String(pattern));
  }
});
