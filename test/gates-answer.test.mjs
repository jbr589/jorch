// What an answer does: chosen in the dialog, or written by the human.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { ends } from './helpers/e2e.mjs';
import {
  APPROVED, BROWSER, HOOK_SAID, HUMAN, HUMAN_SAID, MAIN, MAIN2, ORDER, ROLE, RUN, TWO_PLANS, WHERE, accepting, as, backdate, checkPayer,
  choice, conversation, logOf, need, plan, refused, relieve, reply, says, setUp, several, talking, written,
} from './helpers/gates.mjs';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { wrote } from '../src/finished.mjs';
import { pendingArbitration } from '../src/gates.mjs';
import { answer as receive } from '../src/gates-answer.mjs';
import { withdraw } from '../src/gates-withdraw.mjs';
import { evaluate } from '../src/pending.mjs';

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

test('D6: one call with the questions of two gates, words for one and an option for the other: each is settled alone', (t) => {
  for (const worded of [0, 1]) {
    const { registry, gate, commit } = setUp(t);
    commit({ 'q.md': plan('Other.', 'other') });
    const questions = ['p.md', 'q.md'].map((file) => ask(registry, MAIN, 'go', file).questions[0]);
    const payload = reply({ questions }, 0);
    payload.tool_response.answers[questions[worded].question] = 'Why now?';
    const outcomes = [{ gate: 'G1' }, { gate: 'G2' }].map((one, rank) =>
      ({ ...one, ...(rank === worded ? { note: 'Why now?' } : { answered: 'Give the go (Recommended)' }) }));
    assert.deepEqual(answer(registry, MAIN, payload), outcomes);
    assert.partialDeepStrictEqual(gate(worded + 1), { state: 'asked', note: 'Why now?', answer: null, decision: null });
    // Not a call of answers to gates alone: the conversation holds words too.
    assert.partialDeepStrictEqual(gate(2 - worded), { state: 'decided', note: null, decision: 'go', tool_use: null });
  }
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
  const text = 'G2 (acceptance, S2): "Accept it"\nNext: run jorch integrate';
  assert.deepEqual(talk.told('gate-decided').map((one) => ({ ...one })), [{ recipient: 'S2', text }]);
  assert.partialDeepStrictEqual(talk.told('gate-unproven'), [{ recipient: 'H' }]);

  // Its next question closes it. The answer is read in the conversation, by whoever runs a command: it may come late too.
  const open = () => made.registry.all("SELECT recipient, object FROM notice WHERE kind = 'gate-decided' AND handled = 0");
  const again = made.ask();
  assert.deepEqual(open(), []);
  (await talk.hook(again, 1, {}, 'toolu_3'))(HUMAN_SAID);
  assert.equal((await made.jorch(['status'])).code, 0);
  assert.deepEqual(open().map((one) => ({ ...one })), [{ recipient: 'S2', object: 'G3' }]);
  assert.match(talk.told('gate-decided').at(-1).text, /Not as it is"\nNext: have it corrected, then show it again with jorch trial and ask again$/);
});

// ---- A go in writing ----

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

test('the yes to an announced go with a writer counts only after a text that holds the programs of its box, as they are now', async (t) => {
  const estimated = plan('Say more.', 'more').replace('- role: implement', '- role: implement\n- estimate: 120 min, 12 $');
  const made = written(t, { 'q.md': estimated });
  const { say, type, yes, gate, announce } = made;
  const writer = 'acme/small#low';
  const lines = (folder) => ({ writer, programs: `Programs in the box: blender (${folder}, read only, with the NVIDIA card)` });
  const held = (folder) => `"OpenCode", "${writer}", "blender (${folder}, read only, with the NVIDIA card)": `;
  const spoken = (folder) => say(`G1 hello, by OpenCode with ${writer}${folder ? `, with blender (${folder}, read only, with the NVIDIA card)` : ''}.`);
  const tried = async (words) => {
    await pause(5);
    type(words);
    return yes('G1', words);
  };
  assert.ok(announce('p.md', lines('/snap/blender/current')).includes(held('/snap/blender/current')));
  const unread = (folder) => (error) => error.code === 'not-shown' && error.message.includes(`${held(folder).slice(0, -2)} (the number first`);
  spoken();
  await assert.rejects(tried('yes for G1'), unread('/snap/blender/current'));
  spoken('/snap/blender/current');
  // Said again after a change of the setting, it keeps its number, and the former text does not hold the new line.
  assert.ok(announce('p.md', lines('/opt/blender')).includes(held('/opt/blender')));
  await assert.rejects(tried('go for G1'), unread('/opt/blender'));
  assert.partialDeepStrictEqual(gate(), { id: 1, state: 'asked' });
  spoken('/opt/blender');
  assert.match(await tried('start G1'), /^G1: go given to plan hello\.\nWrites the work: OpenCode, [^\n]*\nPrograms in the box: blender \(\/opt\/blender, /);
  // Without programs, the text holds nothing of what follows the line of who writes.
  const without = announce('q.md', { writer });
  assert.match(without, /\nEstimate: 120 min, 12 \$\.\n/);
  assert.ok(without.includes(`which holds "G2", "more", "OpenCode", "${writer}": `), without);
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

test('a written yes to a go with a writer needs a text that held OpenCode and the model, and keeps the writer', async (t) => {
  const made = written(t);
  const { announce, say, type, gate } = made;
  announce('p.md', { writer: 'acme/small' });
  say('G1 hello. "Yes" starts it.');
  type('yes');
  await assert.rejects(made.yes('G1', 'yes'), says('not-shown', 'typed before your text with "G1", "hello", "OpenCode", "acme/small" ('
    + ORDER + '), so without having read it: ask the question'));
  say('G1 hello, written by OpenCode with acme/small.');
  type('yes');
  assert.match(await made.yes('G1', 'yes'), /\nWrites the work: OpenCode, with acme\/small\. /);
  assert.partialDeepStrictEqual(gate(1), { decision: 'go', writer: 'acme/small' });
});

test('a go by name is refused when a go of the plan, open or in force, names a writer', async (t) => {
  const made = written(t);
  const { registry, announce } = made;
  announce('p.md', { writer: 'acme/small' });
  await assert.rejects(made.go('hello'), refused('not-last'));
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md', { writer: 'acme/small' }), 0));
  await pause(5);
  await assert.rejects(made.go('hello'), refused('not-last'));
});
