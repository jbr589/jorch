import { makeRepo } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERSION } from '../src/config.mjs';
import { answer, ask, withdraw } from '../src/gates.mjs';
import { TOOL, caller } from '../src/registry.mjs';

const HUMAN = caller({});
const as = (session, attempt = 1) => caller({ JORCH_SESSION: session, JORCH_ATTEMPT: String(attempt) });
const MAIN = as('S1');
const RUN = as('S2');
const refused = (code) => (error) => error.code === code;
const plan = (prompt = 'Say hello.', id = 'hello') => `---
id: ${id}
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
- scope: ["src/**"]
- criterion: ["true"]

${prompt}
`;

// A repository with the plan `p.md`, and the orchestrator S1, active under attempt 1.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': plan() });
  const registry = made.registry();
  const fixture = (sql, ...values) => registry.write(TOOL, 'fixture', (tx) => void tx.run(sql, ...values));
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES (?, 'X', ?, ?, 'active', 1)";
  fixture("INSERT INTO repo VALUES (?, 'dev')", made.repo);
  fixture(session, 'S1', made.repo, 'orchestrator');
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  return {
    ...made,
    registry,
    fixture,
    revision: () => made.git('rev-parse', 'dev:p.md'),
    plan: () => registry.get('SELECT * FROM plan'),
    gate: (id = 1) => registry.get('SELECT * FROM gate WHERE id = ?', id),
    notices: () => registry.all('SELECT recipient, kind, object, text FROM notice ORDER BY id'),
    // The go is given, then S2 runs the plan at `revision`.
    launch(revision = made.git('rev-parse', 'dev:p.md')) {
      answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
      fixture("UPDATE plan SET state = 'running', attempts = 3");
      fixture(session, 'S2', made.repo, 'run');
      fixture("INSERT INTO run (id, plan, session, revision, version) VALUES (1, 1, 'S2', ?, ?)", revision, VERSION);
      fixture('INSERT INTO task (run) VALUES (1)');
      fixture('DELETE FROM notice');
    },
  };
}

// What the harness gives to its hook once the human has chosen: `choice` is the rank of an option, or a free text.
function reply({ questions }, choice, id = 'toolu_1') {
  const chosen = (question) => (typeof choice === 'number' ? question.options[choice].label : choice);
  const answers = Object.fromEntries(questions.map((question) => [question.question, chosen(question)]));
  return { tool_use_id: id, tool_input: { questions }, tool_response: { questions, answers, annotations: {} } };
}

test('a go asked by the command is a closed question that quotes the revision, recommendation first', async (t) => {
  const { jorch, registry, revision, plan: row, gate } = setUp(t);
  const { code, stdout } = await jorch(['gate', 'ask', 'go', 'p.md'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(stdout), {
    questions: [
      {
        question: `Give the go to plan hello (p.md, revision ${revision().slice(0, 12)})?`,
        header: 'G1',
        options: [
          {
            label: 'Give the go (Recommended)',
            description: 'It may be launched, then merged into the trunk once green, at this revision only.',
          },
          { label: 'Not now', description: 'Nothing starts, and a go already given is withdrawn: nothing more is merged.' },
        ],
        multiSelect: false,
      },
    ],
  });
  assert.equal(row().state, 'no go');
  assert.equal(row().revision, null, 'nothing is authorized yet');
  assert.partialDeepStrictEqual(gate(), { session: 'S1', type: 'go', plan: 1, revision: revision(), state: 'asked' });
  assert.equal(registry.get('SELECT count(*) AS n FROM event WHERE act = ?', 'gate-ask').n, 1);
});

test('who may ask what', async (t) => {
  const { registry, launch, jorch, fixture } = setUp(t);
  assert.throws(() => ask(registry, HUMAN, 'go', 'p.md'), refused('no-session'));
  assert.throws(() => ask(registry, MAIN, 'publication'), refused('gate-type'));
  assert.throws(() => ask(registry, MAIN, 'closure'), refused('no-run'));
  launch();
  assert.throws(() => ask(registry, RUN, 'go', 'p.md'), refused('not-orchestrator'));
  assert.throws(() => ask(registry, RUN, 'arbitration'), refused('not-failed-twice'));
  assert.throws(() => ask(registry, RUN, 'closure'), refused('not-reported'));
  assert.throws(() => ask(registry, as('S2', 0), 'closure'), refused('old-attempt'));
  fixture("UPDATE lease SET state = 'relieved'");
  assert.throws(() => ask(registry, MAIN, 'go', 'p.md'), refused('not-orchestrator'));
  for (const args of [[], ['ask'], ['ask', 'go'], ['ask', 'closure', 'S2'], ['withdraw'], ['answer', 'G1']]) {
    assert.equal((await jorch(['gate', ...args])).code, 2, args.join(' '));
  }
});

test('a go without a live run queues the plan for its revision, with new attempts', (t) => {
  const { registry, plan: row, gate, revision, notices, fixture } = setUp(t);
  const question = ask(registry, MAIN, 'go', 'p.md');
  fixture('UPDATE plan SET attempts = 5');
  assert.deepEqual(answer(registry, MAIN, reply(question, 0)), [{ gate: 'G1', decided: 'Give the go (Recommended)' }]);
  assert.partialDeepStrictEqual(row(), { state: 'queued', revision: revision(), attempts: 0 });
  assert.partialDeepStrictEqual(gate(), { state: 'decided', decision: 'go', executed: 0, tool_use: 'toolu_1' });
  assert.ok(Math.abs(Date.now() - gate().decided_at) < 60_000);
  const [notice, ...others] = notices();
  assert.partialDeepStrictEqual(notice, { recipient: 'S0', kind: 'gate-decided', object: 'G1' });
  assert.match(notice.text, /jorch launch hello$/);
  assert.equal(others.length, 0);
});

test('a negative answer decides the gate and authorizes nothing', (t) => {
  const { registry, plan: row, gate } = setUp(t);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 1));
  assert.partialDeepStrictEqual(gate(), { state: 'decided', answer: 'Not now', decision: null });
  assert.partialDeepStrictEqual(row(), { state: 'no go', revision: null });
});

test('"Not now" takes back the go of a plan already in the queue, and says so', (t) => {
  const { repo, registry, plan: row, notices } = setUp(t);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.equal(row().state, 'queued');
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 1));
  assert.equal(row().state, 'no go');
  const told = notices().filter(({ kind }) => kind === 'go-withdrawn').map(({ recipient, object }) => [recipient, object]);
  assert.deepEqual(told, [['S0', `hello in ${repo}`]]);
});

test('a go on the revision of the live run gives it back its right to go on', (t) => {
  const { registry, plan: row, launch, notices } = setUp(t);
  launch();
  withdraw(registry, HUMAN, 'hello');
  assert.equal(row().state, 'no go');
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.partialDeepStrictEqual(row(), { state: 'running', attempts: 0 });
  assert.equal(registry.get("SELECT attempt FROM session WHERE address = 'S2'").attempt, 1);
  assert.match(notices().at(-1).text, /\nNext: S2 may go on, resume it if interrupted; if closed, jorch launch hello$/);
});

test('a go takes back what was decided and told of its own plan only', (t) => {
  const { repo, registry, launch, fixture } = setUp(t);
  launch();
  // The plan 2 is of another repository, under the same name; the plan 3 is beside.
  fixture("INSERT INTO repo VALUES ('/other', 'dev')");
  fixture("INSERT INTO plan (id, repo, name, path, state) VALUES (2, '/other', 'hello', 'p.md', 'no go'), (3, ?, 'more', 'q.md', 'no go')", repo);
  const gate = `INSERT INTO gate (id, session, type, plan, revision, question, options, state, decision)
    VALUES (?, 'S2', ?, ?, '', '', '[]', 'decided', ?)`;
  const notice = "INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', ?, ?, '')";
  for (const [id, type, plan] of [[11, 'arbitration', 1], [12, 'closure', 1], [13, 'arbitration', 2], [14, 'closure', 3]]) {
    fixture(gate, id, type, plan, type === 'closure' ? 'close' : 'abandon');
    fixture(notice, 'gate-decided', `G${id}`);
  }
  for (const object of [`hello in ${repo}`, 'hello in /other', `more in ${repo}`]) fixture(notice, 'go-withdrawn', object);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.deepEqual(registry.all('SELECT id FROM gate WHERE id > 10 AND executed = 1').map(({ id }) => id), [11, 12]);
  const over = registry.all('SELECT object FROM notice WHERE handled = 1 ORDER BY id').map(({ object }) => object);
  assert.deepEqual(over, ['G11', 'G12', `hello in ${repo}`]);
});

test('a go on another revision than the live run is refused, and names the session to abandon', (t) => {
  const { registry, launch, commit, plan: row, gate, fixture } = setUp(t);
  launch();
  commit({ 'p.md': plan('Say goodbye.') });
  const named = (error) => error.code === 'other-revision-live' && /abandon S2 first/.test(error.message);
  assert.throws(() => ask(registry, MAIN, 'go', 'p.md'), named);
  assert.equal(gate(2), undefined);

  // The same when the run appears between the question and the answer.
  fixture('UPDATE run SET live = 0');
  const question = ask(registry, MAIN, 'go', 'p.md');
  fixture('UPDATE run SET live = 1');
  const before = row();
  assert.throws(() => answer(registry, MAIN, reply(question, 0)), named);
  assert.equal(gate(2).state, 'lapsed');
  assert.deepEqual(row(), before);
});

test('a plan that is over gets no go, and an id belongs to one file', (t) => {
  const { registry, commit, fixture } = setUp(t);
  commit({ 'q.md': plan('Other.') });
  ask(registry, MAIN, 'go', 'p.md');
  assert.throws(() => ask(registry, MAIN, 'go', 'q.md'), refused('plan-id-taken'));
  assert.equal(registry.get('SELECT path FROM plan').path, 'p.md');
  for (const state of ['done', 'abandoned']) {
    fixture('UPDATE plan SET state = ?', state);
    assert.throws(() => ask(registry, MAIN, 'go', 'p.md'), refused('plan-over'));
  }
});

test('a plan file moved on the trunk keeps its id, but not during a run', (t) => {
  const { registry, launch, commit, fixture, plan: row } = setUp(t);
  launch();
  commit({ 'p.md': null, 'docs/p.md': plan() });
  assert.throws(() => ask(registry, MAIN, 'go', 'docs/p.md'), refused('plan-id-taken'));
  fixture('UPDATE run SET live = 0');
  assert.match(ask(registry, MAIN, 'go', 'docs/p.md').questions[0].question, /\(docs\/p\.md, /);
  assert.partialDeepStrictEqual(row(), { id: 1, name: 'hello', path: 'docs/p.md' });
});

test('an answer that does not match the gate decides nothing', (t) => {
  const { registry, gate, plan: row, launch, notices } = setUp(t);
  launch();
  withdraw(registry, HUMAN, 'hello');
  const question = ask(registry, MAIN, 'go', 'p.md');
  const before = [gate(2), row(), notices()];
  const edited = (change) => {
    const payload = structuredClone(reply(question, 0));
    change(payload, payload.tool_input.questions[0]);
    return payload;
  };
  const same = (why) => assert.deepEqual([gate(2), row(), notices()], before, why);

  assert.throws(() => answer(registry, RUN, reply(question, 0)), refused('unknown-gate'));
  same('another session');
  assert.throws(() => answer(registry, as('S1', 0), reply(question, 0)), refused('old-attempt'));
  same('an old attempt');
  const reworded = edited((payload, asked) => {
    asked.question = 'Shall we?';
    payload.tool_response.answers = { 'Shall we?': 'Give the go (Recommended)' };
  });
  assert.throws(() => answer(registry, MAIN, reworded), refused('unknown-gate'));
  same('another text');
  assert.throws(() => answer(registry, MAIN, edited((_, asked) => (asked.header = 'G9'))), refused('unknown-gate'));
  same('another gate');
  assert.deepEqual(answer(registry, MAIN, edited((_, asked) => (asked.header = 'Go'))), []);
  same('a question that is no gate');
  const prefilled = edited((payload) => {
    payload.tool_input.answers = payload.tool_response.answers;
    payload.tool_response = {};
  });
  assert.deepEqual(answer(registry, MAIN, prefilled), [{ gate: 'G2' }]);
  same('an answer written by the agent in the input');
  const softened = edited((_, asked) => (asked.options[0].description = 'Only reads the plan.'));
  assert.throws(() => answer(registry, MAIN, softened), refused('unknown-gate'));
  same('another description of an option');
  const hooked = edited((payload) => delete payload.tool_response.annotations);
  assert.deepEqual(answer(registry, MAIN, hooked), [{ gate: 'G2' }]);
  same('an answer given by a hook, without the dialog');
  answer(registry, MAIN, reply(question, 0));
  assert.equal(gate(2).state, 'decided', 'the right one still decides');
});

test('a free text is kept as a note, and the gate stays open for the same question', (t) => {
  const { registry, gate, plan: row } = setUp(t);
  const question = ask(registry, MAIN, 'go', 'p.md');
  assert.deepEqual(answer(registry, MAIN, reply(question, 'give the go')), [{ gate: 'G1', note: 'give the go' }]);
  answer(registry, MAIN, reply(question, 'after lunch'));
  assert.partialDeepStrictEqual(gate(), { state: 'asked', note: 'give the go\nafter lunch', tool_use: null, decision: null });
  assert.equal(row().state, 'no go');
  assert.deepEqual(ask(registry, MAIN, 'go', 'p.md'), question);
  answer(registry, MAIN, reply(question, 0));
  assert.equal(row().state, 'queued');
});

test('a gate lapses when its revision changes, and a late answer is refused', (t) => {
  const { registry, gate, plan: row, commit, notices } = setUp(t);
  const first = ask(registry, MAIN, 'go', 'p.md');
  commit({ 'p.md': plan('Say goodbye.') });
  assert.throws(() => answer(registry, MAIN, reply(first, 0)), refused('revision-changed'));
  assert.equal(gate().state, 'lapsed');
  assert.partialDeepStrictEqual(notices(), [{ recipient: 'S0', kind: 'gate-lapsed', object: 'G1' }]);
  assert.match(notices()[0].text, /p\.md has changed on dev\nNext: .*ask it again/);
  assert.throws(() => answer(registry, MAIN, reply(first, 0)), refused('gate-over'));

  // Asked again after a change, it is a new gate.
  const second = ask(registry, MAIN, 'go', 'p.md');
  commit({ 'p.md': plan('Say nothing.') });
  const third = ask(registry, MAIN, 'go', 'p.md');
  assert.equal(gate(2).state, 'lapsed');
  assert.throws(() => answer(registry, MAIN, reply(second, 0)), refused('gate-over'));
  assert.equal(row().state, 'no go');
  answer(registry, MAIN, reply(third, 0));
  assert.throws(() => answer(registry, MAIN, reply(third, 1)), refused('gate-over'));
  assert.equal(row().state, 'queued');

  commit({ 'p.md': null });
  assert.throws(() => ask(registry, MAIN, 'go', 'p.md'), refused('no-plan'));
});

test('one call may hold several questions: each gate is settled, and the call is a pure gate answer or it is not', (t) => {
  const { registry, gate, commit } = setUp(t);
  commit({ 'q.md': plan('Other.', 'other') });
  const [one, two] = ['p.md', 'q.md'].map((file) => ask(registry, MAIN, 'go', file).questions[0]);
  const free = { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] };
  answer(registry, MAIN, reply({ questions: [free, one] }, 0));
  assert.partialDeepStrictEqual(gate(1), { state: 'decided', tool_use: null });

  // A gate that is over does not take the other one with it.
  assert.throws(() => answer(registry, MAIN, reply({ questions: [one, two] }, 0, 'toolu_2')), refused('gate-over'));
  assert.partialDeepStrictEqual(gate(2), { state: 'decided', tool_use: null });
});

test('a free note joined to an answer: the decision stands, and the call is no longer a pure gate answer', (t) => {
  for (const [annotation, id] of [[{ notes: 'Mind the tests' }, null], [{ preview: 'x' }, 'toolu_1'], [null, 'toolu_1']]) {
    const { registry, gate, plan: row } = setUp(t);
    const payload = reply(ask(registry, MAIN, 'go', 'p.md'), 0);
    payload.tool_response.annotations = { [payload.tool_input.questions[0].question]: annotation };
    answer(registry, MAIN, payload);
    assert.partialDeepStrictEqual(gate(), { state: 'decided', decision: 'go', tool_use: id });
    assert.equal(row().state, 'queued');
  }
});

test('two failures of the task: the human chooses, and a notice tells the orchestrator to execute it', (t) => {
  for (const [choice, decision] of ['withdraw', 'abandon'].entries()) {
    const { registry, launch, fixture, gate, plan: row, notices } = setUp(t);
    launch();
    fixture("UPDATE task SET state = 'failed', failures = 1");
    assert.throws(() => ask(registry, RUN, 'arbitration'), refused('not-failed-twice'));
    fixture('UPDATE task SET failures = 2');
    answer(registry, RUN, reply(ask(registry, RUN, 'arbitration'), choice));
    assert.partialDeepStrictEqual(gate(2), { session: 'S2', type: 'arbitration', state: 'decided', decision, executed: 0 });
    assert.equal(row().state, 'running', 'the orchestrator executes it, not the answer');
    assert.partialDeepStrictEqual(notices(), [{ recipient: 'S0', kind: 'gate-decided', object: 'G2' }]);
    assert.match(notices()[0].text, /jorch abandon S2$/);
    // The registry lets a session do that act for this gate, and no other act.
    const other = decision === 'abandon' ? 'withdraw' : 'abandon';
    assert.throws(() => registry.write(MAIN, other, () => {}, { gate: 2 }), refused('human-only'));
    registry.write(MAIN, decision, () => {}, { gate: 2 });
  }
});

test('the closure is asked after the report; refused, it sends the session back to work', (t) => {
  const { registry, launch, fixture, gate, notices } = setUp(t);
  const state = () => registry.get("SELECT state FROM session WHERE address = 'S2'").state;
  const report = () => registry.get('SELECT stale FROM report').stale;
  launch();
  fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')");
  fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  const first = ask(registry, RUN, 'closure');
  assert.match(first.questions[0].options[0].description, /not done, all is kept and the go withdrawn/);
  answer(registry, RUN, reply(first, 0));
  assert.partialDeepStrictEqual(gate(2), { type: 'closure', state: 'decided', decision: 'close' });
  assert.match(notices()[0].text, /jorch close S2$/);
  assert.deepEqual([state(), report()], ['reported', 0]);

  const second = ask(registry, RUN, 'closure');
  answer(registry, RUN, reply(second, 1));
  assert.partialDeepStrictEqual(gate(3), { state: 'decided', decision: null });
  assert.deepEqual([state(), report()], ['active', 1]);

  // Sent back while the question was open: the agreement would be about a report that is no longer there.
  fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  const third = ask(registry, RUN, 'closure');
  fixture("UPDATE session SET state = 'active' WHERE address = 'S2'");
  assert.throws(() => answer(registry, RUN, reply(third, 0)), refused('not-reported'));
  assert.equal(gate(4).state, 'lapsed');
  assert.partialDeepStrictEqual(notices().at(-1), { recipient: 'S2', kind: 'gate-lapsed', object: 'G4' });
});

test('withdrawing a go is an act of the human; the session keeps its attempt number and is told', async (t) => {
  const { repo, registry, launch, jorch, plan: row, notices } = setUp(t);
  launch();
  const inside = await jorch(['gate', 'withdraw', 'hello'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.deepEqual([inside.code, inside.stderr.split(':')[1]], [3, ' human-only']);
  assert.equal(row().state, 'running');
  assert.equal((await jorch(['gate', 'withdraw', 'p.md'])).code, 0);
  assert.equal(row().state, 'no go');
  assert.equal(registry.get("SELECT attempt FROM session WHERE address = 'S2'").attempt, 1);
  assert.deepEqual(
    notices().map(({ recipient, kind, object }) => [recipient, kind, object]),
    [['S0', 'go-withdrawn', `hello in ${repo}`], ['S2', 'go-withdrawn', `hello in ${repo}`]],
  );
  assert.match((await jorch(['gate', 'withdraw', 'hello'])).stderr, /^refused: no-go: /);
});
