// What the registry says of a gate: the yes given ahead, the findings let through, and what it leaves to carry out.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import {
  FAR, HOOK_SAID, HUMAN, MAIN, RUN, SECRET, ahead, choice, conversation, findings, refused, reply, says, setUp, several, written,
} from './helpers/gates.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aheadOf, freedIn, keptFromAhead, pendingArbitration } from '../src/gates.mjs';
import { withdraw } from '../src/gates-withdraw.mjs';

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
  assert.match(talk.told('gate-decided')[0].text, /"Close them \(Recommended\)"\nNext: nothing to wait for: do what the closure line of jorch status says of each session that has reported/);
  assert.equal((await made.jorch(['gate', 'withdraw', 'G1'])).stdout, 'G1 is withdrawn\n');
  assert.equal(aheadOf(made.registry), undefined);
});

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

test('what the human last said of a run counts for the one that carries it now, and of no other session through a handover', (t) => {
  const { registry, repo, fixture } = setUp(t);
  const session = "INSERT INTO session (address, name, repo, type) VALUES (?, 'X', ?, ?)";
  for (const [address, type] of [['S2', 'run'], ['S3', 'run'], ['S4', 'orchestrator'], ['S5', 'orchestrator']]) {
    fixture(session, address, repo, type);
  }
  for (const [outgoing, incoming] of [['S2', 'S3'], ['S4', 'S5']]) {
    fixture(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline)
      VALUES (?, 1, ?, 'x', 'transferred', 1)`, outgoing, incoming);
  }
  const says = (target, decision, at) => fixture(`INSERT INTO gate (session, type, repo, target, question, options, state, decision,
    source, answer, decided_at) VALUES ('S1', 'closure', ?, ?, '?', '[]', 'decided', ?, 'free', 'x', ?)`, repo, target, decision, at);
  const kept = () => ['S2', 'S3', 'S4', 'S5'].map((address) => keptFromAhead(registry, address)?.id);
  says('S2', null, 1);
  says('S4', null, 1);
  assert.deepEqual(kept(), [1, 1, 2, undefined]);
  says('S2', 'close', 2); // a later yes of the former one
  assert.deepEqual(kept(), [undefined, undefined, 2, undefined]);
  says('S3', null, 3);
  assert.deepEqual(kept(), [undefined, 4, 2, undefined]);
});
