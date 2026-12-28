// The tables of docs/coverage.md name every failure class of the increments so far, and scenarios C, F, U, V, W, X, Y and Z,
// and tests that are there, neither skipped nor to do, in files that `npm run check` plays. That they pass is what it says.
import '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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

// The line that declares a test: `test.skip` or `test.todo`, its name as written, and what follows the name, there or on the
// next line.
const DECLARED = /^\s*(?:await )?(?:t\.)?test(?:\.(\w+))?\((['"`])((?:\\.|(?!\2).)*)\2,\s*(.*)$/gm;
const escaped = (words) => RegExp.escape(words.replace(/\\(.)/g, '$1'));
// The names that a declaration can give: in a name between backticks, each `${...}` of a loop stands for any text.
const names = (quote, written) =>
  new RegExp(`^${(quote === '`' ? written.split(/\$\{[^}]*\}/) : [written]).map(escaped).join('.*')}$`);
// Only the function, or options read whole there, with no brace inside, that hold neither `skip` nor `todo`: what a name
// stands for is not known.
const runs = (rest) => /^(async\b|\(|function\b)/.test(rest) || /^\{(?![^{}]*(\.\.\.|\bskip\b|\btodo\b))[^{}]*\}\s*,/.test(rest);

test('every test named there is in a file that the check plays, under that very name, neither skipped nor to do', () => {
  const { scripts } = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'));
  const played = [...scripts.check.split('node --test ')[1].matchAll(/"([^"]+)"/g)].map(([, glob]) => glob);
  for (const { file, name } of rows.flatMap(([, , , tests]) => named(tests))) {
    assert.ok(played.some((glob) => matchesGlob(file, glob)), `${file} is not played by npm run check: ${name}`);
    const source = readFileSync(`${ROOT}${file}`, 'utf8');
    const found = [...source.matchAll(DECLARED)].filter(([, , quote, written]) => names(quote, written).test(name));
    assert.equal(found.length, 1, `${file} has no test "${name}"`);
    const [[, mode, , , rest]] = found;
    assert.ok(!mode && runs(rest), `skipped or to do, or not known, in ${file}: ${name}`);
  }
});
