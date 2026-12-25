// Criteria 1 and 2 of "Closing and ideas", as the human lives them: each new orchestrator is told what to do of the former ones
// still open, and closes them by itself on a yes given ahead, as long as nothing says that the human wants to be asked. Only
// `jorch` commands and the orders of the harness; a time passes by moving what is recorded. S1 is the first orchestrator.
import { addWeb, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { CLI, PROJECT, seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const CLOSE = 'Close it (Recommended)';
const KEEP = 'Keep it open';
const AHEAD = 'Close them (Recommended)';
const EACH = 'Ask me each time';
const GO = 'Give the go (Recommended)';
const FAR = '2099-06-01T06:00:00.000Z';
const LATER = 'say once, in one line, that it is still open, and ask when the human next writes in your window';
const WAY = (address) => `jorch gate ask closure --session ${address}, or the human runs jorch close ${address}`;
const NOT_AGREED = (address) => `the human has not agreed to close ${address}: ${WAY(address)}`;
const NOW = (address, why = NOT_AGREED(address)) => `former orchestrator ${address}: ask the human now. Why: ${why}`;
const THEN = (address, why = NOT_AGREED(address)) => `former orchestrator ${address}: ${LATER}. Why: ${why}`;
const CLOSES = (address, gate) => `former orchestrator ${address}: close it now, on ${gate}, the yes given ahead: \
jorch close ${address}. Then say so in one line`;

async function setUp(t, files) {
  const project = await startProject(t, files);
  const { H, harness, gate } = project;
  // The orders that end what `jorch takeover` prints. None of them is anywhere else in it.
  const orders = (stdout) => {
    const parts = stdout.trimEnd().split('\n\n');
    const last = parts.at(-1).startsWith('former orchestrator ') ? parts.pop().split('\n') : [];
    assert.doesNotMatch(parts.join('\n\n'), /^former orchestrator |^ {2}next, for/m);
    return last;
  };
  const makes = {
    orders,
    // From one orchestrator to the next, `during` what happens after the note. Returns the orders given to the new one.
    async relieve(from, to, during = () => {}) {
      ok(await harness(from).jorch('handover', '--note', project.text('Look at the parser.')));
      await during();
      await harness(from).endTurn();
      return makes.again(to);
    },
    again: async (address) => orders(ok(await harness(address).jorch('takeover')).stdout),
    // The question of the yes ahead, asked by `address` and answered with `option`.
    ahead: (address, option = AHEAD, ...end) => gate(harness(address), option, 'closure', '--ahead', ...end),
    ask: async (address, ...what) => JSON.parse(ok(await harness(address).jorch('gate', 'ask', 'closure', ...what)).stdout),
    // What the status says under a former orchestrator, which never presses.
    async next(address) {
      const { stdout } = ok(await H('status'));
      const line = new RegExp(`^${address} [^]*?\\n  next, for the orchestrator: (.*)$`, 'm').exec(stdout)?.[1];
      assert.doesNotMatch(line ?? '', /\bnow\b/);
      const { sessions } = JSON.parse(ok(await H('status', '--json')).stdout);
      assert.equal(sessions.find((row) => row.address === address)?.next, line);
      return line;
    },
    // The number of the yes in force, that both forms of the status show, or null.
    async inForce() {
      const line = /^yes given ahead G(\d+): .*$/m.exec(ok(await H('status')).stdout);
      const { ahead } = JSON.parse(ok(await H('status', '--json')).stdout);
      assert.equal(ahead?.gate, line ? Number(line[1]) : undefined);
      return ahead && ahead.gate;
    },
    // The end of the yes ahead is now `ms` from here.
    ends: (gate, ms) => seed(project.registry(), (tx) =>
      tx.run('UPDATE gate SET subject = ? WHERE id = ?', new Date(Date.now() + ms).toISOString(), gate)),
    // `jorch close` by a session, stopped once the conditions are read and before anything is; `during`, then it goes on.
    async closing(by, address, during) {
      const { attempt } = await project.session(by);
      const as = project.as({ JORCH_SESSION: by, JORCH_ATTEMPT: String(attempt) });
      const running = as('close', address, { POINT: 'stop:SIGSTOP' });
      await until('the pause of the closure', () => {
        assert.equal(running.child.exitCode ?? running.child.signalCode, null, 'it ended before its pause');
        return / T /.test(readFileSync(`/proc/${running.child.pid}/stat`, 'utf8'));
      });
      await during();
      running.child.kill('SIGCONT');
      return running;
    },
    stateOf: async (address) => (await project.session(address)).state,
  };
  return { ...project, ...makes };
}

// ---- Always proposed ----

test('nothing runs but a talk: the new orchestrator is told to ask at once, until the human has answered', async (t) => {
  const project = await setUp(t);
  const { H, harness, relieve, again, next, ask, gate } = project;
  ok(await H('talk', 'CHAT')); // S2, in its first turn
  assert.deepEqual(await relieve('S1', 'S3'), [NOW('S1')]);
  assert.deepEqual(await again('S3'), [NOW('S1')], 'run again, said again');
  assert.equal(await next('S1'), `${LATER}. Why: ${NOT_AGREED('S1')}`);

  // The question is there: named, not asked again.
  const question = await ask('S3', '--session', 'S1');
  const named = 'G1 asks the human about it already: ask nothing more';
  assert.deepEqual(await again('S3'), [`former orchestrator S1: ${named}`]);
  assert.equal(await next('S1'), named);
  // It lapses at the next transfer: one order about S1, not two.
  const orders = await relieve('S3', 'S4');
  assert.deepEqual(orders, [NOW('S1'), NOW('S3')]);
  assert.doesNotMatch(ok(await harness('S4').jorch('takeover')).stdout, /lapsed at the transfer/);
  await harness('S3').answer(question, CLOSE); // too late, in the former window
  assert.deepEqual(await again('S4'), [NOW('S1'), NOW('S3')]);

  // Kept by the human, it is not proposed any more, and the other one is.
  await gate(harness('S4'), KEEP, 'closure', '--session', 'S1');
  const kept = 'the human chose to keep it open (G2): ask nothing more';
  assert.deepEqual(await again('S4'), [`former orchestrator S1: ${kept}`, NOW('S3')]);
  assert.equal(await next('S1'), kept);
  // Agreed to, then closed, there is nothing left to say of it.
  await gate(harness('S4'), CLOSE, 'closure', '--session', 'S3');
  const act = 'on G3, the yes of the human: jorch close S3. Then say so in one line';
  assert.equal((await again('S4'))[0], `former orchestrator S3: close it now, ${act}`);
  assert.equal(await next('S3'), `close it, ${act}`);
  ok(await harness('S4').jorch('close', 'S3'));
  assert.deepEqual(await again('S4'), [`former orchestrator S1: ${kept}`]);
  assert.equal(await next('S3'), undefined);
});

test('a live run: the former orchestrator is said to be open, and the question waits for the words of the human', async (t) => {
  const project = await setUp(t, { 'p.md': planText(), 'q.md': planText('other') });
  const { harness, relieve, next, again, gate, fake } = project;
  const N = harness('S3');
  await project.launch();
  assert.deepEqual(await relieve('S1', 'S3'), [THEN('S1')]);
  // The run ends while the human is away: nothing presses in the status.
  await project.finish();
  ok(await N.jorch('close', 'S2'));
  assert.equal(await next('S1'), `${LATER}. Why: ${NOT_AGREED('S1')}`);
  assert.deepEqual(await again('S3'), [NOW('S1')]);

  // Another run is relieved: what it is told says nothing of the orchestrators.
  await gate(N, GO, 'go', 'q.md');
  ok(await N.jorch('launch', 'other'));
  assert.deepEqual(await relieve('S4', 'S5'), []);
  assert.deepEqual(await again('S3'), [THEN('S1')]);
  assert.deepEqual(fake.groups().map((name) => name.split('-')[0]), ['S1', 'S3', 'S5']);
});

test('a framing holds the question back while its turn or its agents run, not once it rests nor when it is dead', async (t) => {
  const project = await setUp(t, { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) });
  const { H, harness, relieve, again } = project;
  ok(await H('frame', 'NEXT', 'Tidy the docs.'));
  const F = harness('S2');
  assert.deepEqual(await relieve('S1', 'S3'), [THEN('S1')], 'in its first turn');
  await F.endTurn([{ id: 'a1', type: 'local_agent', status: 'running', description: 'Read the docs' }]);
  assert.deepEqual(await again('S3'), [THEN('S1')], 'an agent in the background');
  await F.endTurn();
  assert.deepEqual(await again('S3'), [NOW('S1')], 'at rest');
  await F.type('Go on.');
  assert.deepEqual(await again('S3'), [THEN('S1')], 'in a turn again');
  await F.die();
  assert.deepEqual(await again('S3'), [NOW('S1')], 'dead in its turn');
  ok(await H('resume', 'S2'));
  await F.endTurn([{ id: 'a2', type: 'local_agent', status: 'running', description: 'Read them again' }]);
  assert.deepEqual(await again('S3'), [THEN('S1')], 'resumed, an agent in the background');
  await F.die();
  assert.deepEqual(await again('S3'), [NOW('S1')], 'dead with the agent that it had');
});

test('a go that waits for its launch or for the end of an instruction holds the question back, not a prerequisite', async (t) => {
  const project = await setUp(t, { 'p.md': planText(), 'q.md': planText('other', { requires: 'hello' }) });
  const { H, harness, relieve, again, gate } = project;
  const N = harness('S2');
  await project.go('q.md');
  assert.deepEqual(await relieve('S1', 'S2'), [NOW('S1')], 'other waits for hello, which has no go');
  await gate(N, GO, 'go', 'p.md');
  assert.deepEqual(await again('S2'), [THEN('S1')], 'hello can start');
  project.commitOnTrunk({ 'p.md': planText('hello', { more: 'Loudly.\n' }) });
  assert.deepEqual(await again('S2'), [NOW('S1')], 'its text has changed: hello waits for the human');
  ok(await H('gate', 'withdraw', 'hello'));
  assert.deepEqual(await again('S2'), [NOW('S1')]);

  await gate(N, GO, 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'Tidy the docs.');
  assert.deepEqual(await again('S2'), [THEN('S1')], 'the go of a need not used');
  ok(await H('gate', 'withdraw', `G${(await project.rows('gate')).at(-1).id}`));
  assert.deepEqual(await again('S2'), [NOW('S1')]);

  const words = 'Launch nothing tonight.';
  await N.type(words);
  await N.answer(JSON.parse(ok(await N.jorch('instruct', '--file',
    project.text(JSON.stringify({ words, scope: 'all', blocks: 'launch' })))).stdout), 'Confirm it (Recommended)');
  ok(await H('gate', 'list'));
  ok(await N.jorch('ack', 'I1'));
  assert.deepEqual(await again('S2'), [NOW('S1')], 'an instruction alone holds nothing back');
  await gate(N, GO, 'go', 'p.md');
  assert.deepEqual(await again('S2'), [THEN('S1')], 'hello waits for the end of I1');
});

test('a go whose repository is not approved or gone holds no question back: the former orchestrator is still proposed', async (t) => {
  const project = await setUp(t);
  const { fake, root, relieve, again, next } = project;
  const web = await addWeb(t, project);
  await project.go('web:p.md');
  assert.deepEqual(await relieve('S1', 'S2'), [THEN('S1')], 'it can start');
  fake.set({ untrusted: [web.repo] });
  assert.deepEqual(await again('S2'), [NOW('S1')], 'not approved');
  fake.set({});
  assert.deepEqual(await again('S2'), [THEN('S1')]);
  web.moveTo(join(root, 'elsewhere'));
  assert.deepEqual(await again('S2'), [NOW('S1')], 'gone');
  assert.equal(await next('S1'), `${LATER}. Why: ${NOT_AGREED('S1')}`);
});

test('nor does the go of a need whose repository is gone, not used yet', async (t) => {
  const project = await setUp(t);
  const { O, root, relieve, again } = project;
  const web = await addWeb(t, project);
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'which port?', '--repo', 'web');
  assert.deepEqual(await relieve('S1', 'S2'), [THEN('S1')], 'it can start');
  web.moveTo(join(root, 'elsewhere'));
  assert.deepEqual(await again('S2'), [NOW('S1')]);
});

test('a former orchestrator whose repository is gone is proposed and closed as any other, and its conversation is kept', async (t) => {
  const project = await setUp(t);
  const { H, harness, repo, root, relieve, next, gate, stateOf } = project;
  const web = await addWeb(t, project);
  const start = (folder) => H('start', folder, '--permission-mode', 'manual', '--replace');
  ok(await start(web.repo));
  assert.deepEqual(await relieve('S2', 'S3'), [NOW('S2')]);
  ok(await start(repo));
  web.moveTo(join(root, 'elsewhere'));
  assert.match(ok(await H('status')).stdout, /^waits for you, web: it is no longer there: jorch repo move web <its new path>$/m);
  assert.equal(await next('S2'), `${LATER}. Why: ${NOT_AGREED('S2')}`);
  await gate(harness('S4'), CLOSE, 'closure', '--session', 'S2');
  assert.equal(await next('S2'), 'close it, on G1, the yes of the human: jorch close S2. Then say so in one line');
  assert.match(ok(await harness('S4').jorch('close', 'S2')).stdout, /^S2 is closed: its conversation is kept$/m);
  assert.equal(await stateOf('S2'), 'closed');
  assert.doesNotMatch(ok(await H('status')).stdout, /^waits for you, web: /m, 'nothing is open there any more');
});

test('the holder dies before it has closed the former one: resumed it is told again, replaced the status says it', async (t) => {
  const project = await setUp(t);
  const { H, harness, repo, relieve, again, next } = project;
  await relieve('S1', 'S2');
  await harness('S2').die();
  ok(await H('resume', 'S2'));
  assert.match(project.startedIn('S2').at(-1).prompt, /^Run jorch takeover again/m);
  assert.deepEqual(await again('S2'), [NOW('S1')]);
  ok(await H('start', repo, '--permission-mode', 'manual', '--replace'));
  refused(await harness('S3').jorch('takeover'), 'no-handover');
  assert.equal(await next('S1'), `${LATER}. Why: ${NOT_AGREED('S1')}`);
});

test('a former orchestrator that is closed while the status is being read is said to be closed', async (t) => {
  const project = await setUp(t);
  await project.relieve('S1', 'S2');
  // The status reads the context of each session, then what to do of it: the human closes S1 between the two. The state folder is
  // the one of the command that loads this, never another one.
  const file = join(project.root, 'closes.mjs');
  const fake = JSON.stringify(new URL('../helpers/fake-harness.mjs', import.meta.url).href);
  writeFileSync(file, `import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export * from ${fake};
let closed = false;
export const contextSize = () => {
  const env = { ...process.env, JORCH_ADAPTERS: fileURLToPath(${fake}) };
  if (!closed) execFileSync(process.execPath, [${JSON.stringify(CLI)}, 'close', 'S1'], { env });
  closed = true;
  return null;
};
`);
  const { stdout } = ok(await project.H('status', { JORCH_ADAPTERS: file }));
  assert.match(stdout, /^S1 MAIN: relieved by S2\n.*\n.*\n {2}next, for the orchestrator: it is closed, nothing to do$/m);
  assert.equal(await project.stateOf('S1'), 'closed');
});

// ---- The yes given ahead ----

test('one yes ahead closes both former orchestrators of a night, and the live run beside them is not touched', async (t) => {
  const project = await setUp(t);
  const { O, H, harness, relieve, ahead, next, fake } = project;
  await project.launch();
  await O.type('Close the former ones yourself until tomorrow morning.');
  await ahead('S1', AHEAD, '--until', FAR);
  const status = ok(await H('status')).stdout;
  assert.match(status, new RegExp(`^yes given ahead G2: .*, until ${FAR}: jorch gate withdraw G2 takes it back$`, 'm'));
  assert.deepEqual(JSON.parse(ok(await H('status', '--json')).stdout).ahead, { gate: 2, ends: Date.parse(FAR) });

  const { harness_id: id } = await project.session('S1');
  assert.deepEqual(await relieve('S1', 'S3'), [CLOSES('S1', 'G2')]);
  assert.equal(await next('S1'), 'close it, on G2, the yes given ahead: jorch close S1. Then say so in one line');
  assert.match(ok(await harness('S3').jorch('close', 'S1')).stdout, /^S1 is closed: its conversation is kept$/m);
  const kept = (await project.rows('transcript')).find(({ session }) => session === 'S1');
  assert.ok(readFileSync(kept.path, 'utf8').includes(id), 'its conversation is still there');
  assert.deepEqual(await relieve('S3', 'S4'), [CLOSES('S3', 'G2')], 'the next holder uses it too');
  ok(await harness('S4').jorch('close', 'S3'));

  assert.deepEqual(fake.groups(), ['S2-1', 'S4-3']);
  assert.equal(project.startedIn('S2').length, 1);
  const closures = (await project.rows('event')).filter(({ act }) => act === 'close');
  assert.deepEqual(closures.map(({ actor, object, detail }) => [actor, object, JSON.parse(detail)]),
    [['S3', 'S1', { ahead: 2 }], ['S4', 'S3', { ahead: 2 }]]);
  const yes = { target: 'S0', plan: null, decision: 'ahead', executed: 0 };
  assert.partialDeepStrictEqual((await project.rows('gate')).at(-1), yes);
});

test('a yes ahead covers neither who was relieved before it, nor who the human has answered about', async (t) => {
  const project = await setUp(t);
  const { harness, relieve, ahead, again, next, gate, stateOf } = project;
  await relieve('S1', 'S2');
  await ahead('S2');
  const why = `G1, the yes given ahead, does not count for S1, relieved before it: ${WAY('S1')}`;
  assert.deepEqual(await again('S2'), [NOW('S1', why)]);
  assert.equal(await next('S1'), `${LATER}. Why: ${why}`);
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /relieved before it/);
  assert.deepEqual(await relieve('S2', 'S3'), [CLOSES('S2', 'G1'), NOW('S1', why)]);
  // Asked about S2 all the same, the human wants to keep it.
  await gate(harness('S3'), KEEP, 'closure', '--session', 'S2');
  refused(await harness('S3').jorch('close', 'S2'), 'closure-needed', /has not agreed/);
  assert.equal((await again('S3'))[1], 'former orchestrator S2: the human chose to keep it open (G2): ask nothing more');
  assert.deepEqual([await stateOf('S1'), await stateOf('S2')], ['relieved', 'relieved']);
});

test('a question about one former orchestrator, open or answered in free words, sets the yes ahead aside', async (t) => {
  const project = await setUp(t);
  const { harness, relieve, ahead, ask, again } = project;
  await ahead('S1');
  assert.deepEqual(await relieve('S1', 'S2'), [CLOSES('S1', 'G1')]);
  const question = await ask('S2', '--session', 'S1');
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
  await harness('S2').answer(question, 'Leave this one for now');
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
  // The next holder asks: these words were about this very one.
  assert.deepEqual(await relieve('S2', 'S3'), [CLOSES('S2', 'G1'), NOW('S1')]);
  assert.equal(await project.stateOf('S1'), 'relieved');
});

test('words of the human in the former window since its note, or of nobody knows who: asked about, not closed', async (t) => {
  const project = await setUp(t);
  const { O, harness, relieve, ahead, again, next, stateOf } = project;
  const wrote = (address, who = 'human') => `wrote in ${address} after its note: ${who}. Ask again: ${WAY(address)}`;
  await ahead('S1');
  assert.deepEqual(await relieve('S1', 'S2', () => O.type('And call it Bob.')), [NOW('S1', wrote('S1'))], 'before the transfer');
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /wrote in S1 after its note: human/);

  const both = [CLOSES('S2', 'G1'), NOW('S1', wrote('S1'))];
  assert.deepEqual(await relieve('S2', 'S3'), both, 'the closure first: a question holds the turn, and the yes may end meanwhile');
  await harness('S2').type('Wait, I was not done there.');
  assert.deepEqual((await again('S3'))[1], NOW('S2', wrote('S2')), 'after it');
  refused(await harness('S3').jorch('close', 'S2'), 'closure-needed', /wrote in S2 after its note: human/);
  assert.equal(await next('S2'), `${LATER}. Why: ${wrote('S2')}`);

  // Nobody signs what is left in the queue of the harness.
  const orders = await relieve('S3', 'S4', () => harness('S3').queue('One more thing.'));
  assert.deepEqual(orders[2], NOW('S3', wrote('S3', 'unknown')));
  refused(await harness('S4').jorch('close', 'S3'), 'closure-needed', /unknown/);
  assert.deepEqual([await stateOf('S1'), await stateOf('S2'), await stateOf('S3')], ['relieved', 'relieved', 'relieved']);
});

test('a yes ahead answered in the outgoing orchestrator, after its note, covers this very transfer', async (t) => {
  const project = await setUp(t);
  const { harness, relieve, ahead } = project;
  assert.deepEqual(await relieve('S1', 'S2', () => ahead('S1')), [CLOSES('S1', 'G1')], 'an answer is no words of the human');
  ok(await harness('S2').jorch('close', 'S1'));
});

test('past its end a yes ahead closes nothing; passed while the window is being stopped, the closure goes on', async (t) => {
  const project = await setUp(t);
  const { harness, relieve, ahead, again, ends, inForce, closing, stateOf } = project;
  await ahead('S1', AHEAD, '--until', FAR);
  assert.deepEqual(await relieve('S1', 'S2'), [CLOSES('S1', 'G1')]);
  await ends(1, 0);
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /has not agreed to close S1/);
  assert.deepEqual([await again('S2'), await inForce(), await stateOf('S1')], [[NOW('S1')], null, 'relieved']);

  await ahead('S2', AHEAD, '--until', FAR);
  await relieve('S2', 'S3');
  assert.match(ok(await closing('S3', 'S2', () => ends(2, 0))).stdout, /^S2 is closed/);
  assert.equal(await stateOf('S2'), 'closed');
});

test('taken back, or words of the human, while the window is being stopped: not closed, and the human is asked', async (t) => {
  const project = await setUp(t);
  const { H, harness, relieve, ahead, again, closing, stateOf, fake } = project;
  const stays = async (from, to, during, order) => {
    await ahead(from);
    await relieve(from, to);
    refused(await closing(to, from, during), 'closure-needed');
    assert.equal(await stateOf(from), 'relieved');
    assert.equal((await again(to)).at(-1), order);
  };
  await stays('S1', 'S2', () => H('gate', 'withdraw', 'G1'), NOW('S1'));
  const why = `wrote in S2 after its note: human. Ask again: ${WAY('S2')}`;
  await stays('S2', 'S3', () => harness('S2').type('Wait.'), NOW('S2', why));
  assert.deepEqual(fake.groups().map((name) => name.split('-')[0]), ['S3'], 'their harness is gone, their conversation is kept');
});

test('asked again, the question ends the former yes, whatever comes of it, and no former yes comes back', async (t) => {
  const project = await setUp(t);
  const { O, H, harness, relieve, ahead, ask, ends, inForce } = project;
  const last = async () => (await project.rows('gate')).at(-1);
  const given = async () => {
    await ahead('S1');
    assert.equal(await inForce(), (await last()).id);
  };
  const over = async (what, state) => {
    assert.equal(await inForce(), null, what);
    assert.equal((await last()).state, state, what);
  };
  await given();
  const question = await ask('S1', '--ahead', '--until', FAR);
  await over('no answer', 'asked');
  await O.answer(question);
  await over('closed without a choice', 'asked');
  await O.answer(question, 'Let me think.');
  await over('free words', 'asked');

  // Another end: the open question has lapsed, and its answer comes too late.
  await given();
  assert.equal((await project.rows('gate'))[1].state, 'lapsed');
  await O.answer(question, AHEAD);
  assert.equal(await inForce(), 3, 'an answer to a question that is over changes nothing');

  await ahead('S1', EACH);
  await over('the other answer', 'decided');

  await given();
  const late = await ask('S1', '--ahead', '--until', FAR);
  await ends((await last()).id, 0);
  await O.answer(late, EACH);
  await over('a no after the end', 'lapsed');

  await given();
  await ask('S1', '--ahead', '--until', FAR);
  ok(await H('gate', 'withdraw', `G${(await last()).id}`));
  await over('an open question that the human takes back', 'lapsed');

  await given();
  assert.equal(ok(await H('gate', 'withdraw', `G${(await last()).id}`)).stdout, `G${(await last()).id} is withdrawn\n`);
  await over('the yes itself taken back', 'decided');

  assert.deepEqual(await relieve('S1', 'S2'), [NOW('S1')]);
  refused(await harness('S2').jorch('close', 'S1'), 'closure-needed', /has not agreed/);
});

test('a question ahead that lapsed at a transfer is not listed once a later one was asked, whatever its end', async (t) => {
  const project = await setUp(t);
  const { harness, relieve, ahead, ask, inForce } = project;
  await ask('S1', '--ahead', '--until', FAR);
  assert.deepEqual(await relieve('S1', 'S2'), [NOW('S1')]);
  const listed = async (address) => /^G1 closure lapsed/m.test(ok(await harness(address).jorch('takeover')).stdout);
  assert.equal(await listed('S2'), true, 'nobody has asked it since');
  await ahead('S2');
  assert.deepEqual((await relieve('S2', 'S3'))[0], CLOSES('S2', 'G2'));
  assert.equal(await listed('S3'), false, 'asked again, it would end the yes in force');
  assert.equal(await inForce(), 2);
});

test('a yes ahead is about the role: an orchestrator started in another repository has it, and asked again there it is over', async (t) => {
  const project = await setUp(t);
  const { H, harness, repo, relieve, ahead, ask, inForce } = project;
  const web = await addWeb(t, project);
  await ahead('S1');
  ok(await H('start', web.repo, '--permission-mode', 'manual', '--replace'));
  assert.equal(await inForce(), 1);
  assert.deepEqual(await relieve('S2', 'S3'), [CLOSES('S2', 'G1')]);
  ok(await harness('S3').jorch('close', 'S2'));

  const question = await ask('S3', '--ahead');
  assert.equal(await inForce(), null, 'asked again there, the former yes is over');
  refused(await H('gate', 'withdraw', 'G1'), 'no-go', /G1 allows nothing: G2 was asked since/);
  await harness('S3').answer(question, AHEAD);
  assert.equal(await inForce(), 2);
  assert.deepEqual((await project.rows('gate')).map((row) => [row.repo, row.target, row.decision]),
    [[repo, 'S0', 'ahead'], [web.repo, 'S0', 'ahead']]);
  assert.deepEqual(await relieve('S3', 'S4'), [CLOSES('S3', 'G2')]);
});
