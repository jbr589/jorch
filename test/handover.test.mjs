// The relief of the orchestrator by a new one: until the transfer the outgoing session holds the job, after it the incoming one, and
// nothing that waited for somebody, nor that the human has answered, is lost between the two. `S1` is the first orchestrator.
import { PROJECT, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY as D, HANDOVER_DELAY } from '../src/config.mjs';
import { addWeb, begun, ok, planText, refused, startProject, testFile, until } from './helpers/e2e.mjs';

const GO = 'Give the go (Recommended)';
const TWO = { 'p.md': planText(), 'q.md': planText('other') };
const ID = (address, attempt) => ({ JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });

async function setUp(t, files) {
  const project = await startProject(t, files);
  const hand = (from, note = 'Look at the parser.') => project.harness(from).jorch('handover', '--note', project.text(note));
  return {
    ...project,
    hand,
    // From one orchestrator to the next. Returns what `jorch takeover` gives to the new one.
    async relieve(from, to, note) {
      ok(await hand(from, note));
      await project.harness(from).endTurn();
      return ok(await project.harness(to).jorch('takeover'));
    },
    // Its work merged, its report filed, its turn over.
    async finish(address) {
      await project.ready({ [`src/${address}.mjs`]: '', [`test/${address}.test.mjs`]: testFile(address) }, address);
      ok(await project.integrate(address));
      ok(await project.report({ Detail: `\n- D1: test/${address}.test.mjs\n- Deviations: none` }, address));
      await project.harness(address).endTurn();
    },
    // The question that a session asks, not answered.
    ask: async (harness, ...what) => JSON.parse(ok(await harness.jorch('gate', 'ask', ...what)).stdout),
    choice: (subject, question = `Which ${subject}?`) => project.text(JSON.stringify({
      ...{ about: 'hello', subject, question },
      options: [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }],
    })),
    held: async () => (await project.rows('lease')).filter(({ state }) => ['active', 'handing-over'].includes(state))
      .map(({ session, state }) => `${session} ${state}`),
    states: async () => (await project.rows('session')).map(({ address, state }) => `${address} ${state}`),
    kinds: async (address) => (await project.rows('notice')).filter((row) => row.recipient === address && !row.handled)
      .map(({ kind }) => kind),
  };
}

// Texts of the output of `takeover`, in this order.
function inOrder(text, ...parts) {
  let at = 0;
  for (const part of parts) {
    const found = text.slice(at).search(part);
    assert.ok(found >= 0, `${part} is not there, or too early, in:\n${text}`);
    at += found + 1;
  }
}

// ---- The path ----

test('the whole way, two runs alive: they report to the new holder, which closes them', async (t) => {
  const project = await setUp(t, TWO);
  const { O, fake, held, hand } = project;
  await project.launch();
  await project.launch('q.md', 'other');
  await project.finish('S2');
  assert.match(ok(await O.jorch('status')).stderr, /^notice \d+: report S2$/m, 'delivered to the former one');
  const { stdout, stderr } = ok(await hand('S1', 'Then the parser: S3 found it slow.'));
  assert.match(stdout, /^S4 takes over as soon as you have ended your turn/);
  assert.doesNotMatch(stdout + stderr, /warning/);
  const [run] = project.startedIn('S4');
  assert.equal(run.cwd, project.startedIn('S1')[0].cwd);
  assert.match(run.prompt, /^You are session S4 of jorch, named JORCH\. You relieve S1.*\nRun jorch takeover, again .*outgoing-busy/);
  assert.deepEqual(await held(), ['S1 handing-over']);
  await project.finish('S3');
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-1', 'S3-1', 'S4-2']);
  await O.endTurn();
  const N = project.harness('S4');
  const given = ok(await N.jorch('takeover'));
  assert.deepEqual((await project.rows('lease')).map(({ session, state }) => `${session} ${state}`), ['S1 relieved', 'S4 active']);
  inOrder(given.stdout, /^S3 run OTHER: reported/m, /^S4 JORCH: active$/m, /^S1 JORCH: relieved by S4$/m,
    /^decided by the human in S1/m, /jorch gate list/, /^files of S1: .*\/out\/S1$/m,
    /^note of S1, written at \d{4}-.*Z, 0 minutes ago:\n {2}> Then the parser: S3 found it slow\.$/m);
  assert.doesNotMatch(given.stdout, /warning|lapsed at|written in S1/);
  for (const report of ['S2', 'S3']) assert.match(given.stderr, new RegExp(`^notice \\d+: report ${report}$`, 'm'));
  for (const address of ['S2', 'S3']) {
    assert.match(ok(await N.jorch('close', address)).stdout, new RegExp(`^${address} is closed`));
    assert.equal(project.startedIn(address).length, 1);
    assert.deepEqual((await project.rows('notice')).filter(({ recipient }) => recipient === address), []);
  }
  assert.deepEqual((await project.rows('plan')).map(({ state }) => state), ['done', 'done']);
  // Once more: whoever was relieved still lives, and the attempt number of the role goes up.
  await project.relieve('S4', 'S5');
  assert.deepEqual(fake.groups(), ['S1-1', 'S4-2', 'S5-3']);
  assert.deepEqual(await held(), ['S5 active']);
  // Once the human writes in its window, the new holder asks whether to close a former one, and does it on their yes.
  await project.harness('S5').type('What is left?');
  await project.gate(project.harness('S5'), 'Close it (Recommended)', 'closure', '--session', 'S1');
  assert.match(ok(await project.harness('S5').jorch('close', 'S1')).stdout, /^S1 is closed/);
  assert.deepEqual(fake.groups(), ['S4-2', 'S5-3']);
});

test('an orchestrator named MAIN by an older version is relieved by a JORCH, and keeps its own name', async (t) => {
  const project = await setUp(t);
  seed(project.registry(), (tx) => tx.run("UPDATE session SET name = 'MAIN' WHERE address = 'S1'"));
  await project.relieve('S1', 'S2');
  const [{ prompt, args }] = project.startedIn('S2');
  assert.match(prompt, /^You are session S2 of jorch, named JORCH\. You relieve S1,/);
  assert.equal(args[args.indexOf('--name') + 1], 'S2 JORCH');
  assert.deepEqual((await project.rows('session')).map(({ address, name }) => `${address} ${name}`), ['S1 MAIN', 'S2 JORCH']);
});

test('before the transfer the incoming session only takes over; after it the outgoing one does nothing, not even a turn', async (t) => {
  const project = await setUp(t, TWO);
  const { O, H, fake, states } = project;
  await project.go();
  const waiting = project.as(ID('S1', 1))('wait', '--hook', '86400');
  await until('the wait of S1', async () => (await project.session('S1')).listener);
  ok(await project.hand('S1'));
  const N = project.harness('S2');
  const note = project.text('x');
  const acts = [['launch', 'hello'], ['gate', 'ask', 'go', 'q.md'], ['note', 'hello', '--file', note], ['close', 'S1'],
    ['request', 'JORCH', 'act', '--file', note], ['handover', '--note', note]];
  for (const act of acts) refused(await N.jorch(...act), 'not-yet', /S1 holds the job/);
  // Its own wait lives, and gives nothing: neither what is for the role, nor what is for itself.
  seed(project.registry(), (tx) => ['S0', 'S2'].forEach((to) =>
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES (?, 'worktree-kept', 'x', 'x')", to)));
  const listening = project.as(ID('S2', 2))('wait', '--hook', '86400');
  await until('the wait of S2', async () => (await project.session('S2')).listener);
  const shown = ok(await N.jorch('status'));
  assert.equal(shown.stderr, '');
  assert.match(shown.stdout, /^S1 JORCH: active[^]*^S2 JORCH: active, relieves S1$/m);
  const { sessions } = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual(sessions.map(({ address, relieves }) => [address, relieves]), [['S1', undefined], ['S2', 'S1']]);
  // The outgoing one keeps every right.
  await waiting; // it was given what was for the role
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S3 runs hello/);
  const last = project.as(ID('S1', 1))('wait', '--hook', '86400');
  assert.equal(listening.child.exitCode, null, 'a refusal would have ended it');
  await O.endTurn();
  const given = ok(await N.jorch('takeover'));

  assert.deepEqual({ ...await last }, { code: 0, signal: null, stdout: '', stderr: '' }, 'an exit code 2 would wake it');
  listening.child.kill();
  const woken = await listening; // whichever of the two came first has given the items to S2
  assert.match(woken.stderr + given.stderr, /worktree-kept x[^]*worktree-kept x/);
  for (const act of acts) refused(await O.jorch(...act), 'relieved', /S2 holds the job now/);
  refused(await O.jorch('takeover'), 'no-handover');
  // What its harness says is recorded, and gives no right: where the human writes there is known.
  await O.clear();
  await O.type('And now?');
  assert.equal((await project.rows('transcript')).filter(({ session }) => session === 'S1').length, 2);
  assert.equal((await project.session('S1')).turn, 1);
  await O.endTurn();
  assert.deepEqual({ ...await project.as(ID('S1', 1))('wait', '--hook', '86400') }, { code: 0, signal: null, stdout: '', stderr: '' });
  assert.deepEqual(await states(), ['S1 relieved', 'S2 active', 'S3 active']);
  assert.match(ok(await H('status')).stdout, /^S1 JORCH: relieved by S2$/m);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2', 'S3-1']);
});

test('the transfer waits for the end of the turn and of a dialog, for 90 seconds, and can be asked for again', async (t) => {
  const project = await setUp(t);
  const { O, held } = project;
  ok(await project.hand('S1'));
  // Its clock runs 200 times faster, and is the monotonic one: a wall clock set 3 seconds forward would pass the deadline.
  const fast = 'const at = Date.now(); Date.now = () => at + Math.round(performance.now() * 200);';
  const env = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(fast)}` };
  const hurry = () => project.as(ID('S2', 2))('takeover', env);
  const from = Date.now();
  refused(await hurry(), 'outgoing-busy', /S1 is in a turn, or shows a question: run the same command again/);
  assert.ok(Date.now() - from > 90_000 / 200);
  await O.endTurn();
  await O.permission(); // of an agent in the background
  refused(await hurry(), 'outgoing-busy');
  seed(project.registry(), (tx) => tx.run("UPDATE session SET turn = NULL, dialog = NULL WHERE address = 'S1'"));
  refused(await hurry(), 'outgoing-busy'); // nobody knows whether a turn runs
  await O.type('Go on.');
  await O.endTurn();
  // Its own wait has just woken it: relieved now, it would start a turn for nothing.
  seed(project.registry(), (tx) =>
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'worktree-kept', 'x', 'x')"));
  assert.equal((await project.as(ID('S1', 1))('wait', '--hook', '86400')).code, 2);
  refused(await hurry(), 'outgoing-busy');
  assert.deepEqual(await held(), ['S1 handing-over']);
  await O.type('notice 1: worktree-kept x', { origin: 'task-notification' });
  await O.endTurn();
  const first = ok(await project.harness('S2').jorch('takeover')).stdout;
  const count = async () => (await project.rows()).length;
  await begun(project);
  const before = await count();
  assert.equal(ok(await project.harness('S2').jorch('takeover')).stdout, first, 'run again, it prints the same');
  assert.equal(await count(), before, 'and changes nothing');
});

test('a dialog that the human has ended, which no hook tells, does not hold the transfer back', async (t) => {
  const project = await setUp(t);
  ok(await project.hand('S1'));
  await project.O.endTurn();
  await project.O.permission(); // of an agent in the background
  // Allowed: the conversation went on more than 2 seconds after it, and the harness has no hook for that.
  seed(project.registry(), (tx) => tx.run("UPDATE session SET dialog = json_set(dialog, '$.since', 0) WHERE address = 'S1'"));
  const fast = 'const at = Date.now(); Date.now = () => at + Math.round(performance.now() * 200);';
  ok(await project.as(ID('S2', 2))('takeover', { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(fast)}` }));
  assert.deepEqual(await project.held(), ['S2 active']);
});

test('a session that is resumed, replaced or has reported meanwhile is not relieved any more', async (t) => {
  const project = await setUp(t);
  const move = (values) => seed(project.registry(), (tx) => tx.run(`UPDATE session SET ${values} WHERE address = 'S1'`));
  // Not in the group of the incoming session, which this stops.
  const taking = (address) => project.as(ID(address, 2))('takeover');
  ok(await project.hand('S1'));
  await project.O.endTurn();
  move('attempt = 7');
  refused(await taking('S2'), 'given-up', /S1 is not to be relieved any more/);
  move('attempt = 1');
  ok(await project.hand('S1'));
  move("state = 'reported'");
  refused(await taking('S3'), 'given-up');
  move("state = 'active'");
  assert.deepEqual([await project.held(), await project.states()], [['S1 active'], ['S1 active', 'S2 closed', 'S3 closed']]);
  ok(await project.hand('S1'));
  ok(await project.H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  refused(await taking('S4'), 'given-up');
  assert.deepEqual(await project.held(), ['S5 active']);
});

test('a turn that begins at the very instant of the transfer holds it back', async (t) => {
  const project = await setUp(t);
  const { O, held } = project;
  ok(await project.hand('S1'));
  await O.endTurn();
  // The first transaction of the command is the transfer: what another process has written just before it, after its last look.
  const late = `import { DatabaseSync } from 'node:sqlite';
const { exec } = DatabaseSync.prototype;
DatabaseSync.prototype.exec = function (sql) {
  if (sql === 'BEGIN IMMEDIATE') {
    DatabaseSync.prototype.exec = exec;
    this.exec("UPDATE session SET turn = 1, name = 'LATE' WHERE address = 'S1'");
  }
  return exec.call(this, sql);
};`;
  const env = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(late)}` };
  const taking = project.as(ID('S2', 2))('takeover', env);
  await until('that write', async () => (await project.session('S1')).name === 'LATE');
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(await held(), ['S1 handing-over']);
  await O.endTurn();
  ok(await taking);
  assert.deepEqual(await held(), ['S2 active']);
});

test('a dead outgoing session is at rest, whatever its turn', async (t) => {
  const project = await setUp(t);
  ok(await project.hand('S1'));
  await project.O.die();
  ok(await project.harness('S2').jorch('takeover'));
  assert.deepEqual(await project.held(), ['S2 active']);
});

// ---- What the human answers ----

test('a question that shows holds the transfer back: the go given there is launched by the new holder', async (t) => {
  const project = await setUp(t);
  const { O, ask } = project;
  const asked = await ask(O, 'go', 'p.md');
  ok(await project.hand('S1'));
  await O.permission('AskUserQuestion');
  const taking = project.harness('S2').jorch('takeover');
  await until('the takeover waits', async () => (await project.session('S2')).turn_at);
  await O.answer(asked, GO);
  assert.deepEqual(await project.held(), ['S1 handing-over']);
  await O.endTurn();
  const { stdout, stderr } = ok(await taking);
  assert.match(stdout, /^plan hello has its go and waits: jorch launch hello$/m);
  assert.doesNotMatch(stdout, /^lapsed at/m);
  assert.match(stderr, /gate-decided G1[^]*run jorch launch hello/);
  assert.match(ok(await project.harness('S2').jorch('launch', 'hello')).stdout, /^S3 runs hello/);
});

test('an answer that nobody has judged counts when the harness dies, and never lapses as long as it cannot be judged', async (t) => {
  const project = await setUp(t);
  const { O, ask, held } = project;
  ok(await project.hand('S1'));
  await O.answer(await ask(O, 'go', 'p.md'), GO);
  await O.die();
  // Killed before its harness has written who answered.
  const { path } = (await project.rows('transcript')).find(({ session }) => session === 'S1');
  writeFileSync(path, readFileSync(path, 'utf8').trim().split('\n').slice(0, -1).join('\n'));
  const { options } = (await project.rows('gate'))[0];
  const set = (value) => seed(project.registry(), (tx) => tx.run('UPDATE gate SET options = ?', value));
  set('not JSON');
  const taking = project.harness('S2').jorch('takeover');
  await until('a look of the takeover', async () => (await project.session('S2')).turn_at);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual([(await project.rows('gate'))[0].state, await held()], ['asked', ['S1 handing-over']]);
  set(options);
  assert.match(ok(await taking).stdout, /^plan hello has its go and waits/m);
  assert.partialDeepStrictEqual((await project.rows('gate'))[0], { state: 'decided', decision: 'go' });
});

test('a go withdrawn after the note: the state says so, and the note launches nothing', async (t) => {
  const project = await setUp(t);
  await project.go();
  const note = 'hello is queued: launch it.';
  assert.match(ok(await project.hand('S1', note)).stdout, /^warning: [^]*\n {2}> hello is queued: launch it\.$/m);
  ok(await project.H('gate', 'withdraw', 'hello'));
  await project.O.endTurn();
  const N = project.harness('S2');
  const { stdout, stderr } = ok(await N.jorch('takeover'));
  assert.doesNotMatch(stdout, /^plan hello/m);
  assert.match(stderr, /go-withdrawn hello/);
  inOrder(stdout, /^warning: these lines .*above the note.*\n {2}> hello is queued: launch it\.$/m,
    /^note of S1[^]*\n {2}> hello is queued/m);
  refused(await N.jorch('launch', 'hello'), 'no-go');
});

test('what the human decided there is shown, marked when it came after the note, with the words that decided nothing', async (t) => {
  const project = await setUp(t);
  const { O, H, ask, choice } = project;
  await project.gate(O, 'Not now', 'go', 'p.md');
  await O.answer(await ask(O, 'arbitration', '--file', choice('port')), 'One (Recommended)');
  await O.type('Keep the old parser.');
  ok(await O.jorch('decide', '--about', 'hello', '--subject', 'parser', '--words', 'Keep the old parser.'));
  // The go of a need, whose item is closed and which is not used.
  await project.gate(O, GO, 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'hear them');
  const [{ id }] = (await project.rows('notice')).filter(({ object }) => object === 'G4');
  ok(await O.jorch('ack', String(id)));
  const open = await ask(O, 'arbitration', '--file', choice('name'));
  await O.answer(open, 'Neither, call it Bob'); // no option: it decides nothing
  ok(await project.hand('S1'));
  await O.answer(await ask(O, 'arbitration', '--file', choice('colour')), 'Two');
  await O.endTurn();
  const text = ok(await project.harness('S2').jorch('takeover')).stdout;
  inOrder(text, /^decided by the human in S1, beside the state above:$/m, /^G2 .*"port"/m, /^ {2}answer: "One \(Recommended\)"/m,
    /^G3 .*source free.*"parser"/m, /entry: "Keep the old parser\."/, /^G4 go decided.*: not used$/m,
    /^G6 .*"colour"/m, /^ {2}given after the note$/m,
    /^every gate, .*jorch gate list$/m, /^answered by the human in their own words, then lapsed at the transfer/m, /^G5 .*"name"/m,
    /call it Bob/, /^ {2}option: "One \(Recommended\)": "The first\."$/m);
  assert.equal(text.match(/given after the note/g).length, 1);
  assert.doesNotMatch(text, /^G1 /m, 'a refused go allows nothing: jorch gate list has it');
  assert.doesNotMatch(text, /after its note/, 'an answer to a gate is told as such');
  assert.match(ok(await project.harness('S2').jorch('launch', '--gate', '4')).stdout, /^S3 is a talk/);
  ok(await H('gate', 'list'));
});

test('D5: a choice answered in words is to be talked about, apart from the questions to ask again, until it is settled', async (t) => {
  const project = await setUp(t);
  const { O, ask } = project;
  // A choice about the orchestrator itself, as the one to deliver a commit is about its run.
  const choice = (subject, about = 'S1') => project.text(JSON.stringify({ about, subject, question: `Which ${subject}?`,
    options: [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }] }));
  const words = async (question) => O.answer(question, 'Why ask?');
  await words(await ask(O, 'go', 'p.md')); // G1, words to another question
  await words(await ask(O, 'arbitration', '--file', choice('name'))); // G2
  await ask(O, 'arbitration', '--file', choice('port')); // G3, no answer
  // G4, the question of jorch to deliver a commit, with words.
  seed(project.registry(), (tx) => void tx.run(`INSERT INTO gate (session, type, repo, target, subject, question, options, note)
    VALUES ('S1', 'arbitration', ?, 'S1', 'deliver abc def', 'q', ?, 'wait')`,
  project.repo, JSON.stringify([['Deliver', 'deliver', 'As it is.'], ['Cut', null, 'Cut it.']])));
  ok(await project.hand('S1'));
  await O.endTurn();
  const N = project.harness('S2');
  const given = async () => ok(await N.jorch('takeover')).stdout;
  const parts = (text) => {
    const [head, talked = ''] = text.split(/^answered by the human in their own words.*$/m);
    const [, asked = ''] = head.split(/^lapsed at the transfer, to be asked again.*$/m);
    return [asked, talked.split(/^files of/m)[0]].map((part) => part.match(/^G\d+(?= )/gm) ?? []);
  };
  const text = await given();
  assert.match(text, /^answered by .*: go on with the talk, and do not ask them again, unless its yes opens an act \(/m);
  assert.deepEqual(parts(text), [['G1', 'G3'], ['G2', 'G4']]);
  // A question under the subject of a review is no decision, and a decision under another subject settles no delivery.
  await ask(N, 'arbitration', '--file', choice('review-1', 'S2'));
  await N.type('Cut it.');
  ok(await N.jorch('decide', '--about', 'S2', '--subject', 'reviews', '--words', 'Cut it.'));
  assert.deepEqual(parts(await given()), [['G1', 'G3'], ['G2', 'G4']]);
  ok(await N.jorch('decide', '--about', 'S2', '--subject', 'review-2', '--words', 'Cut it.'));
  assert.deepEqual(parts(await given()), [['G1', 'G3'], ['G2']]);
});

test('words of the human after the note are signalled, not those before it', async (t) => {
  const project = await setUp(t);
  await project.O.type('Before.');
  ok(await project.hand('S1'));
  await project.O.endTurn();
  const N = project.harness('S2');
  assert.doesNotMatch(ok(await N.jorch('takeover')).stdout, /after its note/);
  await project.O.type('After.');
  assert.match(ok(await N.jorch('takeover')).stdout, /^the human wrote in S1 after its note$/m);
});

test('open questions lapse, are shown with their options, and are asked again, however many holders later', async (t) => {
  const project = await setUp(t, TWO);
  const { O, ask, choice, gate } = project;
  const first = await ask(O, 'go', 'p.md');
  // Lapsed before: its file has changed since, and the new question replaces it.
  await ask(O, 'go', 'q.md');
  project.commitOnTrunk({ 'q.md': planText('other', { more: 'More.\n' }) });
  await gate(O, GO, 'go', 'q.md');
  await ask(O, 'arbitration', '--file', choice('port'));
  await ask(O, 'arbitration', '--file', choice('name'));
  await O.endTurn(); // asked once, without an answer: each is an item
  assert.deepEqual((await project.kinds('S1')), ['gate-unanswered', 'gate-unanswered', 'gate-unanswered']);
  const handed = ok(await project.hand('S1')).stderr;
  assert.doesNotMatch(handed + ok(await O.jorch('status')).stderr, /gate-unanswered/, 'nothing makes it open a dialog again');
  await O.endTurn();
  const N = project.harness('S2');
  const { stdout, stderr } = ok(await N.jorch('takeover'));
  inOrder(stdout, /^lapsed at .*asked again.* once the human writes in this window:$/m,
    /^G1 go lapsed.*"hello"/m, /^ {2}option: "Give the go/m,
    /^ {2}announce it again at once: jorch gate ask go, as before, with --announce$/m,
    /^G4 arbitration lapsed.*"port"/m, /^ {2}question: "Which port\?"$/m, /^ {2}option: "Two": "The second\."$/m,
    /^G5 .*"name"/m, /^files/m);
  assert.doesNotMatch(stdout, /^G2 /m);
  assert.doesNotMatch(stderr, /gate-unanswered/);
  assert.deepEqual((await project.rows('gate')).map(({ state }) => state), ['lapsed', 'lapsed', 'decided', 'lapsed', 'lapsed']);
  await O.answer(first, GO); // too late, in the former window
  assert.equal((await project.rows('gate'))[0].state, 'lapsed');
  // One is asked again. The next holder is shown the two others, which nobody has asked since.
  await gate(N, GO, 'go', 'p.md');
  assert.doesNotMatch(ok(await N.jorch('takeover')).stdout, /^G1 /m);
  const next = (await project.relieve('S2', 'S3')).stdout;
  inOrder(next, /^lapsed at/m, /^G4 /m, /^G5 /m);
  assert.doesNotMatch(next, /^G1 /m);
  refused(await N.jorch('takeover'), 'relieved', /S3 holds the job now/);
});

test('a lapsed go is to be announced again with the level, or the writer, and the moment that it was asked with', async (t) => {
  const project = await setUp(t, TWO);
  const { O, ask } = project;
  await ask(O, 'go', 'p.md', '--tier', 'deep', '--effort', 'high', '--trial', 'after');
  await ask(O, 'go', 'q.md');
  ok(await O.jorch('gate', 'ask', 'go', '--type', 'talk', '--name', 'CHAT', '--need', 'tidy', '--effort', 'low', '--announce'));
  seed(project.registry(), (tx) => void tx.run("UPDATE gate SET writer = 'acme/small#low' WHERE id = 2")); // as with --writer
  const { stdout } = await project.relieve('S1', 'S2');
  const again = 'announce it again at once: jorch gate ask go, as before, with --announce';
  assert.deepEqual(stdout.split('\n').filter((line) => line.includes('announce it again')).map((line) => line.trim()), [
    `${again} --tier deep --effort high --trial after`, `${again} --writer 'acme/small#low'`, `${again} --effort low`]);
});

test('with several repositories, whoever relieves a run is told its plan in full, and a new orchestrator every repository', async (t) => {
  const project = await setUp(t);
  await addWeb(t, project);
  await project.gate(project.O, GO, 'go', 'web:p.md');
  ok(await project.O.jorch('launch', 'web:hello'));
  for (const address of ['S2', 'S1']) ok(await project.hand(address));
  const [run, main] = ['S3', 'S4'].map((address) => project.startedIn(address)[0].prompt);
  assert.match(run, /^You are session S3 of jorch\. You relieve S2, which runs the plan web:hello \(p\.md, /);
  assert.ok(main.startsWith(`You are session S4 of jorch, named JORCH. You relieve S1, the orchestrator of every repository that \
jorch repo list gives. ${project.repo}, whose trunk is dev, is only where you run.\n`), main);
});

test('the go of a plan asked again answers the question about its own repository, not the one about the other', async (t) => {
  const project = await setUp(t);
  const { O, ask, gate } = project;
  await addWeb(t, project);
  await ask(O, 'go', 'repo:p.md');
  await ask(O, 'go', 'web:p.md');
  await O.endTurn();
  ok(await project.hand('S1'));
  await O.endTurn();
  const N = project.harness('S2');
  inOrder(ok(await N.jorch('takeover')).stdout, /^G1 go lapsed.*"repo:hello"/m, /^G2 go lapsed.*"web:hello"/m);
  await gate(N, GO, 'go', 'web:p.md');
  const { stdout } = ok(await N.jorch('takeover'));
  assert.match(stdout, /^G1 go lapsed.*"repo:hello"/m);
  assert.doesNotMatch(stdout, /^G2 /m);
});

test('the go of a need counts as asked again whatever the name and type, and is not that of the plan of its text', async (t) => {
  const project = await setUp(t);
  const { O, ask, gate } = project;
  const announce = (who, type, name, need) =>
    who.jorch('gate', 'ask', 'go', '--type', type, '--name', name, '--need', need, '--announce').then(ok);
  await announce(O, 'talk', 'FIRST', 'tidy');
  await announce(O, 'framing', 'SECOND', 'sweep');
  await ask(O, 'go', 'p.md');
  await announce(O, 'talk', 'THIRD', 'hello'); // the whole need is the id of the plan
  seed(project.registry(), (tx) => void tx.run("UPDATE gate SET subject = 'framing' WHERE id = 2")); // given without a name
  await O.endTurn();
  ok(await project.hand('S1'));
  await O.endTurn();
  const N = project.harness('S2');
  const left = async () => ok(await N.jorch('takeover')).stdout.match(/^G\d+(?= go lapsed)/gm) ?? [];
  assert.deepEqual(await left(), ['G1', 'G2', 'G3', 'G4']);
  await announce(N, 'framing', 'OTHER', 'tidy');
  await announce(N, 'framing', 'FOURTH', 'sweep');
  assert.deepEqual(await left(), ['G3', 'G4']);
  await gate(N, GO, 'go', 'p.md');
  assert.deepEqual(await left(), ['G4']);
  await announce(N, 'talk', 'THIRD', 'hello');
  assert.deepEqual(await left(), []);
});

test('the go of a need whose text is the id of a plan does not answer the go of that plan', async (t) => {
  const project = await setUp(t);
  const { O, ask } = project;
  await ask(O, 'go', 'p.md');
  await O.endTurn();
  ok(await project.hand('S1'));
  await O.endTurn();
  const N = project.harness('S2');
  ok(await N.jorch('takeover'));
  ok(await N.jorch('gate', 'ask', 'go', '--type', 'talk', '--name', 'THIRD', '--need', 'hello', '--announce'));
  assert.match(ok(await N.jorch('takeover')).stdout, /^G1 go lapsed.*"hello"/m);
});

// ---- Items, requests, instructions ----

test('what waits for the job goes to the new holder, given or not; what was for the former one alone does not', async (t) => {
  const project = await setUp(t);
  const { O, S, kinds, text } = project;
  await project.launch();
  ok(await O.jorch('ack', '1')); // the go is carried out
  ok(await S.jorch('request', 'JORCH', 'question', '--file', text('Which port?')));
  assert.match(ok(await O.jorch('status')).stderr, /request Q1/);
  await O.think(212_345);
  assert.match(ok(await O.jorch('status')).stderr, /context 200000/);
  ok(await project.hand('S1'));
  assert.deepEqual(await kinds('S1'), [], 'it has done what the item asks');
  await O.think(260_000);
  seed(project.registry(), (tx) => {
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S1', 'gate-lapsed', 'G9', 'x')");
    tx.run("UPDATE notice SET signalled = 1 WHERE object = 'Q1'"); // the former one was late for it
  });
  const during = ok(await O.jorch('status')).stderr;
  assert.match(during, /^notice \d+: gate-lapsed G9$/m);
  assert.doesNotMatch(during, /context/);
  await O.endTurn();
  const { stderr } = ok(await project.harness('S3').jorch('takeover'));
  assert.deepEqual([...stderr.matchAll(/^notice \d+: (.*)$/gm)].map(([, what]) => what), ['request Q1', 'gate-lapsed G9']);
  assert.deepEqual([await kinds('S1'), await kinds('S0'), await kinds('S3')], [[], ['request'], ['gate-lapsed']]);
  const item = (await project.rows('notice')).find(({ object }) => object === 'Q1');
  assert.equal(item.signalled, 0, 'the delays of the new one are its own');
  refused(await O.jorch('answer', '1', '--file', text('1')), 'relieved');
  ok(await project.harness('S3').jorch('answer', '1', '--file', text('8080')));
  assert.match(ok(await S.jorch('status')).stderr, /JORCH answers Q1[^]*> 8080/);
});

test('under an instruction that blocks launches JORCH is relieved: the new one owes it, and the former one is never late', async (t) => {
  const project = await setUp(t);
  const { O, H, fake } = project;
  await project.instruct({ words: 'nothing starts tonight', blocks: 'launch' }); // not acknowledged: JORCH hands over all the same
  fake.set({ claimDelay: 500 }); // whoever starts it looks several times before the window claims
  const { stderr } = await project.relieve('S1', 'S2');
  assert.match(stderr, /^notice \d+: instruction I1$[^]*> nothing starts tonight/m);
  assert.equal(stderr.match(/: instruction I1$/gm).length, 1);
  const N = project.harness('S2');
  await N.endTurn();
  await O.clear(); // what its harness then says gives it nothing either
  ok(await H('status'));
  assert.deepEqual(await project.kinds('S1'), []);
  project.later(3 * D);
  ok(await H('status'));
  const late = async () => (await project.rows('notice')).filter(({ kind }) => kind === 'late').map(({ object }) => object);
  assert.deepEqual(await late(), ['S2'], 'the delay has passed, for the one that owes it');
  ok(await N.jorch('ack', 'I1'));
});

test('an instruction that waited for its confirmation: the human writes it again, and a lift is asked as it was', async (t) => {
  const project = await setUp(t);
  const { O } = project;
  await project.instruct({ words: 'no push today', blocks: 'push' });
  ok(await O.jorch('instruct', '--lift', 'I1'));
  await O.type('nothing starts tonight');
  const file = project.text(JSON.stringify({ words: 'nothing starts tonight', scope: 'all', blocks: 'launch' }));
  ok(await O.jorch('instruct', '--file', file));
  const { stdout } = await project.relieve('S1', 'S2');
  inOrder(stdout, /^G2 instruction lapsed/m, /^ {2}ask it as it is: jorch instruct --lift I1$/m,
    /^G3 instruction lapsed.*"nothing starts tonight"/m, /^ {2}the human writes these words again in this window/m);
  const N = project.harness('S2');
  ok(await N.jorch('instruct', '--lift', 'I1'));
  refused(await N.jorch('instruct', '--file', file), 'not-said');
  await N.type('nothing starts tonight');
  ok(await N.jorch('instruct', '--file', file));
  assert.doesNotMatch(ok(await N.jorch('takeover')).stdout, /^lapsed at/m);
});

// ---- The note ----

test('a note is told of its length and of the states that it gives, and is not refused for them', async (t) => {
  const project = await setUp(t);
  await project.launch();
  const head = project.git('rev-parse', 'dev');
  seed(project.registry(), (tx) => {
    tx.run("INSERT INTO integration (session, run, head, state) VALUES ('S2', 1, ?, 'integrated')", head);
    tx.run(`INSERT INTO request (sender, addressee, type, text, repo, deadline, state)
      VALUES ('S2', 'S0', 'act', 'x', ?, 1, 'answered')`, project.repo);
  });
  const stated = ['S2 is closed', 's2: REPORTED.', 'the go of `hello` is no go again', 'G1 was decided', '- Q1, answered',
    `${head.slice(0, 7)} is merged`, `${head} pending`];
  const free = ['S2 found the parser slow', 'closed', 'S22 is closed', 'hello-2 is done', 'S2 unclosed the file',
    `${head.slice(0, 6)} is merged`, 'I1 is active',
    '1234567 is merged', 'Look at S2 first: it is the slow one'];
  const warned = ok(await project.hand('S1', [...stated, ...free].join('\n'))).stdout;
  assert.deepEqual(warned.split('\n').filter((line) => line.startsWith('  > ')), stated.map((line) => `  > ${line}`));
  assert.equal(warned.match(/^warning/gm).length, 1);
});

test('40 lines and 4,000 characters say nothing, one more of either warns, and both are kept whole', async (t) => {
  const project = await setUp(t);
  let holder = 1;
  for (const [note, warns] of [['x\n'.repeat(39) + 'x', false], ['x\n'.repeat(40) + 'x', /has 41 lines/], ['é'.repeat(4000), false],
    ['é'.repeat(4001), /and 4001 characters/]]) {
    const { stdout } = await project.relieve(`S${holder}`, `S${++holder}`, note);
    if (warns) inOrder(stdout, warns, /^note of /m);
    else assert.doesNotMatch(stdout, /^warning/m);
    assert.equal((await project.rows('handover')).at(-1).note, note);
  }
});

// ---- What is refused, and what a new session takes from the former one ----

test('what cannot be handed over leaves nothing: no session, no handover, the lease as it was', async (t) => {
  const project = await setUp(t);
  const { H, O, S, fake, hand, text } = project;
  await project.launch();
  ok(await H('talk', 'CHAT'));
  const before = [await project.states(), await project.held(), fake.groups()];
  const token = `ghp_${'a1B2'.repeat(9)}`;
  refused(await hand('S3'), 'not-orchestrator');
  refused(await H('handover', '--note', text('x')), 'no-session');
  refused(await H('takeover'), 'no-session');
  refused(await hand('S1', ' \n'), 'no-text', /is empty/);
  refused(await O.jorch('handover', '--note', join(project.root, 'none')), 'no-text', /cannot read/);
  refused(await hand('S1', `x\n${token}`), 'secret', /line 2/);
  assert.equal((await O.jorch('handover')).code, 2);
  fake.set({ preflight: 'no-tmux' });
  refused(await hand('S1'), 'no-tmux');
  fake.set({});
  assert.deepEqual([await project.states(), await project.held(), fake.groups()], before);
  assert.deepEqual(await project.rows('handover'), []);
  assert.ok(!JSON.stringify(await project.rows()).includes(token));
  refused(await S.jorch('takeover'), 'no-handover');
  // Two at once: one of them.
  const both = await Promise.all([hand('S1'), hand('S1')]);
  assert.deepEqual(both.map(({ code }) => code).sort(), [0, 3]);
  refused(both.find(({ code }) => code === 3), 'handing-over', /S4 is there to relieve S1 already/);
  const [row, ...more] = await project.rows('handover');
  assert.deepEqual([more, Math.round((row.deadline - row.at) / 60_000)], [[], HANDOVER_DELAY / 60_000]);
});

test('the payer and the permission mode are those of the outgoing session, and so for the next run', async (t) => {
  const project = await setUp(t);
  const key = join(project.root, 'key');
  writeFileSync(key, 'false-key-of-the-handover-tests\n', { mode: 0o600 });
  ok(await project.H('start', project.repo, '--permission-mode', 'plan', '--api-key-file', key, '--replace'));
  // A later orchestrator than the outgoing one, paid otherwise: only its own row says who pays.
  seed(project.registry(), (tx) => {
    tx.run(`INSERT INTO session (address, name, repo, type, state, attempt, permission_mode, harness_id)
      VALUES ('S3', 'JORCH', ?, 'orchestrator', 'closed', 1, 'manual', 'x')`, project.repo);
    tx.run("INSERT INTO lease (session, state) VALUES ('S3', 'closed')");
  });
  // Its key is looked at before anything starts, as at every start.
  rmSync(key);
  refused(await project.hand('S2'), 'no-key');
  assert.deepEqual(await project.rows('handover'), []);
  writeFileSync(key, 'false-key-of-the-handover-tests\n', { mode: 0o600 });
  ok(await project.hand('S2'));
  await project.harness('S2').failTurn('billing_error'); // at rest too, and its window has nothing more to go on with
  assert.match(ok(await project.H('status')).stdout, /a turn of S2 ended on an error/);
  ok(await project.harness('S4').jorch('takeover'));
  assert.doesNotMatch(ok(await project.H('status')).stdout, /a turn of S2/);
  const paid = async (address) => {
    const { key_file: file, permission_mode: mode } = await project.session(address);
    const { apiKeyHelper: helper } = JSON.parse(readFileSync(project.out('settings.json', address), 'utf8'));
    assert.deepEqual([file, mode, helper], [key, 'plan', `cat '${key}'`]);
  };
  await paid('S4');
  await project.gate(project.harness('S4'), GO, 'go', 'p.md');
  ok(await project.harness('S4').jorch('launch', 'hello'));
  await paid('S5');
});

test('the incoming session of a handover given up is not reopened: it owns no worktree', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  ok(await project.hand('S1'));
  await project.harness('S2').die();
  ok(await H('status'));
  assert.equal((await project.session('S2')).state, 'closed');
  refused(await H('reopen', 'S2'), 'given-up', /S2 never took the job of S1 over/);
  assert.equal(project.startedIn('S2').length, 1);
});
