import { PROJECT, gitBehind, makeRepo, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { VERSION, git as gitIn } from '../src/config.mjs';
import { DELIVERY_DELAY, SILENCE_DELAY } from '../src/config.mjs';
import { aheadOf, ask as askWith, answer as receive, freedIn, pendingArbitration, withdraw, withdrawGo, yes } from '../src/gates.mjs';
import { commitOf, createWorktree } from '../src/git.mjs';
import { wrote } from '../src/lifecycle.mjs';
import { evaluate, take } from '../src/pending.mjs';
import { caller, notify } from '../src/registry.mjs';
import { answer } from './helpers/answer.mjs';
import { MODELS, ends, planText, refused as refusedCommand } from './helpers/e2e.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

const APPROVED = await approveAll();

const HUMAN = caller({});
const as = (session, attempt = 1) => caller({ JORCH_SESSION: session, JORCH_ATTEMPT: String(attempt) });
const MAIN = as('S1');
const RUN = as('S2');
const refused = (code) => (error) => error.code === code;
// The levels as a question writes them: that of the role, with the line of the estimate under it, and one that is asked.
const NONE = 'Estimate: none given.';
const ROLE = `Writes the work: implement, tier standard (${MODELS.standard} today), usual effort.\n${NONE}`;
const tier = (name, effort = 'usual effort') => `tier ${name} (${MODELS[name] ?? 'no model'} today), ${effort}`;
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
function setUp(t, text = plan()) {
  const made = makeRepo(t, { 'p.md': text });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES (?, 'X', ?, ?, 'active', 1)";
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  fixture(session, 'S1', made.repo, 'orchestrator');
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  return {
    ...made,
    registry,
    fixture,
    revision: () => made.git('rev-parse', 'dev:p.md'),
    plan: () => registry.get('SELECT * FROM plan'),
    gate: (id = 1) => registry.get('SELECT * FROM gate WHERE id = ?', id),
    notices: (where = '') => registry.all(`SELECT recipient, kind, object, text FROM notice${where} ORDER BY id`),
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
        question: `Give the go to plan hello (p.md, revision ${revision().slice(0, 12)})?\n${ROLE}`,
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

test('a plan that this version does not run gets no go: refused with its own code, and nothing is kept', async (t) => {
  const { jorch, registry, commit } = setUp(t);
  const cases = {
    'plan-size': planText('large', { size: 'M' }),
    'plan-requires': planText('after', { requires: 'after' }),
    'plan-acceptance': planText('shown', { acceptance: 'maybe' }),
    'plan-publication': planText('public', { publication: 'yes' }),
    'plan-not-ready': planText('draft', { status: 'draft' }),
    'plan-key': planText('typed', { type: 'talk' }),
    'plan-tasks': planText('two', { more: '\n## Task 2\n\n- role: implement\n' }),
  };
  commit(Object.fromEntries(Object.entries(cases).map(([code, text]) => [`${code}.md`, text])));
  for (const code of Object.keys(cases)) {
    refusedCommand(await jorch(['gate', 'ask', 'go', `${code}.md`], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } }), code);
  }
  for (const table of ['plan', 'gate']) assert.deepEqual(registry.all(`SELECT * FROM ${table}`), [], table);
});

// A choice whose texts have these lengths: the question, then the label and the description of each option. The first label is
// given the mark of the recommended one, which counts too.
const MARK = ' (Recommended)';
function sized(root, { question = 10, labels = [20, 20], descriptions = [10, 10] }) {
  const path = join(root, 'choice.json');
  const options = labels.map((length, rank) => ({
    label: 'abcd'[rank].repeat(length - (rank ? 0 : MARK.length)),
    description: 'd'.repeat(descriptions[rank]),
  }));
  writeFileSync(path, JSON.stringify({ about: 'S1', subject: 'length', question: 'q'.repeat(question), options }));
  return path;
}

test('a question, a label or a description longer than the harness shows is refused, and nothing is kept', async (t) => {
  const { jorch, registry, root } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const asked = (lengths) => jorch(['gate', 'ask', 'arbitration', '--file', sized(root, lengths)], { env });
  const cases = [
    [{ question: 1991 }, 'take 1 character off the question'],
    [{ question: 2400 }, 'take 410 characters off the question'],
    [{ labels: [20, 1993] }, 'take 3 characters off the label of option 2'],
    [{ labels: [1991, 20] }, 'take 1 character off the label of option 1'],
    [{ descriptions: [1992, 10] }, 'take 2 characters off the description of option 1'],
    [{ question: 1991, descriptions: [10, 1995] }, 'take 1 character off the question, and 5 characters off the description of option 2'],
  ];
  for (const [lengths, take] of cases) {
    const { code, stderr } = await asked(lengths);
    assert.deepEqual([code, stderr], [3, `refused: question-too-long: Claude Code shows 1990 characters at most: ${take}. \
Shorten the text, then ask again\n`]);
  }
  assert.deepEqual(registry.all('SELECT * FROM gate'), []);
  const acts = registry.all('SELECT act FROM event').map(({ act }) => act).filter((act) => act !== 'sign');
  assert.deepEqual(acts, cases.map(() => 'refused'));
  assert.equal((await asked({ question: 1990, labels: [1990, 1990], descriptions: [1990, 1990] })).code, 0);
});

test('a refusal for length leaves an open question and an announcement as they were; an announcement is never refused', (t) => {
  const { registry, root, gate } = setUp(t);
  const need = 'x'.repeat(3000);
  const asked = { kind: 'talk CHAT', need };
  assert.match(ask(registry, MAIN, 'go', undefined, { ...asked, announce: true }), /^G1 is announced/);
  ask(registry, MAIN, 'arbitration', sized(root, {}));
  const before = [gate(1), gate(2)];
  assert.throws(() => ask(registry, MAIN, 'go', undefined, asked), refused('question-too-long'));
  assert.throws(() => ask(registry, MAIN, 'arbitration', sized(root, { question: 1991 })), refused('question-too-long'));
  assert.deepEqual([gate(1), gate(2), gate(3)], [...before, undefined]);
});

test('a question that jorch words says how to ask about less; a caller that gives no limit fails', (t) => {
  const { registry, repo, git, fixture } = setUp(t);
  const commit = git('rev-parse', 'dev');
  assert.throws(() => askWith(registry, MAIN, 'go', 'p.md'), /the limit of the harness/);
  assert.equal(registry.get('SELECT count(*) AS n FROM gate').n, 0);
  const says = (way) => (error) => error.code === 'question-too-long' && error.message.endsWith(`. ${way}`);
  const findings = [`${commit}:src/a.txt:some-rule:1`];
  assert.throws(() => ask(registry, MAIN, 'arbitration', undefined, { limit: 100, findings, repo: 'repo' }),
    says('Ask about the findings in several questions'));
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'T', ?, 'talk', 'reported', 1)", repo);
  fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S3', 1, 'done', '{}', 'x', 'OK')");
  const closure = { limit: 30, closable: () => undefined, ownYes: () => undefined };
  assert.throws(() => ask(registry, MAIN, 'closure', undefined, { ...closure, all: true }), says('Leave sessions out with --keep'));
  assert.throws(() => ask(registry, MAIN, 'closure', undefined, { ...closure, of: 'S3' }), says('Name fewer sessions'));
});

test('who may ask what', async (t) => {
  const { registry, launch, jorch, fixture } = setUp(t);
  assert.throws(() => ask(registry, HUMAN, 'go', 'p.md'), refused('no-session'));
  assert.throws(() => ask(registry, MAIN, 'publication'), refused('gate-type'));
  assert.throws(() => ask(registry, MAIN, 'closure'), refused('not-reported'));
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
  assert.deepEqual(answer(registry, MAIN, reply(question, 0)), [{ gate: 'G1', answered: 'Give the go (Recommended)' }]);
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

test('a gate asked again is the same row: counted, with the time it was first asked', (t) => {
  const { registry, fixture } = setUp(t);
  const first = ask(registry, MAIN, 'go', 'p.md');
  fixture('UPDATE gate SET asked_at = 1');
  assert.deepEqual(ask(registry, MAIN, 'go', 'p.md'), first);
  assert.deepEqual({ ...registry.get('SELECT target, asks, asked_at FROM gate') }, { target: 'hello', asks: 2, asked_at: 1 });
});

test('a go takes back what was decided and told of its own plan only', (t) => {
  const { repo, registry, launch, fixture } = setUp(t);
  launch();
  // The plan 2 is of another repository, under the same name; the plan 3 is beside.
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/other', 'dev', 'other')");
  fixture("INSERT INTO plan (id, repo, name, path, state) VALUES (2, '/other', 'hello', 'p.md', 'no go'), (3, ?, 'more', 'q.md', 'no go')", repo);
  const gate = `INSERT INTO gate (id, session, type, plan, revision, target, question, options, state, decision)
    VALUES (?, 'S2', ?, ?, '', 'S2', '', '[]', 'decided', ?)`;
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
    // The first command, even refused, has seen that nothing runs in S2.
    [['S0', 'interrupted', 'S2'], ['S0', 'go-withdrawn', `hello in ${repo}`], ['S2', 'go-withdrawn', `hello in ${repo}`]],
  );
  assert.match((await jorch(['gate', 'withdraw', 'hello'])).stderr, /^refused: no-go: /);
});

// A choice of design, worded by the session in a file.
function choice(root, change = {}) {
  const file = join(root, 'choice.json');
  const options = [{ label: 'Red', description: 'The warm one.' }, { label: 'Blue (Recommended)', description: 'The cold one.' }];
  writeFileSync(file, JSON.stringify({ about: 'hello', subject: 'colour', question: 'Which colour?', options, ...change }));
  return file;
}

test('an arbitration with its own options is decided, the first one marked, and allows no act', (t) => {
  const { root, registry, launch, fixture, gate, plan: row, notices, revision } = setUp(t);
  launch();
  const question = ask(registry, RUN, 'arbitration', choice(root));
  assert.deepEqual(question.questions[0].options.map(({ label }) => label), ['Red (Recommended)', 'Blue']);
  assert.equal(question.questions[0].question, 'Which colour?');
  assert.partialDeepStrictEqual(gate(2), { target: 'hello', subject: 'colour', plan: 1, revision: revision(), state: 'asked' });
  answer(registry, RUN, reply(question, 1), 'hook');
  assert.equal(gate(2).state, 'asked', 'an answer given by a hook decides nothing');
  fixture('DELETE FROM notice');
  answer(registry, RUN, reply(question, 1));
  assert.partialDeepStrictEqual(gate(2), { state: 'decided', answer: 'Blue', decision: null, source: 'question' });
  assert.match(notices()[0].text, /Next: nothing to do$/);
  assert.equal(row().state, 'running');
  assert.throws(() => registry.write(RUN, 'abandon', () => {}, { gate: 2 }), refused('human-only'));
  assert.throws(() => answer(registry, RUN, reply(question, 0)), refused('gate-over'));
});

test('a choice needs a known target and two to four options of their own', (t) => {
  const { root, registry, launch } = setUp(t);
  assert.throws(() => ask(registry, MAIN, 'arbitration', choice(root)), refused('unknown-target'));
  launch();
  const one = { label: 'Red', description: 'x' };
  const wrong = [{ options: [one] }, { options: [one, one] }, { options: Array(5).fill(one) }, { subject: ' ' }, { question: 3 }];
  for (const change of wrong) {
    const file = choice(root, change);
    assert.throws(() => ask(registry, MAIN, 'arbitration', file), refused('bad-question'), JSON.stringify(change));
  }
  assert.throws(() => ask(registry, MAIN, 'arbitration', join(root, 'absent')), refused('bad-question'));
  assert.throws(() => ask(registry, MAIN, 'arbitration', choice(root, { about: 'nothing' })), refused('unknown-target'));
});

test('a choice lapses with its target, and a late answer is refused', (t) => {
  const { root, registry, launch, commit, gate, fixture, notices } = setUp(t);
  launch();
  const onPlan = ask(registry, MAIN, 'arbitration', choice(root));
  const onSession = ask(registry, MAIN, 'arbitration', choice(root, { about: 'S2' }));
  commit({ 'p.md': plan('Say goodbye.') });
  assert.throws(() => answer(registry, MAIN, reply(onPlan, 0)), refused('revision-changed'));
  fixture("UPDATE session SET state = 'closed' WHERE address = 'S2'"); // the question lapses with it, unasked
  assert.deepEqual([gate(2).state, gate(3).state], ['lapsed', 'lapsed']);
  assert.throws(() => answer(registry, MAIN, reply(onSession, 0)), refused('gate-over'));
  const told = notices().filter(({ kind }) => kind === 'gate-lapsed').map(({ recipient, object }) => [recipient, object]);
  assert.deepEqual(told, [['S1', 'G2'], ['S1', 'G3']], 'an answer that decides nothing is told to the session that asked');
});

test('a question that the human has answered is refused with the answer, until a reason or a new revision', async (t) => {
  const { root, registry, commit, gate, jorch, launch } = setUp(t);
  launch();
  const file = choice(root);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'arbitration', file), 0));
  const known = (answered) => (error) => error.code === 'already-decided' && error.message.includes(answered);
  assert.throws(() => ask(registry, RUN, 'arbitration', file), known('G2 answered "Red (Recommended)"'));
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const again = await jorch(['gate', 'ask', 'arbitration', '--file', file, '--again', 'the logo changed'], { env });
  assert.equal(again.code, 0, again.stderr);
  const asked = JSON.parse(again.stdout);
  assert.match(registry.get("SELECT detail FROM event WHERE act = 'gate-ask' AND object = 'G3'").detail, /the logo changed/);
  assert.deepEqual(ask(registry, MAIN, 'arbitration', file), asked, 'the open one is asked again without a reason');
  answer(registry, MAIN, reply(asked, 1));
  assert.throws(() => ask(registry, MAIN, 'arbitration', file), known('G3 answered "Blue"'));
  commit({ 'p.md': plan('Say goodbye.') });
  ask(registry, MAIN, 'arbitration', file);
  assert.equal(gate(4).state, 'asked');
});

test('a run that has had a design choice decided closes as before, and a later go leaves the choice alone', async (t) => {
  const { root, registry, launch, fixture, gate, jorch } = setUp(t);
  launch();
  answer(registry, RUN, reply(ask(registry, RUN, 'arbitration', choice(root)), 0));
  assert.equal(pendingArbitration(registry, 'S2'), undefined);
  assert.match((await jorch(['close', 'S2'])).stderr, /^refused: not-reported: /);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.equal(gate(2).executed, 0);
  assert.equal(registry.get("SELECT handled FROM notice WHERE object = 'G2'").handled, 1, 'closed at once: nothing to do');
});

// A session that reports without a run: a talk.
function talk({ fixture, repo }) {
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'T', ?, 'talk', 'reported', 1)", repo);
  fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S3', 1, 'done', '{}', '', 'OK')");
}

test('a session without a run asks its closure; "Keep it open", then a new closure gate is accepted', (t) => {
  const made = setUp(t);
  const { registry, gate, fixture } = made;
  talk(made);
  const first = ask(registry, as('S3'), 'closure');
  assert.equal(first.questions[0].question, 'Close session S3?');
  assert.partialDeepStrictEqual(gate(), { plan: null, revision: null, target: 'S3' });
  answer(registry, as('S3'), reply(first, 1));
  fixture('UPDATE report SET stale = 0');
  fixture("UPDATE session SET state = 'reported' WHERE address = 'S3'");
  answer(registry, as('S3'), reply(ask(registry, as('S3'), 'closure'), 0));
  assert.partialDeepStrictEqual(gate(2), { state: 'decided', decision: 'close' });
});

test('a second go on the same revision is accepted after a withdrawal', (t) => {
  const { registry, gate, plan: row } = setUp(t);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  withdraw(registry, HUMAN, 'hello');
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.partialDeepStrictEqual(gate(2), { state: 'decided', decision: 'go' });
  assert.equal(row().state, 'queued');
});

const need = (registry, actor, text = 'Tidy the docs.', kind = 'framing') =>
  ask(registry, actor, 'go', undefined, { need: text, kind });
const MAIN2 = as('S3', 2);
const relieve = ({ fixture, repo }) => {
  fixture("UPDATE lease SET state = 'relieved'");
  fixture("UPDATE session SET state = 'closed' WHERE address = 'S1'");
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'M', ?, 'orchestrator', 'active', 2)";
  fixture(session, repo);
  fixture("INSERT INTO lease (session) VALUES ('S3')");
};

test('the go of a need: asked by the orchestrator, quoted whole, and it outlives a change of orchestrator', (t) => {
  const made = setUp(t);
  const { registry, gate, launch, notices } = made;
  launch();
  assert.throws(() => need(registry, RUN), refused('not-orchestrator'));
  const question = need(registry, MAIN, 'Tidy the docs.\nAll of them.');
  assert.match(question.questions[0].question, /a framing for this need\?\nTidy the docs\.\nAll of them\.$/);
  answer(registry, MAIN, reply(question, 0));
  assert.partialDeepStrictEqual(gate(2), { plan: null, subject: 'framing', decision: 'go', executed: 0 });
  assert.match(notices()[0].text, /jorch launch --gate 2$/);
  relieve(made);
  assert.partialDeepStrictEqual(gate(2), { decision: 'go', executed: 0, state: 'decided' });
});

test('the notice of the go of a need says what holds its launch, whichever came first, and a new one gives the command', (t) => {
  // While the orchestrator hands its job over, it still holds it.
  for (const lease of ['active', 'handing-over']) heldNeeds(t, lease);
});

function heldNeeds(t, lease) {
  const { registry, fixture, repo, notices } = setUp(t);
  fixture('UPDATE lease SET state = ?', lease);
  const instruct = (blocks, scope, targets = []) => {
    fixture("INSERT INTO gate (session, type, target, question, options, state) VALUES ('S1', 'instruction', '', '', '[]', 'decided')");
    fixture(`INSERT INTO instruction (words, scope, targets, blocks, gate, session)
      VALUES ('not tonight', ?, ?, ?, (SELECT max(id) FROM gate), 'S1')`, scope, JSON.stringify(targets), blocks);
  };
  const lift = (id) => fixture("UPDATE instruction SET state = 'lifted' WHERE id = ?", id);
  const give = (text) => {
    answer(registry, MAIN, reply(need(registry, MAIN, text), 0));
    return notices().filter(({ kind }) => kind === 'gate-decided').at(-1).object;
  };
  // What the last notice of each go says to do next, once T has looked: nothing is written twice. `(closed)`: it asks for nothing.
  const said = () => {
    evaluate(registry);
    const events = () => registry.get('SELECT count(*) AS n FROM event').n;
    const seen = events();
    evaluate(registry);
    assert.equal(events(), seen, 'the same state writes nothing');
    const last = registry.all(`SELECT object, text, handled FROM notice WHERE id IN
      (SELECT max(id) FROM notice WHERE kind = 'gate-decided' GROUP BY object) ORDER BY object`);
    return last.map(({ object, text, handled }) => `${object} ${text.split('\nNext: ')[1]}${handled ? ' (closed)' : ''}`);
  };
  const acknowledge = () => fixture("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided'");
  const waits = (id, blocks) => `nothing to launch yet: instruction I${id} blocks ${blocks}: "not tonight". `
    + 'jorch tells when that changes (closed)';
  const [START, ALL] = ['every start and resume of a session', 'every act that starts, changes or lands work'];

  instruct('integration', 'all');
  instruct('launch', 'repo', ['/another']);
  instruct('launch', 'plans', [1]);
  const first = give('One.');
  assert.deepEqual(said(), [`${first} run jorch launch --gate ${first.slice(1)}`], 'none of them reaches it');
  instruct('launch', 'repo', [repo]);
  assert.deepEqual(said(), [`${first} ${waits(4, START)}`], 'an instruction given after the go');
  fixture("UPDATE lease SET state = 'closed'");
  assert.deepEqual(said(), [`${first} ${waits(4, START)}`], 'no orchestrator: nobody to launch it');
  fixture('UPDATE lease SET state = ?', lease);
  const second = give('Two.');
  assert.match(notices().at(-1).text, /\nNext: nothing to launch yet: instruction I4 /, 'and before it');
  instruct('all', 'all');
  lift(4);
  const held = [`${first} ${waits(4, START)}`, `${second} ${waits(4, START)}`];
  assert.deepEqual(said(), held, 'another one still holds them: nothing new to say');
  lift(1);
  assert.deepEqual(said(), held);
  lift(5);
  const both = [first, second].map((id) => `${id} run jorch launch --gate ${id.slice(1)}`);
  assert.deepEqual(said(), both);
  acknowledge();
  const told = both.map((line) => `${line} (closed)`);
  assert.deepEqual(said(), told, 'told once');

  instruct('launch', 'all');
  assert.deepEqual(said(), told);
  lift(6);
  assert.deepEqual(said(), told, 'nor by the end of a later instruction');

  // Taken back or used while it was held, a go is told no more. The other one is followed by its command.
  instruct('launch', 'all');
  const [third, fourth, fifth] = ['Three.', 'Four.', 'Five.'].map(give);
  withdraw(registry, HUMAN, third);
  fixture('UPDATE gate SET executed = 1 WHERE id = ?', Number(fourth.slice(1)));
  lift(7);
  const open = said().filter((line) => !line.endsWith(' (closed)'));
  assert.deepEqual(open, [`${fifth} run jorch launch --gate ${fifth.slice(1)}`]);
  assert.deepEqual(registry.all('SELECT handled FROM notice WHERE object = ? ORDER BY id', fifth).map(({ handled }) => handled), [1, 0]);
}

test('a later answer on the same need, yes or no, leaves the former one without effect', (t) => {
  const made = setUp(t);
  const { registry, gate, notices } = made;
  answer(registry, MAIN, reply(need(registry, MAIN), 0));
  relieve(made);
  const later = need(registry, MAIN2, 'Tidy the docs.', 'talk');
  assert.equal(gate(1).decision, 'go', 'a question not answered takes nothing back');
  need(registry, MAIN2, 'Another need.');
  answer(registry, MAIN2, reply(later, 1));
  assert.partialDeepStrictEqual(gate(1), { decision: null, answer: 'Give the go (Recommended)' });
  assert.equal(registry.get("SELECT handled FROM notice WHERE object = 'G1'").handled, 1);
  assert.equal(gate(2).decision, null);
  answer(registry, MAIN2, reply(need(registry, MAIN2), 0));
  answer(registry, MAIN2, reply(need(registry, MAIN2), 0));
  assert.deepEqual([gate(4).decision, gate(5).decision], [null, 'go']);
  assert.equal(notices().filter(({ kind }) => kind === 'go-withdrawn').length, 0);
});

test('the human withdraws the go of a need by its number; a session cannot, and a started one is named', async (t) => {
  const { registry, gate, jorch, fixture, repo } = setUp(t);
  answer(registry, MAIN, reply(need(registry, MAIN), 0));
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  assert.match((await jorch(['gate', 'withdraw', 'G1'], { env })).stderr, /^refused: human-only: /);
  assert.match((await jorch(['gate', 'list'])).stdout, /^G1 go decided, .*"Tidy the docs\." on "framing": not used$/m);
  const { code, stdout } = await jorch(['gate', 'withdraw', 'G1']);
  assert.deepEqual([code, stdout], [0, 'G1 is withdrawn\n']);
  assert.partialDeepStrictEqual(gate(), { decision: null, state: 'decided' });
  assert.match((await jorch(['gate', 'list', '--about', 'Tidy the docs.'])).stdout, /: allows nothing$/m);
  assert.throws(() => withdraw(registry, HUMAN, 'G1'), refused('no-go'));
  assert.throws(() => withdraw(registry, HUMAN, 'G7'), refused('unknown-gate'));

  // Used: a start that goes on is not stopped, and the go given back by a failed one would allow nothing.
  answer(registry, MAIN, reply(need(registry, MAIN), 0));
  fixture('UPDATE gate SET executed = 1 WHERE id = 2');
  fixture("INSERT INTO session (address, name, repo, type, need) VALUES ('S4', 'F', ?, 'framing', 'Tidy the docs.')", repo);
  assert.equal(withdraw(registry, HUMAN, 'G2'), 'G2 is withdrawn. S4 runs on it and is not stopped: jorch abandon S4');
});

test('a plan named like a question: the word alone withdraws neither, and the refusal says how to write each', async (t) => {
  const made = setUp(t, plan('Say hello.', 'G1'));
  const { registry, gate, jorch, fixture } = made;
  answer(registry, MAIN, reply(need(registry, MAIN), 0)); // G1, the go of a need
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  const states = () => [gate(1).decision, ...registry.all('SELECT state FROM plan ORDER BY id').map(({ state }) => state)];
  const { code, stderr } = await jorch(['gate', 'withdraw', 'G1']);
  assert.deepEqual([code, states()], [3, ['go', 'queued']]);
  assert.match(stderr, /^refused: ambiguous-name: .*jorch gate withdraw G1 --plan.*jorch gate withdraw G1 --gate/m);
  assert.equal((await jorch(['gate', 'withdraw', 'G1', '--plan'])).code, 0);
  assert.deepEqual(states(), ['go', 'no go']);
  assert.throws(() => withdraw(registry, HUMAN, 'G1'), refused('ambiguous-name'), 'nothing left to withdraw of the plan');
  // Another repository has a plan of this name too: which one is said, and never guessed.
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/other', 'dev', 'other')");
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES ('/other', 'G1', 'other.md', 'r', 'queued')");
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'repo:p.md'), 0));
  const several = await jorch(['gate', 'withdraw', 'G1', '--plan']);
  assert.match(several.stderr, /^refused: ambiguous-plan: .* repo:G1/m);
  assert.deepEqual(states(), ['go', 'queued', 'queued']);
  assert.equal((await jorch(['gate', 'withdraw', 'repo:G1'])).code, 0);
  assert.deepEqual(states(), ['go', 'no go', 'queued']);
  assert.equal((await jorch(['gate', 'withdraw', 'G1', '--gate'])).stdout, 'G1 is withdrawn\n');
  assert.deepEqual(states(), [null, 'no go', 'queued']);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'repo:p.md'), 0));
  assert.equal((await jorch(['gate', 'withdraw', 'p.md'])).code, 0, 'the path of the plan goes on working');
  assert.deepEqual(states(), [null, 'no go', 'queued']);
  for (const words of [['p.md', '--gate'], ['--gate'], ['G1', '--gate', '--plan']]) {
    assert.equal((await jorch(['gate', 'withdraw', ...words])).code, 2, words.join(' '));
  }
});

test('an unanswered gate is asked again once, whatever the number of turns, then shown to H at the silence delay', async (t) => {
  const { registry, jorch, notices, gate, fixture } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const input = JSON.stringify({ hook_event_name: 'Stop', session_id: 'a', transcript_path: 'b' });
  const stop = () => jorch(['hook'], { env, input });
  const open = (kind) => registry.all('SELECT handled FROM notice WHERE kind = ?', kind).map(({ handled }) => handled);
  const question = need(registry, MAIN);
  await stop();
  await stop();
  assert.partialDeepStrictEqual(notices(), [{ recipient: 'S1', kind: 'gate-unanswered', object: 'G1' }]);
  assert.match(notices()[0].text, /Next: ask G1 again, once/);
  need(registry, MAIN);
  assert.equal(gate().asks, 2);
  assert.deepEqual(open('gate-unanswered'), [1]);
  await stop();
  assert.equal(notices().length, 1, 'the second time leaves nothing');

  const asked = Date.now();
  fixture('UPDATE gate SET asked_at = ?', asked);
  evaluate(registry, asked + SILENCE_DELAY - 1);
  assert.deepEqual(open('gate-waiting'), []);
  evaluate(registry, asked + SILENCE_DELAY);
  evaluate(registry, asked + SILENCE_DELAY + DELIVERY_DELAY);
  assert.deepEqual(open('gate-waiting'), [0]);
  assert.deepEqual(take(registry, MAIN, asked + SILENCE_DELAY), [], 'shown to the human, never given');
  answer(registry, MAIN, reply(question, 1));
  evaluate(registry, asked + SILENCE_DELAY);
  assert.deepEqual(open('gate-waiting'), [1]);
});

test('the item of an open gate is closed once the gate is answered', async (t) => {
  const { registry, jorch, notices } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const question = need(registry, MAIN);
  const input = JSON.stringify({ hook_event_name: 'Interrupt', session_id: 'a', transcript_path: 'b', reason: 'x' });
  await jorch(['hook'], { env, input });
  answer(registry, MAIN, reply(question, 0));
  evaluate(registry);
  assert.equal(notices().find(({ kind }) => kind === 'gate-unanswered').object, 'G1');
  assert.equal(registry.get("SELECT handled FROM notice WHERE kind = 'gate-unanswered'").handled, 1);
});

test('the gate commands and their shapes', async (t) => {
  const { jorch } = setUp(t);
  const wrong = [
    ['ask', 'go', '--type', 'run', '--name', 'READ-CI', '--need', 'x'], ['ask', 'go', '--type', 'talk', '--name', 'READ-CI'], ['ask', 'go', 'p.md', '--need', 'x'],
    ['ask', 'arbitration', '--again', 'x'], ['ask', 'closure', '--file', 'x'], ['list', 'G1'], ['withdraw', 'G1', '--about', 'x'],
    ['ask', 'closure', '--tier', 'deep'], ['ask', 'go', '--tier', 'deep'], ['ask', 'go', 'p.md', '--tier', 'deep', '--repo', 'repo'],
    ['ask', 'acceptance'], ['ask', 'acceptance', 'hello', '--file', 'x'], ['ask', 'acceptance', '--file', 'x', '--session', 'S2'],
    // The name of a need follows the rule of that of `jorch frame`; the go of a plan takes none.
    ['ask', 'go', '--type', 'talk', '--need', 'x'], ['ask', 'go', '--type', 'talk', '--name', 'read-ci', '--need', 'x'],
    ['ask', 'go', '--type', 'talk', '--name', 'READ CI', '--need', 'x'], ['ask', 'go', '--type', 'talk', '--name', '', '--need', 'x'],
    ['ask', 'go', 'p.md', '--name', 'READ-CI'],
  ];
  for (const args of wrong) {
    const { code, stderr } = await jorch(['gate', ...args]);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /--name <NAME>/);
  }
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const { code, stdout } = await jorch(['gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', ' Talk. '], { env });
  assert.equal(code, 0);
  assert.equal(JSON.parse(stdout).questions[0].question, 'Give the go to start a talk named READ-CI for this need?\nTalk.');
});

// The rows of the three answers of the real harness, with none of its text. The dialog of the terminal adds `annotations`, the one
// of Remote Control does not, and a hook writes what it likes: only `permissionDecision.source` tells who answered.
const HUMAN_SAID = { decision: 'accept', source: 'user_temporary', grantScope: 'once' };
const HOOK_SAID = { decision: 'accept', source: 'hook', reasonType: 'hook' };
const WHERE = { terminal: {}, 'Remote Control': undefined };

// The answer as it happens: the hook of jorch receives it, and only then does the conversation of the session hold its row.
function conversation({ jorch, root }, session, registry) {
  const path = join(root, `${session}.jsonl`);
  const env = { JORCH_SESSION: session, JORCH_ATTEMPT: '1' };
  writeFileSync(path, '');
  const hook = async (more) => {
    const input = JSON.stringify({ session_id: `TALK-${session}`, transcript_path: path, ...more });
    assert.equal((await jorch(['hook'], { env, input })).code, 0);
  };
  return {
    path,
    env,
    // `id`: of the call, null when the harness gives none.
    hook: async (question, choice, annotations, id = 'toolu_1') => {
      const payload = reply(question, choice, id ?? undefined);
      payload.tool_response.annotations = annotations;
      const call = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', ...payload };
      await hook(id === null ? { ...call, tool_use_id: undefined } : call);
      return (permissionDecision) => {
        const content = [{ type: 'tool_result', tool_use_id: payload.tool_use_id, content: 'answered' }];
        const row = { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content } };
        appendFileSync(path, `${JSON.stringify({ ...row, toolUseResult: payload.tool_response, permissionDecision })}\n`);
      };
    },
    event: (name, more) => hook({ hook_event_name: name, ...more }),
    endTurn: () => hook({ hook_event_name: 'Stop', background_tasks: [] }),
    command: (...args) => jorch(args, { env }), // any command of the session
    goOn: async () => assert.equal((await jorch(['gate', 'list'], { env })).code, 0),
    told: (kind) => registry.all('SELECT recipient, text FROM notice WHERE kind = ?', kind),
  };
}

test('a go given in the terminal or by Remote Control is counted, and can be launched', async (t) => {
  for (const [where, annotations] of Object.entries(WHERE)) {
    const made = setUp(t);
    const talk = conversation(made, 'S1', made.registry);
    const row = await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, annotations);
    row(HUMAN_SAID);
    await talk.goOn();
    assert.equal(made.plan().state, 'queued', where);
    assert.partialDeepStrictEqual(made.gate(), { state: 'decided', decision: 'go', tool_use: 'toolu_1' });
    assert.deepEqual(talk.told('gate-unproven'), [], where);
  }
});

test('an answer that a hook gave is refused, annotations or not, and nothing of it happens', async (t) => {
  for (const [where, annotations] of Object.entries(WHERE)) {
    const made = setUp(t);
    const talk = conversation(made, 'S1', made.registry);
    const question = ask(made.registry, MAIN, 'go', 'p.md');
    (await talk.hook(question, 0, annotations))(HOOK_SAID);
    await talk.goOn();
    assert.equal(made.plan().state, 'no go', where);
    assert.partialDeepStrictEqual(made.gate(), { state: 'asked', answer: null, decision: null, tool_use: null });
    assert.deepEqual(talk.told('gate-decided'), []);
    const [{ recipient, text }, ...others] = talk.told('gate-unanswered');
    assert.deepEqual([recipient, others], ['S0', []]);
    assert.match(text, /comes from a hook[^]*\nNext: tell the human to remove the hook .*end your turn: G1 is asked again/);
    await talk.endTurn();
    assert.equal(talk.told('gate-unanswered').length, 1, 'one item for the gate, not two');

    // The same gate asked again is the human's to answer, and a hook cannot take their go back.
    assert.deepEqual(ask(made.registry, MAIN, 'go', 'p.md'), question);
    (await talk.hook(question, 0, annotations, 'toolu_2'))(HUMAN_SAID);
    await talk.goOn();
    assert.equal(made.plan().state, 'queued');
    (await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 1, annotations, 'toolu_3'))(HOOK_SAID);
    await talk.goOn();
    assert.equal(made.plan().state, 'queued', 'a "Not now" of a hook withdraws nothing');
  }
});

test('a hook that answers the gate of a run is told to that session', async (t) => {
  const made = setUp(t);
  made.launch();
  made.fixture("UPDATE task SET state = 'failed', failures = 2");
  const run = conversation(made, 'S2', made.registry);
  (await run.hook(ask(made.registry, RUN, 'arbitration'), 1, {}))(HOOK_SAID);
  await run.goOn();
  assert.partialDeepStrictEqual(made.gate(2), { state: 'asked', decision: null });
  assert.partialDeepStrictEqual(run.told('gate-unanswered'), [{ recipient: 'S2' }]);
});

test('an answer whose proof is missing or unreadable is counted, and shown to the human as not proven', async (t) => {
  const cases = {
    'a row without a source': [(row) => row(), /source: not read/],
    'another source': [(row) => row({ decision: 'accept', source: 'config' }), /source: config/],
    'no row': [() => {}, /source: not read/],
    'a conversation that cannot be read': [(_, path) => rmSync(path), /source: not read/],
    'a call without an id': [() => {}, /source: not read/, null],
  };
  for (const [what, [leave, source, id]] of Object.entries(cases)) {
    for (const annotations of Object.values(WHERE)) {
      const made = setUp(t);
      const talk = conversation(made, 'S1', made.registry);
      leave(await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, annotations, id), talk.path);
      await talk.endTurn();
      assert.equal(made.plan().state, 'queued', what);
      assert.deepEqual(talk.told('gate-unanswered'), [], what);
      const [{ recipient, text }] = talk.told('gate-unproven');
      assert.equal(recipient, 'H', what);
      assert.match(text, source, what);
      const { stdout } = await made.jorch(['status']);
      assert.match(stdout, /^waits for you, G1: notice \d+: the answer .* nothing proves that you gave it/m, what);
    }
  }
});

test('nothing of an answer happens before its row, and no row is missing before the end of the turn', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const question = ask(made.registry, MAIN, 'go', 'p.md');
  const row = await talk.hook(question, 0, {});
  const nothing = () => {
    assert.deepEqual([made.gate().state, made.gate().decision, made.plan().state], ['asked', null, 'no go']);
    assert.deepEqual(made.notices(), []);
  };
  nothing();
  // A command of the session that asked too: it may run in the background while the hooks of the question have not ended.
  assert.equal((await made.jorch(['status'])).code, 0);
  await talk.goOn();
  // The hooks that may come while a turn goes on, and the one of its interruption.
  await talk.event('PostToolUse', { tool_name: 'Bash', tool_input: {}, tool_response: {} });
  await talk.event('PermissionRequest', { tool_name: 'Bash' });
  await talk.event('UserPromptSubmit', {});
  await talk.event('SessionStart', { source: 'compact' });
  await talk.event('Interrupt', { reason: 'user' });
  evaluate(made.registry); // what each look of a `wait` does
  nothing();
  assert.match((await talk.command('gate', 'list')).stdout, /answer: "Give the go \(Recommended\)", [^,]+, not counted yet$/m);
  assert.match((await made.jorch(['status'])).stdout, /G1 \(go\) is answered, not counted yet/);
  assert.match((await talk.command('gate', 'ask', 'go', 'p.md')).stderr, /^refused: answered: G1 /);
  row(HUMAN_SAID);
  assert.equal((await made.jorch(['status'])).code, 0);
  assert.equal(made.plan().state, 'queued');
});

test('every end of a turn concludes that no row comes', async (t) => {
  const ends = [['Stop', { background_tasks: [] }], ['StopFailure', { error: 'rate_limit' }], ['SessionStart', { source: 'resume' }]];
  for (const [name, more] of ends) {
    const made = setUp(t);
    const talk = conversation(made, 'S1', made.registry);
    await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {});
    await talk.event(name, more);
    assert.equal(made.plan().state, 'queued', name);
  }
});

test('a row read as written by the human marks no session while its answer is not judged', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  (await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {}))(HUMAN_SAID);
  const main = () => made.registry.get("SELECT * FROM session WHERE address = 'S1'");
  assert.equal(wrote(made.registry, main()), 'human');
  assert.equal(main().interactive, 0);
  await talk.goOn();
  assert.equal(wrote(made.registry, main()), 'machine-only');

  // Judged without its row, the call is still the one of an answer: a row that shows up afterwards is not words of the human.
  const late = await talk.hook(need(made.registry, MAIN), 0, {}, 'toolu_2');
  await talk.endTurn();
  late();
  assert.equal(wrote(made.registry, main()), 'machine-only');
});

test('a wait wakes the orchestrator once the row is there, without any other command', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const row = await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, undefined);
  const waiting = made.jorch(['wait'], { env: { ...talk.env, ...APPROVED } });
  t.after(() => waiting.child.kill('SIGKILL'));
  assert.equal(await Promise.race([waiting, pause(2500, 'silent')]), 'silent', 'a wait does not conclude that no row comes');
  row(HUMAN_SAID);
  const woken = await ends(waiting, 'the wake-up', 15); // some of its looks, one each second
  assert.match(woken.stdout, /^notice 1: gate-decided G1\n[^]*Next: run jorch launch hello/);
});

test('a go taken back takes with it the answer that is still to be judged', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const plan = await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {});
  assert.equal(withdraw(made.registry, HUMAN, 'hello'), undefined);
  const wanted = await talk.hook(need(made.registry, MAIN), 0, {}, 'toolu_2');
  assert.equal(withdraw(made.registry, HUMAN, 'G2'), 'G2 is withdrawn');
  plan(HUMAN_SAID);
  wanted(HUMAN_SAID);
  assert.match((await made.jorch(['status'])).stdout, /^(?!.*waits for your answer)/s);
  await talk.endTurn();
  assert.deepEqual([made.plan().state, made.gate(1).decision, made.gate(2).decision], ['no go', null, null]);
  assert.deepEqual(talk.told('gate-decided'), []);
  // The orchestrator is told why, and is not asked to ask again what the human has just taken back.
  assert.deepEqual(talk.told('gate-unanswered'), []);
  assert.deepEqual(talk.told('gate-lapsed').map(({ recipient }) => recipient), ['S0', 'S0']);
});

test('answers are judged in the order they were given, and one that cannot be judged holds up no other', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const [first, second] = [need(made.registry, MAIN, 'Tidy.', 'talk'), need(made.registry, MAIN, 'Tidy.', 'framing')];
  made.fixture("UPDATE gate SET state = 'asked' WHERE id = 1"); // the second has ended it: two answers on one need all the same
  const broken = need(made.registry, MAIN, 'Sweep.');
  const rows = [await talk.hook(broken, 0, {}, 'toolu_0')];
  await pause(5);
  rows.push(await talk.hook(second, 0, {}, 'toolu_1')); // the other way round than the gates were opened
  await pause(5);
  rows.push(await talk.hook(first, 1, {}, 'toolu_2'));
  made.fixture("UPDATE gate SET options = '[]' WHERE id = 3"); // judging it throws
  for (const row of rows) row(HUMAN_SAID);
  await talk.goOn();
  assert.deepEqual([made.gate(3).state, made.gate(1).state, made.gate(2).state], ['asked', 'decided', 'decided']);
  assert.equal(made.gate(2).decision, null, 'the later "Not now" leaves the former go without effect');
});

test('a go takes back what was answered before it, judged or not, and nothing answered after it', async (t) => {
  for (const goFirst of [false, true]) {
    const made = setUp(t);
    made.launch();
    made.fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')");
    made.fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
    const [main, run] = [conversation(made, 'S1', made.registry), conversation(made, 'S2', made.registry)];
    const [closure, go] = [ask(made.registry, RUN, 'closure'), ask(made.registry, MAIN, 'go', 'p.md')];
    const rows = [];
    if (goFirst) rows.push([main, await main.hook(go, 0, {}, 'toolu_2')]);
    await pause(5);
    rows.push([run, await run.hook(closure, 0, {})]);
    await pause(5);
    if (!goFirst) rows.push([main, await main.hook(go, 0, {}, 'toolu_2')]);
    // The row of the later answer is read first: that of the former one is still to come.
    for (const [talk, row] of rows.reverse()) {
      row(HUMAN_SAID);
      await talk.goOn();
    }
    assert.partialDeepStrictEqual(made.gate(2), { type: 'closure', decision: 'close', executed: Number(!goFirst) });
    const told = made.notices().filter(({ object }) => object === 'G2');
    // S2 has reported done: a closure that this go takes back may have waited for that answer, so it is told all the same.
    const next = goFirst ? /Next: run jorch close S2$/ : /Next: S2 has reported done and may now be closed: jorch status says how$/;
    assert.match(told[0].text, next);
    const handled = made.registry.get("SELECT handled FROM notice WHERE kind = 'gate-decided' AND object = 'G2'");
    assert.deepEqual({ ...handled }, { handled: 0 }, 'a later yes is still to be acted on');
    // What is told of the go never voids a yes given after it.
    const [{ text }] = made.notices().filter(({ kind, object }) => kind === 'gate-decided' && object === 'G3');
    assert.equal(text.includes('--send-back'), !goFirst, text);
  }
});

test('a go takes back nothing of a gate whose hook answer is refused afterwards', async (t) => {
  const made = setUp(t);
  made.launch();
  made.fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')");
  made.fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  const [main, run] = [conversation(made, 'S1', made.registry), conversation(made, 'S2', made.registry)];
  const closure = ask(made.registry, RUN, 'closure');
  const forged = await run.hook(closure, 0, {});
  await pause(5);
  (await main.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {}, 'toolu_2'))(HUMAN_SAID);
  await main.goOn();
  forged(HOOK_SAID);
  await run.goOn();
  (await run.hook(ask(made.registry, RUN, 'closure'), 0, {}, 'toolu_3'))(HUMAN_SAID);
  await run.goOn();
  assert.partialDeepStrictEqual(made.gate(2), { type: 'closure', decision: 'close', executed: 0 });
});

test('only an act of the human takes back a go they give after it', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const row = await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {});
  const plan = () => made.registry.get('SELECT * FROM plan');
  made.registry.write(MAIN, 'ceiling', (tx) => withdrawGo(tx, plan(), 'the attempts are used', 0));
  made.registry.write(MAIN, 'ceiling', (tx) => withdrawGo(tx, plan(), 'an older decision', 1));
  assert.equal(made.gate().state, 'asked');
  row(HUMAN_SAID);
  await talk.goOn();
  assert.equal(made.plan().state, 'queued');
});

test('the closure of another session is asked by the holder, of a relieved orchestrator only, and a no changes no state', (t) => {
  const made = setUp(t);
  const { registry, launch, fixture, gate, notices, repo } = made;
  launch();
  const of = (address, by = as('S3')) => ask(registry, by, 'closure', undefined, { of: address });
  const session = `INSERT INTO session (address, name, repo, type, state, attempt)
    VALUES ('S3', 'JORCH', ?, 'orchestrator', 'active', 1)`;
  fixture("UPDATE lease SET state = 'relieved'");
  fixture(session, repo);
  fixture("INSERT INTO lease (session) VALUES ('S3')");
  for (const address of ['S1', 'S2', 'S9']) assert.throws(() => of(address), refused('not-relieved'));
  assert.throws(() => of('S3'), refused('not-reported')); // its own closure, which no orchestrator has
  fixture("UPDATE session SET state = 'relieved' WHERE address = 'S1'");
  assert.throws(() => of('S1', RUN), refused('not-orchestrator'));
  const asked = of('S1');
  assert.deepEqual(asked.questions[0].options.map(({ label }) => label), ['Close it (Recommended)', 'Keep it open']);
  const id = Number(asked.questions[0].header.slice(1));
  assert.partialDeepStrictEqual(gate(id), { session: 'S3', target: 'S1', plan: null, type: 'closure' });
  answer(registry, as('S3'), reply(asked, 1));
  assert.partialDeepStrictEqual(gate(id), { state: 'decided', decision: null });
  const states = registry.all('SELECT state FROM session ORDER BY address').map(({ state }) => state);
  assert.deepEqual(states, ['relieved', 'active', 'active']);
  // Its state may change while the question is open: the answer is then about nothing.
  const again = of('S1');
  answer(registry, as('S3'), reply(again, 0, 'toolu_2'));
  assert.match(notices().at(-1).text, /run jorch close S1$/);
  const last = of('S1');
  fixture("UPDATE session SET state = 'closed' WHERE address = 'S1'");
  assert.throws(() => answer(registry, as('S3'), reply(last, 0, 'toolu_3')), refused('gate-over'));
});

// The run S2 of a plan that asks the acceptance, its worktree at `head`, a commit checked green. `trial`: what to try.
function accepting(t) {
  const made = setUp(t, plan().replace('acceptance: no', 'acceptance: yes').replace('["src/**"]', '["src/**", "work.txt"]'));
  const { root, repo, state, git, registry, fixture } = made;
  made.launch();
  mkdirSync(join(state, 'worktrees'));
  const path = join(realpathSync(state), 'worktrees', 'S2');
  // The work of these tests has no test of its own.
  made.commit({ 'jorch.json': JSON.stringify({ ...PROJECT, notCode: [...PROJECT.notCode, 'work.txt', '.gitleaksignore'] }) });
  const base = git('rev-parse', 'dev');
  createWorktree(repo, { path, branch: 'S2', base });
  fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S2', ?, 'S2', ?, 'owned')", path, base);
  const trial = join(root, 'trial.md');
  writeFileSync(trial, 'Open http://localhost:4000, then add a line.\nNew: the total.\n');
  const work = (text) => {
    writeFileSync(join(path, 'work.txt'), text);
    gitIn(path, ['add', '-A']);
    gitIn(path, ['commit', '-q', '-m', 'work']);
    return commitOf(path, 'HEAD');
  };
  const check = (commit) => fixture("UPDATE task SET state = 'done', checked_commit = ?", commit) ?? commit;
  const head = check(work('1\n'));
  return { ...made, path, trial, work, check, head, ask: (by = RUN) => ask(registry, by, 'acceptance', trial) };
}

test('the acceptance is asked by the run about its checked commit: nothing is merged yet, then what to try', async (t) => {
  const { jorch, trial, head, gate, revision } = accepting(t);
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
  const { code, stdout, stderr } = await jorch(['gate', 'ask', 'acceptance', '--file', trial], { env });
  assert.equal(code, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), {
    questions: [
      {
        question: `Accept the work of plan hello, commit ${head.slice(0, 12)} of S2? Nothing is merged yet.

Open http://localhost:4000, then add a line.
New: the total.`,
        header: 'G2',
        options: [
          { label: 'Accept it (Recommended)',
            description: 'This commit, and no other, may be merged into the trunk once green there.' },
          { label: 'Not as it is',
            description: 'Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again.' },
        ],
        multiSelect: false,
      },
    ],
  });
  const about = { plan: 1, revision: revision(), target: 'hello', subject: head };
  const kept = { session: 'S2', type: 'acceptance', ...about, state: 'asked' };
  assert.partialDeepStrictEqual(gate(2), kept);
});

test('no acceptance for another run, without the order of the plan or a go, for a head not checked or files left out', (t) => {
  const { registry, fixture, repo, commit, git, path, trial, work, check, head, ask: asked } = accepting(t);
  // S3 runs a plan that does not ask for it: it asks about its own run, never about the one of S2.
  commit({ 'q.md': plan('Other.', 'other') });
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'other', 'q.md', 'running')", repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (2, 'S3', ?, ?)", git('rev-parse', 'dev:q.md'), VERSION);
  const no = (code, by, words = /./) => {
    const before = registry.dump();
    assert.throws(() => asked(by), (error) => error.code === code && words.test(error.message), code);
    assert.deepEqual(registry.dump(), before, `${code} leaves nothing`);
  };
  no('no-session', HUMAN);
  no('no-run', MAIN);
  no('no-acceptance', as('S3'), /plan other/);
  no('old-attempt', as('S2', 0));

  writeFileSync(join(path, 'left.txt'), 'x');
  no('not-checked', RUN, /files not committed.*left\.txt/);
  rmSync(join(path, 'left.txt'));
  const next = work('2\n');
  no('not-checked', RUN, new RegExp(`not checked green at ${next}`));
  check(next);
  fixture("UPDATE task SET state = 'failed'");
  no('not-checked', RUN);
  check(next);

  writeFileSync(trial, ' \n');
  no('no-text', RUN);
  writeFileSync(trial, `Log in with https://me:${'s3cret'}@localhost\n`);
  no('secret', RUN);
  writeFileSync(trial, 'Look.\n');
  withdraw(registry, HUMAN, 'hello');
  no('no-go', RUN);
  fixture("UPDATE plan SET state = 'running'");
  commit({ 'p.md': plan('Say goodbye.') });
  no('revision-changed', RUN);
  assert.notEqual(next, head);
});

test('a question about a former commit lapses with the next one, unless the human reads it or has answered it', async (t) => {
  const made = accepting(t);
  const { registry, gate, work, check, fixture, ask: asked } = made;
  const states = () => registry.all("SELECT state FROM gate WHERE type = 'acceptance' ORDER BY id").map(({ state }) => state);
  const next = (text) => check(work(text));
  const first = asked();
  assert.deepEqual(asked(), first, 'asked again about the same commit, it is the same gate');
  next('2\n');
  // The permission to run the very command that asks is a dialog too.
  fixture(`UPDATE session SET dialog = '{"tool":"Bash","since":1}' WHERE address = 'S2'`);
  asked();
  assert.deepEqual(states(), ['lapsed', 'asked']);
  assert.throws(() => answer(registry, RUN, reply(first, 0)), refused('gate-over'));

  next('3\n');
  fixture(`UPDATE session SET dialog = '{"tool":"AskUserQuestion","since":1}' WHERE address = 'S2'`);
  asked();
  assert.deepEqual(states(), ['lapsed', 'asked', 'asked']);
  fixture("UPDATE session SET dialog = NULL WHERE address = 'S2'");
  next('4\n');
  const talk = conversation(made, 'S2', registry);
  const last = asked();
  assert.deepEqual(states(), ['lapsed', 'lapsed', 'lapsed', 'asked']);
  const row = await talk.hook(last, 1, {});
  next('5\n');
  asked();
  row(HUMAN_SAID);
  await talk.goOn();
  assert.partialDeepStrictEqual(gate(5), { state: 'decided', answer: 'Not as it is', decision: null });
});

test('the acceptance lapses with the go, also one given again while the question shows, and a late yes is refused', (t) => {
  const { registry, gate, plan: row, notices, ask: asked } = accepting(t);
  const go = (choice) => answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), choice));
  const ways = [() => withdraw(registry, HUMAN, 'hello'), () => go(1)];
  for (const way of ways) {
    const question = asked();
    const id = Number(question.questions[0].header.slice(1));
    way();
    assert.partialDeepStrictEqual(gate(id), { type: 'acceptance', state: 'lapsed' });
    go(0);
    assert.equal(row().state, 'running');
    assert.throws(() => answer(registry, RUN, reply(question, 0)), refused('gate-over'));
    assert.partialDeepStrictEqual(gate(id), { state: 'lapsed', decision: null });
    assert.partialDeepStrictEqual(notices().at(-1), { recipient: 'S2', kind: 'gate-lapsed', object: `G${id}` });
  }
  // A go given again, never withdrawn, ends no question: the human answers after it.
  const question = asked();
  go(0);
  answer(registry, RUN, reply(question, 0));
  assert.partialDeepStrictEqual(gate(Number(question.questions[0].header.slice(1))), { state: 'decided', decision: 'accept' });
});

// Another run, S3, of the plan `other`, which asks the acceptance too. `question()`: it waits for an answer; `tell()`: it has it.
function beside({ registry, fixture, repo, commit, git }) {
  commit({ 'q.md': plan('Other.', 'other').replace('acceptance: no', 'acceptance: yes') });
  const revision = git('rev-parse', 'dev:q.md');
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'other', 'q.md', ?, 'running')", repo, revision);
  fixture("INSERT INTO run (id, plan, session, revision, version) VALUES (2, 2, 'S3', ?, ?)", revision, VERSION);
  const sql = `INSERT INTO gate (session, type, plan, revision, target, subject, question, options)
    VALUES ('S3', 'acceptance', 2, ?, 'other', 'abc', 'Q', '[]')`;
  const id = () => registry.get("SELECT max(id) AS id FROM gate WHERE session = 'S3'").id;
  const tell = () => seed(registry, (tx) => void notify(tx, 'S3', 'gate-decided', `G${id()}`, 'yes', 'go on'));
  return { question: () => fixture(sql, revision), tell };
}

test('a commit that the run has merged is not asked about: it goes on to its report; its next commit is asked', (t) => {
  const made = accepting(t);
  beside(made);
  const land = (run, session, state) =>
    made.fixture('INSERT INTO integration (run, session, head, state) VALUES (?, ?, ?, ?)', run, session, made.head, state);
  // Neither a merge that was refused, nor the one of another run, is a merge of this one.
  land(1, 'S2', 'refused');
  land(2, 'S3', 'integrated');
  made.ask();
  land(1, 'S2', 'integrated');
  const before = made.registry.dump();
  const words = `${made.head} is on dev already: go on to the report; what is missing is a new plan`;
  assert.throws(() => made.ask(), { code: 'already-merged', message: words });
  assert.deepEqual(made.registry.dump(), before);
  const next = made.check(made.work('2\n'));
  assert.match(made.ask().questions[0].question, new RegExp(`commit ${next.slice(0, 12)} of S2\\?`));
});

test('the question of a run about its next commit ends neither the question of another run nor what that one was told', (t) => {
  const made = accepting(t);
  const other = beside(made);
  made.ask();
  other.question();
  other.tell();
  seed(made.registry, (tx) => void notify(tx, 'S2', 'request', 'Q1', 'a question', 'answer it')); // no answer of the human
  made.check(made.work('2\n'));
  made.ask();
  const gates = made.registry.all("SELECT session, state FROM gate WHERE type = 'acceptance' ORDER BY id");
  assert.deepEqual(gates.map(({ session, state }) => `${session} ${state}`), ['S2 lapsed', 'S3 asked', 'S2 asked']);
  assert.deepEqual(made.registry.all('SELECT object FROM notice WHERE handled = 0').map(({ object }) => object), ['G3', 'Q1']);
});

test('what a run was told of its yes ends with the go; what another plan was told, and the doubt about that yes, do not', (t) => {
  const made = accepting(t);
  const other = beside(made);
  other.question();
  other.tell();
  answer(made.registry, RUN, reply(made.ask(), 0), null); // nothing proves who gave it
  // What the human has decided of its failure, which the orchestrator has still to carry out.
  made.fixture(`INSERT INTO gate (session, type, plan, target, subject, question, options, state, decision)
    VALUES ('S2', 'arbitration', 1, 'S2', '', 'q', '[]', 'decided', 'abandon')`);
  made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'gate-decided', 'G4', 'run jorch abandon S2')");
  const open = () => made.notices(' WHERE handled = 0').map(({ recipient, kind, object }) => `${recipient} ${kind} ${object}`);
  const kept = ['S3 gate-decided G2', 'H gate-unproven G3', 'S0 gate-decided G4'];
  assert.deepEqual(open().sort(), [...kept, 'S2 gate-decided G3'].sort());
  withdraw(made.registry, HUMAN, 'hello');
  assert.deepEqual(open().filter((one) => !/go-withdrawn/.test(one)), kept);
});

test('a yes that a hook gave accepts nothing; what the human answers, with a row or without, is told to the run', async (t) => {
  const made = accepting(t);
  const talk = conversation(made, 'S2', made.registry);
  const question = made.ask();
  (await talk.hook(question, 0, {}))(HOOK_SAID);
  await talk.goOn();
  assert.partialDeepStrictEqual(made.gate(2), { state: 'asked', answer: null, decision: null });
  assert.partialDeepStrictEqual(talk.told('gate-unanswered'), [{ recipient: 'S2' }]);

  await talk.hook(question, 0, {}, 'toolu_2');
  await talk.goOn();
  assert.partialDeepStrictEqual(made.gate(2), { state: 'asked', decision: null });
  assert.throws(() => made.ask(), refused('answered'));
  await talk.endTurn();
  assert.partialDeepStrictEqual(made.gate(2), { state: 'decided', decision: 'accept' });
  const text = 'G2 (acceptance, S2): "Accept it (Recommended)"\nNext: run jorch integrate';
  assert.deepEqual(talk.told('gate-decided').map((one) => ({ ...one })), [{ recipient: 'S2', text }]);
  assert.partialDeepStrictEqual(talk.told('gate-unproven'), [{ recipient: 'H' }]);

  // Its next question closes it. The answer is read in the conversation, by whoever runs a command: it may come late too.
  const open = () => made.registry.all("SELECT recipient, object FROM notice WHERE kind = 'gate-decided' AND handled = 0");
  const again = made.ask();
  assert.deepEqual(open(), []);
  (await talk.hook(again, 1, {}, 'toolu_3'))(HUMAN_SAID);
  assert.equal((await made.jorch(['status'])).code, 0);
  assert.deepEqual(open().map((one) => ({ ...one })), [{ recipient: 'S2', object: 'G3' }]);
  assert.match(talk.told('gate-decided').at(-1).text, /Not as it is"\nNext: have it corrected, then ask again$/);
});

// The yes given ahead to close each former orchestrator. `end`: '' when it has none.
const ahead = (made, end = '', by = MAIN) => ask(made.registry, by, 'closure', undefined, { until: end });
const FAR = '2099-06-01T06:00:00.000Z';

test('the closure ahead is asked by the holder, until a date to come or taken back; refused, it leaves nothing', async (t) => {
  const made = setUp(t);
  const { gate, jorch } = made;
  made.launch();
  const count = () => made.registry.get('SELECT count(*) AS n FROM gate').n;
  for (const end of ['tomorrow', '2020-01-01', new Date(Date.now() - 1).toISOString()]) {
    assert.throws(() => ahead(made, end), refused('bad-end'), end);
  }
  assert.throws(() => ahead(made, '', RUN), refused('not-orchestrator'));
  assert.throws(() => ahead(made, '', HUMAN), refused('no-session'));
  // The name of the role is no address: without `--ahead`, it is not a yes for every one.
  assert.throws(() => ask(made.registry, MAIN, 'closure', undefined, { of: 'S0' }), refused('not-relieved'));
  assert.equal(count(), 1, 'the go alone');
  for (const args of [['--until', FAR], ['--ahead', '--until', ' '], ['--ahead', '--session', 'S1'], ['--ahead', 'S1']]) {
    assert.equal((await jorch(['gate', 'ask', 'closure', ...args])).code, 2, args.join(' '));
  }

  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', TZ: 'Asia/Tokyo' };
  const asked = async (...end) =>
    JSON.parse((await jorch(['gate', 'ask', 'closure', '--ahead', ...end], { env })).stdout).questions[0];
  const first = await asked('--until', '2099-06-01 08:00');
  assert.match(first.question, /^From now on, .* It holds until Mon Jun 01 2099 08:00:00 GMT\+0900/);
  assert.deepEqual(first.options.map(({ label }) => label), ['Close them (Recommended)', 'Ask me each time']);
  assert.partialDeepStrictEqual(gate(2), { target: 'S0', plan: null, subject: '2099-05-31T23:00:00.000Z' });
  assert.equal((await asked('--until', '2099-06-01 08:00')).header, 'G2', 'the open question is asked again, not a second one');
  // Another end: the open question is over, unless its answer is there.
  const endless = await asked();
  assert.match(endless.question, /It holds until you take it back\.$/);
  assert.deepEqual([gate(2).state, gate(3).state, gate(3).subject], ['lapsed', 'asked', '']);
  const talk = conversation(made, 'S1', made.registry);
  await talk.hook({ questions: [endless] }, 0, {});
  ahead(made, FAR);
  assert.partialDeepStrictEqual(gate(3), { state: 'asked', answer: 'Close them (Recommended)' });
});

test('a yes ahead that a hook gave is none, one without proof is signalled with the command that takes it back', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const question = ahead(made, FAR);
  (await talk.hook(question, 0, {}))(HOOK_SAID);
  await talk.goOn();
  assert.partialDeepStrictEqual(made.gate(), { state: 'asked', decision: null });
  assert.equal(aheadOf(made.registry), undefined);

  await talk.hook(question, 0, {}, 'toolu_2');
  await talk.endTurn();
  assert.equal(aheadOf(made.registry).id, 1);
  const [{ recipient, text }] = talk.told('gate-unproven');
  assert.equal(recipient, 'H');
  assert.match(text, /nothing proves that you gave it[^]*AskUserQuestion; jorch gate withdraw G1 takes it back$/);
  assert.match(talk.told('gate-decided')[0].text, /"Close them \(Recommended\)"\nNext: nothing to wait for: run each jorch close that jorch status gives/);
  assert.equal((await made.jorch(['gate', 'withdraw', 'G1'])).stdout, 'G1 is withdrawn\n');
  assert.equal(aheadOf(made.registry), undefined);
});

test('the human takes the closure ahead back by its number, before its answer is judged too; a session cannot', async (t) => {
  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  const back = (id) => made.jorch(['gate', 'withdraw', id]);
  const row = await talk.hook(ahead(made), 0, {});
  assert.match((await talk.command('gate', 'withdraw', 'G1')).stderr, /^refused: human-only: /);
  assert.equal((await back('G1')).stdout, 'G1 is withdrawn\n');
  row(HUMAN_SAID); // too late
  await talk.endTurn();
  assert.partialDeepStrictEqual(made.gate(), { state: 'lapsed', decision: null });
  assert.equal(aheadOf(made.registry), undefined);

  // Asked again since, the former yes is not the one to take back: the human is told which one is.
  answer(made.registry, MAIN, reply(ahead(made), 0));
  answer(made.registry, MAIN, reply(ahead(made, FAR), 0));
  const former = made.gate(2);
  assert.match((await back('G2')).stderr, /^refused: no-go: G2 allows nothing: G3 was asked since\n/);
  assert.deepEqual([made.gate(2), aheadOf(made.registry).id], [former, 3]);
  assert.equal((await back('G3')).stdout, 'G3 is withdrawn\n');

  // Refused by the human, it allows nothing to take back.
  answer(made.registry, MAIN, reply(ahead(made), 1));
  assert.match((await back('G4')).stderr, /^refused: no-go: G4 allows nothing\n/);
  assert.match((await back('G1')).stderr, /^refused: no-go: G1 allows nothing/);
});

// ---- Several repositories ----

// `web`, a second repository whose trunk has a plan of the same name, with the same text.
function several(t) {
  const made = setUp(t);
  const web = makeRepo(t, { 'p.md': plan() });
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  const states = () => Object.fromEntries(made.registry.all('SELECT repo, state FROM plan').map(({ repo, state }) =>
    [repo === web.repo ? 'web' : 'repo', state]));
  const asked = (file) => ask(made.registry, MAIN, 'go', file);
  const yes = (question, id) => answer(made.registry, MAIN, reply(question, 0, id));
  return { ...made, web, states, asked, yes };
}
const ORDER = 'the number first, then the rest, before the number of another gate, and no plan or need named earlier under another number';
const says = (code, message) => (error) => error.code === code && (assert.equal(error.message, message), true);

test('two repositories with the same plan: two gates and two gos, each named in full, and what ends one leaves the other', (t) => {
  const { registry, web, states, asked, yes, revision, gate, notices, repo } = several(t);
  assert.throws(() => asked('p.md'), says('ambiguous-plan', 'p.md is on several trunks: give one of repo:p.md, web:p.md'));
  const [one, two] = [asked('repo:p.md'), asked('web:p.md')];
  assert.deepEqual([one, two].map(({ questions }) => questions[0].question.split(' (')[0]),
    ['Give the go to plan repo:hello', 'Give the go to plan web:hello']);
  assert.deepEqual([gate(1), gate(2)].map((row) => [row.repo, row.target, row.revision, row.state]),
    [[repo, 'hello', revision(), 'asked'], [web.repo, 'hello', revision(), 'asked']]);
  const header = (file) => asked(file).questions[0].header;
  assert.deepEqual([header('repo:p.md'), header('web:p.md'), gate(3)], ['G1', 'G2', undefined], 'asked again, each is the same one');
  yes(one, 'toolu_1');
  assert.deepEqual(states(), { repo: 'queued', web: 'no go' });
  yes(two, 'toolu_2');
  assert.deepEqual(states(), { repo: 'queued', web: 'queued' });
  assert.deepEqual(notices().map(({ text }) => text.split('\n').at(-1)),
    ['Next: run jorch launch repo:hello', 'Next: run jorch launch web:hello']);

  // "Not now" and a withdrawal, each on its own.
  answer(registry, MAIN, reply(asked('web:p.md'), 1, 'toolu_3'));
  assert.deepEqual(states(), { repo: 'queued', web: 'no go' });
  yes(asked('web:p.md'), 'toolu_4');
  for (const word of ['hello', 'p.md']) {
    assert.throws(() => withdraw(registry, HUMAN, word),
      says('ambiguous-plan', `${word} is the name of several plans: give one of repo:hello, web:hello`));
  }
  withdraw(registry, HUMAN, 'repo:hello');
  assert.deepEqual(states(), { repo: 'no go', web: 'queued' });
  assert.throws(() => withdraw(registry, HUMAN, 'repo:p.md'), says('no-go', 'plan repo:hello has no go: it is no go'));
  withdraw(registry, HUMAN, 'web:p.md');
  assert.deepEqual(states(), { repo: 'no go', web: 'no go' });
});

test('the go of a need names its repository, never guessed; the same need for two repositories is two gates', async (t) => {
  const { registry, web, yes, gate, notices, repo, jorch } = several(t);
  const inIt = (where) => ask(registry, MAIN, 'go', undefined, { need: 'Tidy the docs.', kind: 'talk', repo: where });
  assert.throws(() => inIt(), says('which-repository', 'say which one, with --repo <name>: repo, web'));
  assert.throws(() => inIt('api'),
    says('unknown-repository', 'no repository is named api: repo, web. The human adds one: jorch repo add <path>'));
  const [one, two] = [inIt('repo'), inIt('web')];
  assert.equal(two.questions[0].question, 'Give the go to start a talk in web for this need?\nTidy the docs.');
  assert.deepEqual([gate(1), gate(2)].map((row) => [row.repo, row.target, row.state]),
    [[repo, 'Tidy the docs.', 'asked'], [web.repo, 'Tidy the docs.', 'asked']]);
  yes(one, 'toolu_1');
  // The answer about one takes nothing back of the other.
  answer(registry, MAIN, reply(two, 1, 'toolu_2'));
  assert.deepEqual([gate(1).decision, gate(2).decision], ['go', null]);
  yes(inIt('web'), 'toolu_3');
  assert.deepEqual([gate(1).decision, gate(3).decision], ['go', 'go']);
  // A new answer on the same one does.
  yes(inIt('web'), 'toolu_4');
  assert.deepEqual([1, 3, 4].map((id) => gate(id).decision), ['go', null, 'go']);
  assert.match(notices().at(-1).text, /\nNext: run jorch launch --gate 4$/);
  const { stdout } = await jorch(['gate', 'list']);
  assert.match(stdout, /^G1 go decided, .*"Tidy the docs\." in repo on "talk": not used$/m);
  assert.match(stdout, /^G4 go decided, .*"Tidy the docs\." in web on "talk": not used$/m);

  // By the command, from the folder of a repository: the orchestrator says which one all the same.
  const command = (...more) => jorch(['gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'x', ...more],
    { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.match((await command()).stderr, /^refused: which-repository: /);
  assert.match(JSON.parse((await command('--repo', 'web')).stdout).questions[0].question, /^Give the go to start a talk named READ-CI in web /);
});

test('the same need under another name or type ends what was open about it, in its repository', async (t) => {
  const made = several(t);
  const { registry, web, repo, gate } = made;
  const asks = (kind, { actor = MAIN, ...more } = {}) =>
    ask(registry, actor, 'go', undefined, { need: 'Tidy.', kind, repo: 'repo', ...more });
  const states = () => registry.all('SELECT id, subject, state FROM gate ORDER BY id').map((row) => Object.values(row).join(' '));

  // A question: under the same name it keeps its number.
  asks('framing ONE');
  asks('framing ONE');
  assert.partialDeepStrictEqual(gate(1), { asks: 2, state: 'asked' });
  asks('framing ONE', { repo: 'web' });
  assert.equal(asks('framing TWO').questions[0].question, 'Give the go to start a framing named TWO in repo for this need?\nTidy.');
  asks('talk TWO');
  assert.deepEqual(states(), ['1 framing ONE lapsed', '2 framing ONE asked', '3 framing TWO lapsed', '4 talk TWO asked']);
  assert.deepEqual([gate(1).repo, gate(2).repo], [repo, web.repo]);

  // An announcement.
  asks('talk THREE', { announce: true });
  const announced = asks('talk FOUR', { announce: true });
  assert.match(announced, /\nGive the go to start a talk named FOUR in repo for this need\?\n/);
  assert.match(announced, /holds "G6", "Tidy\.", "FOUR": the number first, /);
  assert.deepEqual(states().slice(3), ['4 talk TWO lapsed', '5 talk THREE lapsed', '6 talk FOUR asked']);

  // An answer not judged yet: of this session it is in the way, of a former one it is left alone, for good.
  const talk = conversation(made, 'S1', registry);
  await talk.hook(asks('talk FIVE'), 0, {});
  const unjudged = says('answered', 'G7 has an answer not judged yet: end your turn, jorch tells what it gives');
  assert.throws(() => asks('framing FIVE'), unjudged);
  assert.throws(() => asks('talk SIX', { announce: true }), unjudged);
  assert.equal(gate(7).state, 'asked');
  asks('talk ONCE', { need: 'Sweep.' });
  // Relieved, not closed: a closed session has no open gate left.
  made.fixture("UPDATE lease SET state = 'relieved'");
  made.fixture("UPDATE session SET state = 'relieved' WHERE address = 'S1'");
  const next = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'M', ?, 'orchestrator', 'active', 2)";
  made.fixture(next, repo);
  made.fixture("INSERT INTO lease (session) VALUES ('S3')");
  asks('framing SIX', { actor: MAIN2 });
  asks('framing ONCE', { actor: MAIN2, need: 'Sweep.' });
  assert.deepEqual(states().slice(6),
    ['7 talk FIVE asked', '8 talk ONCE lapsed', '9 framing SIX asked', '10 framing ONCE asked']);
  assert.equal(gate(2).state, 'asked', 'the same need in another repository is left alone');
});

test('every question about a run names its plan in full', async (t) => {
  const { registry, fixture, launch } = setUp(t);
  launch();
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  const asks = (actor, type, ...more) => ask(registry, actor, type, ...more).questions[0].question.split(/[?,]/)[0];
  fixture("UPDATE task SET state = 'failed', failures = 2");
  assert.equal(asks(RUN, 'arbitration'), 'The task of plan repo:hello failed twice in S2. What now');
  fixture("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')");
  fixture("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  assert.equal(asks(RUN, 'closure'), 'Close session S2 (plan repo:hello)');
});

// The lines of a question under the first one, and a plan whose task asks a level.
const under = ({ questions }) => questions[0].question.split('\n').slice(1).join('\n');
const leveled = (...lines) => plan().replace('- role: implement', ['- role: implement', ...lines].join('\n'));

test('the question of a go says at which level the work will be written, what this replaces, and until when that holds', (t) => {
  const { registry, commit, gate, revision, plan: row } = setUp(t);
  const asked = (level) => ask(registry, MAIN, 'go', 'p.md', level);
  const says = (level, line) => {
    const question = asked(level);
    assert.equal(under(question), `Writes the work: implement, ${line}.\n${NONE}`);
    return question;
  };
  // What the text asks, or does not.
  says({}, tier('standard'));
  for (const [lines, line] of [[['- tier: deep'], tier('deep')],
    [['- effort: low'], tier('standard', 'effort low')], [['- effort: high', '- tier: deep'], tier('deep', 'effort high')]]) {
    commit({ 'p.md': leveled(...lines) });
    says({}, line);
  }
  // Another one at the go, field by field: what is not given is what the text says.
  const text = tier('deep', 'effort high');
  const at = revision();
  says({ tier: 'fast' }, `${tier('fast', 'effort high')}, instead of ${text}`);
  says({ effort: 'low' }, `${tier('deep', 'effort low')}, instead of ${text}`);
  says({ tier: 'deep' }, text);
  const { id } = gate(registry.get('SELECT max(id) AS id FROM gate').id);
  const [former, fast] = [asked({}), says({ tier: 'fast', effort: 'max' }, `${tier('fast', 'effort max')}, instead of ${text}`)];
  assert.partialDeepStrictEqual(gate(id), { tier: 'fast', effort: 'max', state: 'asked' }, 'the same gate');
  assert.throws(() => answer(registry, MAIN, reply(former, 0, 'toolu_0')), refused('unknown-gate'), 'the level seen is not this one');
  answer(registry, MAIN, reply(fast, 0));
  assert.deepEqual([row().state, row().revision, revision()], ['queued', at, at], 'the text does not change');
  // Asked again, it replaces the last go given, and a field left out is never the one of that go.
  says({ effort: 'low' }, `${tier('deep', 'effort low')}, instead of ${tier('fast', 'effort max')}`);
  says({ tier: 'fast', effort: 'max' }, tier('fast', 'effort max'));
  // Withdrawn or refused, then given without a level: the one of the plan again.
  withdraw(registry, HUMAN, 'hello');
  answer(registry, MAIN, reply(says({}, text), 0, 'toolu_2'));
  answer(registry, MAIN, reply(says({ tier: 'standard' }, `${tier('standard', 'effort high')}, instead of ${text}`), 1, 'toolu_3'));
  says({}, text);
  // A go on another revision says nothing of this one.
  answer(registry, MAIN, reply(asked({ tier: 'fast' }), 0, 'toolu_4'));
  commit({ 'p.md': leveled('- effort: high', '- tier: deep').replace('Say hello.', 'Say goodbye.') });
  assert.notEqual(revision(), at);
  says({}, text);
});

// The same plan, or brief, with this many points in its definition of done.
const points = (count, id = 'hello') => plan('Say hello.', id)
  .replace('- D1: it says hello', Array.from({ length: count }, (_, index) => `- D${index + 1}: it says hello`).join('\n'));
const large = (count) => `Large plan: ${count} points in its definition of done. From 10 on, it may be better cut into several plans.`;

test('the go of a plan of 10 points or more says after its estimate that it is large, asked or announced', (t) => {
  const { registry, commit } = setUp(t, points(9));
  const asked = () => under(ask(registry, MAIN, 'go', 'p.md'));
  assert.equal(asked(), ROLE);
  assert.doesNotMatch(ask(registry, MAIN, 'go', 'p.md', { announce: true }), /Large plan/);
  for (const count of [10, 12]) {
    commit({ 'p.md': points(count) });
    assert.equal(asked(), `${ROLE}\n${large(count)}`);
    const lines = ask(registry, MAIN, 'go', 'p.md', { announce: true }).split('\n');
    assert.equal(lines[lines.indexOf(NONE) + 1], large(count));
  }
});

test('the go of a brief of 10 points or more says that it is large before the file', (t) => {
  const { registry, commit } = setUp(t);
  const file = 'docs/briefs/wide.md';
  const asked = (count) => {
    commit({ [file]: points(count, 'wide') });
    return under(ask(registry, MAIN, 'go', file));
  };
  assert.equal(asked(9), `${ROLE}\n\n${points(9, 'wide').trimEnd()}`);
  assert.equal(asked(10), `${ROLE}\n${large(10)}\n\n${points(10, 'wide').trimEnd()}`);
});

test('a level that cannot be is refused at the go, whoever asks it, and nothing is asked', async (t) => {
  const { registry, commit, fixture, gate, jorch, notices } = setUp(t, leveled('- tier: huge'));
  const known = Object.keys(MODELS).join(', ');
  const none = (name) => (error) => error.code === 'plan-tier'
    && error.message === `no model for the tier "${name}" in setup/model-policy.toml of jorch: ask one of ${known}, or give it one there`;
  const go = (level) => ask(registry, MAIN, 'go', 'p.md', level);
  const need = (level) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', ...level });
  for (const level of [{}, { tier: 'deep' }]) assert.throws(() => go(level), none('huge'), 'the text asks it, whatever is given');
  for (const name of ['small', '', 'inherit', 'constructor', MODELS.deep]) {
    for (const act of [go, need]) assert.throws(() => act({ tier: name }), none(name), name);
  }
  const effort = { code: 'plan-effort', message: 'effort must be one of low, medium, high, xhigh, max, not "huge"' };
  for (const act of [go, need]) assert.throws(() => act({ tier: 'deep', effort: 'huge' }), effort);
  assert.deepEqual([gate(1), notices()], [undefined, []]);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const { code, stderr } = await jorch(['gate', 'ask', 'go', 'p.md'], { env });
  assert.deepEqual([code, stderr.startsWith('refused: plan-tier: no model for the tier "huge" ')], [3, true]);
  // One that had a model when the go was given can only be replaced.
  commit({ 'p.md': plan() });
  answer(registry, MAIN, reply(go({ tier: 'deep' }), 0));
  fixture("UPDATE gate SET tier = 'huge'");
  assert.equal(under(go({})), `Writes the work: implement, ${tier('standard')}, instead of ${tier('huge')}.\n${NONE}`);
  commit({ 'p.md': leveled('- effort: huge') });
  assert.throws(() => go({ effort: 'low' }), effort);
});

test('the go of a run at work, given at another level, says that the run has it from its next resume', (t) => {
  const { registry, launch } = setUp(t);
  launch();
  const asked = (level) => under(ask(registry, MAIN, 'go', 'p.md', level));
  assert.equal(asked({ tier: 'deep' }),
    `Writes the work: implement, ${tier('deep')}, instead of ${tier('standard')}. S2 has it from its next resume.\n${NONE}`);
  assert.equal(asked({}), ROLE);
});

test('the question for a need gives the level asked for its session, and only then', async (t) => {
  const { registry, gate, jorch } = setUp(t);
  const asked = (level) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', ...level });
  assert.equal(under(asked({})), 'Talk.');
  for (const [level, line] of [[{ tier: 'deep' }, tier('deep')], [{ effort: 'low' }, 'usual model, effort low'],
    [{ tier: 'fast', effort: 'max' }, tier('fast', 'effort max')]]) {
    assert.equal(under(asked(level)), `The session: ${line}.\nTalk.`);
    assert.partialDeepStrictEqual(gate(), { tier: null, effort: null, ...level });
  }
  asked({});
  assert.partialDeepStrictEqual(gate(), { tier: null, effort: null, asks: 5 });
  const args = ['gate', 'ask', 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'x', '--tier', 'deep', '--effort', 'high'];
  const { stdout } = await jorch(args, { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(under(JSON.parse(stdout)), `The session: ${tier('deep', 'effort high')}.\nx`);
});

test('an effort set by a variable in the settings of the trunk or of the human is said in the question, which it does not stop', async (t) => {
  const { root, repo, commit, jorch } = setUp(t, leveled('- effort: high'));
  const name = 'CLAUDE_CODE_EFFORT_LEVEL';
  const settings = (value) => JSON.stringify({ env: { OTHER: 'x', ...(value !== undefined && { [name]: value }) } });
  const HOME = join(root, 'home');
  const mine = join(HOME, '.claude', 'settings.json');
  mkdirSync(join(HOME, '.claude'), { recursive: true });
  const asked = async (...what) => {
    const { code, stdout, stderr } = await jorch(['gate', 'ask', 'go', ...what], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', HOME } });
    assert.equal(code, 0, stderr);
    return under(JSON.parse(stdout));
  };
  const line = `Writes the work: implement, ${tier('standard', 'effort high')}.`;
  const wins = (where, value) => `${line}\n${name}, in ${where}, wins over this effort: "${value}".\n${NONE}`;
  assert.equal(await asked('p.md'), `${line}\n${NONE}`);
  for (const text of ['{', 'null', settings(), settings('')]) {
    writeFileSync(mine, text);
    assert.equal(await asked('p.md'), `${line}\n${NONE}`, text);
  }
  writeFileSync(mine, settings('low'));
  assert.equal(await asked('p.md'), wins('~/.claude/settings.json', 'low'));
  // A session works in what the trunk has, and that wins over the file of the human. Not in what the main checkout holds.
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), settings('max'));
  assert.equal(await asked('p.md'), wins('~/.claude/settings.json', 'low'));
  rmSync(join(repo, '.claude'), { recursive: true });
  commit({ '.claude/settings.json': settings('medium') });
  assert.equal(await asked('p.md'), wins('.claude/settings.json on dev', 'medium'));
  // For a need, beside its level only.
  const need = ['--type', 'talk', '--name', 'READ-CI', '--need', 'Talk.'];
  assert.equal(await asked(...need), 'Talk.');
  assert.match(await asked(...need, '--effort', 'high'), new RegExp(`^The session: usual model, effort high\\.\n${name}, in .*"medium"\\.\nTalk\\.$`));
});

const checkPayer = () => {}; // no key pays in these tests
const BROWSER = 'With Claude in Chrome: this session can act in your browser, with the accounts signed in there.';

test('the question for a need says that its session has Claude in Chrome, alone or under its level, as last asked', async (t) => {
  const { root, registry, gate, commit, jorch } = setUp(t);
  const asked = (more) => ask(registry, MAIN, 'go', undefined, { need: 'Talk.', kind: 'talk', checkPayer, ...more });
  assert.equal(under(asked({ chrome: true })), `${BROWSER}\nTalk.`);
  assert.partialDeepStrictEqual(gate(), { chrome: 1, asks: 1 });
  assert.equal(under(asked({})), 'Talk.');
  assert.partialDeepStrictEqual(gate(), { chrome: 0, asks: 2 });
  assert.equal(under(asked({ chrome: true, effort: 'low' })), `The session: usual model, effort low.\n${BROWSER}\nTalk.`);
  assert.partialDeepStrictEqual(gate(), { chrome: 1, asks: 3 });
  // A setting that wins over an effort is said beside a level only, and stays next to it.
  const name = 'CLAUDE_CODE_EFFORT_LEVEL';
  commit({ '.claude/settings.json': JSON.stringify({ env: { [name]: 'max' } }) });
  const command = async (...more) => {
    const args = ['gate', 'ask', 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'x', '--chrome', ...more];
    const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', HOME: join(root, 'home') };
    const { code, stdout, stderr } = await jorch(args, { env });
    assert.equal(code, 0, stderr);
    return under(JSON.parse(stdout));
  };
  assert.equal(await command(), `${BROWSER}\nx`);
  assert.equal(await command('--effort', 'high'),
    `The session: usual model, effort high.\n${name}, in .claude/settings.json on dev, wins over this effort: "max".\n${BROWSER}\nx`);
});

test('the go of a plan has no --chrome', async (t) => {
  const { jorch, registry } = setUp(t);
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  for (const more of [[], ['--announce']]) {
    const { code, stderr } = await jorch(['gate', 'ask', 'go', 'p.md', '--chrome', ...more], { env });
    assert.deepEqual([code, stderr.startsWith('usage: jorch gate ask go <plan file>')], [2, true], stderr);
  }
  assert.deepEqual(registry.all('SELECT id FROM gate'), []);
});

// ---- A go in writing ----

// The times that git has written for the moves of the trunk, an hour earlier: what is typed now comes well after them.
const logOf = (repo) => join(repo, '.git/logs/refs/heads/dev');
const backdate = (repo) =>
  writeFileSync(logOf(repo), readFileSync(logOf(repo), 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));

// The window of S1, its conversation written as the harness does: the texts of the session and the messages of the human.
function talking(made, files) {
  if (files) made.commit(files);
  backdate(made.repo);
  const path = join(made.root, 'S1.jsonl');
  writeFileSync(path, '');
  made.fixture("INSERT INTO transcript VALUES ('S1', 'window', ?)", path);
  let clock = 0;
  const row = (fields) => {
    clock = Math.max(clock + 1, Date.now());
    appendFileSync(path, `${JSON.stringify({ timestamp: new Date(clock).toISOString(), ...fields })}\n`);
    return clock;
  };
  const type = (content, rest) => row({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content }, ...rest });
  return {
    ...made,
    type,
    say: (text) => row({ type: 'assistant', message: { content: [{ type: 'text', text }] } }),
    announce: (file = 'p.md', more) => ask(made.registry, MAIN, 'go', file, { announce: true, ...more }),
    yes: (name, words, actor = MAIN) => yes(made.registry, actor, name, words),
    // The words are typed, then quoted for this name.
    async go(name, words = `go for ${name}`) {
      await pause(5); // after what was just done, whose time is that of the clock
      type(words);
      return yes(made.registry, MAIN, name, words);
    },
    gates: () => made.registry.all('SELECT id, state, asks, decision FROM gate ORDER BY id')
      .map((gate) => Object.values(gate).join(' ')),
    // What a refusal must leave as it was.
    rows: () => ['gate', 'plan', 'notice'].map((table) => made.registry.all(`SELECT * FROM ${table} ORDER BY id`)),
  };
}
const written = (t, files) => talking(setUp(t), files);
const TWO_PLANS = { 'q.md': plan('Say more.', 'more') };
const LEVEL = `\n${ROLE}`;

test('announced plans are a text to say, and one "yes to both" gives their gos, without any question', async (t) => {
  const made = written(t, TWO_PLANS);
  const { announce, say, type, gate, gates, notices, registry, revision } = made;
  assert.equal(announce(), `G1 is announced: no question shows, and nothing starts by itself.
Give the go to plan hello (p.md, revision ${revision().slice(0, 12)})?${LEVEL}
Say it to the human as text, which holds "G1", "hello": the number first, then the rest, before the number of another gate, and no plan or need named earlier under another number. Once they say yes:
jorch gate yes G1 --words "<their exact words>"`);
  announce('q.md');
  assert.deepEqual(gates(), ['1 asked 0 ', '2 asked 0 ']);
  say('Ready: G1 hello and G2 more. "Yes" starts both.');
  const at = type('Yes to both');
  assert.equal(await made.yes('G1', 'Yes to both'), `G1: go given to plan hello.${LEVEL}\nNext: run jorch launch hello`);
  assert.match(await made.yes('G2', 'Yes to both'), /^G2: go given to plan more\.\n/);
  assert.partialDeepStrictEqual(gate(), { state: 'decided', decision: 'go', source: 'free', asks: 0, tool_use: null,
    answer: 'Yes to both', entry: 'Yes to both', decided_at: at });
  assert.deepEqual(registry.all('SELECT state FROM plan').map(({ state }) => state), ['queued', 'queued']);
  const told = notices().map(({ recipient, kind, object, text }) => [recipient, kind, object, text.split('\n').join(' ')]);
  assert.deepEqual(told[0], ['S0', 'gate-decided', 'G1', 'G1 (go, S1): "Yes to both" Next: run jorch launch hello']);
  assert.equal(told.length, 2);
  const event = registry.get("SELECT object, detail FROM event WHERE act = 'gate-answer' ORDER BY rowid DESC");
  assert.deepEqual([event.object, JSON.parse(event.detail)], ['G2', { words: 'Yes to both' }]);
  await assert.rejects(made.yes('G1', 'Yes to both'), says('gate-over',
    'G1 is already decided'));
});

test('an announced go with Chrome is given by a yes to a text that says Claude in Chrome, and by no other', async (t) => {
  const { registry, say, type, yes, gates, gate } = written(t);
  const announced = (more) => ask(registry, MAIN, 'go', undefined, { need: 'Read the logs.', kind: 'talk READ-CI', announce: true, checkPayer, ...more });
  // The same option keeps the number; another one, either way, takes a new one.
  const open = () => gates().filter((row) => row.includes(' asked '));
  const after = (more) => (announced(more), open());
  assert.deepEqual([after(), after()], [['1 asked 0 '], ['1 asked 0 ']]);
  const text = announced({ chrome: true });
  assert.match(text, new RegExp(`\nGive the go to start a talk named READ-CI for this need\\?\n${BROWSER}\nRead the logs\\.\n`));
  assert.match(text, /holds "G2", "Read the logs\.", "READ-CI", "Claude in Chrome": the number first, /);
  assert.deepEqual(open(), ['2 asked 0 ']);
  assert.deepEqual(after({ chrome: true }), ['2 asked 0 ']);
  assert.deepEqual(after(), ['3 asked 0 ']);
  assert.deepEqual(after({ chrome: true }), ['4 asked 0 ']);
  assert.equal(gate(4).chrome, 1);
  await pause(5);
  for (const said of ['G4: READ-CI, "Read the logs."', 'G4: READ-CI, "Read the logs.", in Chrome']) {
    say(said);
    type('yes');
    await assert.rejects(yes('G4', 'yes'), { code: 'not-shown' }, said);
  }
  say('G4: READ-CI, "Read the logs.", with Claude in Chrome.');
  await pause(5);
  type('yes then');
  assert.equal(await yes('G4', 'yes then'),
    `G4: go given to this need.\n${BROWSER}\nRead the logs.\nNext: run jorch launch --gate 4`);
  assert.partialDeepStrictEqual(gate(4), { decision: 'go', chrome: 1 });
});

test('the go of a plan gives its estimate under the level, asked or announced, and nothing is decided on it', async (t) => {
  const made = written(t);
  const { registry, announce, say, type, gate } = made;
  const estimated = (text) => made.commit({ 'p.md': leveled(`- estimate: ${text}`.trimEnd()) });
  const last = () => under(ask(registry, MAIN, 'go', 'p.md')).split('\n');
  for (const [text, line] of [['40 min, 3 $', '40 min, 3 $.'], ['5 min, 0.50 $', '5 min, 0.5 $.'], ['soon', 'cannot be read ("soon").'],
    ['', 'cannot be read ("").']]) {
    estimated(text);
    assert.deepEqual(last(), [ROLE.split('\n')[0], `Estimate: ${line}`]);
  }
  // Announced: the line is there, the words that must be said are those of today, and a yes gives the go.
  const said = announce();
  assert.ok(said.includes(`\nEstimate: cannot be read ("").\nSay it to the human as text, which holds "G5", "hello": ${ORDER}. Once they say yes:\n`), said);
  say('G5 hello');
  type('yes');
  assert.match(await made.yes('G5', 'yes'), /^G5: go given to plan hello\.\nWrites .*\nEstimate: cannot be read \(""\)\.\nNext: run jorch launch hello$/);
  assert.equal(gate(5).decision, 'go');
});

test('the commands of an announcement and of a yes, and their usage', async (t) => {
  const made = written(t);
  const env = { ...APPROVED, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const gate = (...args) => made.jorch(['gate', ...args], { env });
  assert.match((await gate('ask', 'go', 'p.md', '--announce')).stdout, /^G1 is announced: /);
  made.say('G1 hello');
  made.type('yes');
  assert.match((await gate('yes', 'G1', '--words', ' yes ')).stdout, /^G1: go given to plan hello\.\n/);
  assert.match((await gate('ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'x', '--announce')).stdout, /holds "G2", "x", "READ-CI": the number first, /);
  assert.match((await made.jorch(['gate', 'yes', 'G1', '--words', 'yes'])).stderr, /^refused: no-session: /);
  for (const args of [['yes', 'G1'], ['yes', '--words', 'yes'], ['yes', 'G1', '--words', ' '], ['yes', 'G1', 'G2', '--words', 'y'],
    ['yes', 'G1', '--words', 'y', '--tier', 'deep'], ['ask', 'closure', '--announce'], ['ask', 'arbitration', '--announce']]) {
    assert.equal((await gate(...args)).code, 2, args.join(' '));
  }
});

test('the yes to an announced need counts only after a text that gave its name', async (t) => {
  const made = written(t);
  ask(made.registry, MAIN, 'go', undefined, { need: 'Tidy.', kind: 'framing READ-CI', announce: true });
  made.say('G1, a framing: Tidy.');
  made.type('yes');
  await assert.rejects(made.yes('G1', 'yes'), says('not-shown',
    'typed before your text with "G1", "Tidy.", "READ-CI" (' + ORDER + '), so without having read it: ask the question'));
  made.say('G1, the framing READ-CI: Tidy.');
  await pause(5);
  made.type('yes to it');
  assert.match(await made.yes('G1', 'yes to it'), /^G1: go given to this need\.\n/);
});

test('a yes is refused unless the human typed it, after a text that gave the number, the plan and the level asked', async (t) => {
  const made = written(t, TWO_PLANS);
  const { announce, say, type, rows } = made;
  announce('p.md', { tier: 'deep' });
  const no = async (code, words = 'yes', name = 'G1') => {
    const before = rows();
    await assert.rejects(made.yes(name, words), refused(code));
    assert.deepEqual(rows(), before);
  };
  await no('not-said');
  type('yes', { origin: { kind: 'task-notification' } });
  await no('not-said');
  type('yes');
  say('G1 hello, deep');
  await no('not-shown'); // typed before the text
  await no('not-said', 'yes please');
});

test('the text of the announcement holds the level asked, or the yes is refused', async (t) => {
  const made = written(t);
  const { announce, say, type } = made;
  announce('p.md', { tier: 'deep', effort: 'high' });
  say('G1 hello, deep. "Yes" starts it.');
  type('yes');
  await assert.rejects(made.yes('G1', 'yes'), says('not-shown', 'typed before your text with "G1", "hello", \
"deep", "high" (' + ORDER + '), so without having read it: ask the question'));
  say('G1 hello, deep, effort high.');
  type('yes');
  assert.match(await made.yes('G1', 'yes'), /tier deep \(.*\), effort high, instead of /);
});

test('only an announced go of this session is given by its number, and only once', async (t) => {
  const made = written(t);
  const { announce, say, type, fixture, registry, repo } = made;
  ask(registry, MAIN, 'go', 'p.md'); // G1, a question
  need(registry, MAIN); // G2
  say('G1 G2 G9 hello Tidy the docs.');
  type('yes');
  await assert.rejects(made.yes('G1', 'yes'), refused('unknown-gate'));
  await assert.rejects(made.yes('G9', 'yes'), says('unknown-gate', 'G9 is not a go or a closure that this session has announced'));
  announce(); // G3
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S9', 'X', ?, 'run', 'active', 1)", repo);
  fixture("UPDATE gate SET session = 'S9' WHERE id = 3");
  await assert.rejects(made.yes('G3', 'yes'), refused('unknown-gate'));
  await assert.rejects(made.yes('G3', 'yes', as('S9')), refused('not-orchestrator'));
});

test('a message that holds a secret gives nothing', async (t) => {
  const made = written(t);
  made.announce();
  made.say('G1 hello');
  made.type(`yes\nghp_${'a'.repeat(36)}`);
  await assert.rejects(made.yes('G1', 'yes'), refused('secret'));
  await assert.rejects(made.yes('hello', 'yes'), refused('not-named'));
  made.type(`go for hello\nghp_${'a'.repeat(36)}`);
  await assert.rejects(made.yes('hello', 'go for hello'), refused('secret'));
  assert.deepEqual(made.gates(), ['1 asked 0 ']);
});

test('an announcement and a question never share a number, nor two levels; said again unchanged, it is the same', async (t) => {
  const made = written(t);
  const { announce, gates, gate, registry, commit, fixture } = made;
  const question = () => ask(registry, MAIN, 'go', 'p.md').questions[0].header;
  const header = (more) => announce('p.md', more).split(' ')[0];
  assert.deepEqual([header(), header()], ['G1', 'G1']);
  assert.equal(gate(1).asks, 0, 'announced again, it is still not a question');
  assert.deepEqual([question(), header(), header({ tier: 'deep' }), header({ tier: 'deep' }), header({ effort: 'high' })],
    ['G2', 'G3', 'G4', 'G4', 'G5']);
  assert.deepEqual(gates().map((row) => row.split(' ')[1]), ['lapsed', 'lapsed', 'lapsed', 'lapsed', 'asked']);
  assert.equal(made.notices().length, 0, 'lapsed without a notice');
  commit({ 'p.md': plan('Say goodbye.') });
  assert.equal(header({ effort: 'high' }), 'G6');
  // A question answered and not judged yet keeps its gate.
  const asked = ask(registry, MAIN, 'go', 'p.md');
  receive(registry, MAIN, reply(asked, 0));
  assert.throws(() => announce(), refused('answered'));
  assert.equal(gate(7).state, 'asked');
});

test('a plan that has changed since its announcement is refused, and the other one of the same yes is given', async (t) => {
  const made = written(t, TWO_PLANS);
  made.announce();
  made.announce('q.md');
  made.say('G1 hello, G2 more');
  made.type('yes to both');
  made.commit({ 'p.md': plan('Say goodbye.') });
  await assert.rejects(made.yes('G1', 'yes to both'), refused('revision-changed'));
  assert.match(await made.yes('G2', 'yes to both'), /^G2: go given to plan more\./);
  assert.deepEqual(made.gates(), ['1 asked 0 ', '2 decided 0 go']);
});

test('two plans of one name are announced under two numbers, each said by its full name; a need, word for word', async (t) => {
  const two = several(t);
  const made = talking(two);
  made.announce('repo:p.md');
  made.announce('web:p.md');
  made.say('G1 hello and G2 hello');
  made.type('yes');
  await assert.rejects(made.yes('G1', 'yes'), refused('not-shown'));
  made.say('G1 repo:hello and G2 web:hello');
  made.type('yes to both');
  await made.yes('G1', 'yes to both');
  await made.yes('G2', 'yes to both');
  assert.deepEqual(two.states(), { repo: 'queued', web: 'queued' });
  const asked = { need: 'Tidy the docs.', kind: 'talk', announce: true, effort: 'high', repo: 'web' };
  const need3 = () => ask(made.registry, MAIN, 'go', undefined, asked);
  assert.match(need3(), /^G3 is announced: .*\n.* a talk in web for this need\?/);
  assert.match(need3(), /^G3 /);
  made.say('G3, a talk with effort high: tidy the guide.');
  made.type('yes');
  await assert.rejects(made.yes('G3', 'yes'), says('not-shown', 'typed before your text with "G3", \
"Tidy the docs.", "high" (' + ORDER + '), so without having read it: ask the question'));
  made.say('G3, a talk with effort high:\nTidy the\ndocs.');
  made.type('yes');
  assert.match(await made.yes('G3', 'yes'),
    /^G3: go given to this need\.\nThe session: .*effort high\.\nTidy the docs\.\nNext: run jorch launch --gate 3$/);
});

test('a withdrawal, a plan done and a new orchestrator leave an announcement nothing to give; a ceiling leaves it', async (t) => {
  const made = written(t, TWO_PLANS);
  const { announce, say, type, registry, gates, gate, fixture } = made;
  const over = async (id) => assert.rejects(made.yes(`G${id}`, 'yes'), refused('gate-over'));
  announce();
  registry.write(HUMAN, 'observed', (tx) => void withdrawGo(tx, { ...tx.get('SELECT * FROM plan') }, 'the ceiling', 0));
  assert.equal(gate(1).state, 'asked', 'a ceiling of attempts takes nothing back');
  say('G1 hello');
  type('yes');
  withdraw(registry, HUMAN, 'hello');
  await over(1);
  assert.match(made.notices(" WHERE kind = 'gate-lapsed'")[0].text, /G1 \(go\) has lapsed: the human has withdrawn/);
  ask(registry, MAIN, 'go', undefined, { need: 'Tidy.', kind: 'talk', announce: true });
  withdraw(registry, HUMAN, 'G2');
  await over(2);
  announce('q.md');
  fixture("UPDATE plan SET state = 'done' WHERE name = 'more'");
  await over(3);
  announce();
  fixture("UPDATE lease SET state = 'relieved'");
  await assert.rejects(made.yes('G4', 'yes'), refused('not-orchestrator'));
  relieve(made);
  await assert.rejects(made.yes('G4', 'yes', MAIN2), refused('unknown-gate'), 'announced by the one before');
});

test('a yes under an instruction that blocks launches gives the go, and says what holds it', async (t) => {
  const made = written(t);
  made.announce();
  made.say('G1 hello');
  made.type('A summary of what was said.', { isCompactSummary: true }); // a compaction takes nothing from the file
  made.type('yes');
  made.fixture(`INSERT INTO instruction (words, scope, targets, blocks, gate, session, state, at)
    VALUES ('nothing starts', 'all', '[]', 'launch', 1, 'S1', 'active', 1)`);
  const held = /\nNext: nothing to launch yet: instruction I1 .*"nothing starts".*jorch tells when that changes$/;
  assert.match(await made.yes('G1', 'yes'), held);
  assert.equal(made.plan().state, 'queued');
});

const PASTED = (text) => `<pasted_content id="82bf">\n${text}\n</pasted_content id="82bf">`;
const MAYBE = (word) => says('maybe-no', `their message holds "${word}", which may be a refusal: show the question`);
const NOT_SAID = says('not-said', 'no message that the human has typed in this session holds these words, whole: quote what they typed \
themselves, not what they pasted or quoted');

test('the three cases of the audit give no go: a no, a no cut out of the words, and either in a pasted text', async (t) => {
  for (const [message, words, refusal] of [
    ['No, do not start hello', 'start hello', MAYBE('No')],
    ['I do not give you the go for hello', 'give you the go for hello', MAYBE('not')],
    [`See:\n${PASTED('No, do not start hello')}`, 'start hello', NOT_SAID],
    [`See:\n${PASTED('I do not give you the go for hello')}`, 'give you the go for hello', NOT_SAID],
  ]) {
    for (const name of ['G1', 'hello']) {
      const made = written(t);
      made.announce();
      made.say('G1 hello');
      made.type(message);
      const before = made.rows();
      await assert.rejects(made.yes(name, words), refusal);
      assert.deepEqual(made.rows(), before);
    }
  }
});

test('words typed beside a pasted text give the go, which keeps the whole message', async (t) => {
  const made = written(t);
  made.announce();
  made.say('G1 hello');
  const message = `yes, go\n${PASTED('No, do not start hello')}\n> not now`;
  made.type(message);
  await assert.rejects(made.yes('G1', 'yes, go No'), NOT_SAID);
  assert.match(await made.yes('G1', 'yes, go'), /^G1: go given to plan hello\./);
  assert.partialDeepStrictEqual(made.gate(1), { answer: 'yes, go', entry: message });
});

// ---- A go by name ----

test('a plan that the human names has its go, never announced: a row without a question, at the level of the plan', async (t) => {
  const made = written(t, TWO_PLANS);
  const { gate, gates, plan: row, registry, revision, type, announce } = made;
  announce(); // G1, which lapses
  const words = 'I give you the go for Hello and more.';
  const at = type(words);
  assert.equal(await made.yes('hello', words), `G2: go given to plan hello.${LEVEL}\nNext: run jorch launch hello`);
  assert.match(await made.yes('more', words), /^G3: go given to plan more\.\nWrites the work: implement, /);
  assert.deepEqual(gates(), ['1 lapsed 0 ', '2 decided 0 go', '3 decided 0 go']);
  assert.partialDeepStrictEqual(gate(2), { question: '', source: 'free', entry: words, answer: words,
    decided_at: at, tool_use: null, revision: revision(), target: 'hello', session: 'S1' });
  assert.equal(row().state, 'queued');
  const list = (await made.jorch(['gate', 'list'])).stdout;
  assert.match(list, /^G2 go decided, source free, S1, about "hello" at .*\n {2}answer: "I give you/m);
  // The same message gives no second go of one plan; a later one does.
  await assert.rejects(made.yes('hello', words), refused('gate-over'));
  assert.match(await made.go('hello'), /^G4: go given/);
});

test('with two repositories, the name says which one, or the orchestrator asks', async (t) => {
  const two = several(t);
  backdate(two.web.repo);
  const made = talking(two);
  made.type('go for hello, then web:hello');
  await assert.rejects(made.yes('hello', 'go for hello'), says('ambiguous-plan',
    'hello is the id of several plans: repo:p.md, web:p.md'));
  assert.match(await made.yes('web:hello', 'web:hello'), /^G1: go given to plan web:hello\./);
  assert.deepEqual(two.states(), { web: 'queued' });
  // One that cannot be read may have the name too.
  two.web.git('branch', '-m', 'dev', 'gone');
  await assert.rejects(made.go('hello'), refused('no-trunk'));
  assert.match(await made.go('repo:hello'), /^G2: go given to plan repo:hello\./);
});

test('a go by name is refused, and leaves nothing, unless the words hold the name of one plan', async (t) => {
  const quoted = `An example:\n\n\`\`\`\n${plan('Say hello.', 'quoted')}\`\`\`\n`;
  const draft = plan().replace('status: ready', 'status: draft').replace('id: hello', 'id: twice');
  const made = written(t, { 'docs/format.md': quoted, 'a.md': draft, 'b.md': plan('Again.', 'twice') });
  made.type('go for hello-2, quoted, twice and nothing');
  const before = made.rows();
  const no = async (name, code, words = 'go for hello-2, quoted, twice and nothing') => {
    await assert.rejects(made.yes(name, words), refused(code), name);
    assert.deepEqual(made.rows(), before);
  };
  await no('hello', 'not-named'); // inside another name
  await no('more', 'not-named');
  await no('quoted', 'no-plan');
  await no('nothing', 'no-plan');
  await no('.*', 'not-named');
  await no('twice', 'ambiguous-plan');
  await no('hello-2', 'no-plan');
  await assert.rejects(made.yes('hello', 'go hello'), refused('not-said'));
  assert.deepEqual(made.rows(), before);
});

test('a go by name needs the version that the trunk had when it was typed, by a log that goes that far', async (t) => {
  const made = written(t);
  const { commit, type, repo, gates } = made;
  const no = (words, name = 'hello') => assert.rejects(made.yes(name, words), refused('revision-changed'));
  type('go for hello and new');
  commit({ 'p.md': plan('Say goodbye.'), 'n.md': plan('New.', 'new') });
  await no('go for hello and new');
  await no('go for hello and new', 'new'); // not on the trunk yet
  // A log that begins after the message, its first entry having the file already; then none at all.
  commit({ 'other.md': 'x' });
  await pause(1100);
  made.type('go now for hello');
  commit({ 'other.md': 'y' });
  const last = readFileSync(logOf(repo), 'utf8').trim().split('\n').at(-1);
  writeFileSync(logOf(repo), `${last.replace(/> \d+ /, `> ${Math.floor(Date.now() / 1000) + 60} `)}\n`);
  await no('go now for hello');
  rmSync(logOf(repo));
  await no('go now for hello');
  assert.deepEqual(gates(), []);
});

test('a go by name is refused after a later answer, question, withdrawal or lapse; a new message counts', async (t) => {
  const made = written(t);
  const { registry, type, fixture, commit, gates } = made;
  let count = 0;
  const later = async (act) => {
    const words = `go for hello, message ${++count}`;
    await pause(5);
    type(words);
    await pause(5);
    await act();
    fixture('UPDATE notice SET since = NULL'); // as while a turn runs: its delays start at its end
    const before = made.rows();
    await assert.rejects(made.yes('hello', words), refused('not-last'), `${count}`);
    assert.deepEqual(made.rows(), before);
  };
  const asked = () => ask(registry, MAIN, 'go', 'p.md');
  await later(() => asked()); // a question
  assert.match(await made.go('hello'), /: go given to plan hello\./);
  await later(() => answer(registry, MAIN, reply(asked(), 1))); // "Not now"
  await made.go('hello');
  await later(() => withdraw(registry, HUMAN, 'hello'));
  await later(() => assert.throws(() => withdraw(registry, HUMAN, 'hello'), refused('no-go'))); // nothing to withdraw
  await later(() => {
    const question = asked();
    commit({ 'p.md': plan('Say hi.') });
    assert.throws(() => answer(registry, MAIN, reply(question, 0)), refused('revision-changed'));
    fixture("UPDATE gate SET asked_at = 1 WHERE state = 'lapsed'"); // only its lapse is told since
    commit({ 'p.md': plan() });
    backdate(made.repo);
  });
  await made.go('hello');
  assert.equal(gates().at(-1).split(' ')[1], 'decided');
});

test('an answer given after the message is the last word, and one message gives one go', async (t) => {
  const made = written(t);
  const { registry, fixture, type } = made;
  const question = ask(registry, MAIN, 'go', 'p.md');
  await pause(5);
  type('go for hello');
  await pause(5);
  answer(registry, MAIN, reply(question, 1)); // "Not now", to a question older than the message
  await assert.rejects(made.yes('hello', 'go for hello'), refused('not-last'));
  await made.go('hello', 'once more, hello');
  fixture("UPDATE plan SET state = 'no go'"); // a go that is over, and that no notice tells
  await assert.rejects(made.yes('hello', 'once more, hello'), refused('not-last'));
});

test('a question of this go asked twice, or answered with free words, holds back every message while it is open', async (t) => {
  for (const what of ['twice', 'note']) {
    const made = written(t);
    const { registry, fixture, gates } = made;
    const question = ask(registry, MAIN, 'go', 'p.md');
    if (what === 'twice') ask(registry, MAIN, 'go', 'p.md');
    else answer(registry, MAIN, reply(question, 'not before tomorrow'));
    fixture('UPDATE gate SET asked_at = 1');
    await assert.rejects(made.go('hello'), refused('not-last'), what);
    fixture('UPDATE gate SET asks = 1, note = NULL');
    // Answered before the message and not judged yet: that answer is read first.
    const again = ask(registry, MAIN, 'go', 'p.md');
    receive(registry, MAIN, reply(again, 0));
    fixture('UPDATE gate SET decided_at = 1, asked_at = 1, asks = 1');
    await assert.rejects(made.go('hello'), refused('answered'), what);
    fixture('UPDATE gate SET answer = NULL, tool_use = NULL, decided_at = NULL');
    await made.go('hello'); // asked once, long ago: the message is the last word, and the question lapses
    assert.deepEqual(gates(), ['1 lapsed 1 ', '2 decided 0 go']);
  }
});

test('a go by name is refused when a go of the plan, open or in force, has a level of its own', async (t) => {
  const made = written(t);
  const { registry, announce } = made;
  announce('p.md', { tier: 'deep' });
  await assert.rejects(made.go('hello'), refused('not-last'));
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md', { effort: 'high' }), 0));
  await pause(5);
  await assert.rejects(made.go('hello'), says('not-last', 'this go was asked, answered or withdrawn since that message, or has \
a level of its own: ask the question'));
  withdraw(registry, HUMAN, 'hello');
  await pause(5);
  assert.match(await made.go('hello'), /: go given to plan hello\./);
  made.fixture("UPDATE plan SET state = 'done'");
  await assert.rejects(made.go('hello'), refused('plan-over'));
});

test('a go taken back before it was given is recorded, though there is nothing to withdraw', async (t) => {
  const made = written(t, { 'a.md': plan('A.', 'twice'), 'b.md': plan('B.', 'twice') });
  const { registry, notices, repo } = made;
  const words = 'go for hello and twice';
  made.type(words);
  await pause(5);
  assert.throws(() => withdraw(registry, HUMAN, 'hello'), says('unknown-plan', 'no go was ever asked for hello'));
  assert.partialDeepStrictEqual(notices(), [{ recipient: 'S0', kind: 'go-withdrawn', object: `hello in ${repo}` }]);
  assert.match(notices()[0].text, /withdrawn the go of plan hello, not given yet\nNext: give it no go on what they wrote/);
  await assert.rejects(made.yes('hello', words), refused('not-last'));
  assert.throws(() => withdraw(registry, HUMAN, 'Twice'), says('unknown-plan', 'no go was ever asked for Twice'));
  assert.deepEqual(notices().map(({ object }) => object), [`hello in ${repo}`, `twice in ${repo}`, `twice in ${repo}`]);
  assert.throws(() => withdraw(registry, HUMAN, 'fig'), says('unknown-plan', 'no go was ever asked for fig. Nothing is recorded'));
  assert.equal(notices().length, 3);
});

test('a name alone takes back the go that was given, and what was written for a plan of this name elsewhere', async (t) => {
  for (const given of [true, false]) {
    const two = several(t);
    backdate(two.web.repo);
    const made = talking(two);
    if (given) await made.go('repo:hello');
    else made.asked('repo:p.md');
    made.type('Je donne le go pour web:hello.');
    await pause(5);
    if (given) withdraw(made.registry, HUMAN, 'hello');
    else assert.throws(() => withdraw(made.registry, HUMAN, 'hello'), refused('no-go'));
    assert.deepEqual(two.states(), { repo: 'no go' });
    await assert.rejects(made.yes('web:hello', 'web:hello'), refused('not-last'), `${given}`);
  }
});

test('a withdrawal takes back the go of the very name that is typed, whatever the trunks hold since', async (t) => {
  const made = written(t, { 'q.md': plan('Say more.', 'hello2') });
  const { registry, commit, plan: row } = made;
  await made.go('hello');
  // Its id has other capitals now, another file has the same one, and the search finds both.
  commit({ 'p.md': plan('Say hello.', 'Hello'), 'archive/p.md': plan('Say hello.', 'hello') });
  assert.equal(row().state, 'queued');
  withdraw(registry, HUMAN, 'hello');
  assert.equal(row().state, 'no go');
  // Two plans whose names differ by a capital: the go of one is taken back, and the yes to the announcement of the other with it.
  const near = written(t);
  await near.go('hello');
  near.commit({ 'a.md': plan('Say hello again.', 'Hello') });
  const [id] = near.announce('a.md').split(' ');
  near.say(`${id} Hello`);
  await pause(5);
  near.type('yes');
  await pause(5);
  withdraw(near.registry, HUMAN, 'hello');
  assert.deepEqual(near.gates(), ['1 decided 0 go', '2 lapsed 0 ']);
  assert.deepEqual(near.registry.all('SELECT state FROM plan').map(({ state }) => state), ['no go', 'no go']);
  // A third way to write it is neither of the two.
  answer(near.registry, MAIN, reply(ask(near.registry, MAIN, 'go', 'a.md'), 0));
  const rows = near.rows();
  assert.throws(() => withdraw(near.registry, HUMAN, 'HELLO'), refused('ambiguous-plan'));
  assert.deepEqual(near.rows(), rows);
  // Gone from the trunk, while another repository has the name.
  const two = several(t);
  backdate(two.web.repo);
  const other = talking(two);
  await other.go('repo:hello');
  two.git('checkout', '-q', 'dev');
  two.git('rm', '-q', 'p.md');
  two.git('commit', '-qm', 'gone');
  two.git('checkout', '-q', 'main');
  other.type('go for hello');
  await pause(5);
  withdraw(other.registry, HUMAN, 'hello');
  assert.deepEqual(two.states(), { repo: 'no go' });
  await assert.rejects(other.yes('hello', 'go for hello'), refused('not-last'));
});

test('a plan that jorch knows is taken back by its path, in other capitals, and when a trunk cannot be read', async (t) => {
  const made = written(t);
  const { registry, announce, plan: row } = made;
  const refusedYes = async (name = 'hello', words = 'go for hello') => {
    await assert.rejects(made.yes(name, words), refused('not-last'));
  };
  const before = async (words = 'go for hello') => {
    await pause(5);
    made.type(words);
    await pause(5);
  };
  await made.go('hello');
  withdraw(registry, HUMAN, 'Hello');
  assert.equal(row().state, 'no go');
  await before();
  assert.throws(() => withdraw(registry, HUMAN, 'p.md'), says('no-go', 'plan hello has no go: it is no go'));
  await refusedYes();
  const [id] = announce().split(' ');
  made.say(`${id} hello`);
  await before('yes');
  withdraw(registry, HUMAN, 'Hello');
  await assert.rejects(made.yes(id, 'yes'), refused('gate-over'));
  const two = several(t);
  const other = talking(two);
  other.asked('repo:p.md');
  other.type('go for repo:hello');
  await pause(5);
  two.web.git('branch', '-m', 'dev', 'gone');
  assert.throws(() => withdraw(other.registry, HUMAN, 'HELLO'), refused('no-go')); // known, though no trunk was read
  assert.throws(() => withdraw(other.registry, HUMAN, 'hello'), (error) => error.code === 'no-go'
    && /: it is no go\. No other plan of this name was looked for: there is no branch dev in /.test(error.message));
  await assert.rejects(other.yes('repo:hello', 'go for repo:hello'), refused('not-last'));
});

test('a question asked twice or with free words still counts once an announcement has lapsed it, for this version', async (t) => {
  for (const what of ['twice', 'note']) {
    const made = written(t);
    const { registry, fixture, commit, announce } = made;
    const question = ask(registry, MAIN, 'go', 'p.md');
    if (what === 'twice') ask(registry, MAIN, 'go', 'p.md');
    else answer(registry, MAIN, reply(question, 'pas avant demain'));
    fixture('UPDATE gate SET asked_at = 1');
    announce();
    await assert.rejects(made.go('hello'), refused('not-last'), what);
    commit({ 'p.md': plan('Say goodbye.') });
    backdate(made.repo);
    assert.match(await made.go('hello'), /: go given to plan hello\./, what);
  }
});

test('once a go was decided after it, a question asked twice holds back no new message', async (t) => {
  const made = written(t);
  ask(made.registry, MAIN, 'go', 'p.md');
  ask(made.registry, MAIN, 'go', 'p.md');
  made.announce();
  made.say('G2 hello');
  await pause(5);
  made.type('yes');
  await made.yes('G2', 'yes');
  await pause(5);
  withdraw(made.registry, HUMAN, 'hello');
  assert.match(await made.go('hello'), /^G3: go given to plan hello\./);
});

test('a name in other capitals gives the go, also where git colours what it finds', async (t) => {
  const made = written(t, { 'q.md': plan('Say more.', 'schema-6') });
  made.git('config', 'color.ui', 'always');
  assert.match(await made.go('Schema-6', 'Je te donne le go pour Schema-6.'), /^G1: go given to plan schema-6\./);
  assert.equal(made.plan().state, 'queued');
  assert.equal(withdraw(made.registry, HUMAN, 'schema-6'), undefined);
  assert.equal(made.plan().state, 'no go');
});

test('the curly quotes and unbreakable characters of a tablet are found by the plain ones, and the reverse', async (t) => {
  const made = written(t, { 'q.md': plan('Say more.', 'schema-6') });
  const typed = 'C’est d’accord, go pour « schema‑6 » et “cache”';
  const plain = 'C\'est d\'accord, go pour " schema-6 " et "cache"';
  made.type(typed);
  assert.match(await made.yes('schema-6', plain), /^G1: go given/);
  assert.equal(made.gate().entry, typed);
  await pause(5);
  made.type(plain);
  assert.match(await made.yes('schema-6', typed), /^G2: go given/);
});

test('the same yes by name run twice says that the go is given, as long as it is in force', async (t) => {
  const made = written(t);
  const words = 'OK pour `hello`';
  await made.go('hello', words);
  await assert.rejects(made.yes('hello', words), says('gate-over',
    'G1 is already decided: the go is given, jorch launch hello unless it runs'));
  withdraw(made.registry, HUMAN, 'hello');
  await assert.rejects(made.yes('hello', words), refused('not-last'));
});

test('a withdrawal of a plan that is over records nothing', (t) => {
  const made = written(t);
  made.announce();
  for (const state of ['done', 'abandoned']) {
    made.fixture('UPDATE plan SET state = ?', state);
    made.fixture("UPDATE gate SET state = 'lapsed'");
    assert.throws(() => withdraw(made.registry, HUMAN, 'hello'), refused('no-go'), state);
    assert.deepEqual(made.notices(), [], state);
  }
});

test('a search of the trunks that fails is told, and holds back no withdrawal of a go already given', (t) => {
  const made = written(t);
  made.git('config', 'grep.threads', '-1');
  assert.throws(() => withdraw(made.registry, HUMAN, 'hello'),
    (error) => error.code === 'unknown-plan' && /Nothing is recorded: git grep .* failed/.test(error.message));
  answer(made.registry, MAIN, reply(ask(made.registry, MAIN, 'go', 'p.md'), 0));
  assert.equal(made.plan().state, 'queued');
  withdraw(made.registry, HUMAN, 'hello');
  assert.equal(made.plan().state, 'no go');
});

test('a withdrawn go is to be announced again, not asked', (t) => {
  const made = written(t);
  made.launch();
  withdraw(made.registry, HUMAN, 'hello');
  assert.match(made.notices(" WHERE kind = 'go-withdrawn'")[0].text, /\(jorch gate ask go <plan file> --announce\)/);
});

// ---- Whether what the scanner has found is a secret ----

const findings = (commit, ...lines) => lines.map((line) => `${commit}:src/a b.txt:some-rule:${line}`);
const SECRET = { type: 'arbitration', subject: 'secret', plan: null, revision: null };

test('the question about a secret is worded by jorch, names each finding, and is asked by a run, a framing or the orchestrator', async (t) => {
  const { registry, repo, launch, fixture, git, jorch } = setUp(t);
  launch();
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'IDEA', ?, 'framing', 'active', 1)", repo);
  const [one, two] = findings(git('rev-parse', 'dev'), 1, 2);
  for (const [address, id] of [['S2', 2], ['S3', 3], ['S1', 4]]) {
    const env = { JORCH_SESSION: address, JORCH_ATTEMPT: '1' };
    const { code, stdout, stderr } = await jorch(['gate', 'ask', 'secret', two, one, ...(address === 'S1' ? ['--repo', 'repo'] : [])], { env });
    assert.equal(code, 0, stderr);
    assert.deepEqual(JSON.parse(stdout), {
      questions: [{
        question: `Is this a secret? The scanner names it by its commit, file, rule and line:\n  > ${one}\n  > ${two}`,
        header: `G${id}`,
        options: [
          { label: 'It is a secret (Recommended)', description: 'Nothing is freed: it has to be taken out of the commits before they go further.' },
          { label: 'It is none', description: 'These findings, and no other, are let through in this repository from now on.' },
        ],
        multiSelect: false,
      }],
    });
    const row = registry.get('SELECT * FROM gate WHERE id = ?', id);
    assert.partialDeepStrictEqual(row, { ...SECRET, session: address, repo, state: 'asked', target: `${one}\n${two}` });
  }
  assert.equal(ask(registry, RUN, 'arbitration', undefined, { findings: [one, two] }).questions[0].header, 'G2', 'asked again, the same');
  assert.deepEqual(freedIn(registry, repo), []);
  const absent = one.replace(/^\w+/, 'f'.repeat(40));
  for (const bad of ['', 'x', one.slice(0, -1), one.slice(41), absent, `${one}\n${two}`, `dev${one.slice(40)}`]) {
    assert.throws(() => ask(registry, RUN, 'arbitration', undefined, { findings: [one, bad] }), refused('bad-finding'), bad);
  }
  assert.throws(() => ask(registry, HUMAN, 'arbitration', undefined, { findings: [one] }), refused('no-session'));
  for (const args of [[], ['--repo', 'repo'], [one, '--file', 'x'], [one, '--announce'], [one, '--again', 'x']]) {
    assert.equal((await jorch(['gate', 'ask', 'secret', ...args])).code, 2, args.join(' '));
  }
});

test('"It is none" frees these findings in this repository, whoever asks after; "It is a secret" frees nothing; the session that asked is told', (t) => {
  const { registry, repo, launch, gate, git, notices, fixture } = setUp(t);
  launch();
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  const [one, two, three] = findings(git('rev-parse', 'dev'), 1, 2, 3);
  const say = (actor, choice, ...list) => {
    fixture('DELETE FROM notice');
    const asked = ask(registry, actor, 'arbitration', undefined, { findings: list, repo: 'repo' });
    assert.match(asked.questions[0].question, /^Is this a secret, in repo\? /);
    answer(registry, actor, { ...reply(asked, choice), tool_use_id: undefined });
    return registry.get('SELECT * FROM gate ORDER BY id DESC');
  };
  assert.partialDeepStrictEqual(say(RUN, 0, one), { ...SECRET, state: 'decided', decision: null });
  assert.partialDeepStrictEqual(notices(), [{ recipient: 'S2', kind: 'gate-decided', object: 'G2' }]);
  assert.match(notices()[0].text, /"It is a secret \(Recommended\)"\nNext: nothing is let through: rewrite the branch /);
  assert.deepEqual(freedIn(registry, repo), []);

  assert.partialDeepStrictEqual(say(RUN, 1, one, two), { ...SECRET, id: 3, state: 'decided', decision: 'free', executed: 1 });
  assert.equal(notices().length, 1);
  assert.equal(notices()[0].recipient, 'S2');
  assert.match(notices()[0].text, /"It is none"\nNext: these findings are let through: run again what they stopped \(jorch integrate\)$/);
  assert.deepEqual([freedIn(registry, repo), freedIn(registry, '/web')], [[one, two], []]);
  // The orchestrator asks it for a push, and merges nothing.
  say(MAIN, 0, three);
  assert.match(notices()[0].text, /"It is a secret \(Recommended\)"\nNext: nothing is let through: the human takes it off the trunk$/);
  say(MAIN, 1, three);
  assert.equal(notices()[0].recipient, 'S1');
  assert.match(notices()[0].text, /"It is none"\nNext: these findings are let through: run again what they stopped \(jorch push repo\)$/);
  assert.deepEqual(freedIn(registry, repo), [one, two, three]);
  // The last answer about a finding counts: the human can take one back.
  say(MAIN, 0, two);
  assert.deepEqual(freedIn(registry, repo), [one, three]);
  assert.equal(gate(3).decision, 'free', 'the log says what they had answered');
});

test('an answer about a secret decides nothing on a run that failed twice, and is told as no abandon', (t) => {
  const { registry, launch, fixture, git, notices } = setUp(t);
  launch();
  fixture("UPDATE task SET state = 'failed', failures = 2");
  const asked = ask(registry, RUN, 'arbitration', undefined, { findings: findings(git('rev-parse', 'dev'), 1) });
  assert.doesNotMatch(asked.questions[0].question, /failed twice/);
  answer(registry, RUN, reply(asked, 1));
  assert.equal(pendingArbitration(registry, 'S2'), undefined);
  assert.ok(!notices().some(({ recipient, text }) => recipient === 'S0' || /abandon/.test(text)));
  for (const act of ['abandon', 'withdraw']) assert.throws(() => registry.write(MAIN, act, () => {}, { gate: 2 }), refused('human-only'));
  // The other question can still be asked, and its answer is still the one to carry out.
  answer(registry, RUN, { ...reply(ask(registry, RUN, 'arbitration'), 1), tool_use_id: undefined });
  assert.equal(pendingArbitration(registry, 'S2').decision, 'abandon');
  assert.match(notices().at(-1).text, /jorch abandon S2$/);
});

test('nothing but that answer frees a finding: neither a choice on the subject `secret`, nor a yes in writing, nor words, nor a hook', async (t) => {
  const made = written(t);
  const { registry, repo, root, git } = made;
  const free = () => freedIn(registry, repo);
  made.announce(); // the plan is known
  const own = choice(root, { subject: 'secret', options: [{ label: 'It is a secret', description: 'x' }, { label: 'It is none', description: 'x' }] });
  answer(registry, MAIN, { ...reply(ask(registry, MAIN, 'arbitration', own), 1), tool_use_id: undefined });
  assert.partialDeepStrictEqual(registry.get('SELECT * FROM gate ORDER BY id DESC'), { subject: 'secret', state: 'decided', decision: null });
  assert.match(registry.get('SELECT * FROM notice ORDER BY id DESC').text, /Next: nothing to do$/, 'told as any choice');
  assert.deepEqual(free(), []);

  const [one] = findings(git('rev-parse', 'dev'), 1);
  const asked = ask(registry, MAIN, 'arbitration', undefined, { findings: [one] });
  const { header } = asked.questions[0];
  made.say(`${header} ${one} It is none`);
  made.type(`yes, ${header}: It is none`);
  await assert.rejects(made.yes(header, 'It is none'), refused('unknown-gate'));
  answer(registry, MAIN, { ...reply(asked, 'yes, it is none'), tool_use_id: undefined }); // words, in the dialog
  assert.deepEqual(free(), []);
  answer(registry, MAIN, { ...reply(asked, 1), tool_use_id: undefined }, 'hook');
  assert.deepEqual(free(), []);
  answer(registry, MAIN, { ...reply(asked, 1), tool_use_id: undefined });
  assert.deepEqual(free(), [one]);
});

test('the question of an acceptance names what changes what the scanner excuses, or says that git cannot tell the files', async (t) => {
  const { path, jorch, check, trial, root, registry } = accepting(t);
  writeFileSync(join(path, '.gitleaksignore'), '# none\n');
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'excuse']);
  const head = check(commitOf(path, 'HEAD'));
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
  const question = async (more = {}) => {
    const { code, stdout, stderr } = await jorch(['gate', 'ask', 'acceptance', '--file', trial], { env: { ...env, ...more } });
    assert.equal(code, 0, stderr);
    return JSON.parse(stdout).questions[0].question;
  };
  const expected = (lines) => `Accept the work of plan hello, commit ${head.slice(0, 12)} of S2? Nothing is merged yet.${lines}

${readFileSync(trial, 'utf8').trimEnd()}`;
  assert.equal(await question(), expected(`
Outside the scope of the plan, in the commits of the branch: .gitleaksignore.
Changes what the scanner excuses, in the commits of the branch: .gitleaksignore.`));
  // Only the reading of the files of each commit fails.
  assert.equal(await question(gitBehind(t, 'case "$*" in *--no-show-signature*) exit 1;; esac')),
    expected('\nFiles changed in the commits of the branch: unknown.'));
});
