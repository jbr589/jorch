// The tables of docs/coverage.md name every failure class of the increments so far, and scenarios C, F, U, V, W, X, Y and Z,
// and tests that exist, run and pass.
import { run } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readJunit } from '../../src/integrate.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// As docs/spec/increments.md declares them for increment 1, versions 2a, 2b and 5a, increment 3, version 4a, the version of
// several repositories, the small task and the cost.
const CLASSES = {
  ...{ F1: 'full', F2: 'full', F3: 'full', F4: 'full', F5: 'full', F6: 'full', F7: 'partial' },
  ...{ F9: 'full', F11: 'full', F12: 'full', F13: 'partial' },
  ...{ F14: 'partial', F15: 'partial', F16: 'partial', F17: 'full', F18: 'full' },
  ...{ C: 'full', F: 'partial', U: 'full', V: 'full', W: 'full', X: 'full', Y: 'full', Z: 'full' },
};

const text = readFileSync(`${ROOT}docs/coverage.md`, 'utf8');
const rows = [...text.matchAll(/^\| (F\d*|C|U|V|W|X|Y|Z) \| (.*) \|$/gm)].map(([, id, rest]) => [id, ...rest.split(' | ')]);
const named = (cell) => [...cell.matchAll(/`(test\/[\w./-]+\.test\.mjs): ([^`]+)`/g)].map(([, file, name]) => ({ file, name }));

test('one line per scenario followed and per failure class of the increment, with its tests and what a partial one lacks', () => {
  assert.deepEqual(Object.fromEntries(rows.map(([id, , coverage]) => [id, coverage])), CLASSES);
  assert.equal(rows.length, Object.keys(CLASSES).length);
  for (const [id, , coverage, tests, missing, ...more] of rows) {
    assert.ok(named(tests).length, `${id} names no test`);
    assert.equal(missing === 'nothing', coverage === 'full', `${id} is ${coverage}, and misses: ${missing}`);
    assert.deepEqual(more, []);
  }
});

test('every test named there exists, runs and passes', async () => {
  const files = [...Map.groupBy(rows.flatMap(([, , , tests]) => named(tests)), ({ file }) => file)];
  // All are waited for before any is judged: killed, they would leave their harnesses behind. The time limit ends each of them.
  // They all run at once: on a small machine a test takes four times as long as alone, so the limit is wide.
  const results = await Promise.all(files.map(([file, tests]) => {
    const patterns = tests.map(({ name }) => `--test-name-pattern=^${RegExp.escape(name)}$`);
    const args = ['--test', '--test-timeout=180000', '--test-reporter=junit', ...patterns, file];
    return run(process.execPath, args, { cwd: ROOT });
  }));
  for (const [index, [file, tests]] of files.entries()) {
    const { code, stdout, stderr } = results[index];
    const cases = readJunit(stdout) ?? assert.fail(`${file}: no result (${code}) ${stderr}`);
    for (const { name } of tests) {
      const found = cases.filter((one) => one.name === name);
      assert.equal(found.length, 1, `${file} has no test "${name}"`);
      const [{ skipped, failure, error }] = found;
      assert.ok(!skipped, `skipped in ${file}: ${name}`);
      assert.ok(!failure && !error, `red in ${file}: ${name}\n${stdout.slice(0, 2000)}`);
    }
  }
});
