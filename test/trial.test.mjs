// The trial of a work, outside the question of its acceptance: `jorch trial` of the run, `jorch try` of the human, what counts as
// tried, what waits, and what ends it.
import { APPROVED, HUMAN, RUN, accepting, as, refused } from './helpers/gates.mjs';
import { WORK, ok, planText, refused as refusedCommand, startProject, testFile, until } from './helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SILENCE_DELAY, VERSION, cleanEnv, git as gitIn } from '../src/config.mjs';
import { withdraw } from '../src/gates-withdraw.mjs';
import { commitOf } from '../src/git.mjs';
import { showTrial } from '../src/trial.mjs';
import { clock } from '../src/trials.mjs';

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const WHAT = { run: ['true'], look: ['Open the page.'] };

// The run of `accepting`, before any trial of its head. `file(what)`: a file of a trial; `show(what)`: `jorch trial` by the run.
function showing(t) {
  const made = accepting(t);
  made.fixture('DELETE FROM trial');
  let files = 0;
  const file = (what = WHAT) => {
    const path = join(made.root, `trial-${++files}.json`);
    writeFileSync(path, typeof what === 'string' ? what : JSON.stringify(what));
    return path;
  };
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', ...APPROVED };
  return {
    ...made,
    file,
    env,
    show: (what, by = RUN) => showTrial(made.registry, by, file(what)),
    trials: () => made.registry.all('SELECT * FROM trial ORDER BY id'),
    // `jorch try`, typed by the human in a terminal.
    tried: (words = ['S2'], more = {}) => made.jorch(['try', ...words], { env: { ...APPROVED, ...more } }),
    asked: () => made.jorch(['gate', 'ask', 'acceptance'], { env }),
  };
}

test('jorch trial records the head of the run, and prints the message with the command alone in its block', async (t) => {
  const made = showing(t);
  const what = { run: ['node', '/out/try it.mjs'], look: ['It greets by name.', 'An empty name is refused.'], note: 'Not done: the translation.' };
  const { code, stdout, stderr } = await made.jorch(['trial', '--file', made.file(what)], { env: made.env });
  assert.equal(code, 0, stderr);
  assert.equal(stdout, `To try, S2 (hello):

    jorch try S2

- It greets by name.
- An empty name is refused.
Not done: the translation.
It runs: node '/out/try it.mjs'
`);
  const [trial, ...more] = made.trials();
  assert.equal(more.length, 0);
  const { id, at, ...row } = trial;
  assert.ok(at > 0);
  assert.deepEqual({ ...row }, {
    session: 'S2', plan: 1, head: made.head, what: JSON.stringify(what), state: 'open', tried_at: null, tried: null, later_at: null,
    later: null, merge: null, words: null, ended_at: null,
  });
  assert.equal(made.show({ run: ['true'], look: ['One.'] }), 'To try, S2 (hello):\n\n    jorch try S2\n\n- One.\nIt runs: true');
});

test('the file of a trial: each wrong form is refused with what is expected, a secret and a missing one too', (t) => {
  const made = showing(t);
  const long = 'x'.repeat(201);
  const bad = {
    'not JSON': ['{', /is not JSON/], 'a list': ['[]', /is not an object/], 'one more key': [{ ...WHAT, server: 'x' }, /has server/],
    'no run': [{ look: ['a'] }, /wrong "run"/], 'an empty run': [{ ...WHAT, run: [] }, /wrong "run"/],
    'a run that is a text': [{ ...WHAT, run: 'true' }, /wrong "run"/], 'an empty word': [{ ...WHAT, run: ['a', ''] }, /wrong "run"/],
    'too many words': [{ ...WHAT, run: Array(21).fill('a') }, /wrong "run"/],
    'a long command': [{ ...WHAT, run: ['a', 'x'.repeat(299)] }, /wrong "run"/],
    'no point': [{ run: ['a'] }, /wrong "look"/], 'none': [{ ...WHAT, look: [] }, /wrong "look"/],
    'four points': [{ ...WHAT, look: ['a', 'b', 'c', 'd'] }, /wrong "look"/], 'a long point': [{ ...WHAT, look: [long] }, /wrong "look"/],
    'two lines': [{ ...WHAT, look: ['a\nb'] }, /wrong "look"/], 'a number': [{ ...WHAT, look: [1] }, /wrong "look"/],
    'a long note': [{ ...WHAT, note: long }, /wrong "note"/], 'an empty note': [{ ...WHAT, note: ' ' }, /wrong "note"/],
    'a note of two lines': [{ ...WHAT, note: 'a\rb' }, /wrong "note"/],
  };
  for (const [name, [what, words]] of Object.entries(bad)) {
    assert.throws(() => made.show(what), (error) => error.code === 'bad-trial' && words.test(error.message)
      && error.message.includes('it must be { "run": [command, arguments...], "look": [one to 3 points]'), name);
  }
  assert.throws(() => made.show(' '), refused('no-text'));
  assert.throws(() => showTrial(made.registry, RUN, join(made.root, 'none')), refused('no-text'));
  const url = `https://me:${'s3cret'}@localhost`;
  assert.throws(() => made.show({ ...WHAT, look: [url] }), refused('secret'));
  assert.throws(() => made.show(JSON.stringify({ ...WHAT, run: ['a', url] }).replace('@localhost', '\\u0040localhost')), refused('secret'));
  assert.deepEqual(made.trials(), []);
  // The limits themselves are accepted.
  made.show({ run: ['a', 'x'.repeat(298)], look: ['x'.repeat(200), 'b', 'c'], note: 'x'.repeat(200) });
  made.show({ run: Array(20).fill('a'), look: ['a'] });
});

test('jorch trial is refused wherever the question of the acceptance is', (t) => {
  const made = showing(t);
  const { registry, fixture, repo, commit, git, path, work, check, head } = made;
  const no = (code, by = RUN, words = /./) => {
    const before = registry.dump();
    assert.throws(() => made.show(WHAT, by), (error) => error.code === code && words.test(error.message), code);
    assert.deepEqual(registry.dump(), before, `${code} leaves nothing`);
  };
  const clean = () => fixture('DELETE FROM trial');
  no('no-session', HUMAN);
  no('no-run', as('S1'));
  no('old-attempt', as('S2', 0));
  commit({ 'q.md': planText('other') });
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'other', 'q.md', 'running')", repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (2, 'S3', ?, ?)", git('rev-parse', 'dev:q.md'), VERSION);
  no('no-acceptance', as('S3'), /plan other/);

  writeFileSync(join(path, 'left.txt'), 'x');
  no('not-checked', RUN, /left\.txt/);
  rmSync(join(path, 'left.txt'));
  const next = work('2\n');
  clean();
  no('not-checked', RUN, new RegExp(`not checked green at ${next}`));
  check(next);
  clean();

  // Answered, and not judged yet.
  fixture(`INSERT INTO gate (session, type, repo, plan, revision, target, subject, question, options, tool_use, answer)
    VALUES ('S2', 'acceptance', ?, 1, ?, 'hello', ?, 'q', '[]', 't', 'Accept it')`, repo, made.revision(), next);
  no('answered');
  fixture("DELETE FROM gate WHERE type = 'acceptance'");

  fixture("INSERT INTO integration (session, run, state, head) VALUES ('S2', 1, 'integrated', ?)", next);
  no('already-merged');
  fixture('DELETE FROM integration');

  // The trunk has changed the same file.
  const former = git('rev-parse', 'dev');
  commit({ 'work.txt': 'theirs\n' });
  no('merge-conflict');
  git('branch', '-f', 'dev', former);

  // Code that no test covers.
  writeFileSync(join(path, 'code.mjs'), 'export default 1;\n');
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'code']);
  check(commitOf(path, 'HEAD'));
  clean();
  no('no-tests');
  gitIn(path, ['reset', '-q', '--hard', next]);
  check(next);
  clean();

  fixture("UPDATE plan SET state = 'done' WHERE id = 1");
  no('plan-over');
  fixture("UPDATE plan SET state = 'running' WHERE id = 1");
  withdraw(registry, HUMAN, 'hello');
  no('no-go');
  fixture("UPDATE plan SET state = 'running' WHERE id = 1");
  commit({ 'p.md': planText('hello', { acceptance: 'yes', more: 'Changed.' }) });
  no('revision-changed');
  assert.notEqual(next, head);
});

test('the same file for the same commit changes nothing; another file or commit replaces the trial; an ended one is shown anew', (t) => {
  const made = showing(t);
  const { registry, fixture, work, check, repo } = made;
  const states = () => made.trials().map(({ state, what }) => `${state} ${JSON.parse(what).look[0]}`);
  const first = made.show();
  const before = made.trials();
  fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  assert.equal(made.show(), first);
  assert.deepEqual(made.trials().map((row) => ({ ...row })), [{ ...before[0], tried_at: 1, tried: '{"code":0}' }]);
  made.show({ ...WHAT, look: ['Another.'] });
  assert.deepEqual(states(), ['dropped Open the page.', 'open Another.']);
  assert.ok(made.trials()[0].ended_at > 0);
  fixture("UPDATE trial SET state = 'bad' WHERE state = 'open'");
  made.show({ ...WHAT, look: ['Another.'] });
  assert.deepEqual(states(), ['dropped Open the page.', 'bad Another.', 'open Another.']);

  // An acceptance asked about the former commit lapses with the trial of the next one, and one about this commit stays.
  const sql = `INSERT INTO gate (session, type, repo, plan, revision, target, subject, question, options)
    VALUES ('S2', 'acceptance', ?, 1, ?, 'hello', ?, 'q', '[]')`;
  fixture(sql, repo, made.revision(), made.head);
  made.show();
  const gate = () => registry.get("SELECT state FROM gate WHERE type = 'acceptance'").state;
  assert.equal(gate(), 'asked');
  const next = check(work('2\n'));
  fixture('DELETE FROM trial WHERE head = ?', next);
  made.show();
  assert.equal(gate(), 'lapsed');
  assert.deepEqual(made.trials().filter(({ state }) => state === 'open').map(({ head }) => head), [next]);
});

test('jorch try shows the points and the command, runs it in the worktree, records the try and tells the run', async (t) => {
  const made = showing(t);
  const probe = join(made.root, 'probe.mjs');
  const seen = join(made.root, 'seen.json');
  writeFileSync(probe, `import { readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
// Nobody holds a lock on the registry of the human while their command runs.
const db = new DatabaseSync(${JSON.stringify(join(made.state, 'registry.db'))}, { timeout: 0 });
db.exec('BEGIN EXCLUSIVE; COMMIT');
const { JORCH_STATE_DIR: state, JORCH_SESSION, JORCH_ATTEMPT, JORCH_OUT, JORCH_ADAPTERS, CLAUDE_ENV_FILE, MINE } = process.env;
const given = [JORCH_SESSION, JORCH_ATTEMPT, JORCH_OUT, JORCH_ADAPTERS, CLAUDE_ENV_FILE].filter((one) => one !== undefined);
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ cwd: process.cwd(), state, held: readdirSync(state), given, MINE }));
console.log('the command has run');
process.exit(Number(process.argv[2]));
`);
  const what = { run: [process.execPath, probe, '0'], look: ['A \u001b[31mred\u001b[0m point.'], note: 'New: \u009b colour.' };
  const message = made.show(what);
  assert.ok(message.includes('- A \ufffd[31mred\ufffd[0m point.\nNew: \ufffd colour.\n'), message);
  const given = { JORCH_OUT: '/x', CLAUDE_ENV_FILE: '/y', MINE: 'kept' };
  const { code, stdout, stderr } = await made.tried(['S2'], given);
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.equal(stdout, `- A \ufffd[31mred\ufffd[0m point.
New: \ufffd colour.

${process.execPath} ${probe} 0  (in ${made.path})
the command has run
exit code 0. Recorded: the question is in the window of the run, jorch show S2
`);
  const { state, ...found } = JSON.parse(readFileSync(seen, 'utf8'));
  assert.deepEqual(found, { cwd: made.path, held: [], given: [], MINE: 'kept' });
  assert.notEqual(state, made.state);
  assert.equal(existsSync(state), false, 'removed afterwards');
  const [trial] = made.trials();
  assert.deepEqual([trial.state, trial.tried], ['open', '{"code":0}']);
  assert.ok(trial.tried_at >= trial.at);
  const [notice, ...more] = made.notices(" WHERE kind = 'tried'");
  assert.equal(more.length, 0);
  assert.equal(notice.recipient, 'S2');
  assert.equal(notice.text, `the human has tried S2 (plan hello), commit ${made.head.slice(0, 12)}: exit code 0
Next: ask the acceptance: jorch gate ask acceptance`);

  // Tried again, red: the run looks first. The former notice is over.
  made.show({ run: [process.execPath, probe, '3'], look: ['Again.'] });
  ok(await made.tried());
  assert.equal(made.trials().at(-1).tried, '{"code":3}');
  const told = made.registry.all("SELECT text, handled FROM notice WHERE kind = 'tried' ORDER BY id");
  assert.deepEqual(told.map(({ handled }) => handled), [1, 0]);
  assert.match(told[1].text, /: exit code 3\nNext: look at why it ended so before you ask; /);
  // Once more, without a new message of the run: the former notice is over all the same.
  ok(await made.tried());
  assert.deepEqual(made.registry.all("SELECT handled FROM notice WHERE kind = 'tried' ORDER BY id").map(({ handled }) => handled), [1, 1, 0]);
  assert.equal(ok(await made.tried([])).stdout, 'no trial waits\n', 'a tried one waits no more');
  // The question asked, the run has nothing more to acknowledge.
  ok(await made.asked());
  assert.deepEqual(made.registry.all("SELECT handled FROM notice WHERE kind = 'tried'").map(({ handled }) => handled), [1, 1, 1]);
});

test('Ctrl+C stops the command, and jorch try still records the trial, as a fine one', async (t) => {
  const made = showing(t);
  const server = join(made.root, 'server.mjs');
  writeFileSync(server, `if (process.argv[2]) process.on('SIGINT', () => process.exit(130));
console.log('listening');
setInterval(() => {}, 1000);
`);
  for (const [words, tried] of [[[], '{"signal":"SIGINT","interrupted":true}'], [['catches'], '{"code":130,"interrupted":true}']]) {
    made.show({ run: [process.execPath, server, ...words], look: ['It answers.'] });
    // A group of its own: the terminal gives Ctrl+C to jorch and to its command alike.
    const env = cleanEnv({ JORCH_STATE_DIR: made.state, ...APPROVED });
    const child = spawn(process.execPath, [CLI, 'try', 'S2'], { env, detached: true });
    t.after(() => child.exitCode === null && child.signalCode === null && process.kill(-child.pid, 'SIGKILL'));
    let out = '';
    child.stdout.on('data', (text) => (out += text));
    const over = new Promise((resolve) => child.on('close', resolve));
    await until('the server', () => out.includes('listening'));
    process.kill(-child.pid, 'SIGINT');
    assert.equal(await over, 0, out);
    assert.equal(made.trials().at(-1).tried, tried, words.join());
    assert.match(made.notices(" WHERE kind = 'tried'").at(-1).text, /, after Ctrl\+C\nNext: ask the acceptance: /);
    const { code, stdout } = await made.asked();
    assert.equal(code, 0);
    const end = words.length ? 'exit code 130' : 'ended by SIGINT';
    assert.match(JSON.parse(stdout).questions[0].question, new RegExp(`\\nTried: jorch try S2, over since \\d\\d:\\d\\d, ${end}\\.$`));
    made.fixture("DELETE FROM gate WHERE type = 'acceptance'");
  }
});

test('a command that cannot start records no trial, and the run is told to correct it', async (t) => {
  const made = showing(t);
  const missing = join(made.root, 'missing');
  made.show({ run: [missing], look: ['a'] });
  const { code, stdout, stderr } = await made.tried();
  assert.equal(code, 1, stderr);
  assert.match(stdout, /\nthe command cannot start: spawn \S+missing ENOENT\. Nothing is recorded as tried\. S2 is told\n$/);
  const [trial] = made.trials();
  assert.deepEqual([trial.state, trial.tried_at, trial.tried], ['open', null, null]);
  const [notice] = made.notices(" WHERE kind = 'tried'");
  assert.match(notice.text, /^the command of the trial of S2 \(plan hello\), commit \w+ cannot start: .*ENOENT\nNext: correct it, then show it again: jorch trial/);
});

test('a trial shown again while not tried says so in its event, and closes the notice; a tried one does neither', async (t) => {
  const made = showing(t);
  const events = () => made.registry.all("SELECT act, object FROM event WHERE act IN ('trial', 'try') ORDER BY id")
    .map(({ act, object }) => `${act} ${object}`);
  const handled = () => made.registry.all("SELECT handled FROM notice WHERE kind = 'tried' ORDER BY id").map((row) => row.handled);
  const script = join(made.root, 'try.sh');
  writeFileSync(script, '#!/bin/sh\n', { mode: 0o644 });
  const what = { run: [script], look: ['a'] };
  made.show(what);
  assert.equal((await made.tried()).code, 1);
  assert.deepEqual(handled(), [0]);
  chmodSync(script, 0o755);
  made.show(what);
  assert.deepEqual(events(), ['trial S2', 'try S2', 'trial S2'], 'it waits again after a command that could not start');
  assert.deepEqual(handled(), [1], 'nothing is left to correct');
  assert.equal(made.trials().length, 1);
  // Whatever else has ended the former wait, a check after words of the human say: every showing of an untried trial is told.
  made.show(what);
  assert.deepEqual(events().slice(3), ['trial S2']);
  ok(await made.tried());
  made.show(what);
  assert.deepEqual(events().slice(4), ['try S2', 'trial null']);
  assert.deepEqual(handled(), [1, 0], 'what it says of the try still holds');
});

test('jorch try is an act of the human alone, listing included', async (t) => {
  const made = showing(t);
  made.show();
  const left = () => [made.trials(), made.notices(" WHERE kind = 'tried'"), made.registry.all("SELECT * FROM event WHERE act = 'try'")];
  const before = left();
  for (const words of [['S2'], []]) {
    // A session, and a command typed with `!` in its window, which has the same variables.
    refusedCommand(await made.tried(words, { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' }), 'human-only');
    refusedCommand(await made.tried(words, { CLAUDE_CODE_SESSION_ID: 'somebody' }), 'human-only');
  }
  assert.deepEqual(left(), before);
});

test('jorch try lists the trials that wait; it refuses files not committed, and a branch that has moved on', async (t) => {
  const made = showing(t);
  const listed = async () => ok(await made.tried([])).stdout;
  assert.equal(await listed(), 'no trial waits\n');
  refusedCommand(await made.tried(), 'no-trial', /nothing is to be tried in S2: .*No trial waits$/m);
  refusedCommand(await made.tried(['S9']), 'no-trial', /nothing is to be tried in S9/);
  made.show();
  const line = /^jorch try S2 {2}\(hello\) since \d{4}-\d\d-\d\dT[\d:.]+Z\n$/;
  assert.match(await listed(), line);
  refusedCommand(await made.tried(['S1']), 'no-trial', /Trials that wait: jorch try S2 {2}\(hello\) since /);

  writeFileSync(join(made.path, 'left.txt'), 'x');
  refusedCommand(await made.tried(), 'dirty-worktree', /left\.txt/);
  rmSync(join(made.path, 'left.txt'));
  made.work('2\n');
  refusedCommand(await made.tried(), 'no-trial', /its branch has moved on/);
  assert.equal(await listed(), 'no trial waits\n');
  assert.equal(made.trials()[0].tried_at, null);
});

test('the trials that wait are listed, the one shown first before the others, each with its time', async (t) => {
  const made = showing(t);
  const { fixture, repo, git } = made;
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'other', 'q.md', 'running')", repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (2, 'S3', 'r', ?)", VERSION);
  const second = join(made.state, 'worktrees', 'S3');
  git('worktree', 'add', '-q', '-b', 'S3', second, made.head);
  fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S3', ?, 'S3', ?, 'owned')", second, made.head);
  const sql = "INSERT INTO trial (session, plan, head, what) VALUES (?, ?, ?, '{}')";
  fixture(sql, 'S2', 1, made.head);
  fixture(sql, 'S3', 2, made.head);
  fixture("UPDATE trial SET at = iif(session = 'S3', 1000, 2000)");
  assert.equal(ok(await made.tried([])).stdout, `jorch try S3  (other) since 1970-01-01T00:00:01.000Z
jorch try S2  (hello) since 1970-01-01T00:00:02.000Z
`);
});

test('the time of a trial is said with its date on another day', () => {
  const at = (day, hours, minutes) => new Date(2026, 11, day, hours, minutes).getTime();
  assert.equal(clock(at(27, 9, 5), at(27, 23, 0)), '09:05');
  assert.equal(clock(at(26, 23, 59), at(27, 0, 1)), '2026-12-26 23:59');
});

test('what jorch try records is the trial that it has started, and only if that one still counts', async (t) => {
  const made = showing(t);
  const change = join(made.root, 'change.mjs');
  // While the command runs, the run shows another file of the same commit.
  writeFileSync(change, `import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(${JSON.stringify(join(made.state, 'registry.db'))}, { timeout: 5000 });
db.exec("UPDATE trial SET state = 'dropped'; INSERT INTO trial (session, plan, head, what) SELECT session, plan, head, what FROM trial");
`);
  made.show({ run: [process.execPath, change], look: ['a'] });
  const { code, stdout, stderr } = await made.tried();
  assert.equal(code, 0, stderr);
  assert.match(stdout, /\nexit code 0\. Nothing is recorded, since the branch, the go or the run has changed meanwhile: see jorch try\n$/);
  assert.deepEqual(made.trials().map(({ state, tried_at: at }) => [state, at]), [['dropped', null], ['open', null]]);
  assert.deepEqual(made.notices(" WHERE kind = 'tried'"), []);

  // And a commit made meanwhile has not been tried.
  writeFileSync(change, `import { execFileSync } from 'node:child_process';
execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'meanwhile']);
`);
  made.fixture('DELETE FROM trial');
  made.show({ run: [process.execPath, change], look: ['b'] });
  assert.match(ok(await made.tried()).stdout, /Nothing is recorded/);
  assert.equal(made.trials()[0].tried_at, null);
  assert.deepEqual(made.notices(" WHERE kind = 'tried'"), []);
});

test('the question of a run waits for the try of this very commit', (t) => {
  const made = showing(t);
  const { registry, fixture, work, check } = made;
  const not = () => assert.throws(() => made.ask(), refused('not-tried'));
  not();
  made.show();
  not();
  fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  made.ask();
  // Judged, it still counts: asked again at once, without another trial.
  fixture("DELETE FROM gate WHERE type = 'acceptance'");
  for (const state of ['good', 'bad']) {
    fixture('UPDATE trial SET state = ?', state);
    // Words say nothing more about a judged one, typed or not.
    made.ask(RUN, { words: 'never typed' });
    fixture("DELETE FROM gate WHERE type = 'acceptance'");
  }
  // Replaced by another file of the same commit, the new one is not tried yet.
  fixture("UPDATE trial SET state = 'open'");
  made.show({ ...WHAT, look: ['Another.'] });
  not();
  // Judged, then shown anew: the newest one is what counts.
  fixture("UPDATE trial SET state = 'good', tried_at = 1, tried = '{\"code\":0}' WHERE state = 'open'");
  made.show({ ...WHAT, look: ['Another.'] });
  not();
  // A trial that another commit has replaced is over, back at that commit too.
  fixture('DELETE FROM trial');
  made.show();
  fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  const former = made.head;
  const replaced = check(work('3\n'));
  fixture('DELETE FROM trial WHERE head = ?', replaced);
  made.show();
  gitIn(made.path, ['reset', '-q', '--hard', former]);
  check(former);
  fixture("DELETE FROM trial WHERE head = ? AND state = 'open' AND tried = '{\"code\":0}' AND what = '{}'", former);
  not();
  gitIn(made.path, ['reset', '-q', '--hard', replaced]);
  // And the try of the former commit says nothing of the next one.
  fixture("UPDATE trial SET tried_at = 1, tried = '{\"code\":0}'");
  const next = check(work('2\n'));
  fixture('DELETE FROM trial WHERE head = ?', next);
  not();
  assert.equal(registry.all("SELECT * FROM gate WHERE type = 'acceptance' AND state = 'asked'").length, 0);
});

test('the words of the human stand for a try when they have typed them in the window of the run since the trial was shown', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  const { S, H } = project;
  await project.launch();
  await project.ready();
  const ask = (words) => S.jorch('gate', 'ask', 'acceptance', ...(words === undefined ? [] : ['--words', words]));
  const show = async () => ok(await S.jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  refusedCommand(await ask(), 'not-tried', /has not been tried/);
  await S.type('it works, typed too early');
  refusedCommand(await ask('it works'), 'not-tried', /was not shown/);
  await show();
  refusedCommand(await ask('it works'), 'not-tried', /since the trial was shown/);
  await S.type('look at this: <pasted_content id="1">all is fine</pasted_content id="1">');
  refusedCommand(await ask('all is fine'), 'not-tried', /since the trial was shown/);
  refusedCommand(await ask(''), 'not-tried');
  await S.type('je confirme: "c\'est bon" pour moi');
  const asked = JSON.parse(ok(await ask('c\'est bon')).stdout);
  assert.match(asked.questions[0].question, /\nTried: you wrote "c'est bon" at \d\d:\d\d\.$/);
  const [trial] = await project.rows('trial');
  assert.equal(trial.tried, '{"words":"c\'est bon"}');
  assert.ok(trial.tried_at >= trial.at);

  // "Not tried yet" opens it again: the words of before say nothing any more.
  await S.answer(asked, 'Not tried yet');
  ok(await H('gate', 'list'));
  refusedCommand(await ask('c\'est bon'), 'not-tried', /since the trial was shown/);
  refusedCommand(await ask(), 'not-tried');
  // Nor does an answer to another question.
  const other = join(project.root, 'choice.json');
  const options = [{ label: 'seen it all', description: 'a' }, { label: 'b', description: 'b' }];
  writeFileSync(other, JSON.stringify({ about: 'hello', subject: 's', question: 'q?', options }));
  await project.gate(S, 'seen it all (Recommended)', 'arbitration', '--file', other);
  refusedCommand(await ask('seen it all'), 'not-tried');
  await S.type('now I have seen it');
  ok(await ask('now I have seen it'));
  refusedCommand(await S.jorch('gate', 'ask', 'acceptance', '--file', project.text('Open.')), 'not-a-talk', /jorch trial --file <json>/);
  // Only what a human types is marked as such in the log: `jorch eta` reads it.
  await S.type('a task has ended', { origin: 'task-notification' });
  const events = (await project.rows('event')).filter(({ act }) => act === 'UserPromptSubmit').map(({ detail }) => detail);
  assert.equal(events.at(-1), null);
  assert.equal(events.at(-2), '{"typed":true}');
  assert.equal(events[0], null, 'nor the prompt that jorch has sent');
});

test('from the go to the merge by jorch try: not tried yet, tried again, accepted', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  const { S, H, O, git } = project;
  await project.launch();
  const base = git('rev-parse', 'dev');
  const head = await project.ready();
  refusedCommand(await project.integrate(), 'not-accepted', /jorch trial --file <json>/);
  const file = project.text(JSON.stringify(WHAT));
  assert.match(ok(await S.jorch('trial', '--file', file)).stdout, /\n {4}jorch try S2\n/);
  const ask = async () => JSON.parse(ok(await S.jorch('gate', 'ask', 'acceptance')).stdout);
  const trials = async () => (await project.rows('trial')).map(({ state, tried }) => `${state} ${tried}`);
  const lines = async () => ok(await H('status')).stdout.split('\n').filter((line) => line.startsWith('waits for you'));
  assert.match((await lines()).join(), /^waits for you, S2: to try \(hello\): jorch try S2 since \S+Z$/);
  ok(await H('try', 'S2'));
  assert.deepEqual(await lines(), []);

  await S.answer(await ask(), 'Not tried yet');
  // Put off, it presses nobody any more: it has a line of its own.
  assert.deepEqual(await lines(), []);
  assert.match(ok(await H('status')).stdout, /\nto try when you want: jorch try S2 \(hello\), not merged, put off on \S+Z\n/);
  assert.deepEqual(await trials(), ['open null']);
  const told = (await project.rows('notice')).filter(({ kind, object }) => kind === 'gate-decided' && object !== 'G1');
  assert.deepEqual(told.map(({ recipient }) => recipient), ['S2']);
  assert.match(told[0].text, /"Not tried yet"\nNext: nothing is merged, and the trial is put off: say the message of the trial again in one line, with jorch try S2, and end your turn with nothing left in the background: no question about the work comes before it is tried$/);
  refusedCommand(await S.jorch('gate', 'ask', 'acceptance'), 'not-tried');
  refusedCommand(await project.integrate(), 'not-accepted', /Not tried yet/);
  assert.deepEqual([git('rev-parse', 'dev'), project.merges()], [base, 0]);

  // The same file again changes nothing, and they try it.
  ok(await S.jorch('trial', '--file', file));
  ok(await H('try', 'S2'));
  await S.answer(await ask(), 'Accept it');
  ok(await H('gate', 'list'));
  assert.deepEqual(await trials(), ['good {"code":0}']);
  // A yes taken back: asked again at once about the same commit, and the trial says no.
  await S.answer(await ask(), 'Not as it is');
  ok(await H('gate', 'list'));
  assert.deepEqual(await trials(), ['bad {"code":0}']);
  refusedCommand(await project.integrate(), 'not-accepted');
  await S.answer(await ask(), 'Accept it');
  ok(await project.integrate());
  assert.deepEqual([git('rev-parse', 'dev^2'), project.merges()], [head, 1]);
  assert.deepEqual(await trials(), ['good {"code":0}']);
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
});

test('a trial that waits: status, eta, and no silence; another commit, a withdrawn go and the end of the run end it', async (t) => {
  const files = { 'p.md': planText('hello', { acceptance: 'yes' }) };
  const project = await startProject(t, files);
  const { S, H, O } = project;
  await project.launch();
  await project.ready();
  const show = async (address = 'S2') => ok(await project.harness(address).jorch('trial', '--file', project.text(JSON.stringify(WHAT))));
  await show();
  await S.endTurn();
  const json = async () => JSON.parse(ok(await H('status', '--json')).stdout);
  const waits = async () => {
    const { trials, sessions, human } = await json();
    const run = sessions.find(({ type }) => type === 'run');
    return { trials, observed: run?.observed ?? null, since: run?.since ?? null, human: human.filter(({ kind }) => kind === 'trial') };
  };
  const [row] = await project.rows('trial');
  const head = project.inTree('S2', 'rev-parse', 'HEAD');
  const listed = { session: 'S2', plan: 'hello', repository: 'repo', commit: head, command: 'jorch try S2', since: row.at, tried: false,
    putOff: false, why: null, merge: null };
  assert.deepEqual(await waits(), {
    trials: [listed], observed: 'waiting', since: row.at,
    human: [{ kind: 'trial', about: 'S2', text: 'to try (hello): jorch try S2', since: row.at, closes: null }],
  });
  assert.match(ok(await H('status')).stdout, /\nS2 run HELLO: active, waiting since /);
  assert.match(ok(await H('eta')).stdout, /\| S2 run HELLO \|[^\n]*\| waits for you: a trial +\|/);
  project.later(SILENCE_DELAY + 60_000);
  ok(await H('status'));
  const silent = async () => (await project.rows('notice')).filter(({ kind }) => kind === 'silent').length;
  assert.equal(await silent(), 0);

  // Withdrawn, the go suspends the trial; given again, it counts again, and a new yes is needed all the same.
  ok(await H('try', 'S2'));
  assert.deepEqual((await waits()).trials, [{ ...listed, tried: true }]);
  assert.deepEqual((await waits()).human, []);
  ok(await H('gate', 'withdraw', 'hello'));
  assert.deepEqual((await waits()).trials, []);
  refusedCommand(await H('try', 'S2'), 'no-trial');
  await project.go();
  assert.deepEqual((await waits()).trials, [{ ...listed, tried: true }]);
  // A yes, then the go withdrawn and given again: the trial counts again, but the yes does not.
  await project.gate(S, 'Accept it', 'acceptance');
  assert.deepEqual((await waits()).trials, [], 'judged, it waits for nothing');
  ok(await H('gate', 'withdraw', 'hello'));
  await project.go();
  refusedCommand(await project.integrate(), 'not-accepted', /since its last go/);
  await project.gate(S, 'Accept it', 'acceptance');

  // Another commit ends it.
  await show();
  project.commit({ 'src/bye.mjs': "export const bye = 'bye';\n", 'test/bye.test.mjs': testFile('says goodbye') });
  assert.deepEqual([(await waits()).trials, (await waits()).observed], [[], null]);
  ok(await S.jorch('task', 'check'));
  await show();
  assert.equal((await waits()).trials.length, 1);
  // So does the end of the run.
  ok(await H('abandon', 'S2'));
  assert.deepEqual([(await waits()).trials, (await waits()).human], [[], []]);
  refusedCommand(await H('try', 'S2'), 'no-trial');
  // Nor does a new run of the plan bring it back.
  await project.launch();
  assert.deepEqual((await waits()).trials, []);
});

test('a handover keeps the trial: the new session is told of it, and jorch try with the former address finds it', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  const { S, H } = project;
  await project.launch();
  await project.ready(WORK);
  const file = project.text(JSON.stringify(WHAT));
  ok(await S.jorch('trial', '--file', file));
  ok(await S.jorch('handover', '--note', project.text('A note.')));
  await S.endTurn();
  const next = project.harness('S3');
  const took = ok(await next.jorch('takeover')).stdout;
  assert.match(took, /\na trial is open: commit \w{12}, not tried yet\. The message that the human has gives the address of S2: show it again under yours, with jorch trial --file <json>, and say it\. It holds:\n {2}> \{"run":\["true"\],"look":\["Open the page\."\]\}\n/);
  assert.match(ok(await next.jorch('trial', '--file', file)).stdout, /\n {4}jorch try S3\n/);
  assert.equal((await project.rows('trial')).length, 1);
  // The close of S2 ends the wait of its `trial`, so that this one has to open it again.
  const shownBy = (await project.rows('event')).filter(({ act }) => act === 'trial').map(({ object }) => object);
  assert.deepEqual(shownBy, ['S2', 'S3']);
  assert.match(ok(await H('try', 'S2')).stdout, /jorch show S3\n$/);
  const [trial] = await project.rows('trial');
  assert.deepEqual([trial.session, trial.tried], ['S3', '{"code":0}']);
  ok(await next.jorch('gate', 'ask', 'acceptance'));
});
