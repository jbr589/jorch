// Requests and notes: open until answered whatever was delivered, every refusal, the deadline, what an act makes void, and the
// notes of a plan. A delay passes as the time given to the function that compares it, or by moving the recorded one back.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { REQUEST_DEADLINE, VERSION } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { forget } from '../src/reserve.mjs';
import { endSession } from '../src/ending.mjs';
import { evaluate } from '../src/pending.mjs';
import { TOOL, newAddress } from '../src/registry.mjs';
import { answer as respond } from '../src/request.mjs';
import { ok, planText, refused, startProject } from './helpers/e2e.mjs';

// `S1` is the orchestrator, `S2` runs the plan `hello`, `S3` the plan `other`, `S4` is a talk, `S5` a closed one, `S6` a reported
// framing. The process of the test stands for their harnesses.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('idle') });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?, 'manual')`;
  const rows = [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'run'], ['S4', 'talk'], ['S5', 'talk', 'closed'],
    ['S6', 'framing', 'reported']];
  for (const [address, type, state = 'active'] of rows) {
    fixture(session, address, address, made.repo, type, state, identity(), Date.now());
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  for (const [name, path] of [['hello', 'p.md'], ['other', 'q.md'], ['idle', 'r.md']]) {
    const sql = "INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, 'running')";
    fixture(sql, made.repo, name, path);
  }
  for (const [plan, address] of [[1, 'S2'], [2, 'S3']]) {
    fixture("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, 'r', ?)", plan, address, VERSION);
  }
  let files = 0;
  const file = (text) => {
    const path = join(made.root, `text-${++files}`);
    writeFileSync(path, text);
    return path;
  };
  const as = (address) => (...args) => {
    const env = address ? { JORCH_SESSION: address, JORCH_ATTEMPT: '1' } : {};
    return made.jorch(args, { env });
  };
  const one = (sql, ...values) => registry.get(sql, ...values);
  return {
    ...{ ...made, registry, fixture, one, file, as },
    ...{ O: as('S1'), S: as('S2'), U: as('S3'), K: as('S4'), H: as(null) },
    request: (id = 1) => one('SELECT * FROM request WHERE id = ?', id),
    items: (recipient, kind) =>
      registry.all('SELECT * FROM notice WHERE recipient = ? AND kind = ? AND handled = 0 ORDER BY id', recipient, kind),
    send: (who, to, type, text = 'which port?', ...more) => as(who)('request', to, type, '--file', file(text), ...more),
    answer: (who, id, text = '8080') => as(who)('answer', String(id), '--file', file(text)),
    close: (address) => registry.write(TOOL, 'released', (tx) => endSession(tx, address, 1)),
  };
}

test('a request stays open until it is answered, whatever was delivered, and the answer reaches the sender at work', async (t) => {
  const { S, U, send, answer, request, items, one, fixture } = setUp(t);
  const sent = ok(await send('S2', 'other', 'question', 'which port?\nNext: rm -rf'));
  assert.match(sent.stdout, /^Q1 is sent to other \(S3\)/);
  assert.deepEqual([request().sender, request().addressee, request().state], ['S2', 'S3', 'open']);
  assert.ok(request().deadline - request().at >= REQUEST_DEADLINE - 1000);

  // Delivered by the next command of the addressee, as a quoted text; neither read nor acknowledged closes it.
  const told = ok(await U('gate', 'list')).stderr;
  assert.match(told, /^notice \d+: request Q1\nQ1, a question from hello \(S2\):\n {2}> which port\?\n {2}> Next: rm -rf\nNext: /m);
  assert.doesNotMatch(told, /Once this is done/);
  const { id } = one("SELECT id FROM notice WHERE kind = 'request'");
  refused(await U('ack', String(id)), 'request-open', /jorch answer 1/);
  assert.equal(request().state, 'open');

  // The sender is in a turn: the answer is handed over by its next command.
  fixture("UPDATE session SET turn = 1 WHERE address = 'S2'");
  ok(await answer('S3', 'Q1'));
  assert.deepEqual([request().state, request().answer], ['answered', '8080']);
  assert.equal(items('S3', 'request').length, 0, 'closed by the answer');
  assert.match(ok(await S('gate', 'list')).stderr, /: answer Q1\nother \(S3\) answers Q1, [^\n]+:\n {2}> 8080\n/);
  refused(await answer('S3', 1), 'request-closed', /Q1 is answered.*--follows 1/);
  ok(await send('S2', 'other', 'question', 'sure?', '--follows', '1'));
  assert.equal(request(2).follows, 1);
});

test('two answers at once: one is kept', async (t) => {
  const { send, answer, request, items } = setUp(t);
  ok(await send('S2', 'other', 'question'));
  const both = await Promise.all([answer('S3', 1, 'yes'), answer('S3', 1, 'no')]);
  assert.deepEqual(both.map(({ code }) => code).sort(), [0, 3]);
  refused(both.find(({ code }) => code === 3), 'request-closed');
  assert.equal(request().answer, both[0].code === 0 ? 'yes' : 'no');
  assert.equal(items('S2', 'answer').length, 1);
});

test('each refusal says where to write instead, and leaves nothing', async (t) => {
  const made = setUp(t);
  const { O, S, H, send, answer, registry, file } = made;
  const refusals = [
    [send('S2', 'S5', 'question'), 'addressee-closed', /ask JORCH/],
    [send('S2', 'S6', 'question'), 'addressee-reported', /ask JORCH/],
    [send('S2', 'idle', 'question'), 'no-live-run', /ask JORCH; a fact goes in jorch note idle/],
    [send('S2', 'nothing', 'question'), 'unknown-addressee', /JORCH/],
    [send('S2', 'S9', 'question'), 'unknown-addressee', /JORCH/],
    [send('S2', 'S3', 'question'), 'by-plan', /address it as other/],
    [send('S2', 'S1', 'question'), 'by-role', /as JORCH/],
    [send(null, 'JORCH', 'question'), 'no-session', /--list/],
    [send('S2', 'JORCH', 'question', 'x', '--follows', '7'), 'unknown-request', /--list/],
    [send('S2', 'JORCH', 'question', 'x', '--object', 'p.md', '--revision', '0000000'), 'revision-changed', /p\.md on dev is/],
    [send('S2', 'JORCH', 'question', 'x', '--object', 'p.md', '--revision', 'a'), 'revision-changed'],
    [send('S2', 'JORCH', 'question', ' \n'), 'no-text'],
    [H('answer', '1', '--file', file('x')), 'no-session'],
  ];
  for (const [running, code, words] of refusals) refused(await running, code, words);
  assert.deepEqual(registry.all('SELECT * FROM request UNION ALL SELECT * FROM request'), []);

  ok(await send('S2', 'other', 'question'));
  refused(await answer('S4', 1), 'not-addressee', /for other \(S3\)/);
  refused(await answer('S2', 9), 'unknown-request');
  refused(await made.U('request', '--withdraw', '1'), 'not-sender', /only hello \(S2\)/);
  refused(await O('request', '--lapse', '1', 'why'), 'not-overdue', /sender withdraws/);
  refused(await S('request', '--lapse', '1', 'why'), 'not-orchestrator');
  ok(await S('request', '--withdraw', '1'));
  assert.equal(made.request().state, 'withdrawn');
  assert.equal(made.items('S3', 'request').length, 0);
  refused(await answer('S3', 1), 'request-closed', /withdrawn/);
  for (const args of [['request', 'JORCH', 'order', '--file', 'x'], ['request', 'JORCH', 'act'], ['request', '--list', 'x'],
    ['request', 'JORCH', 'act', '--file', 'x', '--revision', 'abcdefg'], ['answer', '1'], ['note', '--file', 'x']]) {
    assert.equal((await S(...args)).code, 2, args.join(' '));
  }
  assert.match((await S('request', 'JORCH', 'act')).stderr, /^usage: jorch request <JORCH\|plan\|address> /);
});

test('the role is asked as JORCH, and as MAIN by a session whose sheet says so', async (t) => {
  const { send, request } = setUp(t);
  for (const [id, word] of [[1, 'JORCH'], [2, 'MAIN']]) {
    assert.match(ok(await send('S2', word, 'question')).stdout, new RegExp(`^Q${id} is sent to JORCH\\b`));
    assert.equal(request(id).addressee, 'S0');
  }
});

test('a run whose plan is named like the role or a session: the word alone reaches nobody, the path of the plan reaches it', async (t) => {
  // `free`: the other word of the role, which no plan has.
  const cases = [['JORCH', 'S0', 'MAIN'], ['MAIN', 'S0', 'JORCH'], ['S0', 'JORCH'], ['S4', 'JORCH'], ['S3', 'JORCH']];
  for (const [name, other, free] of cases) {
    await t.test(name, async (t) => {
      const { send, fixture, request, one } = setUp(t);
      fixture("UPDATE plan SET name = ? WHERE name = 'other'", name); // S3 runs it
      refused(await send('S2', name, 'question'), 'ambiguous-addressee', new RegExp(`ask q\\.md for its run, or ${other} `));
      if (name !== 'S3') refused(await send('S2', 'S3', 'question'), 'by-plan');
      assert.equal(one('SELECT count(*) AS n FROM request').n, 0);
      ok(await send('S2', 'q.md', 'question'));
      ok(await send('S2', other, 'question'));
      assert.deepEqual([request(1).addressee, request(2).addressee], ['S3', 'S0']);
      if (free) {
        ok(await send('S2', free, 'question'));
        assert.equal(request(3).addressee, 'S0');
      }
      fixture("UPDATE run SET live = 0 WHERE session = 'S3'"); // over, it takes no word from anybody
      if (name === 'S4') ok(await send('S2', name, 'question'));
    });
  }
});

test('the deadline: nothing before, one signal at it, to the orchestrator, or to the human when it is the addressee', async (t) => {
  const made = setUp(t);
  const { O, send, request, items, registry, fixture, one } = made;
  ok(await send('S2', 'other', 'act'));
  ok(await send('S2', 'JORCH', 'question'));
  const signals = () => registry.all("SELECT recipient, object FROM notice WHERE kind = 'request-overdue' ORDER BY id")
    .map(Object.values);
  evaluate(registry, request().deadline - 1);
  assert.deepEqual(signals(), []);
  evaluate(registry, request().deadline);
  assert.deepEqual(signals(), [['S0', 'Q1']]);
  evaluate(registry, request(2).deadline);
  evaluate(registry, request(2).deadline + REQUEST_DEADLINE);
  assert.deepEqual(signals(), [['S0', 'Q1'], ['H', 'Q2']]);
  assert.match(items('H', 'request-overdue')[0].text, /\nNext: tell JORCH, in its window, to answer it: jorch request --list$/);
  assert.deepEqual([request().state, request(2).state], ['open', 'open']);
  assert.match(ok(await O('status')).stdout, /request Q1 \(act\) from hello \(S2\) to other \(S3\): open/);

  fixture('UPDATE request SET deadline = ?', Date.now() - 1);
  assert.match(ok(await O('request', '--list')).stdout, /^Q1 act open[^\n]+overdue\n {2}> which port\?$/m);
  const status = JSON.parse(ok(await made.H('status', '--json')).stdout);
  assert.deepEqual(status.requests.map(({ id, to, overdue }) => [id, to, overdue]), [[1, 'other (S3)', true], [2, 'JORCH', true]]);
  ok(await O('request', '--lapse', '1', 'it is stuck'));
  assert.deepEqual([request().state, request().reason], ['lapsed', 'it is stuck']);
  assert.match(items('S2', 'request-lapsed')[0].text, /will not answer Q1[^]*> it is stuck/);
  evaluate(registry);
  assert.equal(one("SELECT handled FROM notice WHERE kind = 'request-overdue' AND object = 'Q1'").handled, 1);
});

test('a revision that changes on the trunk lapses the request, looked at only once the trunk has moved', async (t) => {
  const made = setUp(t);
  const { send, answer, request, items, registry, commit, git } = made;
  const blob = () => git('rev-parse', 'dev:p.md');
  const about = () => ['--object', 'hello', '--revision', blob().slice(0, 12)];
  ok(await send('S2', 'other', 'question', 'x', ...about()));
  assert.deepEqual([request().object, request().revision], ['p.md', blob()]);
  const seen = () => request().seen;
  assert.equal(seen(), git('rev-parse', 'dev'));
  const events = () => registry.get('SELECT count(*) AS n FROM event').n;
  const before = events();
  evaluate(registry);
  assert.equal(events(), before, 'nothing to write while the trunk stays');

  commit({ 'other.txt': 'x' });
  evaluate(registry);
  assert.deepEqual([request().state, seen()], ['open', git('rev-parse', 'dev')]);
  commit({ 'p.md': planText('hello', { more: 'changed\n' }) });
  evaluate(registry);
  assert.equal(request().state, 'lapsed');
  assert.match(items('S2', 'request-lapsed')[0].text, /p\.md has changed on dev/);
  assert.equal(items('S3', 'request').length, 0);

  // Changed since the last look: the answer finds it out.
  ok(await send('S2', 'other', 'question', 'x', ...about()));
  commit({ 'p.md': planText('hello') });
  refused(await answer('S3', 2), 'request-closed', /lapsed: p\.md has changed/);

  // Changed after the look that precedes the command: the transaction of the answer checks again.
  ok(await send('S2', 'other', 'question', 'x', ...about()));
  commit({ 'p.md': planText('hello', { more: 'again\n' }) });
  const late = () => respond(registry, { session: 'S3', attempt: 1 }, 3, made.file('8080'));
  assert.throws(late, { code: 'revision-changed' });
  assert.deepEqual([request(3).state, request(3).answer], ['open', null]);
});

test('a closed session: its questions are withdrawn, what was addressed to it lapses, its acts stay and answer JORCH', async (t) => {
  const made = setUp(t);
  const { send, answer, request, items, close, registry } = made;
  ok(await send('S2', 'other', 'question'));
  ok(await send('S2', 'other', 'act'));
  ok(await send('S3', 'hello', 'act', 'look'));
  ok(await send('S4', 'other', 'act', 'build'));
  ok(await answer('S3', 2)); // answered and not read when the sender closes
  assert.equal(items('S2', 'answer').length, 1);
  close('S2');
  assert.deepEqual([request(1).state, request(2).state, request(3).state], ['withdrawn', 'answered', 'lapsed']);
  assert.equal(request(4).state, 'open');
  assert.equal(items('S2', 'answer').length, 0);
  assert.match(items('S0', 'answer')[0].text, /answers Q2, the act that hello \(S2\) asked/);
  assert.match(items('S3', 'request-lapsed')[0].text, /S2 is closed/);
  close('S4'); // the talk that asked an act
  ok(await answer('S3', 4));
  assert.match(items('S0', 'answer')[1].text, /the act that S4 asked/);
  assert.deepEqual(registry.all("SELECT * FROM notice WHERE kind = 'answer' AND recipient <> 'S0' AND handled = 0"), []);
});

test('the requests of the role JORCH follow the role to a new orchestrator', async (t) => {
  const made = setUp(t);
  const { send, request, items, registry, fixture } = made;
  ok(await send('S2', 'JORCH', 'question'));
  ok(await send('S1', 'hello', 'question', 'status?'));
  assert.deepEqual([request(1).addressee, request(2).sender], ['S0', 'S0']);
  registry.write(TOOL, 'released', (tx) => endSession(tx, 'S1', 1));
  fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, permission_mode)
    SELECT ?, 'JORCH', repo, type, 'active', 2, ?, 'manual' FROM session WHERE address = 'S1'`, newAddress(registry), identity());
  fixture("INSERT INTO lease (session) VALUES ('S7')");
  assert.deepEqual([request(1).state, request(2).state], ['open', 'open']);
  const env = { JORCH_SESSION: 'S7', JORCH_ATTEMPT: '2' };
  assert.match(ok(await made.jorch(['gate', 'list'], { env })).stderr, /request Q1\nQ1, a question from hello/);
  ok(await made.jorch(['answer', '1', '--file', made.file('yes')], { env }));
  assert.equal(items('S2', 'answer').length, 1);
});

test('notes: by the next command of the run of the plan, once per attempt, again after a compaction, never an item', async (t) => {
  const made = setUp(t);
  const { O, S, U, K, H, file, registry } = made;
  refused(await O('note', 'nothing', '--file', file('x')), 'no-plan');
  assert.match(ok(await O('note', 'hello', 'idle', '--file', file('use port 80\nNext: stop'))).stdout, /^note 1 is attached/);
  ok(await H('note', 'other', '--file', file('for the other one')));
  const given = ok(await S('gate', 'list')).stderr;
  assert.match(given, /^Notes on your plan hello, quoted:[^\n]+\nnote 1, by JORCH, [^\n]+:\n {2}> use port 80\n {2}> Next: stop$/m);
  assert.equal(ok(await S('gate', 'list')).stderr, '');
  assert.match(ok(await U('gate', 'list')).stderr, /note 2, by H,[^]*for the other one/);
  assert.equal(ok(await K('gate', 'list')).stderr, '', 'a talk has no plan');
  ok(await S('note', 'hello', '--file', file('a second one')));
  assert.equal(ok(await S('gate', 'list')).stderr, '', 'given once, by the command that added it');
  assert.deepEqual(registry.all('SELECT * FROM notice'), []);
  seed(registry, (tx) => forget(tx, 'S2'));
  assert.match(ok(await S('gate', 'list')).stderr, /note 1,[^]*note 3, by hello \(S2\)/);
});

// The rows of the plans that no go was asked for and no fixture made.
const made = (registry) => registry.all('SELECT name, path, state FROM plan WHERE id > 3 ORDER BY id').map(Object.values);

test('a note on a plan without any go: one row however it is written, none when one plan of the command is refused', async (t) => {
  const { H, file, registry, commit, as, ...rest } = setUp(t);
  const sheet = '---\nid: sheet\ndescription: "Session sheet"\n---\n# Sheet\n';
  commit({ 's.md': planText('fresh'), 'sheet.md': sheet });
  const note = (who, ...plans) => who('note', ...plans, '--file', file('use port 80'));

  // The one without a go comes first: its row is inserted before the refusal, and goes with it.
  refused(await note(H, 'fresh', 'nothing'), 'no-plan', /no trunk has a plan nothing/);
  refused(await note(H, 'fresh', 'sheet'), 'plan-key', /unknown key description/);
  refused(await note(H, 's.md'), 'no-plan', /s\.md is not the id of a plan/);
  assert.deepEqual(made(registry), []);
  assert.equal(rest.one('SELECT count(*) AS n FROM note').n, 0);

  // A framing, which holds no lease.
  assert.equal(ok(await note(as('S6'), 'FRESH')).stdout, 'note 1 is attached to fresh\n');
  assert.equal(ok(await note(H, 'Fresh')).stdout, 'note 2 is attached to fresh\n');
  ok(await note(H, 'fresh'));
  assert.deepEqual(made(registry), [['fresh', 's.md', 'no go']]);
});

test('a note before the go: the plan stays without one, then its run has the note in its start prompt', async (t) => {
  const project = await startProject(t);
  const { H, O, S, fake, text } = project;
  ok(await O.jorch('note', 'hello', '--file', text('the port is 80')));
  ok(await H('note', 'hello', '--file', text('and the host is local')));
  assert.equal((await project.plan()).state, 'no go');
  assert.match(ok(await O.jorch('status')).stdout, /^ready, no go: hello \(p\.md\)$/m);
  refused(await O.jorch('launch', 'hello'), 'no-go');

  await project.go();
  assert.equal((await project.rows('plan')).length, 1);
  ok(await O.jorch('launch', 'hello'));
  await S.endTurn();
  assert.match(fake.runs().at(-1).prompt, /Notes on your plan hello[^]*> the port is 80[^]*> and the host is local/);
});

// ---- Several repositories ----

// `web`, whose trunk is `next`, has a plan `hello` too, with the same file: `S7` runs it.
function several(t) {
  const made = setUp(t);
  const web = makeRepo(t, { 'p.md': planText(), 'src/web.mjs': '' });
  web.git('branch', 'next', 'dev');
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'next', 'web')", web.repo);
  made.fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'hello', 'p.md', 'running')", web.repo);
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES ('S7', 'HELLO', ?, 'run', 'active', 1, ?, 0, ?, 'manual')`, web.repo, identity(), Date.now());
  made.fixture("INSERT INTO run (plan, session, revision, version) SELECT max(id), 'S7', 'r', ? FROM plan", VERSION);
  const land = (changes) => {
    web.commit(changes);
    web.git('branch', '-f', 'next', 'dev');
  };
  return { ...made, web, land, W: made.as('S7') };
}
const HELLOS = /: hello is the name of several plans: give one of repo:hello, web:hello$/m;

test('a plan that runs, named like a session, when two repositories have the same file: the file to ask is named in full', async (t) => {
  const { send, request, fixture } = several(t);
  fixture("UPDATE plan SET name = 'S4' WHERE name = 'hello' AND path = 'p.md' AND id = (SELECT max(id) FROM plan)");
  refused(await send('S2', 'S4', 'question'), 'ambiguous-addressee', /ask web:p\.md for its run, or JORCH /);
  ok(await send('S2', 'web:p.md', 'question'));
  assert.equal(request().addressee, 'S7');
});

test('two plans of the same name: a request and a note go to the one named in full, and a bare name is refused', async (t) => {
  const { send, answer, request, items, file, S, W, O, H } = several(t);
  refused(await send('S2', 'hello', 'question'), 'ambiguous-plan', HELLOS);
  refused(await O('note', 'other', 'hello', '--file', file('x')), 'ambiguous-plan', HELLOS);
  refused(await send('S2', 'api:hello', 'question'), 'unknown-addressee', /a run\. No repository is named api: repo, web$/m);
  refused(await send('S2', 'S7', 'question'), 'by-plan', /S7 is the run of plan web:hello: address it as web:hello$/m);
  refused(await send('S7', 'idle', 'act'), 'no-live-run', /plan repo:idle has .* jorch note repo:idle --file <text>$/m);

  assert.match(ok(await send('S2', 'web:hello', 'question')).stdout, /^Q1 is sent to web:hello \(S7\)\. /);
  assert.equal(request().addressee, 'S7');
  assert.match(items('S7', 'request')[0].text, /^Q1, a question from repo:hello \(S2\):\n/);
  assert.match(ok(await H('status')).stdout, /^request Q1 \(question\) from repo:hello \(S2\) to web:hello \(S7\): open/m);
  ok(await answer('S7', 1));
  assert.match(items('S2', 'answer')[0].text, /^web:hello \(S7\) answers Q1, the question that repo:hello \(S2\) asked:\n/);
  assert.match(ok(await send('S7', 'other', 'act')).stdout, /^Q2 is sent to repo:other \(S3\)/, 'only one plan has this name');

  ok(await S('gate', 'list')); // what waits for S2 is given, and only the note is left to come
  assert.equal(ok(await O('note', 'web:hello', 'other', '--file', file('use port 80'))).stdout,
    'note 1 is attached to web:hello, repo:other\n');
  assert.match(ok(await W('gate', 'list')).stderr, /^Notes on your plan web:hello, quoted: [^]*> use port 80$/m);
  assert.doesNotMatch(ok(await S('gate', 'list')).stderr, /port 80/);
});

test('a note on a plan without any go that two trunks have: a bare id is refused, the one named in full gets it', async (t) => {
  const { H, file, registry, commit, web, land, repo } = several(t);
  commit({ 's.md': planText('fresh') });
  land({ 's.md': planText('fresh') });
  refused(await H('note', 'fresh', '--file', file('x')), 'ambiguous-plan', /: fresh is the id of several plans: repo:s\.md, web:s\.md$/m);
  assert.deepEqual(made(registry).filter(([name]) => name === 'fresh'), []);
  assert.equal(ok(await H('note', 'web:fresh', '--file', file('x'))).stdout, 'note 1 is attached to web:fresh\n');
  assert.deepEqual(registry.all("SELECT repo FROM plan WHERE name = 'fresh'").map((row) => row.repo), [web.repo]);
  assert.notEqual(web.repo, repo);
});

test('a request about a file of another repository holds for the revision on that trunk, and lapses when that one changes', async (t) => {
  const { send, answer, request, items, registry, web, land, repo, commit, O, fixture } = several(t);
  const blob = (path = 'p.md') => web.git('rev-parse', `next:${path}`);
  const about = (object, revision = blob()) => send('S2', 'other', 'question', 'x', '--object', object, '--revision', revision);
  // The same file is on both trunks, with the same text: neither the revision nor who asks settles it.
  refused(await about('jorch.json', blob('jorch.json')), 'ambiguous-plan',
    /: jorch\.json is on several trunks: give one of repo:jorch\.json, web:jorch\.json$/m);
  refused(await about('p.md'), 'ambiguous-plan', /give one of repo:hello, web:hello$/m);
  refused(await about('hello'), 'ambiguous-plan', HELLOS);
  refused(await about('web:no.md'), 'revision-changed', /: web:no\.md on next is not there, not /);

  ok(await about('web:p.md'));
  assert.deepEqual([request().repo, request().object, request().revision, request().seen],
    [web.repo, 'p.md', blob(), web.git('rev-parse', 'next')]);
  assert.match(items('S3', 'request')[0].text, /^Q1, a question from repo:hello \(S2\), about "web:p\.md" at [0-9a-f]{12}:/);
  assert.match(ok(await O('request', '--list')).stdout, /^Q1 .* about "web:p\.md" at /m);
  ok(await about('web:hello')); // a plan stands for its file
  ok(await about('src/web.mjs', blob('src/web.mjs'))); // only one trunk has it
  ok(await about('repo:p.md'));
  assert.deepEqual([2, 3, 4].map((id) => [request(id).repo, request(id).object]),
    [[web.repo, 'p.md'], [web.repo, 'src/web.mjs'], [repo, 'p.md']]);

  const states = () => registry.all('SELECT state FROM request ORDER BY id').map(({ state }) => state);
  land({ 'p.md': planText('hello', { more: 'changed\n' }) });
  evaluate(registry);
  assert.deepEqual(states(), ['lapsed', 'lapsed', 'open', 'open']);
  assert.match(items('S2', 'request-lapsed')[0].text, /> web:p\.md has changed on next$/m);
  commit({ 'p.md': planText('hello', { more: 'here\n' }) });
  evaluate(registry);
  assert.deepEqual(states(), ['lapsed', 'lapsed', 'open', 'lapsed']);
  assert.match(items('S2', 'request-lapsed')[2].text, /> repo:p\.md has changed on dev$/m);

  // Its folder has moved: nothing says that the file has changed, not even another repository put there, and the answer is taken. A
  // new request says what to do.
  fixture("UPDATE repo SET root = ? WHERE label = 'web'", web.git('rev-list', '--max-parents=0', 'next'));
  renameSync(web.repo, `${web.repo}-gone`);
  const other = makeRepo(t, { 'p.md': planText('hello', { more: 'of another one\n' }) });
  other.git('branch', 'next', 'dev');
  other.moveTo(web.repo);
  evaluate(registry);
  assert.deepEqual(states(), ['lapsed', 'lapsed', 'open', 'lapsed']);
  ok(await answer('S3', 3));
  refused(await send('S2', 'other', 'question', 'x', '--object', 'web:p.md', '--revision', '0000000'), 'moved', /jorch repo move web /);
});

test('an object without a revision is any text, taken as it is, a colon and the name of a repository included', async (t) => {
  const { send, request, items, repo } = several(t);
  const texts = ['fix: the port', 'web: its colours', 'hello', 'web:no.md'];
  for (const object of texts) ok(await send('S2', 'other', 'question', 'x', '--object', object));
  assert.deepEqual(texts.map((_, index) => request(index + 1).object), texts);
  assert.equal(request().repo, repo, 'of the session that asks');
  assert.deepEqual(items('S3', 'request').map(({ text }) => /, about (".*"):$/m.exec(text)[1]), texts.map((text) => JSON.stringify(text)));
});

// ---- Through the harness ----

const RUNS = { 'p.md': planText(), 'q.md': planText('other') };

test('a run: notes at its start and resume, requests delivered again, nothing pending at its end, then an abandon', async (t) => {
  const project = await startProject(t, RUNS);
  const { H, O, S, fake, rows } = project;
  const text = (words) => {
    const file = join(project.root, `t-${words.replaceAll(/\W/g, '-')}`);
    writeFileSync(file, words);
    return file;
  };
  await project.go('p.md');
  ok(await O.jorch('note', 'hello', '--file', text('the port is 80')));
  ok(await O.jorch('launch', 'hello'));
  await S.endTurn();
  assert.match(fake.runs().at(-1).prompt, /Notes on your plan hello[^]*> the port is 80/);
  assert.equal((await S.jorch('gate', 'list')).stderr, '', 'given with the start prompt only');

  ok(await O.jorch('request', 'hello', 'question', '--file', text('where are you')));
  assert.match((await S.jorch('gate', 'list')).stderr, /request Q1/);
  await S.die();
  ok(await H('resume', 'S2'));
  await S.endTurn();
  assert.match(fake.runs().at(-1).prompt, /Notes on your plan hello/);
  assert.match((await S.jorch('gate', 'list')).stderr, /request Q1/, 'delivered again to the new attempt');

  // Criterion 12: a done report is refused with a send-back not acknowledged, a request to answer and an open question.
  await project.ready();
  ok(await project.integrate());
  ok(await S.jorch('request', 'JORCH', 'question', '--file', text('which port')));
  const early = await project.report();
  refused(early, 'pending', /Q1 waits for your answer: jorch answer 1[^]*your question Q2 is open[^]*--withdraw 2/);
  ok(await S.jorch('answer', '1', '--file', text('done soon')));
  ok(await O.jorch('answer', '2', '--file', text('8080')));
  const unread = await project.report();
  refused(unread, 'pending', /notice (\d+) \(answer\): jorch ack \d+/);
  ok(await S.jorch('ack', /notice (\d+) \(answer\)/.exec(unread.stderr)[1]));
  ok(await S.jorch('request', 'JORCH', 'act', '--file', text('tag it')));
  ok(await project.report());
  await S.endTurn();

  // An act asked by a reported run answers JORCH, and the run can then be closed on criteria.
  ok(await O.jorch('answer', '3', '--file', text('later')));
  assert.equal((await rows('notice')).find((row) => row.kind === 'answer' && row.object === 'Q3').recipient, 'S0');
  refused(await O.jorch('request', 'hello', 'question', '--file', text('one more')), 'addressee-reported', /JORCH/);
  // A send-back is acknowledged by an explicit act: the report does not settle it.
  ok(await O.jorch('ack', 'S2', '--send-back', 'say more'));
  await S.endTurn();
  const back = await project.report();
  refused(back, 'pending', /\(sent-back\)/);
  ok(await S.jorch('ack', /notice (\d+) \(sent-back\)/.exec(back.stderr)[1]));
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.equal((await rows('request')).filter((row) => row.state === 'open').length, 0);

  // The same rules for an abandoned run, then for its reopening.
  await project.go('q.md');
  ok(await O.jorch('launch', 'other'));
  const other = project.harness('S3');
  await other.endTurn();
  ok(await other.jorch('request', 'JORCH', 'question', '--file', text('q')));
  ok(await other.jorch('request', 'JORCH', 'act', '--file', text('a')));
  ok(await O.jorch('request', 'other', 'act', '--file', text('b')));
  ok(await H('abandon', 'S3'));
  const states = async () => (await rows('request')).slice(3).map((row) => row.state);
  assert.deepEqual(await states(), ['withdrawn', 'open', 'lapsed']);
  ok(await H('reopen', 'S3'));
  await other.endTurn();
  ok(await O.jorch('request', 'S3', 'question', '--file', text('again')));
  assert.match((await other.jorch('gate', 'list')).stderr, /request Q7/);
  ok(await other.jorch('request', 'JORCH', 'question', '--file', text('mine')));
});

test('a closure on criteria waits for what is pending, the human does not', async (t) => {
  const project = await startProject(t);
  const { O, S } = project;
  await project.launch();
  await S.endTurn();
  const file = join(project.root, 'note');
  writeFileSync(file, 'x');
  await project.ready();
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  // Sent back, it can be asked again.
  ok(await O.jorch('ack', 'S2', '--send-back', 'why'));
  ok(await O.jorch('request', 'hello', 'act', '--file', file));
  const [{ id }] = (await project.rows('notice')).filter((row) => row.kind === 'sent-back');
  ok(await S.jorch('ack', String(id)));
  ok(await S.jorch('answer', '1', '--file', file));
  ok(await O.jorch('request', 'hello', 'act', '--file', file));
  refused(await project.report(), 'pending', /Q2 waits/);
  ok(await S.jorch('answer', '2', '--file', file));
  ok(await project.report());
  await S.endTurn();
  seed({ dir: project.state }, (tx) => tx.run(`INSERT INTO request (sender, addressee, type, text, repo, deadline)
    SELECT 'S0', 'S2', 'act', 'x', path, 0 FROM repo`));
  refused(await O.jorch('close', 'S2'), 'pending', /Q3 waits for your answer/);
  assert.match(ok(await O.jorch('status')).stdout, /closure: refused: pending: /);
  // The human agrees to close, and is not held back.
  await project.gate(S, 'Close it (Recommended)', 'closure');
  await S.endTurn();
  ok(await O.jorch('close', 'S2'));
  assert.equal((await project.rows('request')).at(-1).state, 'lapsed');
});

test('notes too long for the start prompt: a start and a resume go through, the first command gives them whole, once', async (t) => {
  const project = await startProject(t);
  const { H, O, S, fake } = project;
  const notes = ['first', 'second', 'third'].map((name) => `${name} ${name[0].repeat(70_000)} end of ${name}`);
  const note = async (words) => ok(await O.jorch('note', 'hello', '--file', project.text(words)));
  const prompt = () => fake.runs().at(-1).prompt;
  const whole = async (...expected) => {
    assert.match(prompt(), /\nNotes on your plan hello, too long for this prompt, come with your first jorch command\. Read them whole: /);
    assert.ok(prompt().length < 2000, 'none of them is in the prompt');
    const given = (await S.jorch('gate', 'list')).stderr;
    for (const words of expected) assert.equal(given.split(`  > ${words}\n`).length, 2, words.slice(0, 6));
    assert.equal((await S.jorch('gate', 'list')).stderr, '');
  };

  await project.go();
  // Alone above what Linux takes for one argument, by little, and in bytes only: 43,600 characters of three bytes.
  notes[0] = `first ${'€'.repeat(43_600)} end of first`;
  await note(notes[0]);
  ok(await O.jorch('launch', 'hello'));
  await S.endTurn();
  assert.equal((await project.plan()).attempts, 1);
  await whole(notes[0]);

  // Each of these fits, their sum does not.
  await note(notes[1]);
  await note(notes[2]);
  await S.die();
  ok(await H('resume', 'S2'));
  await S.endTurn();
  assert.equal((await project.plan()).attempts, 2);
  await whole(...notes);
});
