// The closure announced, the yes written or given ahead, and what the human keeps open, as they live it: the orchestrator says it
// as text, they write, and no question shows. Only `jorch` commands and the orders of the harness. S1 is the orchestrator.
import { ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { PROJECT, seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

const DOCUMENTS = { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'p.md': planText() };
const FAR = '2099-06-01T06:00:00.000Z';

// Talks that have reported `done`, their turn over: S2, S3, and as many as named.
async function start(t, names = ['ONE', 'TWO'], files) {
  const project = await startProject(t, files);
  const { H, O, harness } = project;
  const logs = join(project.repo, '.git/logs/refs/heads/dev');
  // The trunk has had its files for an hour: a go by name reads what it had when the human wrote.
  writeFileSync(logs, readFileSync(logs, 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));
  const jorch = (by, ...args) => harness(by).jorch(...args);
  const makes = {
    async finished(address, changes = {}) {
      const framing = (await project.session(address)).type === 'framing';
      const fields = {
        ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
        ...{ Review: 'n/a', Tests: 'n/a', ...(framing && { Plan: 'n/a' }), ...changes },
      };
      const file = project.out('report.md', address);
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      ok(await harness(address).jorch('report', file));
      await harness(address).endTurn();
      await pause(5);
    },
    // A framing that has landed its plan, and reported it.
    async framed(address, name) {
      ok(await H('frame', name.toUpperCase(), `say ${name}`));
      await until(`the framing ${address}`, async () => (await project.session(address)).turn === 1);
      project.review(project.commit({ [`docs/${name}.md`]: planText(name) }, address), address);
      ok(await project.integrate(address));
      await makes.finished(address, { Plan: `docs/${name}.md`, Review: 'no finding' });
    },
    async talk(address, name) {
      ok(await H('talk', name));
      await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
      await makes.finished(address);
    },
    // The human reads it, then types: never in the same millisecond, as the fake harness could.
    async say(text, by = O) {
      await by.say(text);
      await pause(5);
    },
    async type(text, options = {}) {
      await O.type(text, options);
      await pause(5);
    },
    announce: async (...args) => ok(await jorch('S1', 'gate', 'ask', 'closure', ...args, '--announce')).stdout,
    yes: (name, words, ...more) => jorch('S1', 'gate', 'yes', name, '--words', words, ...more),
    ahead: (words, ...more) => jorch('S1', 'gate', 'yes', 'closure', '--ahead', '--words', words, ...more),
    keep: (name, words) => jorch('S1', 'gate', 'keep', name, '--words', words),
    close: (address, by = 'S1') => jorch(by, 'close', address),
    ask: async (...args) => JSON.parse(ok(await jorch('S1', 'gate', 'ask', 'closure', ...args)).stdout),
    stateOf: async (address) => (await project.session(address)).state,
    status: async () => ok(await H('status')).stdout,
    announced: async () => JSON.parse(ok(await H('status', '--json')).stdout).announced,
    gates: async () => (await project.rows('gate')).map(({ id, state, decision }) => `G${id} ${state} ${decision}`),
    async closureLine(address) {
      return new RegExp(`^${address} [^]*?\\n  closure: (.*)$`, 'm').exec(await makes.status())?.[1];
    },
    notices: async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind),
    // What a refusal leaves: the registry as it was.
    async refuses(act, code, words) {
      const read = async () => [await project.rows('gate'),
        (await project.rows('session')).map(({ address, state, attempt }) => [address, state, attempt]),
        (await project.rows('notice')).map(({ id, handled }) => [id, handled])];
      const before = await read();
      refused(await act(), code, words);
      assert.deepEqual(await read(), before);
    },
    async relieve(from, to, during = () => {}) {
      ok(await jorch(from, 'handover', '--note', project.text('Look at the parser.')));
      await during();
      await harness(from).endTurn();
      return ok(await jorch(to, 'takeover')).stdout;
    },
    ends: (gate, ms) => seed(project.registry(), (tx) =>
      tx.run('UPDATE gate SET subject = ? WHERE id = ?', new Date(Date.now() + ms).toISOString(), gate)),
  };
  for (const [index, name] of names.entries()) await makes.talk(`S${index + 2}`, name);
  return { ...project, ...makes };
}

test('an announced closure: no question, nothing waits, and a bare yes typed after its text closes each', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, close, announced, stateOf, status, refuses, notices } = project;
  await type('yes'); // typed before the announcement
  assert.equal(await announce('--all'), `G1 is announced: no question shows, and nothing closes by itself.
Close these finished sessions?
S2 ONE, talk
S3 TWO, talk
Say it to the human as text, which holds "G1", "S2", "S3": the number first, then the rest, before the number of another gate, and \
no session named earlier under another number. Once they say yes:
jorch gate yes G1 --words "<their exact words>"
`);
  assert.match(await status(), /^announced, still open: G1 \(to close S2, S3\)$/m);
  assert.doesNotMatch(await status(), /waits for you|\bwaiting\b/);
  assert.deepEqual(await announced(), [{ gate: 1, plan: null, session: 'S1', closes: ['S2', 'S3'] }]);
  assert.deepEqual((await project.rows('gate')).map(({ asks }) => asks), [0]);
  await refuses(() => yes('G1', 'yes'), 'not-shown');
  // Every session, and none of them earlier under another number.
  for (const text of ['G1: S2 is done.', 'G7 about S3. G1: S2 and S3 are done.', 'G7 about S2. G1: S2 and S3 are done.']) {
    await say(text);
    await type('yes');
    await refuses(() => yes('G1', 'yes'), 'not-shown', /no session named earlier/);
  }
  await say('G1: S2 and S3 are done. "yes" closes both.');
  await refuses(() => yes('G1', 'yes'), 'not-shown');
  await type('yes');
  assert.equal(ok(await yes('G1', 'yes')).stdout,
    'G1: closure given for S2, S3.\nNext: run jorch close S2, then jorch close S3\n');
  await refuses(() => yes('G1', 'yes'), 'gate-over');
  assert.deepEqual(await announced(), []);
  assert.equal((await notices('gate-decided'))[0].handled, 0);
  ok(await close('S2'));
  ok(await close('S3'));
  assert.deepEqual([await stateOf('S2'), await stateOf('S3')], ['closed', 'closed']);
});

test('"yes but not S3": --keep leaves it open, and at least one has to be left to close', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, close, refuses, stateOf, rows } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes but not S3');
  await refuses(() => yes('G1', 'yes but not S3', '--keep', 'S2,S3'), 'nothing-to-close');
  await refuses(() => yes('G1', 'yes but not S3', '--keep', 'S9'), 'unknown-session', /G1 does not close S9/);
  assert.equal((await project.H('gate', 'yes', 'S2', '--keep', 'S3', '--words', 'x')).code, 2);
  assert.equal(ok(await yes('G1', 'yes but not S3', '--keep', 'S3')).stdout,
    'G1: closure given for S2.\nNext: run jorch close S2\n');
  assert.partialDeepStrictEqual((await rows('gate'))[0], { target: 'S2', subject: 'S3', decision: 'close' });
  ok(await close('S2'));
  refused(await close('S3'), 'closure-needed', /keeps S3 open \(G1\).*--session S3 --announce/);
  assert.equal(await stateOf('S3'), 'reported');
});

test('a report that comes meanwhile costs no second yes: the yes to the announcement it replaced is taken', async (t) => {
  const project = await start(t, ['ONE']);
  const { announce, type, say, yes, close, talk, stateOf, gates } = project;
  await announce('--all');
  await say('G1: S2.');
  await type('yes');
  await talk('S3', 'TWO');
  await announce('--all');
  assert.deepEqual(await gates(), ['G1 lapsed null', 'G2 asked null']);
  assert.match(ok(await yes('G1', 'yes')).stdout, /^G1: closure given for S2\.\nNext: run jorch close S2\n$/);
  ok(await close('S2'));
  assert.equal(await stateOf('S2'), 'closed');
  // The one that is closed is not said any more.
  assert.deepEqual(await project.announced(), [{ gate: 2, plan: null, session: 'S1', closes: ['S3'] }]);
});

test('a session that the human has closed since the announcement is not in what its yes gives', async (t) => {
  const project = await start(t);
  const { H, announce, type, say, yes, refuses, rows } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  ok(await H('close', 'S2'));
  await type('yes');
  assert.equal(ok(await yes('G1', 'yes')).stdout, 'G1: closure given for S3.\nNext: run jorch close S3\n');
  assert.equal((await rows('gate'))[0].target, 'S3');
  await announce('--session', 'S3');
  await say('G2: S3.');
  await type('go on');
  ok(await H('close', 'S3'));
  await refuses(() => yes('G2', 'go on'), 'target-closed', /S3: closed already/);
});

test('a session that has reported since the announcement is not closed by its yes', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, close, finished } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await finished('S3', { Frictions: 'one more' });
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await close('S2'));
  refused(await close('S3'), 'closure-needed');
});

test('a session that the human has answered about since the text is left out, and said so; the list then takes a new number',
  async (t) => {
    const project = await start(t);
    const { announce, type, say, yes, keep, close, refuses, gates, announced } = project;
    await announce('--all');
    await say('G1: S2, S3.');
    await type('leave S3 open');
    ok(await keep('S3', 'leave S3 open'));
    // The same list, announced again on their words: another number, and the words before it do not count.
    assert.match(await announce('--session', 'S2,S3'), /^G3 is announced/);
    assert.deepEqual((await announced()).map(({ gate }) => gate), [3]);
    await type('yes');
    assert.equal(ok(await yes('G1', 'yes')).stdout,
      'G1: closure given for S2.\nS3 is left out: the human has answered about it since (G2).\nNext: run jorch close S2\n');
    await refuses(() => close('S3'), 'closure-needed');
    assert.deepEqual(await gates(), ['G1 decided close', 'G2 decided null', 'G3 asked null']);
  });

test('"leave S3 open", S3 announced again on their words, then "yes": closed', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, stateOf, gates } = project;
  await type('leave S3 open');
  ok(await keep('S3', 'leave S3 open'));
  assert.match(await announce('--session', 'S3'), /^G2 is announced/);
  await say('G2: S3.');
  await type('yes');
  ok(await yes('G2', 'yes'));
  ok(await close('S3'));
  assert.equal(await stateOf('S3'), 'closed');
  assert.deepEqual(await gates(), ['G1 decided null', 'G2 decided close']);
});

test('every session of an announcement answered since: the yes is refused', async (t) => {
  const project = await start(t, ['ONE']);
  const { announce, type, say, yes, keep, refuses } = project;
  await announce('--all');
  await say('G1: S2.');
  await type('keep it');
  ok(await keep('S2', 'keep it'));
  await type('yes');
  await refuses(() => yes('G1', 'yes'), 'not-last', /G1 leaves nothing to close\. S2 is left out/);
});

test('a session named by itself is closed on one message, once, and only while it is the last word', async (t) => {
  const project = await start(t);
  const { H, type, yes, close, finished, refuses, announce, say, stateOf } = project;
  await type('close S2 and S3');
  await finished('S3', { Frictions: 'one more' });
  await refuses(() => yes('S3', 'close S2 and S3'), 'not-last', /S3 has filed a report since that message/);
  await announce('--all'); // not ended by a yes by name, which ends no other question
  const given = ok(await yes('S2', 'close S2 and S3')).stdout;
  assert.equal(given, 'G2: closure given for S2.\nNext: run jorch close S2\n');
  assert.deepEqual(await project.gates(), ['G1 asked null', 'G2 decided close']);
  await refuses(() => yes('S2', 'close S2 and S3'), 'not-last', /G2 was answered about S2 at that message or since/);
  ok(await close('S2'));
  // Reopened, then the same message again.
  ok(await H('reopen', 'S2'));
  await project.harness('S2').endTurn();
  await refuses(() => yes('S2', 'close S2 and S3'), 'not-last');
  // A yes to the announcement leaves out what was closed by name since.
  await say('G1: S2, S3.');
  await type('yes');
  assert.match(ok(await yes('G1', 'yes')).stdout, /closure given for S3\.\nS2 is left out/);
  assert.equal(await stateOf('S3'), 'reported');
});

test('a row of its own: an announcement made before the report does not lend its time to a yes by name', async (t) => {
  const project = await start(t, ['ONE']);
  const { announce, type, yes, close, finished, gates } = project;
  await announce('--session', 'S2');
  await finished('S2', { Frictions: 'one more' });
  await type('close S2');
  ok(await yes('S2', 'close S2'));
  assert.deepEqual(await gates(), ['G1 lapsed null', 'G2 decided close']);
  ok(await close('S2'));
});

test('by name, the words hold the address whole, typed by the human in this window', async (t) => {
  const project = await start(t);
  const { type, yes, refuses, harness } = project;
  await type('close S20');
  await refuses(() => yes('S2', 'close S20'), 'not-named');
  await refuses(() => yes('S2', 'close S2'), 'not-said');
  await harness('S3').type('close S2'); // another window
  await refuses(() => yes('S2', 'close S2'), 'not-said');
  await type('close S2', { origin: 'task-notification' });
  await refuses(() => yes('S2', 'close S2'), 'not-said');
  await refuses(() => project.keep('S2', 'close S2'), 'not-said');
});

test('by name, refused when the session cannot be closed, with the reason, and nothing changes', async (t) => {
  const project = await start(t, ['ONE', 'TWO', 'THREE', 'FOUR'], DOCUMENTS);
  const { H, O, type, yes, refuses, harness } = project;
  const no = async (address, code, words) => {
    await type(`close ${address}`);
    await refuses(() => yes(address, `close ${address}`), code, words);
  };
  await harness('S2').type('one more thing');
  await no('S2', 'turn-running', /S2 has not ended its turn/);
  await harness('S3').endTurn([{ id: 'a1', type: 'local_agent', status: 'running', description: 'Read' }]);
  await no('S3', 'in-flight', /background of S3/);
  ok(await O.jorch('gate', 'ask', 'closure', '--session', 'S4'));
  await harness('S4').jorch('gate', 'ask', 'closure');
  await no('S4', 'gate-open', /waits for the human in S4/);
  ok(await H('frame', 'IDEA', 'say goodbye'));
  await until('the framing', async () => (await project.session('S6')).turn === 1);
  project.review(project.commit({ 'docs/bye.md': planText('bye') }, 'S6'), 'S6', '1 minor');
  ok(await project.integrate('S6'));
  await project.finished('S6', { Plan: 'docs/bye.md', Review: '1 minor', 'Open points': 'a minor finding' });
  await no('S6', 'not-acknowledged', /jorch ack S6/);
  await harness('S5').type('and then?');
  await harness('S5').endTurn();
  await no('S5', 'closure-needed', /wrote in S5 since its report/);
  await no('S1', 'not-reported', /S1 has no current report/); // the one that holds the job, as its question says today
});

test('by name, a run is refused, live or reopened, and a name that a plan has too', async (t) => {
  const project = await start(t, [], { 'p.md': planText(), 'q.md': planText('S3') });
  const { H, O, type, yes, refuses, launch, finish, close } = project;
  await launch();
  await type('close S2');
  await refuses(() => yes('S2', 'close S2'), 'not-a-talk', /jorch close S2 says what closes it/);
  await refuses(() => project.keep('S2', 'close S2'), 'unknown-session', /S2: no open session without a plan/);
  await finish();
  ok(await close('S2'));
  ok(await H('reopen', 'S2'));
  await type('close S2 again');
  await refuses(() => yes('S2', 'close S2 again'), 'not-a-talk', /jorch close S2 says what closes it/);
  await project.talk('S3', 'ONE');
  await O.type('close S3');
  await refuses(() => yes('S3', 'close S3'), 'ambiguous-name', /S3 is a plan too/);
});

test('a former orchestrator is closed by name, or announced alone under a number of its own', async (t) => {
  const project = await start(t, []);
  const { relieve, harness, say, stateOf, status } = project;
  await relieve('S1', 'S2');
  const N = harness('S2');
  const jorch = (...args) => N.jorch(...args);
  await N.type('close S1');
  await pause(5);
  assert.equal(ok(await jorch('gate', 'yes', 'S1', '--words', 'close S1')).stdout,
    'G1: closure given for S1.\nNext: run jorch close S1\n');
  ok(await jorch('close', 'S1'));
  assert.equal(await stateOf('S1'), 'closed');

  await relieve('S2', 'S3');
  const M = harness('S3');
  const announced = ok(await M.jorch('gate', 'ask', 'closure', '--session', 'S2', '--announce')).stdout;
  assert.match(announced, /^G2 is announced: .*\nClose S2, the former orchestrator\?.*\n.*holds "G2", "S2": /);
  assert.match(await status(), /next, for the orchestrator: G2 announces its closure already: ask nothing more/);
  await say('G2: S2.', M);
  await M.type('yes');
  await pause(5);
  ok(await M.jorch('gate', 'yes', 'G2', '--words', 'yes'));
  ok(await M.jorch('close', 'S2'));
  assert.equal(await stateOf('S2'), 'closed');
});

test('a former orchestrator kept open while its closure is announced: the line says that it is their choice', async (t) => {
  const project = await start(t, []);
  const { relieve, harness, status } = project;
  await relieve('S1', 'S2');
  const N = harness('S2');
  ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce'));
  await pause(5);
  await N.type('leave S1 open');
  await pause(5);
  ok(await N.jorch('gate', 'keep', 'S1', '--words', 'leave S1 open'));
  assert.match(await status(), /next, for the orchestrator: the human chose to keep it open \(G2\): ask nothing more/);
});

test('a hook that answers after free words about a former orchestrator leaves them their time', async (t) => {
  const project = await start(t, []);
  const { relieve, harness, say } = project;
  await relieve('S1', 'S2');
  const N = harness('S2');
  ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce'));
  await say('G1: S1.', N);
  const later = JSON.parse(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')).stdout);
  await pause(5);
  await N.answer(later, 'not yet');
  // As the harness does it: its hook runs, then the conversation says that a hook has answered.
  const [{ question }] = later.questions;
  const result = { ...later, answers: { [question]: 'Close it (Recommended)' }, annotations: {} };
  const { harness_id: id, attempt } = await project.session('S2');
  const { path } = (await project.rows('transcript')).find((row) => row.harness_id === id);
  const env = { ...project.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(attempt) };
  const payload = { session_id: id, transcript_path: path, hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' };
  const input = JSON.stringify({ ...payload, tool_input: later, tool_response: result, tool_use_id: 'toolu_hook' });
  ok(await project.jorch(['hook'], { env, input }));
  const content = [{ type: 'tool_result', tool_use_id: 'toolu_hook', content: 'answered' }];
  const row = { sessionId: id, timestamp: new Date().toISOString(), type: 'user', message: { role: 'user', content } };
  const permissionDecision = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  appendFileSync(path, `${JSON.stringify({ ...row, toolUseResult: result, permissionDecision })}\n`);
  await pause(5);
  await N.type('yes');
  await pause(5);
  refused(await N.jorch('gate', 'yes', 'G1', '--words', 'yes'), 'not-last', /answered about it since/);
  const [, gate] = await project.rows('gate');
  assert.deepEqual([gate.answer, gate.note, gate.decided_at > 0], [null, 'not yet', true]);
});

test('words written in a former orchestrator after its note, then a close by name to the present one: closed on that yes', async (t) => {
  const project = await start(t, []);
  const { O, ahead, relieve, harness, stateOf } = project;
  await O.type('close the finished ones yourself');
  await pause(5);
  ok(await ahead('close the finished ones yourself'));
  await relieve('S1', 'S2');
  await O.type('Wait, one more thing.');
  await pause(5);
  const N = harness('S2');
  refused(await N.jorch('close', 'S1'), 'closure-needed', /wrote in S1 after its note/);
  await N.type('close S1');
  await pause(5);
  ok(await N.jorch('gate', 'yes', 'S1', '--words', 'close S1'));
  ok(await N.jorch('close', 'S1'));
  assert.equal(await stateOf('S1'), 'closed');
});

test('with a yes ahead in force, an open announcement about a former orchestrator does not hold it back', async (t) => {
  const project = await start(t, []);
  const { relieve, harness, status } = project;
  await relieve('S1', 'S2');
  const N = harness('S2');
  ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce'));
  await pause(5);
  await N.type('close them yourself');
  await pause(5);
  ok(await N.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'close them yourself'));
  assert.match(await status(), /next, for the orchestrator: close it, on G2, the yes given ahead: jorch close S1\./);
  ok(await N.jorch('close', 'S1'));
  assert.equal(await project.stateOf('S1'), 'closed');
});

test('a question about two talks, or about a former orchestrator, closed without a choice, then a yes ahead: closed', async (t) => {
  const project = await start(t);
  const { O, ask, ahead, relieve, harness, stateOf } = project;
  await O.answer(await ask('--all'));
  await relieve('S1', 'S4');
  const N = harness('S4');
  await N.answer(JSON.parse(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')).stdout));
  await pause(5);
  await N.type('close them yourself');
  await pause(5);
  ok(await N.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'close them yourself'));
  for (const address of ['S2', 'S3', 'S1']) {
    ok(await N.jorch('close', address));
    assert.equal(await stateOf(address), 'closed');
  }
});

test('free words about a former orchestrator, whose question then lapses, keep it from the yes ahead and from a former yes',
  async (t) => {
    const project = await start(t, []);
    const { relieve, harness, stateOf } = project;
    await relieve('S1', 'S2');
    const N = harness('S2');
    await N.type('close S1');
    await pause(5);
    ok(await N.jorch('gate', 'yes', 'S1', '--words', 'close S1'));
    await N.answer(JSON.parse(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')).stdout), 'No, I still need it');
    await relieve('S2', 'S3'); // the question lapses
    const M = harness('S3');
    await M.type('close them yourself');
    await pause(5);
    const given = ok(await M.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'close them yourself')).stdout;
    assert.match(given, /\nS1 is left out: the last answer about it, G2, is no yes\.\n/);
    assert.doesNotMatch(given, /S2 is left out/);
    refused(await M.jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
    assert.equal(await stateOf('S1'), 'relieved');
    ok(await M.jorch('close', 'S2'));
  });

test('free words about a former orchestrator written without a time, before this version, still hold the yes ahead back',
  async (t) => {
    const project = await start(t, []);
    const { relieve, harness } = project;
    await relieve('S1', 'S2');
    seed(project.registry(), (tx) => tx.run(`INSERT INTO gate (session, type, repo, target, question, options, note, state)
      VALUES ('S2', 'closure', ?, 'S1', 'q', '[]', 'not yet', 'lapsed')`, project.repo));
    const N = harness('S2');
    await N.type('close them yourself');
    await pause(5);
    const given = ok(await N.jorch('gate', 'yes', 'closure', '--ahead', '--words', 'close them yourself')).stdout;
    assert.match(given, /\nS1 is left out: /);
    refused(await N.jorch('close', 'S1'), 'closure-needed');
  });

test('the yes given ahead in writing closes each finished session, before it or after, and says its end', async (t) => {
  const project = await start(t, ['ONE', 'TWO'], DOCUMENTS);
  const { O, type, ahead, close, talk, finished, stateOf, rows, closureLine, announce, notices, launch, framed } = project;
  await framed('S4', 'bye');
  await launch();
  await type('keep S3 open');
  ok(await project.keep('S3', 'keep S3 open'));
  await type('close the finished ones yourself until then');
  assert.equal(ok(await ahead('close the finished ones yourself until then', '--until', FAR)).stdout,
    `G3: yes given ahead, until ${FAR}: jorch gate withdraw G3 takes it back.
S3 is left out: the last answer about it, G2, is no yes.
Next: nothing to wait for: run each jorch close that jorch status gives, then those of the reports
`);
  assert.deepEqual((await notices('gate-decided')).at(-1).handled, 1);
  assert.equal(await closureLine('S2'), 'jorch close S2');
  assert.equal(await closureLine('S4'), 'jorch close S4');
  assert.match(await closureLine('S3'), /^refused: closure-needed: the human keeps S3 open/);
  await talk('S6', 'LATE');
  assert.match((await notices('report')).at(-1).text, /\nNext: jorch close S6, on G3, the yes given ahead$/);
  refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /S2 is left out: G3, the yes given ahead, closes it: /);
  for (const address of ['S2', 'S4', 'S6']) {
    ok(await close(address));
    assert.equal(await stateOf(address), 'closed');
  }
  assert.deepEqual((await rows('event')).filter(({ act }) => act === 'close').map(({ object, detail }) => [object, JSON.parse(detail)]),
    [['S2', { ahead: 3 }], ['S4', { ahead: 3 }], ['S6', { ahead: 3 }]]);
  // The one that they keep: not even after its new report, which is announced.
  await finished('S3', { Frictions: 'one more' });
  assert.match((await notices('report')).at(-1).text, /\nNext: jorch gate ask closure --all --announce, then say it, whatever runs$/);
  refused(await close('S3'), 'closure-needed');
  assert.match(await announce('--all'), /holds "G\d", "S3": /);
  assert.notEqual(await stateOf('S5'), 'closed', 'the run beside is untouched');
  refused(await O.jorch('close', 'S5'), 'not-reported');
});

test('a yes ahead: words written in a talk before the closure, or while its window is stopped, and its end, stop it',
  async (t) => {
    const project = await start(t, ['ONE', 'TWO', 'THREE']);
    const { type, ahead, close, harness, ends, stateOf, H, as } = project;
    await type('close them yourself');
    ok(await ahead('close them yourself', '--until', FAR));
    await harness('S2').type('not yet');
    await harness('S2').endTurn();
    refused(await close('S2'), 'closure-needed', /wrote: human/);
    // While the window is being stopped.
    const stopped = async (address, during) => {
      const { attempt } = await project.session('S1');
      const running = as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(attempt) })('close', address, { POINT: 'stop:SIGSTOP' });
      await until('the pause of the closure', () => / T /.test(readFileSync(`/proc/${running.child.pid}/stat`, 'utf8')));
      await during();
      running.child.kill('SIGCONT');
      return running;
    };
    refused(await stopped('S3', async () => {
      await harness('S3').type('wait');
      await harness('S3').endTurn();
    }), 'closure-needed');
    refused(await stopped('S4', () => H('gate', 'withdraw', 'G1')), 'closure-needed');
    assert.deepEqual([await stateOf('S3'), await stateOf('S4')], ['reported', 'reported']);
    await type('close them again');
    ok(await ahead('close them again', '--until', FAR));
    await ends(2, 0);
    refused(await close('S4'), 'closure-needed');
    // Passed while the window is being stopped, it goes on: the end is read when the closing starts.
    await type('once more, close them');
    ok(await ahead('once more, close them', '--until', FAR));
    ok(await stopped('S4', () => ends(3, 0)));
    assert.equal(await stateOf('S4'), 'closed');
  });

test('one message never gives the yes ahead twice, nor after a withdrawal, nor a past end', async (t) => {
  const project = await start(t, []);
  const { H, type, ahead, refuses } = project;
  await type('close them yourself');
  await refuses(() => ahead('close them yourself', '--until', '2000-01-01T00:00:00Z'), 'bad-end');
  await refuses(() => ahead('close them yourself', '--until', 'soon'), 'bad-end');
  ok(await ahead('close them yourself'));
  await refuses(() => ahead('close them yourself'), 'not-last', /G1 was asked, given or taken back since that message/);
  ok(await H('gate', 'withdraw', 'G1'));
  await refuses(() => ahead('close them yourself'), 'not-last');
  assert.equal((await project.O.jorch('gate', 'yes', 'S2', '--ahead', '--words', 'x')).code, 2);
  assert.equal((await project.O.jorch('gate', 'yes', 'closure', '--until', FAR, '--words', 'x')).code, 2);
  assert.equal((await project.O.jorch('gate', 'keep', 'G1', '--keep', 'S2', '--words', 'x')).code, 2);
});

test('a yes ahead typed before the former one is withdrawn is not given after', async (t) => {
  const project = await start(t, []);
  const { H, type, ahead, refuses, notices } = project;
  await type('close them yourself');
  ok(await ahead('close them yourself'));
  await type('close them yourself, I said');
  ok(await H('gate', 'withdraw', 'G1'));
  await refuses(() => ahead('close them yourself, I said'), 'not-last');
  assert.deepEqual((await notices('gate-lapsed')).map(({ object, handled }) => [object, handled]), [['G1', 1]]);
  await type('yes, close them yourself');
  ok(await ahead('yes, close them yourself'));
});

test('a question ahead that keeps no time of its free words, or of being asked again, sends to the question', async (t) => {
  const project = await start(t, []);
  const { O, type, ask, ahead, refuses } = project;
  await type('close them');
  const question = await ask('--ahead');
  await refuses(() => ahead('close them'), 'not-last', /was asked, given or taken back since/); // asked after the message
  await O.answer(question);
  await type('close them yourself'); // asked once, no choice: a later message counts
  await ask('--ahead'); // the same, asked again
  await refuses(() => ahead('close them yourself'), 'not-last', /jorch gate ask closure --ahead/);
  await O.answer(question, 'Let me think.');
  await type('yes, close them yourself');
  await refuses(() => ahead('yes, close them yourself'), 'not-last');
  await O.answer(question, 'Ask me each time');
  ok(await project.H('gate', 'list'));
  await type('no, close them yourself');
  ok(await ahead('no, close them yourself'));
  // Asked before the message and answered after it: taken back since.
  const other = await ask('--ahead');
  await type('once more, close them yourself');
  await O.answer(other, 'Ask me each time');
  ok(await project.H('gate', 'list'));
  await refuses(() => ahead('once more, close them yourself'), 'not-last', /was asked, given or taken back since/);
});

test('a question ahead answered in words, asked only once, sends to the question', async (t) => {
  const project = await start(t, []);
  const { O, type, ask, ahead, refuses } = project;
  const question = await ask('--ahead');
  await pause(5);
  await type('close them yourself');
  await O.answer(question, 'Let me think.');
  await refuses(() => ahead('close them yourself'), 'not-last', /keeps no time of it/);
});

test('a question ahead asked once and closed without a choice does not refuse a later message', async (t) => {
  const project = await start(t, []);
  const { O, type, ask, ahead } = project;
  await O.answer(await ask('--ahead'));
  await pause(5);
  await type('close them yourself');
  ok(await ahead('close them yourself'));
});

test('the question ahead says which sessions it leaves out', async (t) => {
  const project = await start(t);
  const { type, keep, ask } = project;
  await type('keep S3');
  ok(await keep('S3', 'keep S3'));
  const { questions: [{ question }] } = await ask('--ahead');
  assert.match(question, /^From now on, close each finished talk or framing, .*\nS3 is left out: the last answer about it, G1, is no yes\.$/s);
});

test('a no to an announcement: its number keeps them all and takes no yes any more', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, refuses, closureLine, gates } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('no');
  assert.equal(ok(await keep('G1', 'no')).stdout,
    'Kept open on their words: S2, S3. No yes given before or ahead closes what is kept.\n');
  assert.deepEqual(await gates(), ['G1 decided null']);
  await refuses(() => yes('G1', 'no'), 'gate-over');
  for (const address of ['S2', 'S3']) assert.match(await closureLine(address), /the human keeps S\d open \(G1\)/);
  refused(await project.O.jorch('gate', 'ask', 'closure', '--all', '--announce'), 'nothing-to-close',
    /keeps it open \(G1\): on their words, jorch gate ask closure --session S2 --announce/);
});

test('the number of a closure that is asked, not announced, keeps nothing', async (t) => {
  const project = await start(t);
  const { type, ask, keep, refuses } = project;
  await ask('--all');
  await type('no');
  await refuses(() => keep('G1', 'no'), 'unknown-gate', /G1 is not a closure that this session has announced/);
  // Nor that of a yes given ahead, and a message that holds a secret gives nothing.
  await type('close them yourself');
  ok(await project.ahead('close them yourself'));
  await refuses(() => keep('G2', 'close them yourself'), 'unknown-gate');
  await type(`keep S2\nghp_${'a'.repeat(36)}`);
  await refuses(() => keep('S2', 'keep S2'), 'secret');
});

test('"yes" then "no, wait": the number keeps what is not closed, and the order to close is over', async (t) => {
  const project = await start(t, ['ONE', 'TWO', 'THREE']);
  const { announce, type, say, yes, keep, close, notices, stateOf } = project;
  await announce('--all');
  await say('G1: S2, S3, S4.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await close('S2'));
  await type('no, wait, not S3');
  ok(await keep('S3', 'no, wait, not S3'));
  assert.equal((await notices('gate-decided'))[0].handled, 0, 'S4 is left to close');
  await type('no, wait');
  assert.match(ok(await keep('G1', 'no, wait')).stdout, /^Kept open on their words: S3, S4\./);
  assert.equal((await notices('gate-decided'))[0].handled, 1);
  for (const address of ['S3', 'S4']) refused(await close(address), 'closure-needed');
  assert.equal(await stateOf('S3'), 'reported');
});

test('"yes" to an announcement, then its number is kept before any closure: nothing is closed', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, notices } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  await type('no');
  ok(await keep('G1', 'no'));
  for (const address of ['S2', 'S3']) refused(await close(address), 'closure-needed');
  assert.equal((await notices('gate-decided'))[0].handled, 1);
});

test('keep takes a former orchestrator and a talk in one call, after a yes to the former one or without any', async (t) => {
  for (const agreed of [true, false]) {
    const project = await start(t, []);
    const { relieve, harness, talk, stateOf } = project;
    await relieve('S1', 'S2');
    await talk('S3', 'ONE');
    const N = harness('S2');
    const say = async (text) => {
      await N.type(text);
      await pause(5);
    };
    if (agreed) {
      await say('close S1');
      ok(await N.jorch('gate', 'yes', 'S1', '--words', 'close S1'));
    }
    await say('keep S1 and S3');
    assert.match(ok(await N.jorch('gate', 'keep', 'S1,S3', '--words', 'keep S1 and S3')).stdout, /: S1, S3\./);
    refused(await N.jorch('close', 'S1'), 'closure-needed', /has not agreed/);
    refused(await N.jorch('close', 'S3'), 'closure-needed', /keeps S3 open/);
    assert.match(ok(await N.jorch('takeover')).stdout, /former orchestrator S1: the human chose to keep it open \(G\d\)/);
    assert.deepEqual([await stateOf('S1'), await stateOf('S3')], ['relieved', 'reported']);
  }
});

test('keep takes a session that has not reported yet, and no yes ahead closes it after its report', async (t) => {
  const project = await start(t, []);
  const { H, type, keep, ahead, finished, close, refuses } = project;
  ok(await H('talk', 'ONE'));
  await until('the talk', async () => (await project.session('S2')).turn === 1);
  await type('leave S2 alone');
  await refuses(() => keep('S9', 'leave S2 alone'), 'unknown-session', /S9/);
  await refuses(() => keep('G9', 'leave S2 alone'), 'unknown-gate');
  ok(await keep('S2', 'leave S2 alone'));
  await finished('S2');
  await type('close them yourself');
  ok(await ahead('close them yourself'));
  refused(await close('S2'), 'closure-needed');
});

test('one message with the go of a plan and the closure of the framing that bears its name: a bare "yes" gives both', async (t) => {
  const project = await start(t, [], { 'jorch.json': DOCUMENTS['jorch.json'], 'p.md': planText() });
  const { O, announce, say, type, yes, framed } = project;
  await framed('S2', 'hello');
  ok(await O.jorch('gate', 'ask', 'go', 'p.md', '--announce'));
  await announce('--all');
  await say('G1: plan hello is ready. G2: S2 HELLO has framed it. "Yes" does both.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await yes('G2', 'yes'));
});

test('a "yes" to G1 typed before a report makes G2 is still taken', async (t) => {
  const project = await start(t, ['ONE']);
  const { announce, type, say, yes, talk, close, stateOf } = project;
  await announce('--all');
  await say('G1: S2.');
  await type('yes');
  await talk('S3', 'TWO');
  assert.match(await announce('--all'), /^G2 /);
  ok(await yes('G1', 'yes'));
  ok(await close('S2'));
  assert.deepEqual([await stateOf('S2'), await stateOf('S3')], ['closed', 'reported']);
});

test('"close them all but S3", then a new report of S3: no yes ahead closes it, given before or after', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, ahead, close, finished, notices } = project;
  await type('close the finished ones yourself');
  ok(await ahead('close the finished ones yourself'));
  await announce('--session', 'S2,S3');
  await say('G2: S2, S3.');
  await type('close them all but S3');
  ok(await yes('G2', 'close them all but S3', '--keep', 'S3'));
  ok(await close('S2'));
  await finished('S3', { Frictions: 'one more' });
  assert.match((await notices('report')).at(-1).text, /\nNext: jorch gate ask closure --all --announce/);
  refused(await close('S3'), 'closure-needed', /waits for the yes of the human/);
  await type('close them yourself again');
  assert.match(ok(await ahead('close them yourself again')).stdout, /\nS3 is left out: the last answer about it, G2, is no yes\./);
  refused(await close('S3'), 'closure-needed');
});

test('an announcement still open does not hold the yes ahead back, and an answer not judged yet does', async (t) => {
  const project = await start(t);
  const { O, H, announce, type, ahead, close, ask, stateOf } = project;
  await announce('--session', 'S2');
  await type('close them yourself');
  ok(await ahead('close them yourself'));
  ok(await close('S2'));
  assert.equal(await stateOf('S2'), 'closed');
  await O.answer(await ask('--session', 'S3'), 'Keep them open');
  refused(await close('S3'), 'closure-needed');
  ok(await H('gate', 'list'));
  refused(await close('S3'), 'closure-needed', /keeps S3 open/);
});

test('--all --keep --announce: the text holds the address of the one kept too, which the yes leaves open', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, close, refuses, closureLine } = project;
  assert.match(await announce('--all', '--keep', 'S3'), /S3 stays open\.\n.*holds "G1", "S2", "S3": /);
  await say('G1: S2.');
  await type('yes');
  await refuses(() => yes('G1', 'yes'), 'not-shown');
  await say('G1: S2 can be closed, S3 stays.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await close('S2'));
  assert.match(await closureLine('S3'), /the human keeps S3 open \(G1\)/);
});

test('words typed before an announcement and recorded after it count for it', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep } = project;
  await type('leave S3 open');
  await announce('--all');
  ok(await keep('S3', 'leave S3 open'));
  await say('G1: S2, S3.');
  await type('yes');
  assert.match(ok(await yes('G1', 'yes')).stdout, /closure given for S2\.\nS3 is left out: .*\(G2\)\./);
});

test('words typed before an announcement and recorded by its number have its row alone', async (t) => {
  const { announce, type, keep, gates, closureLine } = await start(t);
  await type('leave them open');
  await announce('--all');
  ok(await keep('G1', 'leave them open'));
  assert.deepEqual(await gates(), ['G1 decided null']);
  for (const address of ['S2', 'S3']) assert.match(await closureLine(address), new RegExp(`the human keeps ${address} open \\(G1\\)`));
});

test('a no to an older announcement, given after the text of a later one, is left out of the later one', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, gates } = project;
  await announce('--session', 'S3');
  await announce('--all');
  await say('G2: S2 and S3. G1 was about S3.');
  await type('no to G1');
  ok(await keep('G1', 'no to G1'));
  await type('yes to G2');
  assert.match(ok(await yes('G2', 'yes to G2')).stdout, /closure given for S2\.\nS3 is left out: .*\(G1\)\./);
  assert.deepEqual(await gates(), ['G1 decided null', 'G2 decided close']);
});

// What a keep of S3 leaves of a yes about S2 and S3: S2 alone is ordered and closes.
async function keptIn({ notices, closureLine, refuses, close }, gate) {
  assert.match(await closureLine('S3'), /the human keeps S3 open/);
  await refuses(() => close('S3'), 'closure-needed', /keeps S3 open/);
  const last = (await notices('gate-decided')).filter(({ handled }) => !handled).at(-1);
  assert.deepEqual([last.object, last.text.split('\n')[1]], [gate, 'Next: run jorch close S2']);
  ok(await close('S2'));
}

// What a keep leaves of a yes to G1 about S2 and S3: the list, the notice, and what may be closed.
async function keptS3(project) {
  const { rows, notices, close, stateOf, refuses, closureLine } = project;
  assert.partialDeepStrictEqual((await rows('gate'))[0], { state: 'decided', decision: 'close', target: 'S2' });
  assert.partialDeepStrictEqual((await notices('gate-decided')).find(({ object }) => object === 'G1'),
    { object: 'G1', handled: 0, text: 'G1 (closure, S1): "yes"\nNext: run jorch close S2' });
  assert.match(await closureLine('S3'), /the human keeps S3 open/);
  await refuses(() => close('S3'), 'closure-needed');
  ok(await close('S2'));
  assert.equal((await notices('gate-decided')).find(({ object }) => object === 'G1').handled, 1);
  assert.equal(await stateOf('S3'), 'reported');
}

test('"leave S3 open" then "yes": S3 stays open and unordered, whichever of the two is recorded first', async (t) => {
  for (const keepFirst of [true, false]) {
    const project = await start(t);
    const { announce, type, say, yes, keep } = project;
    await announce('--all');
    await say('G1: S2, S3.');
    await type('leave S3 open');
    await type('yes');
    const kept = async () => ok(await keep('S3', 'leave S3 open'));
    if (keepFirst) await kept();
    ok(await yes('G1', 'yes'));
    if (!keepFirst) await kept();
    await keptS3(project);
  }
});

test('"leave S3 open" typed after the yes, recorded before any closure: the notice orders S2 alone', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  await type('leave S3 open');
  ok(await keep('S3', 'leave S3 open'));
  await keptS3(project);
});

test('"no" then "yes", the yes recorded first: the number of the no keeps them all', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, refuses, rows, notices, closureLine } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('no');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await keep('G1', 'no'));
  assert.partialDeepStrictEqual((await rows('gate'))[0], { state: 'decided', decision: null, target: 'S2 S3' });
  assert.equal((await notices('gate-decided'))[0].handled, 1);
  for (const address of ['S2', 'S3']) {
    await refuses(() => close(address), 'closure-needed');
    assert.match(await closureLine(address), /the human keeps S\d open/);
  }
  await refuses(() => yes('G1', 'yes'), 'gate-over');
});

test('a former orchestrator kept by words typed before the yes stays open, in both orders, by address and by number', async (t) => {
  for (const name of ['S1', 'G1']) {
    for (const keepFirst of [true, false]) {
      const project = await start(t, []);
      const { relieve, harness, say, stateOf } = project;
      await relieve('S1', 'S2');
      const N = harness('S2');
      ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce'));
      await say('G1: S1.', N);
      for (const words of ['leave it open', 'yes']) {
        await N.type(words);
        await pause(5);
      }
      const kept = async () => ok(await N.jorch('gate', 'keep', name, '--words', 'leave it open'));
      const given = () => N.jorch('gate', 'yes', 'G1', '--words', 'yes');
      if (keepFirst) {
        await kept();
        refused(await given(), name === 'G1' ? 'gate-over' : 'not-last');
      } else {
        ok(await given());
        await kept();
        assert.equal((await project.notices('gate-decided'))[0].handled, 1);
      }
      refused(await N.jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
      assert.equal(await stateOf('S1'), 'relieved');
    }
  }
});

test('words that keep, typed before a yes ahead and a yes to the announcement, recorded last: neither closes', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, ahead } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('leave S3 open');
  await type('yes');
  await type('close the finished ones yourself');
  ok(await ahead('close the finished ones yourself'));
  ok(await yes('G1', 'yes'));
  ok(await keep('S3', 'leave S3 open'));
  await keptS3(project);
});

test('two yeses to what was announced before the words: the keep takes the session out of both', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, refuses, rows } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  await announce('--session', 'S3'); // announced once the first yes was typed
  await say('G2: S3.');
  await type('leave S3 open');
  await type('yes to S3');
  ok(await yes('G2', 'yes to S3'));
  ok(await keep('S3', 'leave S3 open'));
  assert.deepEqual((await rows('gate')).slice(0, 2).map(({ target, decision }) => [target, decision]),
    [['S2', 'close'], ['S3', null]]);
  await refuses(() => close('S3'), 'closure-needed');
});

test('keep is refused when a later yes names the session, also after an announcement made and answered since the words', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, refuses, stateOf } = project;
  await type('leave S3 open');
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  await type('close S3');
  ok(await yes('S3', 'close S3'));
  await refuses(() => keep('S3', 'leave S3 open'), 'not-last', /S3 is left out: G2 is a yes about it, given with these words or later/);
  ok(await close('S3'));
  assert.equal(await stateOf('S3'), 'closed');
});

test('a yes to a question on screen, asked and answered after the words, closes the session that they kept', async (t) => {
  const project = await start(t);
  const { O, ask, type, keep, refuses, close } = project;
  await type('leave S3 open');
  await O.answer(await ask('--all'), 'Close them (Recommended)');
  refused(await keep('S3', 'leave S3 open'), 'not-last', /S3 is left out: G1 is a yes about it/); // which also judges the answer
  await refuses(() => keep('S3', 'leave S3 open'), 'not-last');
  ok(await close('S3'));
});

// The words come first, then a yes that names the session or answers a question on screen, then a yes to an announcement: whatever
// the moment when the words are recorded, the session closes, and the later yes keeps it in its list and in its notice.
test('a yes by name or on screen after the words closes the session, also under a later yes to an announcement', async (t) => {
  for (const kind of ['by name', 'on screen']) {
    for (const recorded of ['first', 'between the yeses', 'last', 'last, by the number of the announcement']) {
      const project = await start(t);
      const { O, announce, ask, type, say, yes, keep, close, rows, notices, stateOf, closureLine } = project;
      await type('leave S3 open');
      if (recorded === 'first') ok(await keep('S3', 'leave S3 open'));
      if (kind === 'by name') {
        await type('close S3');
        ok(await yes('S3', 'close S3'));
      } else {
        await O.answer(await ask('--session', 'S3'), 'Close them (Recommended)');
        await project.status(); // which judges the answer
        await pause(5);
      }
      const direct = `G${(await rows('gate')).at(-1).id}`;
      const refusal = new RegExp(`S3 is left out: ${direct} is a yes about it, given with these words or later`);
      if (recorded === 'between the yeses') await project.refuses(() => keep('S3', 'leave S3 open'), 'not-last', refusal);
      const [announced] = /^G\d+/.exec(await announce('--session', 'S2,S3'));
      await say(`${announced}: S2, S3.`);
      await type('yes');
      ok(await yes(announced, 'yes'));
      const byNumber = recorded.endsWith('announcement');
      if (recorded === 'last') await project.refuses(() => keep('S3', 'leave S3 open'), 'not-last', refusal);
      if (byNumber) {
        const { stdout } = ok(await keep(announced, 'leave S3 open'));
        assert.match(stdout, /^Kept open on their words: S2\. /);
        assert.match(stdout, refusal);
      }
      const told = (await notices('gate-decided')).filter(({ handled }) => !handled).map(({ object, text }) => [object, text.split('\n')[1]]);
      assert.deepEqual(told, [[direct, 'Next: run jorch close S3'],
        [announced, `Next: run ${byNumber ? '' : 'jorch close S2, then '}jorch close S3`]]);
      assert.equal(await closureLine('S3'), 'jorch close S3');
      ok(await close('S3'));
      assert.equal(await stateOf('S3'), 'closed');
      if (byNumber) refused(await close('S2'), 'closure-needed', /keeps S2 open/);
      else ok(await close('S2'));
    }
  }
});

test('the same for a former orchestrator, by its address and by the number of the announcement', async (t) => {
  for (const kind of ['by name', 'on screen']) {
    for (const name of ['S1', 'G2']) {
      const project = await start(t, []);
      const { relieve, harness, say, stateOf, status, notices } = project;
      await relieve('S1', 'S2');
      const N = harness('S2');
      const type = async (text) => {
        await N.type(text);
        await pause(5);
      };
      await type('leave it open');
      if (kind === 'by name') {
        await type('close S1');
        ok(await N.jorch('gate', 'yes', 'S1', '--words', 'close S1'));
      } else {
        await N.answer(JSON.parse(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')).stdout), 'Close it (Recommended)');
        await status(); // which judges the answer
        await pause(5);
      }
      ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce'));
      await say('G2: S1.', N);
      await type('yes');
      ok(await N.jorch('gate', 'yes', 'G2', '--words', 'yes'));
      await project.refuses(() => N.jorch('gate', 'keep', name, '--words', 'leave it open'), 'not-last', /S1 is left out: G1 is a yes about it/);
      assert.deepEqual((await notices('gate-decided')).filter(({ handled }) => !handled).map(({ object }) => object), ['G1', 'G2']);
      assert.match(await status(), /next, for the orchestrator: close it, on G2, the yes of the human: jorch close S1/);
      ok(await N.jorch('close', 'S1'));
      assert.equal(await stateOf('S1'), 'closed');
    }
  }
});

// "leave S3 open", "close S3", "no, keep it", then a yes to an announcement: the last words about S3 alone win.
test('a second keep, later than the yes by name, wins, whichever of the two is recorded first', async (t) => {
  for (const secondFirst of [true, false]) {
    const project = await start(t);
    const { announce, type, say, yes, keep } = project;
    await announce('--all');
    await say('G1: S2, S3.');
    await type('leave S3 open');
    await type('close S3');
    await type('no, keep it');
    ok(await yes('S3', 'close S3'));
    await announce('--session', 'S3,S2');
    await say('G3: S2, S3.');
    await type('yes');
    ok(await yes('G3', 'yes'));
    const kept = async () => assert.match(ok(await keep('S3', 'no, keep it')).stdout, /^Kept open on their words: S3\. /);
    if (secondFirst) {
      await kept();
      assert.match(ok(await keep('S3', 'leave S3 open')).stdout, /^Kept open on their words: S3\. /);
    } else {
      await project.refuses(() => keep('S3', 'leave S3 open'), 'not-last', /G2 is a yes about it/);
      await kept();
    }
    await keptIn(project, 'G3');
  }
});

// `--keep` leaves the yes by name as it was, with its session in its list: it is the choice since that takes it out of force.
test('a yes by name counts no more once the human has kept its session with --keep, also under a yes given since', async (t) => {
  for (const again of [false, true]) {
    const project = await start(t);
    const { announce, type, say, yes, keep } = project;
    await type('leave S3 open');
    await type('close S3');
    ok(await yes('S3', 'close S3'));
    await announce('--session', 'S2,S3');
    await say('G2: S2, S3.');
    await type('yes but not S3');
    ok(await yes('G2', 'yes but not S3', '--keep', 'S3'));
    if (again) {
      await announce('--session', 'S2,S3');
      await say('G3: S2, S3.');
      await type('yes');
      ok(await yes('G3', 'yes'));
    }
    assert.match(ok(await keep('S3', 'leave S3 open')).stdout, /^Kept open on their words: S3\. [^\n]*\n$/);
    await keptIn(project, again ? 'G3' : 'G2');
  }
});

test('a yes by name typed before the words does not close the session under a later yes to an announcement', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep } = project;
  await type('close S3');
  ok(await yes('S3', 'close S3'));
  await type('no, wait');
  await announce('--session', 'S2,S3');
  await say('G2: S2, S3.');
  await type('yes');
  ok(await yes('G2', 'yes'));
  assert.match(ok(await keep('S3', 'no, wait')).stdout, /^Kept open on their words: S3\. [^\n]*\n$/);
  await keptIn(project, 'G2');
});

// Free words to a question hold the yes back and are no choice: they do not put the former words above it.
test('a yes by name held back by words stays above the words that keep, whichever is recorded first', async (t) => {
  for (const keepFirst of [true, false]) {
    const project = await start(t);
    const { O, ask, announce, type, say, yes, keep, close, closureLine } = project;
    await type('leave S3 open');
    if (keepFirst) ok(await keep('S3', 'leave S3 open'));
    await type('close S3');
    ok(await yes('S3', 'close S3'));
    await O.answer(await ask('--session', 'S3'), 'what is left in it?');
    await project.status(); // which judges the answer
    await pause(5);
    if (!keepFirst) await project.refuses(() => keep('S3', 'leave S3 open'), 'not-last', /G1 is a yes about it/);
    assert.match(await closureLine('S3'), new RegExp(`the yes of G${keepFirst ? 2 : 1} is held back`));
    const [announced] = /^G\d+/.exec(await announce('--session', 'S3'));
    await say(`${announced}: S3.`);
    await type('yes');
    ok(await yes(announced, 'yes'));
    if (!keepFirst) await project.refuses(() => keep('S3', 'leave S3 open'), 'not-last', /G1 is a yes about it/);
    ok(await close('S3'));
  }
});

// D2: the words come before the text of the announcement, and are recorded after it.
test('"leave S3 open", then S3 is announced, then "yes": S3 stays open, whichever of the two is recorded first', async (t) => {
  for (const keepFirst of [true, false]) {
    const project = await start(t);
    const { announce, type, say, yes, keep, close } = project;
    await type('leave S3 open');
    await announce('--all');
    await say('G1: S2, S3.');
    await type('yes');
    const kept = async () => assert.match(ok(await keep('S3', 'leave S3 open')).stdout, /^Kept open on their words: S3\. [^\n]*\n$/);
    if (keepFirst) await kept();
    assert.match(ok(await yes('G1', 'yes')).stdout, keepFirst ? /closure given for S2\.\nS3 is left out: / : /closure given for S2, S3\./);
    if (!keepFirst) await kept();
    await keptS3(project);
    refused(await close('S3'), 'closure-needed');
  }
});

test('the same by the number of the announcement: both stay open, and nothing orders their closure', async (t) => {
  for (const keepFirst of [true, false]) {
    const project = await start(t);
    const { announce, type, say, yes, keep, close, refuses, notices, closureLine } = project;
    await type('leave them open');
    await announce('--all');
    await say('G1: S2, S3.');
    await type('yes');
    if (!keepFirst) ok(await yes('G1', 'yes'));
    assert.match(ok(await keep('G1', 'leave them open')).stdout, /^Kept open on their words: S2, S3\. /);
    if (keepFirst) await refuses(() => yes('G1', 'yes'), 'gate-over');
    assert.deepEqual((await notices('gate-decided')).filter(({ handled }) => !handled), []);
    for (const address of ['S2', 'S3']) {
      await refuses(() => close(address), 'closure-needed');
      assert.match(await closureLine(address), /the human keeps S\d open/);
    }
  }
});

test('words that keep, typed before the announcement: a session that its yes has closed meanwhile is not kept, the other is', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, refuses, stateOf } = project;
  await type('leave them open');
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await close('S3'));
  await refuses(() => keep('S3', 'leave them open'), 'unknown-session');
  assert.match(ok(await keep('G1', 'leave them open')).stdout, /^Kept open on their words: S2\. /);
  await refuses(() => close('S2'), 'closure-needed');
  assert.deepEqual([await stateOf('S2'), await stateOf('S3')], ['reported', 'closed']);
});

test('a no to G1 recorded after G2 is announced leaves its session out of a yes to G2, by its number as by its address', async (t) => {
  for (const name of ['G1', 'S2']) {
    for (const keepFirst of [true, false]) {
      const project = await start(t);
      const { announce, type, say, yes, keep, close, refuses, stateOf, closureLine, notices } = project;
      await announce('--session', 'S2');
      await say('G1: S2.');
      await type('no');
      await announce('--all');
      await say('G2: S2, S3.');
      await type('yes');
      const kept = async () => ok(await keep(name, 'no'));
      if (keepFirst) await kept();
      const { stdout } = ok(await yes('G2', 'yes'));
      assert.match(stdout, keepFirst ? /^G2: closure given for S3\.\nS2 is left out: the human has answered about it since \(G3\)\.\nNext: run jorch close S3\n$/
        : /^G2: closure given for S2, S3\.\n/);
      if (!keepFirst) await kept();
      await refuses(() => close('S2'), 'closure-needed');
      assert.match(await closureLine('S2'), /the human keeps S2 open/);
      const told = (await notices('gate-decided')).filter(({ handled }) => !handled).map(({ text }) => text);
      assert.deepEqual(told, ['G2 (closure, S1): "yes"\nNext: run jorch close S3']);
      ok(await close('S3'));
      assert.deepEqual([await stateOf('S2'), await stateOf('S3')], ['reported', 'closed']);
    }
  }
});

test('a former orchestrator is kept in the same two cases, by number and by address, in both orders', async (t) => {
  for (const words of ['before the announcement', 'about an older announcement']) {
    for (const name of ['S1', 'G1']) {
      for (const keepFirst of [true, false]) {
        const project = await start(t, []);
        const { relieve, harness, say, stateOf, status, notices } = project;
        await relieve('S1', 'S2');
        const N = harness('S2');
        const announce = async (gate) => assert.match(
          ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce')).stdout, new RegExp(`^${gate} is announced`));
        const type = async (text) => {
          await N.type(text);
          await pause(5);
        };
        let gate = 'G1';
        if (words === 'about an older announcement') {
          await announce('G1');
          await say('G1: S1.', N);
        }
        await type('leave it open');
        if (words === 'about an older announcement') {
          ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1')); // a question closes the number of the announcement
          gate = 'G3';
        }
        await announce(gate);
        await say(`${gate}: S1.`, N);
        await type('yes');
        const kept = async () => ok(await N.jorch('gate', 'keep', name, '--words', 'leave it open'));
        const given = () => N.jorch('gate', 'yes', gate, '--words', 'yes');
        if (keepFirst) {
          await kept();
          refused(await given(), name === gate ? 'gate-over' : 'not-last');
        } else {
          ok(await given());
          await kept();
        }
        refused(await N.jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
        assert.deepEqual((await notices('gate-decided')).filter(({ handled }) => !handled), []);
        assert.match(await status(), /next, for the orchestrator: the human chose to keep it open \(G\d\): ask nothing more/);
        assert.equal(await stateOf('S1'), 'relieved');
      }
    }
  }
});

// The keep empties the yes to G1, which stays an answer about S3, later than the words and older than G2.
test('words that take a whole older yes back, recorded after G2 is announced, leave their session out of a yes to G2', async (t) => {
  for (const [name, list] of [['G1', 'S2,S3'], ['S2,S3', 'S2,S3'], ['G1', 'S3'], ['S3', 'S3']]) {
    for (const typed of ['before G1', 'after G1']) {
      const project = await start(t, ['ONE', 'TWO', 'THREE']);
      const { announce, type, say, yes, keep, close, refuses, rows, notices, closureLine, stateOf } = project;
      if (typed === 'before G1') await type('no, leave it open');
      await announce('--session', list);
      await say(`G1: ${list}.`);
      if (typed === 'after G1') await type('no, leave it open');
      await type('yes');
      ok(await yes('G1', 'yes'));
      await announce('--session', 'S3,S4');
      await say('G2: S3, S4.');
      ok(await keep(name, 'no, leave it open'));
      const kept = (await rows('gate')).at(-1).id; // the row of S3, the last of the list
      assert.partialDeepStrictEqual((await rows('gate'))[0], { state: 'decided', decision: null });
      await type('yes, go');
      assert.equal(ok(await yes('G2', 'yes, go')).stdout, `G2: closure given for S4.
S3 is left out: the human has answered about it since (G${kept}).\nNext: run jorch close S4\n`);
      await refuses(() => close('S3'), 'closure-needed', /keeps S3 open/);
      assert.match(await closureLine('S3'), /the human keeps S3 open/);
      assert.deepEqual((await notices('gate-decided')).filter(({ handled }) => !handled).map(({ text }) => text),
        ['G2 (closure, S1): "yes, go"\nNext: run jorch close S4']);
      ok(await close('S4'));
      assert.deepEqual([await stateOf('S3'), await stateOf('S4')], ['reported', 'closed']);
    }
  }
});

test('the same for a former orchestrator: the yes to G2 is refused, and a new announcement takes one', async (t) => {
  for (const name of ['G1', 'S1']) {
    for (const typed of ['before G1', 'after G1']) {
      const project = await start(t, []);
      const { relieve, harness, say, stateOf, status, refuses } = project;
      await relieve('S1', 'S2');
      const N = harness('S2');
      const announce = async (gate) => {
        assert.match(ok(await N.jorch('gate', 'ask', 'closure', '--session', 'S1', '--announce')).stdout, new RegExp(`^${gate} is announced`));
        await say(`${gate}: S1.`, N);
      };
      const type = async (text) => {
        await N.type(text);
        await pause(5);
      };
      if (typed === 'before G1') await type('leave it open');
      await announce('G1');
      if (typed === 'after G1') await type('leave it open');
      await type('yes');
      ok(await N.jorch('gate', 'yes', 'G1', '--words', 'yes'));
      await announce('G2');
      ok(await N.jorch('gate', 'keep', name, '--words', 'leave it open'));
      await type('yes, go');
      await refuses(() => N.jorch('gate', 'yes', 'G2', '--words', 'yes, go'), 'not-last', /S1 is left out: .* since \(G3\)/);
      await refuses(() => N.jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
      await announce('G4'); // the list of G2, under a new number
      assert.equal(await stateOf('S1'), 'relieved');
      await type('yes, close it');
      ok(await N.jorch('gate', 'yes', 'G4', '--words', 'yes, close it'));
      assert.match(await status(), /close it, on G4, the yes of the human/);
      ok(await N.jorch('close', 'S1'));
      assert.equal(await stateOf('S1'), 'closed');
    }
  }
});

test('nor does "yes but not S3", nor free words, nor a later keep hide words recorded after G2 is announced', async (t) => {
  // `since`: also words typed after G2 and recorded first. Two answers count then, and the last one is told: G3 in each case.
  for (const [hiding, since] of [['yes but not S3'], ['what is left in it?'], ['still open, please'], ['still open, please', 'no, not S3']]) {
    const project = await start(t, ['ONE', 'TWO', 'THREE']);
    const { O, ask, announce, type, say, yes, keep, close, refuses } = project;
    await type('leave S3 open');
    if (hiding === 'yes but not S3') {
      await announce('--session', 'S2,S3');
      await say('G1: S2, S3.');
      await type(hiding);
      ok(await yes('G1', hiding, '--keep', 'S3'));
    } else if (hiding === 'what is left in it?') {
      await O.answer(await ask('--session', 'S3'), hiding);
      await project.status(); // which judges the answer
      await pause(5);
    } else {
      await type(hiding);
      ok(await keep('S3', hiding));
    }
    await announce('--session', 'S3,S4');
    await say('G2: S3, S4.');
    if (since) {
      await type(since);
      ok(await keep('S3', since));
    }
    ok(await keep('S3', 'leave S3 open'));
    await type('yes');
    assert.match(ok(await yes('G2', 'yes')).stdout, /closure given for S4\.\nS3 is left out: .* since \(G3\)\./);
    await refuses(() => close('S3'), 'closure-needed');
  }
});

test('--keep on the number of a go is refused, and the go is not given', async (t) => {
  const project = await start(t, ['ONE']);
  const { O, say, type, yes, refuses, plan } = project;
  ok(await O.jorch('gate', 'ask', 'go', 'p.md', '--announce'));
  await say('G1: plan hello is ready.');
  await type('yes but leave S2 open');
  await refuses(() => yes('G1', 'yes but leave S2 open', '--keep', 'S2'), 'not-a-closure', /G1 is a go/);
  assert.equal((await plan()).state, 'no go');
  ok(await yes('G1', 'yes but leave S2 open'));
  assert.equal((await plan()).state, 'queued');
});

// "no, wait", then "close S3": S3 closes on that later yes, S2 stays open, whichever of the two is recorded first.
test('a later yes about one session leaves it out of a keep, which keeps the others, by number and by address', async (t) => {
  for (const before of ['a yes to the announcement', 'a yes ahead']) {
    for (const name of ['G1', 'S2,S3']) {
      for (const keepFirst of [true, false]) {
        const project = await start(t);
        const { announce, type, say, yes, keep, close, ahead, stateOf, closureLine, rows, notices } = project;
        if (before === 'a yes ahead') {
          await type('close the finished ones yourself');
          ok(await ahead('close the finished ones yourself'));
        }
        await announce(...(before === 'a yes ahead' ? ['--session', 'S2,S3'] : ['--all']));
        const announced = `G${(await rows('gate')).at(-1).id}`; // G2 once the yes ahead is G1
        await say(`${announced}: S2, S3.`);
        if (before === 'a yes to the announcement') {
          await type('yes');
          ok(await yes('G1', 'yes'));
        }
        await type('no, wait');
        await type('close S3');
        const given = async () => ok(await yes('S3', 'close S3'));
        if (!keepFirst) await given();
        const out = ok(await keep(name === 'G1' ? announced : name, 'no, wait')).stdout.split('\n');
        if (keepFirst) await given();
        assert.match(out[0], keepFirst ? /^Kept open on their words: S2, S3\./ : /^Kept open on their words: S2\. /);
        if (!keepFirst) assert.match(out[1], /^S3 is left out: G\d is a yes about it, given with these words or later\.$/);
        await project.refuses(() => close('S2'), 'closure-needed');
        assert.match(await closureLine('S2'), /the human keeps S2 open/);
        assert.equal(await closureLine('S3'), 'jorch close S3');
        for (const { text } of (await notices('gate-decided')).filter(({ handled }) => !handled)) {
          assert.doesNotMatch(text, /close S2/);
        }
        ok(await close('S3'));
        assert.deepEqual([await stateOf('S2'), await stateOf('S3')], ['reported', 'closed']);
      }
    }
  }
});

// What is left out is neither written down as kept, nor taken out of the yes that named it before.
test('what a keep leaves out stays out of its row and in the former yes, and is not counted', async (t) => {
  for (const words of ['typed before the yes', 'typed after the yes', 'before any yes']) {
    const project = await start(t);
    const { announce, type, say, yes, keep, rows } = project;
    const decided = words !== 'before any yes';
    await announce('--all');
    await say('G1: S2, S3.');
    if (words === 'typed before the yes') await type('no, wait');
    if (decided) await type('yes');
    if (words !== 'typed before the yes') await type('no, wait');
    await type('close S3');
    if (decided) ok(await yes('G1', 'yes'));
    ok(await yes('S3', 'close S3'));
    const before = (await rows('gate')).length;
    assert.doesNotMatch(ok(await keep(decided ? 'S2,S3' : 'G1', 'no, wait')).stdout.split('\n')[0], /S3/);
    const after = await rows('gate');
    assert.equal(after.length, before + Number(decided));
    // The yes to G1 keeps S3 as it gave it, though S2 is taken out; not answered yet, G1 is decided for S2 alone.
    const subject = words === 'typed after the yes' ? 'S2' : '';
    assert.partialDeepStrictEqual(after[0],
      { target: decided ? 'S3' : 'S2', subject, state: 'decided', decision: decided ? 'close' : null });
    assert.deepEqual(after.filter(({ target, decision }) => target === 'S3' && !decision), []);
  }
});

// Words typed after a yes keep the session, even when that yes is recorded after them, in a row asked since.
test('a yes by name typed before the words and recorded after them leaves nothing out of the keep', async (t) => {
  const project = await start(t);
  const { type, yes, keep, close } = project;
  await type('close S3');
  await type('no, wait');
  ok(await yes('S3', 'close S3'));
  assert.match(ok(await keep('S3', 'no, wait')).stdout, /^Kept open on their words: S3\. [^\n]*$/m);
  refused(await close('S3'), 'closure-needed', /keeps S3 open/);
});

// A no, then a yes by name, in one message: the yes stands against the announcement that its row is newer than.
test('a yes by name in the message of the words stays the last one against the number of the no', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('no, only close S3');
  ok(await yes('S3', 'close S3'));
  assert.match(ok(await keep('G1', 'no')).stdout,
    /^Kept open on their words: S2\. [^\n]*\nS3 is left out: G2 is a yes about it, given with these words or later\.$/m);
  ok(await close('S3'));
  refused(await close('S2'), 'closure-needed');
});

// The announcement is the newer row: of one message, its no is the last word on the session.
test('an announcement made after a yes by name keeps its session by its number, on the words of that message', async (t) => {
  const project = await start(t);
  const { announce, type, yes, keep, close } = project;
  await type('close S3, no');
  ok(await yes('S3', 'close S3'));
  await announce('--session', 'S3');
  assert.match(ok(await keep('G2', 'no')).stdout, /^Kept open on their words: S3\. [^\n]*$/m);
  refused(await close('S3'), 'closure-needed', /keeps S3 open/);
});

test('keep is refused when the question, asked before the words, is answered yes after them', async (t) => {
  const project = await start(t);
  const { O, ask, type, keep, refuses, close } = project;
  const question = await ask('--all');
  await type('leave S3 open');
  await O.answer(question, 'Close them (Recommended)');
  refused(await keep('S3', 'leave S3 open'), 'not-last', /S3 is left out: G1 is a yes about it/); // which also judges the answer
  await refuses(() => keep('S3', 'leave S3 open'), 'not-last');
  ok(await close('S3'));
});

test('a session that the yes already keeps is kept again without a refusal', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, rows } = project;
  await type('not S3');
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes but not S3');
  ok(await yes('G1', 'yes but not S3', '--keep', 'S3'));
  ok(await keep('S3', 'not S3'));
  assert.partialDeepStrictEqual((await rows('gate'))[0], { target: 'S2', subject: 'S3', decision: 'close' });
});

test('a new report of a session kept after the yes was typed: it is announced again, and no yes ahead covers it', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close, finished, ahead, refuses } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('leave S3 open');
  await finished('S3', { Frictions: 'one more' });
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await keep('S3', 'leave S3 open'));
  ok(await close('S2'));
  // The report is newer than the words that keep it, though not than the yes that was recorded before them.
  assert.match(await announce('--all'), /\nS3 TWO, talk\n/);
  await type('close the finished ones yourself');
  ok(await ahead('close the finished ones yourself'));
  await refuses(() => close('S3'), 'closure-needed');
});

test('a keep rewrites no notice but that of a yes to a closure, and reopens none that is over', async (t) => {
  const project = await start(t, ['ONE', 'TWO'], DOCUMENTS);
  const { announce, type, say, yes, keep, notices } = project;
  await type('go hello');
  ok(await yes('hello', 'go hello'));
  await announce('--all');
  await say('G2: S2, S3.');
  await type('leave S3 open');
  await type('yes');
  ok(await yes('G2', 'yes'));
  const [go, closure] = await notices('gate-decided');
  seed(project.registry(), (tx) => tx.run('UPDATE notice SET handled = 1 WHERE id = ?', closure.id));
  ok(await keep('S3', 'leave S3 open'));
  assert.deepEqual(await notices('gate-decided'), [go, { ...closure, handled: 1 }]);
});

test('a yes that leaves S3 out is not one about it: words typed after the text keep it again', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, rows } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('leave S3 open');
  await type('yes but not S3');
  ok(await yes('G1', 'yes but not S3', '--keep', 'S3'));
  ok(await keep('S3', 'leave S3 open'));
  assert.partialDeepStrictEqual((await rows('gate'))[0], { target: 'S2', subject: 'S3', decision: 'close' });
});

test('the number of an announcement not answered yet keeps its list, not those that it left out', async (t) => {
  const project = await start(t);
  const { announce, type, keep } = project;
  await announce('--all', '--keep', 'S3');
  await type('no');
  assert.match(ok(await keep('G1', 'no')).stdout, /^Kept open on their words: S2\. /);
});

test('the number of a yes does not keep a session that it left out and that a later yes closes', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes but not S3');
  ok(await yes('G1', 'yes but not S3', '--keep', 'S3'));
  await type('close S3 after all');
  ok(await yes('S3', 'close S3 after all'));
  await type('no, wait');
  assert.match(ok(await keep('G1', 'no, wait')).stdout, /^Kept open on their words: S2\. /);
  ok(await close('S3'));
});

// The yes to G1 has lost S3, by the words that keep it, or by an answer to it, then "close S3": a "no" to G1, which named it, keeps it.
test('the number of a yes keeps each session of its text that an answer took out, but for a yes by name since', async (t) => {
  for (const [out, listed] of [['words typed before the yes', 'S2,S3'], ['an answer', 'S2,S3'], ['words after an older yes', 'S3,S4']]) {
    for (const last of ['no', 'close S3']) {
      const project = await start(t, ['ONE', 'TWO', 'THREE']);
      const { announce, type, say, yes, keep, close, refuses } = project;
      await type('leave S3 open');
      if (out === 'words after an older yes') {
        await announce('--session', 'S3');
        await say('G1: S3.');
        await type('yes');
        ok(await yes('G1', 'yes'));
      }
      const [gate] = /^G\d+/.exec(await announce('--session', listed));
      await say(`${gate}: ${listed}.`);
      if (out !== 'words typed before the yes') ok(await keep('S3', 'leave S3 open'));
      await type('yes, go');
      ok(await yes(gate, 'yes, go'));
      if (out === 'words typed before the yes') ok(await keep('S3', 'leave S3 open'));
      const other = listed.replace(/,?S3,?/, '');
      assert.equal((await project.rows('gate')).find(({ id }) => `G${id}` === gate).target, other);
      for (const words of last === 'no' ? ['close S3', 'no'] : ['no', 'close S3']) await type(words);
      ok(await yes('S3', 'close S3'));
      const { stdout } = ok(await keep(gate, 'no'));
      if (last === 'no') {
        assert.match(stdout, new RegExp(`^Kept open on their words: ${['S3', other].sort().join(', ')}\\. [^\\n]*\\n$`));
        await refuses(() => close('S3'), 'closure-needed', /keeps S3 open/);
      } else {
        assert.match(stdout, new RegExp(`^Kept open on their words: ${other}\\. .*\\nS3 is left out: G\\d is a yes about it`));
        ok(await close('S3'));
      }
      await refuses(() => close(other), 'closure-needed');
    }
  }
});

test('a keep leaves the record of a yes that has been carried out, for a session opened again', async (t) => {
  const project = await start(t);
  const { H, announce, type, say, yes, keep, close, rows } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('yes');
  ok(await yes('G1', 'yes'));
  ok(await close('S2'));
  ok(await close('S3'));
  ok(await H('reopen', 'S3'));
  await project.harness('S3').endTurn();
  await type('keep S3 now');
  ok(await keep('S3', 'keep S3 now'));
  assert.partialDeepStrictEqual((await rows('gate'))[0], { target: 'S2 S3', subject: '', decision: 'close' });
});

// What the sheet of the orchestrator orders on "Yes, but not S3", as it is written there: taken out of the sheet, a step is not
// played here either. Returns what came of the yes to `gate`, the only one of these commands that may be refused.
async function playYesButNotS3({ O }, gate, words) {
  const sheet = readFileSync(new URL('../../setup/commands/orchestrate.md', import.meta.url), 'utf8');
  const [line] = /^- "Yes, but not S3": [^]*?(?=^- )/m.exec(sheet);
  let given;
  for (const [, command] of line.matchAll(/`jorch (gate [^`]*?) --words "<[^`]*>"`/g)) {
    const done = await O.jorch(...command.replace('G<n>', gate).split(' '), '--words', words);
    if (command.startsWith('gate yes ')) given = done;
    else ok(done);
  }
  return given;
}

// S3 is in a newer announcement too, G2, which has its own yes. `G2 first`: that yes is recorded before "yes but not S3".
for (const [name, { listed = 'S3,S4', before, late, first = 'G1', refusal }] of Object.entries({
  'G1 recorded first': {},
  'G2 recorded first': { first: 'G2' },
  'typed once G2 is announced, G2 recorded first': { late: true, first: 'G2' },
  'G2 has the whole list of G1 and is recorded first': { listed: 'S2,S3,S4', first: 'G2', refusal: 'nothing-to-close' },
  'G1 has already had a yes': { before: 'yes', refusal: 'gate-over' },
})) {
  test(`"yes but not S3", recorded as the sheet says, keeps S3 from the yes to a newer announcement: ${name}`, async (t) => {
    const project = await start(t, ['ONE', 'TWO', 'THREE']);
    const { announce, type, say, yes, close, stateOf, refuses, notices, closureLine } = project;
    const words = 'G1: yes but not S3';
    await announce('--session', 'S2,S3');
    await say('G1: S2, S3.');
    if (before) {
      await type(before);
      ok(await yes('G1', before));
    }
    if (!late) await type(words);
    assert.match(await announce('--session', listed), /^G2 is announced/);
    await say(`G2: ${listed}.`);
    if (late) await type(words);
    await type('G2: yes, go');
    if (first === 'G2') ok(await yes('G2', 'G2: yes, go'));
    const given = await playYesButNotS3(project, 'G1', words);
    if (refusal) refused(given, refusal);
    else assert.match(ok(given).stdout, /^G1: closure given for S2\.$/m);
    if (first === 'G1') ok(await yes('G2', 'G2: yes, go'));
    const orders = (await notices('gate-decided')).filter(({ handled }) => !handled).map(({ text }) => text.split('\n')[1]);
    assert.deepEqual(orders.join(' ').match(/S\d/g).sort(), ['S2', 'S4']);
    assert.match(await closureLine('S3'), /the human keeps S3 open/);
    await refuses(() => close('S3'), 'closure-needed', /keeps S3 open/);
    for (const address of ['S2', 'S4']) ok(await close(address));
    assert.deepEqual([await stateOf('S2'), await stateOf('S3'), await stateOf('S4')], ['closed', 'reported', 'closed']);
  });
}
