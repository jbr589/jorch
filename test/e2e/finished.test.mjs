// Finished talks and framings are closed without a word from them: the orchestrator asks one question about all of them, and each
// closes on that yes with no turn, no notice and no prompt. Only `jorch` commands and the orders of the harness. S1 is the
// orchestrator.
import { PROJECT } from '../helpers/repo.mjs';
import { NOTHING, addWeb, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

const CLOSE = 'Close them (Recommended)';
const KEEP = 'Keep them open';
const OWN_CLOSE = 'Close it (Recommended)';
const OWN_KEEP = 'Keep it open';
const COMMAND = /jorch gate ask closure --all --announce, or the human runs jorch close/;

// A project with talks that have reported `done`, their turn over: S2, S3, and as many as asked.
async function talks(t, names = ['ONE', 'TWO'], files, listen = true) {
  const project = await startProject(t, files);
  const { H, harness, fake } = project;
  if (listen) fake.listen(); // were anything addressed to a session, it would start a turn
  const makes = {
    async report(address, changes = {}) {
      const framing = (await project.session(address)).type === 'framing';
      const fields = {
        ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
        ...{ Review: 'n/a', Tests: 'n/a', ...(framing && { Plan: 'n/a' }), ...changes },
      };
      const file = project.out('report.md', address);
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      return harness(address).jorch('report', file);
    },
    async finished(address, changes) {
      ok(await makes.report(address, changes));
      await harness(address).endTurn();
    },
    async says(address, words) {
      await harness(address).type(words);
      await harness(address).endTurn();
    },
    // `jorch gate ask closure` by the orchestrator: the question, and what it says of the sessions left out.
    async ask(...what) {
      const { stdout, stderr } = ok(await harness(what.by ?? 'S1').jorch('gate', 'ask', 'closure', ...what));
      return { input: JSON.parse(stdout), question: JSON.parse(stdout).questions[0].question, left: stderr };
    },
    async answer({ input }, option = CLOSE, by = 'S1') {
      await harness(by).answer(input, option);
      ok(await H('gate', 'list'));
    },
    close: (address, by = 'S1') => harness(by).jorch('close', address),
    notices: async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind),
    // What the yes, or the last of them, tells the orchestrator to run.
    async next() {
      return /\nNext: (.*)$/.exec((await makes.notices('gate-decided')).at(-1).text)[1];
    },
    // Every turn that a session has begun, and every prompt that jorch has sent it.
    async turns(address) {
      const rows = await project.rows();
      const begun = rows.filter((row) => row.table === 'event' && row.act === 'UserPromptSubmit' && row.object === address);
      const sent = rows.filter((row) => row.table === 'sent_prompt' && row.session === address);
      const told = rows.filter((row) => row.table === 'notice' && row.recipient === address);
      return { begun: begun.length, sent: sent.length, told: told.length, started: project.startedIn(address).length };
    },
    stateOf: async (address) => (await project.session(address)).state,
    async closureLine(address) {
      return new RegExp(`^${address} [^]*?\\n  closure: (.*)$`, 'm').exec(ok(await H('status')).stdout)?.[1];
    },
  };
  for (const [index, name] of names.entries()) {
    const address = `S${index + 2}`;
    ok(await H('talk', name));
    await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
    await makes.finished(address);
  }
  return { ...project, ...makes };
}

test('two finished sessions are closed on one yes, with no turn, no notice and no prompt in either', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, next, turns, notices, closureLine, O } = project;
  for (const address of ['S2', 'S3']) {
    const refusal = await close(address);
    refused(refusal, 'closure-needed', COMMAND);
    assert.match(await closureLine(address), /^refused: closure-needed: .*jorch gate ask closure --all --announce/);
  }
  assert.deepEqual(await notices('closure-needed'), [], 'it has nothing to ask');
  const [report] = await notices('report');
  assert.match(report.text, /\nNext: jorch gate ask closure --all --announce, then say it, whatever runs$/);
  const before = [await turns('S2'), await turns('S3')];

  const asked = await ask('--all');
  assert.equal(asked.question, 'Close these finished sessions?\nS2 ONE, talk\nS3 TWO, talk');
  assert.deepEqual(asked.input.questions[0].options.map(({ label }) => label), [CLOSE, KEEP]);
  assert.match(asked.input.questions[0].options[0].description, /ignored files too; all is kept where work is not merged/);
  assert.equal(asked.left, '');
  await answer(asked);
  assert.equal(await next(), 'run jorch close S2, then jorch close S3');
  assert.match(ok(await O.jorch('gate', 'list', '--about', 'S3')).stdout, /^G1 closure decided[^\n]*"S2 S3"/);

  ok(await close('S2'));
  assert.equal((await notices('gate-decided'))[0].handled, 0, 'S3 is still to be closed');
  ok(await close('S3'));
  assert.equal((await notices('gate-decided'))[0].handled, 1);
  for (const address of ['S2', 'S3']) assert.deepEqual(project.left(address), NOTHING);
  assert.deepEqual([await turns('S2'), await turns('S3')], before);
});

test('words written before the question, between it and the yes, or after the yes keep that session from the yes', async (t) => {
  const project = await talks(t, ['ONE', 'TWO', 'THREE', 'FOUR']);
  const { close, ask, answer, says, notices, stateOf } = project;
  await says('S2', 'one more thing');
  refused(await project.O.jorch('gate', 'ask', 'closure', '--session', 'S2'), 'closure-needed', /wrote in S2 since its report/);
  const asked = await ask('--all');
  assert.match(asked.left, /^S2 is left out: wrote in S2 since its report: human$/m);
  assert.doesNotMatch(asked.question, /S2/);
  await says('S3', 'between the question and the yes');
  await answer(asked);
  await says('S4', 'after the yes');
  for (const address of ['S2', 'S3', 'S4']) {
    refused(await close(address), 'closure-needed', /: human\./);
    assert.equal(await stateOf(address), 'reported');
  }
  // As today, those are told to ask their own gate.
  assert.deepEqual((await notices('closure-needed')).map(({ recipient }) => recipient), ['S2', 'S3', 'S4']);
  ok(await close('S5'));
  assert.deepEqual(project.left('S5'), NOTHING);
});

test('a new report after the question keeps its session from that yes, and the next question is a new one', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, finished, notices, stateOf } = project;
  const first = await ask('--all');
  await finished('S2', { Frictions: 'one' });
  // Asked again, the question is a new one, and the former one, without an answer, lapses.
  const second = await ask('--all');
  assert.equal(second.input.questions[0].header, 'G2');
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['lapsed', 'asked']);
  await answer(first);
  assert.deepEqual(await notices('gate-decided'), []);
  await finished('S2', { Frictions: 'two' });
  await answer(second);
  refused(await close('S2'), 'closure-needed', COMMAND);
  assert.equal(await stateOf('S2'), 'reported');
  assert.deepEqual(await notices('closure-needed'), []);
  ok(await close('S3'));
});

test('another list makes another question: the former one, without an answer, lapses', async (t) => {
  const project = await talks(t);
  const { ask } = project;
  await ask('--all');
  assert.equal((await ask('--all')).input.questions[0].header, 'G1', 'the same list, the same question');
  assert.equal((await ask('--session', 'S3')).question, 'Close this finished session?\nS3 TWO, talk');
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['lapsed', 'asked']);
});

test('one of the two closed meanwhile holds back neither the yes nor the other', async (t) => {
  const project = await talks(t);
  const { H, close, ask, answer, next, notices } = project;
  const asked = await ask('--all');
  ok(await H('close', 'S2'));
  await answer(asked);
  assert.equal(await next(), 'run jorch close S3');
  ok(await close('S3'));
  assert.deepEqual(project.left('S3'), NOTHING);
  assert.equal((await notices('gate-decided'))[0].handled, 1);
});

test('closed one by one before the answer, the question lapses with the last of them', async (t) => {
  const project = await talks(t);
  const { H, ask } = project;
  await ask('--all');
  ok(await H('close', 'S2'));
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['asked']);
  ok(await H('close', 'S3'));
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['lapsed']);
});

test('a refusal to close them, free words or no answer close nothing and change neither state nor report', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, notices, closureLine, O } = project;
  const state = async () => [(await project.rows('session')).map((row) => row.state), await project.rows('report')];
  const before = await state();
  const asked = await ask('--all');
  await answer(asked, null); // closed without a choice
  await answer(asked, 'not now, maybe');
  await answer(asked, KEEP);
  assert.deepEqual(await state(), before);
  for (const address of ['S2', 'S3']) {
    refused(await close(address), 'closure-needed', new RegExp(`keeps ${address} open.*--session ${address} --announce$`, 'm'));
    assert.match(await closureLine(address), new RegExp(`the human keeps ${address} open.*--session ${address}`));
  }
  assert.deepEqual(await notices('closure-needed'), []);
  refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /S2 is left out: the human keeps it open \(G1\)/);

  // Asked again by name, on their words, or after a new report.
  await project.finished('S3', { Frictions: 'one' });
  assert.equal((await ask('--all')).question, 'Close this finished session?\nS3 TWO, talk');
  const named = await ask('--session', 'S3,S2');
  assert.equal(named.question, 'Close these finished sessions?\nS2 ONE, talk\nS3 TWO, talk');
  await answer(named);
  ok(await close('S2'));
  ok(await close('S3'));
});

test('free words elsewhere do not end the choice to keep a session open', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, O } = project;
  await answer(await ask('--all'), KEEP);
  await answer(await ask('--session', 'S2'), 'not sure yet');
  refused(await close('S2'), 'closure-needed', /keeps S2 open \(G1\)/);
  refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /S2 is left out: the human keeps it open \(G1\)/);
});

test('about one session the last answer counts, whichever window it was given in', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, gate, says, harness, finished } = project;
  // The yes of its own window, then "Keep them open" in the one of the orchestrator.
  const asked = await ask('--all');
  await gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  await answer(asked, KEEP);
  refused(await close('S2'), 'closure-needed', /keeps S2 open/);
  // The yes of the orchestrator, then "Keep it open" in the window of the session, which sends it back.
  await finished('S3', { Frictions: 'one' });
  await answer(await ask('--session', 'S3'));
  await says('S3', 'wait');
  await gate(harness('S3'), OWN_KEEP, 'closure');
  refused(await close('S3'), 'not-reported');
  // "Keep them open", then the yes of its own window.
  await gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  ok(await close('S2'));
});

test('a session kept by --keep is not proposed again before a new report, whatever the answer', async (t) => {
  for (const option of [KEEP, CLOSE]) {
    const project = await talks(t);
    const { close, ask, answer, O, finished, closureLine } = project;
    const asked = await ask('--all', '--keep', 'S3');
    assert.equal(asked.question, 'Close this finished session?\nS2 ONE, talk\nS3 stays open.');
    await answer(asked, option);
    if (option === CLOSE) ok(await close('S2'));
    refused(await close('S3'), 'closure-needed', /keeps S3 open.*--session S3 --announce$/m);
    assert.match(await closureLine('S3'), /the human keeps S3 open \(G1\)/);
    refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /S3 is left out: the human keeps it open/);
    await finished('S3', { Frictions: 'one' });
    assert.match((await ask('--all')).question, /S3 TWO/);
  }
});

test('a yes to a question that names a session under --keep ends a former yes about it, not carried out yet', async (t) => {
  const project = await talks(t, ['ONE', 'TWO', 'THREE']);
  const { close, ask, answer, gate, harness, finished, stateOf, notices } = project;
  // A former yes from the window of the orchestrator about S2, and one from its own window about S3.
  await answer(await ask('--session', 'S2'));
  await gate(harness('S3'), OWN_CLOSE, 'closure');
  await harness('S3').endTurn();
  await finished('S4', { Frictions: 'one' });
  await answer(await ask('--all', '--keep', 'S2,S3'));
  for (const address of ['S2', 'S3']) {
    refused(await close(address), 'closure-needed', new RegExp(`keeps ${address} open`));
    assert.equal(await stateOf(address), 'reported');
  }
  assert.deepEqual(await notices('closure-needed'), []);
  ok(await close('S4'));
});

test('the same report filed again after words of the human is a new one, and can be asked about', async (t) => {
  const project = await talks(t, ['ONE']);
  const { close, ask, answer, report, says, harness, notices } = project;
  const versions = async () => (await project.rows('report')).map(({ version }) => version);
  ok(await report('S2'));
  assert.deepEqual(await versions(), [1], 'nothing written since: the same report');
  await says('S2', 'one more thing');
  await harness('S2').type('go on');
  ok(await report('S2'));
  await harness('S2').endTurn();
  assert.deepEqual(await versions(), [1, 2]);
  assert.equal((await notices('report')).filter(({ handled }) => !handled).length, 1);
  await answer(await ask('--all'));
  ok(await close('S2'));
  assert.deepEqual(project.left('S2'), NOTHING);
});

test('a harness killed before the yes is not told as interrupted, and its session is closed on the yes', async (t) => {
  const project = await talks(t, ['ONE', 'TWO', 'THREE']);
  const { close, ask, answer, dies, notices, O, turns } = project;
  const kept = await ask('--all', '--keep', 'S4');
  await dies('S2');
  ok(await O.jorch('status'));
  assert.deepEqual(await notices('interrupted'), [], 'before the yes');
  await dies('S4');
  await answer(kept);
  ok(await O.jorch('status'));
  assert.deepEqual((await notices('interrupted')).map(({ object }) => object), ['S4'], 'only the one that the human keeps');
  await dies('S3');
  ok(await O.jorch('status'));
  assert.equal((await notices('interrupted')).length, 1, 'after the yes');
  const before = await turns('S2');
  ok(await close('S2'));
  ok(await close('S3'));
  assert.deepEqual(await turns('S2'), before);
  assert.deepEqual(project.left('S2'), NOTHING);
});

test('the orchestrator replaced between the yes and the closure: the new one closes on that yes', async (t) => {
  const project = await talks(t, undefined, undefined, false); // the outgoing one is at rest
  const { close, ask, answer, next, notices, harness, O, text } = project;
  await answer(await ask('--all'));
  ok(await O.jorch('handover', '--note', text('Close them.')));
  await O.endTurn();
  ok(await harness('S4').jorch('takeover'));
  assert.equal(await next(), 'run jorch close S2, then jorch close S3');
  ok(await close('S2', 'S4'));
  assert.equal((await notices('gate-decided'))[0].handled, 0);
  ok(await close('S3', 'S4'));
  assert.equal((await notices('gate-decided'))[0].handled, 1);
});

test('the command of the human closes a session that can be closed, without an orchestrator', async (t) => {
  const project = await talks(t);
  const { H, says, dies, notices } = project;
  await dies('S1');
  await says('S3', 'one more thing');
  refused(await H('close', 'S3'), 'closure-needed', /: human\./);
  assert.equal((await notices('closure-needed'))[0].recipient, 'S3');
  ok(await H('close', 'S2'));
  assert.deepEqual(project.left('S2'), NOTHING);
});

test('what keeps a finished session from the question is named, and a session asked by name is refused with it', async (t) => {
  const project = await talks(t, ['ONE', 'TWO', 'THREE']);
  const { H, O, S, harness, finished, ask } = project;
  await finished('S2', { Verdict: 'blocked', 'Open points': 'to go on' });
  await S.type('go on', { origin: 'peer' }); // a turn that does not end
  await harness('S3').endTurn([{ id: 'a1', type: 'agent', status: 'running', description: 'x' }]);
  refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S2'), 'not-done', /S2 reports blocked/);
  refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S4,S3'), 'in-flight', /a1/);
  refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S4,S9'), 'unknown-session');
  refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S4,S1'), 'not-a-talk');
  refused(await O.jorch('gate', 'ask', 'closure', '--all', '--keep', 'S9'), 'unknown-session');
  refused(await S.jorch('gate', 'ask', 'closure', '--all'), 'not-orchestrator');
  const asked = await ask('--all');
  assert.equal(asked.question, 'Close this finished session?\nS4 THREE, talk');
  assert.match(asked.left, /^S3 is left out: background of S3: .*a1/m);
  assert.doesNotMatch(asked.left, /S2/, 'blocked, it is not finished');
  await harness('S3').endTurn();
  await harness('S3').type('go on', { origin: 'peer' });
  assert.match((await ask('--all')).left, /^S3 is left out: S3 has not ended its turn$/m);
  await harness('S3').endTurn();
  await project.gate(harness('S3'), OWN_CLOSE, 'closure');
  await harness('S3').endTurn();
  assert.match((await ask('--all')).left, /^S3 is left out: the yes of G\d+ is to be carried out: jorch close S3$/m);
  ok(await harness('S4').jorch('gate', 'ask', 'closure')); // a question of its own, on screen
  const waiting = await O.jorch('gate', 'ask', 'closure', '--session', 'S4');
  refused(waiting, 'gate-open');
  const own = 'it is the question of S4 about its own closure: its answer ends it, or a new report of S4';
  assert.match(waiting.stderr.split('\n')[0], new RegExp(`^refused: gate-open: G\\d+ waits for the human in S4: ${own}$`));
  refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /S4 is left out: G\d+ waits for the human in S4/);
  assert.equal((await H('gate', 'ask', 'closure', '--keep', 'S3')).code, 2);
  assert.equal((await H('gate', 'ask', 'closure', '--all', '--session', 'S3')).code, 2);
});

test('a framing that is at work holds no announcement back, and several repositories are named', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await talks(t, ['ONE'], { 'jorch.json': documents, 'p.md': planText() });
  const { H, ask, report, finished, answer, close, notices, says, harness } = project;
  await addWeb(t, project);
  ok(await H('frame', 'IDEA', 'say goodbye', '--repo', 'repo'));
  await until('the framing', async () => (await project.session('S3')).turn === 1);
  ok(await H('talk', 'WEB', '--repo', 'web'));
  await until('the talk', async () => (await project.session('S4')).turn === 1);
  await finished('S4');
  assert.match((await notices('report')).at(-1).text, /Next: jorch gate ask closure --all --announce, then say it, whatever runs/);
  assert.equal((await ask('--all')).question,
    'Close these finished sessions?\nS2 ONE, talk, in repo\nS4 WEB, talk, in web');
});

test('words written after the report of a framing send it back to work at its next landing, whatever the orchestrator was answered',
  async (t) => {
    const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
    for (const option of [KEEP, CLOSE]) {
      const project = await talks(t, [], { 'jorch.json': documents });
      const { H, ask, report, answer, says, harness, stateOf } = project;
      ok(await H('frame', 'IDEA', 'say goodbye'));
      await until('the framing', async () => (await project.session('S2')).turn === 1);
      const lands = async (name) => {
        project.review(project.commit({ [`docs/${name}.md`]: planText(name) }, 'S2'), 'S2');
        return project.integrate('S2');
      };
      ok(await lands('bye'));
      ok(await report('S2', { Plan: 'docs/bye.md', Review: 'no finding' }));
      await harness('S2').endTurn();
      const asked = await ask('--all');
      await says('S2', 'one more thing');
      await answer(asked, option);
      assert.equal(await stateOf('S2'), 'reported');
      ok(await lands('later'));
      assert.equal(await stateOf('S2'), 'active');
    }
  });

test('an anomaly is read and acknowledged before its session is asked about', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await talks(t, [], { 'jorch.json': documents });
  const { H, O, ask, harness } = project;
  ok(await H('frame', 'IDEA', 'say goodbye'));
  await until('the framing', async () => (await project.session('S2')).turn === 1);
  project.review(project.commit({ 'docs/bye.md': planText('bye') }, 'S2'), 'S2', '1 minor');
  ok(await project.integrate('S2'));
  project.uncounted();
  ok(await project.report('S2', { Plan: 'docs/bye.md', Review: '1 minor', 'Open points': 'a minor finding' }));
  await harness('S2').endTurn();
  const notice = (await project.notices('report'))[0];
  assert.match(notice.text, /jorch ack S2 --send-back <reason or answer>\. Once acknowledged: jorch gate ask closure --all --announce, then say it/);
  refused(await O.jorch('gate', 'ask', 'closure', '--all'), 'nothing-to-close', /read the anomalies of S2, then jorch ack S2/);
  ok(await O.jorch('ack', 'S2'));
  assert.match((await ask('--all')).question, /S2 IDEA, framing$/);
});

test('the yes of its own window, given after words of the human, is the reason why a session is left out', async (t) => {
  const project = await talks(t);
  const { close, ask, gate, says, harness } = project;
  await says('S2', 'one more thing');
  await gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  assert.match((await ask('--all')).left, /^S2 is left out: the yes of G\d+ is to be carried out: jorch close S2$/m);
  await says('S2', 'and another');
  assert.match((await ask('--all')).left, /^S2 is left out: wrote in S2 since its report: human$/m);
  await gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  ok(await close('S2'));
});

// The question that a session asks about itself, not answered yet.
const asksItself = async ({ harness }, address) =>
  ({ input: JSON.parse(ok(await harness(address).jorch('gate', 'ask', 'closure')).stdout) });
const ownAnswer = async (project, asked, option = OWN_CLOSE) => {
  await project.answer(asked, option, 'S2');
  await project.harness('S2').endTurn();
};
const HELD = /the yes of G(\d+) is held back: the human has answered G(\d+) in words since\./;
const heldBy = (refusal, yes, words) => {
  refused(refusal, 'closure-needed', HELD);
  assert.deepEqual(HELD.exec(refusal.stderr).slice(1), [String(yes), String(words)]);
};

test('free words to a later question that names a session hold its former yes back, and no other', async (t) => {
  const project = await talks(t);
  const { close, ask, answer, notices, closureLine } = project;
  await answer(await ask('--all'));
  const later = await ask('--session', 'S2');
  await answer(later, 'no, keep S2 for now');
  const refusal = await close('S2');
  heldBy(refusal, 1, 2);
  assert.match(refusal.stderr, /ask again: jorch gate ask closure --session S2 --announce, or the human runs jorch close S2$/m);
  assert.match(await closureLine('S2'), /^refused: closure-needed: the yes of G1 is held back/);
  assert.deepEqual(await notices('closure-needed'), [], 'it has nothing to ask');
  ok(await close('S3'));
  // Asked again and answered, the question is the last word.
  await answer(await ask('--session', 'S2'));
  ok(await close('S2'));
});

test('a later question that is open, closed without a choice or lapsed without an answer cancels no yes', async (t) => {
  const project = await talks(t, ['ONE', 'TWO', 'THREE']);
  const { close, ask, answer } = project;
  await answer(await ask('--all'));
  await answer(await ask('--session', 'S2'), null); // closed without a choice
  ok(await close('S2'));
  await ask('--session', 'S3');
  ok(await close('S3'));
  await ask('--session', 'S4'); // another list: the former question lapses
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['decided', 'lapsed', 'lapsed', 'asked']);
  ok(await close('S4'));
});

test('free words still hold a yes back once their question has lapsed', async (t) => {
  const project = await talks(t);
  const { close, ask, answer } = project;
  await answer(await ask('--all'));
  await answer(await ask('--session', 'S2'), 'not S2 yet');
  await ask('--session', 'S3'); // another list: the former question lapses
  heldBy(await close('S2'), 1, 2);
  ok(await close('S3'));
});

test('a hook that answers a question after free words leaves them the last answer', async (t) => {
  const project = await talks(t);
  const { close, ask, answer } = project;
  await answer(await ask('--all'));
  const later = await ask('--session', 'S2');
  await answer(later, 'not S2 yet');
  // As the harness does it: its hook runs, then the conversation says that a hook has answered.
  const result = { ...later.input, answers: { [later.question]: CLOSE }, annotations: {} };
  const { harness_id: id, attempt } = await project.session('S1');
  const { path } = (await project.rows('transcript')).find((row) => row.harness_id === id);
  const env = { ...project.fake.env, JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(attempt) };
  const payload = { session_id: id, transcript_path: path, hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' };
  const input = JSON.stringify({ ...payload, tool_input: later.input, tool_response: result, tool_use_id: 'toolu_hook' });
  ok(await project.jorch(['hook'], { env, input }));
  const content = [{ type: 'tool_result', tool_use_id: 'toolu_hook', content: 'answered' }];
  const row = { sessionId: id, timestamp: new Date().toISOString(), type: 'user', message: { role: 'user', content } };
  const permissionDecision = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  appendFileSync(path, `${JSON.stringify({ ...row, toolUseResult: result, permissionDecision })}\n`);
  heldBy(await close('S2'), 1, 2);
  const [, gate] = await project.rows('gate');
  assert.deepEqual([gate.state, gate.answer], ['asked', null]);
});

// Both orders in which the two questions are asked. The yes, on its own gate, is given after whatever the other one got.
for (const [name, ownFirst] of [['its own question asked first', true], ['the one of the orchestrator asked first', false]]) {
  test(`a session that reports blocked closes on its own yes, the last answer, ${name}`, async (t) => {
    for (const words of ['not yet, I look at S2 first', null, undefined]) {
      const project = await talks(t);
      const { close, ask, answer, finished, notices } = project;
      await finished('S2', { Verdict: 'blocked', 'Open points': 'to go on' });
      let own = ownFirst && await asksItself(project, 'S2');
      const other = await ask('--all', '--keep', 'S2');
      own ||= await asksItself(project, 'S2');
      if (words !== undefined) await answer(other, words); // undefined: it stays open
      await ownAnswer(project, own);
      ok(await close('S2'));
      assert.deepEqual(await notices('closure-needed'), []);
    }
  });

  test(`free words given after the yes of its own window hold it back, not an open question, ${name}`, async (t) => {
    for (const words of ['no, keep S2 after all', null, undefined]) {
      const project = await talks(t);
      const { H, O, close, ask, answer, says, notices } = project;
      await says('S2', 'one more thing'); // before the yes: only its own gate closes it
      let own = ownFirst && await asksItself(project, 'S2');
      const other = await ask('--all', '--keep', 'S2');
      own ||= await asksItself(project, 'S2');
      await ownAnswer(project, own);
      if (words !== undefined) await answer(other, words);
      if (!words) {
        ok(await close('S2'));
        continue;
      }
      const refusal = await close('S2');
      const [yes, held] = ownFirst ? [1, 2] : [2, 1];
      heldBy(refusal, yes, held);
      assert.match(refusal.stderr, /To close: the human runs jorch close S2$/m);
      refused(await O.jorch('gate', 'ask', 'closure', '--session', 'S2'), 'closure-needed', /wrote in S2/);
      assert.deepEqual(await notices('closure-needed'), [], 'it has its yes: it is not woken');
      ok(await H('close', 'S2'));
    }
  });
}

test('the command of the human does not close on a yes of its own window that a later choice has ended', async (t) => {
  const project = await talks(t);
  const { H, ask, answer, says } = project;
  await says('S2', 'one more thing');
  await ownAnswer(project, await asksItself(project, 'S2'));
  await answer(await ask('--all', '--keep', 'S2'), CLOSE);
  await project.finished('S3', { Frictions: 'one' });
  await answer(await ask('--all', '--keep', 'S2'), 'wait');
  refused(await H('close', 'S2'), 'closure-needed', /: human\./);
});

test('the command of the human closes a done session on their yes there, which free words elsewhere hold back', async (t) => {
  const project = await talks(t);
  const { H, close, ask, answer } = project;
  const other = await ask('--all', '--keep', 'S2');
  await ownAnswer(project, await asksItself(project, 'S2'));
  await answer(other, 'not S2');
  heldBy(await close('S2'), 2, 1);
  ok(await H('close', 'S2'));
});

test('a new done report ends the closure-needed notice of its session, which is not woken for nothing', async (t) => {
  const project = await talks(t, ['ONE'], undefined, false); // the notice stays undelivered
  const { close, says, finished, notices } = project;
  await says('S2', 'one more thing');
  refused(await close('S2'), 'closure-needed', /: human\./);
  assert.deepEqual((await notices('closure-needed')).map(({ handled }) => handled), [0]);
  await finished('S2');
  assert.deepEqual((await notices('closure-needed')).map(({ handled }) => handled), [1]);
});

test('words typed while the closure stops one of the two keep it from the yes, and the other closes on it', async (t) => {
  const project = await talks(t);
  const { as, close, ask, answer, says, notices, stateOf } = project;
  await answer(await ask('--all'));
  const { attempt } = await project.session('S1');
  // `jorch close` by the orchestrator, stopped once the conditions are read and before anything is.
  const running = as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(attempt) })('close', 'S2', { POINT: 'stop:SIGSTOP' });
  await until('the pause of the closure', () => {
    assert.equal(running.child.exitCode ?? running.child.signalCode, null, 'it ended before its pause');
    return / T /.test(readFileSync(`/proc/${running.child.pid}/stat`, 'utf8'));
  });
  await says('S2', 'wait');
  running.child.kill('SIGCONT');
  refused(await running, 'closure-needed', /: human\./);
  assert.equal(await stateOf('S2'), 'reported');
  assert.deepEqual((await notices('closure-needed')).map(({ recipient }) => recipient), ['S2']);
  ok(await close('S3'));
  assert.deepEqual(project.left('S3'), NOTHING);
});

// A framing that has reported `done` with a finding that its merge has not counted: an anomaly, not acknowledged yet.
async function anomaly(t) {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await talks(t, [], { 'jorch.json': documents });
  ok(await project.H('frame', 'IDEA', 'say goodbye'));
  await until('the framing', async () => (await project.session('S2')).turn === 1);
  project.review(project.commit({ 'docs/bye.md': planText('bye') }, 'S2'), 'S2', '1 minor');
  ok(await project.integrate('S2'));
  project.uncounted();
  ok(await project.report('S2', { Plan: 'docs/bye.md', Review: '1 minor', 'Open points': 'a minor finding' }));
  await project.harness('S2').endTurn();
  return project;
}

test('an anomaly not acknowledged yet is the reason given for a session that is not closed, which is not woken for it', async (t) => {
  const project = await anomaly(t);
  const { H, close, says, notices, closureLine } = project;
  for (const refusal of [await close('S2'), await H('close', 'S2')]) {
    refused(refusal, 'not-acknowledged', /read the anomalies of S2, then jorch ack S2/);
  }
  const [{ head }] = await project.rows('integration');
  const why = `ANOMALY: review: Verdict: 1 minor, commit ${head}`;
  const line = `refused: not-acknowledged: read the anomalies of S2, then jorch ack S2 (${why})`;
  assert.equal(await closureLine('S2'), line);
  assert.equal((await close('S2')).stderr.split('\n')[0], line);
  assert.deepEqual(await notices('closure-needed'), []);
  // After words of the human, as for any session: refused, and it asks its own gate.
  await says('S2', 'one more thing');
  refused(await close('S2'), 'closure-needed', /: human\./);
  assert.deepEqual((await notices('closure-needed')).map(({ recipient }) => recipient), ['S2']);
});

test('the open interrupted item of a session ends once it can be closed, and comes back if the human keeps it open', async (t) => {
  const project = await anomaly(t);
  const { O, ask, answer, dies, notices } = project;
  const open = async () => (await notices('interrupted')).filter(({ handled }) => !handled);
  await dies('S2');
  ok(await O.jorch('status'));
  assert.match((await open())[0].text, /\nNext: jorch resume S2/);
  ok(await O.jorch('ack', 'S2'));
  ok(await O.jorch('status'));
  assert.deepEqual(await open(), []);
  await answer(await ask('--all'), KEEP);
  ok(await O.jorch('status'));
  assert.equal((await open()).length, 1);
});

test('a reopened run is no finished talk: its report notice and the same report filed again are as before', async (t) => {
  const project = await talks(t, []);
  const { H, close, gate, says, harness, report, notices } = project;
  await project.launch();
  await project.finish();
  ok(await close('S2'));
  ok(await H('reopen', 'S2'));
  await until('the turn of S2', async () => (await project.session('S2')).turn === 1);
  ok(await report('S2'));
  await harness('S2').endTurn();
  assert.match((await notices('report')).at(-1).text, /\nNext: nothing: the session asks the human for its closure$/);
  await says('S2', 'one more thing');
  await gate(harness('S2'), OWN_CLOSE, 'closure');
  await harness('S2').endTurn();
  const versions = async () => (await project.rows('report')).map(({ version }) => version);
  const before = await versions();
  ok(await report('S2'));
  await harness('S2').endTurn();
  assert.deepEqual(await versions(), before);
  ok(await close('S2'));
});
