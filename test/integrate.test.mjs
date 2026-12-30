import { NOEXEC } from './helpers/noexec.mjs';
import { PROJECT, gitBehind, makeRepo, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import { ask as bare } from '../src/gates-ask.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { INTEGRATION_DELAY, git as gitIn } from '../src/config.mjs';
import { decide } from '../src/decide.mjs';
import { answer as receive } from '../src/gates-answer.mjs';
import { answer } from './helpers/answer.mjs';
import { ends, ok, refused, startProject, until, planText as wholePlan } from './helpers/e2e.mjs';
import { freeze, heavy } from './helpers/heavy.mjs';
import { commitOf, createWorktree } from '../src/git.mjs';
import { identity } from '../src/hold.mjs';
import { readJunit } from '../src/integrate.mjs';
import { caller, notify } from '../src/registry.mjs';
import { BLINDS } from './helpers/scan-cases.mjs';
import { OWN, RULE, excusing, falseScanner, planted, without } from './helpers/scanner.mjs';

const planText = (criterion) => wholePlan('hello', { scope: ['**'], criterion });
const GREEN = "import { test } from 'node:test';\ntest('fine', () => {});\n";
const RED = "import { test } from 'node:test';\ntest('broken', () => { throw new Error('no'); });\n";
const SKIPPED = "import { test } from 'node:test';\ntest.skip('later', () => {});\ntest.todo('one day', () => {});\n";
const NONE = "console.log('nothing here');\n";
const project = (changes) => JSON.stringify({ ...PROJECT, ...changes });

// The run S1 of the plan `hello`, active, its worktree on `S1`; `ready` commits there, and has the commit checked and reviewed.
function setUp(t, files = {}, criterion) {
  const own = { 'p.md': planText(criterion), 'code.js': '1\n', 'test/old.test.mjs': GREEN, '.gitleaks.toml': OWN };
  const made = makeRepo(t, { ...own, ...files });
  const { git, repo, state, root } = made;
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const base = git('rev-parse', 'dev');
  const revision = git('rev-parse', 'dev:p.md');
  mkdirSync(join(state, 'worktrees'));
  const path = join(realpathSync(state), 'worktrees', 'S1');
  createWorktree(repo, { path, branch: 'S1', base });
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'running')", repo, revision);
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S1', 'HELLO', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S1', ?, '0.0.0')", revision);
  fixture('INSERT INTO task (run) VALUES (1)');
  fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S1', ?, 'S1', ?, 'owned')", path, base);

  const review = join(root, 'review.md');
  const write = (changes) => {
    for (const [name, text] of Object.entries(changes)) {
      const file = join(path, name);
      mkdirSync(dirname(file), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
  };
  const work = (changes) => {
    write(changes);
    gitIn(path, ['add', '-A']);
    gitIn(path, ['commit', '-q', '--allow-empty', '-m', 'work']);
    return commitOf(path, 'HEAD');
  };
  // Checked green, and tried by the human, as a plan that asks the acceptance wants it.
  const check = (commit) => {
    fixture("UPDATE task SET state = 'done', checked_commit = ?", commit);
    fixture("UPDATE trial SET state = 'dropped' WHERE state = 'open'");
    fixture(`INSERT INTO trial (session, plan, head, what, tried_at, tried) VALUES ('S1', 1, ?, '{}', 1, '{"code":0}')`, commit);
  };
  const judge = (commit, lines = ['minor code.js:1 - a name'], said = `${lines.length} findings`) =>
    writeFileSync(review, `${lines.join('\n')}\n\nVerdict: ${said}, commit ${commit}\n`);
  const count = (range) => Number(git('rev-list', '--merges', '--count', range ?? 'dev'));
  return {
    ...{ ...made, registry, fixture, base, path, review, write, work, check, judge },
    ready(changes) {
      const head = work(changes);
      check(head);
      judge(head);
      return head;
    },
    integrate: (env = {}) => made.jorch(['integrate', '--review', review], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...env } }),
    rows: () => registry.all('SELECT * FROM integration ORDER BY id').map((row) => ({ ...row, evidence: JSON.parse(row.evidence) })),
    notices: () => registry.all("SELECT recipient, object, text FROM notice WHERE kind = 'integration-blocked'"),
    dev: () => git('rev-parse', 'dev'),
    // Merges made since the start: one per integration that landed.
    merges: () => count(`${base}..dev`),
  };
}

const last = (made) => made.rows().at(-1);
const COUNTS = { critical: 0, major: 0, minor: 1 }; // of the review that `judge` writes by default
const CHECKED = 'The criterion was not played again: the merge holds the files that the check has judged.';
const AGAIN = 'The criterion was played again on the merge.';
const NO_TEST = 'tests: none, since no code changes and no test was selected.';
const SUITE = 'The whole suite was played on the merge.';
// The line of the tests, the second and last one that `jorch integrate` prints for a run.
const printed = async (made) => {
  const [range, tests, ...rest] = ok(await made.integrate()).stdout.split('\n');
  assert.match(range, /^[0-9a-f]{40} is integrated: [0-9a-f]{40}\.\.[0-9a-f]{40}$/);
  assert.deepEqual(rest, ['']);
  return tests;
};

// A test file that says it has been reached, then waits for `free`, or for the end of this test. The real runner runs it.
function slowTest({ root }) {
  const [reached, freed] = ['reached', 'freed'].map((name) => join(root, name));
  const text = `import { existsSync, appendFileSync } from 'node:fs';
import { test } from 'node:test';
test('slow', async () => {
  appendFileSync('${reached}', 'x');
  while (existsSync('${reached}') && !existsSync('${freed}')) await new Promise((resolve) => setTimeout(resolve, 20));
});
`;
  const runs = () => (existsSync(reached) ? readFileSync(reached, 'utf8').length : 0);
  return { text, runs, reached: (n = 1) => until('the tests', () => runs() >= n), free: () => writeFileSync(freed, '') };
}

// What another one lands on the trunk, beside every worktree. Returns the commit.
function makeTrunk(made, changes) {
  const path = join(made.root, 'beside');
  made.git('worktree', 'add', '-q', '--detach', path, 'dev');
  for (const [name, text] of Object.entries(changes)) {
    mkdirSync(dirname(join(path, name)), { recursive: true });
    writeFileSync(join(path, name), text);
  }
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'theirs']);
  const commit = commitOf(path, 'HEAD');
  made.git('update-ref', 'refs/heads/dev', commit);
  made.git('worktree', 'remove', '--force', path);
  return commit;
}

// A `git` first in PATH, which runs `lines` when its arguments hold `words`, then the real one. $PPID is jorch.
function fakeGit(t, words, lines) {
  return gitBehind(t, `case "$*" in *"${words}"*)\n${lines.replaceAll('GIT', '"$git" "$@"')}\n;; esac`);
}

test('the work lands as the merge that was tested, with its evidence; asked again, the answer is the same', async (t) => {
  const made = setUp(t);
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const first = ok(await made.integrate());
  const { merge, evidence, at, ...row } = last(made);
  assert.ok(at);
  const line = `tests: 1 ran in 1 file: test/new.test.mjs. ${CHECKED}`;
  assert.equal(first.stdout, `${head} is integrated: ${made.base}..${merge}\n${line}\n`);
  const done = { state: 'integrated', holder: null, deadline: null, head, expected: made.base };
  assert.deepEqual(row, { id: 1, session: 'S1', run: 1, ...done });
  assert.deepEqual(evidence, {
    review: { file: made.review, verdict: `Verdict: 1 findings, commit ${head}`, ...COUNTS },
    tests: { files: ['test/new.test.mjs'], ran: 1 },
  });
  assert.equal(made.dev(), merge);
  assert.equal(made.git('show', '-s', '--format=%P', merge), `${made.base} ${head}`);
  assert.match(made.git('show', '-s', '--format=%B', merge), /Jorch-Run: 1\nJorch-Attempt: 1$/);
  assert.equal(ok(await made.integrate()).stdout, first.stdout);
  assert.deepEqual([made.rows().length, made.dev()], [1, merge]);
  assert.deepEqual(made.notices(), []);
});

test('killed before or after the landing, asked again: one merge, same range, recorded once with its evidence', async (t) => {
  for (const [when, lines, landed] of [['before', 'kill -9 $PPID; exit 1', 0], ['after', 'GIT; kill -9 $PPID; exit 0', 1]]) {
    await t.test(when, async (t) => {
      const made = setUp(t);
      const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
      assert.equal((await made.integrate(fakeGit(t, 'update-ref', lines))).signal, 'SIGKILL');
      const { state, merge } = last(made);
      assert.deepEqual([state, made.merges()], ['prepared', landed]);
      const answer = ok(await made.integrate()).stdout;
      // A call killed after its tests has recorded them: the merge found on the trunk says them.
      assert.equal(answer, `${head} is integrated: ${made.base}..${merge}\ntests: 1 ran in 1 file: test/new.test.mjs. ${CHECKED}\n`);
      assert.deepEqual([made.merges(), made.dev(), made.rows().length], [1, merge, 1]);
      assert.partialDeepStrictEqual(last(made), { state: 'integrated', session: 'S1', run: 1, head, expected: made.base, merge });
      assert.equal(last(made).evidence.tests.ran, 1);
      assert.equal(ok(await made.integrate()).stdout, answer);
      // Landing a merge and recording one found on the trunk are two acts.
      const events = made.registry.all("SELECT act FROM event WHERE act IN ('integrated', 'merge-found')");
      assert.deepEqual(events.map(({ act }) => act), [landed ? 'merge-found' : 'integrated']);
    });
  }
});

test('killed after the landing, then a new commit: refused until checked and reviewed, then a second merge holds it', async (t) => {
  const made = setUp(t);
  const first = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  await made.integrate(fakeGit(t, 'update-ref', 'GIT; kill -9 $PPID; exit 0'));
  const middle = made.dev();
  const head = made.work({ 'code.js': '3\n', 'test/more.test.mjs': GREEN });
  refused(await made.integrate(), 'not-checked');
  assert.deepEqual(made.rows().map((row) => [row.state, row.head]), [['integrated', first], ['refused', head]]);
  made.check(head);
  refused(await made.integrate(), 'not-reviewed'); // the review is the one of the first commit
  made.judge(head);
  ok(await made.integrate());
  const { expected, merge, evidence } = last(made);
  assert.deepEqual([expected, merge, made.merges()], [middle, made.dev(), 2]);
  const landed = made.rows().filter((row) => row.state === 'integrated').map((row) => [row.head, row.expected]);
  assert.deepEqual(landed, [[first, made.base], [head, middle]]);
  assert.deepEqual(evidence.tests.files, ['test/more.test.mjs']);
  assert.equal(made.git('show', 'dev:code.js'), '3');
});

test('killed before the landing, then a new commit: the old request is over, one merge holds everything', async (t) => {
  const made = setUp(t);
  const old = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  await made.integrate(fakeGit(t, 'update-ref', 'kill -9 $PPID; exit 1'));
  const head = made.ready({ 'code.js': '3\n' });
  ok(await made.integrate());
  assert.deepEqual(made.rows().map((row) => [row.state, row.head]), [['refused', old], ['integrated', head]]);
  assert.equal(made.rows()[0].evidence.code, 'head-moved');
  assert.equal(made.merges(), 1);
});

test('a git that outlives its killed call lands during the next one: still one merge, the recorded one', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  slow.free();
  const [late, over] = ['late', 'over'].map((name) => join(made.root, name));
  const lines = `kill -9 $PPID; while [ -e '${made.root}' ] && [ ! -e '${late}' ]; do sleep 0.02; done; GIT; touch '${over}'; exit 0`;
  // Not awaited: its output stays open as long as this git lives.
  const killed = made.integrate(fakeGit(t, 'update-ref', lines));
  await until('the end of the first call', () => killed.child.signalCode === 'SIGKILL');
  const { merge } = last(made);
  rmSync(join(made.root, 'freed'));
  const second = made.integrate();
  await slow.reached(2);
  writeFileSync(late, '');
  await until('the late landing', () => existsSync(over));
  slow.free();
  ok(await second);
  await killed;
  assert.deepEqual([made.dev(), made.merges(), last(made).state, made.rows().length], [merge, 1, 'integrated', 1]);
  assert.deepEqual(made.notices(), []);
});

test('two simultaneous calls: one merge, one refusal', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  const second = made.integrate();
  await until('the end of the second call, or its tests', () => second.child.exitCode !== null || slow.runs() > 1);
  assert.equal(made.merges(), 0, 'nothing lands while the tests run');
  slow.free();
  refused(await second, 'in-progress');
  ok(await first);
  assert.deepEqual([made.merges(), slow.runs(), made.rows().length], [1, 1, 1]);
});

test('a second call after the deadline of the first, paused: one merge, and the first one lands nothing', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  await freeze(first.child, made.state);
  made.fixture('UPDATE integration SET deadline = 0');
  heavy(made.state, 'UPDATE work SET deadline = 0'); // its place among the heavy works too
  slow.free();
  const answer = ok(await made.integrate()).stdout;
  const after = [made.dev(), made.rows()];
  first.child.kill('SIGCONT');
  refused(await first, 'reservation-lost');
  assert.deepEqual([made.dev(), made.rows()], after);
  assert.equal(made.merges(), 1);
  assert.equal(ok(await made.integrate()).stdout, answer);
});

test('killed during its tests: its place is free at once', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  first.child.kill('SIGKILL');
  slow.free();
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('only a review of that very head is accepted', async (t) => {
  const made = setUp(t);
  const old = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const head = made.work({ 'code.js': '3\n' });
  made.check(head);
  refused(await made.integrate(), 'not-reviewed');
  const verdict = (commit) => `Verdict: no finding, commit ${commit}\n`;
  for (const text of [`The head is ${head}.\n${verdict(old)}`, verdict(old) + verdict(head), verdict(head.slice(0, 12)), head]) {
    writeFileSync(made.review, text);
    refused(await made.integrate(), 'not-reviewed');
  }
  rmSync(made.review);
  refused(await made.integrate(), 'not-reviewed');
  mkdirSync(made.review); // a folder is no review either
  refused(await made.integrate(), 'not-reviewed');
  rmSync(made.review, { recursive: true });
  assert.equal((await made.jorch(['integrate'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } })).code, 2);
  assert.equal(made.dev(), made.base);
  assert.ok(made.rows().every((row) => row.state === 'refused' && row.evidence.code === 'not-reviewed' && !row.holder));
  writeFileSync(made.review, `\`${verdict(head).trim()}\``);
  ok(await made.integrate());
});

test('a plan that deletes a test: what is left is run, and nothing when it leaves no code to test', async (t) => {
  await t.test('with code, tests named by the criterion', async (t) => {
    const named = ['node', '--test', './test/old.test.mjs', 'test/gone.test.mjs'];
    const made = setUp(t, { 'test/gone.test.mjs': GREEN }, named);
    made.ready({ 'code.js': '2\n', 'test/gone.test.mjs': null });
    ok(await made.integrate());
    assert.deepEqual(last(made).evidence.tests, { files: ['test/old.test.mjs'], ran: 1 });
  });
  await t.test('without code', async (t) => {
    const made = setUp(t, { 'docs/a.md': 'a\n' });
    made.ready({ 'docs/a.md': 'b\n', 'test/old.test.mjs': null });
    ok(await made.integrate());
    assert.deepEqual(last(made).evidence.tests, { files: [], ran: 0 });
  });
  await t.test('with code, and no other test', async (t) => {
    const made = setUp(t);
    made.ready({ 'code.js': '2\n', 'test/old.test.mjs': null });
    refused(await made.integrate(), 'no-tests');
  });
});

test('a word of the criterion that names no file here costs nothing: a range, a script', async (t) => {
  const words = ['node', '-e', `/* ${'x'.repeat(70_000)} */`, 'echo {1..200000}', 'test/{1..200000}.mjs', `x${'{a,b}'.repeat(20)}`, 'test/old.test.mjs'];
  const made = setUp(t, {}, words);
  made.ready({ 'code.js': '2\n' });
  ok(await ends(made.integrate(), 'the end of the comparison of the criterion', 20));
  assert.deepEqual(last(made).evidence.tests, { files: ['test/old.test.mjs'], ran: 1 });
});

test('a test still to do that fails is not red, beside one that passes', async (t) => {
  const made = setUp(t);
  const todo = "import { test } from 'node:test';\ntest('fine', () => {});\ntest('later', { todo: true }, () => { throw new Error('no'); });\n";
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': todo });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests, { files: ['test/new.test.mjs'], ran: 1 });
});

test('a session that has reported merges nothing more until it is sent back; what is merged already is still said', async (t) => {
  const made = setUp(t);
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  made.fixture("UPDATE session SET state = 'reported'");
  assert.match(ok(await made.integrate()).stdout, new RegExp(`^${head} `));
  made.ready({ 'code.js': '3\n', 'test/new.test.mjs': `${GREEN}\n` });
  refused(await made.integrate(), 'reported');
  assert.equal(made.merges(), 1);
  made.fixture("UPDATE session SET state = 'active'");
  ok(await made.integrate());
  assert.equal(made.merges(), 2);
});

test('the work reached the trunk by another commit: O is told once, no second merge', async (t) => {
  const ways = {
    merge: ['conflict', (git) => ['merge', '-q', '--no-ff', '-m', 'by hand', 'S1']],
    'fast-forward': ['conflict', () => ['merge', '-q', '--ff-only', 'S1']],
    'cherry-pick': ['nothing-to-merge', () => ['cherry-pick', 'S1']],
  };
  for (const [way, [code, command]] of Object.entries(ways)) {
    await t.test(way, async (t) => {
      const made = setUp(t);
      made.commit({ 'other.txt': 'x\n' });
      if (way === 'fast-forward') made.git('branch', '-f', 'dev', made.base);
      const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
      made.git('checkout', '-q', 'dev');
      made.git(...command());
      made.git('checkout', '-q', 'main');
      const trunk = made.dev();
      refused(await made.integrate(), code);
      refused(await made.integrate(), code);
      assert.equal(made.dev(), trunk);
      assert.deepEqual(made.rows().map((row) => [row.state, row.evidence.code]), [['refused', code], ['refused', code]]);
      const [notice, ...others] = made.notices();
      assert.deepEqual([notice.recipient, notice.object, others], ['S0', 'S1', []]);
      assert.ok(notice.text.includes(head));
      assert.match(notice.text, /\nNext: .*blocked report/);
    });
  }
});

test('merged by hand during the tests: seen as a conflict, not merged twice', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  made.git('branch', '-f', 'dev', 'S1');
  slow.free();
  refused(await first, 'conflict');
  assert.deepEqual([made.merges(), made.notices().length], [0, 1]);
});

test('when nobody can tell what is on the trunk, the request stays open and O is told', async (t) => {
  const made = setUp(t);
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  await made.integrate(fakeGit(t, 'update-ref', 'GIT; kill -9 $PPID; exit 0'));
  refused(await made.integrate(fakeGit(t, 'merge-base', 'exit 128')), 'unknown');
  assert.deepEqual([last(made).state, last(made).holder, made.notices().length], ['prepared', null, 1]);
  ok(await made.integrate());
  assert.deepEqual([made.merges(), made.rows().length], [1, 1]);
});

test('no proof, no merge: each refusal lands nothing, is recorded, and blocks no later request', async (t) => {
  const code = { 'code.js': '2\n' };
  const command = (...words) => ({ 'jorch.json': project({ test: { ...PROJECT.test, command: words } }) });
  const junit = (text) => command('node', '-e', `console.log(${JSON.stringify(text)})`);
  const cases = [
    ['code without a test', 'no-tests', code],
    ['red', 'tests-red', { ...code, 'test/new.test.mjs': RED }],
    ['red beside a green one', 'tests-red', { ...code, 'test/new.test.mjs': GREEN, 'test/red.test.mjs': RED }],
    ['a file that cannot load', 'tests-red', { ...code, 'test/new.test.mjs': "import './nowhere.mjs';\n" }],
    ['only skipped tests', 'tests-not-run', { ...code, 'test/new.test.mjs': SKIPPED }],
    ['a file without tests', 'tests-not-run', { ...code, 'test/new.test.mjs': NONE }],
    ['an empty suite alone', 'tests-not-run',
      { ...code, 'test/new.test.mjs': "import { describe } from 'node:test';\ndescribe('nothing', () => {});\n" }],
    ['a red result with a green exit code', 'tests-red', { ...code, 'test/new.test.mjs': GREEN },
      junit('<testsuite file="test/new.test.mjs"><testcase name="a"><failure/></testcase></testsuite>')],
    ['a green result with a red exit code', 'tests-red', { ...code, 'test/new.test.mjs': GREEN },
      command('node', '-e', `console.log('<testcase name="a" file="test/new.test.mjs"/>'); process.exitCode = 1`)],
    ['not a JUnit result', 'tests-unreadable', { ...code, 'test/new.test.mjs': GREEN }, command('echo', 'ok')],
    ['a result cut in the middle', 'tests-unreadable', { ...code, 'test/new.test.mjs': GREEN },
      junit('<testsuites><testcase name="a" file="test/new.test.mjs"/>')],
    ['a command that does not exist', 'tests-unreadable', { ...code, 'test/new.test.mjs': GREEN }, command('no-such-command')],
    ['a selected file that the result ignores', 'tests-not-run', { ...code, 'test/new.test.mjs': GREEN, 'test/b.test.mjs': GREEN },
      junit('<testcase name="a" file="test/new.test.mjs"/>')],
    ['a checkout that cannot be prepared', 'prepare-failed', { ...code, 'test/new.test.mjs': GREEN },
      { 'jorch.json': project({ prepare: ['false'] }) }],
  ];
  for (const [name, expected, changes, files] of cases) {
    await t.test(name, async (t) => {
      const made = setUp(t, files);
      made.ready(changes);
      // The variable of an outer test run must not turn a red file green.
      const words = { 'code without a test': /code\.js/, red: /broken/ }[name];
      refused(await made.integrate({ NODE_TEST_CONTEXT: 'child-v8' }), expected, words);
      assert.equal(made.dev(), made.base);
      const row = last(made);
      assert.deepEqual([row.state, row.holder, row.evidence.code], ['refused', null, expected]);
      assert.ok(row.evidence.reason);
      assert.deepEqual(made.notices(), []);
      // Corrected, on the trunk or in the work, the next request is accepted.
      if (files) made.commit({ 'jorch.json': JSON.stringify(PROJECT) });
      made.ready({ 'code.js': '3\n', 'test/new.test.mjs': GREEN, ...(changes['test/red.test.mjs'] && { 'test/red.test.mjs': GREEN }) });
      ok(await made.integrate());
      assert.equal(made.merges(), 1);
    });
  }
});

test('the work does not choose what judges it: the project file is the one of the trunk, the criterion the authorized one', async (t) => {
  const made = setUp(t, {}, ['node', '--test', 'test/*.test.mjs']);
  const easy = { prepare: ['true'], test: { command: ['echo', '<testcase name="a" file="test/old.test.mjs"/>'], match: ['x'] }, notCode: ['**'] };
  made.ready({ 'code.js': '2\n', 'jorch.json': JSON.stringify(easy), 'p.md': planText(['true']), 'test/old.test.mjs': RED });
  refused(await made.integrate(), 'tests-red', /broken/);
  assert.equal(made.merges(), 0);
  // The criterion of the plan names the test: it is run even if the work has not touched it.
  made.ready({ 'jorch.json': JSON.stringify(PROJECT), 'p.md': planText(['node', '--test', 'test/*.test.mjs']), 'test/old.test.mjs': GREEN });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests.files, ['test/old.test.mjs']);
});

test('the tests see the merge, not the branch alone', async (t) => {
  const made = setUp(t);
  const text = `import { existsSync } from 'node:fs';
import { test } from 'node:test';
test('not both', () => { if (existsSync('other.js')) throw new Error('both'); });
`;
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': text });
  const trunk = made.commit({ 'other.js': 'x\n' });
  refused(await made.integrate(), 'tests-red');
  assert.equal(made.dev(), trunk);
});

test('dirty, on another branch, in conflict, with the trunk checked out, or not checked: refused', async (t) => {
  const made = setUp(t);
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  made.write({ 'left.txt': 'x' });
  refused(await made.integrate(), 'dirty-worktree', /left\.txt/);
  rmSync(join(made.path, 'left.txt'));
  made.fixture("UPDATE task SET state = 'failed'");
  refused(await made.integrate(), 'not-checked');
  made.check(head);
  made.git('worktree', 'add', '-q', join(made.root, 'trunk'), 'dev');
  refused(await made.integrate(), 'trunk-checked-out');
  made.git('worktree', 'remove', join(made.root, 'trunk'));
  gitIn(made.path, ['checkout', '-q', '-b', 'elsewhere']);
  refused(await made.integrate(), 'not-owned');
  gitIn(made.path, ['checkout', '-q', 'S1']);
  assert.equal(made.dev(), made.base);
  made.commit({ 'code.js': '9\n' });
  refused(await made.integrate(), 'merge-conflict');
  assert.deepEqual(made.notices(), []);
  assert.equal(made.merges(), 0);
});

const changelog = (...entries) => `## [Unreleased]\n\n${entries.join('')}- old\n`;

test('new entries of the changelog alone in conflict: the run lands with the head, the check and the review that it had', async (t) => {
  const made = setUp(t, { 'CHANGELOG.md': changelog() });
  // The test of the work is played on the merge: it is red on anything else than both entries.
  const both = `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
test('both', () => assert.equal(readFileSync('CHANGELOG.md', 'utf8'), ${JSON.stringify(changelog('- mine\n', '- theirs\n'))}));
`;
  const head = made.ready({ 'CHANGELOG.md': changelog('- mine\n'), 'test/new.test.mjs': both });
  const trunk = made.commit({ 'CHANGELOG.md': changelog('- theirs\n') });
  ok(await made.integrate());
  const { expected, merge, evidence, state } = last(made);
  assert.deepEqual([state, expected, merge, made.rows().length], ['integrated', trunk, made.dev(), 1]);
  assert.equal(made.git('show', '-s', '--format=%P', merge), `${trunk} ${head}`);
  assert.equal(made.git('show', 'dev:CHANGELOG.md'), changelog('- mine\n', '- theirs\n').trimEnd());
  assert.deepEqual(evidence.review, { file: made.review, verdict: `Verdict: 1 findings, commit ${head}`, ...COUNTS });
  // Its files are not those of the head any more: the criterion is played on the merge too.
  assert.deepEqual(evidence.tests, { files: ['test/new.test.mjs'], ran: 1, criterion: true });
  assert.deepEqual(made.notices(), []);
});

test('a framing whose changelog entry is alone in conflict lands too', async (t) => {
  const made = framing(t, { 'CHANGELOG.md': changelog() });
  const head = made.ready({ 'CHANGELOG.md': changelog('- mine\n') });
  const trunk = made.commit({ 'CHANGELOG.md': changelog('- theirs\n') });
  ok(await made.integrate());
  assert.equal(made.git('show', '-s', '--format=%P', made.dev()), `${trunk} ${head}`);
  assert.equal(made.git('show', 'dev:CHANGELOG.md'), changelog('- mine\n', '- theirs\n').trimEnd());
});

test('only the live session, at its current attempt, integrates', async (t) => {
  const made = setUp(t);
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  refused(await made.jorch(['integrate', '--review', made.review]), 'no-session');
  refused(await made.integrate({ JORCH_ATTEMPT: '7' }), 'old-attempt');
  refused(await made.integrate({ JORCH_SESSION: 'S9' }), 'no-run');
  assert.deepEqual([made.rows(), made.dev()], [[], made.base]);
});

test('the trunk moves during the tests: the merge is made and tested again on the new trunk', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  const head = made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  const moved = made.commit({ 'other.txt': 'x\n' });
  slow.free();
  assert.match(ok(await first).stdout, new RegExp(`^${head} is integrated: ${moved}\\.\\.`));
  assert.equal(made.git('show', '-s', '--format=%P', 'dev'), `${moved} ${head}`);
  const { state, expected, merge } = last(made);
  assert.deepEqual([state, expected, merge, slow.runs()], ['integrated', moved, made.dev(), 2]);
  assert.deepEqual([made.merges(), made.rows().length], [1, 1]);
  assert.equal(made.git('show', 'dev:other.txt'), 'x');
});

test('a trunk that never stops moving is followed three times, then refused', async (t) => {
  const made = setUp(t);
  const moving = join(made.root, 'moving');
  writeFileSync(moving, '');
  // It stops by itself in the end: a call that never gives up must fail this test, not hang it.
  const text = `import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
test('moves the trunk', () => {
  if (!existsSync('${moving}') || readFileSync('${moving}', 'utf8').length > 5) return;
  appendFileSync('${moving}', 'x');
  git('update-ref', 'refs/heads/dev', git('commit-tree', 'dev^{tree}', '-p', 'dev', '-m', 'move'));
});
`;
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': text });
  refused(await made.integrate(), 'trunk-moved');
  assert.equal(readFileSync(moving, 'utf8'), 'xxx');
  assert.deepEqual([made.merges(), last(made).holder], [0, null]);
  rmSync(moving);
  ok(await made.integrate());
  assert.deepEqual([made.merges(), made.dev()], [1, last(made).merge]);
});

test('the go withdrawn, or the plan changed, before or during the tests: nothing lands', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  ok(await made.jorch(['gate', 'withdraw', 'hello']));
  slow.free();
  refused(await first, 'no-go');
  refused(await made.integrate(), 'no-go');
  assert.equal(slow.runs(), 1);
  made.fixture("UPDATE plan SET state = 'running'"); // a new go on the same revision, the run still live
  const trunk = made.commit({ 'p.md': planText(['false']) });
  refused(await made.integrate(), 'revision-changed');
  assert.equal(made.dev(), trunk);
  made.commit({ 'p.md': planText() });
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('"Not now" during the run: its session is told, keeps its attempt, and lands nothing before a new go', async (t) => {
  const made = setUp(t);
  const { registry, fixture, repo } = made;
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'JORCH', ?, 'orchestrator', 'active', 1)", repo);
  fixture("INSERT INTO lease (session) VALUES ('S2')");
  const main = { session: 'S2', attempt: 1 };
  const reply = (rank) => {
    const asked = ask(registry, main, 'go', 'p.md');
    const [{ question, options }] = asked.questions;
    answer(registry, main, { tool_input: asked, tool_response: { answers: { [question]: options[rank].label }, annotations: {} } });
    return registry.get('SELECT state FROM plan').state;
  };
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  assert.equal(reply(1), 'no go');
  const told = registry.all("SELECT recipient, object, text FROM notice WHERE kind = 'go-withdrawn' ORDER BY id");
  assert.deepEqual(told.map(({ recipient, object }) => [recipient, object]), [['S0', `hello in ${repo}`], ['S1', `hello in ${repo}`]]);
  assert.equal(registry.get("SELECT attempt FROM session WHERE address = 'S1'").attempt, 1);
  refused(await made.integrate(), 'no-go');
  assert.deepEqual([made.merges(), commitOf(made.path, 'HEAD')], [0, head]);
  assert.equal(reply(0), 'running');
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('the session resumed during the tests: the old attempt lands nothing, the new one does', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  made.fixture('UPDATE session SET attempt = 2');
  slow.free();
  refused(await first, 'old-attempt');
  assert.equal(made.dev(), made.base);
  ok(await made.integrate({ JORCH_ATTEMPT: '2' }));
  assert.equal(made.merges(), 1);
});

test('a report filed during the tests: nothing lands', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  made.fixture("UPDATE session SET state = 'reported'");
  slow.free();
  refused(await first, 'reported');
  assert.equal(made.dev(), made.base);
});

test('a commit made during the tests is not in the merge; on a plan already done, it needs a new plan', async (t) => {
  const made = setUp(t);
  const slow = slowTest(made);
  const head = made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  const first = made.integrate();
  await slow.reached();
  const later = made.work({ 'code.js': '3\n' });
  slow.free();
  assert.match(ok(await first).stdout, new RegExp(`^${head} `));
  assert.equal(made.git('show', 'dev:code.js'), '2');
  made.fixture("UPDATE plan SET state = 'done'");
  made.check(later);
  made.judge(later);
  refused(await made.integrate(), 'plan-done');
  gitIn(made.path, ['reset', '-q', '--hard', head]);
  assert.match(ok(await made.integrate()).stdout, new RegExp(`^${head} `));
  assert.equal(made.merges(), 1);
});

test('the reader of JUnit takes the forms of several tools, and nothing that is cut or badly formed', () => {
  const suite = `npm noise > here
<?xml version="1.0"?><!-- <testcase name="no"> --><testsuites><testsuite name='s' file="a&amp;b.js" skipped="1">
<testcase name="x > y" classname="c"/><testcase name="two" file="c.js"><system-out><![CDATA[<failure>]]></system-out></testcase>
<testcase name="three"><skipped/></testcase><testcase name="four"><error message="&lt;">text</error></testcase>
</testsuite></testsuites>`;
  assert.deepEqual(readJunit(suite), [
    { tag: 'testcase', file: 'a&b.js', name: 'x > y' },
    { tag: 'testcase', file: 'c.js', name: 'two' },
    { tag: 'testcase', file: 'a&b.js', name: 'three', skipped: true },
    { tag: 'testcase', file: 'a&b.js', name: 'four', error: true },
  ]);
  const bad = [
    '', 'ok 1 - fine', '<testsuites></testsuites>', '<testsuites><testcase name="a"/>', '<testcase name="a"/></testsuites>',
    '<testsuite><testcase name="a"></testsuite></testcase>', '<testcase name="a"/><testcase name="b', '<testcase name="a"/> 1 < 2',
    '<testsuite><testcase name="a"/><error/></testsuite>', '<testcase name=a/>',
  ];
  for (const text of bad) assert.equal(readJunit(text), null, text);
});

test('tests that never end are killed while the reservation holds: refused, and nothing lands', async (t) => {
  const made = setUp(t);
  const never = "import { test } from 'node:test';\ntest('never', () => new Promise((resolve) => setTimeout(resolve, 40_000)));\n";
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': never });
  const hurry = new URL('./helpers/hurry.mjs', import.meta.url).href;
  const result = await made.integrate({ NODE_OPTIONS: `--import=${hurry}`, DELAYS: join(made.root, 'delays') });
  refused(result, 'tests-unreadable');
  assert.match(result.stderr, /\(SIGKILL, out of time\)/);
  assert.equal(made.dev(), made.base);
  assert.deepEqual([last(made).state, last(made).holder], ['refused', null]);
});

// A framing `S2` beside the run `S1` of the plan `hello`: a worktree from the trunk, no run, and a list of documents on the trunk
// that is wide enough to show what is refused whatever it says.
const DOCUMENTS = ['**/*.md', '.claude/**', 'jorch.json'];
function framing(t, files = {}, documents = DOCUMENTS, type = 'framing') {
  const made = setUp(t, { 'jorch.json': project({ prepare: ['false'], ...(documents && { documents }) }), ...files });
  const path = join(realpathSync(made.state), 'worktrees', 'S2');
  createWorktree(made.repo, { path, branch: 'S2', base: made.base });
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'IDEA', ?, ?, 'active', 1)", made.repo, type);
  made.fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S2', ?, 'S2', ?, 'owned')", path, made.base);
  return {
    ...{ ...made, path },
    // Committed and reviewed, nothing else: a framing has no task.
    ready(changes) {
      for (const [name, text] of Object.entries(changes)) {
        mkdirSync(dirname(join(path, name)), { recursive: true });
        if (text === null) rmSync(join(path, name));
        else writeFileSync(join(path, name), text);
      }
      gitIn(path, ['add', '-A']);
      gitIn(path, ['commit', '-q', '-m', 'work']);
      const head = commitOf(path, 'HEAD');
      made.judge(head);
      return head;
    },
    integrate: (env = {}) => made.integrate({ JORCH_SESSION: 'S2', ...env }),
  };
}

test('a framing lands its documents on the review alone: no go, no task, no preparation, no test', async (t) => {
  const made = framing(t);
  const head = made.ready({ 'docs/plans/new.md': planText(), 'docs/spec/model.md': 'x\n' });
  ok(await made.integrate());
  const { session, run, state, merge, evidence } = last(made);
  assert.deepEqual([session, run, state, merge], ['S2', null, 'integrated', made.dev()]);
  assert.deepEqual(evidence, { review: { file: made.review, verdict: `Verdict: 1 findings, commit ${head}`, ...COUNTS } });
  assert.match(made.git('show', '-s', '--format=%B', merge), /^Merge session S2\n\nJorch-Session: S2\nJorch-Attempt: 1$/);
});

// The command of the texts: red while `docs/a.md` holds RED. It adds a line in the file `log` of the state folder at each run.
const TEXTS = ['sh', '-c', 'echo played >> "$JORCH_STATE_DIR/../../../log"; ! grep RED docs/a.md 2>/dev/null'];
const withTexts = (files = {}) => ({ 'jorch.json': project({ prepare: ['false'], documents: DOCUMENTS, texts: TEXTS }), ...files });

test('a framing plays texts on the merge: red there and green on the trunk, nothing lands; green, it lands', async (t) => {
  const made = framing(t, withTexts());
  made.ready({ 'docs/a.md': 'RED\n' });
  const result = await made.integrate();
  refused(result, 'texts-red');
  assert.match(result.stderr, /is red on this text and green on the trunk: correct what it names \(1\): RED\n$/);
  assert.deepEqual([made.dev(), last(made).state, last(made).evidence.code, played(made)], [made.base, 'refused', 'texts-red', 2]);
  // What the refusals of a framing say costs nothing, and comes first.
  made.ready({ 'docs/a.md': 'RED\n', 'code.js': '2\n' });
  refused(await made.integrate(), 'not-a-document');
  assert.equal(played(made), 2);
  made.ready({ 'docs/a.md': 'fine\n', 'code.js': '1\n' });
  assert.equal(ok(await made.integrate()).stderr, '');
  assert.deepEqual([made.merges(), played(made)], [1, 3]);
});

test('texts quotes no secret, in its refusal as in its warning, even one that a cut of its output would split', async (t) => {
  // A key without its end on the output, which hides nothing of the error stream. Then a token that the first cut, of 5000 characters,
  // or the last one, of 500, would split; only the lines that no cut takes away are shown.
  const script = `grep -q RED docs/a.md 2>/dev/null || exit 0
printf -- '-----BEGIN %s-----\\nMIIE%s\\n' 'PRIVATE KEY' body
b=${TOKEN.slice(6, 14)}; echo "use glpat""-$b$b""${TOKEN.slice(-4)}" >&2
if grep -q far docs/a.md; then printf '%4990s\\n' end >&2; fi
if grep -q near docs/a.md; then printf 'f%.0s' $(seq 490) >&2; fi; exit 1`;
  const files = { 'jorch.json': project({ documents: DOCUMENTS, texts: ['sh', '-c', script] }) };
  // Both streams, one after the other, made one line.
  const end = (err) => `${KEY} ${KEY} ${GITLAB} ${err}`;
  const far = framing(t, files);
  far.ready({ 'docs/a.md': 'RED far\n' });
  const result = far.integrate();
  refused(await result, 'texts-red');
  assert.ok((await result).stderr.endsWith(`correct what it names (1): ${GITLAB.slice(-8)} end\n`), (await result).stderr);
  await none(far, result);
  const near = framing(t, { ...files, 'docs/a.md': 'RED near\n' });
  near.ready({ 'docs/b.md': 'b\n' });
  const landed = near.integrate();
  const { stderr } = ok(await landed);
  assert.ok(stderr.endsWith(`is red on this text and on the trunk (1): ${end('f'.repeat(490)).slice(-500)}\n`), stderr);
  await none(near, landed);
  // Short enough to be shown whole: what each stream says.
  const short = framing(t, { ...files, 'docs/a.md': 'RED\n' });
  short.ready({ 'docs/b.md': 'b\n' });
  const whole = short.integrate();
  const said = ok(await whole).stderr;
  assert.ok(said.endsWith(`is red on this text and on the trunk (1): ${end('').trim()}\n`), said);
  await none(short, whole);
});

test('texts quotes no last word of an output not read to its end, and says so, even where nothing else is left', async (t) => {
  const taken = (name) => `${name} was not read to its end: its last word is taken out, as it may be the first part of a token`;
  const script = `grep -q RED docs/a.md 2>/dev/null || exit 0
setsid sleep 30 & if grep -q one docs/a.md; then printf part; else printf 'red part'; printf 'on error' >&2; fi; sleep 0.5; exit 1`;
  const files = { 'jorch.json': project({ documents: DOCUMENTS, texts: ['sh', '-c', script] }) };
  const cases = {
    RED: `red on [${taken('stdout')}; ${taken('stderr')}]`,
    'RED one': `nothing else [${taken('stdout')}]`,
  };
  for (const [text, said] of Object.entries(cases)) {
    const made = framing(t, { ...files, 'docs/a.md': `${text}\n` });
    made.ready({ 'docs/b.md': 'b\n' });
    const { stderr } = ok(await made.integrate());
    assert.ok(stderr.endsWith(`is red on this text and on the trunk (1): ${said}\n`), stderr);
  }
});

test('a framing whose texts is red on the trunk too lands, with a warning', async (t) => {
  const made = framing(t, withTexts({ 'docs/a.md': 'RED\n' }));
  made.ready({ 'docs/b.md': 'b\n' });
  const { stderr } = ok(await made.integrate());
  assert.match(stderr, /^warning: the command texts, sh -c .*, is red on this text and on the trunk \(1\): RED\n$/);
  assert.equal(made.merges(), 1);
});

test('a run plays no texts: its criterion judges it', async (t) => {
  const made = setUp(t, { 'jorch.json': project({ texts: TEXTS }) });
  made.ready({ 'docs/a.md': 'RED\n' });
  ok(await made.integrate());
  assert.deepEqual([made.merges(), played(made)], [1, 0]);
});

test('a framing that takes out what another one has decided has it in its evidence, but not what it had landed itself', async (t) => {
  const made = framing(t, { 'docs/notes.md': '# Notes\n' });
  made.commit({ 'docs/notes.md': '# Notes\n- the price is 10\n' });
  made.ready({ 'docs/notes.md': '# Notes\n- the color is blue\n' });
  refused(await made.integrate(), 'merge-conflict');
  gitIn(made.path, ['merge', '-q', '-X', 'ours', '-m', 'trunk', 'dev']);
  made.ready({ 'docs/a.md': 'a\n' });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.undone, ['docs/notes.md']);
  made.ready({ 'docs/a.md': 'b\n' });
  ok(await made.integrate());
  assert.equal(last(made).evidence.undone, undefined);
});

test('one file that a framing may not land refuses the whole range, and is named', async (t) => {
  const made = framing(t, { 'docs/tool.md': 'x\n' });
  const cases = [
    ['not-a-document', 'test/host/h.test.mjs'], // of notCode in a real project, and still no document
    ['not-a-document', 'docs/tool.sh'],
    ['not-a-document', 'code.js', { 'code.js': null, 'docs/code.md': '1\n' }], // a rename shows its two names
    ['rules-file', 'jorch.json', { 'jorch.json': project({ documents: ['**'] }) }],
    ...['CLAUDE.md', 'docs/CLAUDE.md', 'docs/claude.MD', 'CLAUDE.local.md', 'a/AGENTS.md', '.claude/commands/run.md', 'a/.claude/x.md']
      .map((file) => ['rules-file', file]),
  ];
  for (const [code, file, changes = { [file]: 'x\n' }] of cases) {
    gitIn(made.path, ['reset', '-q', '--hard', made.base]);
    made.ready({ 'docs/fine.md': 'x\n', ...changes });
    const result = await made.integrate();
    refused(result, code);
    assert.ok(result.stderr.includes(file), `${file}: ${result.stderr}`);
    assert.equal(made.dev(), made.base, file);
    assert.deepEqual([last(made).state, last(made).evidence.code], ['refused', code]);
  }
});

test('a framing lands no ready plan that jorch cannot run: the code of jorch note, the name of the file, and the trunk stays', async (t) => {
  const old = planText().replace('size: S', 'size: XL');
  const made = framing(t, { 'docs/good.md': planText().replace('hello', 'good'), 'docs/old.md': old.replace('hello', 'old') });
  const plan = (id, from, to) => planText().replace('id: hello', `id: ${id}`).replace(from, to);
  const cases = [
    ['plan-size', 'docs/new.md', plan('new', 'size: S', 'size: L')],
    ['bad-plan', 'docs/new.md', plan('new', 'requires:\n', '')],
    ['bad-plan', 'docs/good.md', plan('good', '- D1: it says hello', '')], // one that was fine on the trunk
    ['plan-key', 'docs/new.md', plan('new', 'size: S', 'size: S\nepic: big').replaceAll('\n', '\r\n')],
    ['plan-effort', 'docs/odd name é.md', plan('new', '- role', '- effort: huge\n- role')],
  ];
  for (const [code, file, text] of cases) {
    gitIn(made.path, ['reset', '-q', '--hard', made.base]);
    made.ready({ 'docs/fine.md': 'x\n', [file]: text });
    const result = await made.integrate();
    refused(result, code);
    assert.ok(result.stderr.startsWith(`refused: ${code}: ${file}: `), result.stderr);
    assert.deepEqual([made.dev(), last(made).state, last(made).evidence.code], [made.base, 'refused', code]);
  }
  // `jorch note` gives the same code for the same text, once it is there.
  refused(await made.jorch(['note', 'old', '--file', made.review], { env: { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' } }), 'plan-size');
  gitIn(made.path, ['reset', '-q', '--hard', made.base]);
  made.ready({ 'docs/old.md': old.replace('hello', 'old').replace('XL', 'S') });
  ok(await made.integrate());
});

test('a framing lands what is no ready plan as before: no id, not ready, an old form, a header quoted in a page', async (t) => {
  const bad = planText().replace('size: S', 'size: XL');
  const made = framing(t, { 'docs/bad.md': bad.replace('hello', 'bad') }); // on the trunk already, and not of this framing
  made.ready({
    'docs/no-id.md': bad.replace('id: hello\n', ''), 'docs/draft.md': `${bad.replace('status: ready', 'status: draft')}\nstatus: ready\n`,
    'docs/plans/plan-x.agent.md': '---\nstatus: ready\n---\n\n# Plan\n', 'docs/page.md': `# How to\n\n\`\`\`\n${bad}\`\`\`\n`,
    'docs/plan.md': planText().replace('hello', 'other'),
  });
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
  made.ready({ 'docs/bad.md': null, 'docs/draft.md': 'x\n' }); // taken out, it is read no more
  ok(await made.integrate());
});

test('a run lands a plan that jorch cannot run, as before', async (t) => {
  const made = setUp(t);
  made.ready({ 'docs/new.md': planText().replace('id: hello', 'id: new').replace('size: S', 'size: L') });
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('the documents are those of the trunk; without them a framing lands nothing', async (t) => {
  const made = framing(t, {}, null);
  made.ready({ 'docs/a.md': 'a\n', 'jorch.json': project({ documents: ['**'] }) });
  const result = await made.integrate();
  refused(result, 'no-documents');
  assert.match(result.stderr, /documents/);
  assert.equal(made.dev(), made.base);
});

test('a framing never changes a plan that has a go, is done, or that a live run carries', async (t) => {
  const made = framing(t);
  const edit = () => made.ready({ 'p.md': `${readFileSync(join(made.path, 'p.md'), 'utf8')}More.\n` });
  edit(); // S1 runs it
  for (const state of ['running', 'no go']) { // the second: its go was withdrawn before
    made.fixture('UPDATE plan SET state = ?', state);
    refused(await made.integrate(), 'plan-held');
  }
  made.fixture('UPDATE run SET live = 0');
  for (const state of ['queued', 'done']) {
    made.fixture('UPDATE plan SET state = ?', state);
    refused(await made.integrate(), 'plan-held');
  }
  assert.equal(made.dev(), made.base);
  made.fixture("UPDATE plan SET state = 'no go'");
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('a go given while a framing lands a change of that plan: nothing lands', async (t) => {
  const made = framing(t);
  made.fixture("UPDATE plan SET state = 'no go'");
  made.fixture('UPDATE run SET live = 0');
  made.ready({ 'p.md': 'other\n' });
  const sql = "UPDATE plan SET state = 'queued'";
  const give = `new (require('node:sqlite').DatabaseSync)('${join(made.state, 'registry.db')}').exec(\\"${sql}\\")`;
  refused(await made.integrate(fakeGit(t, 'commit-tree', `GIT || exit 1\nnode -e "${give}"\nexit 0`)), 'plan-held');
  assert.deepEqual([made.dev(), last(made).state], [made.base, 'refused']);
});

test('a framing killed before or after the landing, asked again: one merge', async (t) => {
  for (const [when, lines] of [['before', 'kill -9 $PPID; exit 1'], ['after', 'GIT; kill -9 $PPID; exit 0']]) {
    await t.test(when, async (t) => {
      const made = framing(t);
      made.ready({ 'docs/a.md': 'a\n' });
      assert.equal((await made.integrate(fakeGit(t, 'update-ref', lines))).signal, 'SIGKILL');
      ok(await made.integrate());
      assert.deepEqual([made.merges(), made.rows().length, last(made).state, made.dev()], [1, 1, 'integrated', last(made).merge]);
    });
  }
});

test('a talk lands no document on the review alone; the session of a run whose run is over lands nothing', async (t) => {
  const made = framing(t, {}, DOCUMENTS, 'talk');
  made.ready({ 'docs/a.md': 'a\n' });
  refused(await made.integrate(), 'not-accepted');
  made.fixture('UPDATE run SET live = 0');
  refused(await made.integrate({ JORCH_SESSION: 'S1' }), 'no-run');
  assert.deepEqual([made.rows().map(({ session, state }) => [session, state]), made.dev()], [[['S2', 'refused']], made.base]);
});

// Criterion 7: what landed beside the run. Its plan says `criterion`; `log` counts the times it was played.
const noOther = ['sh', '-c', 'echo played >> "$JORCH_STATE_DIR/../../../log"; test ! -e other.js || { echo "found other.js"; false; }'];
const played = ({ state }) => (existsSync(join(state, 'log')) ? readFileSync(join(state, 'log'), 'utf8').split('\n').length - 1 : 0);
test('the criterion red once merged: one line with the failed tests, the two ends and the file of the whole output', async (t) => {
  const script = 'test ! -e other.js || { echo "✖ broken thing (1ms)"; echo "✖ second"; echo noise >&2; false; }';
  const made = setUp(t, {}, ['sh', '-c', script]);
  made.commit({ 'other.js': 'x\n' });
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const result = await made.integrate();
  refused(result, 'tests-red');
  const log = join(realpathSync(made.state), 'out', 'S1', `merge-${head.slice(0, 12)}.log`);
  assert.equal(result.stderr, `refused: tests-red: the criterion is red once merged (1) Failed tests: broken thing; second \
✖ broken thing (1ms) ✖ second Error output: noise Whole output: ${log}\n`);
  assert.equal(readFileSync(log, 'utf8'), '✖ broken thing (1ms)\n✖ second\nnoise\n');
});

// Built by concatenation, here and in the commands of these tests: the files, the tree and the registry never hold one.
const TOKEN = 'glpat-' + 'a1B2c3D4'.repeat(3).slice(0, 20);
const [GITLAB, KEY] = ['<hidden: looks like a GitLab token>', '<hidden: looks like a private key>'];
const BUILT = "const t = 'glpat-' + 'a1B2c3D4'.repeat(3).slice(0, 20), k = '-----BEGIN ' + 'PRIVATE KEY-----';";
const prints = (script) => ({ 'jorch.json': project({ test: { ...PROJECT.test, command: ['node', '-e', `${BUILT} ${script}`] } }) });
async function none(made, result) {
  const all = (await result).stderr + ok(await made.jorch(['export'])).stdout;
  for (const part of [TOKEN.slice(0, 12), TOKEN.slice(-8), 'MIIEbody']) assert.ok(!all.includes(part), `${part} is shown or kept`);
}

test('the tests of a merge quote no secret: not in the names of the red ones, nor at the end of the error stream', async (t) => {
  const failed = (name) => `'<testcase name="' + ${name} + '"><failure/></testcase>'`;
  // The first name opens a key: it hides nothing of the next ones. The cut of the error stream would split the token.
  const red = prints(`console.log('<testsuite file="test/new.test.mjs">' + ${failed('k')} + ${failed("'uses ' + t")} + ${failed("'plain'")}
    + '</testsuite>'); process.stderr.write('use ' + t + '\\n' + 'f'.repeat(490) + '\\n');`);
  const unreadable = prints("process.stderr.write('use ' + t + '\\n' + 'f'.repeat(440) + '\\n' + k + '\\nMIIEbody\\n'); process.exit(3);");
  const cases = [
    ['tests-red', red, `${KEY}, ${GITLAB}, plain (0) ${`${GITLAB}\n${'f'.repeat(490)}`.slice(-500)}`],
    ['tests-unreadable', unreadable, `no whole JUnit result on stdout (3) ${[GITLAB, 'f'.repeat(440), KEY, KEY].join('\n').slice(-500)}`],
  ];
  for (const [code, files, reason] of cases) {
    const made = setUp(t, files);
    made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
    const result = made.integrate();
    refused(await result, code);
    assert.equal(last(made).evidence.reason, reason, code);
    await none(made, result);
  }
});

const taken = (name) => `${name} was not read to its end: its last word is taken out, as it may be the first part of a token`;
// What outlives a test command and keeps its output: it leaves its group, and goes with the checkout.
const HOLD = "require('node:child_process').spawn('sleep', ['30'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }).unref();";

test('the tests of a merge, red or unreadable, quote no last word of an error stream not read to its end, and say so', async (t) => {
  const report = `'<testsuite file="test/new.test.mjs"><testcase name="b"><failure/></testcase></testsuite>'`;
  const said = "process.stderr.write('waiting for part');";
  const cases = [
    ['tests-red', prints(`process.stdout.write(${report}); ${said} ${HOLD}`), `b (0) waiting for\n${taken('stderr')}`],
    ['tests-unreadable', prints(`${said} ${HOLD} process.exitCode = 3;`),
      `no whole JUnit result on stdout (3) waiting for\n${taken('stderr')}`],
    ['tests-unreadable', prints("process.stdout.write('g '.repeat(2 ** 25) + 'g'); process.stderr.write('noise\\n'); process.exitCode = 3;"),
      'no whole JUnit result on stdout (3) noise\nstdout was cut at 64 million characters: what follows is not kept'],
  ];
  for (const [code, files, reason] of cases) {
    const made = setUp(t, files);
    made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
    refused(await made.integrate(), code);
    assert.equal(last(made).evidence.reason, reason, code);
  }
});

test('a green merge whose result has no last line end stays green, with an output that is not read to its end', async (t) => {
  const report = `'<testsuite file="test/new.test.mjs"><testcase name="a" file="test/new.test.mjs"/></testsuite>'`;
  const made = setUp(t, prints(`process.stdout.write(${report}); ${HOLD}`));
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('a red test without a name is named by nothing, as any empty name', async (t) => {
  const report = '<testsuite file="test/new.test.mjs"><testcase><failure/></testcase><testcase name="b"><failure/></testcase></testsuite>';
  const made = setUp(t, { 'jorch.json': project({ test: { ...PROJECT.test, command: ['echo', report] } }) });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  refused(await made.integrate(), 'tests-red');
  assert.equal(last(made).evidence.reason, ', b (0) ');
});

test('green tests whose names and output hold a form of secret stay green: their result is read as it is', async (t) => {
  const made = setUp(t);
  const named = `import { test } from 'node:test';
const token = 'glpat-' + 'a1B2c3D4'.repeat(3).slice(0, 20);
test(\`uses \${token}\`, () => {});
test('-----BEGIN ' + 'PRIVATE KEY-----', () => {});
`;
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': named });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests, { files: ['test/new.test.mjs'], ran: 2 });
});

// A test of the trunk: green while `code.js` says what it did when the test was written, or what `allowed` says.
const limit = (allowed) => `import { readFileSync } from 'node:fs';
import { test } from 'node:test';
test('the limit', () => { if (!${allowed}.test(readFileSync('code.js', 'utf8'))) throw new Error('over'); });
`;
const merged = (made) => gitIn(made.path, ['merge', '-q', '-m', 'trunk', 'dev']);

test('the criterion is played on a merge whose files are not those of the checked head, and on no other', async (t) => {
  const made = setUp(t, {}, noOther);
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  assert.deepEqual([played(made), last(made).evidence.tests], [0, { files: ['test/new.test.mjs'], ran: 1 }]);
  // Something landed beside: played once, also when no test is selected.
  made.commit({ 'beside.txt': 'x\n' });
  made.ready({ 'docs/a.md': 'a\n' });
  ok(await made.integrate());
  assert.deepEqual([played(made), last(made).evidence.tests], [1, { files: [], ran: 0, criterion: true }]);
  made.commit({ 'other.js': 'x\n' });
  const trunk = made.dev();
  made.ready({ 'code.js': '3\n', 'test/new.test.mjs': `${GREEN}\n` });
  const result = await made.integrate();
  refused(result, 'tests-red');
  assert.match(result.stderr, /the criterion is red once merged \(1\) found other\.js Whole output: \S+\/out\/S1\/merge-\w{12}\.log\n/);
  assert.equal(made.dev(), trunk);
  // The trunk merged into the branch: the check of its head judges these files, and the merge does not play it again.
  merged(made);
  made.ready({ 'other.js': null });
  ok(await made.integrate());
  assert.equal(played(made), 2);
});

test('a test landed beside the run judges its merge, counted from the base of its worktree', async (t) => {
  const made = setUp(t);
  const trunk = made.commit({ 'test/limit.test.mjs': limit('/^1/') });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  refused(await made.integrate(), 'tests-red');
  merged(made); // nothing corrected: there is no difference left between the trunk and the branch but the work
  made.ready({ 'code.js': '2\n' });
  refused(await made.integrate(), 'tests-red');
  assert.equal(made.dev(), trunk);
  made.ready({ 'code.js': '1\n// corrected\n' });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests.files, ['test/limit.test.mjs', 'test/new.test.mjs']);
  // A second merge: the test landed before the first one is still played, the tests of the first one are its own.
  made.ready({ 'code.js': '2\n', 'test/more.test.mjs': GREEN });
  refused(await made.integrate(), 'tests-red');
  made.ready({ 'code.js': '1\n// again\n' });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests.files, ['test/limit.test.mjs', 'test/more.test.mjs']);
});

test('the tests of others never make up for those of the work', async (t) => {
  const made = setUp(t);
  made.commit({ 'test/limit.test.mjs': limit('/./') });
  made.ready({ 'code.js': '2\n' });
  refused(await made.integrate(), 'no-tests');
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': SKIPPED });
  refused(await made.integrate(), 'tests-not-run');
  assert.equal(made.merges(), 0);
});

const EMPTY = "import { describe } from 'node:test';\ndescribe('nothing', () => {});\n";
test('an empty suite of the work is no test, whatever ran beside it, in the work or not', async (t) => {
  const nested = "import { test } from 'node:test';\ntest('parent', async (t) => { await t.test('child', () => {}); });\n";
  const made = setUp(t);
  made.commit({ 'test/limit.test.mjs': limit('/./'), 'test/nested.test.mjs': nested });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': EMPTY });
  refused(await made.integrate(), 'tests-not-run');
  made.ready({ 'code.js': '2\n', 'test/none.test.mjs': NONE });
  refused(await made.integrate(), 'tests-not-run');
  assert.equal(made.merges(), 0);
  made.ready({ 'code.js': '2\n', 'test/none.test.mjs': null, 'test/mine.test.mjs': nested });
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('the tests of the work are played once, those of others after them, all within the reservation of a merge', async (t) => {
  // Red in a checkout where it has already run.
  const once = "import { mkdirSync } from 'node:fs';\nimport { test } from 'node:test';\ntest('once', () => mkdirSync('out'));\n";
  const made = setUp(t);
  made.commit({ 'test/void.test.mjs': EMPTY, 'test/skipped.test.mjs': SKIPPED });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': once });
  const [hurry, delays] = [new URL('./helpers/hurry.mjs', import.meta.url).href, join(made.root, 'delays')];
  ok(await made.integrate({ NODE_OPTIONS: `--import=${hurry}`, DELAYS: delays, TIMES: '1' }));
  assert.deepEqual(last(made).evidence.tests.files, ['test/new.test.mjs', 'test/skipped.test.mjs', 'test/void.test.mjs']);
  const limits = readFileSync(delays, 'utf8').trim().split('\n').map(Number);
  assert.deepEqual(limits, [10 * 60_000, 15 * 60_000, 15 * 60_000, 15 * 60_000]); // prepared, the tests, then the criterion
  assert.ok(limits.reduce((sum, limit) => sum + limit) < INTEGRATION_DELAY);
  // A red one of others refuses as before.
  made.commit({ 'test/limit.test.mjs': limit('/^2/') });
  made.ready({ 'code.js': '3\n', 'test/more.test.mjs': GREEN });
  refused(await made.integrate(), 'tests-red');
});

test('a tool that fails when all is skipped: such files of others refuse nothing, a real failure does', async (t) => {
  const script = 'node --test --test-reporter=junit "$@"; case "$*" in test/skipped*) exit 5;; esac';
  const made = setUp(t, { 'jorch.json': project({ test: { ...PROJECT.test, command: ['sh', '-c', script, 'sh'] } }) });
  made.commit({ 'test/skipped.test.mjs': SKIPPED });
  const named = "import { describe, test } from 'node:test';\ndescribe.skip('test/new.test.mjs', () => {});\ntest('real', () => {});\n";
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': named }); // a skipped suite with the name of its file takes nothing away
  ok(await made.integrate());
  assert.equal(last(made).evidence.tests.ran, 1);
  made.commit({ 'test/skipped2.test.mjs': GREEN });
  made.ready({ 'code.js': '3\n', 'test/more.test.mjs': GREEN });
  refused(await made.integrate(), 'tests-red');
  assert.equal(made.merges(), 1);
});

test('a test that needs what the criterion makes is red whether the trunk has moved or not; a build of the criterion alone is fine', async (t) => {
  const build = (file) => ['sh', '-c', `mkdir -p dist && cp code.js dist/ && grep -q . dist/code.js && node --test ${file}`];
  const needs = (file) => `import { readFileSync } from 'node:fs';\nimport { test } from 'node:test';\ntest('it', () => readFileSync('${file}'));\n`;
  const made = setUp(t, { '.gitignore': 'dist/\n' }, build('test/new.test.mjs'));
  const trunk = made.dev();
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': needs('dist/code.js') });
  refused(await made.integrate(), 'tests-red');
  const moved = made.commit({ 'beside.txt': 'x\n' });
  refused(await made.integrate(), 'tests-red');
  assert.deepEqual([made.dev(), made.merges()], [moved, 0]);
  assert.notEqual(moved, trunk);
  made.ready({ 'test/new.test.mjs': needs('code.js') });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests, { files: ['test/new.test.mjs'], ran: 1, criterion: true });
});

test('a project file that jorch could not read stops the run that brings it, and nobody else', async (t) => {
  const made = setUp(t);
  const work = { 'code.js': '2\n', 'test/new.test.mjs': GREEN };
  const bad = [[project({ prepare: 'npm ci' }), 'bad-project-file'], [project({ notCode: ['./docs/**'] }), 'bad-project-file'], [null, 'no-project-file']];
  for (const [text, code] of bad) {
    made.ready({ ...work, 'jorch.json': text });
    refused(await made.integrate(), code);
    assert.equal(made.dev(), made.base);
  }
  const sound = project({ notCode: ['docs/**', '*.md'] });
  made.ready({ ...work, 'jorch.json': sound });
  ok(await made.integrate());
  assert.equal(made.git('show', 'dev:jorch.json'), sound);
});

const SHOP = 'export const open = 1;\n';
const undone = (made) => last(made).evidence.undone;

test('the evidence names the files where the merge takes out a line that others landed meanwhile', async (t) => {
  const made = setUp(t, { 'shop.js': SHOP });
  const ours = () => gitIn(made.path, ['merge', '-q', '-X', 'ours', '-m', 'trunk', 'dev']);
  // A conflict where the work keeps its side, in the code; the test beside is rewritten.
  made.commit({ 'shop.js': `${SHOP}export const stock = 1;\n`, 'test/stock.test.mjs': limit('/^1/') });
  made.work({ 'shop.js': `${SHOP}export const price = 1;\n`, 'code.js': '2\n' });
  refused(await made.integrate(), 'not-checked');
  ours();
  made.ready({ 'test/stock.test.mjs': limit('/^2/') });
  ok(await made.integrate());
  assert.deepEqual(undone(made), ['shop.js', 'test/stock.test.mjs']);
  // A test deleted, by a second merge of the same run, which also changes again the line that is now its own.
  made.commit({ 'test/more.test.mjs': limit('/^1/') });
  ours();
  made.ready({ 'code.js': '3\n', 'test/stock.test.mjs': limit('/^3/'), 'test/more.test.mjs': null });
  ok(await made.integrate());
  assert.deepEqual(undone(made), ['test/more.test.mjs']);
  // The number of a submodule, put back by a branch that had the former one.
  const pin = (id) => made.git('update-index', '--add', '--cacheinfo', `160000,${id},lib`);
  made.git('checkout', '-q', '--detach', 'dev');
  pin(made.base);
  made.git('commit', '-q', '-m', 'pin');
  made.git('branch', '-f', 'dev', 'HEAD');
  made.git('checkout', '-q', 'main');
  ours();
  gitIn(made.path, ['update-index', '--cacheinfo', `160000,${made.dev()},lib`]);
  made.write({ 'test/new.test.mjs': GREEN });
  gitIn(made.path, ['add', 'test/new.test.mjs']);
  gitIn(made.path, ['commit', '-q', '-m', 'number']);
  const head = commitOf(made.path, 'HEAD');
  made.check(head);
  made.judge(head);
  ok(await made.integrate());
  assert.deepEqual(undone(made), ['lib']);
});

test('what others wrote meanwhile, then took to another file, is still theirs', async (t) => {
  const made = setUp(t, { 'shop.js': SHOP });
  const stock = `${SHOP}export const stock = 1;\n`;
  made.commit({ 'shop.js': stock });
  made.commit({ 'shop.js': null, 'store.js': stock });
  merged(made);
  made.ready({ 'store.js': `${SHOP}export const price = 1;\n`, 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  assert.deepEqual(undone(made), ['store.js']);
});

test('where jorch cannot compare the lines, the evidence says so, and the merge is not held back', async (t) => {
  const made = setUp(t, { 'shop.js': SHOP });
  made.commit({ 'shop.js': `${SHOP}export const stock = 1;\n` });
  merged(made);
  made.ready({ 'shop.js': `${SHOP}export const stock = 2;\n`, 'docs/big.txt': `${'x'.repeat(2 ** 25)}\n`, 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  assert.deepEqual(undone(made), ['unknown']);
});

test('nothing of others is lost where their lines have only moved, or are in the way of nobody', async (t) => {
  const made = setUp(t, { 'shop.js': `${SHOP}try {\n  one();\n} finally {}\n`, 'list.json': '[\n  "a"\n]\n' });
  const lands = async (changes) => {
    made.ready(changes);
    ok(await made.integrate());
    assert.equal(undone(made), undefined, JSON.stringify(changes));
  };
  made.commit({ 'shop.js': `${SHOP}try {\n  one();\n} finally {}\ntry {\n  stock();\n} finally {}\n`, 'list.json': '[\n  "a",\n  "b"\n]\n' });
  await lands({ 'code.js': '2\n', 'test/new.test.mjs': GREEN }); // the trunk not merged into the branch
  merged(made);
  // Its own old lines go, one of them the twin of a line of others; a line more in a list puts a comma after theirs.
  await lands({ 'shop.js': `${SHOP}try {\n  stock();\n} finally {}\n`, 'list.json': '[\n  "a",\n  "b",\n  "c"\n]\n', 'test/new.test.mjs': `${GREEN}\n` });
  await lands({ 'shop.js': `${SHOP}if (open) {\n  try {\n    stock();\n  } finally {}\n}\n`, 'test/new.test.mjs': GREEN }); // an indent
  await lands({ 'shop.js': SHOP, 'store.js': 'try {\n  stock();\n} finally {}\n', 'test/new.test.mjs': `${GREEN}\n` }); // another file
  await lands({ 'store.js': null, 'moved.js': 'try {\n  stock();\n} finally {}\n', 'test/new.test.mjs': GREEN }); // a new name
  // Others only give a file a new name, and an old line of it is changed.
  const old = 'export const a = 1;\nexport const b = 1;\nexport const c = 1;\nexport const d = 1;\n';
  await lands({ 'old.js': old, 'test/new.test.mjs': `${GREEN}\n\n` });
  made.commit({ 'old.js': null, 'new.js': old });
  merged(made);
  await lands({ 'new.js': old.replace('b = 1', 'b = 2'), 'test/new.test.mjs': GREEN });
  // What this run has landed itself is its own to take out.
  await lands({ 'moved.js': null, 'test/new.test.mjs': `${GREEN}\n` });
});

test('the criterion of a run landed beside names tests that are played too', async (t) => {
  const made = setUp(t, { 'test/named.test.mjs': limit('/^1/') });
  const commit = made.commit({ 'other.txt': 'x\n' });
  made.commit({ 'other.md': planText(['node', '--test', './test/named.test.mjs']) });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  // That commit of the trunk is the merge of another run, whose plan names the test.
  const revision = made.git('rev-parse', 'dev:other.md');
  made.fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'other', 'other.md', 'done')", made.repo);
  made.fixture("INSERT INTO session (address, name, repo, type, state) VALUES ('S9', 'OTHER', ?, 'run', 'closed')", made.repo);
  made.fixture("INSERT INTO run (plan, session, revision, version, live) VALUES (2, 'S9', ?, '0.0.0', 0)", revision);
  made.fixture("INSERT INTO integration (session, run, state, head, \"merge\") VALUES ('S9', 2, 'integrated', ?, ?)", commit, commit);
  refused(await made.integrate(), 'tests-red');
  made.ready({ 'code.js': '1\n// kept\n' });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests.files, ['test/named.test.mjs', 'test/new.test.mjs']);
});

test('a framing waits for nobody, and nobody waits for it', async (t) => {
  const made = framing(t, { 'jorch.json': project({ documents: DOCUMENTS }) }); // the run prepares and tests
  made.fixture('UPDATE task SET holder = ?, deadline = ? WHERE run = 1', identity(), Date.now() + 60_000);
  made.ready({ 'docs/a.md': 'a\n' });
  assert.equal(ok(await made.integrate()).stderr, '');
  assert.equal(made.merges(), 1);
  // The other way round: a framing that holds its reservation holds back no run.
  made.fixture('UPDATE task SET holder = NULL, deadline = NULL');
  made.fixture(`INSERT INTO integration (session, state, head, holder, deadline) VALUES ('S2', 'requested', ?, ?, ?)`,
    made.base, identity(), Date.now() + 10_000);
  const head = made.work({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  made.check(head);
  made.judge(head);
  const run = await made.jorch(['integrate', '--review', made.review], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(ok(run).stderr, '');
  assert.equal(made.merges(), 2);
});

// ---- A project that names its whole suite ----

// Adds the line `word` to the file `log` of the state folder, from a command or a test of a checkout.
const note = (word) => `echo ${word} >> "$JORCH_STATE_DIR/../../../log"`;
const NOTED = `import { appendFileSync } from 'node:fs';
import { test } from 'node:test';
test('noted', () => appendFileSync(process.env.JORCH_STATE_DIR + '/../../../log', 'test\\n'));
`;
const suiteOf = (script) => project({ suite: ['sh', '-c', script] });
const withSuite = (script, files = {}) => ({ 'jorch.json': suiteOf(script), ...files });
const logged = ({ state }) => (existsSync(join(state, 'log')) ? readFileSync(join(state, 'log'), 'utf8').trim().split('\n') : []);

test('the suite is played last, on the very commit that lands, also with a trunk that has not moved and no test selected', async (t) => {
  const made = setUp(t, withSuite(note('"suite $(git rev-parse HEAD)"')), ['sh', '-c', note('criterion')]);
  made.ready({ 'docs/a.md': 'a\n' });
  ok(await made.integrate());
  assert.deepEqual(logged(made), [`suite ${made.dev()}`]);
  assert.deepEqual(last(made).evidence.tests, { files: [], ran: 0, suite: true });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': NOTED });
  ok(await made.integrate());
  assert.deepEqual(logged(made).slice(1), ['test', `suite ${made.dev()}`]);
  made.commit({ 'beside.txt': 'x\n' });
  made.ready({ 'code.js': '3\n', 'test/new.test.mjs': `${NOTED}\n` });
  ok(await made.integrate());
  assert.deepEqual(logged(made).slice(3), ['test', 'criterion', `suite ${made.dev()}`]);
});

test('the trunk moves during the suite: it is played again, on the new merge', async (t) => {
  const move = 'git update-ref refs/heads/dev $(git commit-tree "dev^{tree}" -p dev -m moved)';
  const once = `test -e "$JORCH_STATE_DIR/../../../log" || ${move}; ${note('$(git rev-parse HEAD)')}`;
  const made = setUp(t, withSuite(once));
  made.ready({ 'docs/a.md': 'a\n' });
  ok(await made.integrate());
  const [first, second, ...more] = logged(made);
  assert.deepEqual([second, more, first === second], [made.dev(), [], false]);
});

test('the suite is the one of the expected trunk, never the one that the work brings', async (t) => {
  const made = setUp(t, withSuite(note('trunk')));
  const brought = { 'jorch.json': suiteOf(`${note('work')}; false`), 'test/new.test.mjs': GREEN };
  made.ready(brought);
  ok(await made.integrate());
  assert.deepEqual(logged(made), ['trunk']);
  const none = setUp(t);
  none.ready(brought);
  ok(await none.integrate());
  assert.deepEqual([logged(none), last(none).evidence.tests], [[], { files: ['test/new.test.mjs'], ran: 1 }]);
});

test('with a suite, the tests of others are not played apart, those of the work and their guards are', async (t) => {
  const made = setUp(t, withSuite(note('suite')));
  made.commit({ 'test/limit.test.mjs': limit('/^1/') });
  made.ready({ 'code.js': '2\n' });
  refused(await made.integrate(), 'no-tests');
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': SKIPPED });
  refused(await made.integrate(), 'tests-not-run');
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': RED });
  refused(await made.integrate(), 'tests-red', /tests-red: broken \(1\)/);
  assert.deepEqual([logged(made), made.merges()], [[], 0]);
  // Red on the merge, the test landed beside is for the suite to see: this one does not.
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  assert.deepEqual(last(made).evidence.tests, { files: ['test/new.test.mjs'], ran: 1, criterion: true, suite: true });
  assert.deepEqual(logged(made), ['suite']);
});

test('with a suite, a merge gives its commands three limits, within its reservation', async (t) => {
  const made = setUp(t, withSuite('true'));
  made.commit({ 'test/limit.test.mjs': limit('/./') });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const [hurry, delays] = [new URL('./helpers/hurry.mjs', import.meta.url).href, join(made.root, 'delays')];
  ok(await made.integrate({ NODE_OPTIONS: `--import=${hurry}`, DELAYS: delays, TIMES: '1' }));
  const limits = readFileSync(delays, 'utf8').trim().split('\n').map(Number);
  assert.deepEqual(limits, [10 * 60_000, 15 * 60_000, 15 * 60_000, 15 * 60_000]); // prepared, the tests, the criterion, the suite
  assert.ok(limits.reduce((sum, limit) => sum + limit) < INTEGRATION_DELAY);
});

test('a red suite lands nothing: it is named, with the failed tests and the file of the whole output', async (t) => {
  const made = setUp(t, withSuite('echo "✖ broken thing (1ms)"; echo "✖ second"; echo noise >&2; false'));
  const head = made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const result = await made.integrate();
  refused(result, 'tests-red');
  const log = join(realpathSync(made.state), 'out', 'S1', `merge-${head.slice(0, 12)}.log`);
  assert.equal(result.stderr, `refused: tests-red: the suite is red once merged (1) Failed tests: broken thing; second \
✖ broken thing (1ms) ✖ second Error output: noise Whole output: ${log}\n`);
  assert.equal(readFileSync(log, 'utf8'), '✖ broken thing (1ms)\n✖ second\nnoise\n');
  assert.deepEqual([made.dev(), last(made).state, last(made).holder, last(made).evidence.code], [made.base, 'refused', null, 'tests-red']);
});

test('a suite that cannot start, or that never ends, is red', async (t) => {
  const made = setUp(t, { 'jorch.json': project({ suite: ['no-such-command'] }) });
  made.ready({ 'docs/a.md': 'a\n' });
  refused(await made.integrate(), 'tests-red', /the suite is red once merged \(no start\) .*no-such-command/);
  made.commit({ 'jorch.json': project({ suite: ['sleep', '40'] }) });
  const hurry = new URL('./helpers/hurry.mjs', import.meta.url).href;
  const result = await made.integrate({ NODE_OPTIONS: `--import=${hurry}`, DELAYS: join(made.root, 'delays') });
  refused(result, 'tests-red', /the suite is red once merged \(SIGKILL, out of time\)/);
  assert.equal(made.merges(), 0);
});

test('asked again on the same head, the suite is played again, and the check, the review and the yes still hold', async (t) => {
  const second = `${note('suite')}; test $(wc -l < "$JORCH_STATE_DIR/../../../log") -gt 1`;
  const files = withSuite(second, { 'p.md': planText().replace('acceptance: no', 'acceptance: yes') });
  const made = setUp(t, files);
  const head = made.ready(WORK);
  await notAccepted(made);
  assert.deepEqual(logged(made), []);
  say(made, 0);
  refused(await made.integrate(), 'tests-red');
  ok(await made.integrate());
  assert.deepEqual([logged(made), made.merges(), last(made).head], [['suite', 'suite'], 1, head]);
  assert.partialDeepStrictEqual(last(made).evidence, { accepted: 'G1', tests: { suite: true } });
});

test('a framing never plays the suite', async (t) => {
  const made = framing(t, { 'jorch.json': project({ documents: DOCUMENTS, suite: ['sh', '-c', `${note('suite')}; false`] }) });
  made.ready({ 'docs/a.md': 'a\n' });
  ok(await made.integrate());
  assert.deepEqual([logged(made), made.merges()], [[], 1]);
});

// ---- A plan that asks the acceptance ----

const RUN = { session: 'S1', attempt: 1 };
const WORK = { 'code.js': '2\n', 'test/new.test.mjs': GREEN };
const accepting = (t) => setUp(t, { 'p.md': planText().replace('acceptance: no', 'acceptance: yes') });
// What the harness gives back once the human has chosen the option of that rank.
const reply = (asked, rank) => {
  const [{ question, options }] = asked.questions;
  const answers = { [question]: options[rank].label };
  return { tool_use_id: 'toolu_1', tool_input: asked, tool_response: { answers, annotations: {} } };
};
function question({ registry }) {
  return ask(registry, RUN, 'acceptance');
}
// The human is asked about the head of the run, and says yes (0) or no (1).
const say = (made, rank) => void answer(made.registry, RUN, reply(question(made), rank));
// The go given again, by the orchestrator S2.
function giveAgain({ registry, fixture, repo }) {
  const session = `INSERT INTO session (address, name, repo, type, state, attempt)
    VALUES ('S2', 'JORCH', ?, 'orchestrator', 'active', 1) ON CONFLICT DO NOTHING`;
  fixture(session, repo);
  fixture("INSERT INTO lease (session) SELECT 'S2' WHERE NOT EXISTS (SELECT 1 FROM lease)");
  const main = { session: 'S2', attempt: 1 };
  answer(registry, main, reply(ask(registry, main, 'go', 'p.md'), 0));
}
async function notAccepted(made, words = /: jorch trial --file <json>, and once tried jorch gate ask acceptance\n/) {
  const trunk = made.dev();
  const result = await made.integrate();
  refused(result, 'not-accepted');
  assert.match(result.stderr, words);
  assert.equal(made.dev(), trunk);
}

test('a plan that asks for it is merged after the yes of the human to its commit; the evidence names the gate', async (t) => {
  const made = accepting(t);
  const head = made.ready(WORK);
  await notAccepted(made, new RegExp(`plan hello needs .* ${head.slice(0, 12)}, since its last go: jorch trial --file <json>`));
  assert.deepEqual([last(made).state, last(made).holder, last(made).evidence.code], ['refused', null, 'not-accepted']);
  say(made, 0);
  // What was refused before is refused first, and the yes is still there after it.
  made.write({ 'left.txt': 'x' });
  refused(await made.integrate(), 'dirty-worktree');
  rmSync(join(made.path, 'left.txt'));
  made.judge(made.base);
  refused(await made.integrate(), 'not-reviewed');
  made.judge(head);
  const { stdout } = ok(await made.integrate());
  assert.deepEqual(last(made).evidence, {
    review: { file: made.review, verdict: `Verdict: 1 findings, commit ${head}`, ...COUNTS },
    accepted: 'G1',
    tests: { files: ['test/new.test.mjs'], ran: 1 },
  });
  assert.equal(ok(await made.integrate()).stdout, stdout);
  assert.equal(made.merges(), 1);
});

test('the last question about a commit counts: a no, or a question still open, takes a yes back', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 0);
  say(made, 1);
  await notAccepted(made, /\(last question: G2, Not as it is\): jorch trial --file/);
  say(made, 0);
  const open = question(made);
  await notAccepted(made, /\(last question: G4, asked\): jorch trial --file/);
  answer(made.registry, RUN, reply(open, 0));
  ok(await made.integrate());
  assert.equal(last(made).evidence.accepted, 'G4');
});

test('a yes holds for one commit: a fix after a no, one more commit and a conflict solved are asked again', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 1);
  made.ready({ 'code.js': '3\n' });
  await notAccepted(made);
  say(made, 0);
  const tried = commitOf(made.path, 'HEAD');
  made.ready({ 'code.js': '4\n' });
  await notAccepted(made);
  say(made, 0);
  made.commit({ 'code.js': '9\n' });
  refused(await made.integrate(), 'merge-conflict');
  gitIn(made.path, ['merge', '-q', '-s', 'ours', '-m', 'solved', 'dev']);
  made.ready({});
  await notAccepted(made);
  // Back at a commit that the human has accepted, nothing has to be asked: the trunk is what stops it.
  gitIn(made.path, ['reset', '-q', '--hard', tried]);
  made.check(tried);
  made.judge(tried);
  refused(await made.integrate(), 'merge-conflict');
  assert.equal(made.merges(), 0);
});

test('what others land after the yes, without a conflict, asks nothing again', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 0);
  const trunk = made.commit({ 'other.txt': 'x\n' });
  ok(await made.integrate());
  assert.deepEqual([last(made).expected, last(made).evidence.accepted, made.merges()], [trunk, 'G1', 1]);
  assert.equal(made.registry.get('SELECT count(*) AS n FROM gate').n, 1);
});

test('a yes ends with the go: given again, withdrawn before or not, the human is asked again', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 0);
  giveAgain(made);
  await notAccepted(made, /since its last go \(last question: G1, Accept it\): jorch trial --file/);
  say(made, 0);
  ok(await made.jorch(['gate', 'withdraw', 'hello']));
  refused(await made.integrate(), 'no-go');
  giveAgain(made);
  await notAccepted(made);
  say(made, 0);
  ok(await made.integrate());
  assert.equal(made.merges(), 1);
});

test('the yes taken back during the tests of the merge: nothing lands', async (t) => {
  const ways = {
    'a no': (made) => say(made, 1),
    'a no that is not judged yet': (made) => receive(made.registry, RUN, reply(question(made), 1)),
    'a question that waits': (made) => question(made),
    'the go withdrawn and given again': async (made) => {
      ok(await made.jorch(['gate', 'withdraw', 'hello']));
      giveAgain(made);
    },
  };
  for (const [way, act] of Object.entries(ways)) {
    await t.test(way, async (t) => {
      const made = accepting(t);
      const slow = slowTest(made);
      made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
      say(made, 0);
      const first = made.integrate();
      await slow.reached();
      await act(made);
      slow.free();
      refused(await first, 'not-accepted');
      assert.deepEqual([made.dev(), last(made).state], [made.base, 'refused']);
    });
  }
});

test('a yes taken back, then given again during the tests of the merge: the evidence names the one that counts', async (t) => {
  const made = accepting(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  say(made, 0);
  const merging = made.integrate();
  await slow.reached();
  say(made, 1);
  say(made, 0);
  // Told of it, the run asks again: refused while the first call is at work, that act leaves it told; after it, it is done.
  const sql = "SELECT object FROM notice WHERE kind = 'gate-decided' AND handled = 0";
  const open = () => made.registry.all(sql).map(({ object }) => object);
  refused(await made.integrate(), 'in-progress');
  assert.deepEqual(open(), ['G3']);
  slow.free();
  ok(await merging);
  assert.deepEqual([last(made).evidence.accepted, last(made).evidence.tests.ran, made.merges()], ['G3', 1, 1]);
  ok(await made.integrate());
  assert.deepEqual([open(), made.merges()], [[], 1]);
});

test('the run that asks for its merge is told no more of its yes, landed or not, and still told of the rest', async (t) => {
  for (const way of ['landed', 'refused']) {
    await t.test(way, async (t) => {
      const made = accepting(t);
      made.ready(WORK);
      say(made, 0);
      seed(made.registry, (tx) => {
        notify(tx, 'S0', 'gate-decided', 'G9', 'a go', 'launch it');
        notify(tx, 'S1', 'request', 'Q1', 'a question', 'answer it');
      });
      if (way === 'refused') made.commit({ 'code.js': '9\n' });
      const result = await made.integrate();
      if (way === 'refused') refused(result, 'merge-conflict');
      else ok(result);
      assert.doesNotMatch(result.stderr, /gate-decided/);
      assert.match(result.stderr, /request Q1/);
      const sql = "SELECT object FROM notice WHERE handled = 0 AND kind IN ('gate-decided', 'request') ORDER BY id";
      const open = made.registry.all(sql);
      assert.deepEqual(open.map(({ object }) => object), ['G9', 'Q1']);
    });
  }
});

test('a merge found on the trunk after a kill names the yes in its evidence', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 0);
  assert.equal((await made.integrate(fakeGit(t, 'update-ref', 'GIT; kill -9 $PPID; exit 0'))).signal, 'SIGKILL');
  ok(await made.integrate());
  assert.deepEqual([last(made).evidence.accepted, made.merges()], ['G1', 1]);
});

test('an answer that is not judged yet is neither a yes nor nothing: the run is told to wait for it', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  const wait = /the answer to G\d is not judged yet: run this again, and if nothing changes, end your turn/;
  const endTurn = () => {
    const input = JSON.stringify({ hook_event_name: 'Stop', session_id: 'a', transcript_path: 'b', background_tasks: [] });
    return made.jorch(['hook'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }, input });
  };
  receive(made.registry, RUN, reply(question(made), 0));
  await notAccepted(made, wait);
  await endTurn();
  receive(made.registry, RUN, reply(question(made), 1));
  await notAccepted(made, wait);
  await endTurn();
  await notAccepted(made, /\(last question: G2, Not as it is\)/);
  receive(made.registry, RUN, reply(question(made), 0));
  await endTurn();
  ok(await made.integrate());
  assert.equal(last(made).evidence.accepted, 'G3');
});

test('a yes about another plan, or another text of this one, is not the yes of this run', async (t) => {
  const made = accepting(t);
  made.ready(WORK);
  say(made, 0);
  made.fixture("INSERT INTO plan (repo, name, path) VALUES (?, 'other', 'q.md')", made.repo);
  const others = { plan: 2, revision: made.git('rev-parse', 'dev:code.js') };
  for (const [column, value] of Object.entries(others)) {
    const own = made.registry.get(`SELECT ${column} AS it FROM gate`).it;
    made.fixture(`UPDATE gate SET ${column} = ?`, value);
    await notAccepted(made, /since its last go: jorch trial --file/);
    made.fixture(`UPDATE gate SET ${column} = ?`, own);
  }
  ok(await made.integrate());
});

// ---- Several repositories ----

test('each merge is made on the trunk of its repository, prepared and tested by its own jorch.json', async (t) => {
  const project = await startProject(t);
  const web = makeRepo(t, { 'p.md': wholePlan() });
  web.git('branch', '-m', 'dev', 'next');
  const log = join(project.root, 'log');
  const says = (words, then = '') => ['sh', '-c', `echo ${words} >> ${log}${then}`, 'sh'];
  const own = (name) => JSON.stringify({ ...PROJECT, prepare: says(`${name} prepared`),
    test: { ...PROJECT.test, command: says(`${name} tested`, '; exec node --test --test-reporter=junit "$@"') } });
  project.commitOnTrunk({ 'jorch.json': own('repo') });
  web.git('checkout', '-q', 'next');
  writeFileSync(join(web.repo, 'jorch.json'), own('web'));
  web.git('commit', '-q', '-a', '-m', 'its own rules');
  web.git('checkout', '-q', '--detach');
  ok(await project.H('repo', 'add', web.repo, '--name', 'web', '--trunk', 'next'));
  for (const file of ['repo:p.md', 'web:p.md']) await project.go(file);
  for (const name of ['repo:hello', 'web:hello']) ok(await project.O.jorch('launch', name));
  const played = () => { const lines = readFileSync(log, 'utf8'); rmSync(log); return new Set(lines.trim().split('\n')); };
  for (const [address, name, git, trunk] of [['S3', 'web', web.git, 'next'], ['S2', 'repo', project.git, 'dev']]) {
    const before = git('rev-parse', trunk);
    await project.finish(address);
    assert.deepEqual(played(), new Set([`${name} prepared`, `${name} tested`]));
    assert.equal(git('rev-parse', `${trunk}^1`), before);
    assert.equal(git('rev-parse', `${trunk}^2`), git('rev-parse', address));
  }
  assert.equal(web.git('branch', '--list', 'dev'), '');
  assert.deepEqual((await project.rows('plan')).map(({ state }) => state), ['done', 'done']);
});

test('with several repositories, what a merge refuses names the plan and the project file with theirs', async (t) => {
  const made = framing(t, {}, null);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  made.ready({ 'docs/new.md': 'x\n' });
  const says = async (words, env) => assert.match((await made.integrate(env)).stderr, words);
  await says(/^refused: no-documents: jorch\.json of repo has no documents key: /);
  made.commit({ 'jorch.json': project({ documents: DOCUMENTS }) });
  made.ready({ 'code.js': '2\n' });
  await says(/^refused: not-a-document: code\.js matches no pattern of documents in jorch\.json of repo$/m);
  made.ready({ 'code.js': '1\n', 'p.md': 'x\n' });
  await says(/^refused: plan-held: p\.md is the plan repo:hello, which is running: /);
  made.fixture("UPDATE plan SET state = 'no go'");
  await says(/^refused: no-go: plan repo:hello has no go: it is no go$/m, { JORCH_SESSION: 'S1' });

  const other = accepting(t);
  other.fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  other.ready(WORK);
  await notAccepted(other, /: plan repo:hello needs the yes of the human to this very commit, /);
  assert.match(question(other).questions[0].question, /^Accept the work of plan repo:hello, commit /);
});

// ---- No secret in the commits of a branch ----

const SETTING = { remote: 'origin', address: 'git@forge.example:acme/widget.git', forge: 'none' };
// The repository has the setting, and `commit` is what its remote was seen to hold; null: no push yet. The scanner is the false one.
function pushing(t, made, commit = made.base, lines = '') {
  mkdirSync(join(made.state, 'push'), { recursive: true });
  writeFileSync(join(made.state, 'config.json'), JSON.stringify({ push: { repo: SETTING } }));
  const seen = { folder: made.repo, trunk: 'dev', address: SETTING.address, commit };
  if (commit) writeFileSync(join(made.state, 'push/repo.json'), JSON.stringify(seen));
  const scanner = falseScanner(t, lines);
  return { ...made, scanner, integrate: (env = {}) => made.integrate({ ...scanner.env, ...env }) };
}
const CODE = { 'code.js': '2\n', 'test/new.test.mjs': GREEN };
// Every file under the state folder that holds this text, but in the worktrees, where the session writes what it wants.
const holding = ({ state }, text) => readdirSync(state, { recursive: true })
  .filter((name) => !name.startsWith('worktrees/') && statSync(join(state, name)).isFile())
  .filter((name) => readFileSync(join(state, name), 'latin1').includes(text));
// Refused with the findings, and nothing else has happened. `findings`: each `<commit>:<file>:<line>`.
async function secret(made, result, text, findings) {
  const { code, stdout, stderr } = await result;
  assert.equal(code, 3, stdout + stderr);
  const names = findings.map((one) => one.replace(/:(\d+)$/, `:${RULE}:$1`));
  const told = stderr.match(/^refused: secret: .*, as <commit>:<file>:<rule>:<line>, (.*): rewrite the branch [^\n]*: jorch gate ask secret (.*)$/m);
  assert.ok(told, stderr);
  assert.deepEqual(told[1].split(', ').sort(), names.sort());
  assert.deepEqual(told[2], told[1].split(', ').map((one) => `'${one}'`).join(' '));
  assert.ok(!`${stdout}${stderr}`.includes(text));
  assert.deepEqual(holding(made, text), []);
  assert.deepEqual([made.dev(), made.merges()], [made.trunk ?? made.base, 0]);
  assert.partialDeepStrictEqual(last(made), { state: 'refused', merge: null, evidence: { code: 'secret' } });
}

test('E1, C5: a secret in a commit, in one corrected by the next, in a merge only, in a message: refused; rewritten, it lands', async (t) => {
  const made = pushing(t, setUp(t));
  const text = planted();
  const inTree = (...args) => gitIn(made.path, args);
  const drop = () => inTree('reset', '-q', '--hard', made.base);

  const one = made.ready({ ...CODE, 'token.txt': `key ${text}\n` });
  await secret(made, made.integrate(), text, [`${one}:token.txt:1`]);
  made.ready({ 'token.txt': null });
  await secret(made, made.integrate(), text, [`${one}:token.txt:1`]);

  drop();
  inTree('commit', '-q', '--allow-empty', '-m', `tried with ${text}`);
  const message = commitOf(made.path, 'HEAD');
  made.ready(CODE);
  await secret(made, made.integrate(), text, [`${message}:(message):1`]);

  drop();
  made.work({ 'other.txt': 'mine\n' });
  inTree('checkout', '-q', '-b', 'side', made.base);
  made.work({ 'side.txt': 'side\n' });
  inTree('checkout', '-q', 'S1');
  inTree('merge', '-q', '--no-commit', '--no-ff', 'side');
  const merge = made.ready({ ...CODE, 'token.txt': `${text}\n` });
  assert.equal(inTree('rev-list', '--merges', '--count', `${made.base}..${merge}`), '1');
  await secret(made, made.integrate(), text, [`${merge}:token.txt:1`]);

  drop();
  const clean = made.ready(CODE);
  const landed = ok(await made.integrate());
  assert.deepEqual([landed.stderr, last(made).head, made.merges()], ['', clean, 1]);
});

test('E1: a run begun before the human has cleaned the trunk would bring the secret back: refused; another one lands', async (t) => {
  const text = planted();
  const made = setUp(t, { 'token.txt': `${text}\n` });
  const dirty = made.base;
  // The human makes the history again, without the secret: the remote holds that one.
  made.git('checkout', '-q', '--detach', 'dev');
  made.git('rm', '-q', 'token.txt');
  made.git('commit', '-q', '--amend', '-m', 'project, cleaned');
  made.git('branch', '-f', 'dev', 'HEAD');
  made.git('checkout', '-q', 'main');
  const cleaned = pushing(t, { ...made, trunk: made.dev() }, made.dev());
  cleaned.ready(CODE);
  await secret(cleaned, cleaned.integrate(), text, [`${dirty}:token.txt:1`]);
  gitIn(made.path, ['reset', '-q', '--hard', made.dev()]);
  cleaned.ready(CODE);
  ok(await cleaned.integrate());
  assert.equal(made.git('log', '--format=%H', '-S', text, 'dev'), '');
});

test('a framing is refused in the same way', async (t) => {
  const made = pushing(t, framing(t));
  const text = planted();
  const head = made.ready({ 'docs/a.md': `x\n${text}\n` });
  await secret(made, made.integrate(), text, [`${head}:docs/a.md:2`]);
  gitIn(made.path, ['reset', '-q', '--hard', made.base]);
  made.ready({ 'docs/a.md': 'x\n' });
  assert.equal(ok(await made.integrate()).stderr, '');
});

test('without the setting, no scanner and the same calls of git; with it, one line as long as no commit of the remote is known', async (t) => {
  const log = (made) => join(made.root, 'git-calls');
  // The calls of one merge, without what changes from one to the next: identifiers and folders.
  const calls = async (made) => {
    const git = fakeGit(t, '', `echo "$*" >> '${log(made)}'; GIT; exit`);
    const result = ok(await made.integrate({ PATH: `${git.PATH.split(':')[0]}:${made.scanner.env.PATH}` }));
    const lines = readFileSync(log(made), 'utf8').replaceAll(made.root, '').replace(/[0-9a-f]{40}|checkouts\/\w+/g, '#');
    assert.deepEqual(made.scanner.calls(), []);
    assert.deepEqual([made.merges(), last(made).state], [1, 'integrated']);
    return { lines: lines.trim().split('\n'), said: result.stderr };
  };
  const merged = (commit, config) => {
    const made = pushing(t, setUp(t), commit);
    if (config === null) rmSync(join(made.state, 'config.json'));
    else if (config) writeFileSync(join(made.state, 'config.json'), JSON.stringify(config));
    made.ready({ ...CODE, 'token.txt': `${planted()}\n` });
    return calls(made);
  };
  const { lines, said } = await merged(undefined, null);
  assert.equal(said, '');
  assert.ok(lines.length > 10);
  assert.ok(!lines.some((line) => /init|numstat|remerge-diff/.test(line)));
  for (const config of [{}, { slots: 1 }, { push: { other: SETTING } }]) assert.deepEqual(await merged(undefined, config), { lines, said });

  const line = /^warning: not scanned for secrets: no commit is known here that the remote of repo holds, before its first push\n$/;
  const never = await merged(null);
  assert.deepEqual(never.lines, lines);
  assert.match(never.said, line);
  assert.match((await merged('f'.repeat(40))).said, line);
  assert.match((await merged('dev')).said, line, 'a name is no commit');
  assert.match((await merged(null, { push: 'origin' })).said, line, 'a setting that cannot be read is one');
});

test('the scan goes on when the folder or the address has changed, and when the setting cannot be read', async (t) => {
  for (const [name, change] of [['moved', { folder: '/elsewhere', address: 'other' }], ['bad setting', {}]]) {
    const made = pushing(t, setUp(t));
    const file = join(made.state, 'push/repo.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...change }));
    if (name === 'bad setting') writeFileSync(join(made.state, 'config.json'), '{ "push": ');
    const text = planted();
    const head = made.ready({ ...CODE, 'token.txt': `${text}\n` });
    await secret(made, made.integrate(), text, [`${head}:token.txt:1`]);
  }
});

test('C3: an excuse that comes with the branch, that stays in a checkout, or that is on the trunk alone, frees nothing; one that the remote holds does', async (t) => {
  const text = planted();
  const allow = ['gitleaks', 'allow'].join(':');
  const own = { '.gitleaks.toml': excusing('token.txt') };
  for (const [name, changes] of [['rules', own], ['mark', {}], ['both', own]]) {
    await t.test(`with the branch: ${name}`, async (t) => {
      const made = pushing(t, setUp(t));
      const head = made.ready({ ...CODE, ...changes, 'token.txt': `${text}${name === 'rules' ? '' : ` # ${allow}`}\n` });
      await secret(made, made.integrate(), text, [`${head}:token.txt:1`]);
    });
  }
  for (const [name, excuse] of [['.gitleaksignore', (head) => `${head}:token.txt:${RULE}:1\n`], ['.gitleaks.toml', () => own['.gitleaks.toml']]]) {
    await t.test(`left in the main checkout, in no commit: ${name}`, async (t) => {
      const made = pushing(t, setUp(t));
      const head = made.ready({ ...CODE, 'token.txt': `${text}\n` });
      writeFileSync(join(made.repo, name), excuse(head));
      await secret(made, made.integrate(), text, [`${head}:token.txt:1`]);
    });
  }
  await t.test('on the trunk, then on the remote, for a branch older than it', async (t) => {
    const made = setUp(t);
    const trunk = made.commit(own);
    const before = pushing(t, { ...made, trunk });
    const head = before.ready({ ...CODE, 'token.txt': `${text}\n` });
    await secret(before, before.integrate(), text, [`${head}:token.txt:1`]);
    const after = pushing(t, made, trunk);
    assert.equal(ok(await after.integrate()).stderr, '');
    assert.equal(last(made).state, 'integrated');
  });
  await t.test('no rules on the remote: those of the scanner, and it is said; its list of findings counts', async (t) => {
    const made = setUp(t);
    const head = made.ready({ ...CODE, 'token.txt': `${text}\n` });
    const trunk = made.commit({ '.gitleaks.toml': null, '.gitleaksignore': `${head}:token.txt:${RULE}:1\n` });
    const { stderr } = ok(await pushing(t, made, trunk).integrate());
    assert.equal(stderr, `warning: no rules in .gitleaks.toml of ${trunk}: those of the scanner itself are used\n`);
    assert.equal(last(made).state, 'integrated');
  });
  await t.test('rules of the remote that cannot be used: those of the scanner, and it is said', async (t) => {
    const made = setUp(t);
    const trunk = made.commit({ '.gitleaks.toml': '[extend]\npath = "rules.toml"\n', 'rules.toml': excusing('token.txt') });
    const unusable = pushing(t, { ...made, trunk }, trunk);
    const head = unusable.ready({ ...CODE, 'token.txt': `${text}\n` });
    const result = await unusable.integrate();
    await secret(unusable, result, text, [`${head}:token.txt:1`]);
    assert.match(result.stderr, /^warning: \.gitleaks\.toml of \w+ cannot be used, they name another file: the rules of the scanner itself are, /);
  });
});

test('C5: no exception on a path that the remote holds excuses a message, nor does what it begins with', async (t) => {
  const made = setUp(t, { '.gitleaks.toml': without('.*') });
  const refusing = pushing(t, made);
  const text = planted();
  gitIn(made.path, ['commit', '-q', '--allow-empty', '-m', `MZ-12: tried with ${text}`]);
  const message = commitOf(made.path, 'HEAD');
  refusing.ready(CODE);
  await secret(refusing, refusing.integrate(), text, [`${message}:(message):1`]);
});

test('an exception that the remote holds on a file counts for a merge of the branch that had a conflict there', async (t) => {
  const made = setUp(t, { 'token.txt': 'one\n', '.gitleaks.toml': excusing('token.txt') });
  const merging = pushing(t, { ...made, trunk: made.commit({ 'token.txt': 'theirs\n' }) });
  made.work({ 'token.txt': 'mine\n' });
  assert.throws(() => gitIn(made.path, ['merge', '-q', 'dev']));
  const merge = merging.ready({ ...CODE, 'token.txt': `${planted()}\n` });
  assert.equal(gitIn(made.path, ['rev-list', '--merges', '--count', `${made.base}..${merge}`]), '1');
  assert.equal(ok(await merging.integrate()).stderr, '');
  assert.equal(last(made).state, 'integrated');
});

test('a temporary folder that runs no script: a merge after a conflict where nothing is found is not scanned, and lands', async (t) => {
  const made = setUp(t, { 'token.txt': 'one\n' });
  const merging = pushing(t, { ...made, trunk: made.commit({ 'token.txt': 'theirs\n' }) });
  made.work({ 'token.txt': 'mine\n' });
  assert.throws(() => gitIn(made.path, ['merge', '-q', 'dev']));
  merging.ready({ ...CODE, 'token.txt': 'both\n' });
  const { stderr } = ok(await merging.integrate(NOEXEC));
  assert.match(stderr, /^warning: not scanned for secrets: the temporary folder runs no script, [^\n]* Set TMPDIR [^\n]*\. The merge goes on, a push will not\n$/);
  assert.equal(last(made).state, 'integrated');
});

test('no question is given for a file whose name cannot be shown: nothing but a rewriting frees it', async (t) => {
  const made = pushing(t, setUp(t));
  const text = planted();
  const head = made.ready({ ...CODE, 'a\tb.txt': `${text}\n`, 'token.txt': `${text}\n` });
  const { code, stderr } = await made.integrate();
  assert.equal(code, 3, stderr);
  assert.match(stderr, new RegExp(`^refused: secret: .*, ${head}:a b\\.txt:${RULE}:1, .*: rewrite the branch .*: the branch must be rewritten$`, 'm'));
  assert.doesNotMatch(stderr, /jorch gate ask/);
  assert.ok(!stderr.includes(text));
});

test('C4: no setting, attribute or replacement of git hides a secret from the scan; without the secret, the work lands', async (t) => {
  for (const [name, blind] of Object.entries(BLINDS)) {
    await t.test(name, async (t) => {
      const made = pushing(t, setUp(t));
      const home = join(made.root, 'home');
      mkdirSync(home);
      const text = planted();
      const head = made.ready({ ...CODE, 'token.txt': `${text}\n` });
      blind({ ...made, home }, head);
      await secret(made, made.integrate({ HOME: home }), text, [`${head}:token.txt:1`]);
      gitIn(made.path, ['reset', '-q', '--hard', made.base]);
      made.ready({ ...CODE, 'token.txt': 'nothing\n' });
      assert.equal(ok(await made.integrate({ HOME: home })).stderr, '');
    });
  }
});

test('E2: an image, a rename, a deletion or a changed right, and nothing else, lands without a word', async (t) => {
  const cases = {
    image: ({ ready }) => ready({ 'docs/i.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0, 1]) }),
    'empty file': ({ ready }) => ready({ 'docs/empty': '' }),
    rename: ({ ready }) => ready({ 'docs/a.md': null, 'docs/b.md': 'a\n' }),
    deletion: ({ ready }) => ready({ 'docs/a.md': null }),
    right: ({ ready, path }) => {
      gitIn(path, ['update-index', '--chmod=+x', 'docs/a.md']);
      gitIn(path, ['commit', '-q', '-m', 'right']);
      gitIn(path, ['checkout', '-q', '.']);
      return ready({});
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = pushing(t, setUp(t, { 'docs/a.md': 'a\n' }));
      change(made);
      assert.equal(ok(await made.integrate()).stderr, '');
      assert.deepEqual([made.merges(), made.scanner.calls().filter((call) => call.startsWith('git ')).length], [1, 1]);
    });
  }
});

test('no scanner, a scan that fails, or one that has no end: one line of warning, and the merge goes on', async (t) => {
  const lands = async (made, why, env = {}) => {
    made.ready({ ...CODE, 'token.txt': `${planted()}\n` });
    const { stderr } = ok(await ends(made.integrate(env), 'the end of the merge', 90));
    assert.match(stderr, /^warning: not scanned for secrets: [^\n]+\. The merge goes on, a push will not\n$/);
    assert.match(stderr, why);
    assert.equal(made.merges(), 1);
  };
  await t.test('missing', async (t) => {
    const made = setUp(t);
    const bin = join(made.root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'true'), '#!/bin/sh\n', { mode: 0o700 });
    symlinkSync(process.execPath, join(bin, 'node'));
    for (const name of ['git', 'sh', 'find', 'chmod', 'renice']) {
      symlinkSync(execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), join(bin, name));
    }
    await lands(pushing(t, made), /gitleaks is not on this machine: install it/, { PATH: bin });
  });
  await t.test('failed', (t) =>
    lands(pushing(t, setUp(t), undefined, "echo '1:00PM ERR boom' >&2; echo '[]'; exit 0"), /gitleaks failed: ERR boom\./));
  await t.test('endless', async (t) => {
    const made = pushing(t, setUp(t), undefined, 'exec sleep 600');
    const delays = join(made.root, 'delays');
    const hurry = new URL('./helpers/hurry.mjs', import.meta.url).href;
    await lands(made, /out of time/, { NODE_OPTIONS: `--import=${hurry}`, DELAYS: delays, TIMES: '30' });
    // Every step of the scan takes from the same 2 minutes.
    const [first, second] = readFileSync(delays, 'utf8').trim().split('\n').map(Number);
    assert.ok(first <= 120_000 && first > 110_000 && second <= first, `${first}, then ${second}`);
  });
});

test('a merge that loses its place during the scan is refused for that, and says nothing of the scan', async (t) => {
  const base = setUp(t);
  const lose = `node -e 'const { DatabaseSync } = require("node:sqlite");
new DatabaseSync(process.argv[1], { timeout: 5000 }).exec("UPDATE work SET lost = 1")' '${join(base.state, 'heavy.db')}'; echo '[]'`;
  const made = pushing(t, base, undefined, lose);
  made.ready(CODE);
  const { code, stderr } = await made.integrate();
  assert.equal(code, 3);
  assert.match(stderr, /^refused: reservation-lost: [^\n]+\n$/);
  assert.equal(made.merges(), 0);
});

test('what the human says to be none lands, in this repository only, and nothing beside it; a second secret is told too', async (t) => {
  const made = pushing(t, setUp(t));
  const text = planted();
  const { registry } = made;
  const S1 = { session: 'S1', attempt: 1 };
  const say = (rank, ...findings) => {
    const asked = ask(registry, S1, 'arbitration', undefined, { findings });
    answer(registry, S1, { ...reply(asked, rank), tool_use_id: undefined });
  };
  const head = made.ready({ ...CODE, 'token.txt': `${text}\n${text}\n` });
  const [one, two] = [1, 2].map((line) => `${head}:token.txt:${line}`);
  const finding = (short) => short.replace(/:(\d+)$/, `:${RULE}:$1`);
  await secret(made, made.integrate(), text, [one, two]);
  say(0, finding(one), finding(two));
  await secret(made, made.integrate(), text, [one, two]);
  say(1, finding(one));
  await secret(made, made.integrate(), text, [two]);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  made.fixture("UPDATE gate SET repo = '/web' WHERE decision = 'free'"); // said of another repository
  await secret(made, made.integrate(), text, [one, two]);
  made.fixture("UPDATE gate SET repo = ? WHERE decision = 'free'", made.repo);
  say(1, finding(two));
  assert.equal(ok(await made.integrate()).stderr, '');
  assert.deepEqual([made.merges(), last(made).state], [1, 'integrated']);
});

// ---- What `jorch integrate` says of the tests ----

test('D1: the line of the tests names ten files at most, then says how many more', async (t) => {
  for (const count of [10, 12]) {
    const made = setUp(t);
    const names = Array.from({ length: count }, (_, rank) => `test/t${String(rank).padStart(2, '0')}.test.mjs`);
    made.ready({ 'code.js': '2\n', ...Object.fromEntries(names.map((name) => [name, GREEN])) });
    const more = count > 10 ? ', and 2 more' : '';
    const line = `tests: ${count} ran in ${count} files: ${names.slice(0, 10).join(', ')}${more}. ${CHECKED}`;
    assert.equal(await printed(made), line);
    assert.equal(await printed(made), line);
  }
});

test('D1: without a test file, and with the criterion played again on the merge', async (t) => {
  const made = setUp(t, { 'docs/a.md': 'a\n' });
  made.ready({ 'docs/a.md': 'b\n' });
  assert.equal(await printed(made), `${NO_TEST} ${CHECKED}`);
  made.commit({ 'beside.txt': 'x\n' });
  made.ready({ 'docs/a.md': 'c\n' });
  assert.equal(await printed(made), `${NO_TEST} ${AGAIN}`);
  made.commit({ 'beside.txt': 'y\n' });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const line = `tests: 1 ran in 1 file: test/new.test.mjs. ${AGAIN}`;
  assert.equal(await printed(made), line);
  assert.equal(await printed(made), line);
});

test('D1: the line says that the whole suite was played, with or without a file played apart', async (t) => {
  const made = setUp(t, withSuite('true'));
  made.ready({ 'docs/a.md': 'a\n' });
  const none = 'tests: none played apart, since no code changes and no test of the work was selected.';
  assert.equal(await printed(made), `${none} ${CHECKED} ${SUITE}`);
  made.commit({ 'beside.txt': 'x\n' });
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  const line = `tests: 1 ran in 1 file: test/new.test.mjs. ${AGAIN} ${SUITE}`;
  assert.equal(await printed(made), line);
  assert.equal(await printed(made), line);
});

test('D1: a merge whose evidence holds no tests says so, and no name of a file breaks the line', async (t) => {
  const made = setUp(t);
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  ok(await made.integrate());
  made.fixture("UPDATE integration SET evidence = json_set(evidence, '$.tests.files', json_array('test/a' || char(10) || 'b.mjs'))");
  assert.equal(await printed(made), `tests: 1 ran in 1 file: test/a b.mjs. ${CHECKED}`);
  for (const sql of ["json_remove(evidence, '$.tests')", 'NULL']) {
    made.fixture(`UPDATE integration SET evidence = ${sql}`);
    assert.equal(await printed(made), 'tests: not recorded');
  }
});

test('D1: a framing prints the range only, the first time and the next', async (t) => {
  const made = framing(t);
  const head = made.ready({ 'docs/a.md': 'a\n' });
  const { stdout } = ok(await made.integrate());
  assert.equal(stdout, `${head} is integrated: ${made.base}..${made.dev()}\n`);
  assert.equal(ok(await made.integrate()).stdout, stdout);
});

// ---- A serious finding holds the merge ----

const CRITICAL = 'critical code.js:1 - a wrong result';
const MAJOR = 'major code.js:2 - a case not handled';
const MINOR = 'minor code.js:3 - a name';

// The reason of the refusal `code`, whole. Nothing has landed.
async function held(made, code) {
  const trunk = made.dev();
  const result = await made.integrate();
  refused(result, code);
  assert.deepEqual([made.dev(), last(made).state, last(made).holder, last(made).evidence.code], [trunk, 'refused', null, code]);
  return result.stderr.split('\n')[0].slice(`refused: ${code}: `.length);
}
const reason = (made, head, what, how = 'checked and reviewed') => `${made.review} holds ${what} on ${head}: have them \
corrected, then ${how} again, or ask the human: jorch gate ask arbitration --file <question> --review ${made.review}`;

test('D2: a critical or major finding holds the merge of a run and of a framing; minor ones do not', async (t) => {
  const cases = [
    [[CRITICAL, MINOR], '1 critical finding'],
    [[MAJOR], '1 major finding'],
    [[MAJOR, `- **${MAJOR}**`], '2 major findings'],
    [[MAJOR, CRITICAL, MAJOR], '1 critical and 2 major findings'],
  ];
  for (const [kind, make, how, changes] of [
    // The plan asks an acceptance and the test is red: the finding is said before both.
    ['run', accepting, 'checked and reviewed', { 'code.js': '2\n', 'test/new.test.mjs': RED }],
    ['framing', framing, 'reviewed', { 'docs/a.md': 'a\n' }],
  ]) {
    await t.test(kind, async (t) => {
      const made = make(t);
      const head = made.ready(changes);
      for (const [lines, what] of cases) {
        made.judge(head, lines);
        assert.equal(await held(made, 'serious-findings'), reason(made, head, what, how));
      }
      made.judge(head, [MINOR, MINOR]);
      assert.equal((await made.integrate()).stderr.match(/^refused: (\S+):/)?.[1], kind === 'run' ? 'not-accepted' : undefined);
      assert.equal(made.merges(), kind === 'run' ? 0 : 1);
    });
  }
});

test('D2: a finding holds the merge before the scan of its secrets', async (t) => {
  const made = pushing(t, setUp(t));
  const head = made.ready({ ...CODE, 'token.txt': `${planted()}\n` });
  made.judge(head, [MAJOR]);
  assert.equal(await held(made, 'serious-findings'), reason(made, head, '1 major finding'));
});

test('D3: a review whose findings cannot be counted is refused, and says what its reviewer has to correct', async (t) => {
  const cases = [
    [[MINOR], '2 findings', 'a total of 2, and 1 line begins with a grade'],
    [[], '1 finding', 'a total of 1, and 0 lines begin with a grade'],
    [[MINOR], 'nothing that blocks', 'no total that can be read, and 1 line begins with a grade'],
    [[MINOR], '1 critical', '1 critical, and 0 lines begin with critical'],
    [[MINOR, MAJOR], '2 findings, 2 minor', '2 minor, and 1 line begins with minor'],
    [[CRITICAL, MINOR], '2 findings, 1 major', '1 major, and 0 lines begin with major'],
  ];
  for (const [kind, make, changes] of [['run', setUp, CODE], ['framing', framing, { 'docs/a.md': 'a\n' }]]) {
    await t.test(kind, async (t) => {
      const made = make(t);
      const head = made.ready(changes);
      for (const [lines, said, gives] of cases) {
        made.judge(head, lines, said);
        assert.equal(await held(made, 'not-reviewed'), `${made.review}: its verdict gives ${gives}: have its reviewer correct \
its answer, each finding on a line that begins with its grade`);
      }
      // A grade given in two places counts for their sum.
      made.judge(head, [MAJOR, MAJOR], '1 major in code.js and 1 major elsewhere');
      assert.equal(await held(made, 'serious-findings'), reason(made, head, '2 major findings', kind === 'run' ? undefined : 'reviewed'));
    });
  }
});

// ---- The yes to deliver with its findings ----

const OPTIONS = [
  { label: 'Go on', description: 'Fix and review again.' },
  { label: 'Deliver as it is', description: 'The case of line 2 stays wrong.', deliver: true },
  { label: 'Cut the plan', description: 'Merge nothing.' },
];
const FRAMING = { session: 'S2', attempt: 1 };
// The question of the session that asks, on its review; `file` changes what its file holds.
function toDeliver({ root, registry, review }, { actor = RUN, file = {}, ...more } = {}) {
  const path = join(root, 'choice.json');
  writeFileSync(path, JSON.stringify({ about: actor.session, subject: 'review-2', question: 'What now?', options: OPTIONS, ...file }));
  return ask(registry, actor, 'arbitration', path, { review, ...more });
}
const choose = (made, rank, asked = toDeliver(made), actor = RUN) => void answer(made.registry, actor, reply(asked, rank));
const gates = ({ registry }) => registry.all('SELECT * FROM gate ORDER BY id');

// A run whose head, checked, has a review with these lines.
function serious(t, lines = [MAJOR, MINOR], files = {}, changes = CODE) {
  const made = setUp(t, files);
  const head = made.ready(changes);
  made.judge(head, lines);
  return { ...made, head };
}

test('D4: the question says what its option lets through, and jorch gives its subject and its act', async (t) => {
  const made = serious(t, [CRITICAL, MAJOR, MAJOR, MINOR]);
  const [{ question }] = toDeliver(made).questions;
  assert.equal(question, `What now?\n\n"Deliver as it is" lets commit ${made.head.slice(0, 12)} be merged with its findings: \
1 critical, 2 major, 1 minor. Review: ${made.review}`);
  const [{ subject, options, target }] = gates(made);
  assert.match(subject, new RegExp(`^deliver ${made.head} [0-9a-f]{16}$`));
  assert.equal(target, 'S1');
  assert.deepEqual(JSON.parse(options).map(([label, act]) => [label, act]),
    [['Go on (Recommended)', null], ['Deliver as it is', 'deliver'], ['Cut the plan', null]]);
  // The label is named without the mark of the recommended one.
  const [first] = toDeliver(made, { file: { options: [...OPTIONS].reverse().slice(1) } }).questions;
  assert.match(first.question, /\n"Deliver as it is" lets /);
});

test('D4: the yes to this commit and these findings lifts the refusal, and the evidence names its gate', async (t) => {
  const made = serious(t);
  await held(made, 'serious-findings');
  choose(made, 1);
  const told = () => made.registry.all("SELECT recipient, object, text FROM notice WHERE kind = 'gate-decided' AND handled = 0");
  const [notice, ...others] = told();
  assert.deepEqual([notice.recipient, notice.object, others], ['S1', 'G1', []]);
  assert.match(notice.text, /\nNext: run jorch integrate, after the acceptance if your plan asks for one$/);
  // A minor finding more or other is no other question.
  made.judge(made.head, [MINOR, MAJOR, 'minor code.js:4 - another']);
  assert.match(await printed(made), /^tests: 1 ran/);
  assert.deepEqual(last(made).evidence.review,
    { file: made.review, verdict: `Verdict: 3 findings, commit ${made.head}`, critical: 0, major: 1, minor: 2, gate: 'G1' });
  assert.deepEqual([told(), made.merges()], [[], 1]);
});

test('D4: a framing lands on such a yes too', async (t) => {
  const made = framing(t);
  const head = made.ready({ 'docs/a.md': 'a\n' });
  made.judge(head, [CRITICAL]);
  await held(made, 'serious-findings');
  choose(made, 1, toDeliver(made, { actor: FRAMING }), FRAMING);
  ok(await made.integrate());
  assert.deepEqual([last(made).evidence.review.gate, made.merges()], ['G1', 1]);
});

test('D4: another choice and a decision recorded in writing lift nothing; a decision takes no yes back', async (t) => {
  const made = serious(t);
  const nothing = () => held(made, 'serious-findings');
  choose(made, 0);
  await nothing();
  choose(made, 2, toDeliver(made, { again: 'once more' }));
  await nothing();
  assert.equal(made.registry.get("SELECT count(*) AS n FROM notice WHERE kind = 'gate-decided' AND handled = 0").n, 0);
  const path = join(made.root, 'S1.jsonl');
  const entry = { type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { content: 'Deliver it.' } };
  writeFileSync(path, JSON.stringify(entry));
  made.fixture("INSERT INTO transcript VALUES ('S1', 'S1', ?)", path);
  const [{ subject }] = gates(made);
  const write = () => decide(made.registry, RUN, { about: 'S1', subject, words: 'Deliver it' });
  await write();
  await nothing();
  choose(made, 1, toDeliver(made, { again: 'you wrote to deliver it' }));
  await write();
  ok(await made.integrate());
  assert.equal(last(made).evidence.review.gate, 'G4');
});

test('D4: a yes to one commit and its findings is none to another commit, nor to other findings', async (t) => {
  const made = serious(t);
  choose(made, 1);
  made.judge(made.head, [`${MAJOR}, and worse`, MINOR]);
  await held(made, 'serious-findings');
  made.judge(made.head, [MAJOR, CRITICAL]);
  await held(made, 'serious-findings');
  const next = made.ready({ 'code.js': '3\n' });
  made.judge(next, [MAJOR, MINOR]);
  await held(made, 'serious-findings');
  made.judge(made.head, [MAJOR, MINOR]);
  gitIn(made.path, ['reset', '-q', '--hard', made.head]);
  made.check(made.head);
  ok(await made.integrate());
  assert.equal(last(made).evidence.review.gate, 'G1');
});

test('D4: asked again, the question takes the former yes back, until it is answered with that option again', async (t) => {
  const made = serious(t);
  choose(made, 1);
  const open = toDeliver(made, { again: 'the findings are worse than said' });
  await held(made, 'serious-findings');
  receive(made.registry, RUN, reply(open, 1));
  assert.equal(await held(made, 'serious-findings'), 'the answer to G2 is not judged yet: run this again, and if nothing \
changes, end your turn: jorch tells you what it gives');
  answer(made.registry, RUN, reply(open, 1));
  ok(await made.integrate());
  assert.equal(last(made).evidence.review.gate, 'G2');
});

test('D4: the yes taken back during the tests of the merge: nothing lands; given again, the evidence names the last', async (t) => {
  const ways = {
    'another choice': [(made) => choose(made, 0, toDeliver(made, { again: 'again' }))],
    'a question that waits': [(made) => toDeliver(made, { again: 'again' })],
    'a yes not judged yet': [(made) => receive(made.registry, RUN, reply(toDeliver(made, { again: 'again' }), 1))],
    'a yes given again': [(made) => choose(made, 1, toDeliver(made, { again: 'again' })), 'G2'],
  };
  for (const [way, [act, gate]] of Object.entries(ways)) {
    await t.test(way, async (t) => {
      const made = setUp(t);
      const slow = slowTest(made);
      made.judge(made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text }), [MAJOR]);
      choose(made, 1);
      const merging = made.integrate();
      await slow.reached();
      act(made);
      slow.free();
      if (gate) {
        ok(await merging);
        assert.deepEqual([last(made).evidence.review.gate, made.merges()], [gate, 1]);
      } else {
        refused(await merging, 'serious-findings');
        assert.deepEqual([made.dev(), last(made).state], [made.base, 'refused']);
      }
    });
  }
});

test('D4: what gets no question: another about, not one option to deliver, a mark without a review, nothing serious', (t) => {
  const made = serious(t);
  const no = (code, words, more) => assert.throws(() => toDeliver(made, more), (error) => error.code === code && words.test(error.message));
  const marks = (...ranks) => ({ options: OPTIONS.map(({ deliver, ...option }, rank) => ({ ...option, deliver: ranks[rank] })) });
  const shape = /gives, with --review, S1 as about, and "deliver": true in one option only$/;
  no('bad-question', shape, { file: { about: 'hello' } });
  no('bad-question', shape, { file: marks() });
  no('bad-question', shape, { file: marks(true, true) });
  no('bad-question', shape, { file: marks(false, 'true') });
  no('bad-question', /marks an option to deliver, which counts only with --review <file>$/, { review: undefined });
  made.judge(made.head, [MINOR]);
  no('nothing-to-deliver', new RegExp(`holds no critical or major finding on ${made.head}: nothing is to be delivered$`));
  made.judge(made.head, [MINOR], '1 major');
  no('not-reviewed', /its verdict gives 1 major, and 0 lines begin with major/);
  made.judge(made.base, [MAJOR]);
  no('not-reviewed', new RegExp(`commit ${made.head}`));
  assert.deepEqual(gates(made), []);
});

test('D4: the command takes the review with the file of the question, and only with it', async (t) => {
  const made = serious(t);
  const path = join(made.root, 'choice.json');
  writeFileSync(path, JSON.stringify({ about: 'S1', subject: 'x', question: 'What now?', options: OPTIONS }));
  const gate = (...args) => made.jorch(['gate', 'ask', 'arbitration', ...args], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  const { stdout } = ok(await gate('--file', path, '--review', made.review));
  assert.match(JSON.parse(stdout).questions[0].question, /"Deliver as it is" lets commit/);
  assert.equal((await gate('--review', made.review)).code, 2);
});

// ---- A talk that lands ----

const TALK = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
const TALKER = caller(TALK);
const NOT_CODE = ['docs/**', 'art/**', '*.md'];
const DECIDED = ['Merge it (Recommended)', 'This commit, and no other, is merged into the trunk once green there.'];
const STAYS = 'Then dev stays on this machine: jorch does not push this repository. To have it do so: docs/getting-started.md, "The push of the trunk"';
const reads = (file, wanted) => "import assert from 'node:assert/strict';\nimport { existsSync, readFileSync } from 'node:fs';\n"
  + `import { test } from 'node:test';\ntest('guard', () => assert.ok(${wanted}, existsSync('${file}') ? readFileSync('${file}', 'utf8') : 'none'));\n`;
// Red once `code.js` says 3.
const GUARD = reads('code.js', "readFileSync('code.js', 'utf8') !== '3\\n'");

// The talk S2 beside the run S1 of the plan `hello`, its worktree from the trunk. What `notCode` holds needs no review and no test.
function talking(t, files = {}, config = {}) {
  const made = setUp(t, { 'jorch.json': project({ notCode: NOT_CODE, ...config }), ...files });
  const path = join(realpathSync(made.state), 'worktrees', 'S2');
  createWorktree(made.repo, { path, branch: 'S2', base: made.base });
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'CHAT', ?, 'talk', 'active', 1)", made.repo);
  made.fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S2', ?, 'S2', ?, 'owned')", path, made.base);
  const trial = join(made.root, 'trial.md');
  writeFileSync(trial, 'Open it.\n');
  const write = (changes) => {
    for (const [name, text] of Object.entries(changes)) {
      mkdirSync(dirname(join(path, name)), { recursive: true });
      if (text === null) rmSync(join(path, name));
      else writeFileSync(join(path, name), text);
    }
  };
  const commit = (changes) => {
    write(changes);
    gitIn(path, ['add', '-A']);
    gitIn(path, ['commit', '-q', '--allow-empty', '-m', 'work']);
    return commitOf(path, 'HEAD');
  };
  const asking = (...args) => made.jorch(['gate', 'ask', 'acceptance', '--file', trial, ...args], { env: TALK });
  const say = (result, rank = 0) => void answer(made.registry, TALKER, reply(JSON.parse(ok(result).stdout), rank));
  return {
    ...{ ...made, path, trial, write, commit, asking, say },
    ready(changes, ...judged) {
      const head = commit(changes);
      made.judge(head, ...judged);
      return head;
    },
    // Asked, and answered.
    async yes(...args) { say(await asking(...args)); },
    no: async (...args) => say(await asking(...args), 1),
    plain: (...args) => made.jorch(['integrate', ...args], { env: TALK }),
    reviewed: () => made.jorch(['integrate', '--review', made.review], { env: TALK }),
    accepts: () => made.registry.all("SELECT * FROM gate WHERE type = 'acceptance' ORDER BY id"),
  };
}
const asked = async (running) => JSON.parse(ok(await running).stdout).questions[0];
const WITH_TEST = { 'code.js': '2\n', 'test/new.test.mjs': GREEN };

test('D1: the question of a talk says the files, the review, the tests and whether the trunk leaves, then the text', async (t) => {
  const made = talking(t, { 'test/b.test.mjs': GREEN, 'test/a.test.mjs': GREEN });
  const head = made.ready({ ...WITH_TEST, 'art/legs.png': 'png\n', 'README.md': 'read\n' });
  const names = ['./test/b.test.mjs', 'test/a.test.mjs', 'test/b.test.mjs', 'test/new.test.mjs'].flatMap((name) => ['--test', name]);
  const { question, options, header } = await asked(made.asking('--review', made.review, ...names));
  assert.equal(question, `Merge the work of S2 into dev? Commit ${head.slice(0, 12)}. Nothing is merged yet.
Files: 4, of which code: code.js, test/new.test.mjs; others: README.md, art/legs.png.
Review: no critical or major finding, 1 minor.
Tests: test/a.test.mjs, test/b.test.mjs, test/new.test.mjs, named by S2.
${STAYS}

Open it.`);
  assert.deepEqual(options.map(({ label, description }) => [label, description]),
    [DECIDED, ['Not as it is', 'Nothing is merged. Say in this window what is missing.']]);
  const [gate] = made.accepts();
  assert.deepEqual([header, gate.target, gate.plan, gate.subject, JSON.parse(gate.options).map(([, act]) => act)],
    ['G1', 'S2', null, [head, 'test/a.test.mjs', 'test/b.test.mjs', 'test/new.test.mjs'].join('\n'), ['accept', null]]);
});

test('D1: the guide shows the question of a talk word for word, for its example', async (t) => {
  const made = talking(t, { 'test/greet.test.mjs': GREEN });
  const head = made.ready({ 'src/greet.mjs': 'x\n', 'test/greet.test.mjs': `${GREEN}\n`, 'README.md': 'x\n' });
  const { question } = await asked(made.asking('--review', made.review));
  const [known] = question.split('\n\n');
  const guide = readFileSync(new URL('../docs/getting-started.md', import.meta.url), 'utf8');
  const [, shown] = /^### Land what a talk has made$[^]*?^```\n([^]*?)\n```$/m.exec(guide);
  // The example is the talk S3 of the guide, on a commit of its own.
  assert.equal(shown, known.replace('of S2', 'of S3').replace(head.slice(0, 12), '73bf3aedd696'));
});

test('D1: without code there is no review and maybe no test; the suite and what the scanner excuses are named', async (t) => {
  const made = talking(t, {}, { notCode: [...NOT_CODE, '.gitleaksignore'], suite: ['npm', 'run', 'check'] });
  const head = made.commit({ 'art/legs.png': 'png\n', '.gitleaksignore': 'x\n' });
  const { question } = await asked(made.asking());
  assert.equal(question, `Merge the work of S2 into dev? Commit ${head.slice(0, 12)}. Nothing is merged yet.
Files: 2, no code: .gitleaksignore, art/legs.png.
Changes what the scanner excuses, in the commits of the branch: .gitleaksignore.
Review: none, since no code changes.
Tests: none, since no code changes.
The whole suite is played too: npm run check.
${STAYS}

Open it.`);
});

test('D1: code alone, with a test that the work only deletes: no test is listed, and code still needs its review', async (t) => {
  const made = talking(t, { 'test/gone.test.mjs': GREEN });
  made.ready({ 'test/gone.test.mjs': null }, []);
  const { question } = await asked(made.asking('--review', made.review));
  assert.match(question, /^Files: 1, of which code: test\/gone\.test\.mjs\.\nReview: no finding\.\nTests: none, since no test is changed or named\.$/m);
});

test('D1: ten names of each kind at most, then fewer as the limit asks, down to the counts, before the text is too long', (t) => {
  const made = talking(t);
  const names = (folder, ext) => Array.from({ length: 12 }, (_, i) => `${folder}/f${String(i + 10)}.${ext}`);
  const tests = names('test', 'test.mjs');
  const others = names('art', 'png');
  made.ready(Object.fromEntries([...tests.map((name) => [name, GREEN]), ...others.map((name) => [name, 'x\n'])]));
  const question = (limit) => {
    const [{ question }] = bare(made.registry, TALKER, 'acceptance', made.trial, { limit, review: made.review }).questions;
    return question;
  };
  const whole = question(100_000);
  const list = (files) => files.slice(0, 10).join(', ');
  assert.match(whole, new RegExp(`^Files: 24, of which code: ${list(tests)}, and 2 more; others: ${list(others)}, and 2 more\\.$`, 'm'));
  assert.match(whole, new RegExp(`^Tests: ${list(tests)}, and 2 more\\.$`, 'm'));
  // One name less at each step, down to none, and only then is the text of --file too long.
  const steps = [whole];
  while (!steps.at(-1).includes('12 not named')) steps.push(question(steps.at(-1).length - 1));
  assert.equal(steps.length, 11);
  const [, nine] = steps;
  assert.ok(nine.includes(`code: ${tests.slice(0, 9).join(', ')}, and 3 more; others: ${others.slice(0, 9).join(', ')}, and 3 more.`), nine);
  assert.equal(question(nine.length), nine); // the limit itself is within it
  assert.match(steps[9], /^Tests: test\/f10\.test\.mjs, and 11 more\.$/m);
  const counts = steps.at(-1);
  assert.match(counts, /^Files: 24, of which code: 12 not named; others: 12 not named\.\nReview: [^\n]*\nTests: 12 not named\.$/m);
  assert.throws(() => question(counts.length - 1), { code: 'question-too-long' });
});

test('D1: a critical finding delivered is said with its gate too', async (t) => {
  const made = talking(t);
  made.ready(WITH_TEST, ['critical code.js:1 - wrong'], '1 critical');
  const choice = join(made.root, 'choice.json');
  const option = (label, deliver) => ({ label, description: label, deliver });
  writeFileSync(choice, JSON.stringify({ about: 'S2', subject: 'deliver', question: 'What now?', options: [option('Correct'), option('Deliver', true)] }));
  made.say(await made.jorch(['gate', 'ask', 'arbitration', '--file', choice, '--review', made.review], { env: TALK }), 1);
  assert.match((await asked(made.asking('--review', made.review))).question, /^Review: 1 critical finding, delivered on G1\.$/m);
});

test('D1: a finding delivered is said with its gate; --review and --test are for a talk alone', async (t) => {
  const made = talking(t);
  const head = made.ready(WITH_TEST, ['major code.js:1 - wrong', 'minor code.js:1 - a name'], '1 major, 1 minor');
  refused(await made.asking('--review', made.review), 'serious-findings', /jorch gate ask arbitration --file <question> --review/);
  const choice = join(made.root, 'choice.json');
  const option = (label, deliver) => ({ label, description: label, deliver });
  writeFileSync(choice, JSON.stringify({ about: 'S2', subject: 'deliver', question: 'What now?', options: [option('Correct'), option('Deliver', true)] }));
  const asking = await made.jorch(['gate', 'ask', 'arbitration', '--file', choice, '--review', made.review], { env: TALK });
  made.say(asking, 1);
  const [told] = made.registry.all("SELECT recipient, text FROM notice WHERE kind = 'gate-decided'");
  assert.equal(told.recipient, 'S2');
  assert.match(told.text, /\nNext: ask the acceptance, the yes to the merge: jorch gate ask acceptance --file <text> --review <file>$/);
  assert.match((await asked(made.asking('--review', made.review))).question, /^Review: 1 major finding, 1 minor, delivered on G1\.$/m);
  assert.equal(head, commitOf(made.path, 'HEAD'));
});

test('D1: a run gives no file: --file, --review and --test are refused, though its question could be asked', async (t) => {
  const made = talking(t, { 'p.md': planText().replace('acceptance: no', 'acceptance: yes') });
  const path = join(made.path, '..', 'S1');
  writeFileSync(join(path, 'code.js'), '2\n');
  writeFileSync(join(path, 'test', 'new.test.mjs'), GREEN);
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'run']);
  made.check(commitOf(path, 'HEAD'));
  const run = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const asking = (...args) => made.jorch(['gate', 'ask', 'acceptance', ...args], { env: run });
  for (const more of [['--file', made.trial], ['--review', made.review], ['--test', 'test/old.test.mjs']]) refused(await asking(...more), 'not-a-talk');
  assert.deepEqual(made.accepts(), []);
  ok(await asking());
});

test('D2: all that can be seen before the question refuses it, and no gate is made', async (t) => {
  const planned = planText(['true']).replace('id: hello', 'id: other');
  const made = talking(t, { 'docs/kept.md': planned, 'test/guard.test.mjs': GUARD });
  const reset = () => {
    gitIn(made.path, ['reset', '-q', '--hard', made.base]);
    gitIn(made.path, ['clean', '-q', '-fdx']);
  };
  const no = async (code, words, ...args) => {
    refused(await made.asking(...args), code, words);
    assert.deepEqual(made.accepts(), [], code);
  };
  await no('not-a-run', /--words is for a run/, '--words', 'go');
  refused(await made.jorch(['gate', 'ask', 'acceptance'], { env: TALK }), 'no-text', /a talk asks with --file/);
  const judged = (changes) => {
    reset();
    made.ready(changes);
    return ['--review', made.review];
  };
  await no('nothing-to-merge', /holds no commit of S2/);
  made.commit({});
  await no('nothing-to-merge', /brings nothing/);
  let review = judged(WITH_TEST);
  made.write({ 'loose.txt': 'x\n' });
  await no('dirty-worktree', /loose\.txt/, ...review);
  reset();
  review = judged(WITH_TEST);
  made.git('checkout', '-q', 'dev');
  await no('trunk-checked-out', /./, ...review);
  made.git('checkout', '-q', '--detach');
  await no('not-reviewed', /code\.js, test\/new\.test\.mjs: give --review <file>/);
  made.judge(made.base);
  await no('not-reviewed', /of a review of that commit/, ...review);
  review = judged({ 'test/new.test.mjs': GREEN });
  await no('not-reviewed', /: give --review/); // a test is code
  await no('no-tests', /none named by --test, for code\.js\n/, ...judged({ 'code.js': '2\n' }));
  review = judged(WITH_TEST);
  for (const name of ['code.js', 'test/nope.test.mjs', 'test/*.test.mjs']) {
    await no('no-tests', /no test file of the merge, by test\.match/, ...review, '--test', name);
  }
  await no('no-tests', /control character/, ...review, '--test', 'test/a\nb.test.mjs');
  for (const file of ['CLAUDE.md', 'jorch.json', 'docs/.claude/x.md']) {
    await no('rules-file', /a talk never lands /, ...judged({ [file]: file === 'jorch.json' ? project({ notCode: ['**'] }) : 'x\n' }));
  }
  await no('plan-held', /is the plan hello, which is running/, ...judged({ 'p.md': 'x\n', 'test/new.test.mjs': GREEN }));
  const plans = {
    'docs/plans/new.md': planned.replace('status: ready', 'status: draft'),
    'docs/briefs/no-header.md': 'do it\n',
    'docs/kept.md': null, // taken out, a plan is changed too
  };
  for (const [file, text] of Object.entries(plans)) await no('plan-in-talk', new RegExp(`${file} is a plan or a brief`), ...judged({ [file]: text }));
  await no('plan-in-talk', /docs\/kept\.md/, ...judged({ 'docs/kept.md': 'a page now\n' }));
  made.fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  await no('reported', /the human has not written since/, ...judged(WITH_TEST));
  made.fixture("UPDATE session SET state = 'active' WHERE address = 'S2'");
  reset();
  made.commit({ 'code.js': '9\n', 'test/new.test.mjs': GREEN });
  const trunk = makeTrunk(made, { 'code.js': '8\n' });
  await no('merge-conflict', /code\.js/);
  made.git('update-ref', 'refs/heads/dev', `${trunk}^`);
  // What a later commit takes out again is not in the files of the merge.
  reset();
  made.commit({ 'CLAUDE.md': 'x\n', 'docs/plans/new.md': planned });
  made.commit({ 'CLAUDE.md': null, 'docs/plans/new.md': null, 'art/a.png': 'x\n' });
  // A page with an `id` or a `status` alone in its header is no plan.
  made.commit({ 'docs/page.md': '---\nstatus: done\n---\n\nid: none\n', 'docs/named.md': '---\nid: a-page\n---\n\nA page.\n' });
  ok(await made.asking());
  assert.equal(made.accepts().length, 1);
});

test('D3: without the yes nothing lands; with it that very commit does, on its tests, and the answer says where the trunk goes', async (t) => {
  const made = talking(t, { 'test/guard.test.mjs': GUARD });
  const head = made.ready(WITH_TEST);
  refused(await made.reviewed(), 'not-accepted', new RegExp(`commit ${head.slice(0, 12)} of S2: jorch gate ask acceptance`));
  refused(await made.plain(), 'not-accepted');
  await made.no('--review', made.review);
  refused(await made.reviewed(), 'not-accepted', /last question: G1, Not as it is/);
  const open = await made.asking('--review', made.review);
  refused(await made.reviewed(), 'not-accepted', /last question: G2, asked/);
  receive(made.registry, TALKER, reply(JSON.parse(ok(open).stdout), 0));
  refused(await made.reviewed(), 'not-accepted', /the answer to G2 is not judged yet/);
  assert.equal(made.dev(), made.base);
  await made.yes('--review', made.review, '--test', 'test/guard.test.mjs');
  refused(await made.plain(), 'not-reviewed');
  const result = ok(await made.reviewed());
  const { merge, evidence, run, session, expected } = last(made);
  assert.equal(result.stdout, `${head} is integrated: ${made.base}..${merge}
tests: 2 ran in 2 files: test/guard.test.mjs, test/new.test.mjs.
${STAYS}
`);
  assert.deepEqual([made.dev(), run, session, expected], [merge, null, 'S2', made.base]);
  assert.match(made.git('show', '-s', '--format=%B', merge), /^Merge session S2\n\nJorch-Session: S2/);
  assert.deepEqual(evidence, {
    review: { file: made.review, verdict: `Verdict: 1 findings, commit ${head}`, ...COUNTS },
    accepted: `G${made.accepts().at(-1).id}`,
    tests: { files: ['test/guard.test.mjs', 'test/new.test.mjs'], ran: 2 },
  });
  assert.equal(ok(await made.reviewed()).stdout, result.stdout);
  const left = made.registry.all("SELECT 1 FROM notice WHERE kind = 'gate-decided' AND handled = 0");
  assert.deepEqual([made.merges(), left], [1, []]);
});

test('D3: a picture lands on the yes alone, its evidence with no review and no test', async (t) => {
  const made = talking(t, {}, { prepare: ['false'] }); // nothing is played: nothing is prepared
  const head = made.commit({ 'art/legs.png': 'png\n' });
  await made.yes();
  const result = ok(await made.plain());
  const { merge, evidence } = last(made);
  assert.equal(result.stdout, `${head} is integrated: ${made.base}..${merge}
tests: none, since no test was selected.
${STAYS}
`);
  assert.deepEqual(evidence, { review: null, accepted: 'G1', tests: { files: [], ran: 0 } });
  assert.equal(made.git('show', 'dev:art/legs.png'), 'png');
});

test('D3: a run and a framing keep their --review; a talk needs no other', async (t) => {
  const made = talking(t);
  made.ready(WITH_TEST);
  for (const args of [['integrate'], ['integrate', '--review', '']]) {
    const result = await made.jorch(args, { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /^usage: jorch integrate --review <file>/);
  }
  assert.deepEqual(made.rows(), []);
  const framed = framing(t);
  framed.ready({ 'docs/a.md': 'a\n' });
  for (const args of [['integrate'], ['integrate', '--review', '']]) {
    const result = await framed.jorch(args, { env: { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' } });
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /^usage: jorch integrate --review <file>/);
  }
  assert.deepEqual(framed.rows(), []);
  for (const args of [['integrate', '--review', ''], ['gate', 'ask', 'acceptance', '--file', made.trial, '--review', '']]) {
    const result = await made.jorch(args, { env: TALK });
    assert.equal(result.code, 2, result.stderr);
  }
  assert.deepEqual([made.rows(), made.accepts()], [[], []]);
});

test('D3: a talk without the review of its code is refused before anything is prepared', async (t) => {
  const made = talking(t, {}, { prepare: ['false'] });
  made.ready(WITH_TEST);
  await made.yes('--review', made.review);
  refused(await made.plain(), 'not-reviewed');
  refused(await made.reviewed(), 'prepare-failed');
});

// Another talk, S3, on a branch from `base`.
function another(made, base) {
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'MORE', ?, 'talk', 'active', 1)", made.repo);
  const path = join(realpathSync(made.state), 'worktrees', 'S3');
  createWorktree(made.repo, { path, branch: 'S3', base });
  made.fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S3', ?, 'S3', ?, 'owned')", path, base);
  const env = { JORCH_SESSION: 'S3', JORCH_ATTEMPT: '1' };
  const asking = () => made.jorch(['gate', 'ask', 'acceptance', '--file', made.trial], { env });
  return { path, env, asking, say: async (result) => answer(made.registry, caller(env), reply(JSON.parse(ok(await result).stdout), 0)) };
}

test('D4: a yes is of the talk that asked it, and its question replaces no other one', async (t) => {
  const made = talking(t);
  const head = made.commit({ 'art/a.png': 'x\n' });
  const other = another(made, head);
  const choice = join(made.root, 'choice.json');
  const options = ['One', 'Two'].map((label) => ({ label, description: label }));
  writeFileSync(choice, JSON.stringify({ about: 'S2', subject: 'colour', question: 'Which?', options }));
  ok(await made.jorch(['gate', 'ask', 'arbitration', '--file', choice], { env: TALK }));
  ok(await made.asking('--test', 'test/old.test.mjs'));
  await other.say(other.asking()); // the same commit, that S3 has too
  refused(await made.plain(), 'not-accepted', /G2, asked/);
  await made.asking();
  assert.deepEqual(made.registry.all('SELECT session, type, state FROM gate ORDER BY id').map((gate) => Object.values(gate)),
    [['S2', 'arbitration', 'asked'], ['S2', 'acceptance', 'lapsed'], ['S3', 'acceptance', 'decided'], ['S2', 'acceptance', 'asked']]);
  const told = made.registry.all("SELECT recipient FROM notice WHERE kind = 'gate-decided' AND handled = 0");
  assert.deepEqual(told.map(({ recipient }) => recipient), ['S3']);
  // A new question makes the former answer moot: its notice says nothing more.
  made.say(await made.asking(), 1);
  const own = () => made.registry.all("SELECT 1 FROM notice WHERE kind = 'gate-decided' AND handled = 0 AND recipient = 'S2'").length;
  assert.equal(own(), 1);
  ok(await made.asking());
  assert.equal(own(), 0);
});

test('D3: only what the talk has itself landed is played again for it', async (t) => {
  const made = talking(t);
  const trunk = makeTrunk(made, { 'test/theirs.test.mjs': GREEN });
  gitIn(made.path, ['reset', '-q', '--hard', trunk]);
  made.fixture("UPDATE worktree SET base = ? WHERE session = 'S2'", trunk); // nothing has landed since
  const sql = `INSERT INTO integration (session, state, head, expected, "merge") VALUES (?, ?, ?, ?, ?)`;
  made.fixture(sql, 'S1', 'integrated', trunk, made.base, trunk);
  made.fixture(sql, 'S2', 'refused', trunk, made.base, trunk);
  made.ready({ 'code.js': '2\n', 'test/new.test.mjs': GREEN });
  await made.yes('--review', made.review);
  ok(await made.reviewed());
  assert.deepEqual(last(made).evidence.tests.files, ['test/new.test.mjs']);
});

test('D3: the merge of a talk plays texts when no code changes and there is no suite', async (t) => {
  const texts = ['sh', '-c', '! grep -qs RED docs/a.md'];
  const red = talking(t, {}, { texts });
  red.commit({ 'docs/a.md': 'RED\n' });
  await red.yes();
  refused(await red.plain(), 'texts-red', /green on the trunk/);
  assert.equal(red.dev(), red.base);
  // Code, or a suite, judges the merge instead.
  for (const [config, changes] of [[{ texts }, { ...WITH_TEST, 'docs/a.md': 'RED\n' }], [{ texts, suite: ['true'] }, { 'docs/a.md': 'RED\n' }]]) {
    const made = talking(t, {}, config);
    made.ready(changes);
    await made.yes('--review', made.review);
    ok(await made.reviewed());
    assert.equal(made.merges(), 1);
  }
});

test('D3: the tests of the earlier landings of a talk are played again, however old, and never stand for a new test', async (t) => {
  for (const way of ['changed', 'named']) {
    await t.test(way, async (t) => {
      const made = talking(t, way === 'named' ? { 'test/guard.test.mjs': GUARD } : {});
      made.ready({ 'code.js': '2\n', ...(way === 'named' ? {} : { 'test/guard.test.mjs': GUARD }) });
      await made.yes('--review', made.review, ...(way === 'named' ? ['--test', 'test/guard.test.mjs'] : []));
      ok(await made.reviewed());
      const first = made.dev();
      made.fixture("UPDATE worktree SET base = ? WHERE session = 'S2'", first); // as after a closure that removed the branch
      made.ready({ 'code.js': '3\n' });
      refused(await made.asking('--review', made.review), 'no-tests');
      made.ready({ 'test/other.test.mjs': GREEN });
      await made.yes('--review', made.review);
      refused(await made.reviewed(), 'tests-red', /guard/);
      assert.equal(made.dev(), first);
    });
  }
});

test('D3: with a suite, the tests of others and of earlier landings are played by it alone', async (t) => {
  const made = talking(t, {}, { suite: ['sh', '-c', 'true'] });
  made.ready({ 'code.js': '2\n', 'test/guard.test.mjs': GUARD });
  await made.yes('--review', made.review);
  ok(await made.reviewed());
  makeTrunk(made, { 'test/theirs.test.mjs': GREEN });
  made.ready({ 'code.js': '4\n', 'test/other.test.mjs': GREEN });
  await made.yes('--review', made.review);
  ok(await made.reviewed());
  assert.deepEqual(last(made).evidence.tests, { files: ['test/other.test.mjs'], ran: 1, suite: true });
  made.commit({ 'art/a.png': 'x\n' });
  await made.yes();
  assert.equal(ok(await made.plain()).stdout.split('\n')[1],
    'tests: none played apart, since no test of the work was selected. The whole suite was played on the merge.');
});

test('D3: what others have landed since the worktree was made is tested with the merge of a talk', async (t) => {
  const made = talking(t);
  makeTrunk(made, { 'test/theirs.test.mjs': GUARD });
  made.ready({ 'code.js': '3\n', 'test/other.test.mjs': GREEN });
  await made.yes('--review', made.review);
  refused(await made.reviewed(), 'tests-red', /guard/);
});

test('D3: the tests that a landed talk has named count for every later merge of others', async (t) => {
  const pair = reads('other.js', "!(existsSync('other.js') && readFileSync('code.js', 'utf8') === '2\\n')");
  const made = talking(t, { 'test/pair.test.mjs': pair });
  made.ready({ 'code.js': '2\n' });
  await made.yes('--review', made.review, '--test', 'test/pair.test.mjs');
  ok(await made.reviewed());
  const landed = made.dev();
  // The run, whose worktree is older.
  writeFileSync(join(made.path, '..', 'S1', 'other.js'), 'x\n');
  writeFileSync(join(made.path, '..', 'S1', 'test', 'run.test.mjs'), GREEN);
  gitIn(join(made.path, '..', 'S1'), ['add', '-A']);
  gitIn(join(made.path, '..', 'S1'), ['commit', '-q', '-m', 'run']);
  const head = commitOf(join(made.path, '..', 'S1'), 'HEAD');
  made.check(head);
  made.judge(head);
  refused(await made.integrate(), 'tests-red', /guard/);
  assert.equal(made.dev(), landed);
});

test('D3: the merge of a talk waits for its turn among the heavy works', async (t) => {
  const made = talking(t);
  const slow = slowTest(made);
  made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
  await made.yes('--review', made.review);
  const run = gitIn(join(made.path, '..', 'S1'), ['rev-parse', 'HEAD']);
  made.fixture("UPDATE task SET state = 'done', checked_commit = ?", run);
  const first = made.reviewed();
  await slow.reached();
  const { path, env, asking, say } = another(made, made.base);
  mkdirSync(join(path, 'art'));
  writeFileSync(join(path, 'art', 'a.png'), 'x\n');
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'work']);
  await say(asking());
  const second = made.jorch(['integrate'], { env });
  await until('the second merge in the queue', () => heavy(made.state).length === 2);
  assert.deepEqual(heavy(made.state).map(({ session, at }) => [session, at !== null]), [['S2', true], ['S3', false]]);
  slow.free();
  ok(await first);
  ok(await second);
  assert.equal(made.merges(), 2);
});

test('D3: what changes during the tests of a talk is judged again when it lands', async (t) => {
  const ways = {
    'a no': ['not-accepted', /Not as it is/, (made) => made.no('--review', made.review)],
    'a yes to other tests': ['not-accepted', /G2 names other tests than those played: jorch integrate again/,
      (made) => made.yes('--review', made.review, '--test', 'test/old.test.mjs')],
    'a report': ['reported', /./, (made) => made.fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'")],
    'a plan of that file': ['plan-held', /code\.js is the plan late/, (made) =>
      made.fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'late', 'code.js', 'queued')", made.repo)],
  };
  for (const [way, [code, words, act]] of Object.entries(ways)) {
    await t.test(way, async (t) => {
      const made = talking(t);
      const slow = slowTest(made);
      made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
      await made.yes('--review', made.review);
      const merging = made.reviewed();
      await slow.reached();
      await act(made);
      slow.free();
      refused(await merging, code, words);
      assert.equal(made.dev(), made.base);
    });
  }
  await t.test('the same yes, given again', async (t) => {
    const made = talking(t);
    const slow = slowTest(made);
    made.ready({ 'code.js': '2\n', 'test/slow.test.mjs': slow.text });
    await made.yes('--review', made.review);
    const merging = made.reviewed();
    await slow.reached();
    await made.yes('--review', made.review);
    slow.free();
    ok(await merging);
    assert.deepEqual([last(made).evidence.accepted, made.merges()], ['G2', 1]);
  });
});

test('D3: files not committed refuse the merge of a talk, as for a run', async (t) => {
  const made = talking(t);
  made.commit({ 'art/a.png': 'x\n' });
  await made.yes();
  made.write({ 'loose.txt': 'x\n' });
  refused(await made.plain(), 'dirty-worktree', /loose\.txt/);
  assert.equal(made.dev(), made.base);
});

test('D3: a secret in a commit of a talk refuses its merge, as for a run', async (t) => {
  const made = pushing(t, talking(t));
  const text = planted();
  const head = made.ready({ ...CODE, 'token.txt': `key ${text}\n` });
  await made.yes('--review', made.review);
  const merging = made.jorch(['integrate', '--review', made.review], { env: { ...TALK, ...made.scanner.env } });
  await secret(made, merging, text, [`${head}:token.txt:1`]);
});

test('D3: an instruction that blocks integration holds the merge of a talk, as for a run', async (t) => {
  const made = talking(t);
  made.commit({ 'art/a.png': 'x\n' });
  await made.yes();
  made.fixture("INSERT INTO instruction (words, scope, blocks, gate, session) VALUES ('nothing lands', 'all', 'integration', 1, 'S2')");
  refused(await made.plain(), 'instructed', /nothing lands/);
  assert.deepEqual([made.dev(), made.rows()], [made.base, []]);
});

test('D3: the lines of others that the merge of a talk takes out are in its evidence, and its report warns of them', async (t) => {
  const made = talking(t, { 'shop.js': SHOP });
  makeTrunk(made, { 'shop.js': `${SHOP}export const stock = 1;\n` });
  gitIn(made.path, ['merge', '-q', 'dev']);
  const head = made.ready({ 'shop.js': `${SHOP}export const price = 1;\n`, 'test/new.test.mjs': GREEN });
  await made.yes('--review', made.review);
  ok(await made.reviewed());
  assert.deepEqual(undone(made), ['shop.js']);
  made.fixture("UPDATE integration SET evidence = json_remove(evidence, '$.review.minor')"); // as an older version left it
  const file = join(made.root, 'report.md');
  const lines = ['Verdict: done', 'Integration: n/a', 'SHA: n/a', 'Open points: none', 'Detail: d', 'Frictions: none', 'Review: n/a', 'Tests: n/a'];
  writeFileSync(file, `${lines.join('\n')}\n`);
  ok(await made.jorch(['report', file], { env: TALK }));
  const { anomalies } = made.registry.get("SELECT anomalies FROM report WHERE session = 'S2'");
  assert.deepEqual(JSON.parse(anomalies), [`review: Verdict: 1 findings, commit ${head}`, 'work of others taken out: shop.js']);
});

test('D4: a yes holds for one commit, the last question about it counts, and other tests make another question', async (t) => {
  const made = talking(t);
  const head = made.commit({ 'art/a.png': 'x\n' });
  await made.yes();
  made.commit({ 'art/b.png': 'x\n' });
  refused(await made.plain(), 'not-accepted', /has not said yes to merge commit [0-9a-f]{12} of S2: /);
  gitIn(made.path, ['reset', '-q', '--hard', head]);
  await made.no();
  refused(await made.plain(), 'not-accepted', /G2, Not as it is/);
  await made.yes();
  const open = await made.asking('--test', 'test/old.test.mjs');
  assert.deepEqual(made.accepts().map(({ state }) => state), ['decided', 'decided', 'decided', 'asked']);
  refused(await made.plain(), 'not-accepted', /G4, asked/);
  await made.asking();
  assert.deepEqual(made.accepts().map(({ state }) => state).slice(3), ['lapsed', 'asked']);
  made.say(await made.asking()); // the same one, not a new one
  assert.deepEqual([made.accepts().length, ok(open).code], [5, 0]);
  made.fixture("UPDATE gate SET executed = 1 WHERE type = 'acceptance'"); // what a reopening does
  refused(await made.plain(), 'not-accepted');
  await made.yes();
  ok(await made.plain());
  assert.equal(made.merges(), 1);
  refused(await made.asking(), 'already-merged');
  // It goes on, and lands again.
  made.commit({ 'art/c.png': 'x\n' });
  refused(await made.plain(), 'not-accepted');
  await made.yes();
  ok(await made.plain());
  assert.equal(made.merges(), 2);
});

test('D5: the report of a talk whose merges needed no review is no anomaly; a finding still is one', async (t) => {
  const made = talking(t);
  made.commit({ 'art/a.png': 'x\n' });
  await made.yes();
  ok(await made.plain());
  const file = join(made.root, 'report.md');
  const lines = ['Verdict: done', 'Integration: n/a', 'SHA: n/a', 'Open points: none', 'Detail: d', 'Frictions: none', 'Review: n/a', 'Tests: n/a'];
  writeFileSync(file, `${lines.join('\n')}\n`);
  const filed = () => made.registry.get("SELECT precheck, anomalies FROM report WHERE session = 'S2' AND stale = 0");
  ok(await made.jorch(['report', file], { env: TALK }));
  assert.deepEqual({ ...filed() }, { precheck: 'OK', anomalies: '[]' });
  made.fixture("UPDATE session SET state = 'active' WHERE address = 'S2'");
  made.fixture('UPDATE report SET stale = 1');
  const head = made.ready(WITH_TEST);
  await made.yes('--review', made.review);
  ok(await made.reviewed());
  made.fixture("UPDATE integration SET evidence = json_remove(evidence, '$.review.minor')"); // as an older version left it
  ok(await made.jorch(['report', file], { env: TALK }));
  assert.deepEqual(JSON.parse(filed().anomalies), [`review: Verdict: 1 findings, commit ${head}`]);
});
