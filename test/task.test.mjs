import { PROJECT, breakSubmodule, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { CHECK_DELAY, VERSION, git } from '../src/config.mjs';
import { answer } from './helpers/answer.mjs';
import { ends } from './helpers/e2e.mjs';
import { heavy } from './helpers/heavy.mjs';
import { createWorktree } from '../src/git.mjs';
import { identity, takeRights } from '../src/hold.mjs';

const HURRY = new URL('./helpers/hurry.mjs', import.meta.url).href;
const planText = (criterion) => `---
id: hello
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: it says hello

## Task

- role: implement
- scope: ["src/**", "hello", "bin", "jorch.json"]
- criterion: ${JSON.stringify(criterion)}

Say hello.
`;

async function until(what, check) {
  for (let turns = 750; turns > 0; turns--, await pause(20)) if (await check()) return;
  assert.fail(`never seen: ${what}`);
}

// `S1` runs the plan `hello` in its worktree, without a harness: only the commands count here. The default criterion writes a
// line in `log` outside the repository, waits while `hold` exists there, and is green when `hello` holds `good`.
function setUp(t, { criterion, prepare } = {}) {
  const made = makeRepo(t);
  const file = (name) => join(made.root, name);
  const script = 'echo judged >> "$1/log"; while [ -e "$1/hold" ]; do sleep 0.02; done; cat hello; grep -q good hello';
  const rooted = criterion?.map((word) => (word === '__root__' ? made.root : word));
  const files = { 'p.md': planText(rooted ?? ['sh', '-c', script, 'sh', made.root]) };
  if (prepare) files['jorch.json'] = JSON.stringify({ ...PROJECT, prepare: prepare(made.root) });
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
      for (const [name, text] of Object.entries(changes)) writeFileSync(join(path, name), text);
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

const says = (result, pattern) => {
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, pattern);
  return result.stdout;
};
const refused = (result, code) => {
  assert.equal(result.code, 3, result.stdout + result.stderr);
  assert.match(result.stderr, new RegExp(`^refused: ${code}: [^\\n]+\\n(notice \\d+: |$)`));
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
    says(await task(1, 'check'), new RegExp(`^red: ${red}: the criterion ended with 1\n${text}\nThe task stays done on ${first}`));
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
  const said = says(await task(1, 'check'), new RegExp(`^red: ${red}: .*\nbad\nFirst failure\\. Next: jorch task start`));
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
  commitWork({ 'p.md': planText(['false']), 'jorch.json': jorch('exit 8'), hello: 'x' });
  says(await task(1, 'check'), /^green/);
  assert.equal(row().state, 'done');
  commitWork({ 'p.md': planText(['true']), 'jorch.json': jorch('true'), hello: 'y' });
  says(await task(1, 'check'), /^green/);
});

test('a branch whose own criterion is always green is red by the authorized one', async (t) => {
  const { task, commitWork } = setUp(t);
  await task(1, 'start');
  commitWork({ 'p.md': planText(['true']), hello: 'bad' });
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
  says(await task(1, 'check'), /^red: [0-9a-f]+: the criterion ended with no start\nspawn no-such-command ENOENT\nFirst failure/);
  assert.equal(row().failures, 1);
});

test('a commit that makes the criterion impossible to start is a failure as well', async (t) => {
  const { task, commitWork, row } = setUp(t, { criterion: ['./bin/check'] });
  await task(1, 'start');
  commitWork({ bin: 'a file' });
  says(await task(1, 'check'), /^red: [0-9a-f]+: the criterion ended with no start\n.*ENOTDIR\nFirst failure/);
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
  says(await hurriedCheck(), new RegExp(`^red: ${head}: the criterion ended with SIGKILL, out of time\\nwaiting\\nFirst failure`));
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
  says(await ends(task(1, 'check'), 'the end of the check', 20), /^red: \w+: the criterion ended with no start\n.*ENOENT/);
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
  assert.deepEqual(detail(), { green: true, tries: 2 });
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
