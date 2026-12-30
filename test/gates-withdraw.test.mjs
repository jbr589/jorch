// How a go or a yes is taken back, and what lapses with it.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import {
  FAR, HUMAN, HUMAN_SAID, MAIN, MAIN2, RUN, TWO_PLANS, accepting, ahead, backdate, beside, choice, conversation, need, plan, refused,
  relieve, reply, says, setUp, several, talking, written,
} from './helpers/gates.mjs';
import { makeRepo } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const SESSION = (session) => ({ JORCH_SESSION: session, JORCH_ATTEMPT: '1' });
const OVER = 'it is over already and waits for no answer any more';

// Why `jorch gate withdraw` refuses the number of a question, the same to the human as to a session. Nothing is written.
async function why({ jorch, registry }, id) {
  const rows = () => ['gate', 'plan'].map((table) => registry.all(`SELECT * FROM ${table} ORDER BY id`));
  const before = rows();
  const [human, session] = await Promise.all([{}, { env: SESSION('S1') }].map((by) => jorch(['gate', 'withdraw', `G${id}`], by)));
  const reason = new RegExp(`^refused: not-withdrawable: G${id} is not withdrawn by its number: (.*)$`, 'm');
  assert.deepEqual([human.code, session.code], [3, 3], human.stderr + session.stderr);
  const [said, again] = [human, session].map(({ stderr }) => reason.exec(stderr)?.[1] ?? stderr);
  assert.equal(again, said);
  assert.deepEqual(rows(), before);
  return said;
}

// The very command that a reason gives, read as a shell reads it, with `filled` in the place of what is left to say.
async function run({ jorch }, reason, session, filled = {}) {
  const [, command] = /`(jorch [^`]+)`/.exec(reason) ?? assert.fail(reason);
  const words = execFileSync('sh', ['-c', `printf '%s\\0' ${command}`]).toString().split('\0').slice(0, -1);
  const args = words.slice(1).map((word) => Object.entries(filled).reduce((text, [from, to]) => text.replace(from, to), word));
  const result = await jorch(args, session ? { env: SESSION(session) } : {});
  assert.equal(result.code, 0, `${command}: ${result.stderr}`);
}

// The window of a session, where the human has typed these words.
function typed({ root, fixture }, session, words) {
  const path = join(root, `${session}.jsonl`);
  writeFileSync(path, '', { flag: 'a' });
  fixture("INSERT INTO transcript VALUES (?, 'window', ?) ON CONFLICT DO NOTHING", session, path);
  const row = { type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: words } };
  appendFileSync(path, `${JSON.stringify(row)}\n`);
  return { '<their words>': words };
}

// Lets the sessions of the fixtures run commands.
const hooked = ({ fixture }) => fixture('UPDATE session SET hooks = 99');

test('D4: a choice is ended by the record that the reason gives, by a session, its subject quoted as it is', async (t) => {
  const made = setUp(t);
  made.launch();
  hooked(made);
  const { registry, gate, root } = made;
  for (const [subject, written] of [["the tone's colour", "--subject 'the tone'\\''s colour'"], ['-x', "--subject='-x'"],
    ['colour', '--subject colour']]) {
    const question = ask(registry, RUN, 'arbitration', choice(root, { subject }));
    const id = Number(question.questions[0].header.slice(1));
    const reason = await why(made, id);
    assert.equal(reason, 'it is a choice that S2 has worded: an option picked in its window ends it, or words of the human there, '
      + `which S2 records with \`jorch decide --about hello ${written} --words "<their words>"\``);
    await run(made, reason, 'S2', typed(made, 'S2', 'the red one'));
    assert.equal(gate(id).state, 'lapsed');
    assert.equal(await why(made, id), OVER);
  }
  // One that no line can hold, or that would reverse it, is not written out, so that no other command is given in its place.
  for (const [rank, subject] of ['two\nlines', 'a\u202Eb'].entries()) {
    ask(registry, RUN, 'arbitration', choice(root, { subject }));
    assert.match(await why(made, 8 + rank), /which S2 records with `jorch decide`, about and on what `jorch gate list` shows of it$/);
  }
});

test('D4: a choice answered in words is ended by the same record, or by a done report where its session files one', async (t) => {
  const made = setUp(t);
  made.launch();
  hooked(made);
  const { registry, gate, root } = made;
  for (const [actor, session, done] of [[RUN, 'S2', ', or files its done report'], [MAIN, 'S1', '']]) {
    const question = ask(registry, actor, 'arbitration', choice(root));
    const id = Number(question.questions[0].header.slice(1));
    answer(registry, actor, reply(question, 'Neither: green.'));
    const reason = await why(made, id);
    assert.equal(reason, `it is a choice that ${session} has worded, answered in words: it ends when ${session} records them with `
      + `\`jorch decide --about hello --subject colour --words "<their words>"\`${done}`);
    await run(made, reason, session, typed(made, session, 'green'));
    assert.equal(gate(id).state, 'lapsed');
  }
});

test('D4: the choice to deliver a commit is recorded under review-<n>, which delivers nothing', async (t) => {
  const made = accepting(t);
  hooked(made);
  const review = join(made.root, 'review.md');
  writeFileSync(review, `major work.txt:1 - wrong\nVerdict: 1 major, commit ${made.head}\n`);
  const options = [{ label: 'Go on', description: 'Fix.' }, { label: 'Deliver', description: 'As it is.', deliver: true }];
  const file = choice(made.root, { about: 'S2', subject: 'review-2', options });
  const id = Number(ask(made.registry, RUN, 'arbitration', file, { review }).questions[0].header.slice(1));
  const reason = await why(made, id);
  assert.equal(reason, 'it is a choice that S2 has worded: an option picked in its window ends it, or words of the human there, which '
    + "S2 records with `jorch decide --about S2 --subject 'review-<n>' --words \"<their words>\"`, which delivers nothing");
  await run(made, reason, 'S2', { '<n>': '2', ...typed(made, 'S2', 'cut the plan') });
  assert.equal(made.gate(id).state, 'lapsed');
});

test('D4: a plan of a name that another repository has is named in full, in the record as in the withdrawal', async (t) => {
  const made = several(t);
  hooked(made);
  made.yes(made.asked('repo:p.md'), 'toolu_1');
  made.yes(made.asked('web:p.md'), 'toolu_2');
  const id = Number(ask(made.registry, MAIN, 'arbitration', choice(made.root, { about: 'web:hello' })).questions[0].header.slice(1));
  const record = await why(made, id);
  assert.match(record, /`jorch decide --about web:hello --subject colour --words "<their words>"`$/);
  await run(made, record, 'S1', typed(made, 'S1', 'red'));
  assert.equal(made.gate(id).state, 'lapsed');
  assert.match(await why(made, 1), /^it is the go of plan repo:hello, in force: /, 'whatever was decided since of another plan');
  const go = await why(made, 2);
  assert.equal(go, 'it is the go of plan web:hello, in force: the human takes it back with `jorch gate withdraw web:hello`, '
    + 'which stops the work');
  await run(made, go);
  assert.deepEqual(made.states(), { repo: 'queued', web: 'no go' }, 'the go of the other repository stays');
});

const SCREEN = 'it is the go of plan hello, asked in S1: its answer ends it, and withdrawing the go of the plan leaves it open';
const IN_FORCE = 'it is the go of plan hello, in force: the human takes it back with `jorch gate withdraw hello`, which stops the work';

test('D4: the go of a plan on the screen waits for its answer, which the withdrawal of the plan leaves open', async (t) => {
  const made = setUp(t);
  ask(made.registry, MAIN, 'go', 'p.md');
  assert.equal(await why(made, 1), SCREEN);
  await made.jorch(['gate', 'withdraw', 'hello']);
  assert.equal(made.gate().state, 'asked');
});

test('D4: a go announced, or answered and not judged, is ended by the withdrawal that the reason gives', async (t) => {
  const announced = written(t);
  announced.announce();
  const reason = await why(announced, 1);
  assert.equal(reason, 'it is the go of plan hello, announced in S1: the human ends it with `jorch gate withdraw hello`');
  await run(announced, reason);
  assert.equal(announced.gate().state, 'lapsed');

  const made = setUp(t);
  const talk = conversation(made, 'S1', made.registry);
  await talk.hook(ask(made.registry, MAIN, 'go', 'p.md'), 0, {});
  const unjudged = await why(made, 1);
  assert.equal(unjudged, 'it is the go of plan hello, answered in S1 and not judged yet: the human ends it with '
    + '`jorch gate withdraw hello`');
  await run(made, unjudged);
  assert.equal(made.gate().state, 'lapsed');
});

test('D4: a go announced while another is in force says that the same command stops the work', async (t) => {
  for (const state of ['queued', 'running']) {
    const made = written(t);
    await made.go('hello');
    made.fixture('UPDATE plan SET state = ?', state);
    made.announce();
    const reason = await why(made, 2);
    assert.equal(reason, 'it is the go of plan hello, announced in S1: the human ends it with `jorch gate withdraw hello`, '
      + 'which also takes back the go in force and stops the work');
    await run(made, reason);
    assert.deepEqual([made.gate(2).state, made.plan().state], ['lapsed', 'no go'], state);
  }
});

test('D4: the go in force is taken back by the command that the reason gives, with the plan queued or running', async (t) => {
  for (const state of ['queued', 'running']) {
    const made = setUp(t);
    answer(made.registry, MAIN, reply(ask(made.registry, MAIN, 'go', 'p.md'), 0));
    made.fixture('UPDATE plan SET state = ?', state);
    const reason = await why(made, 1);
    assert.equal(reason, IN_FORCE);
    await run(made, reason);
    assert.equal(made.plan().state, 'no go', state);
    assert.equal(await why(made, 1), OVER, 'withdrawn');
  }
});

test('D4: only the last decided go of a plan is in force: a former one is over, whatever the plan does', async (t) => {
  const made = setUp(t);
  const { registry, fixture, plan: row } = made;
  const go = (option) => answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), option));
  go(1); // Not now
  go(0);
  go(0);
  assert.equal(row().state, 'queued');
  assert.deepEqual([await why(made, 1), await why(made, 2), await why(made, 3)], [OVER, OVER, IN_FORCE]);
  // The last one decided, not the last one asked; at the same time, the last one asked.
  // Neither a go still to be judged nor another question of the plan takes its place.
  fixture(`INSERT INTO gate (id, session, type, plan, target, subject, question, options, decided_at, tool_use)
    VALUES (8, 'S1', 'go', 1, 'hello', 'next', 'q', '[]', 9e12, 't')`);
  fixture(`INSERT INTO gate (id, session, type, plan, target, question, options, state, decided_at)
    VALUES (9, 'S1', 'acceptance', 1, 'hello', 'q', '[]', 'decided', 9e12)`);
  assert.equal(await why(made, 3), IN_FORCE);
  fixture('UPDATE gate SET decided_at = iif(id = 2, 3000, 2000) WHERE id < 8');
  assert.deepEqual([await why(made, 2), await why(made, 3)], [IN_FORCE, OVER]);
  fixture('UPDATE gate SET decided_at = 2000 WHERE id < 8');
  assert.deepEqual([await why(made, 2), await why(made, 3)], [OVER, IN_FORCE]);
  fixture('UPDATE gate SET decision = NULL WHERE id = 3');
  assert.equal(await why(made, 3), OVER, 'the last one answered no');
  fixture("UPDATE gate SET decision = 'go' WHERE id = 3");
  for (const state of ['done', 'abandoned', 'no go']) {
    fixture('UPDATE plan SET state = ?', state);
    assert.equal(await why(made, 3), OVER, state);
  }
});

test('D4: a plan named like a question: its own command says which is meant, and a session is answered as before', async (t) => {
  const made = setUp(t, plan('Say hello.', 'G1'));
  answer(made.registry, MAIN, reply(ask(made.registry, MAIN, 'go', 'p.md'), 0));
  const session = await made.jorch(['gate', 'withdraw', 'G1'], { env: SESSION('S1') });
  assert.match(session.stderr, /^refused: human-only: /);
  assert.match((await made.jorch(['gate', 'withdraw', 'G1'])).stderr, /^refused: ambiguous-name: /);
  const refusal = await made.jorch(['gate', 'withdraw', 'G1', '--gate']);
  assert.match(refusal.stderr, /^refused: not-withdrawable: .*`jorch gate withdraw G1 --plan`, which stops the work$/m);
  await run(made, refusal.stderr);
  assert.equal(made.plan().state, 'no go');
});

test('D4: each other question says what it is and what ends it, and one that is over says so', async (t) => {
  const made = setUp(t);
  made.launch();
  const { fixture } = made;
  let id = 1;
  const given = (acts) => JSON.stringify(acts.map((act) => ['l', act, 'd']));
  const gate = ({ type, session = 'S2', target = 'S2', subject = '', acts = [], asks = 1, call = null, note = null, state = 'asked' }) => {
    fixture(`INSERT INTO gate (id, session, type, target, subject, question, options, asks, tool_use, note, state)
      VALUES (?, ?, ?, ?, ?, 'q', ?, ?, ?, ?, ?)`, ++id, session, type, target, `${subject}`, given(acts), asks, call, note, state);
    return why(made, id);
  };
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S7', 'CHAT', ?, 'talk', 'active', 1)", made.repo);
  const cases = [
    [{ type: 'acceptance', session: 'S7', target: 'S7' }, 'it is the acceptance of a work, asked in S7: its answer ends it. When its window '
      + 'shows it no more, the human writes there, and S7 asks it again'],
    [{ type: 'acceptance', session: 'S7', target: 'S7', subject: 'y', note: 'no' },
      'it is the acceptance of a work, answered in words in S7: its done report ends it, or an option picked once it is asked again'],
    [{ type: 'acceptance', session: 'S7', target: 'S7', subject: 'z', note: 'no', call: 't3' },
      'it is the acceptance of a work, which waits in S7'],
    [{ type: 'acceptance', subject: 'w', note: 'no' }, 'it is the acceptance of a work, asked in S2: its answer ends it'],
    [{ type: 'arbitration', acts: ['withdraw', 'abandon'] }, 'it is a question that jorch words, in S2: one of its options ends it'],
    [{ type: 'arbitration', subject: 'delegate-0123456789ab', acts: [null, null], note: 'why?' },
      'it is a question that jorch words, in S2: one of its options ends it'],
    [{ type: 'acceptance' }, 'it is the acceptance of a work, asked in S2: its answer ends it'],
    [{ type: 'closure' }, 'it is the question of S2 about its own closure: its answer ends it, or a new report of S2'],
    [{ type: 'closure', session: 'S1', target: 'S4 S5' }, 'it is a question about a closure, asked in S1: its answer ends it'],
    [{ type: 'closure', session: 'S1', target: 'S6', asks: 0 },
      'it is a closure that S1 has announced: the words of the human in the window of S1 answer it'],
    [{ type: 'instruction', subject: 'i' }, 'it is a question about an instruction or its end, asked in S2: its answer ends it'],
    [{ type: 'publication' }, 'it is a question of type publication, which waits in S2'],
    // Answered and not judged yet: none of what ends it is left to the human.
    [{ type: 'arbitration', subject: 'colour', acts: [null], call: 't1' }, 'it is a choice that S2 has worded, which waits in S2'],
    [{ type: 'acceptance', subject: 'x', call: 't2' }, 'it is the acceptance of a work, which waits in S2'],
    [{ type: 'acceptance', state: 'decided' }, OVER],
    [{ type: 'arbitration', subject: 'gone', state: 'lapsed' }, OVER],
    [{ type: 'closure', state: 'decided' }, OVER],
  ];
  for (const [question, reason] of cases) assert.equal(await gate(question), reason, JSON.stringify(question));
});

test('D4: a number that asks nothing, the go of a need and the yes ahead are answered as before', async (t) => {
  const made = setUp(t);
  answer(made.registry, MAIN, reply(need(made.registry, MAIN), 0));
  answer(made.registry, MAIN, reply(ahead(made), 0));
  for (const id of ['G1', 'G2', 'G9']) {
    assert.match((await made.jorch(['gate', 'withdraw', id], { env: SESSION('S1') })).stderr, /^refused: human-only: /, id);
  }
  assert.match((await made.jorch(['gate', 'withdraw', 'G9'])).stderr, /^refused: unknown-gate: G9 is not the go of a need: /);
  // Where nothing was ever written.
  const fresh = makeRepo(t, {});
  assert.match((await fresh.jorch(['gate', 'withdraw', 'G1'])).stderr, /^refused: unknown-gate: /);
});
