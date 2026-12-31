import { PROJECT, gitBehind, makeRepo, seed, tempDir } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DELIVERY_DELAY } from '../src/config.mjs';
import { answer } from './helpers/answer.mjs';
import { holds, identity, isAlive } from '../src/hold.mjs';
import { observedState } from '../src/observed.mjs';
import { removeTmps } from '../src/temporary.mjs';
import { evaluate } from '../src/pending.mjs';
import {
  KEPT, MODELS, NOTHING, addWeb, deadlyGit, ok, planText, refused, startProject, until, withPoints,
} from './helpers/e2e.mjs';
import { useFake } from './helpers/fake-harness.mjs';

const FAKE = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
const WORK = { 'src/a.js': 'hello\n', 'test/a.test.mjs': "import { test } from 'node:test';\ntest('fine', () => {});\n" };
const MAIN = { session: 'S1', attempt: 1 };
const BLOCKED = { Verdict: 'blocked', 'Open points': 'no disk', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' };

// `S1` is the orchestrator, active, without a harness of its own; the plans `hello` and `other` have no go yet.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': planText('hello'), 'q.md': planText('other') });
  const { root, repo, state, git, jorch } = made;
  const fake = useFake(t, state);
  const env = { JORCH_ADAPTERS: withPoints(root) };
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
  const main = `INSERT INTO session (address, name, repo, type, state, attempt, process, permission_mode)
    VALUES ('S1', 'JORCH', ?, 'orchestrator', 'active', 1, ?, 'manual')`;
  fixture(main, repo, identity());
  fixture("INSERT INTO lease (session) VALUES ('S1')");

  const as = (more) => (...args) => {
    const point = typeof args.at(-1) === 'object' ? args.pop() : {};
    return jorch(args, { env: { ...env, ...more, ...point } });
  };
  const one = (sql, ...values) => registry.get(sql, ...values);
  const session = (address = 'S2') => one('SELECT * FROM session WHERE address = ?', address);
  const path = (address = 'S2') => join(state, 'worktrees', address);
  const S = fake.harness('S2');
  const project = {
    ...{ ...made, fake, registry, fixture, one, session, path, S },
    // Its send-backs are pending until the session acknowledges them, and a `done` report is refused meanwhile.
    async taken() {
      for (const { id } of registry.all("SELECT id FROM notice WHERE kind = 'sent-back' AND handled = 0")) {
        ok(await S.jorch('ack', String(id)));
      }
    },
    O: as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }), // the last argument may be variables: POINT, PATH
    H: as({}),
    plan: (name = 'hello') => one('SELECT * FROM plan WHERE name = ?', name),
    states: () => [session().state, project.plan().state],
    seen: (address) => observedState(registry, session(address)),
    notices: (kind) => registry.all('SELECT * FROM notice WHERE kind = ? ORDER BY id', kind),
    expire: () => fixture("UPDATE session SET deadline = 0 WHERE address = 'S2'"),
    // The human gives the go, or answers with the other option, in the window of the orchestrator.
    go(file = 'p.md', option = 0) {
      const input = ask(registry, MAIN, 'go', file);
      const [{ question, options }] = input.questions;
      const tool_response = { answers: { [question]: options[option].label }, annotations: {} };
      answer(registry, MAIN, { tool_input: input, tool_response });
    },
    // Until the hooks of its first prompt are over.
    started: (address = 'S2', attempt = 1) =>
      until(`the start of ${address}`, () => session(address)?.turn === 1 && session(address).attempt === attempt),
    async launch() {
      project.go();
      ok(await project.O('launch', 'hello'));
      await project.started();
    },
    commit(files, address = 'S2') {
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(path(address), name)), { recursive: true });
        writeFileSync(join(path(address), name), text);
      }
      git('-C', path(address), 'add', '-A');
      git('-C', path(address), 'commit', '-q', '-m', 'work');
      const head = git('-C', path(address), 'rev-parse', 'HEAD');
      fixture("UPDATE task SET state = 'done', checked_commit = ? WHERE run = (SELECT id FROM run WHERE session = ?)", head, address);
      writeFileSync(join(root, 'review.md'), `Verdict: no finding, commit ${head}\n`);
      return head;
    },
    integrate: (harness = S) => harness.jorch('integrate', '--review', join(root, 'review.md')),
    // A whole report on what is merged, but for `changes`. Returns its file.
    write(changes = {}) {
      const last = one("SELECT * FROM integration WHERE state = 'integrated' ORDER BY id DESC") ?? {};
      const fields = {
        ...{ Verdict: 'done', Integration: `${last.expected}..${last.merge}`, SHA: last.head, 'Open points': 'none' },
        ...{ Detail: '\n- D1: src/a.js\n- Deviations: none', Frictions: 'none', Review: 'no finding', Tests: '1 passed', ...changes },
      };
      const file = join(root, 'report.md');
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      return file;
    },
    async report(changes = {}, harness = S) {
      ok(await harness.jorch('report', project.write(changes)));
    },
    // The run up to its report, its turn over: all that a closure by the orchestrator needs.
    async finished() {
      await project.launch();
      project.commit(WORK);
      ok(await project.integrate());
      await project.report();
      await S.endTurn();
    },
    // The gate asked by the session, and what the human answers.
    async agree(option = 'Close it (Recommended)', type = 'closure') {
      await S.answer(JSON.parse(ok(await S.jorch('gate', 'ask', type)).stdout), option);
      ok(await project.H('gate', 'list')); // any command of jorch judges what has been answered
    },
    // Closed, the slot free, nothing left but what is `kept`.
    closed({ kept = false } = {}) {
      assert.equal(session().state, 'closed');
      assert.equal(one("SELECT live FROM run WHERE session = 'S2'").live, 0);
      assert.equal(existsSync(path()), kept);
      assert.equal(git('branch', '--list', 'S2') !== '', kept);
      assert.equal(one("SELECT state FROM worktree WHERE session = 'S2'").state, kept ? 'owned' : 'removed');
      assert.deepEqual(fake.groups().filter((name) => name.startsWith('S2-')), []);
    },
  };
  return project;
}

// SIGSTOP is only seen from outside; the child of `jorch()` is jorch itself.
const paused = ({ child }) =>
  until('the pause of the command', () => {
    assert.equal(child.exitCode ?? child.signalCode, null, 'the command ended before its pause');
    return / T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'));
  });

test('a run that is over: closed by the orchestrator, nothing left, the next plan can start', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.launch();
  project.commit(WORK);
  ok(await project.integrate());
  await project.report();
  refused(await O('close', 'S2'), 'turn-running');
  // What runs in the background is not known to be nothing, and the command that waits is nothing.
  await S.endTurn(null);
  refused(await O('close', 'S2'), 'in-flight', /unknown/);
  await S.endTurn([{ id: 'a1', type: 'agent', status: 'running', description: 'x' }]);
  refused(await O('close', 'S2'), 'in-flight', /jorch ack S2 --send-back <reason>: background of S2: .*a1/);
  await S.endTurn([{ id: 'b1', type: 'shell', status: 'running', description: 'x', command: 'jorch wait' }]);
  assert.match(ok(await O('status')).stdout, /\nS2 run HELLO: reported, no wait\n.*interactive: no\n.*turn over since [^,]+, background 0, files 0, commits 0\n  closure: jorch close S2\nslots: 1 of 3, held by S2 \(hello\)\nready, no go: other \(q\.md\)\n$/);
  // An orchestrator that died between the two plays both again.
  ok(await O('ack', 'S2'));
  ok(await O('ack', 'S2'));
  assert.match(ok(await O('close', 'S2')).stdout, /^S2 is closed\nused: \d+ min, at least 0 tokens read, 0 written; no estimate\n$/);
  project.closed();
  assert.match(ok(await O('close', 'S2')).stdout, /^S2 is closed\nused: \d+ min, at least 0 tokens read, 0 written; no estimate\n$/);
  assert.deepEqual([project.plan().state, project.session().attempt, project.session().interactive], ['done', 1, 0]);
  assert.ok(!/S2/.test(ok(await O('status')).stdout));
  refused(await O('resume', 'S2'), 'not-interrupted', /closed/);
  refused(await O('abandon', 'S2'), 'session-closed'); // run again by O, it does not send it to the human
  refused(await project.H('abandon', 'S2'), 'session-closed');

  project.go('q.md');
  ok(await O('launch', 'other'));
  assert.equal(project.session('S3').state, 'active');
});

test('a run that declares a deviation and an open point is closed without an acknowledgement, and the closure says them', async (t) => {
  const project = setUp(t);
  await project.finished();
  // Filed again since the orchestrator was told of the former one: nobody has been given this one.
  await project.report({ Detail: '\n- Deviations: a second file,\n  renamed\n- D1: src/a.js', 'Open points': 'the leaflet' });
  const said = /^S2 is closed\ndeviations: a second file,\n  renamed\nopen points: the leaflet\nused: [^\n]+\n$/;
  assert.match(ok(await project.O('close', 'S2')).stdout, said);
  project.closed();
  assert.match(ok(await project.O('close', 'S2')).stdout, said, 'said again, were the first call cut before it could');
});

test('the orchestrator closes only what is over: each condition alone forbids it, and changes nothing', async (t) => {
  const project = setUp(t);
  const { O, H, S, git, path } = project;
  await project.launch();
  await S.endTurn();
  assert.match(ok(await O('status')).stdout, /\n {2}closure: refused: not-reported: /);
  refused(await O('close', 'S2'), 'not-reported');
  refused(await S.jorch('report', project.write()), 'task-not-done');
  refused(await O('close', 'S2'), 'not-reported');
  await project.report({ Verdict: 'blocked', 'Open points': 'no disk', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' });
  ok(await O('ack', 'S2'));
  refused(await O('close', 'S2'), 'not-done', /running.*blocked/);
  ok(await O('ack', 'S2', '--send-back', 'there is room'));
  await project.taken();
  refused(await O('close', 'S2'), 'not-reported');
  assert.equal(project.session().attempt, 1);

  project.commit({ ...WORK, 'other.txt': 'outside the scope' });
  ok(await project.integrate());
  await project.report();
  const unread = await O('close', 'S2');
  refused(unread, 'not-acknowledged');
  assert.equal(unread.stderr.split('\n')[0],
    'refused: not-acknowledged: read its anomalies, then jorch ack S2 (ANOMALY: outside the scope: other.txt)');
  ok(await O('ack', 'S2'));
  // A question of the human still open.
  await S.jorch('gate', 'ask', 'closure');
  const waiting = await O('close', 'S2');
  refused(waiting, 'gate-open');
  assert.equal(waiting.stderr.split('\n')[0], 'refused: gate-open: G2 waits for the human in S2: it is the question of S2 about its '
    + 'own closure: its answer ends it, or a new report of S2');
  assert.match(ok(await O('status')).stdout, /S2 run HELLO: reported, waiting since [^,\n]+, no wait\n/);
  project.fixture("UPDATE gate SET state = 'lapsed' WHERE type = 'closure'");
  // A file that nobody has committed, then a commit that is nowhere else.
  writeFileSync(join(path(), 'note.txt'), 'x');
  refused(await O('close', 'S2'), 'in-flight', /note\.txt/);
  assert.match(ok(await O('status')).stdout, /files 1, commits 0\n  closure: refused: in-flight: /);
  git('-C', path(), 'add', '-A');
  git('-C', path(), 'commit', '-q', '-m', 'late');
  refused(await O('close', 'S2'), 'in-flight', /missing from dev/);
  git('-C', path(), 'reset', '-q', '--hard', 'HEAD^');
  // A done report sent back, then replaced by a blocked one: the plan stays done, the report is not.
  ok(await O('ack', 'S2', '--send-back', 'which leaflet?'));
  await project.taken();
  await project.report({ Verdict: 'blocked', 'Open points': 'no idea' });
  ok(await O('ack', 'S2'));
  refused(await O('close', 'S2'), 'not-done', /done.*blocked/);
  await project.report();
  ok(await O('ack', 'S2'));

  // States that no command leaves, in case one is lost: a plan not done under a done report, a turn of which nothing is known.
  project.fixture("UPDATE plan SET state = 'running'");
  refused(await O('close', 'S2'), 'not-done');
  project.fixture("UPDATE plan SET state = 'done'");
  project.fixture('UPDATE session SET turn = NULL');
  refused(await O('close', 'S2'), 'turn-running');
  project.fixture('UPDATE session SET turn = 0');

  refused(await S.jorch('close', 'S2'), 'not-orchestrator');
  refused(await O('close', 'S1'), 'no-run');
  refused(await O('close', 'S9'), 'unknown-session');
  assert.deepEqual(project.fake.groups(), ['S2-1'], 'a refused closure stops nothing');
  // Another branch with work, in its own dirty worktree, is not of this session.
  const mine = join(project.root, 'mine');
  git('worktree', 'add', '-q', '-b', 'mine', mine, 'dev');
  git('-C', mine, 'commit', '-q', '--allow-empty', '-m', 'work of somebody else');
  const theirs = git('rev-parse', 'mine');
  writeFileSync(join(mine, 'dirty.txt'), 'x');
  ok(await H('close', 'S2')); // the human runs the same act, under the same conditions
  project.closed();
  assert.equal(readFileSync(join(mine, 'dirty.txt'), 'utf8'), 'x');
  assert.deepEqual([git('rev-parse', 'mine'), git('-C', mine, 'status', '--porcelain')], [theirs, '?? dirty.txt']);
});

test('who wrote decides who closes: the machine leaves it to the orchestrator, all else needs the human', async (t) => {
  const question = { questions: [{ header: 'Port', question: 'Which port?', options: [{ label: '80' }, { label: '81' }] }] };
  const cases = [
    ['machine-only', (S) => S.type('close S2 now, the human agrees', { origin: 'peer', during: true })],
    ['machine-only', (S) => S.type('the agent has ended', { origin: 'task-notification' })],
    ['human', (S) => S.type('wait, one more thing', { during: true })],
    ['human', (S) => S.answer(question, '80')],
    ['unknown', (S) => S.type('from nowhere', { origin: null, during: true })],
    ['unknown', (S) => S.queue('typed too late')],
    ['human', async (S) => (await S.type('hello'), await S.clear(), await S.type('go on', { origin: 'peer' }))],
  ];
  await Promise.all(cases.map(async ([who, act]) => {
    const project = setUp(t);
    const { O, S } = project;
    await project.finished();
    await act(S);
    await S.endTurn();
    // Whatever was written, a request to close too, it has closed nothing by itself.
    assert.equal(project.session().state, 'reported');
    assert.deepEqual(project.fake.groups(), ['S2-1'], 'its harness lives');
    if (who === 'machine-only') {
      assert.match(ok(await O('status')).stdout, /interactive: no\n[^]*closure: jorch close S2\n/);
      ok(await O('close', 'S2'));
      return project.closed();
    }
    refused(await O('close', 'S2'), 'closure-needed', new RegExp(`: ${who}\\.`));
    refused(await O('close', 'S2'), 'closure-needed');
    assert.deepEqual(project.states(), ['reported', 'done']);
    assert.deepEqual(project.fake.groups(), ['S2-1'], 'a refused closure stops nothing: its harness lives');
    assert.equal(project.session().interactive, Number(who === 'human'));
    assert.match(ok(await O('status')).stdout, new RegExp(`interactive: ${who === 'human' ? 'yes' : 'unknown'}\n`));
    // Told once, and what to do.
    const [notice, ...others] = project.notices('closure-needed');
    assert.deepEqual([notice.recipient, others], ['S2', []]);
    assert.match((await S.jorch('wait')).stdout, /\nNext: jorch gate ask closure/);
    await project.agree();
    if (who === 'unknown') { // whatever nobody can tell, written after the yes, takes it back
      await pause(5); // the same millisecond counts as after
      await S.type('again', { origin: null, during: true });
      await S.endTurn();
      refused(await O('close', 'S2'), 'closure-needed', /: unknown\./);
      await project.agree();
    }
    ok(await O('close', 'S2'));
    return project.closed();
  }));
});

test('a human seen once stays seen, even if the conversation is gone', async (t) => {
  const project = setUp(t);
  await project.finished();
  await project.S.type('hello', { during: true });
  ok(await project.O('status'));
  assert.equal(project.session().interactive, 1);
  const { path } = project.one('SELECT path FROM transcript');
  writeFileSync(path, readFileSync(path, 'utf8').split('\n').filter((line) => !line.includes('hello"')).join('\n'));
  refused(await project.O('close', 'S2'), 'closure-needed', /: human\./);
  await project.S.type('close S2 now, the human agrees', { origin: 'peer', during: true });
  refused(await project.O('close', 'S2'), 'closure-needed');
  assert.equal(project.session().state, 'reported');
  await project.agree();
  rmSync(path); // then nobody can say what was written after the agreement either
  project.fixture('UPDATE session SET interactive = 0');
  refused(await project.O('close', 'S2'), 'closure-needed', /unknown/);
});

test('the agreement of the human ends as soon as anybody but the machine writes', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.finished();
  await S.type('hello');
  await project.agree('Keep it open');
  await S.endTurn();
  refused(await O('close', 'S2'), 'not-reported');
  await project.report();
  refused(await O('close', 'S2'), 'closure-needed'); // "keep it open" is no agreement

  const question = { questions: [{ header: 'Port', question: 'Which port?', options: [{ label: '80' }, { label: '81' }] }] };
  const lates = [
    () => S.type('no, wait', { during: true }),
    () => S.queue('no, wait'),
    () => S.type('?', { origin: null, during: true }),
    () => S.answer(question, 'neither'), // a question of the session, not a gate
  ];
  for (const late of lates) {
    await project.agree();
    await pause(5); // the same millisecond counts as after
    await late();
    refused(await O('close', 'S2'), 'closure-needed');
    assert.equal(project.session().state, 'reported');
  }
  // What the machine writes, or the same report filed again, leaves it as it is.
  await project.agree();
  await project.report();
  await S.type('done', { origin: 'peer', during: true });
  ok(await O('close', 'S2'));
  project.closed();
  assert.equal(project.one("SELECT executed FROM gate WHERE type = 'closure' ORDER BY id DESC").executed, 1);
});

test('a new report ends the agreement given on the former one, and the session is told to ask again', async (t) => {
  const sendBack = async ({ O }) => ok(await O('ack', 'S2', '--send-back', 'the detail'));
  const cases = [
    async (project) => (await sendBack(project), refused(await project.O('close', 'S2'), 'not-reported'), await project.taken(),
      project.report()),
    (project) => project.report({ 'Open points': 'the merge destroys data' }),
  ];
  for (const act of cases) {
    const project = setUp(t);
    const { O, S } = project;
    await project.finished();
    await S.type('hello');
    await S.endTurn();
    await project.agree();
    await act(project);
    refused(await O('close', 'S2'), 'closure-needed');
    assert.deepEqual(project.states(), ['reported', 'done']);
    assert.equal(project.notices('closure-needed')[0].recipient, 'S2');
    await project.agree();
    ok(await O('close', 'S2'));
    project.closed();
  }
  // A question still open when the new report comes does not count either.
  const asked = setUp(t);
  await asked.finished();
  await asked.S.type('hello');
  const question = JSON.parse(ok(await asked.S.jorch('gate', 'ask', 'closure')).stdout);
  await asked.report({ Frictions: 'one more' });
  await asked.S.answer(question, 'Close it (Recommended)');
  await asked.S.endTurn();
  refused(await asked.O('close', 'S2'), 'closure-needed');
  // The same for a run that is not done.
  const project = setUp(t);
  await project.launch();
  await project.report(BLOCKED);
  await project.agree();
  await sendBack(project);
  await project.report({ ...BLOCKED, Verdict: 'question', 'Open points': 'which port?' });
  refused(await project.O('close', 'S2'), 'not-done');
  assert.deepEqual(project.states(), ['reported', 'running']);
});

test('the human writes in a conversation whose start was lost: they are seen all the same', async (t) => {
  const project = setUp(t);
  const { O, S, fixture } = project;
  await project.finished();
  const { harness_id: id } = project.session();
  await S.clear();
  fixture('DELETE FROM transcript WHERE instr(path, ?) = 0', id);
  fixture("UPDATE session SET harness_id = ? WHERE address = 'S2'", id);
  await S.type('stop, I am still here');
  await S.endTurn();
  refused(await O('close', 'S2'), 'closure-needed', /: human\./);
  assert.notEqual(project.session().harness_id, id, 'a resume would go on with the former one');
});

test('a harness that is dead has no turn: its run is closed, even when no resume can succeed', async (t) => {
  const project = setUp(t);
  const { O, S, fixture } = project;
  await project.finished();
  await S.type('go on', { origin: 'peer' });
  refused(await O('close', 'S2'), 'turn-running');
  const log = await S.detach();
  await S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  fixture('UPDATE notice SET handled = 1');
  assert.match(ok(await O('wait')).stdout, /\nNext: jorch close S2, or jorch resume S2 .*the human runs jorch abandon S2\n/);
  refused(await O('close', 'S2'), 'turn-running', /jorch resume S2/); // what began that turn may be nowhere else
  project.fake.set({ start: 'die' });
  refused(await O('resume', 'S2'), 'start-failed');
  assert.match(ok(await O('status')).stdout, /\n {2}closure: jorch close S2\nslots: 1 of 3, held by S2 \(hello\)\nready, no go: other \(q\.md\)\n$/);
  // Only the turn is over: work not committed is still work.
  writeFileSync(join(project.path(), 'half.txt'), 'x');
  refused(await O('close', 'S2'), 'in-flight', /half\.txt/);
  rmSync(join(project.path(), 'half.txt'));
  ok(await O('close', 'S2'));
  project.closed();
  const size = readFileSync(log).length;
  await pause(100);
  assert.equal(readFileSync(log).length, size, 'what it left still writes');
});

test('a turn that begins while a live harness is being stopped refuses the closure', async (t) => {
  const project = setUp(t);
  await project.finished();
  const closing = project.O('close', 'S2', { POINT: 'stopped:SIGSTOP' });
  await paused(closing);
  assert.equal(project.seen(), 'interrupted');
  project.fixture("UPDATE session SET turn = 1 WHERE address = 'S2'"); // its hook came first, the words were never written
  closing.child.kill('SIGCONT');
  refused(await closing, 'turn-running');
  refused(await project.O('close', 'S2'), 'turn-running', /jorch resume S2/); // the harness is dead now, and by whose hand
  assert.ok(existsSync(project.path()));
  ok(await project.O('resume', 'S2'));
  await project.started('S2', 2);
  await project.S.endTurn();
  ok(await project.O('close', 'S2'));
  project.closed();
});

test('a live harness of which jorch hears nothing is not a dead one: no closure', async (t) => {
  // An abandon killed once it has taken the rights away: the hooks of the human who goes on are all refused.
  const project = setUp(t);
  await project.finished();
  assert.equal((await project.H('abandon', 'S2', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.equal(project.seen(), 'interrupted');
  refused(await project.O('close', 'S2'), 'turn-running', /the human runs jorch abandon S2/);
  // Resumed, it cannot tell what was typed meanwhile, in a conversation that nobody has told of.
  ok(await project.O('resume', 'S2'));
  await until('the start of the resumed harness', () => project.session().turn === 1 && !project.session().holder);
  await project.S.endTurn();
  refused(await project.O('close', 'S2'), 'closure-needed');
  ok(await project.H('abandon', 'S2'));
  project.closed({ kept: true });
  // A start that has claimed its window, then says nothing past its deadline.
  const other = setUp(t);
  await other.finished();
  other.fixture("UPDATE session SET holder = process, deadline = 0, turn = NULL, background = NULL WHERE address = 'S2'");
  assert.equal(other.seen(), 'interrupted');
  refused(await other.O('close', 'S2'), 'turn-running');
  // A resume in progress, whose window has claimed nothing yet.
  const start = "UPDATE session SET holder = ?, deadline = ?, process = NULL WHERE address = 'S2'";
  other.fixture(start, identity(), Date.now() + 60_000);
  refused(await other.O('close', 'S2'), 'turn-running');
});

test('once the human has chosen to abandon, a closure does not do something else', async (t) => {
  const project = setUp(t);
  const { O } = project;
  await failTwice(project, 'Abandon the plan');
  await project.report(BLOCKED);
  await project.agree();
  refused(await O('close', 'S2'), 'already-decided', /"Abandon the plan": jorch abandon S2/);
  assert.deepEqual(project.states(), ['reported', 'running']);
  ok(await O('abandon', 'S2'));
  assert.deepEqual(project.states(), ['closed', 'abandoned']);
});

test('work committed once the plan is done: the refusal says what to do, and it leads to the closure', async (t) => {
  const project = setUp(t);
  const { O, S, git } = project;
  await project.finished();
  const head = git('-C', project.path(), 'rev-parse', 'HEAD');
  project.commit({ 'src/late.js': 'x\n' });
  refused(await O('close', 'S2'), 'in-flight', /jorch ack S2 --send-back <reason>.*missing from dev/);
  ok(await O('ack', 'S2', '--send-back', 'drop what came after the merge'));
  await project.taken();
  git('-C', project.path(), 'reset', '-q', '--hard', head);
  await project.report();
  await S.endTurn();
  ok(await O('close', 'S2'));
  project.closed();
});

test('a conversation that cannot be read counts after every yes: the refusal names the way out', async (t) => {
  const project = setUp(t);
  const { O, H, S } = project;
  await project.finished();
  appendFileSync(project.one('SELECT path FROM transcript').path, '{"type":"assis\n'); // cut by the death of the harness
  await project.agree();
  await S.endTurn();
  refused(await O('close', 'S2'), 'closure-needed', /: unknown\..*After a yes: .*the human runs jorch abandon S2\n/);
  ok(await H('abandon', 'S2'));
  assert.deepEqual(project.states(), ['closed', 'done']);
  project.closed({ kept: true });
});

test('a run whose conversation is empty is not closed without the human', async (t) => {
  const project = setUp(t);
  await project.finished();
  writeFileSync(project.one('SELECT path FROM transcript').path, '');
  refused(await project.O('close', 'S2'), 'closure-needed', /: unknown\./);
  assert.deepEqual(project.states(), ['reported', 'done']);
});

test('a session closed while its resume goes on is not said to go on', async (t) => {
  const project = setUp(t);
  const { O, H, fake } = project;
  await project.finished();
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  fake.set({ start: 'die' });
  const resuming = O('resume', 'S2', { POINT: 'open:SIGSTOP' });
  await paused(resuming);
  await until('the end of the new harness', () => fake.runs().length === 2 && !holds(project.session()));
  ok(await H('close', 'S2'));
  resuming.child.kill('SIGCONT');
  refused(await resuming, 'reservation-lost');
  project.closed();
});

test('status: an error is not shown as a rule, and a human already seen is not recorded again', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.finished();
  await S.type('hello');
  await S.endTurn();
  await project.agree();
  await pause(5);
  await S.type('no, wait', { during: true });
  for (let time = 0; time < 2; time++) assert.match(ok(await O('status')).stdout, /closure: refused: closure-needed: /);
  assert.equal(project.one("SELECT count(*) AS n FROM event WHERE act = 'interactive'").n, 1);
  // It has something to record, and somebody else writes for longer than a command waits.
  project.fixture('UPDATE session SET interactive = 0');
  const other = new DatabaseSync(join(project.state, 'registry.db'));
  t.after(() => other.close());
  other.exec('BEGIN IMMEDIATE');
  const busy = await O('status');
  other.exec('ROLLBACK');
  other.exec('ALTER TABLE report RENAME TO lost'); // only the conditions of the closure read it
  const broken = await O('status');
  assert.deepEqual([busy.code, busy.stdout, broken.code, broken.stdout], [1, '', 1, '']);
  assert.match(broken.stderr, /no such table/);
});

test('the human closes a run that is not done: like an abandon, the work is kept and the go withdrawn', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.launch();
  writeFileSync(join(project.path(), 'half.txt'), 'x');
  await project.report({ Verdict: 'blocked', 'Open points': 'no disk', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' });
  await project.agree();
  refused(await O('close', 'S2'), 'turn-running', /jorch resume S2/); // a turn began, and nothing says that it is over
  await S.endTurn();
  assert.match(ok(await O('close', 'S2')).stdout, new RegExp(`^S2 is closed\\. .*human.*${project.path()}`));
  project.closed({ kept: true });
  assert.equal(readFileSync(join(project.path(), 'half.txt'), 'utf8'), 'x');
  assert.equal(project.plan().state, 'no go');
  assert.equal(project.notices('go-withdrawn')[0].recipient, 'S0');
  // Played again, it removes nothing.
  ok(await O('close', 'S2'));
  project.closed({ kept: true });
});

test('the human closes a run that failed twice: neither its open question nor what runs in the background holds it', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await failTwice(project);
  ok(await S.jorch('gate', 'ask', 'arbitration'));
  await project.report({ Verdict: 'blocked', 'Open points': 'failed twice', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' });
  await project.agree();
  await S.endTurn([{ id: 'a1', type: 'agent', status: 'running', description: 'x' }]);
  ok(await O('close', 'S2'));
  project.closed({ kept: true });
  assert.equal(project.plan().state, 'no go');
});

test('a go given after the agreement to close a run that is not done takes it back', async (t) => {
  const project = setUp(t);
  await project.launch();
  await project.report({ Verdict: 'blocked', 'Open points': 'no disk', Integration: 'n/a', SHA: 'n/a', Detail: 'n/a' });
  await project.agree();
  project.go();
  refused(await project.O('close', 'S2'), 'not-done');
  assert.deepEqual(project.states(), ['reported', 'running']);
});

test('what is written between the two readings refuses the closure, and the session is resumed', async (t) => {
  for (const act of [(S) => S.type('wait', { during: true }), (S) => S.queue('wait')]) {
    const project = setUp(t);
    const { O, S } = project;
    await project.finished();
    const closing = O('close', 'S2', { POINT: 'stop:SIGSTOP' });
    await paused(closing);
    await act(S);
    closing.child.kill('SIGCONT');
    refused(await closing, 'closure-needed');
    assert.deepEqual([project.session().state, project.seen()], ['reported', 'interrupted']);
    assert.ok(existsSync(project.path()));
    assert.equal(project.notices('closure-needed').length, 1);
    ok(await O('resume', 'S2'));
    await project.started('S2', 2);
    assert.deepEqual([project.session().state, project.plan().attempts], ['reported', 1]);
    await S.endTurn();
    refused(await O('close', 'S2'), 'closure-needed');
  }
});

test('a command that waits in the background is killed by the closure, which leaves words in the queue: closed', async (t) => {
  const project = setUp(t);
  await project.finished();
  await project.S.endTurn([{ id: 'b1', type: 'shell', status: 'running', description: 'x', command: 'jorch wait' }]);
  ok(await project.O('close', 'S2'));
  project.closed();
  assert.match(readFileSync(project.one('SELECT path FROM transcript').path, 'utf8'), /killed/);
});

test('a crash after each effect of a closure: the next one ends it', async (t) => {
  const points = [
    ['reported', () => ({ POINT: 'stop:SIGKILL' })],
    ['reported', () => ({ POINT: 'stopped:SIGKILL' })],
    ['closed', (project) => deadlyGit(t, 'worktree remove', 'before')],
    ['closed', (project) => deadlyGit(t, 'worktree remove', 'after')],
    ['closed', (project) => deadlyGit(t, 'branch --quiet -D', 'after')],
  ];
  await Promise.all(points.map(async ([state, crash]) => {
    const project = setUp(t);
    await project.finished();
    assert.equal((await project.O('close', 'S2', crash(project))).signal, 'SIGKILL');
    assert.equal(project.session().state, state);
    if (state === 'closed') {
      assert.match(ok(await project.O('status')).stdout, /S2 run HELLO: closed\n[^]*closure: jorch close S2\n/);
      rmSync(project.one('SELECT path FROM transcript').path); // nothing is evaluated again
      project.go('q.md');
      ok(await project.O('launch', 'other'));
    }
    ok(await project.O('close', 'S2'));
    project.closed();
  }));
});

test('git itself killed in the middle of the removal: the next closure ends it, unless something new is there', async (t) => {
  for (const files of ['src/a.js', '.git']) {
    const project = setUp(t);
    const { O, path } = project;
    await project.finished();
    const git = gitBehind(t, `case "$*" in *"worktree remove"*) rm '${path()}/${files}'; kill -9 $PPID; exit 1;; esac`);
    assert.equal((await O('close', 'S2', git)).signal, 'SIGKILL');
    assert.ok(!existsSync(join(path(), files)));
    writeFileSync(join(path(), 'new.txt'), 'x');
    assert.match(ok(await O('close', 'S2')).stdout, /is kept: files not committed[^\n]*: new\.txt\n/);
    rmSync(join(path(), 'new.txt'));
    assert.match(ok(await O('status')).stdout, /files 0, commits 0\n  closure: jorch close S2\n/);
    ok(await O('close', 'S2'));
    project.closed();
  }
});

test('a run stopped by its closure is not told as interrupted, whether its report or the human closes it', async (t) => {
  for (const human of [false, true]) {
    const project = setUp(t);
    const { O, S } = project;
    if (human) { // blocked: only their answer closes it
      await project.launch();
      await project.report(BLOCKED);
      await S.endTurn();
      await project.agree();
    } else await project.finished();
    project.fixture("UPDATE session SET deaf_since = 1 WHERE address = 'S2'"); // idle for long without a wait
    const closing = O('close', 'S2', { POINT: 'stopped:SIGSTOP' });
    await paused(closing);
    assert.equal(project.seen(), 'interrupted');
    ok(await O('status'));
    closing.child.kill('SIGCONT');
    ok(await closing);
    assert.deepEqual(project.notices('interrupted'), []);
  }
});

test('a run whose closure never comes: the death of its harness is told once the delivery delay has passed', async (t) => {
  for (const waits of [false, true]) { // its `jorch wait` may outlive it
    const project = setUp(t);
    await project.finished();
    await project.S.die();
    await until('the end of the harness', () => project.seen() === 'interrupted');
    project.fixture("UPDATE session SET listener = ? WHERE address = ?", identity(), 'S1');
    project.fixture('UPDATE notice SET handled = 1'); // the report was read: nothing else would tell
    if (waits) project.fixture("UPDATE session SET listener = ? WHERE address = 'S2'", identity());
    const events = () => project.one('SELECT count(*) AS n FROM event').n;
    const now = Date.now();
    evaluate(project.registry, now);
    const seen = events();
    evaluate(project.registry, now + 1000);
    evaluate(project.registry, now + DELIVERY_DELAY - 1);
    assert.deepEqual([project.notices('interrupted'), events()], [[], seen]);
    evaluate(project.registry, now + DELIVERY_DELAY);
    assert.match(project.notices('interrupted')[0].text, /Next: jorch close S2, /);
    project.fixture('UPDATE notice SET handled = 1');
    evaluate(project.registry, now + DELIVERY_DELAY + 1000);
    assert.equal(events(), seen + 1, 'told once, and nothing more is written');
  }
});

test('a choice still open does not make a closure that the human agrees to look like an interruption', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.finished();
  const file = join(project.root, 'choice.json');
  const options = ['Red', 'Blue'].map((label) => ({ label, description: 'x' }));
  writeFileSync(file, JSON.stringify({ about: 'S2', subject: 'colour', question: 'Which?', options }));
  ok(await S.jorch('gate', 'ask', 'arbitration', '--file', file));
  await project.agree();
  const closing = O('close', 'S2', { POINT: 'stopped:SIGSTOP' });
  await paused(closing);
  ok(await O('status'));
  closing.child.kill('SIGCONT');
  ok(await closing);
  assert.deepEqual(project.notices('interrupted'), []);
});

test('a harness that dies before the end of its work is told, even with a done report', async (t) => {
  const cases = {
    'at work, no report': (project) => project.launch(),
    'reported, its turn not over': async (project) => (await project.finished(), project.S.type('go on', { origin: 'peer' })),
    'a report that has to be read': async (project) => (await project.finished(), project.fixture('UPDATE report SET acknowledged = 0')),
    'its closure question open': async (project) => {
      await project.finished();
      ok(await project.S.jorch('gate', 'ask', 'closure'));
      await project.S.endTurn();
    },
    'told to ask its closure question': async (project) => {
      await project.finished();
      await project.S.type('fine');
      await project.S.endTurn();
      refused(await project.O('close', 'S2'), 'closure-needed');
    },
  };
  await Promise.all(Object.entries(cases).map(async ([what, reach]) => {
    const project = setUp(t);
    await reach(project);
    await project.S.die();
    await until('the end of the harness', () => project.seen() === 'interrupted');
    ok(await project.O('status'));
    assert.deepEqual(project.notices('interrupted').map(({ object, handled }) => [object, handled]), [['S2', 0]], what);
  }));
});

test('a session resumed or abandoned while it is being closed is not closed', async (t) => {
  for (const verb of ['resume', 'abandon']) {
    const project = setUp(t);
    const { O, H } = project;
    await project.finished();
    const closing = O('close', 'S2', { POINT: 'stopped:SIGSTOP' });
    await paused(closing);
    if (verb === 'resume') {
      ok(await O('resume', 'S2'));
      await project.started('S2', 2);
      await project.S.endTurn();
    } else assert.equal((await H('abandon', 'S2', { POINT: 'stopped:SIGKILL' })).signal, 'SIGKILL');
    closing.child.kill('SIGCONT');
    refused(await closing, verb === 'resume' ? 'session-taken' : 'turn-running');
    assert.equal(project.session().state, 'reported');
    assert.ok(existsSync(project.path()));
  }
});

test('two closures at the same time: one end, nothing left', async (t) => {
  const project = setUp(t);
  await project.finished();
  const first = project.O('close', 'S2', { POINT: 'stopped:SIGSTOP' });
  await paused(first);
  ok(await project.H('close', 'S2'));
  first.child.kill('SIGCONT');
  ok(await first);
  project.closed();
});

test('a removal never loses a commit of a submodule, and a worktree that git will not remove is named', async (t) => {
  const project = setUp(t);
  const { O, git, path } = project;
  const sub = join(project.root, 'sub');
  const local = ['-c', 'protocol.file.allow=always'];
  const who = ['-c', 'user.name=test', '-c', 'user.email=test'];
  git('init', '-q', sub);
  git('-C', sub, ...who, 'commit', '-q', '--allow-empty', '-m', 'x');
  await project.launch();
  git('-C', path(), ...local, 'submodule', 'add', '-q', sub, 'src/lib');
  const lib = join(path(), 'src/lib');
  git('-C', lib, ...who, 'commit', '-q', '--allow-empty', '-m', 'pushed nowhere');
  project.commit({ ...WORK, 'src/b.js': 'b\n' });
  // Merged by hand of the test: a temporary checkout would need the submodule.
  const [base, head] = [git('rev-parse', 'dev'), git('-C', path(), 'rev-parse', 'HEAD')];
  git('update-ref', 'refs/heads/dev', head);
  const merged = `INSERT INTO integration (session, run, state, head, expected, "merge") VALUES ('S2', 1, 'integrated', ?, ?, ?)`;
  project.fixture(merged, head, base, head);
  await project.report({ 'Open points': 'none' });
  ok(await O('ack', 'S2'));
  await project.S.endTurn();
  refused(await O('close', 'S2'), 'in-flight', /no remote/);
  assert.equal(project.session().state, 'reported');

  // Git cannot say: nothing is stopped nor removed.
  const objects = join(git('-C', lib, 'rev-parse', '--absolute-git-dir'), 'HEAD');
  const text = readFileSync(objects, 'utf8');
  writeFileSync(objects, 'broken');
  refused(await O('close', 'S2'), 'in-flight', /: git /);
  assert.match(ok(await O('status')).stdout, /files unknown, commits unknown\n/);
  writeFileSync(objects, text);
  assert.deepEqual(project.fake.groups(), ['S2-1']);

  git('-C', lib, 'push', '-q', 'origin', 'HEAD:refs/heads/kept');
  git('-C', lib, 'fetch', '-q');
  git('worktree', 'lock', path());
  assert.match(ok(await O('close', 'S2')).stdout, new RegExp(`^S2 is closed, but ${path()} is kept: [^]*lock[^]*jorch close S2\nused: [^\n]+\n$`));
  assert.equal(project.session().state, 'closed');
  git('worktree', 'unlock', path());
  ok(await O('close', 'S2'));
  project.closed();
});

test('the worktree kept by a failed start is not removed by a closure, which names it', async (t) => {
  const project = setUp(t);
  project.fake.set({ start: 'silent' });
  project.go();
  const launching = project.O('launch', 'hello');
  await until('the harness', () => project.fake.runs().length === 1);
  writeFileSync(join(project.path(), 'work.txt'), 'x');
  project.expire();
  refused(await launching, 'start-failed');
  assert.match(ok(await project.O('close', 'S2')).stdout, new RegExp(`^S2 is closed\\. Only the human .*${project.path()}`));
  project.closed({ kept: true });
  assert.equal(ok(await project.O('status')).stdout, 'S1 JORCH: active, no wait\n  context: unknown\nslots: 0 of 3\nplan hello has its go and waits: jorch launch hello\nready, no go: other (q.md)\n');
});

test('killed with files not committed: interrupted, then resumed at the same place, and nothing old can act', async (t) => {
  const project = setUp(t);
  const { O, S, fake } = project;
  await project.launch();
  writeFileSync(join(project.path(), 'half.txt'), 'not committed');
  refused(await O('resume', 'S2'), 'not-interrupted', /jorch abandon S2/);
  const log = await S.detach();
  await S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  assert.match(ok(await O('status')).stdout, /S2 run HELLO: active, interrupted\n.*1 of 5 attempts[^]*files 1/);
  assert.equal(project.one('SELECT state FROM session WHERE address = ?', 'S2').state, 'active', 'never stored');
  assert.ok(fake.groups().includes('S2-1'), 'its detached child lives');

  assert.match(ok(await O('resume', 'S2')).stdout, /^S2 goes on/);
  await project.started('S2', 2);
  const size = readFileSync(log).length;
  await pause(100);
  assert.equal(readFileSync(log).length, size, 'the old child still writes');
  assert.deepEqual(fake.groups(), ['S2-2']);
  assert.equal(readFileSync(join(project.path(), 'half.txt'), 'utf8'), 'not committed');
  const [first, second] = fake.runs();
  assert.deepEqual([second.cwd, second.id, second.resumed], [first.cwd, first.id, true]);
  assert.match(second.prompt, /S2 .*resumed.*hello[^]*jorch:run/);
  assert.deepEqual([...project.states(), project.plan().attempts], ['active', 'running', 2]);
  const old = { ...fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
  refused(await project.jorch(['task', 'start'], { env: old }), 'old-attempt');
  // The prompt of the resume is not a word of the human.
  assert.match(ok(await O('status')).stdout, /interactive: no\n/);
  refused(await S.jorch('resume', 'S2'), 'not-orchestrator');
});

// Work that no end of a harness may lose: a commit, a file changed since, and one in no commit. Returns what checks that all
// of it is there.
function unfinished(project) {
  const head = project.commit(WORK);
  writeFileSync(join(project.path(), 'src/a.js'), 'changed\n');
  writeFileSync(join(project.path(), 'half.txt'), 'x');
  return () => {
    assert.equal(project.git('-C', project.path(), 'rev-parse', 'HEAD'), head);
    assert.equal(project.git('-C', project.path(), 'status', '--porcelain'), 'M src/a.js\n?? half.txt');
    assert.equal(readFileSync(join(project.path(), 'src/a.js'), 'utf8'), 'changed\n');
  };
}

test('two resumes at the same time: one harness, one refusal, and nobody is told of an interruption', async (t) => {
  const project = setUp(t);
  const { O, H, fake } = project;
  await project.launch();
  const kept = unfinished(project);
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  project.fixture('UPDATE notice SET handled = 1');
  fake.set({ hold: true });
  const both = [O('resume', 'S2'), H('resume', 'S2')];
  refused(await Promise.race(both), 'not-interrupted');
  const waiting = O('wait');
  assert.equal(await Promise.race([waiting, pause(1200, 'silent')]), 'silent');
  waiting.child.kill('SIGKILL');
  fake.set({});
  const results = await Promise.all(both);
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 3]);
  assert.deepEqual(fake.runs().map(({ attempt }) => attempt), [1, 2]);
  assert.deepEqual([project.plan().attempts, project.notices('interrupted')], [2, []]);
  assert.deepEqual(fake.groups(), ['S2-2']);
  kept();
});

test('a resume whose harness ends before its start: refused, and interrupted again, nothing lost', async (t) => {
  const project = setUp(t);
  const { O, fake } = project;
  await project.launch();
  const kept = unfinished(project);
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  fake.set({ start: 'die' });
  refused(await O('resume', 'S2'), 'start-failed');
  assert.equal(project.seen(), 'interrupted');
  assert.deepEqual(project.states(), ['active', 'running']);
  kept();
});

test('a resume whose command is missing uses no attempt of the go, and the session stays interrupted', async (t) => {
  const project = setUp(t);
  await project.launch();
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  project.fake.set({ command: join(project.root, 'none') });
  refused(await project.O('resume', 'S2'), 'start-failed', /ENOENT, tried for 10 seconds\. No attempt of the go is used/);
  assert.deepEqual([project.plan().attempts, project.seen(), existsSync(project.path())], [1, 'interrupted', true]);
  // Its launcher killed, the reason is read by nobody, and the next start removes it.
  const resume = project.O('resume', 'S2');
  await until('the claim', () => project.session().attempt === 3 && project.session().process);
  resume.child.kill('SIGKILL');
  const failure = join(project.state, 'out', 'S2', 'failure.txt');
  await until('the reason', () => existsSync(failure));
  await until('the end of the window', () => project.seen() === 'interrupted');
  project.fake.set({});
  ok(await project.O('resume', 'S2'));
  assert.deepEqual([project.plan().attempts, existsSync(failure)], [2, false]);
});

test('a resume killed before the claim, silent, or killed after the claim: interrupted again, nothing lost', async (t) => {
  for (const [options, point] of [[{ hold: true }, 'open:SIGKILL'], [{ start: 'silent' }, ''], [{ start: 'silent' }, 'open:SIGSTOP']]) {
    const project = setUp(t);
    const { O, S, fake } = project;
    await project.launch();
    const kept = unfinished(project);
    await S.die();
    await until('the end of the harness', () => project.seen() === 'interrupted');
    fake.set(options);
    const resuming = O('resume', 'S2', { POINT: point });
    if (options.hold) assert.equal((await resuming).signal, 'SIGKILL');
    else {
      await until('the silent harness', () => fake.runs().length === 2);
      if (point) resuming.child.kill('SIGKILL');
      assert.equal(project.seen(), null, 'a start in progress');
      project.expire();
      if (!point) refused(await resuming, 'start-failed');
    }
    assert.equal(project.seen(), 'interrupted');
    assert.deepEqual(project.states(), ['active', 'running']);
    assert.equal(project.one('SELECT live FROM run').live, 1);
    assert.equal(readFileSync(join(project.path(), 'half.txt'), 'utf8'), 'x');
    kept();
    fake.set({});
    if (options.hold) { // left alone, the window of the killed resume starts no harness, and ends
      await until('the end of the late window', () => fake.groups().length === 0);
      assert.equal(fake.runs().length, 1);
      assert.equal(project.seen(), 'interrupted');
    }
    ok(await O('resume', 'S2'));
    await project.started('S2', 3);
    assert.equal(project.seen(), null);
    assert.deepEqual(fake.groups(), ['S2-3']);
    assert.equal(fake.runs().length, options.hold ? 2 : 3);
    kept();
  }
});

test('a resume whose harness reports at the last moment is a resume', async (t) => {
  const project = setUp(t);
  await project.launch();
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  // The window is refused by the adapters although it is there, and the harness reports before anybody looks again.
  const file = join(project.root, 'late.mjs');
  const wait = `const { openRegistry } = await import(${JSON.stringify(new URL('../src/registry.mjs', import.meta.url).href)});`;
  writeFileSync(file, `${wait}
import * as fake from ${JSON.stringify(FAKE)};
export * from ${JSON.stringify(FAKE)};
export const open = (registry, session, more) => {
  fake.open(registry, session, more);
  while (registry.get('SELECT holder FROM session WHERE address = ?', session.address).holder) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  throw new Error('the test said so');
};
`);
  ok(await project.jorch(['resume', 'S2'], { env: { JORCH_ADAPTERS: file } }));
  assert.equal(project.session().attempt, 2);
});

test('no resume without a go, or in a worktree that is no longer its own', async (t) => {
  const project = setUp(t);
  const { O, H, git } = project;
  await project.launch();
  await project.S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  ok(await H('gate', 'withdraw', 'hello'));
  refused(await O('resume', 'S2'), 'no-go');
  assert.equal(project.session().attempt, 1);
  project.go();
  git('-C', project.path(), 'checkout', '-q', '-b', 'mine');
  refused(await O('resume', 'S2'), 'not-owned');
  assert.equal(git('-C', project.path(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'mine');
  project.fake.set({ preflight: 'no-tmux' });
  refused(await O('resume', 'S2'), 'no-tmux');
  assert.equal(project.fake.runs().length, 1);
});

// ---- The orchestrator, dead ----

const dead = (project, address) =>
  until(`the end of ${address}`, async () => !isAlive((await project.session(address)).process));

test('an orchestrator named MAIN by an older version is resumed under that name, which its message says', async (t) => {
  const project = await startProject(t);
  seed(project.registry(), (tx) => tx.run("UPDATE session SET name = 'MAIN' WHERE address = 'S1'"));
  await project.O.die();
  await dead(project, 'S1');
  ok(await project.H('resume', 'S1'));
  const { prompt, args } = project.startedIn('S1')[1];
  assert.match(prompt, /^You are session S1 of jorch, named MAIN, resumed: /);
  assert.equal(args[args.indexOf('--name') + 1], 'S1 MAIN');
  assert.equal((await project.session('S1')).name, 'MAIN');
});

test('a dead orchestrator is resumed by the human: same address, conversation, payer and pending items, and the runs go on', async (t) => {
  const project = await startProject(t);
  const { H, O, S, fake } = project;
  const key = join(project.root, 'key');
  writeFileSync(key, 'false-key-of-the-resume-tests\n', { mode: 0o600 });
  seed(project.registry(), (tx) => tx.run("UPDATE session SET key_file = ? WHERE address = 'S1'", key));
  await project.launch();
  ok(await S.jorch('request', 'JORCH', 'question', '--file', project.text('Which port?')));
  const given = /^notice \d+: request Q1$/m;
  assert.match(ok(await O.jorch('status')).stderr, given);
  const log = await O.detach();
  await O.die();
  await dead(project, 'S1');
  // What the status says is what works.
  const [, address] = ok(await H('status')).stdout.match(/^waits for you, S1: the orchestrator is gone: jorch resume (S\d+), or if that/m);
  assert.match(ok(await H('resume', address)).stdout, /^S1 goes on/);
  const [first, second] = project.startedIn('S1');
  assert.deepEqual([second.id, second.resumed, second.cwd, second.attempt], [first.id, true, first.cwd, 2]);
  assert.match(second.prompt, /^You are session S1 of jorch, named JORCH, resumed: [^]*jorch status\.\nYou only read[^]*jorch:orchestrate/);
  assert.doesNotMatch(second.prompt, /takeover/, 'it has relieved nobody');
  assert.deepEqual(fake.groups(), ['S1-2', 'S2-1']);
  const size = readFileSync(log).length;
  await pause(100);
  assert.equal(readFileSync(log).length, size, 'a child of the dead one still writes');
  assert.match(ok(await O.jorch('status')).stderr, given);
  ok(await O.jorch('answer', '1', '--file', project.text('8080')));
  refused(await project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('gate', 'ask', 'go', 'p.md'), 'old-attempt');
  assert.equal((await project.session('S1')).key_file, key);
  assert.equal(JSON.parse(readFileSync(project.out('settings.json', 'S1'), 'utf8')).apiKeyHelper, `cat '${key}'`);
});

test('an orchestrator is resumed by the human only, once, and not while it lives; what fails leaves it to be resumed again', async (t) => {
  const project = await startProject(t);
  const { H, O, S, fake, repo } = project;
  await project.launch();
  const replace = new RegExp(`the human ends it: jorch start '${repo}' --permission-mode manual --replace$`, 'm');
  refused(await H('resume', 'S1'), 'not-interrupted', replace);
  refused(await O.jorch('resume', 'S1'), 'human-only');
  refused(await S.jorch('resume', 'S1'), 'not-orchestrator');
  for (const verb of ['close', 'abandon', 'reopen']) {
    refused(await H(verb, 'S1'), 'no-run', /jorch resume S1, or if that fails: jorch start/);
  }
  await O.die();
  await dead(project, 'S1');
  refused(await project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('resume', 'S1'), 'human-only');
  fake.set({ start: 'die' });
  refused(await H('resume', 'S1'), 'start-failed');
  const lease = async () => (await project.rows('lease')).map(({ session, state }) => `${session} ${state}`);
  assert.deepEqual([(await project.session('S1')).state, await lease()], ['active', ['S1 active']]);
  fake.set({ claimDelay: 300 });
  const both = await Promise.all([H('resume', 'S1'), H('resume', 'S1')]);
  assert.deepEqual(both.map(({ code }) => code).sort(), [0, 3]);
  refused(both.find(({ code }) => code === 3), 'not-interrupted');
  assert.deepEqual([project.startedIn('S1').map(({ attempt }) => attempt), fake.groups()], [[1, 2, 3], ['S1-3', 'S2-1']]);
  // Replaced, it is over: only the new one is resumed.
  ok(await H('start', repo, '--permission-mode', 'manual', '--replace'));
  refused(await H('resume', 'S1'), 'not-orchestrator', /S1 is not the orchestrator, and S3 holds .*: if it is gone, jorch resume S3/);
  assert.deepEqual(await lease(), ['S1 closed', 'S3 active']);
});

test('at the ceiling the go is withdrawn, and a new one allows the resume again; a plan that is done counts nothing', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  const dies = async () => {
    await S.die();
    await until('the end of the harness', () => project.seen() === 'interrupted');
  };
  await project.launch();
  project.fixture('UPDATE plan SET ceiling = 2');
  await dies();
  ok(await O('resume', 'S2'));
  await project.started('S2', 2);
  await dies();
  ok(await O('gate', 'ask', 'go', 'p.md'));
  answered(project);
  refused(await O('resume', 'S2'), 'ceiling');
  assert.equal(lastGo(project), 'asked', 'what the ceiling takes back leaves the go the human has just given');
  project.fixture("UPDATE gate SET answer = NULL, tool_use = NULL WHERE type = 'go' AND state = 'asked'");
  assert.deepEqual([...project.states(), project.session().attempt], ['active', 'no go', 2]);
  const told = project.notices('go-withdrawn');
  assert.deepEqual(told.map(({ recipient }) => recipient), ['S0', 'S2']);
  assert.match(told[0].text, /2 attempts/);
  refused(await O('resume', 'S2'), 'no-go');

  project.go();
  assert.deepEqual([project.plan().state, project.plan().attempts], ['running', 0]);
  assert.deepEqual(project.notices('go-withdrawn').map(({ handled }) => handled), [1, 1], 'nobody is told any more to stop');
  ok(await O('resume', 'S2'));
  await project.started('S2', 3);
  project.commit(WORK);
  ok(await project.integrate());
  await project.report();
  project.fixture('UPDATE plan SET ceiling = 1');
  await dies();
  ok(await O('resume', 'S2'));
  await project.started('S2', 4);
  assert.deepEqual([...project.states(), project.plan().attempts], ['reported', 'done', 1]);
});

test('a head merged by hand on the trunk: not integrated again, never reported done, and the blocked run is not closed', async (t) => {
  const project = setUp(t);
  const { O, S, git } = project;
  await project.launch();
  const head = project.commit(WORK);
  const base = git('rev-parse', 'dev');
  const merge = git('commit-tree', `${head}^{tree}`, '-p', base, '-p', head, '-m', 'by hand');
  git('update-ref', 'refs/heads/dev', merge);
  refused(await project.integrate(), 'conflict');
  refused(await S.jorch('report', project.write({ Integration: `${base}..${merge}`, SHA: head })), 'not-integrated');
  await project.report(BLOCKED);
  await S.endTurn();
  ok(await O('ack', 'S2'));
  refused(await O('close', 'S2'), 'not-done');
  assert.deepEqual([project.session().state, git('rev-parse', 'dev')], ['reported', merge]);
});

test('killed after the landing: resumed, reported and closed, with one merge', async (t) => {
  const project = setUp(t);
  const { O, S, git } = project;
  await project.launch();
  project.commit(WORK);
  const env = { ...project.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', ...deadlyGit(t, 'update-ref', 'after') };
  const review = join(project.root, 'review.md');
  assert.equal((await project.jorch(['integrate', '--review', review], { env })).signal, 'SIGKILL');
  assert.equal(project.one('SELECT state FROM integration').state, 'prepared');
  await S.die();
  await until('the end of the harness', () => project.seen() === 'interrupted');
  ok(await O('resume', 'S2'));
  await project.started('S2', 2);
  ok(await project.integrate());
  await project.report();
  await S.endTurn();
  ok(await O('close', 'S2'));
  project.closed();
  assert.equal(git('rev-list', '--merges', '--count', 'dev'), '1');
});

test('a go withdrawn then given again to a live harness: same attempt, and the work is merged', async (t) => {
  const project = setUp(t);
  await project.launch();
  project.commit(WORK);
  ok(await project.H('gate', 'withdraw', 'hello'));
  refused(await project.integrate(), 'no-go');
  project.go();
  assert.deepEqual([...project.states(), project.session().attempt], ['active', 'running', 1]);
  ok(await project.integrate());
  assert.deepEqual(project.fake.runs().map(({ attempt }) => attempt), [1]);
});

// The task fails twice, and the human decides.
async function failTwice(project, option) {
  const { S } = project;
  await project.launch();
  for (let i = 0; i < 2; i++) {
    ok(await S.jorch('task', 'start'));
    ok(await S.jorch('task', 'failed', 'no idea'));
  }
  if (option) await project.agree(option, 'arbitration');
}

// A go answered, its row still to come: what the hook leaves in the gate that was just asked.
function answered(project) {
  const sql = "UPDATE gate SET answer = 'Give the go (Recommended)', tool_use = 'later', decided_at = ?";
  project.fixture(`${sql} WHERE type = 'go' AND state = 'asked'`, Date.now());
}
const lastGo = (project) => project.one("SELECT state FROM gate WHERE type = 'go' ORDER BY id DESC").state;

test('a go given after the arbitration holds back the abandon of the orchestrator, not the one of the human', async (t) => {
  for (const option of ['Rewrite the plan (Recommended)', 'Abandon the plan']) {
    const project = setUp(t);
    await failTwice(project, option);
    ok(await project.O('gate', 'ask', 'go', 'p.md'));
    answered(project);
    refused(await project.O('abandon', 'S2'), 'answered', /not judged yet: try later/);
    assert.deepEqual([project.plan().state, project.session().state, lastGo(project)], ['running', 'active', 'asked']);
    ok(await project.H('abandon', 'S2'));
    assert.equal(lastGo(project), 'lapsed');
  }
});

test('a go given after the yes to an early closure holds back that closure', async (t) => {
  const project = setUp(t);
  const { O, S } = project;
  await project.launch();
  await project.report({ Verdict: 'blocked', 'Open points': 'no disk', Detail: 'n/a', Review: 'n/a', Tests: 'none' });
  await S.endTurn();
  await project.agree();
  ok(await O('gate', 'ask', 'go', 'p.md'));
  answered(project);
  refused(await O('close', 'S2'), 'answered', /not judged yet: try later/);
  assert.deepEqual([project.plan().state, lastGo(project)], ['running', 'asked']);
});

test('the second failure, decided by the human, is executed by the orchestrator', async (t) => {
  for (const [option, state] of [['Rewrite the plan (Recommended)', 'no go'], ['Abandon the plan', 'abandoned']]) {
    const project = setUp(t);
    const { O, S } = project;
    await failTwice(project);
    refused(await O('abandon', 'S2'), 'human-only');
    await project.agree(option, 'arbitration');
    refused(await S.jorch('gate', 'ask', 'arbitration'), 'already-decided', new RegExp(option.slice(0, 7)));
    refused(await S.jorch('abandon', 'S2'), 'not-orchestrator');
    assert.deepEqual(project.states(), ['active', 'running']);

    // It dies between its transactions, and is played again: the decision still stands.
    for (const point of ['stop:SIGKILL', 'stopped:SIGKILL']) {
      assert.equal((await O('abandon', 'S2', { POINT: point })).signal, 'SIGKILL');
      assert.deepEqual(project.states(), ['active', state]);
      assert.equal(project.one("SELECT executed FROM gate WHERE type = 'arbitration'").executed, 0);
      assert.equal(project.seen(), 'interrupted');
    }
    assert.match(ok(await O('abandon', 'S2')).stdout, new RegExp(`^S2 is closed\\. .*${project.path()}`));
    project.closed({ kept: true });
    assert.equal(project.plan().state, state);
    assert.equal(project.one("SELECT executed FROM gate WHERE type = 'arbitration'").executed, 1);

    if (state === 'abandoned') assert.throws(() => project.go(), (error) => error.code === 'plan-over');
    else {
      project.go();
      ok(await O('launch', 'hello'));
      assert.equal(project.session('S3').state, 'active');
    }
  }
});

test('the decision of one session does not abandon another one', async (t) => {
  const project = setUp(t);
  await failTwice(project, 'Abandon the plan');
  project.fixture("UPDATE gate SET session = 'S1' WHERE type = 'arbitration'");
  refused(await project.O('abandon', 'S2'), 'human-only');
  assert.deepEqual(project.states(), ['active', 'running']);
});

test('a go given after the decision takes it back: the orchestrator can no longer abandon, and the gate can be asked again', async (t) => {
  const project = setUp(t);
  await failTwice(project, 'Rewrite the plan (Recommended)');
  assert.equal((await project.O('abandon', 'S2', { POINT: 'stopped:SIGKILL' })).signal, 'SIGKILL');
  project.go();
  refused(await project.O('abandon', 'S2'), 'human-only');
  ok(await project.O('resume', 'S2'));
  await project.started('S2', 3);
  await project.agree('Abandon the plan', 'arbitration');
  ok(await project.O('abandon', 'S2'));
  assert.equal(project.plan().state, 'abandoned');
});

test('abandoned by the human: work kept, go withdrawn, and a new go launches beside the kept branch', async (t) => {
  const project = setUp(t);
  const { O, H, S } = project;
  await project.launch();
  const head = project.commit(WORK);
  writeFileSync(join(project.path(), 'half.txt'), 'x');
  const log = await S.detach();
  refused(await O('abandon', 'S2'), 'human-only');
  assert.match(ok(await H('abandon', 'S2')).stdout, /^S2 is closed\. Only the human/);
  project.closed({ kept: true });
  assert.equal(project.git('rev-parse', 'S2'), head);
  const size = readFileSync(log).length;
  await pause(100);
  assert.equal(readFileSync(log).length, size);
  assert.equal(readFileSync(join(project.path(), 'half.txt'), 'utf8'), 'x');
  assert.deepEqual([project.plan().state, project.session().attempt], ['no go', 2]);
  assert.match(project.notices('go-withdrawn')[0].text, /S2, .* is abandoned\nNext: /);
  refused(await O('launch', 'hello'), 'no-go');
  project.go();
  assert.equal(project.plan().state, 'queued');
  ok(await O('launch', 'hello'));
  assert.deepEqual([project.session('S3').state, existsSync(project.path())], ['active', true]);
});

test('abandoned after a landing that nobody recorded: the orchestrator is told of the merge', async (t) => {
  const project = setUp(t);
  const { H, git } = project;
  await project.launch();
  project.commit(WORK);
  const env = { ...project.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', ...deadlyGit(t, 'update-ref', 'after') };
  await project.jorch(['integrate', '--review', join(project.root, 'review.md')], { env });
  ok(await H('abandon', 'S2'));
  const [notice] = project.notices('go-withdrawn');
  assert.deepEqual([notice.recipient, project.one('SELECT state FROM integration').state], ['S0', 'prepared']);
  assert.ok(notice.text.includes(`merge ${git('rev-parse', 'dev')} stays on the trunk`), notice.text);
});

test('a session that has ended leaves nothing to answer: its report, and what was decided before a new go', async (t) => {
  const project = setUp(t);
  const { O, H } = project;
  await failTwice(project, 'Rewrite the plan (Recommended)');
  await project.report(BLOCKED);
  project.go();
  const decided = () => project.notices('gate-decided').map(({ object, handled }) => [object, handled]);
  assert.deepEqual(decided(), [['G1', 1], ['G2', 1], ['G3', 0]]);
  assert.equal(project.notices('report')[0].handled, 0);
  ok(await H('abandon', 'S2'));
  assert.equal(project.notices('report')[0].handled, 1);
  refused(await O('ack', 'S2'), 'no-report');
});

test('a plan that is done stays done when its session is abandoned', async (t) => {
  const project = setUp(t);
  await project.finished();
  ok(await project.H('abandon', 'S2'));
  assert.deepEqual(project.states(), ['closed', 'done']);
});

test('a new go and a resume during an abandon: it stops there, and the resumed session goes on', async (t) => {
  const project = setUp(t);
  const { O, H, fake } = project;
  await project.launch();
  for (const point of ['stop:SIGSTOP', 'stopped:SIGSTOP']) {
    const { attempt } = project.session();
    const abandoning = H('abandon', 'S2', { POINT: point });
    await paused(abandoning);
    project.go();
    ok(await O('resume', 'S2'));
    await project.started('S2', attempt + 2);
    abandoning.child.kill('SIGCONT');
    refused(await abandoning, 'session-taken');
    assert.deepEqual(project.states(), ['active', 'running']);
    assert.deepEqual(fake.groups(), [`S2-${attempt + 2}`]);
    refused(await project.S.jorch('gate', 'ask', 'arbitration'), 'not-failed-twice'); // under its new number, it acts
  }
});

test('a new go alone during an abandon: the plan is in the queue, and launched', async (t) => {
  const project = setUp(t);
  await project.launch();
  const abandoning = project.H('abandon', 'S2', { POINT: 'stopped:SIGSTOP' });
  await paused(abandoning);
  project.go();
  assert.equal(project.plan().state, 'running');
  assert.match(project.notices('gate-decided').at(-1).text, /if closed, jorch launch hello$/);
  abandoning.child.kill('SIGCONT');
  ok(await abandoning);
  project.closed({ kept: true });
  assert.equal(project.plan().state, 'queued');
  ok(await project.O('launch', 'hello'));
  assert.equal(project.session('S3').state, 'active');
});

test('two abandons at the same time: the last one ends the session, the other says that it was taken', async (t) => {
  const project = setUp(t);
  await project.launch();
  const first = project.H('abandon', 'S2', { POINT: 'stopped:SIGSTOP' });
  await paused(first);
  ok(await project.H('abandon', 'S2'));
  first.child.kill('SIGCONT');
  refused(await first, 'session-taken');
  project.closed({ kept: true });
});

// ---- Sessions without a live run, and reopening ----

// What a talk or a framing reports, its turn over: it has nothing to land.
async function says(project, address = 'S2', changes = {}) {
  const framing = (await project.session(address)).type === 'framing';
  const fields = {
    ...{ Verdict: 'blocked', Integration: 'n/a', SHA: 'n/a', 'Open points': 'to go on tomorrow', Detail: 'n/a', Frictions: 'none' },
    ...{ Review: 'n/a', Tests: 'n/a', ...(framing && { Plan: 'n/a' }), ...changes },
  };
  const file = project.out('report.md', address);
  writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
  ok(await project.harness(address).jorch('report', file));
  await project.harness(address).endTurn();
}
const agree = (project, address = 'S2') => project.gate(project.harness(address), 'Close it (Recommended)', 'closure');
const heard = (project, address = 'S2') =>
  until(`the start of ${address}`, async () => (await project.session(address)).turn === 1);
const close = (project, address = 'S2') => project.O.jorch('close', address);
async function reopen(project, address = 'S2') {
  ok(await project.H('reopen', address));
  await heard(project, address);
}
const stored = async (project, address = 'S2') => (await project.session(address)).state;

test('a talk or a framing closes on its closure gate only, given on its current report', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] }); // without them, a framing does not start
  const project = await startProject(t, { 'jorch.json': documents });
  const { H } = project;
  ok(await H('talk', 'CHAT'));
  ok(await H('frame', 'IDEA', 'say goodbye'));
  for (const address of ['S2', 'S3']) {
    await heard(project, address);
    await says(project, address);
    const before = await project.session(address);
    refused(await close(project, address), 'closure-needed', /only its closure gate|closure gate closes it/);
    assert.equal((await project.session(address)).state, before.state);
    assert.equal(project.left(address).folder, true);
    await agree(project, address);
    await project.harness(address).endTurn();
    // A second report, which the human has not read.
    await says(project, address, { Verdict: 'question', 'Open points': 'which word?' });
    refused(await close(project, address), 'closure-needed');
    await agree(project, address);
    await project.harness(address).endTurn();
    ok(await close(project, address));
    assert.deepEqual(project.left(address), NOTHING);
  }
});

test('a talk with work that is not landed closes, and keeps it; reopened, it reports and closes again', async (t) => {
  const project = await startProject(t);
  ok(await project.H('talk', 'CHAT'));
  await heard(project);
  project.commit({ 'notes.md': 'kept\n' });
  project.write({ 'draft.md': 'not committed\n' });
  await says(project);
  await agree(project);
  await project.harness('S2').endTurn();
  assert.match(ok(await close(project)).stdout, /^S2 is closed\. Only the human removes what is kept: .*S2 and its branch/);
  assert.deepEqual(project.left(), KEPT);

  // Two at once: one harness.
  const both = await Promise.all([project.H('reopen', 'S2'), project.H('reopen', 'S2')]);
  assert.deepEqual(both.map(({ code }) => code).sort(), [0, 3], both.map(({ stderr }) => stderr).join());
  await heard(project);
  assert.equal(project.startedIn('S2').length, 2);
  assert.partialDeepStrictEqual(project.startedIn('S2')[1], { resumed: true, id: project.startedIn('S2')[0].id });
  refused(await project.H('reopen', 'S2'), 'not-closed');
  refused(await project.O.jorch('reopen', 'S2'), 'human-only');
  refused(await project.H('reopen', 'S1'), 'no-run', /jorch start/);
  refused(await close(project), 'not-reported'); // the former report no longer counts
  await says(project);
  await agree(project);
  await project.harness('S2').endTurn();
  ok(await close(project));
  assert.equal(project.read('draft.md'), 'not committed\n');
  assert.equal(await stored(project), 'closed');
});

test('an agreement not carried out before a reopening closes nothing after it', async (t) => {
  const project = await startProject(t);
  ok(await project.H('talk', 'CHAT'));
  await heard(project);
  await says(project);
  await agree(project);
  ok(await project.H('abandon', 'S2'));
  const agreed = async () => (await project.rows('gate')).at(-1);
  assert.partialDeepStrictEqual(await agreed(), { decision: 'close', executed: 0 });
  await reopen(project);
  assert.partialDeepStrictEqual(await agreed(), { executed: 1 });
  await says(project);
  refused(await close(project), 'closure-needed');
});

test('a reopening killed or failing leaves the session closed, and removes only what it recreated', async (t) => {
  const project = await startProject(t);
  const { H, git, fake, path } = project;
  ok(await H('talk', 'CHAT'));
  await heard(project);
  project.commit({ 'notes.md': 'kept\n' });
  ok(await H('abandon', 'S2'));
  // A clean worktree kept from before stays too: nothing of it was made by the reopening that fails.
  fake.set({ start: 'die' });
  refused(await H('reopen', 'S2'), 'start-failed');
  assert.deepEqual([project.left(), await stored(project)], [KEPT, 'closed']);
  assert.ok(!(await project.rows('notice')).some((row) => row.kind === 'worktree-kept'));
  fake.set({});
  project.write({ 'draft.md': 'not committed\n' });
  const intact = async () => {
    ok(await H('status'));
    assert.equal(await stored(project), 'closed');
    assert.equal(project.read('draft.md'), 'not committed\n');
  };
  // Before the claim, then after it.
  assert.equal((await H('reopen', 'S2', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.equal(await stored(project), 'launched');
  await intact();
  fake.set({ start: 'silent' });
  const before = project.startedIn('S2').length;
  const reopening = H('reopen', 'S2');
  await until('the claim', () => project.startedIn('S2').length > before); // the window claims before its harness runs
  reopening.child.kill('SIGKILL');
  await reopening;
  process.kill(project.startedIn('S2').at(-1).pid, 'SIGKILL');
  await until('the end of the harness', () => !project.left().groups);
  await intact();
  fake.set({ start: 'die' });

  // The branch without its worktree is used as it is, and stays when the reopening fails.
  const head = git('rev-parse', 'S2');
  git('worktree', 'remove', '--force', path());
  refused(await H('reopen', 'S2'), 'start-failed');
  assert.deepEqual([project.left().folder, git('rev-parse', 'S2'), await stored(project)], [false, head, 'closed']);
  fake.set({});
  await reopen(project);
  assert.deepEqual([project.inTree('S2', 'rev-parse', 'HEAD'), project.read('notes.md')], [head, 'kept\n']);

  // Neither: both are made again, and both go when that fails.
  ok(await H('abandon', 'S2'));
  git('worktree', 'remove', '--force', path());
  git('branch', '-D', 'S2');
  fake.set({ start: 'die' });
  refused(await H('reopen', 'S2'), 'start-failed');
  assert.deepEqual(project.left(), NOTHING);
});

test('a reopened run has no plan: nothing done to it touches the one that carries it now', async (t) => {
  const project = await startProject(t);
  const { H, git, fake } = project;
  const [former, carrier] = [project.harness('S2'), project.harness('S3')];
  await project.launch();
  project.commit({ 'notes.md': 'first try\n' });
  ok(await H('abandon', 'S2'));
  await project.go();
  ok(await project.O.jorch('launch', 'hello'));
  const carried = async () => ({ ...(await project.plan()), runs: (await project.rows('run')).map((row) => row.live) });
  const before = await carried();
  assert.partialDeepStrictEqual(before, { state: 'running', attempts: 1, runs: [0, 1] });
  const same = async (what) => assert.deepEqual(await carried(), before, what);

  fake.set({ start: 'die' });
  git('worktree', 'remove', '--force', project.path());
  refused(await H('reopen', 'S2'), 'start-failed');
  await same('a reopening that fails');
  fake.set({});
  await reopen(project);
  await same('a reopening');
  assert.match(project.startedIn('S2').at(-1).prompt, /run is over.*\n.*jorch:run/);
  await former.failTurn('overloaded');
  assert.ok(!(await project.rows('notice')).some((row) => row.kind === 'turn-failed'), 'the human is there');
  refused(await former.jorch('task', 'start'), 'no-run');
  writeFileSync(project.out('review.md'), 'Verdict: no finding, commit 0\n');
  refused(await project.integrate(), 'no-run', /lands nothing/);

  await former.die();
  await until('the end of the harness', () => !project.left().groups);
  ok(await project.O.jorch('resume', 'S2'));
  await heard(project);
  await same('a resume, without a go of its own');
  await says(project, 'S2', { Verdict: 'done', 'Open points': 'none', Review: 'n/a' });
  assert.match(ok(await project.O.jorch('ack', 'S2')).stdout, /moves the session on/);
  refused(await close(project), 'closure-needed');
  await agree(project);
  await former.endTurn();
  await says(project, 'S2', { Verdict: 'question', 'Open points': 'which word?' }); // the human has not read this one
  refused(await close(project), 'closure-needed');
  await agree(project);
  await former.endTurn();
  ok(await close(project));
  await same('its closure');
  assert.equal((await stored(project, 'S3')), 'active');

  await reopen(project);
  ok(await H('abandon', 'S2'));
  await same('its abandon');
  await project.ready(undefined, 'S3');
  ok(await project.integrate('S3'));
  ok(await project.report({}, 'S3'));
  await carrier.endTurn();
  ok(await close(project, 'S3'));
  assert.equal((await project.plan()).state, 'done');
});

test('a worktree made again for a run that was merged starts from its last merge', async (t) => {
  const project = await startProject(t);
  await project.launch();
  await project.finish();
  ok(await close(project));
  assert.deepEqual(project.left(), NOTHING);
  const [{ merge }] = (await project.rows('integration')).filter((row) => row.state === 'integrated');
  await reopen(project);
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), merge);
});

test('a session reopened after a removal that was stopped has its whole worktree', async (t) => {
  const project = await startProject(t);
  await project.launch();
  await project.finish();
  const git = gitBehind(t, `case "$*" in *"worktree remove"*) rm '${project.path()}/.git'; kill -9 $PPID; exit 1;; esac`);
  assert.equal((await project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('close', 'S2', git)).signal, 'SIGKILL');
  assert.equal(await stored(project), 'closed');
  await reopen(project);
  assert.equal(project.inTree('S2', 'status', '--porcelain'), '');
  assert.equal(project.inTree('S2', 'rev-parse', '--abbrev-ref', 'HEAD'), 'S2');
});

test('a session that cannot be released stays shown as failed, and stops neither status nor another start', async (t) => {
  const project = await startProject(t);
  const { H, fake } = project;
  assert.equal((await H('talk', 'CHAT', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  fake.set({ stuck: 'S2' });
  const shown = ok(await H('status')).stdout;
  assert.match(shown, /S2 talk CHAT: launched, failed-start\n[^]*S2 cannot be released: the group of S2 does not stop/);
  ok(await H('talk', 'MORE'));
  ok(await H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  assert.equal(await stored(project), 'launched');
  fake.set({});
  ok(await H('status'));
  assert.equal(await stored(project), 'closed');
});

// ---- The former orchestrator ----

const CLOSE_IT = 'Close it (Recommended)';
const closure = (project, by, of, option = CLOSE_IT) => project.gate(project.harness(by), option, 'closure', '--session', of);
async function relieve(project, from, to) {
  ok(await project.harness(from).jorch('handover', '--note', project.text('x')));
  await project.harness(from).endTurn();
  return ok(await project.harness(to).jorch('takeover'));
}
const gatesDecided = async (project) => (await project.rows('notice'))
  .filter(({ kind, handled }) => kind === 'gate-decided' && !handled).map(({ object }) => object);

test('a yes to close the former orchestrator is carried out by whoever holds the job then, on its own processes only', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  // The go of a need given in S1, which nobody has launched: it is for the role, and outlives S1.
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'PORT', '--need', 'Which port?');
  await relieve(project, 'S1', 'S2');
  const N = project.harness('S2');
  refused(await N.jorch('close', 'S1'), 'closure-needed', /jorch gate ask closure --session S1.*jorch close S1/);
  const lines = ok(await H('status')).stdout.split('\n');
  const at = lines.indexOf('S1 JORCH: relieved by S2');
  assert.ok(at > lines.findIndex((line) => line.startsWith('S2 JORCH: active')), lines.join('\n'));
  assert.equal(lines[at + 2], '  closure: jorch close S1');
  const listed = JSON.parse(ok(await H('status', '--json')).stdout).sessions.at(-1);
  assert.partialDeepStrictEqual(listed, { address: 'S1', relievedBy: 'S2', closure: 'jorch close S1' });
  assert.equal(ok(await H('show', 'S0')).stdout, ok(await H('show', 'S2')).stdout);

  await closure(project, 'S2', 'S1');
  const told = await relieve(project, 'S2', 'S3');
  assert.match(told.stderr, /gate-decided G2[^]*run jorch close S1$/m);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2', 'S3-3']);
  // The one that asked is closed before it has carried the yes out: by the human, without a question.
  assert.match(ok(await H('close', 'S2')).stdout, /^S2 is closed: its conversation is kept$/m);
  assert.deepEqual(fake.groups(), ['S1-1', 'S3-3']);
  assert.deepEqual(await gatesDecided(project), ['G1', 'G2'], 'S3 is still told of both');
  ok(await project.harness('S3').jorch('close', 'S1'));
  assert.deepEqual(fake.groups(), ['S3-3']);
  assert.deepEqual(await gatesDecided(project), ['G1'], 'the go is still to be launched');
  assert.equal((await project.session('S1')).state, 'closed');
});

test('"Keep it open" leaves it relieved, and words written there after a yes have the question asked again', async (t) => {
  const project = await startProject(t);
  const { O, H, fake } = project;
  await relieve(project, 'S1', 'S2');
  const N = project.harness('S2');
  const stays = async (words) => {
    refused(await N.jorch('close', 'S1'), 'closure-needed', words);
    assert.equal((await project.session('S1')).state, 'relieved');
    assert.deepEqual(fake.groups(), ['S1-1', 'S2-2']);
  };
  await closure(project, 'S2', 'S1', 'Keep it open');
  await stays(/has not agreed/);
  refused(await O.jorch('launch', 'hello'), 'relieved', /S2 holds the job now/);
  refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S1'), 'relieved');
  await closure(project, 'S2', 'S1');
  await O.clear();
  await O.type('Wait, I was not done there.');
  await stays(/wrote in S1 after the yes: human\. Ask again/);
  await closure(project, 'S2', 'S1');
  await closure(project, 'S2', 'S1', 'Keep it open'); // the later answer is the one that counts
  await stays(/has not agreed/);
  await closure(project, 'S2', 'S1');
  assert.match(ok(await N.jorch('close', 'S1')).stdout, /^S1 is closed/);
  assert.deepEqual(fake.groups(), ['S2-2']);
  assert.match(ok(await N.jorch('close', 'S1')).stdout, /^S1 is closed/, 'run again');
  assert.doesNotMatch(ok(await H('status')).stdout, /^S1 /m);
});

test('the human closes a relieved orchestrator without a question, and it is never brought back', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  await relieve(project, 'S1', 'S2');
  const N = project.harness('S2');
  const by = { CLAUDE_CODE_SESSION_ID: (await project.session('S1')).harness_id };
  const sent = async () => {
    const result = await H('status', by);
    refused(result, 'resumed-by-hand', /S1 does not hold the job: look at S2, and leave this one/);
    assert.doesNotMatch(result.stderr, /jorch start/);
    refused(await H('resume', 'S1'), 'relieved', /S1 has been relieved, and S2 holds .*: if it is gone, jorch resume S2/);
    refused(await H('reopen', 'S1'), 'relieved', /S1 has been relieved: look at S2 for its job/);
  };
  await sent();
  const asked = JSON.parse(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')).stdout);
  assert.match(asked.questions[0].question, /^Close S1, the former orchestrator\? Its conversation is kept\..*jorch show S1$/);
  assert.match(ok(await H('close', 'S1')).stdout, /^S1 is closed/);
  assert.partialDeepStrictEqual((await project.rows('gate'))[0], { target: 'S1', state: 'lapsed' });
  await sent();
  assert.equal(project.startedIn('S1').length, 1);
});

// ---- Several repositories ----

test('a run whose repository has moved is not resumed before the repository is, and loses no attempt', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello') });
  const { O, H, root, plan } = project;
  await project.launch();
  await project.harness('S2').die();
  await dead(project, 'S2');
  const place = project.moveTo(join(root, 'elsewhere'));
  refused(await O.jorch('resume', 'S2'), 'moved', /: repo is no longer in \S+: jorch repo move repo <its new path>$/m);
  assert.equal((await plan()).attempts, 1);
  ok(await H('repo', 'move', 'repo', place));
  ok(await H('resume', 'S2'));
  assert.equal((await plan()).attempts, 2);
});

test('with several repositories, the messages and the refusals of a session give its plan in full, and its own trunk', async (t) => {
  const files = { 'p.md': planText('hello') };
  const project = await startProject(t, files);
  const { O, H, startedIn } = project;
  const web = await addWeb(t, project, files);
  await project.go('web:p.md');
  ok(await O.jorch('launch', 'web:hello'));
  await project.harness('S2').die();
  await dead(project, 'S2');
  ok(await O.jorch('resume', 'S2'));
  assert.match(startedIn('S2')[1].prompt, /^You are session S2 of jorch, resumed\. You run the plan web:hello \(revision /);
  // The go withdrawn: the session is told, with the full name in the place of the key.
  ok(await H('gate', 'withdraw', 'web:hello'));
  const { stderr } = ok(await project.S.jorch('status'));
  assert.match(stderr, /^notice \d+: go-withdrawn web:hello\nthe human has withdrawn the go of plan web:hello\n/m);
  assert.ok(!stderr.includes(web.repo), stderr);
  await project.harness('S2').die();
  await dead(project, 'S2');
  refused(await O.jorch('resume', 'S2'), 'no-go', /: plan web:hello is "no go": /);
  ok(await H('talk', 'CHAT', '--repo', 'web'));
  await project.harness('S3').die();
  await dead(project, 'S3');
  ok(await O.jorch('resume', 'S3'));
  assert.match(startedIn('S3')[1].prompt, /, on the branch S3, made from the trunk dev of web: write nowhere else\.$/m);
});

const GO = 'Give the go (Recommended)';
const ROLE = ['none none', `${MODELS.standard} none`, false]; // the folder of always, and no option

test('each start of a run writes at the level of its last go: a resume, a new go, a reopening', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['tier: deep', 'effort: high'] }) });
  const { O, H } = project;
  const go = (...level) => project.gate(O, GO, 'go', 'p.md', ...level);
  const agent = (tier, effort) => assert.deepEqual(project.level(), ['none none', `${MODELS[tier]} ${effort}`, true]);
  const resume = async () => {
    await project.dies();
    ok(await O.jorch('resume', 'S2'));
    await heard(project);
  };
  await go('--tier', 'fast');
  ok(await O.jorch('launch', 'hello'));
  agent('fast', 'high');
  await resume();
  agent('fast', 'high');
  // Given again without a level, on the same text: what the text says, once resumed.
  await go();
  assert.equal(project.startedIn('S2').length, 2);
  await resume();
  agent('deep', 'high');
  await go('--effort', 'low');
  await resume();
  agent('deep', 'low');
  // Closed, then reopened: its run is over, and its agents keep the level.
  await project.finish();
  ok(await O.jorch('ack', 'S2'));
  ok(await close(project));
  ok(await H('reopen', 'S2'));
  agent('deep', 'low');
  assert.partialDeepStrictEqual(project.startedIn('S2').at(-1), { resumed: true });
});

test('a run whose last go asks no level any more starts with the folder of always', async (t) => {
  const project = await startProject(t);
  await project.gate(project.O, GO, 'go', 'p.md', '--tier', 'deep', '--effort', 'max');
  ok(await project.O.jorch('launch', 'hello'));
  assert.deepEqual(project.level(), ['none none', `${MODELS.deep} max`, true]);
  await project.go();
  await project.dies();
  ok(await project.O.jorch('resume', 'S2'));
  assert.deepEqual(project.level(), ROLE);
  assert.equal(existsSync(project.out('plugin')), false);
});

test('a talk or a framing has its own level, at its start, at a resume and at a reopening, and its agents have theirs', async (t) => {
  const project = await startProject(t, { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) });
  const { O, H } = project;
  ok(await H('talk', 'CHAT', '--tier', 'deep', '--effort', 'high'));
  ok(await H('frame', 'IDEA', 'Tidy the docs.', '--effort', 'low'));
  const need = async (...level) => {
    const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'Why.', ...level)).stdout);
    await O.answer(asked, GO);
    ok(await H('gate', 'list'));
    return ok(await O.jorch('launch', '--gate', asked.questions[0].header.slice(1)));
  };
  await need('--tier', 'fast');
  await need(); // another go on the same need: nothing is left of the former one
  ok(await H('talk', 'PLAIN'));
  const [, agent] = ROLE;
  const levels = { S2: `${MODELS.deep} high`, S3: 'none low', S4: `${MODELS.fast} none`, S5: 'none none', S6: 'none none' };
  const check = () => {
    for (const [address, own] of Object.entries(levels)) assert.deepEqual(project.level(address), [own, agent, false], address);
  };
  check();
  for (const address of Object.keys(levels)) {
    await project.dies(address);
    ok(await O.jorch('resume', address));
  }
  check();
  for (const address of Object.keys(levels)) {
    ok(await H('abandon', address));
    ok(await H('reopen', address));
    assert.equal(project.startedIn(address).length, 3);
  }
  check();
  const [one, two] = [await project.session('S2'), await project.session('S5')];
  assert.deepEqual([one.tier, one.effort, two.tier, two.effort], ['deep', 'high', null, null]);
  assert.deepEqual(project.level('S1'), ROLE, 'the orchestrator has none');
});

test('a talk or a framing has Chrome only when it was asked, at its start, at a resume and at a reopening', async (t) => {
  const files = { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'p.md': planText(), 'q.md': planText('other') };
  const project = await startProject(t, files);
  const { O, H } = project;
  // Those of each start of a session, and no other word of the command.
  const chrome = (address) => project.startedIn(address).map(({ args }) => args.filter((word) => word.endsWith('chrome')).join(' '));
  ok(await H('talk', 'CHAT', '--chrome'));
  ok(await H('frame', 'IDEA', 'Tidy the docs.', '--chrome'));
  const need = async (...more) => {
    const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'Why.', ...more)).stdout);
    await O.answer(asked, GO);
    ok(await H('gate', 'list'));
    return ok(await O.jorch('launch', '--gate', asked.questions[0].header.slice(1)));
  };
  await need('--chrome');
  await need(); // another go on the same need, without: nothing is left of the former one
  ok(await H('talk', 'PLAIN'));
  ok(await H('frame', 'BARE', 'Tidy the docs.'));
  await project.launch(); // S8, a run
  await heard(project, 'S8');
  const asked = { S2: '--chrome', S3: '--chrome', S4: '--chrome', S5: '--no-chrome', S6: '--no-chrome', S7: '--no-chrome' };
  const all = { ...asked, S8: '--no-chrome' };
  const check = (starts) => {
    for (const [address, word] of Object.entries(all)) assert.deepEqual(chrome(address), Array(starts).fill(word), address);
  };
  check(1);
  for (const address of Object.keys(all)) {
    await project.dies(address);
    ok(await O.jorch('resume', address));
  }
  check(2);
  for (const address of Object.keys(all)) {
    ok(await H('abandon', address));
    ok(await H('reopen', address));
  }
  check(3);
  const stored = (await project.rows('session')).map(({ address, chrome: it }) => `${address} ${it}`);
  assert.deepEqual(stored, ['S1 0', 'S2 1', 'S3 1', 'S4 1', 'S5 0', 'S6 0', 'S7 0', 'S8 0']);
  // The session that relieves a run, then the orchestrator: at its start, at a resume, and the one that relieves it.
  await project.launch('q.md', 'other'); // S9
  await heard(project, 'S9');
  ok(await project.harness('S9').jorch('handover', '--note', project.text('Go on.')));
  assert.deepEqual([chrome('S9'), chrome('S10')], [['--no-chrome'], ['--no-chrome']]);
  await project.dies('S1');
  ok(await H('resume', 'S1'));
  await heard(project, 'S1');
  ok(await O.jorch('handover', '--note', project.text('Go on.')));
  assert.deepEqual([chrome('S1'), chrome('S11')], [['--no-chrome', '--no-chrome'], ['--no-chrome']]);
});

test('an API key that would pay refuses Chrome by each way to ask it, before anything is reserved or used', async (t) => {
  const project = await startProject(t, { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) });
  const { O, H, root, repo, git } = project;
  const ask = ['ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'Why.', '--chrome'];
  await project.gate(O, GO, ...ask.slice(1));
  const key = join(root, 'key');
  writeFileSync(key, 'false-key-of-the-chrome-tests\n', { mode: 0o600 });
  const replace = (...more) => H('start', repo, '--permission-mode', 'manual', '--replace', ...more);
  ok(await replace('--api-key-file', key));
  const paid = project.harness('S2');
  await heard(project, 'S2');
  const left = async () => ({
    ...{ sessions: (await project.rows('session')).map(({ address }) => address), worktrees: (await project.rows('worktree')).length },
    gates: (await project.rows('gate')).map(({ id, state, executed }) => `${id} ${state} ${executed}`),
    ...{ branches: git('branch', '--format=%(refname:short)'), trees: project.heads(), groups: project.fake.groups() },
  });
  const before = await left();
  const words = (way) => new RegExp(`^refused: no-chrome: Claude in Chrome needs the login of a subscription, and an API key pays for \
this session: ${way}$`, 'm');
  const without = words('start it without --chrome');
  refused(await H('talk', 'CHAT', '--chrome'), 'no-chrome', without);
  refused(await H('frame', 'IDEA', 'Tidy the docs.', '--chrome'), 'no-chrome', without);
  refused(await paid.jorch('gate', ...ask), 'no-chrome', without);
  refused(await paid.jorch('gate', ...ask, '--announce'), 'no-chrome', without);
  refused(await paid.jorch('launch', '--gate', '1'), 'no-chrome', words('ask the go again without it'));
  assert.deepEqual(await left(), before);
  assert.deepEqual(before.gates, ['1 decided 0']);
  // Without the option the key pays as ever; and once none does, the go given before still serves.
  ok(await H('talk', 'PLAIN'));
  await project.dies('S2');
  ok(await replace());
  await heard(project, 'S4');
  ok(await project.harness('S4').jorch('launch', '--gate', '1'));
  const { args } = project.startedIn('S5')[0];
  assert.ok(args.includes('--chrome'), args.join(' '));
});

test('a talk at a level that cannot be is refused, and leaves nothing', async (t) => {
  const project = await startProject(t);
  const before = (await project.rows('session')).length;
  refused(await project.H('talk', 'CHAT', '--tier', 'huge'), 'plan-tier', /no model for the tier "huge"/);
  refused(await project.H('talk', 'CHAT', '--effort', 'huge'), 'plan-effort', /not "huge"/);
  assert.deepEqual([(await project.rows('session')).length, project.left()], [before, NOTHING]);
});

test('a run whose text is lost is not resumed at another level than the one seen; once over, it is reopened, and that is said', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['tier: deep'] }) });
  const { O, H, repo, git } = project;
  await project.launch();
  await project.dies();
  const revision = git('rev-parse', 'dev:p.md');
  rmSync(join(repo, '.git/objects', revision.slice(0, 2), revision.slice(2)), { force: true });
  refused(await O.jorch('resume', 'S2'), 'no-plan', new RegExp(`cannot read the plan ${revision}`));
  assert.equal((await project.plan()).attempts, 1);
  ok(await H('abandon', 'S2'));
  assert.match(ok(await H('reopen', 'S2')).stderr, new RegExp(`^warning: S2 starts at the usual level: cannot read the plan ${revision}`));
  assert.deepEqual(project.level(), ROLE);
});

// ---- The temporary folder of each session ----

// `fill`: what a session leaves in its folder, folders without their rights of writing included. `there`: the folders of the project.
function folders(project) {
  const parent = join(process.env.TMPDIR, `jorch-${project.registry().id}`);
  const of = (address) => join(parent, address);
  return {
    parent,
    of,
    there: () => (existsSync(parent) ? readdirSync(parent).sort() : []),
    fill(...addresses) {
      for (const address of addresses) {
        const sealed = join(of(address), 'cache', 'sealed');
        mkdirSync(sealed, { recursive: true });
        writeFileSync(join(sealed, 'module'), 'x');
        for (const folder of [sealed, dirname(sealed)]) chmodSync(folder, 0o500);
      }
    },
  };
}
async function talks(project, ...names) {
  for (const [rank, name] of names.entries()) {
    ok(await project.H('talk', name));
    await heard(project, `S${rank + 2}`);
  }
}

test('a closure, one about several, and an abandon remove the folder of their session, and no other', async (t) => {
  const project = await startProject(t);
  const { there, fill, of } = folders(project);
  await talks(project, 'ONE', 'TWO', 'THREE', 'FOUR');
  assert.deepEqual(there(), ['S1', 'S2', 'S3', 'S4', 'S5']);
  fill('S2', 'S3', 'S4', 'S5');
  ok(await project.H('abandon', 'S2'));
  assert.deepEqual(there(), ['S1', 'S3', 'S4', 'S5']);
  for (const address of ['S3', 'S4']) {
    await says(project, address, { Verdict: 'done', 'Open points': 'none' });
    await project.harness(address).endTurn();
  }
  await project.gate(project.O, 'Close them (Recommended)', 'closure', '--all');
  ok(await close(project, 'S3'));
  assert.deepEqual(there(), ['S1', 'S4', 'S5']);
  ok(await close(project, 'S4'));
  assert.deepEqual(there(), ['S1', 'S5']);
  assert.ok(existsSync(join(of('S5'), 'cache', 'sealed', 'module')));
  await says(project, 'S5');
  await agree(project, 'S5');
  await project.harness('S5').endTurn();
  ok(await close(project, 'S5'));
  assert.deepEqual(there(), ['S1']);
});

test('a start that failed removes the folder of its session', async (t) => {
  const project = await startProject(t);
  const { there, fill } = folders(project);
  project.fake.set({ start: 'silent' });
  const starting = project.H('talk', 'CHAT');
  await until('the harness', () => project.startedIn('S2').length === 1);
  fill('S2');
  seed(project.registry(), (tx) => void tx.run("UPDATE session SET deadline = 0 WHERE address = 'S2'"));
  refused(await starting, 'start-failed');
  assert.deepEqual(there(), ['S1']);
});

test('an orchestrator that is replaced, one that is relieved then closed, and a run that is relieved lose their folder', async (t) => {
  const project = await startProject(t);
  const { there, fill } = folders(project);
  const { H, harness, repo } = project;
  await project.launch();
  fill('S1', 'S2');
  await relieve(project, 'S2', 'S3');
  assert.deepEqual(there(), ['S1', 'S3']);
  fill('S3');
  await relieve(project, 'S1', 'S4');
  assert.deepEqual(there(), ['S1', 'S3', 'S4'], 'relieved, it goes on until it is closed');
  ok(await H('close', 'S1'));
  assert.deepEqual(there(), ['S3', 'S4']);
  fill('S4');
  ok(await H('start', repo, '--permission-mode', 'manual', '--replace'));
  assert.deepEqual(there(), ['S3', 'S5']);
  await harness('S3').endTurn();
});

test('a resume finds what was left, and a reopening makes the folder again', async (t) => {
  const project = await startProject(t);
  const { of, fill } = folders(project);
  await talks(project, 'CHAT');
  fill('S2');
  await project.dies();
  ok(await project.H('resume', 'S2'));
  assert.ok(existsSync(join(of('S2'), 'cache', 'sealed', 'module')));
  ok(await project.H('abandon', 'S2'));
  assert.equal(existsSync(of('S2')), false);
  await reopen(project);
  assert.deepEqual(readdirSync(of('S2')), []);
});

test('what a command killed after a closure has left goes with the next start, or the next closure', async (t) => {
  const project = await startProject(t);
  const { there, fill } = folders(project);
  const killed = async (address) => {
    fill(address);
    assert.equal((await project.H('abandon', address, { POINT: 'archive:SIGKILL' })).signal, 'SIGKILL');
    assert.ok(there().includes(address), 'killed before the removal');
  };
  await talks(project, 'ONE', 'TWO', 'THREE');
  await killed('S2');
  ok(await project.H('talk', 'FOUR'));
  assert.deepEqual(there(), ['S1', 'S3', 'S4', 'S5']);
  await killed('S3');
  ok(await project.H('abandon', 'S4'));
  assert.deepEqual(there(), ['S1', 'S5']);
  assert.equal(await stored(project, 'S3'), 'closed');
});

test('a takeover killed after the transfer, run again, removes the folder of the former run', async (t) => {
  const project = await startProject(t);
  const { there, fill } = folders(project);
  await project.launch();
  fill('S2');
  ok(await project.harness('S2').jorch('handover', '--note', project.text('x')));
  await project.harness('S2').endTurn();
  await heard(project, 'S3');
  const { attempt } = await project.session('S3');
  const N = project.as({ JORCH_SESSION: 'S3', JORCH_ATTEMPT: String(attempt) });
  assert.equal((await N('takeover', { POINT: 'archive:SIGKILL' })).signal, 'SIGKILL');
  assert.deepEqual(there(), ['S1', 'S2', 'S3']);
  ok(await N('takeover'));
  assert.deepEqual(there(), ['S1', 'S3']);
});

test('a folder that is closed in the registry stays as long as something runs for its session', async (t) => {
  const project = await startProject(t);
  const { there } = folders(project);
  await talks(project, 'ONE');
  // As `jorch start --replace` does, which records the closure before it stops the processes.
  seed(project.registry(), (tx) => void tx.run("UPDATE session SET state = 'closed' WHERE address = 'S2'"));
  ok(await project.H('talk', 'TWO'));
  assert.deepEqual(there(), ['S1', 'S2', 'S3']);
  await project.dies();
  ok(await project.H('talk', 'THREE'));
  assert.deepEqual(there(), ['S1', 'S3', 'S4']);
});

// Each of these commands sweeps twice, and the second sweep meets what the first one has left.
test('a command that sweeps several times names each folder left once', async (t) => {
  const project = await startProject(t);
  const { of } = folders(project);
  const { repo } = project;
  const stick = (address) => {
    rmSync(of(address), { recursive: true });
    symlinkSync(project.root, of(address));
  };
  const named = (result) => result.stderr.split('\n').filter((line) => line.startsWith('warning: the temporary folder'))
    .map((line) => line.split(', ')[0]).sort();
  const lines = (...addresses) => addresses.map((address) => `warning: the temporary folder of ${address} is not removed`);
  await talks(project, 'ONE');
  stick('S2');
  ok(await project.H('abandon', 'S2'));
  stick('S1');
  // The replaced orchestrator is swept as it is closed, then with all the others.
  assert.deepEqual(named(ok(await project.H('start', repo, '--permission-mode', 'manual', '--replace'))), lines('S1', 'S2'));

  project.fake.set({ start: 'silent' });
  const starting = project.H('talk', 'TWO');
  await until('the harness', () => project.startedIn('S4').length === 1);
  seed(project.registry(), (tx) => void tx.run("UPDATE session SET deadline = 0 WHERE address = 'S4'"));
  // Before it starts, then once it is released.
  const failed = await starting;
  assert.match(failed.stderr, /^refused: start-failed: /m);
  assert.deepEqual(named(failed), lines('S1', 'S2'));
});

test('an abandon that also gives up a handover names each folder left once', async (t) => {
  const project = await startProject(t);
  const { of } = folders(project);
  await project.launch();
  ok(await project.harness('S2').jorch('handover', '--note', project.text('x')));
  rmSync(of('S2'), { recursive: true });
  symlinkSync(project.root, of('S2'));
  const { stderr } = ok(await project.H('abandon', 'S2'));
  assert.equal(await stored(project, 'S3'), 'closed');
  assert.deepEqual(stderr.split('\n').filter((line) => line.startsWith('warning:')),
    [`warning: the temporary folder of S2 is not removed, ${of('S2')}: ${of('S2')} is not a folder of yours`]);
});

test('a folder that cannot be removed, or a link in its place: closed all the same, with one warning that names it', async (t) => {
  const project = await startProject(t);
  const { there, fill, parent, of } = folders(project);
  await talks(project, 'ONE', 'TWO');
  const warnings = (result) => ok(result).stderr.split('\n').filter((line) => line.startsWith('warning:'));
  fill('S2');
  // Root removes from a folder without the right of writing: it abandons S2 with no warning, and only the link is left to see.
  if (process.getuid() === 0) assert.deepEqual(warnings(await project.H('abandon', 'S2')), []);
  else {
    chmodSync(parent, 0o500);
    const [kept, ...more] = warnings(await project.H('abandon', 'S2'));
    assert.ok(kept.startsWith(`warning: the temporary folder of S2 is not removed, ${of('S2')}: `), kept);
    assert.deepEqual([more, await stored(project), there()], [[], 'closed', ['S1', 'S2', 'S3']]);
    chmodSync(parent, 0o700);
  }

  const target = join(project.root, 'target');
  mkdirSync(target);
  writeFileSync(join(target, 'kept'), 'x');
  rmSync(of('S3'), { recursive: true });
  symlinkSync(target, of('S3'));
  assert.deepEqual(warnings(await project.H('abandon', 'S3')),
    [`warning: the temporary folder of S3 is not removed, ${of('S3')}: ${of('S3')} is not a folder of yours`]);
  assert.deepEqual([await stored(project, 'S3'), there(), readdirSync(target)], ['closed', ['S1', 'S3'], ['kept']]);
});

// By the registry itself, which the sweep asks again: the reopening lands between its list and its removal.
test('a session reopened once the sweep has listed it as closed keeps its folder', async (t) => {
  const project = await startProject(t);
  const { there, fill, of } = folders(project);
  await talks(project, 'ONE');
  fill('S2');
  assert.equal((await project.H('abandon', 'S2', { POINT: 'archive:SIGKILL' })).signal, 'SIGKILL');
  const reopening = join(project.root, 'reopening.mjs');
  writeFileSync(reopening, `import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
export * from ${JSON.stringify(FAKE)};
export const living = ({ dir }) => {
  const db = new DatabaseSync(join(dir, 'registry.db'), { timeout: 5000 });
  db.exec("UPDATE session SET state = 'launched' WHERE address = 'S2'");
  db.close();
  return [];
};
`);
  const { JORCH_ADAPTERS } = process.env;
  process.env.JORCH_ADAPTERS = reopening;
  t.after(() => {
    if (JORCH_ADAPTERS === undefined) delete process.env.JORCH_ADAPTERS;
    else process.env.JORCH_ADAPTERS = JORCH_ADAPTERS;
  });
  await removeTmps(project.registry());
  assert.deepEqual([there(), existsSync(join(of('S2'), 'cache', 'sealed', 'module'))], [['S1', 'S2'], true]);
});

const MACHINE = process.env.TMPDIR; // a test may call `alone` several times
// The registry of `removeTmps` alone, with one session, `S1`, whose state `closed()` gives each time it is asked.
function alone(t, closed) {
  const registry = { id: 'x1', get: () => (closed() ? {} : undefined), all: () => [{ address: 'S1' }] };
  const root = tempDir(t);
  const parent = join(root, 'jorch-x1');
  const [folder, aside] = [join(parent, 'S1'), join(parent, 'S1.gone')];
  const before = { ...process.env };
  Object.assign(process.env, { TMPDIR: root, JORCH_ADAPTERS: fileURLToPath(FAKE) });
  t.after(() => {
    process.env.TMPDIR = MACHINE;
    if (before.JORCH_ADAPTERS === undefined) delete process.env.JORCH_ADAPTERS;
    else process.env.JORCH_ADAPTERS = before.JORCH_ADAPTERS;
  });
  const said = t.mock.method(console, 'error', () => {});
  const put = (path, name) => [mkdirSync(path, { recursive: true }), writeFileSync(join(path, name), 'x')];
  const holds = () => (existsSync(parent) ? readdirSync(parent).sort().map((name) => [name, ...readdirSync(join(parent, name))]) : null);
  const warnings = () => said.mock.calls.map(({ arguments: [text] }) => text);
  return { registry, root, parent, folder, aside, put, holds, warnings, sweep: (closing) => removeTmps(registry, closing) };
}

test('the folder renamed aside by a killed command goes with the next call, but not while the session is reopened', async (t) => {
  let closed = false;
  const { folder, aside, put, holds, sweep, warnings } = alone(t, () => closed);
  put(aside, 'former');
  put(folder, 'present'); // a reopening has made it again
  await sweep();
  assert.deepEqual(holds(), [['S1', 'present'], ['S1.gone', 'former']]);
  closed = true;
  await sweep();
  assert.deepEqual([holds(), warnings()], [null, []], 'both, and their parent with the last one');
  put(aside, 'former');
  await sweep();
  assert.equal(holds(), null, 'the aside name alone is looked for too');
});

test('a session reopened while its folder is removed keeps it', async (t) => {
  // Closed when listed, reopened when the sweep comes to it, then while its folder is renamed aside.
  for (const [answers, more] of [[[false], () => {}], [[true, false], () => {}]]) {
    let asked = 0;
    const { folder, put, holds, sweep, warnings } = alone(t, () => (more(), answers[asked++]));
    put(folder, 'present');
    await sweep();
    assert.deepEqual([holds(), warnings(), asked], [[['S1', 'present']], [], answers.length]);
  }
  // Its new folder has something already: what was renamed stays aside, until the next closure.
  let [asked, closed] = [0, true];
  const made = alone(t, () => {
    if (++asked !== 2) return closed;
    made.put(made.folder, 'new');
    return (closed = false);
  });
  made.put(made.folder, 'former');
  await made.sweep();
  assert.deepEqual(made.holds(), [['S1', 'new'], ['S1.gone', 'former']]);
  assert.equal(made.warnings().length, 1);
  assert.ok(made.warnings()[0].startsWith(`warning: the temporary folder of S1 is not removed, ${made.folder} and ${made.aside}: `));
  closed = true;
  await made.sweep();
  assert.equal(made.holds(), null);
});

// One registry object for each command: what one has said silences no other, and no removal.
test('a later sweep of the same command still tries, and a later command says again what is left', async (t) => {
  const { registry, folder, aside, put, holds, sweep, warnings } = alone(t, () => true);
  put(tempDir(t), 'theirs');
  mkdirSync(dirname(folder), { recursive: true });
  symlinkSync(tempDir(t), folder);
  const line = `warning: the temporary folder of S1 is not removed, ${folder}: ${folder} is not a folder of yours`;
  await sweep();
  await sweep('S1');
  assert.deepEqual(warnings(), [line]);
  await removeTmps({ ...registry });
  assert.deepEqual(warnings(), [line, line]);
  rmSync(folder);
  put(aside, 'former');
  await sweep();
  assert.equal(holds(), null);
});

test('nothing is removed through a link, of another user, or while nobody can tell what runs', async (t) => {
  let closed = true;
  const made = alone(t, () => closed);
  const { root, parent, folder, aside, put, holds, sweep, warnings } = made;
  const elsewhere = tempDir(t);
  put(join(elsewhere, 'S1'), 'theirs');
  symlinkSync(elsewhere, parent);
  await sweep();
  assert.deepEqual(warnings(), [], 'a start says it once, when it cannot make its folder');
  closed = false; // a relieved orchestrator, which its takeover names
  await sweep('S1');
  assert.deepEqual(warnings(), []);
  closed = true;
  await sweep('S1');
  assert.deepEqual(warnings(), [`warning: the temporary folder of S1 is not removed: ${parent} is not a folder of yours`]);
  assert.deepEqual(readdirSync(join(elsewhere, 'S1')), ['theirs']);
  rmSync(parent);

  for (const link of [folder, aside]) {
    mkdirSync(parent, { recursive: true });
    symlinkSync(join(elsewhere, 'S1'), link);
    await sweep();
    assert.ok(warnings().at(-1).endsWith(`${link}: ${link} is not a folder of yours`), warnings().at(-1));
    assert.deepEqual(readdirSync(join(elsewhere, 'S1')), ['theirs']);
    rmSync(parent, { recursive: true });
  }

  put(folder, 'present');
  const uid = process.getuid();
  const mocked = t.mock.method(process, 'getuid', () => uid + 1);
  await sweep('S1');
  assert.deepEqual(holds(), [['S1', 'present']]);
  mocked.mock.restore();

  const silent = join(root, 'silent.mjs');
  writeFileSync(silent, `export * from ${JSON.stringify(FAKE)};\nexport const living = () => null;\n`);
  process.env.JORCH_ADAPTERS = silent;
  const before = warnings().length;
  await sweep();
  assert.deepEqual(holds(), [['S1', 'present']]);
  assert.deepEqual(warnings().slice(before), [`warning: the temporary folder of S1 is not removed, ${folder}: cannot see its processes gone`]);
});
