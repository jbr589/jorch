// How a go or a yes is taken back, and what lapses with it.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import {
  FAR, HUMAN, HUMAN_SAID, MAIN, MAIN2, RUN, TWO_PLANS, accepting, ahead, backdate, beside, conversation, need, plan, refused, relieve,
  reply, says, setUp, several, talking, written,
} from './helpers/gates.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { aheadOf } from '../src/gates.mjs';
import { withdraw, withdrawGo } from '../src/gates-withdraw.mjs';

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

test('a second go on the same revision is accepted after a withdrawal', (t) => {
  const { registry, gate, plan: row } = setUp(t);
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  withdraw(registry, HUMAN, 'hello');
  answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
  assert.partialDeepStrictEqual(gate(2), { state: 'decided', decision: 'go' });
  assert.equal(row().state, 'queued');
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
