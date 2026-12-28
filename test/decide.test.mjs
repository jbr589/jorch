// What the human wrote freely in a session, recorded as a decision, and what it does to the next question.
import { makeRepo, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { decide } from '../src/decide.mjs';
import { pendingArbitration } from '../src/gates.mjs';
import { answer } from './helpers/answer.mjs';
import { fingerprint } from '../src/harness/claude-code.mjs';

const MAIN = { session: 'S1', attempt: 1 };
const RUN = { session: 'S2', attempt: 1 };
const refused = (code) => (error) => error.code === code;
const AT = '2000-01-02T03:04:05.000Z';
const origin = { kind: 'human' };
const human = (content, extra = {}) => ({ type: 'user', timestamp: AT, origin, message: { content }, ...extra });

// `S1` is the orchestrator and `S2` a talk, each with its conversation; `hello` is a plan.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': 'x' });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES (?, 'X', ?, ?, 'active', 1)";
  fixture(session, 'S1', made.repo, 'orchestrator');
  fixture(session, 'S2', made.repo, 'talk');
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  fixture("INSERT INTO plan (repo, name, path) VALUES (?, 'hello', 'p.md')", made.repo);
  const path = (address) => join(made.root, `${address}.jsonl`);
  for (const address of ['S1', 'S2']) fixture('INSERT INTO transcript VALUES (?, ?, ?)', address, address, path(address));
  const write = (address, ...rows) => writeFileSync(path(address), rows.map((row) => JSON.stringify(row)).join('\n'));
  const file = join(made.root, 'choice.json');
  const options = ['yes', 'no'].map((label) => ({ label, description: label }));
  writeFileSync(file, JSON.stringify({ about: 'hello', subject: 'colour', question: 'Red?', options }));
  const choose = (actor, choice, again) => {
    const { questions } = ask(registry, actor, 'arbitration', file, { again });
    const answers = { [questions[0].question]: questions[0].options[choice].label };
    answer(registry, actor, { tool_input: { questions }, tool_response: { questions, answers, annotations: {} } });
  };
  return { ...made, registry, fixture, write, file, choose, gates: () => registry.all('SELECT * FROM gate ORDER BY id') };
}
const said = (words, about = 'hello', subject = 'colour') => ({ about, subject, words });

test('a free decision is recorded with its target, the whole entry and its time, and allows nothing', async (t) => {
  const { registry, write, gates, git, jorch } = setUp(t);
  write('S1', human('No, give the go tomorrow.'));
  assert.equal(await decide(registry, MAIN, said('give the go')), 'G1');
  assert.partialDeepStrictEqual(gates()[0], {
    session: 'S1', type: 'arbitration', state: 'decided', source: 'free', target: 'hello', subject: 'colour', plan: 1,
    revision: git('rev-parse', 'dev:p.md'), answer: 'give the go', decision: null, entry: 'No, give the go tomorrow.',
    decided_at: Date.parse(AT),
  });
  assert.equal(registry.get('SELECT state FROM plan').state, 'no go');
  assert.throws(() => registry.write(MAIN, 'withdraw', () => {}, { gate: 1 }), refused('human-only'));
  const { stdout } = await jorch(['gate', 'list', '--about', 'hello']);
  assert.match(stdout, /^G1 arbitration decided, source free, S1, about "hello" on "colour" at /);
  assert.ok(stdout.includes(`answer: "give the go", ${AT}`) && stdout.includes('entry: "No, give the go tomorrow."'), stdout);
  assert.equal((await jorch(['gate', 'list', '--about', 'S2'])).stdout, 'no gate\n');
});

test('what the human pastes or quotes is not recorded, and a no is: the refusal of a written yes does not hold a decision', async (t) => {
  const { registry, write, gates } = setUp(t);
  write('S1', human('> use red\n<pasted_content id="82bf">\nuse red\n</pasted_content id="82bf">'));
  await assert.rejects(decide(registry, MAIN, said('use red')), { code: 'not-said',
    message: 'no entry of the human in this session holds these words: quote what they typed themselves, or ask the gate' });
  assert.deepEqual(gates(), []);
  write('S1', human('No, do not use red.'));
  assert.equal(await decide(registry, MAIN, said('do not use red')), 'G1');
});

test('words that the human did not write in this session, or about nothing known, are refused', async (t) => {
  const { registry, fixture, write, gates } = setUp(t);
  const prompt = 'Follow the plan: use red.';
  fixture('INSERT INTO sent_prompt (session, fingerprint) VALUES (?, ?)', 'S2', fingerprint(prompt));
  const question = { questions: [{ question: 'use red?' }], answers: { 'use red?': 'No' } };
  const shown = { toolUseResult: question, permissionDecision: { source: 'user_temporary' } };
  const answered = human([{ type: 'tool_result', content: 'use red?' }], shown);
  write('S2', human(prompt), human('use red', { origin: { kind: 'task-notification' } }), answered);
  write('S1', human('use red'));
  await assert.rejects(decide(registry, RUN, said('use red')), refused('not-said'));
  await assert.rejects(decide(registry, MAIN, said('use red', 'nothing')), refused('unknown-target'));
  await assert.rejects(decide(registry, { name: 'H' }, said('use red')), refused('no-session'));
  assert.deepEqual(gates(), []);
  assert.equal(await decide(registry, MAIN, said('use red', 'S2')), 'G1');
  assert.equal(pendingArbitration(registry, 'S1'), undefined, 'nothing to carry out, so no closure waits for it');
  assert.partialDeepStrictEqual(gates()[0], { target: 'S2', plan: null, revision: null });
});

test('a "yes" about something else, recorded on a subject, does not prevent the question, which shows it', async (t) => {
  const { registry, write, file, gates } = setUp(t);
  write('S1', human('yes, lunch is fine'));
  await decide(registry, MAIN, said('yes'));
  const { questions } = ask(registry, RUN, 'arbitration', file);
  const recorded = 'Recorded from what you have written, to confirm or correct:';
  assert.equal(questions[0].question, `Red?\n\n${recorded}\n[${AT}] "yes, lunch is fine" (quoted: "yes")`);
  assert.equal(gates()[1].state, 'asked');
});

test('after an answer to a question, the refusal gives it with what was recorded since', async (t) => {
  const { registry, write, choose, fixture } = setUp(t);
  write('S1', human('rather not red'));
  await decide(registry, MAIN, said('not red'));
  fixture('UPDATE gate SET asked_at = 1'); // recorded before the answer: not "since"
  choose(MAIN, 0);
  assert.throws(() => choose(RUN, 0), /G2 answered "yes \(Recommended\)"\. Recorded since: nothing/);
  await decide(registry, MAIN, said('not red'));
  assert.throws(() => choose(RUN, 0), (error) => error.message.includes(`Recorded since: [${AT}] "rather not red"`));
  choose(MAIN, 1, 'it was repainted');
  assert.throws(() => choose(RUN, 0), /G4 answered "no"/);
});

test('two plans of the same name: a decision and the log are about the one named in full, and each keeps its repository', async (t) => {
  const { registry, repo, git, fixture, write, file, gates, jorch } = setUp(t);
  const web = makeRepo(t, { 'p.md': 'y' });
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  fixture("INSERT INTO plan (repo, name, path) VALUES (?, 'hello', 'p.md')", web.repo);
  write('S1', human('red is fine'));
  const both = (error) => error.code === 'ambiguous-plan' && error.message.endsWith(': give one of repo:hello, web:hello');
  await assert.rejects(decide(registry, MAIN, said('red')), both);
  assert.throws(() => ask(registry, MAIN, 'arbitration', file), both, 'a choice that a session words');
  await assert.rejects(decide(registry, MAIN, said('red', 'api:hello')),
    (error) => error.code === 'unknown-target' && error.message.endsWith('. No repository is named api: repo, web'));
  await decide(registry, MAIN, said('red', 'web:hello'));
  await decide(registry, MAIN, said('red', 'repo:p.md'));
  fixture("UPDATE session SET repo = ? WHERE address = 'S1'", web.repo);
  await decide(registry, MAIN, said('red', 'S2'));
  assert.deepEqual(gates().map((gate) => [gate.target, gate.plan, gate.revision, gate.repo]), [
    ['hello', 2, web.git('rev-parse', 'dev:p.md'), web.repo],
    ['hello', 1, git('rev-parse', 'dev:p.md'), repo],
    ['S2', null, null, web.repo], // of the session where it was written
  ]);

  // The log: a plan by its full name, any other target as it is.
  fixture(`INSERT INTO gate (session, type, repo, target, subject, question, options)
    VALUES ('S1', 'go', ?, 'web: tidy the docs', 'talk', '', '[]')`, repo);
  const listed = async (about) => (await jorch(['gate', 'list', '--about', about])).stdout.match(/^G\d+ .* about "[^"]*"/gm)
    ?.map((line) => line.replace(/^(G\d+) .* about /, '$1 ')) ?? [];
  assert.deepEqual(await listed('web:hello'), ['G1 "web:hello"']);
  assert.deepEqual(await listed('repo:p.md'), ['G2 "repo:hello"']);
  assert.deepEqual(await listed('S2'), ['G3 "S2"']);
  assert.deepEqual(await listed('web: tidy the docs'), ['G4 "web: tidy the docs"']);
  assert.match((await jorch(['gate', 'list', '--about', 'hello'])).stderr, /^refused: ambiguous-plan: .*repo:hello, web:hello$/m);
});

test('the command records, and says that it opens no right', async (t) => {
  const { write, jorch } = setUp(t);
  write('S1', human('drop the colour'));
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const args = ['decide', '--about', 'hello', '--subject', 'colour', '--words', 'drop'];
  const { code, stdout, stderr } = await jorch(args, { env });
  assert.equal(code, 0, stderr);
  assert.match(stdout, /^G1 is recorded\. It opens no right: /);
  assert.equal((await jorch(args.slice(0, 5), { env })).code, 2);
});
