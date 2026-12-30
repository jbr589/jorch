import { PROJECT, breakSubmodule, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { CHECK_DELAY, VERSION, git } from '../src/config.mjs';
import { answer } from './helpers/answer.mjs';
import { ends, ok, planText, refused, until } from './helpers/e2e.mjs';
import { heavy } from './helpers/heavy.mjs';
import { createWorktree } from '../src/git.mjs';
import { identity, takeRights } from '../src/hold.mjs';
import { redOutput } from '../src/task.mjs';

const HURRY = new URL('./helpers/hurry.mjs', import.meta.url).href;
const SCOPE = ['src/**', 'test/**', 'hello', 'bin', 'jorch.json'];
const plan = (criterion) => planText('hello', { scope: SCOPE, criterion });

// `S1` runs the plan `hello` in its worktree, without a harness: only the commands count here. The default criterion writes a
// line in `log` outside the repository, waits while `hold` exists there, and is green when `hello` holds `good`.
function setUp(t, { criterion, prepare } = {}) {
  const made = makeRepo(t);
  const file = (name) => join(made.root, name);
  const script = 'echo judged >> "$1/log"; while [ -e "$1/hold" ]; do sleep 0.02; done; cat hello; grep -q good hello';
  const rooted = criterion?.map((word) => (word === '__root__' ? made.root : word));
  const files = { 'p.md': plan(rooted ?? ['sh', '-c', script, 'sh', made.root]) };
  // The work of these tests has no test of its own.
  const notCode = [...PROJECT.notCode, 'hello', 'bin', 'private.txt', '.gitleaksignore'];
  files['jorch.json'] = JSON.stringify({ ...PROJECT, notCode, ...(prepare && { prepare: prepare(made.root) }) });
  const base = made.commit(files);
  const revision = made.git('rev-parse', 'dev:p.md');
  const registry = made.registry();
  const path = join(realpathSync(made.state), 'S1');
  createWorktree(made.repo, { path, branch: 'S1', base });
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'running')", made.repo, revision);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process)
    VALUES ('S1', 'HELLO', ?, 'run', 'active', 1, ?)`;
  fixture(session, made.repo, identity());
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S1', ?, ?)", revision, VERSION);
  fixture("INSERT INTO worktree VALUES ('S1', ?, 'S1', ?, 'owned')", path, base);
  fixture('INSERT INTO task (run) VALUES (1)');
  const work = (...args) => git(path, args);
  return {
    ...{ ...made, file, base, path, registry, fixture, work },
    task(attempt, ...args) {
      return made.jorch(['task', ...args], { cwd: path, env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(attempt) } });
    },
    // `jorch task check` whose long delays pass quickly; `delays` are those it has asked for, in ms.
    hurriedCheck() {
      const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', NODE_OPTIONS: `--import=${HURRY}`, DELAYS: file('delays') };
      return ends(made.jorch(['task', 'check'], { cwd: path, env }), 'the end of the check', 20);
    },
    delays: () => readFileSync(file('delays'), 'utf8').trim().split('\n').map(Number),
    commitWork(changes) {
      for (const [name, text] of Object.entries(changes)) {
        mkdirSync(dirname(join(path, name)), { recursive: true });
        writeFileSync(join(path, name), text);
      }
      work('add', '-A');
      work('commit', '-q', '-m', 'work');
      return work('rev-parse', 'HEAD');
    },
    row: () => ({ ...registry.get('SELECT state, failures, checked_commit AS checked, holder FROM task') }),
    results: () => JSON.parse(registry.get('SELECT results FROM task').results),
    judged: () => (existsSync(file('log')) ? readFileSync(file('log'), 'utf8').split('\n').length - 1 : 0),
    gates: () => registry.all("SELECT id, state FROM gate WHERE type = 'arbitration'").map((row) => ({ ...row })),
  };
}

// The line of a red of `commit` that gives the file of its whole output.
const whole = (commit) => `Whole output: .*/out/S1/check-${commit.slice(0, 12)}\\.log`;
const says = (result, pattern) => {
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, pattern);
  return result.stdout;
};
const question = (text) => JSON.parse(text.slice(text.indexOf('\n{\n')));
const alive = { holder: null };

test('green: done on this commit; a review fix moves it only when it is green, and never uses the retry', async (t) => {
  const { task, commitWork, row, results, judged, work } = setUp(t);
  says(await task(1, 'start'), /^The task is running/);
  const first = commitWork({ hello: 'good' });
  says(await task(1, 'check'), new RegExp(`^green: ${first}\nThe task is done\\.`));
  assert.deepEqual(row(), { state: 'done', failures: 0, checked: first, ...alive });
  refused(await task(1, 'start'), 'task-started');
  refused(await task(1, 'failed', 'no'), 'task-not-running');

  for (const text of ['bad', 'worse', 'worst']) {
    const red = commitWork({ hello: text });
    says(await task(1, 'check'), new RegExp(`^red: ${red}: the criterion ended with 1\n${text}\n${whole(red)}\nThe task stays done on ${first}`));
    assert.deepEqual(row(), { state: 'done', failures: 0, checked: first, ...alive });
  }
  const fixed = commitWork({ hello: 'good again' });
  says(await task(1, 'check'), /^green: /);
  assert.equal(row().checked, fixed);
  // The fix is dropped: the known answer of the first commit is the evidence again.
  work('reset', '-q', '--hard', first);
  says(await task(1, 'check'), new RegExp(`^green: ${first}\nThe task is done`));
  assert.equal(row().checked, first);
  assert.equal(judged(), 5);
  assert.equal(Object.keys(results()).length, 5);
});

test('E5: a file outside the scope is named, though a later commit removes it, and so is one that changes what the scanner excuses', async (t) => {
  const { task, commit, commitWork, work } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'good', 'private.txt': 'mine\n' });
  work('rm', '-q', 'private.txt');
  const removed = commitWork({});
  const next = 'The task is done\\. Next: a fresh review';
  const named = (what) => new RegExp(`^green: \\w+\nwarning, in the commits of the branch: ${what}\n${next}`);
  says(await task(1, 'check'), named('outside the scope: private\\.txt'));
  says(await task(1, 'check'), new RegExp(`^green: ${removed}\nwarning, `)); // a known answer says it again
  commitWork({ '.gitleaksignore': '# none\n' });
  says(await task(1, 'check'), named('outside the scope: \\.gitleaksignore, private\\.txt; what the scanner excuses: \\.gitleaksignore'));
  // What the branch takes from the trunk is not its own, and a branch rewritten has nothing to say.
  commit({ 'theirs.txt': 'x\n' });
  work('reset', '-q', '--hard', 'dev');
  commitWork({ hello: 'good' });
  says(await task(1, 'check'), new RegExp(`^green: \\w+\n${next}`));
});

test('E5: of a merge, of two parents or of three, the files that it brings itself are named, and no file of a parent', async (t) => {
  const { task, commit, commitWork, work, base } = setUp(t);
  await task(1, 'start');
  commit({ 'theirs.txt': 'x\n' });
  work('checkout', '-q', '-b', 'side', base);
  commitWork({ bin: 'side\n' });
  work('checkout', '-q', 'S1');
  const mine = commitWork({ hello: 'good' });
  for (const [others, parents] of [[['dev'], 2], [['dev', 'side'], 3]]) {
    work('reset', '-q', '--hard', mine);
    work('merge', '-q', '--no-commit', '--no-ff', ...others);
    const merge = commitWork({ 'private.txt': 'mine\n' });
    assert.equal(work('show', '-s', '--format=%P', merge).split(' ').length, parents);
    says(await task(1, 'check'), /^green: \w+\nwarning, in the commits of the branch: outside the scope: private\.txt\nThe task is done/);
  }
});

test('red then green: one retry, and a commit judged once, after a resume too', async (t) => {
  const { task, commitWork, row, judged, fixture } = setUp(t);
  await task(1, 'start');
  const red = commitWork({ hello: 'bad' });
  const said = says(await task(1, 'check'), new RegExp(`^red: ${red}: .*\nbad\n${whole(red)}\nFirst failure\\. Next: jorch task start`));
  assert.equal(says(await task(1, 'check'), /^red/), said);
  fixture('UPDATE session SET attempt = 2');
  assert.equal(says(await task(2, 'check'), /^red/), said);
  says(await task(2, 'start'), /running/);
  says(await task(2, 'check'), /^red: [^]*\nAlready counted/);
  assert.deepEqual(row(), { state: 'running', failures: 1, checked: null, ...alive });
  assert.equal(judged(), 1);
  const green = commitWork({ hello: 'good' });
  says(await task(2, 'check'), /^green/);
  assert.deepEqual(row(), { state: 'done', failures: 1, checked: green, ...alive });
});

test('red twice: the command prints the question of the arbitration gate, and asks it only once', async (t) => {
  const { task, commitWork, row, registry, fixture, gates } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'bad' });
  await task(1, 'check');
  // A fix committed before the retry was started is judged like any other, once it is started.
  commitWork({ hello: 'worse' });
  refused(await task(1, 'check'), 'task-not-running');
  await task(1, 'start');
  const asked = question(says(await task(1, 'check'), /^red: [^]*\nSecond failure\. Next: ask the human/));
  assert.equal(asked.questions[0].header, 'G1');
  assert.deepEqual(row(), { state: 'failed', failures: 2, checked: null, ...alive });
  refused(await task(1, 'start'), 'failed-twice');
  assert.deepEqual(question(says(await task(1, 'check'), /^red/)), asked);
  const answers = { [asked.questions[0].question]: asked.questions[0].options[0].label };
  answer(registry, { session: 'S1', attempt: 1 }, { tool_input: asked, tool_response: { answers, annotations: {} }, tool_use_id: 'u1' });
  says(await task(1, 'check'), /^red: [^]*\nSecond failure, and the human has decided: Rewrite the plan/);
  assert.deepEqual(gates(), [{ id: 1, state: 'decided' }]);
  // Taken back by a new go, or carried out: the question stands again, or nobody would ever answer it.
  fixture('UPDATE gate SET executed = 1');
  assert.equal(question(says(await task(1, 'check'), /^red/)).questions[0].header, 'G2');
});

test('two declared stops without a commit: arbitration; a commit that was not checked cannot be given up', async (t) => {
  const { task, commitWork, row, work, base, registry } = setUp(t);
  await task(1, 'start');
  refused(await task(1, 'check'), 'no-commit');
  const head = commitWork({ hello: 'good' });
  refused(await task(1, 'failed', 'it', 'is', 'hard'), 'unchecked-commit');
  assert.equal(row().failures, 0);
  work('reset', '-q', '--hard', base);
  refused(await task(1, 'check'), 'no-commit');
  says(await task(1, 'failed', 'it', 'is', 'hard'), /^First failure/);
  assert.equal(registry.get("SELECT detail FROM event WHERE act = 'task-failed'").detail, '{"reason":"it is hard"}');
  refused(await task(1, 'failed', 'again'), 'task-not-running');
  await task(1, 'start');
  assert.equal(question(says(await task(1, 'failed', 'again'), /^Second failure/)).questions[0].header, 'G1');
  assert.deepEqual(row(), { state: 'failed', failures: 2, checked: null, ...alive });
  work('reset', '-q', '--hard', head);
  refused(await task(1, 'check'), 'task-not-running');
});

test('a red commit, then a stop without another one: the second failure', async (t) => {
  const { task, commitWork, row } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'bad' });
  await task(1, 'check');
  await task(1, 'start');
  says(await task(1, 'failed', 'no idea'), /^Second failure/);
  assert.equal(row().failures, 2);
});

test('a branch that rewrites its own criterion and its own preparation is judged by the authorized ones', async (t) => {
  const prepare = () => ['sh', '-c', 'echo base > prepared'];
  const { task, commit, commitWork, row } = setUp(t, { criterion: ['grep', '-q', 'base', 'prepared'], prepare });
  await task(1, 'start');
  const jorch = (command) => JSON.stringify({ ...PROJECT, prepare: ['sh', '-c', command] });
  // The trunk moves on too: what prepares is the commit the worktree started from.
  commit({ 'jorch.json': jorch('exit 7') });
  commitWork({ 'p.md': plan(['false']), 'jorch.json': jorch('exit 8'), hello: 'x' });
  says(await task(1, 'check'), /^green/);
  assert.equal(row().state, 'done');
  commitWork({ 'p.md': plan(['true']), 'jorch.json': jorch('true'), hello: 'y' });
  says(await task(1, 'check'), /^green/);
});

test('a branch whose own criterion is always green is red by the authorized one', async (t) => {
  const { task, commitWork } = setUp(t);
  await task(1, 'start');
  commitWork({ 'p.md': plan(['true']), hello: 'bad' });
  says(await task(1, 'check'), /^red/);
});

test('two checks of a red commit at the same time: one is refused, one failure', async (t) => {
  const { task, commitWork, row, judged, file } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'bad' });
  writeFileSync(file('hold'), '');
  const both = [task(1, 'check'), task(1, 'check')];
  refused(await Promise.race(both), 'in-progress');
  refused(await task(1, 'failed', 'no'), 'in-progress');
  await until('the criterion', () => judged() === 1);
  rmSync(file('hold'));
  const codes = (await Promise.all(both)).map(({ code }) => code);
  assert.deepEqual(codes.sort(), [0, 3]);
  assert.deepEqual(row(), { state: 'failed', failures: 1, checked: null, ...alive });
  assert.equal(judged(), 1);
});

test('a check past its deadline: whoever takes over counts, the late result does not', async (t) => {
  const { task, commitWork, row, judged, file, fixture, work, base, state } = setUp(t);
  // The reservation, and the place among the heavy works.
  const pass = () => [fixture('UPDATE task SET deadline = 0'), heavy(state, 'UPDATE work SET deadline = 0')];
  await task(1, 'start');
  commitWork({ hello: 'bad' });
  writeFileSync(file('hold'), '');
  const late = task(1, 'check');
  await until('the first criterion', () => judged() === 1);
  pass();
  const second = task(1, 'check');
  await until('the second criterion', () => judged() === 2);
  rmSync(file('hold'));
  says(await second, /^red: [^]*\nFirst failure/);
  refused(await late, 'reservation-lost');
  assert.equal(row().failures, 1);

  // The same with a stop declared meanwhile.
  await task(1, 'start');
  commitWork({ hello: 'good' });
  writeFileSync(file('hold'), '');
  const later = task(1, 'check');
  await until('the third criterion', () => judged() === 3);
  pass();
  work('reset', '-q', '--hard', base);
  says(await task(1, 'failed', 'dropped'), /^Second failure/);
  rmSync(file('hold'));
  refused(await later, 'reservation-lost');
  assert.deepEqual(row(), { state: 'failed', failures: 2, checked: null, ...alive });
});

test('the result of an old attempt is refused, and the new one checks again', async (t) => {
  const { task, commitWork, row, results, judged, file, registry } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'good' });
  writeFileSync(file('hold'), '');
  const old = task(1, 'check');
  await until('the criterion', () => judged() === 1);
  seed(registry, (tx) => void takeRights(tx, 'S1'));
  rmSync(file('hold'));
  refused(await old, 'old-attempt');
  assert.deepEqual(results(), {});
  assert.equal(row().state, 'running');
  for (const words of [['start'], ['check'], ['failed', 'no']]) refused(await task(1, ...words), 'old-attempt');
  says(await task(2, 'check'), /^green/);
});

test('a check killed in the middle counts nothing: the commit must be checked again', async (t) => {
  const { task, commitWork, row, judged, file } = setUp(t);
  await task(1, 'start');
  commitWork({ hello: 'good' });
  writeFileSync(file('hold'), '');
  const killed = task(1, 'check');
  await until('the criterion', () => judged() === 1);
  killed.child.kill('SIGKILL');
  rmSync(file('hold'));
  await killed;
  assert.ok(row().holder);
  refused(await task(1, 'failed', 'interrupted'), 'unchecked-commit');
  says(await task(1, 'check'), /^green/);
  assert.deepEqual([row().failures, row().holder], [0, null]);
});

test('a preparation that fails, then passes: no failure is counted', async (t) => {
  const { task, commitWork, row, results, judged, file, registry } = setUp(t, { prepare: (root) => ['test', '-e', join(root, 'ready')] });
  await task(1, 'start');
  commitWork({ hello: 'good' });
  refused(await task(1, 'check'), 'prepare-failed');
  assert.deepEqual(row(), { state: 'running', failures: 0, checked: null, ...alive });
  assert.deepEqual([results(), judged()], [{}, 0]);
  const { detail } = registry.get("SELECT detail FROM event WHERE act = 'task-checked'");
  assert.match(JSON.parse(detail).error, /^test -e .*ready at /, 'the trace keeps the reason');
  writeFileSync(file('ready'), '');
  says(await task(1, 'check'), /^green/);
});

test('a criterion that cannot start is a failure with its reason', async (t) => {
  const { task, commitWork, row } = setUp(t, { criterion: ['no-such-command'] });
  await task(1, 'start');
  commitWork({ hello: 'good' });
  says(await task(1, 'check'), /^red: [0-9a-f]+: the criterion ended with no start\nError output:\nspawn no-such-command ENOENT\nWhole output: .*\nFirst failure/);
  assert.equal(row().failures, 1);
});

test('a commit that makes the criterion impossible to start is a failure as well', async (t) => {
  const { task, commitWork, row } = setUp(t, { criterion: ['./bin/check'] });
  await task(1, 'start');
  commitWork({ bin: 'a file' });
  says(await task(1, 'check'), /^red: [0-9a-f]+: the criterion ended with no start\nError output:\n.*ENOTDIR\nWhole output: .*\nFirst failure/);
  assert.equal(row().failures, 1);
});

test('without a go no try starts, but a commit is judged and a stop is declared', async (t) => {
  const { task, commitWork, fixture } = setUp(t);
  const go = (state) => fixture('UPDATE plan SET state = ?', state);
  go('no go');
  refused(await task(1, 'start'), 'no-go');
  go('running');
  await task(1, 'start');
  go('no go');
  commitWork({ hello: 'bad' });
  says(await task(1, 'check'), /^red: [^]*First failure/);
  refused(await task(1, 'start'), 'no-go');
  go('running');
  await task(1, 'start');
  go('no go');
  says(await task(1, 'failed', 'no go'), /^Second failure/);
});

test('refused without any effect: not started, not clean, not its worktree, not a run', async (t) => {
  const { task, commitWork, jorch, work, path, row, judged, fixture } = setUp(t);
  const before = row();
  refused(await task(1, 'check'), 'task-not-running');
  refused(await task(1, 'failed', 'no'), 'task-not-running');
  assert.deepEqual(row(), before);
  await task(1, 'start');
  refused(await task(1, 'start'), 'task-started');
  commitWork({ hello: 'good' });
  writeFileSync(join(path, 'new'), '');
  refused(await task(1, 'check'), 'dirty-worktree');
  rmSync(join(path, 'new'));
  work('checkout', '-q', '-b', 'other');
  for (const words of [['start'], ['check'], ['failed', 'no']]) refused(await task(1, ...words), 'not-owned');
  work('checkout', '-q', 'S1');
  refused(await jorch(['task', 'check']), 'no-session');
  for (const words of [[], ['stop'], ['failed'], ['failed', ' '], ['check', 'x']]) assert.equal((await task(1, ...words)).code, 2);
  assert.equal(judged(), 0);
  fixture("UPDATE session SET state = 'closed'");
  refused(await task(1, 'check'), 'no-run');
});

test('a submodule that git cannot read does not stop a check: the worktree stays', async (t) => {
  const made = setUp(t, { criterion: ['true'] });
  assert.equal((await made.task(1, 'start')).code, 0);
  const head = breakSubmodule(made.path);
  const { code, stderr } = await made.task(1, 'check');
  assert.equal(code, 0, stderr);
  assert.equal(made.row().checked, head);
});

test('a criterion that never ends is killed while its reservation holds: red, and counted', async (t) => {
  const { task, commitWork, row, hurriedCheck, delays } = setUp(t, { criterion: ['sh', '-c', 'echo waiting; exec sleep 40'] });
  await task(1, 'start');
  const head = commitWork({ hello: 'x' });
  says(await hurriedCheck(), new RegExp(`^red: ${head}: the criterion ended with SIGKILL, out of time\\nwaiting\\nWhole output: .*\\nFirst failure`));
  assert.deepEqual(row(), { state: 'failed', failures: 1, checked: null, ...alive });
  // The preparation has its own limit, then the criterion: a slow one takes nothing from the other, and both end in time.
  assert.deepEqual(delays(), [10 * 60_000, 15 * 60_000]);
});

test('a preparation that never ends is killed too: nothing is judged, nor counted', async (t) => {
  const { task, commitWork, row, hurriedCheck } = setUp(t, { prepare: () => ['sleep', '40'] });
  await task(1, 'start');
  commitWork({ hello: 'good' });
  const result = await hurriedCheck();
  refused(result, 'prepare-failed');
  assert.match(result.stderr, /\(SIGKILL, out of time\)/);
  assert.deepEqual(row(), { state: 'running', failures: 0, checked: null, ...alive });
});

test('a criterion that does not exist is red at once', async (t) => {
  const { task, commitWork, row } = setUp(t, { criterion: ['no-such-command'] });
  await task(1, 'start');
  commitWork({ hello: 'x' });
  says(await ends(task(1, 'check'), 'the end of the check', 20), /^red: \w+: the criterion ended with no start\nError output:\n.*ENOENT/);
  assert.equal(row().failures, 1);
});

// Another run is live beside `S1`: its plan, its session and its row, nothing of which is ever played.
function beside({ fixture, registry }) {
  const { path: repo } = registry.get('SELECT path FROM repo');
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'other', 'other.md', 'running')", repo);
  fixture("INSERT INTO session (address, name, repo, type, state) VALUES ('S2', 'OTHER', ?, 'run', 'active')", repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (2, 'S2', '', ?)", VERSION);
}

test('red beside another live run: played once more, and the second result counts; alone, once', async (t) => {
  // Red at its first try on a commit, then what `hello` says.
  const script = 'echo judged >> "$1/log"; c="$1/$(git hash-object hello)"; [ -e "$c" ] && grep -q good hello && exit 0; touch "$c"; exit 1';
  const made = setUp(t, { criterion: ['sh', '-c', script, 'sh', '__root__'] });
  const { task, commitWork, row, results, judged, fixture, registry } = made;
  await task(1, 'start');
  const alone = commitWork({ hello: 'good alone' });
  says(await task(1, 'check'), /^red/);
  assert.equal(judged(), 1);
  beside(made);
  await task(1, 'start');
  const flaky = commitWork({ hello: 'good' });
  says(await task(1, 'check'), new RegExp(`^green: ${flaky}`));
  assert.equal(judged(), 3);
  assert.deepEqual([results()[flaky], results()[alone].green], [{ green: true }, false]);
  const detail = () => JSON.parse(registry.get("SELECT detail FROM event WHERE act = 'task-checked' ORDER BY id DESC").detail);
  const { cpu, ...said } = detail(); // left out where the system does not tell it
  assert.deepEqual(said, { green: true, tries: 2 });
  assert.deepEqual([row().failures, row().checked], [1, flaky]);

  fixture("UPDATE task SET state = 'running', failures = 0");
  const bad = commitWork({ hello: 'bad' });
  says(await task(1, 'check'), /^red/);
  assert.equal(judged(), 5);
  assert.deepEqual([row().failures, Object.keys(results()[bad]), detail().tries], [1, ['green', 'why'], 2]);
});

test('the second try is made in a new checkout, prepared again: what the first one has left there turns nothing green', async (t) => {
  const prepare = (root) => ['sh', '-c', 'echo prepared >> "$1/prepared"; touch ready', 'sh', root];
  const criterion = ['sh', '-c', 'echo judged >> "$1/log"; test -e ready && test -e made || { touch made; exit 1; }', 'sh', '__root__'];
  const made = setUp(t, { criterion, prepare });
  beside(made);
  await made.task(1, 'start');
  const head = made.commitWork({ hello: 'x' });
  says(await made.task(1, 'check'), new RegExp(`^red: ${head}`));
  assert.equal(made.judged(), 2);
  assert.equal(readFileSync(made.file('prepared'), 'utf8'), 'prepared\nprepared\n');
  assert.deepEqual([made.row().failures, made.row().checked], [1, null]);
});

test('a second try that cannot be prepared judges nothing: no failure is counted', async (t) => {
  const prepare = (root) => ['sh', '-c', 'test ! -e "$1/prepared" && touch "$1/prepared"', 'sh', root];
  const made = setUp(t, { criterion: ['false'], prepare });
  beside(made);
  await made.task(1, 'start');
  made.commitWork({ hello: 'x' });
  refused(await made.task(1, 'check'), 'prepare-failed');
  assert.deepEqual([made.row(), made.results()], [{ state: 'running', failures: 0, checked: null, ...alive }, {}]);
});

test('both tries, each prepared, all at their longest, hold within the reservation of a check', async (t) => {
  const made = setUp(t, { criterion: ['sleep', '40'] });
  beside(made);
  await made.task(1, 'start');
  made.commitWork({ hello: 'x' });
  says(await made.hurriedCheck(), /^red: [^]*SIGKILL, out of time/);
  const limits = made.delays();
  assert.deepEqual(limits, [10 * 60_000, 15 * 60_000, 10 * 60_000, 15 * 60_000]);
  assert.ok(limits.reduce((sum, limit) => sum + limit) < CHECK_DELAY);
});

const refusal = (code, reason) => `warning: jorch integrate would refuse this commit now: ${code}: ${reason}\n`;
const REVIEW = 'The task is done. Next: a fresh review of this commit, then jorch integrate.\n';
const CORRECT = 'The task is done. Next: correct what jorch integrate would refuse, commit, then check it again.\n';
const noTests = (files) => refusal('no-tests', `no test changed, none named by the criterion, for ${files}`);

test('code without a test: the check says what the merge would refuse, on a green and on a known result, until a test is there', async (t) => {
  const { task, commitWork, row } = setUp(t);
  await task(1, 'start');
  const head = commitWork({ hello: 'good', 'src/a\nwarning: b.mjs': '1;\n' });
  const said = `green: ${head}\n${noTests('src/a warning: b.mjs')}${CORRECT}`;
  assert.equal(says(await task(1, 'check'), /^green/), said);
  assert.equal(says(await task(1, 'check'), /^green/), said);
  assert.deepEqual(row(), { state: 'done', failures: 0, checked: head, ...alive });
  const tested = commitWork({ 'test/a.test.mjs': '1;\n' });
  assert.equal(says(await task(1, 'check'), /^green/), `green: ${tested}\n${REVIEW}`);
});

test('a conflict with the trunk is said on a green, on a red and on a known result, until the trunk is merged', async (t) => {
  const { task, commit, commitWork, work, row } = setUp(t);
  const conflict = (head) => refusal('merge-conflict', `${head} conflicts with the trunk in: hello`);
  await task(1, 'start');
  commit({ hello: 'theirs' });
  const red = commitWork({ hello: 'bad' });
  const said = says(await task(1, 'check'), /^red/);
  assert.ok(said.endsWith(`.log\n${conflict(red)}First failure. Next: jorch task start, then a last try by a fresh agent.\n`), said);
  assert.equal(says(await task(1, 'check'), /^red/), said);
  assert.equal(row().failures, 1);
  await task(1, 'start');
  const green = commitWork({ hello: 'good' });
  const good = `green: ${green}\n${conflict(green)}${CORRECT}`;
  assert.equal(says(await task(1, 'check'), /^green/), good);
  assert.equal(says(await task(1, 'check'), /^green/), good);
  work('merge', '-q', '-X', 'ours', '-m', 'solved', 'dev');
  const solved = work('rev-parse', 'HEAD');
  assert.equal(says(await task(1, 'check'), /^green/), `green: ${solved}\n${REVIEW}`);
});

test('what counts as a test is what the trunk says, and a test that the criterion names is one', async (t) => {
  const { task, commitWork } = setUp(t);
  await task(1, 'start');
  const head = commitWork({ hello: 'good', 'src/a.mjs': '1;\n', 'jorch.json': JSON.stringify({ ...PROJECT, notCode: ['**'] }) });
  assert.equal(says(await task(1, 'check'), /^green/), `green: ${head}\n${noTests('jorch.json, src/a.mjs')}${CORRECT}`);
  const named = setUp(t, { criterion: ['test', '-f', 'test/old.test.mjs'] });
  named.commit({ 'test/old.test.mjs': '1;\n' });
  await named.task(1, 'start');
  named.work('merge', '-q', '--ff-only', 'dev');
  const other = named.commitWork({ 'src/a.mjs': '1;\n' });
  assert.equal(says(await named.task(1, 'check'), /^green/), `green: ${other}\n${REVIEW}`);
});

test('a project file of the trunk that cannot be read says nothing of the merge, and hides no result', async (t) => {
  const { task, commit, commitWork } = setUp(t);
  await task(1, 'start');
  const head = commitWork({ hello: 'good', 'src/a.mjs': '1;\n' });
  commit({ 'jorch.json': '{' });
  assert.equal(says(await task(1, 'check'), /^green/), `green: ${head}\n${REVIEW}`);
});

// A criterion that prints the files `out` and `err` of the root of the test, and is red.
const PRINTS = { criterion: ['sh', '-c', 'cat "$1/out"; cat "$1/err" >&2; exit 1', 'sh', '__root__'] };
async function red(t, out, err, before = () => {}) {
  const made = setUp(t, PRINTS);
  writeFileSync(made.file('out'), out);
  writeFileSync(made.file('err'), err);
  await made.task(1, 'start');
  const head = made.commitWork({ hello: 'x' });
  const log = join(made.state, 'out', 'S1', `check-${head.slice(0, 12)}.log`);
  before(made, log);
  const said = says(await made.task(1, 'check'), /^red/);
  return { ...made, head, log, said, why: made.results()[head].why };
}

test('a red names the failed tests of the whole output, each once, then the end of each stream, then the file of both', async (t) => {
  const long = 'n'.repeat(300);
  const names = [
    '\u001b[31m✖ first name (1.5ms)\u001b[39m', `      expected ${'x'.repeat(3000)}`, '  ✔ fine (1ms)',
    '✖ not yet (1ms) # TODO', 'not ok 7 - later # SKIP', '✖ failing tests:',
    '  ✘  1 [chromium] › a.spec.ts:3:1 › says hi (1.2s)', '  1) [chromium] › a.spec.ts:3:1 › says hi ───────',
    '  ✘  2 [chromium] › b.spec.ts:1:1 › again (retry #1) (20ms)', '  2) [chromium] › b.spec.ts:1:1 › again ──',
    'not ok 2 - tap name', '--- FAIL: TestGo (0.00s)', 'FAILED tests/x.py::test_y - boom', '  ✕ jest does it (3 ms)\r',
    '✖ 2 plus 2 is 4 (1ms)', `× ${long}`, 'progress 50%\r✖ after a return (1ms)', '✖ first name (0.2ms)',
  ].join('\n');
  const { log, said, why, head, state, task } = await red(t, `${names}\n${'d'.repeat(3000)}\nEND OUT\n`, `${'e'.repeat(3000)}END ERR\n`);
  const found = ['first name', '[chromium] › a.spec.ts:3:1 › says hi', '[chromium] › b.spec.ts:1:1 › again', 'not ok 2 - tap name',
    '--- FAIL: TestGo', 'FAILED tests/x.py::test_y - boom', 'jest does it', '2 plus 2 is 4', 'n'.repeat(200), 'after a return'];
  const expected = `the criterion ended with 1\nFailed tests:\n${found.join('\n')}\n${'d'.repeat(1992)}\nEND OUT
Error output:\n${'e'.repeat(993)}END ERR\nWhole output: ${realpathSync(state)}/out/S1/check-${head.slice(0, 12)}.log`;
  assert.equal(why, expected);
  assert.ok(said.startsWith(`red: ${head}: ${expected}\n`), said);
  assert.equal(says(await task(1, 'check'), /^red/), said);
  assert.equal(readFileSync(log, 'utf8'), `${names}\n${'d'.repeat(3000)}\nEND OUT\n${'e'.repeat(3000)}END ERR\n`);
  assert.equal(statSync(log).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(log)).mode & 0o777, 0o700);
});

test('more than ten failed tests: ten are named, then how many more; ten exactly are all named', async (t) => {
  const lines = (count) => Array.from({ length: count }, (_, at) => `✖ case ${at}`).join('\n');
  const named = lines(10).replaceAll('✖ ', '');
  const many = await red(t, lines(12), '');
  assert.ok(many.why.startsWith(`the criterion ended with 1\nFailed tests:\n${named}\nand 2 more\n✖ case 0\n`), many.why);
  // Ten in the other forms of the usual tools.
  const forms = ['● suite › works', 'FAIL src/a.test.js', '  3) mocha says no', '✘ 3 retries fail', ...lines(6).split('\n')];
  const ten = await red(t, forms.join('\n'), '');
  const found = ['suite › works', 'FAIL src/a.test.js', 'mocha says no', '3 retries fail', ...named.split('\n').slice(0, 6)];
  assert.ok(ten.why.startsWith(`the criterion ended with 1\nFailed tests:\n${found.join('\n')}\n● suite`), ten.why);
});

test('a red without a name says nothing of names, nothing for an empty stream, and the file holds both streams', async (t) => {
  const { why, log } = await red(t, 'no end of line', '');
  assert.equal(why, `the criterion ended with 1\nno end of line\nWhole output: ${realpathSync(dirname(log))}/${log.split('/').at(-1)}`);
  const both = await red(t, 'out', 'err');
  assert.equal(readFileSync(both.log, 'utf8'), 'out\nerr');
});

// Built by concatenation: the plan, the tree and the registry never hold one.
const TOKEN = 'glpat-' + 'a1B2c3D4'.repeat(3).slice(0, 20);
const [GITLAB, KEY] = ['<hidden: looks like a GitLab token>', '<hidden: looks like a private key>'];
const [BEGIN, END] = ['BEGIN', 'END'].map((mark) => `-----${mark} ` + 'PRIVATE KEY-----');
const none = (text, where) => [TOKEN.slice(0, 12), TOKEN.slice(-8), 'MIIEbody']
  .forEach((part) => assert.ok(!text.includes(part), `${where} holds ${part}`));

test('a red keeps and shows no secret: in the names of the failed tests, at the two ends and in the file', async (t) => {
  const [open, close] = [TOKEN.slice(0, 2), TOKEN.slice(2)];
  // The last one and the end of each stream are cut in the middle of the token.
  const out = [`✖ uses ${TOKEN} (1ms)`, `✖ key\x1b[31m${open}\x1b[0m${close} glued`, `✖ ${'x'.repeat(182)} ${TOKEN}`, '✖ plain name',
    BEGIN, 'MIIEbody', END, `token ${TOKEN}`, 'd'.repeat(1990)];
  const err = [`fail ${TOKEN}`, 'e'.repeat(985)];
  const made = await red(t, `${out.join('\n')}\n`, `${err.join('\n')}\n`);
  const shownOut = [GITLAB, GITLAB, GITLAB, '✖ plain name', KEY, KEY, KEY, GITLAB, 'd'.repeat(1990)].join('\n');
  const shownErr = [GITLAB, 'e'.repeat(985)].join('\n');
  const names = [GITLAB, GITLAB, GITLAB, 'plain name'];
  assert.equal(made.why, `the criterion ended with 1\nFailed tests:\n${names.join('\n')}\n${shownOut.slice(-2000)}
Error output:\n${shownErr.slice(-1000)}\nWhole output: ${realpathSync(made.log)}`);
  assert.equal(readFileSync(made.log, 'utf8'), `${shownOut}\n${shownErr}\n`);
  none(made.said, 'the answer');
  none(ok(await made.jorch(['export'])).stdout, 'the registry');
});

test('each stream of a red is read for itself: a key left open in one hides nothing of the other', async (t) => {
  const made = await red(t, `${BEGIN}\nMIIEbody`, 'still shown\n');
  assert.equal(made.why, `the criterion ended with 1\n${KEY}\n${KEY}\nError output:\nstill shown\nWhole output: ${realpathSync(made.log)}`);
  assert.equal(readFileSync(made.log, 'utf8'), `${KEY}\n${KEY}\nstill shown\n`);
});

test('no line of a private key is shown in the names of the failed tests, each line a mark of failure or not', async (t) => {
  // After a return and a line feed, to tell the lines apart. The key of the output stays open: it hides no name of the error stream.
  const out = ['✖ before\r', BEGIN, 'FAIL MIIEbody1', '1) MIIEbody2', END, '✖ after', `✖ uses ${TOKEN}`, BEGIN, '✖ MIIEbody3'].join('\n');
  const made = await red(t, out, '✖ on the error stream\n');
  const names = ['before', KEY, KEY, 'after', GITLAB, KEY, 'on the error stream'];
  assert.ok(made.why.startsWith(`the criterion ended with 1\nFailed tests:\n${names.join('\n')}\n✖ before`), made.why);
  none(made.said, 'the answer');
  none(ok(await made.jorch(['export'])).stdout, 'the registry');
});

test('a name after so many hidden lines that they are left out of the output is hidden too, and a later one is not', async (t) => {
  const out = `${BEGIN}\n${'a\n'.repeat(600_000)}✖ MIIEbody\n${END}\n✖ after\n`;
  const made = await red(t, out, '');
  assert.ok(made.why.startsWith(`the criterion ended with 1\nFailed tests:\n${KEY}\nafter\n`), made.why.slice(0, 200));
});

test('where an output cannot be read for secrets, none of its names is shown, and the red is still given', (t) => {
  const made = setUp(t);
  const stdout = Object.assign(new String(`✖ MIIEbody\n${TOKEN}\n`), { slice: () => { throw new Error('boom'); } });
  const failed = '<hidden: not read for secrets, boom>';
  const why = redOutput(made.registry, 'S1', 'check.log', { stdout, stderr: '✖ plain\n' });
  assert.equal(why, `Failed tests:\n${failed}\nplain\n${failed}\nError output:\n✖ plain\nWhole output: \
${realpathSync(made.state)}/out/S1/check.log`);
});

const taken = (name) => `${name} was not read to its end: its last word is taken out, as it may be the first part of a token`;

test('a red whose output was not read to its end shows no last word, in the names, the tails nor the file, and says so', async (t) => {
  const script = `setsid sleep 30 & printf '✖ first\\n✖ waiting for part'; printf '✖ other\\nsecond part' >&2; sleep 0.5; exit 1`;
  const made = setUp(t, { criterion: ['sh', '-c', script] });
  await made.task(1, 'start');
  const head = made.commitWork({ hello: 'x' });
  says(await made.task(1, 'check'), /^red/);
  const log = `${realpathSync(made.state)}/out/S1/check-${head.slice(0, 12)}.log`;
  const notes = `${taken('stdout')}\n${taken('stderr')}`;
  assert.equal(made.results()[head].why, `the criterion ended with 1\nFailed tests:\nfirst\nwaiting for\nother
✖ first\n✖ waiting for\nError output:\n✖ other\nsecond\n${notes}\nWhole output: ${log}`);
  assert.equal(readFileSync(log, 'utf8'), `✖ first\n✖ waiting for \n✖ other\nsecond \n${notes}\n`);
});

test('a red of a cut output says which stream was cut, and at how much', async (t) => {
  const made = setUp(t, { criterion: [process.execPath, '-e', "process.stdout.write('g '.repeat(2 ** 25) + 'part'); process.exitCode = 1"] });
  await made.task(1, 'start');
  const head = made.commitWork({ hello: 'x' });
  says(await made.task(1, 'check'), /^red/);
  const { why } = made.results()[head];
  const end = `g g <\nstdout was cut at 64 million characters: what follows is not kept\nWhole output: \
${realpathSync(made.state)}/out/S1/check-${head.slice(0, 12)}.log`;
  assert.ok(why.endsWith(end), why.slice(-300));
});

test('a red without a secret is kept and shown to the byte, its line ends included', async (t) => {
  const [out, err] = ['a\r\nb\rc\n\x1b[31md\x1b[0m\r\ne\r', 'f\r\ng\rh'];
  const made = await red(t, out, err);
  assert.equal(made.why, `the criterion ended with 1\n${out.trim()}\nError output:\n${err}\nWhole output: ${realpathSync(made.log)}`);
  assert.equal(readFileSync(made.log, 'utf8'), `${out}\n${err}`);
});

test('a preparation that fails keeps no secret in the event of the check', async (t) => {
  const script = `echo "use glpat""-${TOKEN.slice(6)}" >&2; exit 1`;
  const made = setUp(t, { criterion: ['true'], prepare: () => ['sh', '-c', script] });
  await made.task(1, 'start');
  made.commitWork({ hello: 'x' });
  const result = await made.task(1, 'check');
  refused(result, 'prepare-failed');
  const { detail } = made.registry.get("SELECT detail FROM event WHERE act = 'task-checked'");
  assert.ok(JSON.parse(detail).error.endsWith(`: ${GITLAB}`), detail);
});

test('a red whose output cannot be written is given without its path', async (t) => {
  const { why } = await red(t, 'bad\n', '', ({ state }) => writeFileSync(join(state, 'out'), ''));
  assert.equal(why, 'the criterion ended with 1\nbad');
});

test('what is in the way of the file of a red is replaced, never written through', async (t) => {
  const { log, file } = await red(t, 'bad\n', '', (made, path) => {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(made.file('elsewhere'), path);
  });
  assert.equal(existsSync(file('elsewhere')), false);
  assert.ok(lstatSync(log).isFile());
});

test('of the two tries of a red, the second replaces the file of the first', async (t) => {
  const criterion = ['sh', '-c', 'echo x >> "$1/n"; cat "$1/n"; exit 1', 'sh', '__root__'];
  const made = setUp(t, { criterion });
  beside(made);
  await made.task(1, 'start');
  const head = made.commitWork({ hello: 'x' });
  says(await made.task(1, 'check'), /^red/);
  assert.equal(readFileSync(join(made.state, 'out', 'S1', `check-${head.slice(0, 12)}.log`), 'utf8'), 'x\nx\n');
});
