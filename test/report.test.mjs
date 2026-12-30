import { PROJECT, breakSubmodule, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { OWN_DELAY, VERSION, git as gitIn } from '../src/config.mjs';
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { choice, reply } from './helpers/gates.mjs';
import { planText, refused, startProject } from './helpers/e2e.mjs';
import { SECRET, TYPES, UPDATE, USAGE } from '../src/gates-texts.mjs';
import { approveAll } from './helpers/fake-harness.mjs';
import { changedFiles, commitOf, createWorktree } from '../src/git.mjs';
import { identity, takeRights } from '../src/hold.mjs';
import { TOOL, notify, openRegistry } from '../src/registry.mjs';

const APPROVED = await approveAll();
const DEAD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' });
const PLAN = planText('hello', { dod: ['it says hello', 'a test covers it'], criterion: ['true', 'test/a.test.mjs'] });
const GREEN = "import { test } from 'node:test';\ntest('fine', () => {});\n";
const HOUR = 60 * 60_000; // the deadline of a start that goes on, which a test ends itself
const FIRST_READ = new URL('./helpers/first-read.mjs', import.meta.url).href;

// `S1` is the orchestrator; `S2` runs the plan `hello` in its worktree, active, its task still to do. Neither has a harness:
// the process of the test stands for both.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': PLAN });
  const { repo, state, root, git } = made;
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const [base, revision] = [git('rev-parse', 'dev'), git('rev-parse', 'dev:p.md')];
  const path = join(realpathSync(state), 'S2');
  createWorktree(repo, { path, branch: 'S2', base });
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
  const session = "INSERT INTO session (address, name, repo, type, state, attempt, process) VALUES (?, ?, ?, ?, 'active', 1, ?)";
  fixture(session, 'S1', 'JORCH', repo, 'orchestrator', identity());
  fixture(session, 'S2', 'HELLO', repo, 'run', identity());
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'running')", repo, revision);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S2', ?, ?)", revision, VERSION);
  fixture('INSERT INTO task (run) VALUES (1)');
  fixture("INSERT INTO worktree VALUES ('S2', ?, 'S2', ?, 'owned')", path, base);

  let waits = 0;
  const as = (address, attempt) => (...args) => {
    const env = { ...APPROVED, ...(address && { JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) }) };
    if (args[0] !== 'wait') return made.jorch(args, { env });
    const trace = join(root, `first-read-${++waits}`); // `quiet` needs it
    const traced = { ...env, NODE_OPTIONS: `--import=${FIRST_READ}`, FIRST_READ: trace };
    return Object.assign(made.jorch(args, { env: traced }), { trace });
  };
  const file = join(root, 'report.md');
  const one = (sql, ...values) => registry.get(sql, ...values);
  const work = (changes) => {
    for (const [name, text] of Object.entries(changes)) {
      mkdirSync(dirname(join(path, name)), { recursive: true });
      if (text === null) rmSync(join(path, name));
      else writeFileSync(join(path, name), text);
    }
    gitIn(path, ['add', '-A']);
    gitIn(path, ['commit', '-q', '-m', 'work']);
    return commitOf(path, 'HEAD');
  };
  const checked = () => fixture("UPDATE task SET state = 'done', checked_commit = ?", commitOf(path, 'HEAD'));
  return {
    ...{ ...made, registry, fixture, path, file, as, work, checked, one },
    O: as('S1', 1),
    S: as('S2', 1),
    H: as(null),
    // Work committed, checked, reviewed and merged by the real command, under this attempt number.
    async merge(changes, attempt = 1, findings = 'no finding') {
      const head = work(changes);
      checked();
      const count = Number(/(\d+) (?:minor|findings?)\b/.exec(findings)?.[1] ?? 0); // each has its line, or jorch refuses
      writeFileSync(join(root, 'review.md'), `${'minor src/a.js:1 - a name\n'.repeat(count)}Verdict: ${findings}, commit ${head}\n`);
      const { code, stderr } = await as('S2', attempt)('integrate', '--review', join(root, 'review.md'));
      assert.equal(code, 0, stderr);
      return head;
    },
    // A whole report on what is merged now; `changes` replaces labels, null removes one.
    write(changes = {}) {
      const last = one("SELECT * FROM integration WHERE state = 'integrated' ORDER BY id DESC") ?? {};
      const fields = {
        Verdict: 'done',
        Integration: `${last.expected}..${last.merge}`,
        SHA: last.head,
        'Open points': 'none',
        Detail: '\n- D1: src/a.js says it\n- D2: test/a.test.mjs,\n  one test\n- Deviations: none',
        Frictions: 'none',
        Review: 'no finding',
        Tests: '1 passed',
        ...changes,
      };
      const lines = Object.entries(fields).filter(([, text]) => text !== null).map(([label, text]) => `${label}: ${text}\n`);
      writeFileSync(file, lines.join(''));
      return file;
    },
    reports: () => registry.all('SELECT version, verdict, stale, precheck, acknowledged FROM report ORDER BY id').map((row) => ({ ...row })),
    current: () => one('SELECT * FROM report WHERE stale = 0'),
    states: () => [one("SELECT state FROM session WHERE address = 'S2'").state, one('SELECT state FROM plan').state],
    notices: () => registry.all('SELECT * FROM notice ORDER BY id'),
  };
}

const WORK = { 'src/a.js': 'hello\n', 'test/a.test.mjs': GREEN };
const ok = (result) => assert.equal(result.code, 0, result.stderr) ?? result.stdout;

// `what`, once the loop of a `wait` has gone round five more times. Its own rounds say that it is late, never the clock, which goes on
// while a machine without memory gives nothing to anybody. One that hangs has no rounds: it is late after a minute of turns of this
// process. How often it looks is not judged here: `gates-answer.test.mjs` waits less for one.
async function late(running, what) {
  const { trace, child } = running;
  const rounds = () => statSync(`${trace}.rounds`, { throwIfNoEntry: false })?.size ?? 0;
  const last = rounds() + 5;
  for (let turns = 3000; rounds() < last && turns > 0; turns--) {
    if (child.exitCode !== null || child.signalCode !== null) return running;
    await pause(20, null, { ref: false });
  }
  return what;
}
// The result of a `wait` that must end by itself. One that nothing wakes up fails the test instead of blocking it.
async function ends(running) {
  const result = await Promise.race([running, late(running, 'late')]);
  assert.notEqual(result, 'late', 'the command did not end');
  return result;
}
// A `wait` that has nothing to say: still there a while after its first read. The clock must not start with the command, whose
// own start may take longer.
async function quiet(running, time = 1200) {
  const unread = late(running, 'no trace of a read by the wait');
  while (!existsSync(running.trace)) {
    const over = await Promise.race([running, unread, pause(20)]);
    assert.equal(over, undefined, JSON.stringify(over));
  }
  const first = await Promise.race([running, pause(time, 'silent')]);
  assert.equal(first, 'silent', JSON.stringify(first));
}
// The same, and it is stopped.
async function silent(running) {
  try {
    await quiet(running);
  } finally {
    running.child.kill('SIGKILL');
  }
}

test('a done report with its evidence makes the plan done; filed again, it changes nothing', async (t) => {
  const made = setUp(t);
  const head = await made.merge(WORK);
  assert.match(ok(await made.S('report', made.write())), /^report 1 is filed: done, OK\./);
  assert.deepEqual(made.states(), ['reported', 'done']);
  assert.deepEqual(made.reports(), [{ version: 1, verdict: 'done', stale: 0, precheck: 'OK', acknowledged: 1 }]);
  const { fields, detail, anomalies } = made.current();
  assert.equal(JSON.parse(fields).SHA, head);
  assert.match(detail, /D2: test\/a\.test\.mjs,\n {2}one test/);
  assert.equal(anomalies, '[]');
  ok(await made.S('report', made.file));
  assert.equal(made.reports().length, 1);
  assert.equal(made.notices().length, 1);
  assert.match(ok(await ends(made.O('wait'))), /^notice 1: report S2\nS2 reports done \(report 1, OK\)\nNext: jorch close S2\n/);
});

// A go of the plan of `setUp`, answered in a row without a source.
async function unproven(made) {
  ok(await made.H('gate', 'withdraw', 'hello'));
  const question = JSON.parse(ok(await made.O('gate', 'ask', 'go', 'p.md')));
  const [asked] = question.questions;
  const tool_response = { answers: { [asked.question]: asked.options[0].label } };
  answer(made.registry, { session: 'S1', attempt: 1 }, { tool_input: question, tool_response }, null);
  assert.deepEqual(made.states(), ['active', 'running']);
}

test('a run whose go nothing proves says so in its report, which has to be read', async (t) => {
  const made = setUp(t);
  await unproven(made);
  await made.merge(WORK);
  assert.match(ok(await made.S('report', made.write())), /^report 1 is filed: done, ANOMALY: answers without proof: G1\. /);
  assert.deepEqual(JSON.parse(made.current().anomalies), ['answers without proof: G1']);
  assert.equal(made.current().acknowledged, 0);
});

test('a former go that nothing proves says nothing once a later go is proven', async (t) => {
  const made = setUp(t);
  await unproven(made);
  give(made, JSON.parse(ok(await made.O('gate', 'ask', 'go', 'p.md'))));
  await made.merge(WORK);
  ok(await made.S('report', made.write()));
  assert.equal(made.current().precheck, 'OK', made.current().anomalies);
});

test('a talk started on a go that nothing proves says so in its report', async (t) => {
  const made = beside(t, 'talk');
  made.fixture(`INSERT INTO gate (id, session, type, target, question, options, state)
    VALUES (7, 'S1', 'go', 'x', '', '[]', 'decided')`);
  made.fixture("UPDATE session SET gate = 7 WHERE address = 'S3'");
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('H', 'gate-unproven', 'G7', '')");
  ok(await made.F('report', made.write({ Verdict: 'blocked', 'Open points': 'no disk', Detail: 'n/a' })));
  assert.match(made.current().anomalies, /answers without proof: G7/);
});

test('an answer without proof, given in a session that this one has relieved, however long ago, is read with its report', async (t) => {
  const made = setUp(t);
  for (const [address, gate] of [['S3', 7], ['S4', 8], ['S5', 9]]) {
    made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt) VALUES (?, 'HELLO', ?, 'run', 'closed', 1)`, address, made.repo);
    made.fixture(`INSERT INTO gate (id, session, type, target, subject, question, options, state)
      VALUES (?, ?, 'arbitration', 'hello', 'port', '', '[]', 'decided')`, gate, address);
    made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('H', 'gate-unproven', ?, '')", `G${gate}`);
  }
  // `S3`, then `S4`, then `S2`; `S5` has relieved nobody of them.
  for (const [outgoing, incoming] of [['S3', 'S4'], ['S4', 'S2']]) {
    made.fixture(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline)
      VALUES (?, 1, ?, 'x', 'transferred', 0)`, outgoing, incoming);
  }
  ok(await made.S('report', made.write({ Verdict: 'blocked', 'Open points': 'no disk', Detail: 'n/a' })));
  assert.match(made.current().anomalies, /answers without proof: G7, G8"/);
});

test('scenario D: done on an empty branch, with the task to do, is refused, and the session stays active', async (t) => {
  const made = setUp(t);
  refused(await made.S('report', made.write()), 'task-not-done', /todo/);
  made.fixture("UPDATE task SET state = 'running'");
  refused(await made.S('report', made.file), 'task-not-done', /running/);
  made.fixture("UPDATE task SET state = 'failed', failures = 2");
  refused(await made.S('report', made.file), 'task-not-done', /failed/);
  assert.deepEqual(made.states(), ['active', 'running']);
  assert.deepEqual([made.reports(), made.notices()], [[], []]);
});

test('a report before the integration is refused, with the commits that are not merged', async (t) => {
  const made = setUp(t);
  const head = made.work(WORK);
  made.checked();
  refused(await made.S('report', made.write()), 'not-integrated', new RegExp(`${head}.*jorch integrate`));
  // Merged by a call that died before it could say so: the next `integrate` records it.
  made.fixture("INSERT INTO integration (session, run, head, state) VALUES ('S2', 1, ?, 'prepared')", head);
  refused(await made.S('report', made.file), 'not-integrated');
  assert.deepEqual([made.reports(), made.states()], [[], ['active', 'running']]);
});

test('a report without one of its parts, or that says something else than the registry, is refused', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  const detail = (text) => ({ Detail: `\n${text}` });
  const cases = [
    [detail('- D1: yes\n- Deviations: none'), /Missing: D2/],
    [detail('- D1: yes\n- D2:\n- Deviations: none'), /Missing: D2/],
    [detail('- D1: yes\n- D2: n/a\n- Deviations: none'), /evidence of D2/],
    [detail('- D1: yes\n- D2: none\n- Deviations: none'), /evidence of D2/],
    [detail('- D1: yes\n- D2: yes'), /Missing: Deviations/],
    [detail('- D1: yes\n- D2: yes\n- Deviations:'), /Missing: Deviations/],
    [{ Tests: null }, /Missing: Tests/],
    [detail('- D1: yes\n- D1: yes\n- D2: yes\n- Deviations: none'), /write each once/],
    [detail('I also changed the rest.\n- D1: yes\n- D2: yes\n- Deviations: none'), /nothing before/],
    [{ Frictions: null }, /Missing: Frictions/],
    [{ Tests: '' }, /n\/a where a done needs no proof: .*Missing: Tests/], // never for a proof
    [{ Tests: '1 passed\nReview: again' }, /write each once/],
    [{ Verdict: 'finished' }, /Verdict is/],
    [{ Integration: 'n/a' }, /Integration must give/],
    [{ SHA: made.git('rev-parse', 'dev') }, /SHA/],
  ];
  for (const [changes, words] of cases) refused(await made.S('report', made.write(changes)), 'bad-report', words);
  refused(await made.S('report', join(made.root, 'nowhere.md')), 'bad-report', /JORCH_OUT/);
  writeFileSync(join(made.path, 'report.md'), 'Verdict: blocked');
  refused(await made.S('report', join(made.path, 'report.md')), 'bad-report', /JORCH_OUT/);
  refused(await made.S('report', made.write()), 'dirty-worktree', /report\.md/);
  assert.deepEqual([made.reports(), made.states()], [[], ['active', 'running']]);
  assert.equal((await made.S('report')).code, 2);
  refused(await made.O('report', made.file), 'no-run');
  refused(await made.H('report', made.file), 'no-session');
});

test('each cause of an anomaly is recorded, and the orchestrator is given the report to read', async (t) => {
  const made = setUp(t);
  // Outside the scope in the first merge only; then moved inside, which touches both places.
  await made.merge({ ...WORK, 'other.txt': 'x\n' });
  const moved = [made.git('rev-parse', 'dev'), made.work({ 'src/other.txt': 'x\n', 'other.txt': null })];
  assert.deepEqual(changedFiles(made.repo, ...moved), ['other.txt', 'src/other.txt']);
  gitIn(made.path, ['reset', '-q', '--hard', 'HEAD^']);
  await made.merge({ 'src/a.js': 'hello again\n' });
  const seen = async (changes, precheck, anomalies) => {
    ok(await made.S('report', made.write(changes)));
    const row = made.current();
    assert.deepEqual([row.precheck, JSON.parse(row.anomalies), row.acknowledged], [precheck, anomalies, 0]);
  };
  const scope = 'outside the scope: other.txt';
  await seen({}, 'ANOMALY', [scope]);
  made.fixture("UPDATE integration SET state = 'refused' WHERE id = 1"); // the same run without that first merge
  await seen({ Verdict: 'question', 'Open points': 'which port?' }, 'ANOMALY', ['verdict: question']);
  await seen({ Verdict: 'blocked', 'Open points': 'no disk' }, 'ANOMALY', ['verdict: blocked']);
  // Only the last of the three is still to be read.
  const text = ok(await ends(made.O('wait')));
  assert.match(text, /^notice 3: report S2\nS2 reports blocked \(report 3, ANOMALY\)\nverdict: blocked\nopen points: no disk\nNext: read it, /);
  assert.match(text, /\nFrictions: none\n/);
  assert.match(ok(await made.O('ack', 'S2')), /^report 3 of S2 is acknowledged: blocked\nverdict: blocked\n/);
  assert.equal(made.current().acknowledged, 1);
});

test('E5: a file outside the scope that a later commit removes is named by the report, and lands; so is a change of what the scanner excuses', async (t) => {
  const made = setUp(t);
  made.commit({ 'theirs.txt': 'x\n' });
  made.work({ ...WORK, 'private.txt': 'mine\n' });
  made.work({ 'private.txt': null });
  gitIn(made.path, ['merge', '-q', '-m', 'trunk', 'dev']); // what it takes from the trunk is not its own
  await made.merge({ 'src/a.js': 'hello again\n' });
  assert.deepEqual(changedFiles(made.repo, 'dev^1', 'dev').filter((file) => file.endsWith('.txt')), [], 'nothing of it in the net difference');
  ok(await made.S('report', made.write()));
  assert.deepEqual(JSON.parse(made.current().anomalies), ['outside the scope: private.txt']);
  assert.match(made.notices().at(-1).text, /^S2 reports done \(report 1, ANOMALY\)\noutside the scope: private\.txt\nNext: read it, /);
});

test('E5: a file that only a merge brings, of two parents or of three, and that only another one removes, is named by the report', async (t) => {
  for (const [first, second] of [[['dev'], ['side1']], [['dev', 'side1'], ['side2', 'side3']]]) {
    await t.test(`${first.length + 1} parents`, async (t) => {
      const made = setUp(t);
      const inTree = (...args) => gitIn(made.path, args);
      const merging = (others) => inTree('merge', '-q', '--no-commit', '--no-ff', ...others);
      for (const name of ['side1', 'side2', 'side3']) {
        inTree('checkout', '-q', '-b', name, 'dev');
        made.work({ [`src/${name}.js`]: 'side\n' });
      }
      inTree('checkout', '-q', 'S2');
      made.commit({ 'theirs.txt': 'x\n' }); // what it takes from the trunk is not its own
      made.work(WORK);
      merging(first);
      made.work({ 'private.txt': 'mine\n' });
      merging(second);
      const head = await made.merge({ 'private.txt': null });
      const parents = (commit) => inTree('show', '-s', '--format=%P', commit).trim().split(' ').length;
      assert.deepEqual([parents(head), parents(`${head}^1`)], [first.length + 1, first.length + 1]);
      ok(await made.S('report', made.write()));
      assert.deepEqual(JSON.parse(made.current().anomalies), ['outside the scope: private.txt']);
    });
  }
});

test('a merge that changes what the scanner excuses is an anomaly of the report, inside the scope or not', async (t) => {
  const made = setUp(t);
  await made.merge({ ...WORK, '.gitleaksignore': '# none\n' });
  ok(await made.S('report', made.write()));
  const anomalies = ['outside the scope: .gitleaksignore', 'what the scanner excuses: .gitleaksignore'];
  assert.deepEqual(JSON.parse(made.current().anomalies), anomalies);
});

test('a merge that takes out what others have landed is an anomaly of the report, which names the files', async (t) => {
  const made = setUp(t);
  made.commit({ 'src/shop.js': 'the stock\n' });
  made.work(WORK);
  gitIn(made.path, ['merge', '-q', '-m', 'trunk', 'dev']);
  await made.merge({ 'src/shop.js': 'the price\n' });
  assert.match(ok(await made.S('report', made.write())), /done, ANOMALY/);
  assert.deepEqual(JSON.parse(made.current().anomalies), ['work of others taken out: src/shop.js']);
  assert.match(made.notices().at(-1).text, /^S2 reports done \(report 1, ANOMALY\)\nwork of others taken out: src\/shop\.js\nNext: read it, /);
});

test('what a done report declares is shown in full to the orchestrator, and is no anomaly', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  const declared = { Detail: '\nD1: yes\nD2: yes\nDeviations: a second file,\n  renamed\nD3: is not of the plan', 'Open points': 'the leaflet,\nand the poster' };
  assert.match(ok(await made.S('report', made.write(declared))), /^report 1 is filed: done, OK\./);
  assert.deepEqual(made.reports(), [{ version: 1, verdict: 'done', stale: 0, precheck: 'OK', acknowledged: 1 }]);
  assert.equal(made.current().anomalies, '[]');
  const shown = 'deviations: a second file,\n  renamed\nD3: is not of the plan\nopen points: the leaflet,\nand the poster';
  const text = ok(await ends(made.O('wait')));
  assert.ok(text.startsWith(`notice 1: report S2\nS2 reports done (report 1, OK)\n${shown}\nNext: jorch close S2\n`), text);
  // Beside a real anomaly they are shown too, apart from it.
  made.fixture("UPDATE plan SET state = 'running'");
  ok(await made.S('report', made.write({ ...declared, Verdict: 'blocked' })));
  assert.deepEqual(JSON.parse(made.current().anomalies), ['verdict: blocked']);
  assert.match(ok(await ends(made.O('wait'))), /ANOMALY\)\nverdict: blocked\nopen points: the leaflet,\nand the poster\nNext: read it, [^]*Deviations: a second file,/);
});

test('blocked and question need a reason, and nothing else: neither a clean worktree nor a go', async (t) => {
  const made = setUp(t);
  const empty = { Integration: 'n/a', SHA: 'n/a', Detail: 'n/a', Review: 'n/a', Tests: 'n/a' };
  for (const Verdict of ['blocked', 'question']) {
    refused(await made.S('report', made.write({ ...empty, Verdict })), 'bad-report', /Open points must say why/);
  }
  writeFileSync(join(made.path, 'draft'), '');
  ok(await made.H('gate', 'withdraw', 'hello'));
  ok(await made.S('report', made.write({ ...empty, Verdict: 'blocked', 'Open points': 'no go any more' })));
  assert.deepEqual(made.states(), ['reported', 'no go']);
});

test('without a go, a merged work is not done: the plan keeps the state that the human gave it', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  ok(await made.H('gate', 'withdraw', 'hello'));
  refused(await made.S('report', made.write()), 'no-go', /report blocked/);
  assert.deepEqual(made.states(), ['active', 'no go']);
});

test('merged by the first attempt, reported by the second one', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  made.fixture("UPDATE session SET attempt = 2 WHERE address = 'S2'");
  refused(await made.S('report', made.write()), 'old-attempt');
  assert.deepEqual(made.states(), ['active', 'running']);
  ok(await made.as('S2', 2)('report', made.file));
  assert.deepEqual(made.states(), ['reported', 'done']);
});

test('a commit after the merge refuses done until it is dropped, or merged too', async (t) => {
  const made = setUp(t);
  const head = await made.merge(WORK);
  made.write();
  const dropped = made.work({ 'src/a.js': 'dropped\n' });
  refused(await made.S('report', made.file), 'not-integrated', new RegExp(`${dropped}: .* git reset --hard ${head}`));
  assert.deepEqual(made.states(), ['active', 'running']);
  const later = await made.merge({ 'src/a.js': 'merged\n' });
  refused(await made.S('report', made.file), 'bad-report', new RegExp(`SHA ${later}`)); // it still tells of the first merge
  made.work({ 'src/a.js': 'dropped again\n' });
  refused(await made.S('report', made.write()), 'not-integrated');
  gitIn(made.path, ['reset', '-q', '--hard', later]);
  ok(await made.S('report', made.file));
  assert.deepEqual(made.states(), ['reported', 'done']);
});

test('a trunk moved back after the merge: not done, until the work is there again, by whatever commit', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  made.write();
  const merge = made.git('rev-parse', 'dev');
  made.git('branch', '-f', 'dev', 'dev^1');
  refused(await made.S('report', made.file), 'not-integrated', /dev was moved back.*report blocked/);
  assert.deepEqual(made.states(), ['active', 'running']);
  made.git('branch', '-f', 'dev', merge);
  made.commit({ 'later.txt': 'x' }); // the trunk goes on
  ok(await made.S('report', made.file));
  assert.deepEqual(made.states(), ['reported', 'done']);
});

test('a done report sent back is corrected without new code, and new code is refused', async (t) => {
  const made = setUp(t);
  const head = await made.merge({ ...WORK, 'other.txt': 'x\n' });
  ok(await made.S('report', made.write({ 'Open points': 'maybe' })));
  assert.match(ok(await made.O('ack', 'S2', '--send-back', 'which point?')), /report 1 is sent back.*correct the report only/);
  assert.deepEqual(made.states(), ['active', 'done']);
  assert.deepEqual(made.reports(), [{ version: 1, verdict: 'done', stale: 1, precheck: 'ANOMALY', acknowledged: 0 }]);
  refused(await made.O('ack', 'S2'), 'no-report');
  refused(await made.O('ack', 'S2', '--send-back', 'again'), 'no-report');
  assert.match(ok(await ends(made.S('wait'))), /^notice 2: sent-back S2\n.*report 1: which point\?\nNext: .*correct the report only/);
  ok(await made.S('ack', '2')); // a done report waits for it

  made.work({ 'src/a.js': 'more\n' });
  made.checked();
  refused(await made.S('report', made.write()), 'not-integrated');
  refused(await made.S('integrate', '--review', made.file), 'plan-done');
  gitIn(made.path, ['reset', '-q', '--hard', head]);
  ok(await made.S('report', made.write()));
  assert.deepEqual(made.reports().at(-1), { version: 2, verdict: 'done', stale: 0, precheck: 'ANOMALY', acknowledged: 0 });
  assert.deepEqual(made.states(), ['reported', 'done']);
});

test('a blocked report sent back puts the session to work again, and the same text is then a new report', async (t) => {
  const made = setUp(t);
  const blocked = { Verdict: 'blocked', 'Open points': 'no disk', Detail: 'n/a' };
  ok(await made.S('report', made.write(blocked)));
  assert.match(ok(await made.O('ack', 'S2', '--send-back', 'there is room now')), /go on with the work/);
  assert.deepEqual(made.states(), ['active', 'running']);
  ok(await made.S('report', made.file));
  assert.deepEqual(made.reports().map(({ version, stale }) => [version, stale]), [[1, 1], [2, 0]]);
});

test('only the holder of the lease, or the human, accepts a report', async (t) => {
  const made = setUp(t);
  ok(await made.S('report', made.write({ Verdict: 'question', 'Open points': 'which port?' })));
  refused(await made.S('ack', 'S2'), 'not-orchestrator');
  refused(await made.as('S1', 0)('ack', 'S2'), 'old-attempt');
  refused(await made.O('ack', 'S9'), 'no-report');
  assert.equal((await made.O('ack', 'S2', '--send-back', ' ')).code, 2);
  assert.equal((await made.O('ack')).code, 2);
  assert.equal(made.current().acknowledged, 0);
  ok(await made.H('ack', 'S2'));
  assert.equal(made.current().acknowledged, 1);
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  refused(await made.O('ack', 'S2', '--send-back', 'too late'), 'no-report');
  assert.equal(made.one("SELECT state FROM session WHERE address = 'S2'").state, 'closed');
});

const tell = (made, ...notice) => seed(made.registry, (tx) => void notify(tx, ...notice));

test('a notice is given once, each to its recipient, and again to the new holder of the role', async (t) => {
  const made = setUp(t);
  tell(made, 'S2', 'sent-back', 'S2', 'for the run', 'do it');
  tell(made, 'S0', 'gate-decided', 'G1', 'first', 'x');
  tell(made, 'S0', 'gate-decided', 'G2', 'second', 'x');
  assert.match(ok(await ends(made.O('wait'))), /^notice 2: gate-decided G1\nfirst\n[^]*\n\nnotice 3: gate-decided G2\n/);
  await silent(made.O('wait'));
  assert.match(ok(await ends(made.S('wait'))), /^notice 1: sent-back S2\nfor the run\nNext: do it\n\nOnce this is done: jorch ack 1\n$/);
  refused(await made.S('ack', '2'), 'not-yours');
  refused(await made.O('ack', '9'), 'unknown-notice');
  refused(await made.H('ack', '2'), 'not-yours');
  assert.equal(ok(await made.O('ack', '2')), 'notice 2 is closed\n');
  assert.equal(made.one('SELECT handled FROM notice WHERE id = 2').handled, 1);

  tell(made, 'S0', 'gate-decided', 'G3', 'third', 'x');
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S1'");
  const main = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'JORCH', ?, 'orchestrator', 'active', 2)";
  made.fixture(main, made.repo);
  made.fixture("INSERT INTO lease (session) VALUES ('S3')");
  refused(await ends(made.O('wait')), 'old-attempt');
  assert.match(ok(await ends(made.as('S3', 2)('wait'))), /^notice 3: gate-decided G2\n[^]*\n\nnotice 4: gate-decided G3\n/);
  refused(await ends(made.H('wait')), 'old-attempt');
  for (const args of [['wait', '--handled', '1'], ['wait', '4'], ['ack', '4', '--send-back', 'why']]) {
    assert.equal((await ends(made.O(...args))).code, 2);
  }
});

test('a withdrawn go tells the orchestrator and the session, each what to do next', async (t) => {
  const made = setUp(t);
  ok(await made.H('gate', 'withdraw', 'hello'));
  assert.match(ok(await ends(made.O('wait'))), /^notice 1: go-withdrawn hello in \/.*\n.*human.*\nNext: .*new go/);
  assert.match(ok(await ends(made.S('wait'))), /^notice 2: go-withdrawn hello in \/.*\n.*human.*\nNext: .*report blocked/);
});

// The question tool as the hook sees it, once the human has taken the first option of a go.
function give(made, question) {
  const [asked] = question.questions;
  const response = { answers: { [asked.question]: asked.options[0].label }, annotations: {} };
  answer(made.registry, { session: 'S1', attempt: 1 }, { tool_input: question, tool_response: response });
}

test('a go given again to a session that has reported blocked: the orchestrator is told how to make it go on', async (t) => {
  const made = setUp(t);
  ok(await made.H('gate', 'withdraw', 'hello'));
  ok(await made.S('report', made.write({ Verdict: 'blocked', 'Open points': 'no go any more', Detail: 'n/a' })));
  made.fixture('UPDATE notice SET handled = 1');
  const waiting = made.S('wait');
  give(made, JSON.parse(ok(await made.O('gate', 'ask', 'go', 'p.md'))));
  const woken = made.O('wait');
  await pause(OWN_DELAY); // it is the window of the orchestrator that was answered
  const [, address, reason] = /\nNext: run jorch ack (S2) --send-back "([^"]+)"/.exec(ok(await ends(woken)));
  ok(await made.O('ack', address, '--send-back', reason));
  assert.match(ok(await ends(waiting)), new RegExp(`: sent-back S2\\n.*${reason}\\nNext: go on with the work`));
  assert.deepEqual(made.states(), ['active', 'running']);
});

test('a decided gate wakes up an orchestrator that waits, and everybody can write meanwhile', async (t) => {
  const made = setUp(t);
  made.fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'");
  made.fixture("UPDATE plan SET state = 'no go'");
  const question = JSON.parse(ok(await made.O('gate', 'ask', 'go', 'p.md')));
  tell(made, 'S0', 'gate-decided', 'G9', 'over', 'x');
  ok(await made.O('ack', '1'));
  // S2 has left its worktree: told already this week, it is not what wakes this wait.
  made.fixture("INSERT INTO notice (recipient, kind, object, text, handled) VALUES ('S0', 'leftovers', '9999-12-31', 'told', 1)");
  const waiting = made.O('wait');
  await quiet(waiting, 100);
  // It polls from now on. A writer that does not wait at all is refused during the instants when `wait` reads; were anything left
  // open while it sleeps, it would be refused nearly always. A share, not a number of writes: it holds on a slow machine too.
  const hasty = openRegistry({ dir: made.state, timeout: 0 });
  t.after(() => hasty.close());
  let refusals = 0;
  for (let i = 0; i < 60; i++) {
    await pause(25);
    try {
      hasty.write(TOOL, 'opening', () => {});
    } catch (error) {
      assert.equal(error.errcode, 5);
      refusals++;
    }
  }
  assert.ok(refusals < 30, `${refusals} refusals out of 60`);
  give(made, question);
  await pause(OWN_DELAY); // it is the window of the orchestrator that was answered
  assert.match(ok(await ends(waiting)), /^notice 3: gate-decided G1\n.*\nNext: run jorch launch hello\n/);
});

test('a registry that is busy for longer than a command waits does not end a wait', async (t) => {
  const made = setUp(t);
  tell(made, 'S0', 'gate-decided', 'G1', 'first', 'x');
  const other = new DatabaseSync(join(made.state, 'registry.db'), { timeout: 5000 }); // a poll may be reading
  t.after(() => other.close());
  ok(await made.O('ack', '1'));
  const waiting = made.O('wait');
  await pause(700); // it polls
  other.exec('BEGIN EXCLUSIVE');
  const late = made.S('wait'); // this one finds it busy from the start
  const first = await Promise.race([waiting, late, pause(6500, 'both wait')]);
  other.exec('COMMIT');
  assert.equal(first, 'both wait', JSON.stringify(first));
  tell(made, 'S0', 'gate-decided', 'G2', 'second', 'x');
  tell(made, 'S2', 'sent-back', 'S2', 'yours', 'x');
  assert.match(ok(await ends(waiting)), /second/);
  assert.match(ok(await ends(late)), /yours/);
});

test('an interrupted session is told once per attempt, never during a start, and not without a go', async (t) => {
  const made = setUp(t);
  const told = () => made.notices().map(({ recipient, kind, object, attempt }) => [recipient, kind, object, attempt]);
  const session = (set, ...values) => made.fixture(`UPDATE session SET ${set} WHERE address = 'S2'`, ...values);
  await silent(made.O('wait')); // its harness lives
  session('process = ?', DEAD);
  assert.deepEqual(told(), []);
  made.fixture("UPDATE plan SET state = 'no go'");
  await silent(made.O('wait'));
  assert.deepEqual(told(), []);
  made.fixture("UPDATE plan SET state = 'running'"); // the go is given again
  assert.match(ok(await ends(made.O('wait'))), /^notice 1: interrupted S2\n.*\nNext: jorch resume S2\n/);
  await silent(made.O('wait'));
  assert.deepEqual(told(), [['S0', 'interrupted', 'S2', 1]]);

  session('attempt = 2, process = NULL, holder = ?, deadline = ?', identity(), Date.now() + HOUR); // a resume in progress
  const waiting = made.O('wait');
  await quiet(waiting);
  session('deadline = 0'); // it never reported
  assert.match(ok(await ends(waiting)), /^notice 2: interrupted S2\n/);
  assert.deepEqual(told().at(-1), ['S0', 'interrupted', 'S2', 2]);
  // Two commands at once tell it once.
  session("attempt = 3, state = 'reported'");
  made.fixture("UPDATE plan SET state = 'done'"); // it can still be resumed, to be closed
  made.fixture('UPDATE notice SET handled = 1');
  const [seen, waited] = await Promise.all([made.H('status'), ends(made.O('wait'))]);
  ok(seen);
  assert.match(ok(waited), /^notice 3: interrupted S2\n.*\nNext: jorch close S2, or jorch resume S2 if it is refused; if neither works, the human runs jorch abandon S2\n/);
  assert.equal(told().length, 3);
});

test('a failed start is told once, also when its release has begun, and never while it goes on', async (t) => {
  const made = setUp(t);
  const session = (set, ...values) => made.fixture(`UPDATE session SET ${set} WHERE address = 'S2'`, ...values);
  session("state = 'launched', process = NULL, holder = ?, deadline = ?", identity(), Date.now() + HOUR);
  const waiting = made.O('wait');
  await quiet(waiting);
  session('holder = ?', DEAD);
  assert.match(ok(await ends(waiting)), /^notice 1: failed-start S2\n.*\nNext: jorch launch hello, /);
  seed(made.registry, (tx) => void takeRights(tx, 'S2'));
  await silent(made.O('wait'));
  assert.equal(made.notices().length, 1);
});

test('a wait ends once its session no longer acts under its number', async (t) => {
  const made = setUp(t);
  const waiting = made.S('wait');
  await quiet(waiting, 1000);
  made.fixture("UPDATE session SET attempt = 2 WHERE address = 'S2'");
  refused(await ends(waiting), 'old-attempt');
});

test('a submodule that git cannot read stops neither the integration nor the report: the worktree stays', async (t) => {
  const made = setUp(t);
  made.work(WORK);
  const head = breakSubmodule(made.path);
  made.checked();
  const review = join(made.root, 'review.md');
  writeFileSync(review, `Verdict: no finding, commit ${head}\n`);
  ok(await made.S('integrate', '--review', review));
  ok(await made.S('report', made.write()));
  assert.deepEqual(made.states(), ['reported', 'done']);
});

test('D1: a review with minor findings only is no anomaly: acknowledged at once, its verdict on a line of the notice', async (t) => {
  const made = setUp(t);
  const first = await made.merge(WORK, 1, '2 findings');
  const second = await made.merge({ 'src/b.js': 'b\n' }, 1, 'no finding that blocks, 1 minor');
  await made.merge({ 'src/c.js': 'c\n' });
  assert.match(ok(await made.S('report', made.write())), /^report 1 is filed: done, OK\. What becomes of it/);
  assert.deepEqual(made.reports(), [{ version: 1, verdict: 'done', stale: 0, precheck: 'OK', acknowledged: 1 }]);
  assert.equal(made.current().anomalies, '[]');
  const minor = `minor findings: Verdict: 2 findings, commit ${first}; Verdict: no finding that blocks, 1 minor, commit ${second}`;
  assert.equal(made.notices().at(-1).text, `S2 reports done (report 1, OK)\n${minor}\nNext: jorch close S2`);
  assert.match(ok(await ends(made.O('wait'))), /^notice 1: report S2\n.*\(report 1, OK\)\nminor findings: .*\nNext: jorch close S2\n/);
});

test('D2: a serious finding, a yes to deliver, and a review without its counts stay causes, the minor ones shown apart', async (t) => {
  const made = setUp(t);
  const heads = [];
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) {
    heads.push(await made.merge({ [`src/${name}.js`]: `${name}\n`, ...(name === 'a' && WORK) }, 1, '1 finding'));
  }
  // As a yes to deliver, or an older version of jorch, would leave the evidence of each merge.
  const evidence = (rank, sql) => made.fixture(`UPDATE integration SET evidence = ${sql} WHERE head = ?`, heads[rank]);
  evidence(1, "json_set(evidence, '$.review.critical', 1)");
  evidence(2, "json_set(evidence, '$.review.major', 2)");
  evidence(3, "json_set(evidence, '$.review.gate', 'G9', '$.review.major', 1)");
  evidence(4, "json_remove(evidence, '$.review.critical')");
  evidence(5, "json_remove(evidence, '$.review.major')");
  evidence(6, "json_remove(evidence, '$.review.minor')");
  evidence(7, "json_remove(evidence, '$.review')");
  // Nothing was found, whatever else the verdict says: neither a cause nor a line.
  evidence(8, "json_set(evidence, '$.review.minor', 0)");
  // An older version counted no grade: a verdict that says no finding was none all the same.
  evidence(9, "json_set(evidence, '$.review', json_object('verdict', 'Verdict: no finding, commit ' || head))");
  ok(await made.S('report', made.write()));
  const said = (rank) => `Verdict: 1 finding, commit ${heads[rank]}`;
  const causes = [said(1), said(2), `${said(3)} (delivered on G9 with 1 major finding)`, said(4), said(5), said(6), 'not recorded'];
  assert.deepEqual(JSON.parse(made.current().anomalies), [`review: ${causes.join('; ')}`]);
  assert.deepEqual([made.current().precheck, made.current().acknowledged], ['ANOMALY', 0]);
  const notice = made.notices().at(-1).text;
  assert.ok(notice.startsWith(`S2 reports done (report 1, ANOMALY)\nreview: ${causes.join('; ')}\nminor findings: ${said(0)}\nNext: read`));
});

test('D2: a delivered review is a cause even if no count of it is serious', async (t) => {
  const made = setUp(t);
  const head = await made.merge(WORK, 1, '1 minor');
  made.fixture("UPDATE integration SET evidence = json_set(evidence, '$.review.gate', 'G9')");
  ok(await made.S('report', made.write()));
  assert.match(made.current().anomalies, new RegExp(`^\\["review: Verdict: 1 minor, commit ${head} \\(delivered on G9 `));
});

test('D2: minor findings beside another cause are on their own line, and are no cause', async (t) => {
  const made = setUp(t);
  const head = await made.merge({ ...WORK, 'other.txt': 'x\n' }, 1, '1 minor');
  const minor = `minor findings: Verdict: 1 minor, commit ${head}`;
  const seen = async (changes, causes) => {
    const printed = ok(await made.S('report', made.write(changes)));
    assert.deepEqual(JSON.parse(made.current().anomalies), causes);
    assert.equal(made.current().precheck, 'ANOMALY');
    assert.ok(made.notices().at(-1).text.includes(`\n${[...causes, minor].join('\n')}\n`), made.notices().at(-1).text);
    return printed;
  };
  await seen({}, ['outside the scope: other.txt']);
  // D3: the causes stand beside the mark, on one line.
  const printed = await seen({ Verdict: 'blocked', 'Open points': 'no disk' }, ['verdict: blocked', 'outside the scope: other.txt']);
  assert.match(printed, /^report 2 is filed: blocked, ANOMALY: verdict: blocked; outside the scope: other\.txt\. What becomes of it/);
});

test('D3: the causes stay on the line of the mark, also where the name of a file holds a line break', async (t) => {
  const made = setUp(t);
  made.commit({ 'src/a\nb': 'the stock\n' });
  made.work(WORK);
  gitIn(made.path, ['merge', '-q', '-m', 'trunk', 'dev']);
  await made.merge({ 'src/a\nb': 'the price\n' });
  const printed = ok(await made.S('report', made.write()));
  assert.equal(printed, 'report 1 is filed: done, ANOMALY: work of others taken out: src/a b. What becomes of it will be handed to you\n');
});

test('D3: a long cause is cut in what jorch report prints, which says where the rest is', async (t) => {
  for (const [last, cut] of [[77, false], [78, true]]) {
    await t.test(`${223 + last} characters`, async (t) => {
      const made = setUp(t);
      const names = ['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(last)];
      await made.merge({ ...WORK, ...Object.fromEntries(names.map((name) => [name, 'x\n'])) });
      const printed = ok(await made.S('report', made.write()));
      const line = `outside the scope: ${names.join(', ')}`;
      assert.equal(line.length, 223 + last);
      const shown = cut ? `${line.slice(0, 300)}... (the notice of the report has the rest)` : line;
      assert.equal(printed, `report 1 is filed: done, ANOMALY: ${shown}. What becomes of it will be handed to you\n`);
      assert.ok(made.notices().at(-1).text.includes(`\n${line}\n`), 'the notice has it whole');
    });
  }
});

test('a done report says what was reviewed and tested: none and n/a are refused there, and only there', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  for (const label of ['Review', 'Tests']) {
    for (const text of ['none', 'N/A.']) {
      refused(await made.S('report', made.write({ [label]: text })), 'bad-report', new RegExp(`evidence of ${label}`));
    }
  }
  assert.deepEqual(made.reports(), []);
  const blocked = { Verdict: 'blocked', 'Open points': 'no disk', Detail: 'n/a', Review: 'n/a', Tests: 'none' };
  ok(await made.S('report', made.write(blocked)));
});

// Beside the run `S2`: `S3`, a talk or a framing with its worktree, no run, and a conversation where the human may write.
const READY = PLAN.replace('id: hello', 'id: next');
function beside(t, type = 'framing') {
  const made = setUp(t);
  made.commit({ 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'docs/old.md': READY.replace('next', 'old') });
  const path = join(realpathSync(made.state), 'S3');
  const base = made.git('rev-parse', 'dev');
  createWorktree(made.repo, { path, branch: 'S3', base });
  const talk = join(made.root, 'S3.jsonl');
  writeFileSync(talk, '');
  made.fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'IDEA', ?, ?, 'active', 1)", made.repo, type);
  made.fixture("INSERT INTO worktree VALUES ('S3', ?, 'S3', ?, 'owned')", path, base);
  made.fixture("INSERT INTO transcript VALUES ('S3', 'c', ?)", talk);
  const F = made.as('S3', 1);
  return {
    ...{ ...made, path, F },
    work(changes) {
      for (const [name, text] of Object.entries(changes)) {
        mkdirSync(dirname(join(path, name)), { recursive: true });
        writeFileSync(join(path, name), text);
      }
      gitIn(path, ['add', '-A']);
      gitIn(path, ['commit', '-q', '-m', 'work']);
      return commitOf(path, 'HEAD');
    },
    async land(changes) {
      const review = join(made.root, 'review.md');
      writeFileSync(review, `Verdict: no finding, commit ${this.work(changes)}\n`);
      return F('integrate', '--review', review);
    },
    // Files a report, whole but for `changes`.
    report(changes = {}) {
      const none = { Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'n/a', Frictions: 'none' };
      const plan = type === 'framing' && { Plan: 'docs/new.md' };
      const fields = { Verdict: 'done', ...none, Review: 'n/a', Tests: 'n/a', ...plan, ...changes };
      writeFileSync(made.file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      return F('report', made.file);
    },
    // The human types in the window of S3.
    says(text, at = Date.now()) {
      const row = { type: 'user', timestamp: new Date(at).toISOString(), origin: { kind: 'human' }, message: { content: text } };
      writeFileSync(talk, `${JSON.stringify(row)}\n`, { flag: 'a' });
    },
    async agree() {
      const question = JSON.parse(ok(await F('gate', 'ask', 'closure')));
      const [asked] = question.questions;
      const response = { answers: { [asked.question]: asked.options[0].label }, annotations: {} };
      return () => answer(made.registry, { session: 'S3', attempt: 1 }, { tool_input: question, tool_response: response });
    },
    gates: () => made.registry.all("SELECT state, executed FROM gate WHERE type = 'closure' ORDER BY id").map((row) => ({ ...row })),
    of: () => made.one("SELECT state FROM session WHERE address = 'S3'").state,
  };
}

test('a framing is done once the plan that it landed is ready on the trunk, and its go can then be asked', async (t) => {
  const made = beside(t);
  refused(await made.report({ Plan: 'n/a' }), 'no-plan');
  refused(await made.report(), 'no-plan', /docs\/new\.md/);
  ok(await made.land({ 'docs/new.md': READY.replace('status: ready', 'status: draft') }));
  refused(await made.report(), 'plan-not-ready');
  refused(await made.report({ Plan: 'docs/old.md' }), 'plan-not-landed', /docs\/old\.md/); // it was there before
  writeFileSync(join(made.path, 'docs/new.md'), READY);
  gitIn(made.path, ['commit', '-q', '-a', '-m', 'ready']);
  const head = commitOf(made.path, 'HEAD');
  refused(await made.report(), 'plan-not-ready'); // the trunk, not the branch
  const review = join(made.root, 'review.md');
  writeFileSync(review, `Verdict: no finding, commit ${head}\n`);
  ok(await made.F('integrate', '--review', review));
  made.work({ 'docs/more.md': 'x\n' });
  refused(await made.report(), 'not-integrated');
  gitIn(made.path, ['reset', '-q', '--hard', head]);
  refused(await made.report({ Plan: null }), 'no-plan');
  assert.match(ok(await made.report()), /^report 1 is filed: done, OK\./);
  assert.equal(made.of(), 'reported');
  const notice = made.notices().find(({ kind }) => kind === 'report');
  assert.match(notice.text, /\nNext: jorch gate ask closure --all --announce, /);
  assert.match(ok(await made.O('ack', 'S3')), /Only a send-back, or the human/);
  ok(await made.O('gate', 'ask', 'go', 'docs/new.md'));
  ok(await made.O('ack', 'S3', '--send-back', 'one more thing'));
  assert.equal(made.of(), 'active');
});

test('with several repositories, a framing gives its plan with or without its own, never with another one', async (t) => {
  const made = beside(t);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  refused(await made.report({ Plan: 'repo:docs/new.md' }), 'no-plan', /: there is no repo:docs\/new\.md on dev$/m);
  ok(await made.land({ 'docs/new.md': READY }));
  refused(await made.report({ Plan: 'web:docs/new.md' }), 'plan-not-landed', /: web:docs\/new\.md is not of the repository of S3$/m);
  refused(await made.report({ Plan: 'repo:docs/old.md' }), 'plan-not-landed', / touches repo:docs\/old\.md$/m);
  assert.match(ok(await made.report({ Plan: 'repo:docs/new.md' })), /^report 1 is filed: done, OK\./);
  assert.match(ok(await made.report()), /^report 2 is filed: done, OK\./);
});

test('a framing gives its plan even when blocked; a talk a verdict and its open points, and nothing else is checked', async (t) => {
  const framing = beside(t);
  writeFileSync(framing.file, 'Verdict: done\n');
  refused(await framing.F('report', framing.file), 'bad-report', /Missing: .*Plan/);
  ok(await framing.report({ Verdict: 'blocked', 'Open points': 'which port?', Plan: 'n/a' }));

  const talk = beside(t, 'talk');
  talk.work({ 'notes.md': 'x\n' }); // never landed, and kept
  assert.match(ok(await talk.report()), /done, OK\./);
  assert.match(ok(await talk.report({ 'Open points': 'the leaflet' })), /report 2 is filed: done, OK\./);
  assert.match(talk.notices().at(-1).text, /\nopen points: the leaflet\nNext: jorch gate ask closure --all --announce, /);
});

test('words of the human after the report of a framing send it back to work at its next integration', async (t) => {
  const made = beside(t);
  ok(await made.land({ 'docs/new.md': READY }));
  made.says('go ahead', Date.now() - 1000);
  ok(await made.report());
  refused(await made.land({ 'docs/new.md': `${READY}More.\n` }), 'reported');
  assert.equal(made.current().version, 1);
  // "Fine, close it": the closure is asked at once, and the answer comes after the words, which it settles.
  made.says('fine, close it');
  (await made.agree())();
  assert.deepEqual([made.of(), made.gates()], ['reported', [{ state: 'decided', executed: 0 }]]);
  refused(await made.land({ 'docs/new.md': `${READY}Changed.\n` }), 'reported');
  made.says('no, change this');
  ok(await made.land({ 'docs/new.md': `${READY}Changed again.\n` }));
  assert.deepEqual([made.of(), made.current()], ['active', undefined]);
  refused(await made.F('gate', 'ask', 'closure'), 'not-reported');
  assert.match(ok(await made.report()), /report 2 is filed/); // the same text is a new report
  assert.deepEqual(made.gates(), [{ state: 'decided', executed: 1 }]);
});

test('a new report of a talk or a framing ends the agreement to close and lapses the question', async (t) => {
  for (const type of ['framing', 'talk']) {
    await t.test(type, async (t) => {
      const made = beside(t, type);
      const verdict = { Verdict: 'question', 'Open points': 'which port?' };
      ok(await made.report(verdict));
      (await made.agree())();
      ok(await made.report(verdict));
      assert.deepEqual(made.gates(), [{ state: 'decided', executed: 0 }]);
      ok(await made.report({ ...verdict, 'Open points': 'which host?' }));
      assert.deepEqual(made.gates(), [{ state: 'decided', executed: 1 }]);
      await made.agree();
      ok(await made.report(verdict));
      assert.deepEqual(made.gates().at(-1), { state: 'lapsed', executed: 0 });
    });
  }
});

// ---- The choices that got words ----

test('D3: a done report ends the choices of its run that got words, and jorch close is not held back', async (t) => {
  const project = await startProject(t);
  await project.launch();
  const { S, O } = project;
  await project.ready();
  ok(await project.integrate());
  // One about the plan, which its end would lapse without the time of its end; one about the session.
  for (const about of ['hello', 'S2']) {
    const file = project.text(JSON.stringify({ about, subject: 'colour', question: `Which colour, ${about}?`,
      options: [{ label: 'Red', description: 'Warm.' }, { label: 'Blue', description: 'Cold.' }] }));
    await S.answer(JSON.parse(ok(await S.jorch('gate', 'ask', 'arbitration', '--file', file))), 'Neither matters.');
  }
  const ended = async () => (await project.rows('gate')).slice(1).map(({ state, decided_at: at }) => [state, at !== null]);
  ok(await project.report({ Verdict: 'blocked', 'Open points': 'the colour' }));
  assert.deepEqual(await ended(), [['asked', false], ['asked', false]], 'it goes on: the talk too');
  ok(await project.report());
  assert.deepEqual(await ended(), [['lapsed', true], ['lapsed', true]]);
  // Their words are writing in the run: its closure takes their yes, which nothing of the former choices holds back.
  await project.gate(S, 'Close it (Recommended)', 'closure');
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
});

test('D3: a talk that reports done after words to its choice is announced for its closure', async (t) => {
  const made = beside(t, 'talk');
  made.says('Which colour is it to be?', Date.now() - 1000);
  const question = ask(made.registry, { session: 'S3', attempt: 1 }, 'arbitration', choice(made.root, { about: 'S3' }));
  answer(made.registry, { session: 'S3', attempt: 1 }, reply(question, 'Neither matters.'));
  ok(await made.report());
  assert.doesNotMatch((await made.O('close', 'S3')).stderr, /G1/);
  const { stdout, stderr } = await made.O('gate', 'ask', 'closure', '--all', '--announce');
  assert.match(stdout, /^S3 IDEA, talk/m, stderr);
});

// The state of each question about a merge once its session has reported. `head` stands for the head of the worktree.
test('a done report of a talk ends its question about a merge once answered in words or left behind, and no other', async (t) => {
  const cases = [
    // [what it is, session, subject, note, tool_use, verdict, state after the report, type]
    ['words, on the head', 'S3', 'head', 'no', null, 'done', 'lapsed'],
    ['words, on another commit', 'S3', 'other', 'no', null, 'done', 'lapsed'],
    ['no answer, on another commit', 'S3', 'other', null, null, 'done', 'lapsed'],
    ['no answer, on another commit with a test', 'S3', 'other\ntest/a.test.mjs', null, null, 'done', 'lapsed'],
    ['no answer, on the head', 'S3', 'head', null, null, 'done', 'asked'],
    ['no answer, on the head with a test', 'S3', 'head\ntest/a.test.mjs', null, null, 'done', 'asked'],
    ['not judged, after words', 'S3', 'head', 'why?', 'toolu_1', 'done', 'asked'],
    ['not judged, on another commit', 'S3', 'other', null, 'toolu_1', 'done', 'asked'],
    ['of another session', 'S1', 'other', 'no', null, 'done', 'asked'],
    ['blocked', 'S3', 'other', 'no', null, 'blocked', 'asked'],
    ['an instruction', 'S3', 'other', 'no', null, 'done', 'asked', 'instruction'],
    ['a question that jorch words', 'S3', 'secret', null, null, 'done', 'asked', 'arbitration'],
  ];
  for (const [name, session, about, note, call, verdict, state, type = 'acceptance'] of cases) {
    await t.test(name, async (t) => {
      const made = beside(t, 'talk');
      const head = made.work({ 'docs/new.txt': 'x\n' });
      const subject = about.replace('head', head).replace('other', made.git('rev-parse', 'dev'));
      made.fixture(`INSERT INTO gate (session, type, repo, target, subject, question, options, note, tool_use, answer)
        VALUES (?1, ?6, ?2, ?1, ?3, 'q', '[["Merge it","accept","m"]]', ?4, ?5, iif(?5 IS NULL, NULL, 'Merge it'))`,
      session, made.repo, subject, note, call, type);
      ok(await made.report(verdict === 'done' ? {} : { Verdict: verdict, 'Open points': 'no disk' }));
      assert.equal(made.one('SELECT state FROM gate').state, state);
    });
  }
});

test('where git cannot tell the head of a talk, its question about a merge stays, and the report is filed', async (t) => {
  const made = beside(t, 'talk');
  made.fixture(`INSERT INTO gate (session, type, repo, target, subject, question, options)
    VALUES ('S3', 'acceptance', ?, 'S3', 'x', 'q', '[]')`, made.repo);
  rmSync(made.path, { recursive: true });
  ok(await made.report());
  assert.equal(made.one('SELECT state FROM gate').state, 'asked');
});

test('D3, D4: a done report ends no choice without words, of another session or not judged, nor a question of jorch', async (t) => {
  const made = setUp(t);
  await made.merge(WORK);
  const options = (list) => JSON.stringify(list.map(([label, act = null]) => [label, act, label]));
  const own = options([['Red'], ['Blue']]);
  const seeded = [
    // [session, type, subject, options, note, tool_use, state after the report]
    ['S2', 'arbitration', 'colour', own, 'why?', null, 'lapsed'],
    ['S2', 'arbitration', 'silent', own, null, null, 'asked'],
    ['S1', 'arbitration', 'other', own, 'why?', null, 'asked'],
    ['S2', 'arbitration', 'judged', own, 'why?', 'toolu_1', 'asked'],
    ['S2', 'arbitration', 'delegate-0123456789ab', options([['Send it'], ['Do not send it']]), 'why?', null, 'asked'],
    ['S2', 'arbitration', 'secret', JSON.stringify(SECRET.slice(1)), 'why?', null, 'asked'],
    ['S2', 'arbitration', 'update', JSON.stringify(UPDATE), 'why?', null, 'asked'],
    ['S2', 'arbitration', 'usage', JSON.stringify(USAGE), 'why?', null, 'asked'],
    ['S2', 'arbitration', '', JSON.stringify(TYPES.arbitration.slice(1)), 'why?', null, 'asked'],
    ['S2', 'go', 'need', JSON.stringify(TYPES.go.slice(1)), 'why?', null, 'asked'],
    ['S2', 'acceptance', 'criteria', own, 'why?', null, 'asked'], // of a run
    ['S2', 'instruction', '', own, 'why?', null, 'asked'],
  ];
  for (const [session, type, subject, choices, note, call] of seeded) {
    made.fixture(`INSERT INTO gate (session, type, repo, target, subject, question, options, note, tool_use)
      VALUES (?, ?, ?, 'S2', ?, 'q', ?, ?, ?)`, session, type, made.repo, subject, choices, note, call);
  }
  ok(await made.S('report', made.write()));
  const found = made.registry.all('SELECT state FROM gate ORDER BY id').map(({ state }) => state);
  assert.deepEqual(found, seeded.map((row) => row.at(-1)));
});
