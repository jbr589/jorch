// Scenario S, criteria 6 to 8 of increment 5: what T plays, it plays one at a time, and two works green alone and red together
// never reach the trunk. Only `jorch` commands.
import { PROJECT } from '../helpers/repo.mjs';
import { ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// The state folder, from the one that a command of the project is given.
const ROOT = 'L=$(cd "$JORCH_STATE_DIR/../../.." && pwd -P)';
const work = (name, more) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name), ...more });

// The runs S2, S3... of the plans, in the order of `criteria`, all made from the same base.
async function runs(t, criteria, files = {}) {
  const names = Object.keys(criteria);
  const plans = names.map((name) => [`${name}.md`, planText(name, { criterion: criteria[name] })]);
  const project = await startProject(t, { ...Object.fromEntries(plans), ...files });
  for (const name of names) await project.go(`${name}.md`);
  for (const name of names) ok(await project.O.jorch('launch', name));
  // A commit made after the first check of a task: checked and reviewed again.
  project.again = async (head, address) => {
    const checked = ok(await project.harness(address).jorch('task', 'check')).stdout;
    assert.match(checked, new RegExp(`^green: ${head}\n`));
    project.review(head, address);
  };
  // The trunk merged into the branch, nothing corrected.
  project.mergeTrunk = async (address) => {
    project.inTree(address, 'merge', '-q', '--no-edit', 'dev');
    await project.again(project.inTree(address, 'rev-parse', 'HEAD'), address);
  };
  return project;
}

const LIMIT = `import { readdirSync } from 'node:fs';
import { test } from 'node:test';
test('one item at most', () => { if (readdirSync('src/items').length > 1) throw new Error('too many'); });
`;

test('scenario S: green alone, red together: refused by the tests of the first or the criterion of the second', async (t) => {
  const criteria = {
    a: ['sh', '-c', `${ROOT}; echo played >> "$L/a-played"`],
    b: ['node', '--test', 'test/b.test.mjs'],
    c: ['sh', '-c', 'test ! -e src/a.mjs || test -e src/knows.mjs'],
  };
  const project = await runs(t, criteria, { 'src/items/first.mjs': '' });
  const { git, state } = project;
  await project.ready(work('a', { 'test/limit.test.mjs': LIMIT }), 'S2');
  ok(await project.integrate('S2'));
  assert.equal(readFileSync(join(state, 'a-played'), 'utf8'), 'played\n', 'the trunk has not moved: nothing is played twice');
  const first = git('rev-parse', 'dev');

  // Only a test of the first one shows it, also once the trunk is merged into the branch.
  await project.ready(work('b', { 'src/items/second.mjs': '' }), 'S3');
  refused(await project.integrate('S3'), 'tests-red', /one item at most/);
  const [, attempt] = await project.rows('integration');
  assert.deepEqual([attempt.state, attempt.expected], ['refused', first], 'prepared on the merge of the first one');
  await project.mergeTrunk('S3');
  refused(await project.integrate('S3'), 'tests-red', /one item at most/);
  assert.equal(git('rev-parse', 'dev'), first);
  project.inTree('S3', 'rm', '-q', 'src/items/second.mjs');
  await project.again(project.commit({ 'src/other.mjs': '' }, 'S3'), 'S3');
  ok(await project.integrate('S3'));
  const second = git('rev-parse', 'dev');

  // Only its own criterion shows it.
  await project.ready(work('c'), 'S4');
  refused(await project.integrate('S4'), 'tests-red', /the criterion is red once merged/);
  assert.equal(git('rev-parse', 'dev'), second);
  project.inTree('S4', 'merge', '-q', '--no-edit', 'dev');
  await project.again(project.commit({ 'src/knows.mjs': '' }, 'S4'), 'S4');
  ok(await project.integrate('S4'));
  assert.equal(project.merges(), 3);
});

test('the same lines changed: a conflict, solved in the branch, checked, reviewed and landed; no commit is lost', async (t) => {
  const project = await runs(t, { a: ['true'], b: ['true'] });
  const { git } = project;
  const heads = [await project.ready(work('a', { 'src/same.mjs': 'a\n' }), 'S2')];
  ok(await project.integrate('S2'));
  heads.push(await project.ready(work('b', { 'src/same.mjs': 'b\n' }), 'S3'));
  refused(await project.integrate('S3'), 'merge-conflict', /src\/same\.mjs/);
  assert.throws(() => project.inTree('S3', 'merge', '-q', '--no-edit', 'dev'));
  await project.again(project.commit({ 'src/same.mjs': 'a\nb\n' }, 'S3'), 'S3');
  ok(await project.integrate('S3'));
  assert.equal(git('show', 'dev:src/same.mjs'), 'a\nb');
  for (const head of heads) git('merge-base', '--is-ancestor', head, 'dev'); // it fails when the commit is not there
});

// Every command of the project writes when it begins and ends, and waits while the file `hold-<its kind>` exists.
const mark = (kind) => `${ROOT}; echo "begin ${kind} $$" >> "$L/log"; n=0
while [ -e "$L/hold-${kind}" ] && [ $n -lt 1000 ]; do sleep 0.02; n=$((n+1)); done; sleep 0.05; echo "end ${kind} $$" >> "$L/log"`;

test('three runs that check and merge at once, after a killed check: never two commands at work', async (t) => {
  const tests = `${ROOT}; echo "begin tests $$" >> "$L/log"; node --test --test-reporter=junit "$@"; code=$?
echo "end tests $$" >> "$L/log"; exit $code`;
  const config = { ...PROJECT, prepare: ['sh', '-c', mark('prepare')], test: { ...PROJECT.test, command: ['sh', '-c', tests, 'sh'] } };
  // `a` is red the first time that its criterion ends, green the second: another run is live, so it is played once more.
  const red = '[ -e "$L/once" ] || { touch "$L/once"; exit 1; }';
  const criteria = { a: ['sh', '-c', `${mark('criterion')}\n${red}`], b: ['sh', '-c', mark('criterion')], c: ['sh', '-c', mark('criterion')] };
  const project = await runs(t, criteria, { 'jorch.json': JSON.stringify(config) });
  const { state } = project;
  const call = (address, ...args) => project.as({ JORCH_SESSION: address, JORCH_ATTEMPT: '1' })(...args);
  const log = () => (existsSync(join(state, 'log')) ? readFileSync(join(state, 'log'), 'utf8').trim().split('\n') : []);
  const began = (count) =>
    until(`${count} criteria at work`, () => log().filter((line) => line.startsWith('begin criterion ')).length >= count);
  const sessions = [['a', 'S2'], ['b', 'S3'], ['c', 'S4']];
  const heads = new Map();
  for (const [name, address] of sessions) {
    ok(await call(address, 'task', 'start'));
    heads.set(address, project.commit(work(name), address));
  }

  // The check of S3 is killed while its criterion runs: that command is stopped, and the one of S4 goes on.
  writeFileSync(join(state, 'hold-criterion'), '');
  const killed = call('S3', 'task', 'check');
  await began(1);
  const leader = log().at(-1).split(' ')[2];
  const waiting = call('S4', 'task', 'check');
  let said = '';
  waiting.child.stderr.on('data', (text) => (said += text));
  await until('the wait', () => said.includes('waiting for the check of S3'));
  killed.child.kill('SIGKILL');
  await began(2);
  rmSync(join(state, 'hold-criterion'));
  ok(await waiting);
  assert.equal(log().filter((line) => line === `end criterion ${leader}`).length, 0);
  const before = log().length;

  const results = await Promise.all(sessions.map(async ([, address]) => {
    assert.match(ok(await call(address, 'task', 'check')).stdout, new RegExp(`^green: ${heads.get(address)}\n`));
    project.review(heads.get(address), address);
    return ok(await call(address, 'integrate', '--review', project.out('review.md', address)));
  }));
  assert.equal(results.length, 3);
  assert.equal(project.merges(), 3);
  const after = log().slice(before);
  for (let index = 0; index < after.length; index += 2) {
    assert.equal(after[index + 1], after[index].replace(/^begin/, 'end'), after.join('\n'));
  }
});
