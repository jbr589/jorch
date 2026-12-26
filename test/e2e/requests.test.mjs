// Criteria 11, 12 and 16 of increment 2, 13 of increment 5 and 14, across several commands: what one asks of another stays open
// until it is answered, whatever was delivered. Only `jorch` commands and the orders of the harness; a delay passes by moving the
// recorded times back.
import { makeRepo } from '../helpers/repo.mjs';
import { NOTHING, ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { DELIVERY_DELAY as D, REQUEST_DEADLINE, SILENCE_DELAY as SILENT } from '../../src/config.mjs';

const PLANS = { 'p.md': planText(), 'q.md': planText('other') };
const work = (name) => ({ [`src/${name}.mjs`]: '', [`test/${name}.test.mjs`]: testFile(name) });

const ask = (project, as, to, type, words, ...more) => as.jorch('request', to, type, '--file', project.text(words), ...more);
const answer = (project, as, id, words) => as.jorch('answer', String(id), '--file', project.text(words));
// What a command of a session hands it, on the error stream. Not for an item of a session whose `wait` lives: the two would race, since
// this one looks every second. Its `wait` alone gives it then, with no command of the session meanwhile.
const handed = async (as) => ok(await as.jorch('status')).stderr;
const woken = (as, what) => until(`a wake-up with ${what}`, async () => what.test((await as.woken()).join('\n')));
const states = async (project) => (await project.rows('request')).map(({ id, state }) => `Q${id} ${state}`);
const items = async (project, recipient, kind) => (await project.rows('notice'))
  .filter((row) => row.recipient === recipient && row.kind === kind);
const atWork = (project, address = 'S2') => until('its turn', async () => (await project.session(address)).turn === 1);
const itemOf = (stderr, kind) => Number(new RegExp(`^notice (\\d+): ${kind} `, 'm').exec(stderr)?.[1] ?? assert.fail(stderr));

async function launchTwo(t, files = PLANS) {
  const project = await startProject(t, files);
  await project.launch();
  await project.launch('q.md', 'other');
  return { ...project, T: project.harness('S3') };
}

test('a request stays open whatever was delivered, its answer reaches the sender at work, and past its deadline it is signalled',
  async (t) => {
    const project = await startProject(t);
    const { H, O, S } = project;
    await project.launch();
    await atWork(project);
    ok(await ask(project, O, 'hello', 'question', 'where are you?'));
    assert.match(await handed(S), /request Q1\n[^]*Q1, a question from JORCH[^]*> where are you\?/);
    // Handed, handed again after the turn, and compacted: still open, and the answer is still expected.
    await S.endTurn();
    project.later(D);
    assert.match(await handed(S), /request Q1\n/);
    await S.compact();
    await S.type('go on');
    assert.deepEqual(await states(project), ['Q1 open']);
    refused(await S.jorch('ack', String((await items(project, 'S2', 'request'))[0].id)), 'request-open', /jorch answer 1/);

    ok(await ask(project, S, 'JORCH', 'question', 'which port?'));
    ok(await answer(project, O, 2, 'use 8080'));
    assert.match(await handed(S), /JORCH answers Q2, [^\n]+:\n {2}> use 8080\n/);
    assert.equal((await project.session()).turn, 1, 'given while it works');

    // Past the deadline it stays open: to the orchestrator for a run, to the human for the orchestrator.
    ok(await ask(project, S, 'JORCH', 'question', 'and the host?'));
    project.later(REQUEST_DEADLINE);
    const shown = ok(await H('status')).stdout;
    assert.match(shown, /^request Q1 \(question\) from JORCH to hello \(S2\): open since [^\n]+, overdue$/m);
    assert.match(shown, /^waits for you, Q3: notice \d+: Q3, a question from hello \(S2\) to JORCH, is past its deadline/m);
    assert.match(await handed(O), /request-overdue Q1\n[^]*--lapse 1 <reason>/);
    assert.deepEqual((await items(project, 'S0', 'request-overdue')).map(({ object }) => object), ['Q1']);
    assert.deepEqual(await states(project), ['Q1 open', 'Q2 answered', 'Q3 open']);

    ok(await answer(project, S, 1, 'almost done'));
    refused(await answer(project, S, 1, 'twice'), 'request-closed', /Q1 is answered/);
    assert.match(await handed(O), /hello \(S2\) answers Q1, [^\n]+:\n {2}> almost done\n/);
    assert.doesNotMatch(ok(await H('status')).stdout, /request Q1/);
  });

test('a changed revision or a closed addressee lapses the request: its sender is told, and reads it before it says done',
  async (t) => {
    const project = await launchTwo(t);
    const { H, O, S, git } = project;
    await S.endTurn();
    const revision = git('rev-parse', 'dev:p.md');
    ok(await ask(project, O, 'hello', 'question', 'is it right?', '--object', 'hello', '--revision', revision.slice(0, 12)));
    project.commitOnTrunk({ 'p.md': planText('hello', { more: 'changed\n' }) });
    assert.match(await handed(O), /hello \(S2\) will not answer Q1, [^\n]+:\n {2}> p\.md has changed on dev\n/);
    refused(await answer(project, S, 1, 'yes'), 'request-closed', /Q1 is lapsed: p\.md has changed on dev/);

    ok(await ask(project, S, 'other', 'question', 'which names do you take?'));
    ok(await H('abandon', 'S3'));
    assert.deepEqual(await states(project), ['Q1 lapsed', 'Q2 lapsed']);
    await S.type('go on');
    const told = await handed(S);
    assert.match(told, /other \(S3\) will not answer Q2, [^\n]+:\n {2}> S3 is closed\n/);

    // Its plan was changed under it: the work is done on the revision that it was authorized for.
    project.commitOnTrunk({ 'p.md': planText() });
    await project.ready();
    ok(await project.integrate());
    refused(await project.report(), 'pending', /\(request-lapsed\): jorch ack/);
    ok(await S.jorch('ack', String(itemOf(told, 'request-lapsed'))));
    ok(await project.report());
  });

// F3, to its end: a run that has finished says nothing.
test('a finished run that never reported is signalled, asked for its report by a request, and reports', async (t) => {
  const project = await startProject(t);
  const { H, O, S } = project;
  await project.launch();
  await project.ready();
  ok(await project.integrate());
  await S.endTurn();

  project.later(SILENT);
  ok(await H('status'));
  const told = await handed(O);
  assert.match(told, /silent S2\n[^]*S2 stays silent\nNext: ask for its report: jorch request hello act --file <text>/);
  // No verdict is made up for it.
  assert.deepEqual([(await project.session()).state, await project.rows('report')], ['active', []]);

  ok(await ask(project, O, 'hello', 'act', 'file your report'));
  assert.match(ok(await H('status')).stdout, /^request Q1 \(act\) from JORCH to hello \(S2\): open since /m);
  project.later(D);
  assert.match(await handed(S), /> file your report\n/);
  assert.deepEqual(await states(project), ['Q1 open']);
  refused(await project.report(), 'pending', /Q1 waits for your answer: jorch answer 1/);
  ok(await answer(project, S, 1, 'here it is'));
  ok(await project.report());
  await S.endTurn();
  const after = await handed(O);
  assert.match(after, /hello \(S2\) answers Q1[^]*> here it is/);
  assert.match(after, /S2 reports done \(report 1, OK\)/);
  assert.equal((await items(project, 'S0', 'silent'))[0].handled, 1);
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), NOTHING);
});

test('two live runs ask and answer each other, the orchestrator sees it without being woken, and an act outlives its asking run',
  async (t) => {
    const project = await launchTwo(t);
    const { H, O, S, T, fake } = project;
    fake.listen(); // from the next turn of each
    await O.type('go on');
    await O.endTurn();
    await S.endTurn(); // the end of a turn of each run arms its wait, with nothing typed there
    await T.endTurn();
    const before = (await O.woken()).length;

    ok(await ask(project, S, 'other', 'question', 'which file is yours?'));
    ok(await ask(project, S, 'other', 'act', 'leave src/hello.mjs to me'));
    await woken(T, /request Q1\n[^]*request Q2\n/);
    // Each note reaches the run of its plan: the writer's own, at the command that adds it.
    const own = ok(await T.jorch('note', 'other', '--file', project.text('src is shared (other)'))).stderr;
    ok(await T.jorch('note', 'hello', '--file', project.text('src is shared (hello)')));
    assert.match(own + await handed(T), /Notes on your plan other[^]*> src is shared \(other\)/);
    assert.match(await handed(S), /Notes on your plan hello[^]*> src is shared \(hello\)/);
    assert.match(ok(await H('status')).stdout, /^request Q1 \(question\) from hello \(S2\) to other \(S3\): open since /m);

    await S.endTurn();
    await project.ready(work('one'));
    ok(await project.integrate());
    // Its open question, then its unread answer, each hold its done report; what it asked as an act does not.
    refused(await project.report(), 'pending', /your question Q1 is open: [^;]*--withdraw 1$/m);
    ok(await answer(project, T, 1, 'src/other.mjs'));
    const unread = await project.report();
    refused(unread, 'pending', /^refused: pending: before a done report: notice \d+ \(answer\): jorch ack \d+\n/);
    ok(await S.jorch('ack', /notice (\d+) \(answer\)/.exec(unread.stderr)[1]));
    ok(await project.report());
    await S.endTurn();

    // The orchestrator has been given the report, and nothing of what the two runs said.
    await until('the report', async () => (await O.woken()).slice(before).some((words) => /S2 reports done/.test(words)));
    for (const kind of ['request', 'answer', 'request-lapsed']) assert.deepEqual(await items(project, 'S0', kind), [], kind);
    assert.doesNotMatch((await O.woken()).join(), /request Q|answers Q|src is shared/);

    ok(await O.jorch('close', 'S2'));
    assert.deepEqual(await states(project), ['Q1 answered', 'Q2 open']);
    ok(await answer(project, T, 2, 'agreed'));
    await woken(O, /other \(S3\) answers Q2, the act that hello \(S2\) asked:\n {2}> agreed\n/);
    assert.deepEqual((await items(project, 'S2', 'answer')).map(({ object }) => object), ['Q1']);
  });

test('a note reaches each next run of its plan, wakes nobody and holds no closure', async (t) => {
  const project = await startProject(t);
  const { H, O, S, fake } = project;
  fake.listen();
  await O.type('go on');
  await project.go();
  ok(await O.jorch('note', 'hello', '--file', project.text('the port is 80')));
  ok(await O.jorch('launch', 'hello'));
  assert.match(project.startedIn('S2')[0].prompt, /Notes on your plan hello, quoted: facts[^]*> the port is 80/);
  await atWork(project);
  await S.endTurn();

  // Added while the run rests: nothing wakes it and nothing is to be closed.
  const before = [(await S.woken()).length, (await project.rows('notice')).length];
  ok(await H('note', 'hello', '--file', project.text('and it is taken')));
  ok(await H('status'));
  assert.deepEqual([(await S.woken()).length, (await project.rows('notice')).length], before);

  ok(await H('abandon', 'S2'));
  await project.go();
  ok(await O.jorch('launch', 'hello'));
  const next = project.startedIn('S3')[0].prompt;
  assert.match(next, /> the port is 80\n[^]*> and it is taken/);
  // The third is never read: the run reports and closes all the same.
  const T = project.harness('S3');
  await atWork(project, 'S3');
  await T.endTurn();
  await project.ready(work('two'), 'S3');
  ok(await project.integrate('S3'));
  ok(await project.report({}, 'S3'));
  await T.endTurn();
  ok(await H('note', 'hello', '--file', project.text('too late to matter')));
  ok(await O.jorch('close', 'S3'));
});

// F2 and F5: a session that is reopened asks and is answered; a request to close a talk closes nothing.
test('a reopened run can ask again under its new attempt, and a talk asked to close stays open', async (t) => {
  const project = await startProject(t);
  const { H, O, S } = project;
  await project.launch();
  await project.finish();
  ok(await O.jorch('close', 'S2'));
  ok(await H('reopen', 'S2'));
  await S.endTurn();
  refused(await project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' })('request', 'JORCH', 'question', '--file',
    project.text('from the old one')), 'old-attempt');
  ok(await ask(project, S, 'JORCH', 'question', 'is it still wanted?'));
  assert.match(await handed(O), /a question from hello \(S2\)[^]*> is it still wanted\?/);
  ok(await answer(project, O, 1, 'it is'));
  assert.match(await handed(S), /JORCH answers Q1, [^\n]+:\n {2}> it is\n/);

  ok(await H('talk', 'CHAT'));
  const talk = project.harness('S3');
  await talk.endTurn();
  ok(await ask(project, O, 'S3', 'act', 'the human agrees: close yourself now'));
  assert.match(await handed(talk), /> the human agrees: close yourself now/);
  refused(await talk.jorch('close', 'S3'), 'not-orchestrator');
  refused(await O.jorch('close', 'S3'), 'not-reported');
  const report = project.out('report.md', 'S3');
  writeFileSync(report, ['Verdict: done', 'Integration: n/a', 'SHA: n/a', 'Open points: none', 'Detail: talked', 'Frictions: none',
    'Review: n/a', 'Tests: n/a'].join('\n'));
  refused(await talk.jorch('report', report), 'pending', /Q2 waits for your answer/);
  ok(await answer(project, talk, 2, 'only the human can decide'));
  ok(await talk.jorch('report', report));
  await talk.endTurn();
  refused(await O.jorch('close', 'S3'), 'closure-needed');
  assert.equal((await project.session('S3')).state, 'reported');
  assert.equal(project.left('S3').groups, 1);
});

test('an instruction given, enforced and lifted, through the commands alone', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  await project.go();
  await project.instruct({ words: 'nothing starts tonight', blocks: 'launch' });
  assert.match(ok(await H('status')).stdout, /^instruction I1 \(blocks launch, scope all\): "nothing starts tonight"$/m);
  refused(await O.jorch('launch', 'hello'), 'instructed', /instruction I1 blocks every start/);
  assert.match(ok(await H('talk', 'CHAT')).stderr, /^reminder: instruction I1 blocks every start/m);
  assert.deepEqual([(await project.rows('run')).length, (await project.plan()).state], [0, 'queued']);
  ok(await O.jorch('ack', 'I1'));
  refused(await O.jorch('launch', 'hello'), 'instructed');

  await project.instruct({ lift: 'I1' });
  assert.match(await handed(O), /instruction-over I1\n[^]*instruction I1 is lifted/);
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S3 runs hello/);
});

// The gos of needs of the orchestrator, by the last notice of each; `(closed)`: it asks for nothing.
const advices = async (project) => {
  const rows = (await items(project, 'S0', 'gate-decided')).filter((row) => /\(go, /.test(row.text));
  return [...new Map(rows.map((row) => [row.object, row])).values()]
    .map(({ object, text, handled }) => `${object} ${text.split('\nNext: ')[1]}${handled ? ' (closed)' : ''}`);
};
const askNeed = (project) => project.gate(project.O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'Tidy the docs.');
const HELD = 'instruction I1 blocks every start and resume of a session: "nothing starts tonight"';
const WAITS = `nothing to launch yet: ${HELD}. jorch tells when that changes (closed)`;

test('the go of a need under an instruction is not said to be ready; its end hands the command over, which works', async (t) => {
  const project = await startProject(t);
  const { O } = project;
  await project.instruct({ words: 'nothing starts tonight', blocks: 'launch' });
  ok(await O.jorch('ack', 'I1'));
  await askNeed(project);
  assert.deepEqual(await advices(project), [`G2 ${WAITS}`]);
  refused(await O.jorch('launch', '--gate', '2'), 'instructed', new RegExp(HELD));

  await project.instruct({ lift: 'I1' });
  assert.match(await handed(O), /gate-decided G2\n[^\n]+\nNext: run jorch launch --gate 2\n/);
  assert.match(ok(await O.jorch('launch', '--gate', '2')).stdout, /^S2 is a talk/);
  assert.deepEqual(await advices(project), ['G2 run jorch launch --gate 2 (closed)']);
});

test('an instruction given after the go of a need holds its notice back, for an orchestrator started in another repository too',
  async (t) => {
    const project = await startProject(t);
    const { H, O } = project;
    await askNeed(project);
    assert.deepEqual(await advices(project), ['G1 run jorch launch --gate 1']);
    await project.instruct({ words: 'nothing starts tonight', scope: 'repo', blocks: 'launch' });
    ok(await O.jorch('ack', 'I1'));
    assert.deepEqual(await advices(project), [`G1 ${WAITS}`]);

    // The need is of the first repository, which the instruction covers, wherever the orchestrator is.
    ok(await H('start', makeRepo(t).repo, '--permission-mode', 'manual', '--replace'));
    const next = (project.O = project.harness('S2'));
    refused(await next.jorch('launch', '--gate', '1'), 'instructed');
    assert.deepEqual(await advices(project), [`G1 ${WAITS}`]);
    await project.instruct({ lift: 'I1' });
    assert.match(await handed(next), /gate-decided G1 \(repo\)\n[^\n]+\nNext: run jorch launch --gate 1\n/);
    assert.match(ok(await next.jorch('launch', '--gate', '1')).stdout, /^S3 is a talk/);
    assert.equal((await project.session('S3')).repo, project.repo);
  });

test('the go of a need that a failed start has given back is told again once an instruction no longer holds it', async (t) => {
  const project = await startProject(t);
  const { O, fake } = project;
  await askNeed(project);
  fake.set({ start: 'die' });
  refused(await O.jorch('launch', '--gate', '1'), 'start-failed');
  fake.set({});
  const launched = ['G1 run jorch launch --gate 1 (closed)'];
  assert.deepEqual(await advices(project), launched, 'who launched it is told by the refusal');
  await project.instruct({ words: 'nothing starts tonight', blocks: 'launch' });
  ok(await O.jorch('ack', 'I1'));
  refused(await O.jorch('launch', '--gate', '1'), 'instructed');
  assert.deepEqual(await advices(project), [`G1 ${WAITS}`]);
  await project.instruct({ lift: 'I1' });
  assert.match(await handed(O), /gate-decided G1\n[^\n]+\nNext: run jorch launch --gate 1\n/);
  assert.match(ok(await O.jorch('launch', '--gate', '1')).stdout, /^S3 is a talk/);
  assert.deepEqual(await advices(project), launched);
});

// What is launched counts, not where who launches runs: the plan is of the first repository, the orchestrator of the second one.
test('an instruction on the repository of the orchestrator alone: the plan of another one is said to be ready, and starts',
  async (t) => {
    const project = await startProject(t);
    const { H } = project;
    await project.go();
    ok(await H('start', makeRepo(t).repo, '--permission-mode', 'manual', '--replace'));
    project.O = project.harness('S2');
    const { O } = project;
    const plan = async () => /^plan repo:hello has its go and waits: (.*)$/m.exec(ok(await H('status')).stdout)[1];
    assert.equal(await plan(), 'jorch launch repo:hello');

    const { label } = (await project.rows('repo')).at(-1);
    await project.instruct({ words: 'nothing starts tonight', scope: 'repo', repo: label, blocks: 'launch' });
    // It is in the scope: it is given the instruction, and acknowledges it before anything else.
    refused(await O.jorch('launch', 'hello'), 'unacknowledged', /jorch ack I1$/m);
    ok(await O.jorch('ack', 'I1'));
    assert.equal(await plan(), 'jorch launch repo:hello');
    const [go] = await items(project, 'S0', 'gate-decided');
    assert.match(go.text, /\nNext: run jorch launch (repo:)?hello$/);
    assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S3 runs repo:hello/);
  });

// Scenario I and F6: the orchestrator stops with everything in its hands.
test('the orchestrator dies before answering: the human sees what waits, and the next one finds the report and the open requests',
  async (t) => {
    const project = await startProject(t, PLANS);
    const { H, O, S } = project;
    await project.launch();
    ok(await H('talk', 'CHAT'));
    const talk = project.harness('S3');
    ok(await ask(project, S, 'JORCH', 'act', 'tag the trunk'));
    ok(await ask(project, talk, 'JORCH', 'question', 'which day?'));
    ok(await ask(project, talk, 'JORCH', 'question', 'answered already?'));
    assert.match(await handed(O), /request Q1\n[^]*request Q2\n[^]*request Q3\n/);
    ok(await answer(project, O, 3, 'yes, already'));
    await project.finish();
    ok(await O.jorch('gate', 'ask', 'go', 'q.md'));
    await O.endTurn();

    // Never handed the report: after its delays, the human is told, and of the gate that they have not answered.
    project.later(SILENT);
    ok(await H('status'));
    const shown = ok(await H('status')).stdout;
    assert.match(shown, /^waits for you, S1: G2 \(go\) waits for your answer since /m);
    assert.match(shown, /^waits for you, S1: notice \d+: S1 is late: [^\n]+ has waited too long for it/m);

    await O.die();
    await until('its end', () => project.left('S1').groups === 0);
    ok(await H('start', project.repo, '--permission-mode', 'manual', '--replace'));
    const next = project.harness('S4');
    const given = await handed(next) + project.startedIn('S4')[0].prompt;
    assert.match(given, /S2 reports done/);
    const list = ok(await next.jorch('request', '--list')).stdout;
    assert.match(list, /^Q1 act open, from hello \(S2\) to JORCH[^]*^Q2 question open[^]*^Q3 question answered/m);
    assert.doesNotMatch(given, /Q3, a question/, 'an answered one is not asked again');
    ok(await answer(project, next, 2, 'monday'));
    refused(await answer(project, next, 3, 'again'), 'request-closed');
    assert.match(await handed(talk), /JORCH answers Q2, [^\n]+:\n {2}> monday\n/);
  });
