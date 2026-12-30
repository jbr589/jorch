// What waits for somebody without saying so: the silent session, the one that nothing reaches, and the status that shows both.
// A delay passes by moving the recorded times back, or as the time given: none is waited for.
import { makeRepo, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY as D, HOOKS, SILENCE_DELAY as S, VERSION } from '../src/config.mjs';
import { dialogWaits } from '../src/harness/claude-code.mjs';
import { identity } from '../src/hold.mjs';
import { acknowledge, evaluate, take } from '../src/pending.mjs';
import { ack } from '../src/report.mjs';
import { addWeb, begun, ok, planText, startProject, until } from './helpers/e2e.mjs';
import { useFake } from './helpers/fake-harness.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DEAD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' }); // a process that does not run

// `S1` is the orchestrator, `S2` runs a plan, `S3` is a talk; all idle, each with its wait. The process of the test stands for
// their harnesses and their waits.
function setUp(t) {
  const made = makeRepo(t);
  const fake = useFake(t, made.state);
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, listener, turn, turn_at, harness_id,
    permission_mode) VALUES (?, ?, ?, ?, 'active', 1, ?, ?, 0, ?, ?, 'manual')`;
  for (const [address, type] of [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'talk']]) {
    const talk = `TALK-${address}`;
    fixture(session, address, type.toUpperCase(), made.repo, type, identity(), identity(), Date.now(), talk);
    fixture('INSERT INTO transcript VALUES (?, ?, ?)', address, talk, join(made.root, `${talk}.jsonl`));
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'p', 'p.md', 'running')", made.repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S2', 'r', ?)", VERSION);

  const set = (column, value, address = 'S2') => fixture(`UPDATE session SET ${column} = ? WHERE address = ?`, value, address);
  const one = (address = 'S2') => registry.get('SELECT * FROM session WHERE address = ?', address);
  const signals = () => registry
    .all("SELECT recipient, kind, object, handled FROM notice WHERE kind IN ('silent', 'deaf') ORDER BY id")
    .map((row) => Object.values(row).join(' '));
  const start = Date.now(); // of a dialog and of what is said around it: how long the test takes between the two does not count
  const project = {
    ...{ ...made, fake, registry, fixture, set, one, signals },
    look: (after = 0) => evaluate(registry, Date.now() + after),
    ago: (ms) => Date.now() - ms,
    // The harness shows a permission of `address`, `ms` ago, during a turn that began then.
    dialog(ms, address = 'S2') {
      set('turn', 1, address);
      set('turn_at', start - ms, address);
      set('dialog', JSON.stringify({ tool: 'Bash', since: start - ms }), address);
    },
    said(address, type, ms) {
      const row = { type, timestamp: new Date(start - ms).toISOString() };
      appendFileSync(join(made.root, `TALK-${address}.jsonl`), `${JSON.stringify(row)}\n`);
    },
    status: async (...words) => {
      const result = await made.jorch(['status', ...words], { env: fake.env });
      assert.equal(result.code, 0, result.stderr);
      return result.stdout;
    },
  };
  return project;
}

test('a silent session is signalled to the orchestrator at the silence delay, once for each silence', (t) => {
  const made = setUp(t);
  made.set('state', 'reported', 'S3');
  const last = made.ago(S);
  made.set('turn_at', last);
  evaluate(made.registry, last + S - 1);
  assert.deepEqual(made.signals(), []);
  evaluate(made.registry, last + S);
  assert.deepEqual(made.signals(), ['S0 silent S2 0']);
  const { id, text } = made.registry.get("SELECT id, text FROM notice WHERE kind = 'silent'");
  assert.match(text, /\nNext: ask for its report: jorch request p act --file <text>; then tell the human: jorch show S2$/);
  acknowledge(made.registry, { session: 'S1', attempt: 1 }, id);
  made.look(5 * HOUR);
  assert.deepEqual(made.signals(), ['S0 silent S2 1']);
  // It speaks again, then not: another silence.
  made.fixture('UPDATE notice SET at = at - ?', 3 * S);
  made.set('turn_at', made.ago(S + MIN));
  made.look();
  assert.deepEqual(made.signals(), ['S0 silent S2 1', 'S0 silent S2 0']);
  made.set('turn_at', Date.now() + 1000);
  made.look();
  assert.deepEqual(made.signals(), ['S0 silent S2 1', 'S0 silent S2 1'], 'T closes the signal of a silence that is over');
});

test('a silent session without a run is for the human to look at: it is not asked for a report', (t) => {
  const made = setUp(t);
  made.fixture('UPDATE run SET live = 0'); // reopened
  for (const address of ['S2', 'S3']) made.set('turn_at', made.ago(S + MIN), address);
  made.look();
  const texts = made.registry.all("SELECT object, text FROM notice WHERE kind = 'silent' ORDER BY object").map(Object.values);
  assert.deepEqual(texts, ['S2', 'S3'].map((it) => [it, `${it} stays silent\nNext: tell the human: jorch show ${it}`]));
});

test('not silent: a command an hour ago, a permission that waits, an open gate, an ended turn or the orchestrator', (t) => {
  const made = setUp(t);
  made.set('turn', 1);
  made.set('turn_at', made.ago(HOUR)); // its turn began 3 hours ago
  made.dialog(8 * HOUR, 'S3');
  made.said('S3', 'assistant', 9 * HOUR);
  made.set('turn_at', made.ago(9 * HOUR), 'S1');
  made.set('listener', null, 'S3');
  made.look();
  made.look(D);
  assert.deepEqual([made.one('S3').deaf_since, made.signals()], [null, []], 'its turn runs as long as its dialog waits');
  made.set('state', 'reported');
  made.set('turn_at', made.ago(9 * HOUR));
  made.fixture("INSERT INTO gate (session, type, target, question, options) VALUES ('S2', 'closure', 'S2', 'q', '[]')");
  made.look();
  made.set('state', 'active');
  made.look();
  assert.deepEqual(made.signals(), []);
});

test('a dialog waits until the transcript says otherwise, inputs put in the queue apart', async (t) => {
  const made = setUp(t);
  made.dialog(HOUR);
  made.said('S2', 'assistant', HOUR - 1500);
  made.said('S2', 'queue-operation', MIN);
  assert.match(await made.status(), /waits for you, S2: Bash waits for your answer since \S+Z\n[^]*S2 run RUN: active, waiting since/);
  made.said('S2', 'user', MIN); // approved: the call has run
  made.said('S2', 'queue-operation', MIN); // the last line is not the one that tells
  const shown = await made.status();
  assert.ok(!/waits for your answer/.test(shown), shown);
  assert.match(shown, /S2 run RUN: active\n/);

  const file = join(made.root, 'long.jsonl');
  const at = (ms) => JSON.stringify({ type: 'user', timestamp: new Date(ms).toISOString(), text: 'x'.repeat(200_000) });
  writeFileSync(file, `${at(1000)}\n${at(9000)}\n`);
  assert.deepEqual([dialogWaits(file, 1000), dialogWaits(file, 7000), dialogWaits(join(made.root, 'none'), 0)], [false, true, true]);
});

test('an idle session without a wait is noted when first seen, and signalled after the delivery delay', async (t) => {
  const made = setUp(t);
  made.set('turn_at', made.ago(3 * HOUR), 'S3');
  made.set('state', 'reported', 'S3');
  // Its wait ends to wake it, and the turn starts a second later: nothing, then or later.
  made.set('listener', null, 'S3');
  made.look();
  assert.ok(made.one('S3').deaf_since);
  made.set('turn', 1, 'S3');
  made.set('turn_at', Date.now(), 'S3');
  made.look(1000);
  assert.equal(made.one('S3').deaf_since, null);
  made.look(D);
  assert.deepEqual(made.signals(), []);
  // A prompt erases it too: a whole turn may run between two looks.
  made.set('deaf_since', made.ago(HOUR), 'S3');
  const payload = { hook_event_name: 'UserPromptSubmit', session_id: 'TALK-S3', transcript_path: join(made.root, 'TALK-S3.jsonl') };
  const env = { JORCH_SESSION: 'S3', JORCH_ATTEMPT: '1' };
  assert.equal((await made.jorch(['hook'], { env, input: JSON.stringify(payload) })).code, 0);
  assert.equal(made.one('S3').deaf_since, null);
  // Its wait is killed: the delay runs from the moment T sees it.
  made.set('turn', 0, 'S3');
  made.set('listener', DEAD, 'S3');
  made.look();
  const since = made.one('S3').deaf_since;
  evaluate(made.registry, since + D - 1000);
  assert.deepEqual(made.signals(), []);
  evaluate(made.registry, since + D);
  assert.deepEqual(made.signals(), ['S0 deaf S3 0']);
  made.fixture("UPDATE notice SET handled = 1 WHERE kind = 'deaf'");
  evaluate(made.registry, since + 5 * D);
  assert.deepEqual(made.signals(), ['S0 deaf S3 1']);
  // A wait records itself, then dies: another cause.
  made.set('deaf_since', null, 'S3');
  made.fixture("UPDATE notice SET at = at - ?", 3 * D);
  made.look();
  made.look(D);
  assert.deepEqual(made.signals(), ['S0 deaf S3 1', 'S0 deaf S3 0']);
  made.set('process', DEAD, 'S3');
  made.look(D);
  made.look(D); // what is over is seen at the next look
  assert.deepEqual([made.one('S3').deaf_since, made.signals()], [null, ['S0 deaf S3 1', 'S0 deaf S3 1']]);
});

test('a deaf orchestrator is signalled to the human, and never its own silence', (t) => {
  const made = setUp(t);
  made.set('turn_at', made.ago(9 * HOUR), 'S1');
  made.set('listener', null, 'S1');
  made.look();
  made.look(D);
  assert.deepEqual(made.signals(), ['H deaf S1 0']);
});

test('the two sessions of a handover are told as dead or deaf from its deadline on; one that is relieved or given up, never', (t) => {
  // `S2` hands its run over to `S4`. The deadline comes after the delivery delay.
  const relief = (dead) => {
    const made = setUp(t);
    made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, listener, turn, turn_at)
      SELECT 'S4', name, repo, type, 'active', 2, process, listener, 0, turn_at FROM session WHERE address = 'S2'`);
    made.fixture(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, deadline)
      VALUES ('S2', 1, 'S4', 'x', ?)`, Date.now() + 3 * D);
    for (const address of ['S2', 'S4']) made.set(dead ? 'process' : 'listener', dead ? DEAD : null, address);
    const told = () => made.registry.all("SELECT recipient, kind, object FROM notice WHERE kind IN ('interrupted', 'deaf', 'late')")
      .map((row) => Object.values(row).join(' '));
    return { ...made, told };
  };
  for (const [dead, kind] of [[true, 'interrupted'], [false, 'deaf']]) {
    const made = relief(dead);
    for (const after of [0, D, 3 * D - MIN]) made.look(after);
    assert.deepEqual(made.told(), [], kind);
    made.look(3 * D + MIN); // whether or not anybody has given it up
    assert.deepEqual(made.told(), [`S0 ${kind} S2`, `S0 ${kind} S4`]);

    const other = relief(dead);
    other.fixture("UPDATE handover SET state = 'given-up'");
    other.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('S4', 'instruction', 'I1', 'x')"); // held back
    for (const after of [0, D, 9 * D]) other.look(after);
    assert.ok(other.told().includes(`S0 ${kind} S2`));
    assert.deepEqual(other.told().filter((line) => line.endsWith(' S4')), [], 'nobody resumes the incoming one');
  }
  const made = setUp(t);
  made.fixture("UPDATE lease SET state = 'relieved'");
  made.set('state', 'relieved', 'S1');
  made.set('listener', null, 'S1');
  for (const after of [0, D, 9 * D]) made.look(after);
  assert.deepEqual(made.signals(), []);
});

test('status says that the orchestrator is gone of the one that holds the job only, neither relieved nor to relieve it', async (t) => {
  const made = setUp(t);
  const another = (address, state) => made.fixture(`INSERT INTO session
    (address, name, repo, type, state, attempt, process, permission_mode)
    SELECT ?, name, repo, type, ?, 2, ?, 'manual' FROM session WHERE address = 'S1'`, address, state, DEAD);
  const gone = async () => (await made.status()).match(/^waits for you, S\d: the orchestrator is gone/gm) ?? [];
  another('S4', 'relieved');
  another('S5', 'active');
  made.fixture("INSERT INTO lease (session, state) VALUES ('S4', 'relieved')");
  // Given up, and its group does not stop: it stays there.
  made.fixture(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline)
    VALUES ('S1', 1, 'S5', 'x', 'given-up', 0)`);
  made.fake.set({ stuck: 'S5' });
  assert.deepEqual(await gone(), []);
  assert.match(await made.status(), /^S5, which relieves nobody any more, cannot be ended: the group of S5 does not stop$/m);
  made.set('process', DEAD, 'S1');
  assert.deepEqual(await gone(), ['waits for you, S1: the orchestrator is gone']);
});

test('status: what waits for the human first, then the sessions and the plans that wait; the same in JSON', async (t) => {
  const made = setUp(t);
  made.set('listener', null, 'S3');
  made.set('process', DEAD, 'S1');
  made.fixture("INSERT INTO gate (session, type, target, question, options) VALUES ('S3', 'closure', 'S3', 'q', '[]')");
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('H', 'gate-waiting', 'G1', 'G1 waits\nNext: look')");
  made.commit({ 'q.md': planText('q') });
  const queued = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'q', 'q.md', ?, 'queued')";
  made.fixture(queued, made.repo, made.git('rev-parse', 'dev:q.md'));
  const shown = await made.status();
  const lines = [
    'waits for you, S3: G1 \\(closure\\) waits for your answer since \\S+Z',
    'waits for you, G1: notice 1: G1 waits since \\S+Z, addressed to the human, who closes it with jorch ack 1 in a terminal, '
      + 'unless its cause ends first',
    'waits for you, S1: the orchestrator is gone: jorch resume S1, or if that fails: jorch start \\S+ --permission-mode manual --replace',
    'S1 ORCHESTRATOR: active, interrupted',
    '  context: unknown',
    'S2 run RUN: active',
    '  context: unknown; plan p: running, 0 of 5 attempts; interactive: unknown',
    '  in flight: .*',
    '  closure: .*',
    'S3 talk TALK: active, waiting since \\S+Z, no wait',
    '  context: unknown; interactive: unknown',
    '  in flight: .*',
    '  closure: .*',
    'slots: 1 of 3, held by S2 \\(p\\)',
    'plan q has its go and waits: jorch launch q',
  ];
  assert.match(shown, new RegExp(`^${lines.join('\n')}\n$`));
  const { human, sessions, plans, problems } = JSON.parse(await made.status('--json'));
  assert.deepEqual(human.map(({ kind, about }) => `${kind} ${about}`), ['gate S3', 'notice G1', 'orchestrator S1']);
  assert.partialDeepStrictEqual(sessions, [
    { address: 'S1', observed: 'interrupted', noWait: false },
    { address: 'S2', run: { plan: 'p', attempts: 0 }, noWait: false, background: null },
    { address: 'S3', observed: 'waiting', noWait: true, run: null },
  ]);
  assert.deepEqual([plans, problems], [[{ name: 'q', tier: null, effort: null, writer: null, estimate: null, next: 'jorch launch q', waits: null, shares: [] }], []]);
});

test('status says the type of each session between address and name, none for an orchestrator, and the JSON keeps the name', async (t) => {
  const made = setUp(t);
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, permission_mode)
    VALUES ('S4', 'IDEA', ?, 'framing', 'active', 1, 'manual')`, made.repo);
  const heads = (await made.status()).split('\n').filter((line) => /^S\d/.test(line)).map((line) => line.split(':')[0]);
  assert.deepEqual(heads, ['S1 ORCHESTRATOR', 'S2 run RUN', 'S3 talk TALK', 'S4 framing IDEA']);
  const { sessions } = JSON.parse(await made.status('--json'));
  assert.deepEqual(sessions.map(({ name, type }) => [name, type]),
    [['ORCHESTRATOR', 'orchestrator'], ['RUN', 'run'], ['TALK', 'talk'], ['IDEA', 'framing']]);
});

test('a yes given ahead shows as long as it is in force, and not once its end has come', async (t) => {
  const made = setUp(t);
  made.fixture(`INSERT INTO gate (session, type, target, subject, question, options, state, decision, decided_at)
    VALUES ('S1', 'closure', 'S0', ?, '?', '[]', 'decided', 'ahead', 1)`, '');
  const until = (end) => made.fixture('UPDATE gate SET subject = ?', end);
  const line = async () => (await made.status()).match(/^yes given ahead .*$/m)?.[0];
  const ahead = async () => JSON.parse(await made.status('--json')).ahead;
  const says = (end) => `yes given ahead G1: each finished talk, framing and run whose work is all on the trunk, and each former orchestrator, may be closed without a question, until ${end}: `
    + 'jorch gate withdraw G1 takes it back';
  assert.equal(await line(), says('you take it back'));
  assert.deepEqual(await ahead(), { gate: 1, ends: null });
  const end = new Date(Date.now() + HOUR);
  until(end.toISOString());
  assert.equal(await line(), says(end.toISOString()));
  assert.deepEqual(await ahead(), { gate: 1, ends: end.getTime() });

  // Relieved without its handover, it has no note to read from: the yes does not cover it, and the status still shows.
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, permission_mode)
    VALUES ('S4', 'JORCH', ?, 'orchestrator', 'relieved', 1, 'manual')`, made.repo);
  assert.match(await made.status(), /^S4 JORCH: relieved\n[^]*next, for the orchestrator: announce its closure\. Why: S4 has left no note, so G1 does not cover it: /m);
  until(new Date().toISOString());
  assert.deepEqual([await line(), await ahead()], [undefined, null]);
});

test('status says which sessions a key pays, and only the commands and notices for the human name its file', async (t) => {
  const made = setUp(t);
  for (const address of ['S1', 'S3']) made.set('key_file', '/nowhere/the-key', address);
  const shown = await made.status();
  assert.match(shown, /^S1 ORCHESTRATOR: active, paid by a key$/m);
  assert.match(shown, /^S3 talk TALK: active, paid by a key$/m);
  assert.match(shown, /^S2 run RUN: active$/m);
  assert.doesNotMatch(shown, /the-key/);
  const json = await made.status('--json');
  assert.deepEqual(JSON.parse(json).sessions.map(({ payer }) => payer), ['key', 'claude', 'key']);
  assert.doesNotMatch(json, /the-key/);

  made.set('process', DEAD, 'S1'); // gone: the command for the human names it
  const start = "jorch start \\S+ --permission-mode manual --api-key-file '/nowhere/the-key' --replace";
  const again = `^waits for you, S1: the orchestrator is gone: jorch resume S1, or if that fails: ${start}$`;
  assert.match(await made.status(), new RegExp(again, 'm'));
  made.set('state', 'closed', 'S1'); // nobody holds the lease
  assert.match(await made.status(), new RegExp(`^waits for you, S1: the orchestrator is gone: ${start}$`, 'm'));
});

test('status gives the size of the context of each session, read at that moment and kept nowhere', async (t) => {
  const made = setUp(t);
  const reach = (address, tokens) => {
    const row = { type: 'assistant', message: { role: 'assistant', usage: { input_tokens: 3, cache_read_input_tokens: tokens - 3 } } };
    appendFileSync(join(made.root, `TALK-${address}.jsonl`), `${JSON.stringify(row)}\n`);
  };
  reach('S1', 212_345);
  reach('S2', 37_424);
  const shown = await made.status();
  assert.match(shown, /^S1 ORCHESTRATOR: active\n {2}context: 212345\nS2 run RUN: active\n {2}context: 37424; plan p: .*; interactive: /m);
  assert.match(shown, /^S3 talk TALK: active\n {2}context: unknown; interactive: /m);
  reach('S1', 90_453);
  const { sessions } = JSON.parse(await made.status('--json'));
  assert.deepEqual(sessions.map(({ context }) => context), [90_453, 37_424, null]);
  assert.doesNotMatch(JSON.stringify(made.registry.dump()), /212345|37424|90453/);
});

test('a notice that status shows to the human is closed by them only, and whoever else tries is told whose it is', async (t) => {
  const made = setUp(t);
  made.set('hooks', HOOKS, 'S1');
  const add = 'INSERT INTO notice (recipient, kind, object, text) VALUES (?, ?, ?, ?)';
  made.fixture(add, 'H', 'gate-unproven', 'G1', 'no proof\nNext: look');
  made.fixture(add, 'S0', 'turn-failed', 'S2', 'S2 failed\nNext: tell the human');
  const ack = (id, env = {}) => made.jorch(['ack', id], { env: { ...made.fake.env, ...env } });
  const S1 = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const human = 'addressed to the human, who closes it with jorch ack 1 in a terminal';
  const shown = await made.status();
  assert.match(shown, new RegExp(`^waits for you, G1: notice 1: no proof since \\S+Z, ${human}$`, 'm'));
  assert.match(shown, /^waits for you, S2: notice 2: S2 failed since \S+Z, addressed to the orchestrator, who closes it with jorch ack 2, unless its cause/m);
  assert.equal(JSON.parse(await made.status('--json')).human[0].closes, human);

  const first = (result) => [result.code, result.stderr.split('\n')[0]];
  assert.deepEqual(first(await ack('1', S1)), [3, `refused: not-yours: notice 1 is ${human}`]);
  assert.match(first(await ack('2'))[1], /^refused: not-yours: notice 2 is addressed to the orchestrator, /);
  assert.deepEqual(first(await ack('9', S1)), [3, 'refused: unknown-notice: there is no notice 9']);
  const open = () => made.registry.all('SELECT id FROM notice WHERE handled = 0 AND id < 3').map(({ id }) => id);
  assert.deepEqual(open(), [1, 2]);
  assert.equal((await ack('1')).code, 0);
  assert.equal((await ack('2', S1)).code, 0);
  assert.deepEqual(open(), []);
  assert.match(first(await ack('1', S1))[1], /^refused: not-yours: notice 1 is addressed to the human, and is closed$/);
});

test('show attaches the window of an open session, and of no other', async (t) => {
  const made = setUp(t);
  const show = (address) => made.jorch(['show', address], { env: made.fake.env });
  assert.equal((await show('S2')).stdout, 'window of S2-1\n');
  assert.match((await show('S9')).stderr, /^refused: unknown-session: /);
});

const O = { session: 'S1', attempt: 1 };
const notices = (made, kind) => made.registry.all('SELECT handled FROM notice WHERE kind = ? ORDER BY id', kind).map((row) => row.handled);
// A hook or a command of `S2`, as its harness runs it.
const asRun = (made, args, options = {}) => {
  made.set('hooks', HOOKS);
  return made.jorch(args, { env: { ...made.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' }, ...options });
};
async function hook(made, event, more = {}) {
  const input = { hook_event_name: event, session_id: 'TALK-S2', transcript_path: join(made.root, 'TALK-S2.jsonl'), ...more };
  assert.equal((await asRun(made, ['hook'], { input: JSON.stringify(input) })).code, 0);
}

test('a report sent back long after it was filed starts the silence anew', (t) => {
  const made = setUp(t);
  made.fixture(`INSERT INTO report (session, version, verdict, fields, detail, precheck, anomalies)
    VALUES ('S2', 1, 'question', '{}', 'd', 'ANOMALY', '[]')`);
  made.set('state', 'reported');
  made.set('turn_at', made.ago(3 * HOUR));
  ack(made.registry, O, 'S2', 'the answer is 4');
  made.look();
  assert.deepEqual(made.signals(), []);
});

test('a send-back to a session whose end of turn was lost is signalled after its own delay', (t) => {
  const made = setUp(t);
  made.fixture(`INSERT INTO report (session, version, verdict, fields, detail, precheck, anomalies)
    VALUES ('S2', 1, 'question', '{}', 'd', 'ANOMALY', '[]')`);
  made.set('state', 'reported');
  made.set('turn', 1);
  made.set('turn_at', made.ago(3 * HOUR));
  ack(made.registry, O, 'S2', 'the answer is 4');
  assert.notEqual(made.registry.get("SELECT since FROM notice WHERE kind = 'sent-back'").since, null);
});

test('a permission approved after hours, which no hook tells: the turn goes on from now, written once', (t) => {
  const made = setUp(t);
  made.set('hooks', HOOKS);
  made.dialog(8 * HOUR);
  made.fixture(`INSERT INTO notice (recipient, kind, object, text, marks, marked_at, mark_attempt)
    VALUES ('S2', 'sent-back', 'S2', 'x', 1, ?, 1)`, made.ago(8 * HOUR));
  made.set('listener', null);
  made.said('S2', 'user', 1000);
  made.look();
  assert.deepEqual([made.one().dialog, made.signals(), notices(made, 'late')], [null, [], []]);
  assert.deepEqual(take(made.registry, { session: 'S2', attempt: 1 }), [], 'not given again in the middle of its turn');
  const events = () => made.registry.get('SELECT count(*) AS n FROM event').n;
  const before = events();
  made.look();
  assert.deepEqual([events(), made.one().deaf_since, made.signals()], [before, null, []]);
});

test('status says since when a session is silent, and that its turn failed, told once until it works again', async (t) => {
  const made = setUp(t);
  made.set('turn_at', made.ago(HOUR), 'S3');
  const since = new Date(made.one('S3').turn_at).toISOString();
  assert.ok((await made.status()).includes(`in flight: turn over since ${since},`));

  await hook(made, 'StopFailure', { error: 'overloaded' });
  await hook(made, 'Interrupt', { reason: 'stop' });
  assert.deepEqual(notices(made, 'turn-failed'), [0]);
  const shown = await made.status();
  assert.match(shown, /^waits for you, S2: notice \d+: a turn of S2 ended on an error \(overloaded\)/m);
  assert.match(shown, /in flight: turn failed since \S+Z,/);
  const run = JSON.parse(await made.status('--json')).sessions.find(({ address }) => address === 'S2');
  assert.deepEqual([run.turn, run.lastSign], ['failed', made.one().turn_at]);

  await hook(made, 'UserPromptSubmit');
  made.look();
  assert.deepEqual(notices(made, 'turn-failed'), [1]);
  await hook(made, 'Interrupt', { reason: 'stop' });
  assert.deepEqual(notices(made, 'turn-failed'), [1, 0]);
});

test('an interruption is over once the session has a new attempt, a closure to ask once its gate is asked', (t) => {
  const made = setUp(t);
  made.set('process', DEAD);
  made.look();
  assert.deepEqual(notices(made, 'interrupted'), [0]);
  made.set('process', identity());
  made.set('attempt', 2);
  made.look();
  assert.deepEqual(notices(made, 'interrupted'), [1]);

  made.set('state', 'reported');
  made.set('hooks', HOOKS);
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('S2', 'closure-needed', 'S2', 'x')");
  ask(made.registry, { session: 'S2', attempt: 2 }, 'closure');
  assert.deepEqual(notices(made, 'closure-needed'), [1]);
});

test('status names the command that starts an orchestrator when nobody holds the lease', async (t) => {
  const made = setUp(t);
  made.set('state', 'closed', 'S1'); // as after a --replace whose harness died
  const gone = /waits for you, S1: the orchestrator is gone: jorch start \S+ --permission-mode manual --replace\n/g;
  assert.equal((await made.status()).match(gone)?.length, 1);
  made.fixture("UPDATE session SET state = 'closed'");
  assert.equal(await made.status(), 'no session is open\n');
});

test('a command that is refused is a sign of life, recorded when the former one is old; a wrong usage is none', async (t) => {
  const made = setUp(t);
  made.set('turn', 1);
  const old = made.ago(3 * HOUR);
  made.set('turn_at', old);
  assert.equal((await asRun(made, ['integrate'])).code, 2);
  assert.equal(made.one().turn_at, old);
  for (const args of [['ack', '99'], ['status']]) {
    made.set('turn_at', old);
    await asRun(made, args);
    assert.ok(made.one().turn_at > old, args[0]);
    assert.deepEqual(made.signals(), [], 'it does not signal its own session');
  }
  const signed = () => made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'sign'").n;
  const before = signed();
  await asRun(made, ['gate', 'list']);
  assert.equal(signed(), before);
});

test('the first status already shows what is due', async (t) => {
  const made = setUp(t);
  made.fixture("INSERT INTO notice (recipient, kind, object, text, since) VALUES ('S0', 'report', 'S2', 'r', ?)", made.ago(HOUR));
  assert.match(await made.status(), /S1 is late: report S2/);
});

test('several gates: all shown with their session, the oldest first; one answered or lapsed leaves the others', async (t) => {
  const made = setUp(t);
  const gate = "INSERT INTO gate (session, type, target, question, options, asked_at) VALUES (?, 'closure', ?, 'q', '[]', ?)";
  for (const [address, ago] of [['S1', MIN], ['S2', HOUR], ['S3', 2 * HOUR]]) made.fixture(gate, address, address, made.ago(ago));
  const shown = async () => JSON.parse(await made.status('--json')).human.filter(({ kind }) => kind === 'gate')
    .map(({ about }) => about);
  assert.deepEqual(await shown(), ['S3', 'S2', 'S1']);
  made.fixture("UPDATE gate SET state = 'decided' WHERE session = 'S2'");
  assert.deepEqual(await shown(), ['S3', 'S1']);
  made.set('state', 'closed', 'S3');
  assert.deepEqual(await shown(), ['S1']);
});

test('a run that waits for its acceptance: the status says it first, with its slot and the plan that requires it', async (t) => {
  const files = { 'p.md': planText('hello', { acceptance: 'yes' }), 'q.md': planText('after', { requires: 'hello' }) };
  const project = await startProject(t, files);
  await project.launch();
  await project.go('q.md');
  await project.ready();
  await project.tried();
  ok(await project.S.jorch('gate', 'ask', 'acceptance'));
  const { stdout } = ok(await project.H('status'));
  assert.match(stdout, /^waits for you, S2: G3 \(acceptance\) waits for your answer since \S+\n/);
  assert.match(stdout, /\nS2 run HELLO: active, waiting since /);
  assert.match(stdout, /\nslots: 1 of 3, held by S2 \(hello\)\nplan after has its go and waits: [^\n]*hello/);
  const { human, sessions, plans } = JSON.parse(ok(await project.H('status', '--json')).stdout);
  assert.deepEqual(human.map(({ kind, about }) => [kind, about]), [['gate', 'S2']]);
  assert.equal(sessions.find(({ address }) => address === 'S2').observed, 'waiting');
  assert.equal(plans[0].waits.code, 'prerequisite');
});

test('status: the slots, each plan with its command or why it waits and what it shares, whatever cannot be read', async (t) => {
  const project = await startProject(t, { 'p.md': planText(), 'other.md': planText('other') });
  await project.launch();
  await project.go('other.md');
  const status = async (...words) => ok(await project.H('status', ...words)).stdout;
  const shared = 'shares files with S2 (hello): src/**, test/**';
  assert.ok((await status()).endsWith(`slots: 1 of 3, held by S2 (hello)\nplan other has its go and waits: jorch launch other; ${shared}\n`));
  writeFileSync(join(project.state, 'config.json'), '{"slots": 1}');
  const full = JSON.parse(await status('--json'));
  assert.deepEqual(full.slots, { used: 1, total: 1 });
  assert.deepEqual(full.plans, [{ name: 'other', tier: null, effort: null, writer: null, estimate: null, next: null,
    waits: { code: 'no-slot', reason: 'no slot is free, 1 taken of 1, by S2 (hello)' },
    shares: [{ session: 'S2', plan: 'hello', files: ['src/**', 'test/**'], more: 0 }] }]);
  writeFileSync(join(project.state, 'config.json'), 'null');
  assert.match(await status(), /^waits for you, config\.json: \S+config\.json must hold a JSON object\n[^]*\nslots: 1 of unknown/);
  writeFileSync(join(project.state, 'config.json'), '{"slots": 3}');
  // Raised: the command is there at once, and the orchestrator is woken.
  assert.match(await status(), /\nplan other has its go and waits: jorch launch other; /);
  const main = project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  assert.match((await main('wait', '--hook', '86400')).stderr, /slot-free \d+\n[^]*Next: jorch launch other\n/);
  // The repository goes: of the live run, and of the plan that is queued.
  renameSync(project.repo, `${project.repo}-gone`);
  const broken = ok(await project.jorch(['status'], { cwd: project.root })).stdout;
  assert.match(broken, /\nS2 run HELLO: active[^]*\n {2}closure: refused: [^\n]+\nslots: 1 of 3[^\n]+\nplan other has its go and waits: [^\n]+\n$/);
  renameSync(`${project.repo}-gone`, project.repo);
});

test('status: a plan that waits names each run whose files it shares, and counts those past the fifth', async (t) => {
  const made = setUp(t);
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `src/${name}.mjs`);
  made.commit({
    ...Object.fromEntries(six.map((file) => [file, ''])), 'p.md': planText('p', { scope: ['src/**'] }),
    'five.md': planText('five', { scope: six.slice(1) }), 'q.md': planText('q', { scope: ['src/**'] }),
  });
  const revision = (file) => made.git('rev-parse', `dev:${file}`);
  made.fixture('UPDATE run SET revision = ?', revision('p.md'));
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, permission_mode)
    VALUES ('S4', 'FIVE', ?, 'run', 'active', 1, 'manual')`, made.repo);
  made.fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'five', 'five.md', 'running')", made.repo);
  made.fixture("INSERT INTO run (plan, session, revision, version) VALUES (2, 'S4', ?, ?)", revision('five.md'), VERSION);
  made.fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'q', 'q.md', ?, 'queued')", made.repo, revision('q.md'));
  // Of the first run, the six files and the pattern that both plans have; of the second one, five files: no count.
  const shared = [`S2 (p): ${six.slice(0, 5).join(', ')} and 2 more`, `S4 (five): ${six.slice(1).join(', ')}`];
  const line = `plan q has its go and waits: jorch launch q${shared.map((one) => `; shares files with ${one}`).join('')}`;
  assert.deepEqual((await made.status()).match(/^plan q .*$/gm), [line]);
});

test('status: each session and plan with its repository, and a line for one with open work as long as it lacks something', async (t) => {
  const project = await startProject(t);
  const { H, fake, repo } = project;
  const alone = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual([alone.repos, alone.sessions[0].repo], [[{ name: 'repo', path: repo, trunk: 'dev', lacks: [] }], 'repo']);
  assert.match(ok(await H('status')).stdout, /^S1 JORCH: /);
  const web = await addWeb(t, project);
  const idle = makeRepo(t);
  ok(await H('repo', 'add', idle.repo, '--name', 'idle'));
  for (const file of ['repo:p.md', 'web:p.md']) await project.go(file);
  ok(await project.O.jorch('launch', 'web:hello'));
  const status = async () => ok(await H('status')).stdout;
  const shown = await status();
  assert.match(shown, /^S1 JORCH \(repo\): [^]*^S2 run HELLO \(web\): /m);
  assert.match(shown, /; plan web:hello: running, 1 of 5 attempts, launched 0 min ago; /);
  assert.ok(shown.endsWith('slots: 1 of 3, held by S2 (web:hello)\nplan repo:hello has its go and waits: jorch launch repo:hello\n'));
  assert.doesNotMatch(shown, /waits for you/);

  fake.set({ untrusted: [web.repo, idle.repo] });
  const text = `it is not approved in the harness: start the harness once in ${web.repo}, and accept its trust question`;
  for (let look = 0; look < 2; look++) {
    const lines = (await status()).split('\n').filter((line) => line.startsWith('waits for you'));
    assert.deepEqual(lines, [`waits for you, web: ${text}`], 'none for the one without work');
  }
  const { repos, sessions, plans, human } = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual(repos.map(({ name, lacks }) => [name, lacks.length]), [['idle', 1], ['repo', 0], ['web', 1]]);
  assert.deepEqual(sessions.map(({ repo: name, run }) => [name, run?.plan]), [['repo', undefined], ['web', 'web:hello']]);
  assert.deepEqual([plans[0].name, plans[0].next], ['repo:hello', 'jorch launch repo:hello']);
  assert.deepEqual(human, [{ kind: 'repository', about: 'web', text, since: null, closes: null }]);
  fake.set({});
  assert.doesNotMatch(await status(), /waits for you/);
});

test('status: that line is for one that is gone, has no trunk or is not approved, not for what else it lacks', async (t) => {
  const project = await startProject(t);
  const { H, root, git } = project;
  const lines = async () => ok(await H('status')).stdout.split('\n').filter((line) => line.startsWith('waits for you'));
  const lacks = async (name) => JSON.parse(ok(await H('status', '--json')).stdout).repos.find((one) => one.name === name).lacks;
  await begun(project);
  const before = ok(await H('status')).stdout;
  git('checkout', '-q', 'dev');
  assert.equal(ok(await H('status')).stdout, before, 'nor with one repository');
  assert.match((await lacks('repo')).join(), /^dev is checked out in /);
  git('checkout', '-q', 'main');

  const web = await addWeb(t, project);
  await project.go('web:p.md');
  web.commit({ 'jorch.json': '{' });
  web.git('checkout', '-q', 'dev');
  assert.deepEqual([await lines(), (await lacks('web')).length], [[], 2]);
  assert.match(ok(await H('status')).stdout, /^plan web:hello has its go and waits: jorch\.json of web is not JSON: /m);
  web.git('checkout', '-q', 'main');
  web.git('branch', '-m', 'dev', 'next');
  assert.deepEqual(await lines(), [`waits for you, web: there is no branch dev in ${web.repo}`]);
  web.moveTo(join(root, 'elsewhere'));
  assert.deepEqual(await lines(), ['waits for you, web: it is no longer there: jorch repo move web <its new path>']);
});

test('status: the level asked for a plan, of its last go else of its text, while it waits then while it runs', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['effort: high'] }) });
  const status = async () => JSON.parse(ok(await project.H('status', '--json')).stdout);
  const go = (...level) => project.gate(project.O, 'Give the go (Recommended)', 'go', 'p.md', ...level);
  await go();
  assert.partialDeepStrictEqual((await status()).plans, [{ tier: null, effort: 'high' }]);
  await go('--tier', 'deep');
  assert.partialDeepStrictEqual((await status()).plans, [{ tier: 'deep', effort: 'high' }]);
  ok(await project.O.jorch('launch', 'hello'));
  const [{ at: since }] = (await project.rows('event')).filter(({ act }) => act === 'launch');
  assert.deepEqual((await status()).sessions[1].run,
    { plan: 'hello', state: 'running', attempts: 1, ceiling: 5, since, tier: 'deep', effort: 'high', writer: null, estimate: null });
});

test('status: the estimate of a plan that waits, and of a run with the time since its launch', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { level: ['estimate: 40 min, 3 $'] }),
    'odd.md': planText('odd', { level: ['estimate: soon'] }) });
  const status = async () => ok(await project.H('status')).stdout;
  const json = async () => JSON.parse(ok(await project.H('status', '--json')).stdout);
  await project.go();
  await project.go('odd.md');
  assert.deepEqual((await json()).plans.map(({ estimate }) => estimate), [{ minutes: 40, usd: 3 }, 'soon']);
  assert.match(await status(), /^plan hello \(estimate: 40 min, 3 \$\) has its go and waits: jorch launch hello$/m);
  assert.match(await status(), /^plan odd \(estimate: cannot be read \("soon"\)\) has its go and waits: jorch launch odd$/m);

  // A wrong one lets the run start. The launch was 12 minutes ago, and a resume does not change that.
  ok(await project.O.jorch('launch', 'odd'));
  ok(await project.O.jorch('launch', 'hello'));
  const before = Date.now() - 12 * 60_000;
  seed(project.registry(), (tx) => void tx.run("UPDATE event SET at = ? WHERE act = 'launch' AND object = 'S3'", before));
  await until('the turn of S3', async () => (await project.session('S3')).turn === 1);
  await project.dies('S3');
  ok(await project.O.jorch('resume', 'S3'));
  assert.partialDeepStrictEqual((await json()).sessions[2].run, { plan: 'hello', since: before, estimate: { minutes: 40, usd: 3 } });
  const text = await status();
  assert.match(text, /; plan hello: running, 2 of 5 attempts, launched 12 min ago \(estimate: 40 min, 3 \$\); /);
  assert.match(text, /; plan odd: running, 1 of 5 attempts, launched 0 min ago \(estimate: cannot be read \("soon"\)\); /);
  assert.equal((await json()).sessions[0].run, undefined, 'the orchestrator has none');
});

test('a go announced has a line of its own, and nothing waits for the human nor the session', async (t) => {
  const made = setUp(t);
  made.fixture(`INSERT INTO gate (session, type, plan, revision, target, question, options, asks, asked_at)
    VALUES ('S1', 'go', 1, 'r', 'p', 'q', '[]', 0, 1)`);
  made.fixture(`INSERT INTO gate (session, type, target, subject, question, options, asks, asked_at)
    VALUES ('S1', 'go', 'Tidy.', 'talk', 'q', '[]', 0, 1)`);
  made.set('dialog', JSON.stringify({ tool: 'AskUserQuestion', since: 5 }), 'S1');
  const json = JSON.parse(await made.status('--json'));
  assert.deepEqual(json.announced, [{ gate: 1, plan: 'p', session: 'S1', closes: null }, { gate: 2, plan: null, session: 'S1', closes: null }]);
  assert.deepEqual(json.human.filter(({ kind }) => kind === 'gate'), []);
  assert.equal(json.sessions.find(({ address }) => address === 'S1').since, 5, 'the time of the dialog, not of an announcement');
  made.set('dialog', null, 'S1');
  made.fixture(`INSERT INTO gate (session, type, target, question, options, asked_at)
    VALUES ('S1', 'arbitration', 'p', 'q', '[]', 50)`);
  const { sessions } = JSON.parse(await made.status('--json'));
  assert.equal(sessions.find(({ address }) => address === 'S1').since, 50, 'since the question, not since an announcement');
  made.fixture('DELETE FROM gate WHERE id = 3');
  const text = await made.status();
  assert.match(text, /^announced, still open: G1 p\nannounced, still open: G2 \(a need\)$/m);
  assert.doesNotMatch(text, /waits for you|waiting/);
  assert.match((await made.jorch(['gate', 'list'])).stdout, /^G1 go announced, source question, S1, about "p"/);
});

test('status lists the ready plans that have no go, of every repository, as its trunk and the registry have them', async (t) => {
  const made = setUp(t);
  const plan = (id, header = {}) => planText(id, header);
  const states = { nogo: 'no go', queued: 'queued', running: 'running', done: 'done', abandoned: 'abandoned' };
  for (const [name, state] of Object.entries(states)) {
    made.fixture('INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, ?)', made.repo, name, `${name}.md`, state);
  }
  const block = '```\n---\nid: quoted\nstatus: ready\n---\n```\n';
  const own = Object.fromEntries(['free', ...Object.keys(states)].map((id) => [`${id}.md`, plan(id)]));
  const needs = Object.fromEntries(['nogo', 'queued', 'running', 'done', 'abandoned', 'absent'].map((id) =>
    [`after/${id}.md`, plan(`after-${id}`, { requires: id })]));
  made.commit({
    ...own, ...needs, 'after/both.md': plan('after-both', { requires: 'done, absent' }),
    'draft.md': plan('draft', { status: 'draft' }), 'doc.md': `---\nid: doc\nstatus: draft\n---\n${block}`, 'bare.md': block,
    'nameless.md': '---\nstatus: ready\n---\n',
  });
  const listed = [
    { name: 'after-done', file: 'after/done.md' }, { name: 'free', file: 'free.md' }, { name: 'nogo', file: 'nogo.md' },
  ];
  assert.deepEqual(JSON.parse(await made.status('--json')).ready, listed);
  const lines = listed.map(({ name, file }) => `ready, no go: ${name} (${file})`);
  assert.deepEqual((await made.status()).match(/^ready, no go: .*$/gm), lines);

  // A second repository, whose prerequisites are its own, and a third one that is gone: it adds no line and stops nothing.
  const web = makeRepo(t, { 'plans/free.md': plan('free'), 'other.md': plan('other', { requires: 'done' }) });
  const add = 'INSERT INTO repo (path, trunk, label) VALUES (?, ?, ?)';
  made.fixture(add, web.repo, 'dev', 'web');
  made.fixture(add, join(made.root, 'nowhere'), 'dev', 'gone');
  made.fixture(`INSERT INTO gate (session, type, plan, revision, target, question, options, asks, asked_at)
    VALUES ('S1', 'go', 1, 'r', 'p', 'q', '[]', 0, 1)`);
  const { ready, repos } = JSON.parse(await made.status('--json'));
  assert.deepEqual(ready, [
    { name: 'repo:after-done', file: 'after/done.md' }, { name: 'repo:free', file: 'free.md' },
    { name: 'repo:nogo', file: 'nogo.md' }, { name: 'web:free', file: 'plans/free.md' },
  ]);
  assert.ok(repos.find(({ name }) => name === 'gone').lacks.length);
  const text = await made.status();
  assert.match(text, /^announced, still open: G1 repo:p\nready, no go: repo:after-done \(after\/done\.md\)$/m);
  assert.match(text, /^ready, no go: web:free \(plans\/free\.md\)$/m);
  assert.doesNotMatch(text, /gone|nowhere/);
});

test('with nothing but a ready plan, the status is its line, and no session is not said', async (t) => {
  const made = makeRepo(t, { 'p.md': planText() });
  const fake = useFake(t, made.state);
  const registry = made.registry();
  const status = async (...words) => ok(await made.jorch(['status', ...words], { env: fake.env })).stdout;
  assert.equal(await status(), 'no session is open\n');
  assert.deepEqual(JSON.parse(await status('--json')).ready, []);
  seed(registry, (tx) => void tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo));
  assert.equal(await status(), 'ready, no go: hello (p.md)\n');
});

test('status and gate list print no control character nor one that reverses a line, and the JSON keeps them escaped', async (t) => {
  const made = setUp(t);
  // Every kind: C0, DEL, C1, a tab, a carriage return, and marks that reverse a line.
  const odd = '\x1b\t\r\x7f\x9b\u061c\u200e\u202e\u2066\u2069';
  const clean = '\uFFFD'.repeat([...odd].length);
  made.fixture('UPDATE session SET name = ? WHERE address = ?', `RUN${odd}`, 'S2');
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('H', 'other', 'S3', ?)", `notice${odd}`);
  made.fixture(`INSERT INTO gate (session, type, target, subject, source, question, options, state, answer, note, entry, decided_at, repo)
    VALUES ('S2', 'arbitration', ?, ?, 'question', ?, '[]', 'decided', ?, ?, ?, 0, ?)`,
  `target${odd}`, `subject${odd}`, `question${odd}`, `answer${odd}`, `note${odd}`, `entry${odd}`, made.repo);
  made.fixture(`INSERT INTO instruction (words, scope, blocks, gate, session) VALUES (?, 'all', 'all', 1, 'S1')`, `words${odd}`);
  const raw = /(?!\n)[\p{Cc}\p{Bidi_Control}]/u;

  const text = await made.status();
  assert.doesNotMatch(text, raw);
  const lines = text.split('\n');
  assert.ok(lines[0].startsWith(`waits for you, S3: notice 1: notice${clean} since `), text);
  assert.ok(lines.includes(`S2 run RUN${clean}: active`), text);
  // What `JSON.stringify` escapes by itself stays as it writes it, the rest is replaced.
  const quote = (word) => `"${word}\\u001b\\t\\r${'\uFFFD'.repeat(7)}"`;
  assert.ok(lines.includes(`instruction I1 (blocks all, scope all): ${quote('words')}`), text);
  // The line of the answers puts the blanks of a subject as one space.
  const decided = `  decided there: G1 subject\uFFFD ${'\uFFFD'.repeat(7)} ${quote('answer')}`;
  assert.ok(lines.includes(decided), text);

  const listed = ok(await made.jorch(['gate', 'list'], { env: made.fake.env })).stdout;
  assert.doesNotMatch(listed, raw);
  assert.deepEqual(listed.split('\n'), [
    `G1 arbitration decided, source question, S2, about ${quote('target')} on ${quote('subject')}`,
    `  question: ${quote('question')}`,
    `  answer: ${quote('answer')}, 1970-01-01T00:00:00.000Z`,
    `  written in the place of an answer: ${quote('note')}`,
    `  entry: ${quote('entry')}`,
    '',
  ]);

  const json = await made.status('--json');
  assert.doesNotMatch(json, raw);
  assert.match(json, /\\u007f\\u009b\\u061c\\u200e\\u202e\\u2066\\u2069/);
  const data = JSON.parse(json);
  assert.equal(data.sessions.find((one) => one.address === 'S2').name, `RUN${odd}`);
  assert.equal(data.human.find((one) => one.kind === 'notice').text, `notice 1: notice${odd}`);
  assert.equal(data.instructions[0].words, `words${odd}`);
  assert.deepEqual(data.sessions.find((one) => one.address === 'S2').decided,
    [{ gate: 1, type: 'arbitration', subject: `subject${odd}`, answer: `answer${odd}` }]);
});

test('export and the question to ask are printed as they are, control characters and reversing marks included', async (t) => {
  const made = setUp(t);
  const word = 'red\x7f\x9b\u061c\u200e\u202e\u2066\u2069';
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('H', 'other', 'S3', ?)", word);
  const exported = ok(await made.jorch(['export'], { env: made.fake.env })).stdout;
  assert.ok(exported.includes(word), exported);

  const file = join(made.root, 'choice.json');
  const options = [{ label: word, description: word }, { label: 'no', description: 'no' }];
  writeFileSync(file, JSON.stringify({ about: 'S3', subject: 'colour', question: `${word}?`, options }));
  const env = { ...made.fake.env, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const asked = ok(await made.jorch(['gate', 'ask', 'arbitration', '--file', file], { env })).stdout;
  assert.ok(asked.includes(`${word}?`), asked);
});
