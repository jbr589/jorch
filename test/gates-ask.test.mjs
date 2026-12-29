// How a gate is asked, asked again, or can no longer be.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import {
  HUMAN, MAIN, ORDER, RUN, as, choice, need, plan, refused, relieve, reply, says, setUp, several, talking, written,
} from './helpers/gates.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_DELAY, SILENCE_DELAY } from '../src/config.mjs';
import { answer as receive } from '../src/gates-answer.mjs';
import { evaluate, take } from '../src/pending.mjs';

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

test('a gate asked again is the same row: counted, with the time it was first asked', (t) => {
  const { registry, fixture } = setUp(t);
  const first = ask(registry, MAIN, 'go', 'p.md');
  fixture('UPDATE gate SET asked_at = 1');
  assert.deepEqual(ask(registry, MAIN, 'go', 'p.md'), first);
  assert.deepEqual({ ...registry.get('SELECT target, asks, asked_at FROM gate') }, { target: 'hello', asks: 2, asked_at: 1 });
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

test('the gate commands and their shapes', async (t) => {
  const { jorch } = setUp(t);
  const wrong = [
    ['ask', 'go', '--type', 'run', '--name', 'READ-CI', '--need', 'x'], ['ask', 'go', '--type', 'talk', '--name', 'READ-CI'], ['ask', 'go', 'p.md', '--need', 'x'],
    ['ask', 'arbitration', '--again', 'x'], ['ask', 'closure', '--file', 'x'], ['list', 'G1'], ['withdraw', 'G1', '--about', 'x'],
    ['ask', 'closure', '--tier', 'deep'], ['ask', 'go', '--tier', 'deep'], ['ask', 'go', 'p.md', '--tier', 'deep', '--repo', 'repo'],
    ['ask', 'go', 'p.md', '--words', 'x'], ['ask', 'acceptance', 'hello', '--file', 'x'], ['ask', 'acceptance', '--file', 'x', '--session', 'S2'],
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
