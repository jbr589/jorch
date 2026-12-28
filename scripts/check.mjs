// `npm run check`: the content, the size of the core, and the tests tied to the change. `npm run check:all` plays every test, and so does
// this one when the change cannot be told, or when there is none. Run from the root of the repository (npm does it).
// `--list` prints what would be played, and plays nothing. `--merge`, on the merge commit of a run (jorch.json, `suite`): everything,
// unless the merge changes only texts.
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { basename, join } from 'node:path';

// Never test/host/: its files open real sessions, which are paid for.
const TESTS = ['test/*.test.mjs', 'test/e2e/*.test.mjs'];
// Always played. Every test that reads a text (see TEXT) of this repository is here: a merge of texts alone plays nothing else.
const FIXED = [
  ...['concepts', 'names', 'plan', 'version', 'checks', 'agents'].map((name) => `test/${name}.test.mjs`),
  ...['coverage', 'nominal', 'red'].map((name) => `test/e2e/${name}.test.mjs`),
];
// As .gitlab-ci.yml counts a text.
const TEXT = /^(docs\/.+|[^/]+)\.md$/;
const TRUNKS = [['dev', 'heads'], ['origin/dev', 'remotes'], ['main', 'heads'], ['origin/main', 'remotes']];

const options = process.argv.slice(2);
if (options.some((option) => !['--list', '--merge'].includes(option))) {
  console.error('usage: node scripts/check.mjs [--list] [--merge]');
  process.exit(2);
}

// The output of git; null for the status 1 by which it says that `maybe` what is asked is not there.
function git(args, maybe = false) {
  const limits = { timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 2 ** 28 };
  const { status, stdout, stderr, error } = spawnSync('git', args, { encoding: 'utf8', ...limits });
  if (maybe && status === 1) return null;
  if (error || status !== 0) throw new Error(`git ${args[0]}: ${error?.message ?? (stderr.trim().split('\n')[0] || `status ${status}`)}`);
  return stdout;
}
const names = (args) => git(args).split('\0').filter(Boolean);
// Without renames, a renamed file counts under both names.
const DIFF = ['diff', '--name-only', '--no-renames', '-z'];

// { files, since }: the files of the change, and what they differ from, in words.
function change() {
  if (options.includes('--merge')) {
    if (git(['rev-parse', '-q', '--verify', 'HEAD^2'], true) === null) throw new Error('HEAD is not a merge commit');
    return { files: names([...DIFF, 'HEAD^1', 'HEAD', '--']), since: 'the first parent of HEAD' };
  }
  const found = TRUNKS.find(([name, kind]) => git(['rev-parse', '-q', '--verify', `refs/${kind}/${name}^{commit}`], true) !== null);
  if (!found) throw new Error(`none of ${TRUNKS.map(([name]) => name).join(', ')} exists`);
  const [trunk, kind] = found;
  const base = git(['merge-base', 'HEAD', `refs/${kind}/${trunk}`], true)?.trim();
  if (!base) throw new Error(`HEAD and ${trunk} have no common commit`);
  // Against the files on the disk, committed or not, and the new ones that git does not ignore.
  const files = [...names([...DIFF, base, '--']), ...names(['ls-files', '--others', '--exclude-standard', '-z'])];
  return { files, since: `${base.slice(0, 12)}, where HEAD left ${trunk}` };
}

const tests = globSync(TESTS).sort();
const gone = FIXED.filter((file) => !tests.includes(file));
if (gone.length) {
  console.error(`check: in the fixed list of scripts/check.mjs, and gone: ${gone.join(', ')}`);
  process.exit(1);
}

// Why everything is played, or nothing when the choice holds.
let everything;
let changed = null;
let unnamed = [];
const chosen = new Set(FIXED);
try {
  const { files, since } = change();
  changed = [...new Set(files)].sort();
  for (const file of changed) {
    if (tests.includes(file)) chosen.add(file);
    if (!file.startsWith('src/')) continue;
    const name = basename(file, '.mjs');
    const named = tests.filter((test) => basename(test) === `${name}.test.mjs` || basename(test).startsWith(`${name}-`));
    if (!named.length) unnamed.push(file);
    else for (const test of named) chosen.add(test);
  }
  if (!changed.length) everything = `there is no change since ${since}`;
  else if (options.includes('--merge') && !changed.every((file) => TEXT.test(file))) everything = 'the merge changes more than texts';
  else console.log(`check: the tests tied to the change since ${since}`);
} catch (error) {
  everything = `the change cannot be told: ${error.message}`;
}

const played = everything ? tests : tests.filter((file) => chosen.has(file));
if (everything) console.log(`check: everything is played: ${everything}`);
console.log([`check: ${played.length} of ${tests.length} test files:`, ...played.map((file) => `  ${file}`)].join('\n'));
if (changed) console.log(`check: changed in src/, with no test file named after it: ${unnamed.join(', ') || 'nothing'}`);
console.log('check: the whole suite is `npm run check:all`');

if (!options.includes('--list')) {
  const script = (name) => [join(import.meta.dirname, name)];
  for (const args of [script('check-content.mjs'), script('core-size.mjs'), ['--test', ...played]]) {
    const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (status !== 0) process.exit(status ?? 1);
  }
}
