// What a gate is about, and what may be asked of it: plans, needs, choices, closures, acceptances, findings.
import { answer } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { planText, refused as refusedCommand } from './helpers/e2e.mjs';
import {
  FAR, HUMAN, HUMAN_SAID, MAIN, MAIN2, RUN, SECRET, accepting, ahead, as, beside, choice, conversation, findings, plan, refused, reply,
  says, setUp, several,
} from './helpers/gates.mjs';
import { gitBehind, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { VERSION, git as gitIn } from '../src/config.mjs';
import { freedIn } from '../src/gates.mjs';
import { withdraw } from '../src/gates-withdraw.mjs';
import { commitOf } from '../src/git.mjs';
import { notify } from '../src/registry.mjs';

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

test('the acceptance is asked by the run about its checked commit: nothing is merged yet, how it was tried, three answers', async (t) => {
  const { jorch, head, gate, revision } = accepting(t);
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
  const { code, stdout, stderr } = await jorch(['gate', 'ask', 'acceptance'], { env });
  assert.equal(code, 0, stderr);
  const asked = JSON.parse(stdout);
  const [first, second] = asked.questions[0].question.split('\n');
  assert.equal(first, `Accept the work of plan hello, commit ${head.slice(0, 12)} of S2? Nothing is merged yet.`);
  assert.match(second, /^Tried: jorch try S2, over since \d\d:\d\d, exit code 0\.$/);
  assert.equal(asked.questions[0].question, `${first}\n${second}`);
  asked.questions[0].question = '';
  assert.deepEqual(asked, {
    questions: [
      {
        question: '',
        header: 'G2',
        options: [
          { label: 'Accept it',
            description: 'This commit, and no other, may be merged into the trunk once green there.' },
          { label: 'Not as it is',
            description: 'Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again.' },
          { label: 'Not tried yet',
            description: 'Nothing is merged. The trial stays in the list, and you are asked again once you have tried.' },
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

test('the question of an acceptance names what changes what the scanner excuses, or says that git cannot tell the files', async (t) => {
  const { path, jorch, check } = accepting(t);
  writeFileSync(join(path, '.gitleaksignore'), '# none\n');
  gitIn(path, ['add', '-A']);
  gitIn(path, ['commit', '-q', '-m', 'excuse']);
  const head = check(commitOf(path, 'HEAD'));
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
  const question = async (more = {}) => {
    const { code, stdout, stderr } = await jorch(['gate', 'ask', 'acceptance'], { env: { ...env, ...more } });
    assert.equal(code, 0, stderr);
    return JSON.parse(stdout).questions[0].question;
  };
  const tried = /\nTried: jorch try S2, over since \d\d:\d\d, exit code 0\./;
  const expected = (lines) => `Accept the work of plan hello, commit ${head.slice(0, 12)} of S2? Nothing is merged yet.
Tried${lines}`;
  const asked = async (...more) => (await question(...more)).replace(tried, '\nTried');
  assert.equal(await asked(), expected(`
Outside the scope of the plan, in the commits of the branch: .gitleaksignore.
Changes what the scanner excuses, in the commits of the branch: .gitleaksignore.`));
  // Only the reading of the files of each commit fails.
  assert.equal(await asked(gitBehind(t, 'case "$*" in *--no-show-signature*) exit 1;; esac')),
    expected('\nFiles changed in the commits of the branch: unknown.'));
});
