// Instructions: the table of what each act is refused by, who owes an acknowledgement, the gate that confirms or lifts one, its
// end, and the two places where a start or a landing already under way meets it.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY, VERSION } from '../src/config.mjs';
import { forget, identity } from '../src/hold.mjs';
import { guard, holding, inForce, obstructed, owes } from '../src/instruction.mjs';
import { evaluate } from '../src/pending.mjs';
import { pendingFor } from '../src/request.mjs';
import { ACTS, TOOL } from '../src/registry.mjs';
import { answer } from './helpers/answer.mjs';
import { KEPT, NOTHING, deadlyGit, ok, planText, refused, slowTest, startProject, until } from './helpers/e2e.mjs';

const WORDS = 'nothing starts tonight';
const VALUES = ['launch', 'integration', 'push', 'all', 'none'];

// A confirmed one, without the dialog of its gate. Returns its id.
const confirm = (registry, { words = WORDS, scope = 'all', targets = [], blocks = 'all', ends = null } = {}) =>
  seed(registry, (tx) => {
    const gate = tx.run(`INSERT INTO gate (session, type, target, question, options, state)
      VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`).lastInsertRowid;
    const sql = 'INSERT INTO instruction (words, scope, targets, blocks, ends, gate, session) VALUES (?, ?, ?, ?, ?, ?, ?)';
    return Number(tx.run(sql, words, scope, JSON.stringify(targets), blocks, ends, gate, 'S1').lastInsertRowid);
  });

// `S1` is the orchestrator, `S2` runs the plan `hello`, `S3` the plan `other`, `S4` is a talk, `S5` a closed one. The process of
// the test stands for their harnesses.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('idle') });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode,
    started_by) VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?, 'manual', 'S1')`;
  const rows = [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'run'], ['S4', 'talk'], ['S5', 'talk', 'closed']];
  for (const [address, type, state = 'active'] of rows) {
    fixture(session, address, address, made.repo, type, state, identity(), Date.now());
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  for (const [name, path] of [['hello', 'p.md'], ['other', 'q.md'], ['idle', 'r.md']]) {
    fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, 'running')", made.repo, name, path);
  }
  for (const [plan, address] of [[1, 'S2'], [2, 'S3']]) {
    fixture("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, 'r', ?)", plan, address, VERSION);
  }
  const transcript = join(made.root, 'S1.jsonl');
  fixture("INSERT INTO transcript VALUES ('S1', 'a', ?)", transcript);
  const says = (text) => writeFileSync(transcript,
    JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { content: text } }));
  let files = 0;
  const file = (text) => {
    const path = join(made.root, `text-${++files}`);
    writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text));
    return path;
  };
  const as = (address) => (...args) => {
    const env = address ? { JORCH_SESSION: address, JORCH_ATTEMPT: '1' } : {};
    return made.jorch(args, { env });
  };
  const O = as('S1');
  // The gate asked by `jorch instruct` in the window of JORCH, answered there.
  const decide = async (option, ...args) => {
    const { questions } = JSON.parse(ok(await O('instruct', ...args)).stdout);
    const answers = { [questions[0].question]: option };
    const payload = { tool_input: { questions }, tool_response: { questions, answers, annotations: {} } };
    answer(registry, { session: 'S1', attempt: 1 }, payload);
    return questions[0].question;
  };
  return {
    ...{ ...made, registry, fixture, file, says, decide, O, S: as('S2'), U: as('S3'), K: as('S4'), H: as(null) },
    items: (recipient, kind) =>
      registry.all('SELECT * FROM notice WHERE recipient = ? AND kind = ? AND handled = 0 ORDER BY id', recipient, kind),
    signed: (address) => registry.get('SELECT * FROM acknowledgement WHERE session = ?', address),
    rows: () => registry.all('SELECT * FROM instruction ORDER BY id'),
  };
}

test('words too long for the question of their confirmation are refused, and make no gate', async (t) => {
  const { registry, says, file, O } = setUp(t);
  const words = 'no launch tonight '.repeat(120).trim();
  says(words);
  const result = await O('instruct', '--file', file({ words, scope: 'all', blocks: 'launch' }));
  refused(result, 'question-too-long', /take \d+ characters off the question\. Shorten the text, then ask again/);
  assert.deepEqual(registry.all('SELECT * FROM gate'), []);
  assert.deepEqual(registry.all("SELECT act FROM event WHERE act = 'gate-ask'"), []);
});

// Every act, by the values of `blocks` that refuse it. An act added to ACTS without its line here is red.
const CELLS = {
  'talk frame reopen launch resume claim handover': ['launch', 'all'],
  'integrate integrated idea idea-drop brief': ['integration', 'all'],
  push: ['push', 'all'],
  'task-start': ['all'],
  [`start withdraw abandon opening release released close removing removed abandoned ceiling SessionStart UserPromptSubmit Stop
    StopFailure PostToolUse gate-ask gate-answer task-check task-checked task-failed sign prepared merge-found integration-refused
    report ack decide handled observed interactive closure-needed Interrupt PermissionRequest listen deliver request answer
    request-withdraw request-lapse note stopping takeover give-up given-up repo pushed push-failed cost heavy heavy-ended update refused`]: [],
};
const cells = new Map(Object.entries(CELLS).flatMap(([acts, values]) => acts.split(/\s+/).map((act) => [act, values])));

test('the table of blocks and acts, cell by cell: refused to a session, never to the human nor to T', (t) => {
  const { registry, fixture } = setUp(t);
  assert.deepEqual(ACTS.filter((act) => !cells.has(act)), []);
  const [run, human] = [{ session: 'S2', attempt: 1 }, { name: 'H' }];
  for (const blocks of VALUES) {
    fixture('DELETE FROM acknowledgement');
    fixture('DELETE FROM instruction');
    confirm(registry, { blocks });
    const code = (act) => obstructed(registry, run, act, { session: 'S2' })?.[0] ?? null;
    for (const act of ACTS) {
      const [values, at] = [cells.get(act), `${act} under ${blocks}`];
      // Before its acknowledgement: all but what is never blocked, and the claim, which is judged as a launch only.
      const owed = values.length && act !== 'claim' ? 'unacknowledged' : null;
      assert.equal(code(act), values.includes(blocks) ? 'instructed' : owed, at);
      if (values.includes(blocks)) assert.match(guard(registry, human, act, { session: 'S2' }), /^reminder: instruction I\d+ /, at);
      else assert.equal(guard(registry, human, act, { session: 'S2' }), null, at);
      assert.equal(guard(registry, TOOL, act, { session: 'S2' }), null, at);
    }
    fixture(`INSERT INTO acknowledgement (instruction, session, acknowledged_at)
      SELECT id, 'S2', 1 FROM instruction`);
    for (const act of ACTS) {
      assert.equal(code(act), cells.get(act).includes(blocks) ? 'instructed' : null, `${act} under ${blocks}, acknowledged`);
    }
  }
});

test('the actor or what it touches is in the scope; JORCH and what the human starts pass', (t) => {
  const { registry, fixture, repo } = setUp(t);
  const code = (session, act, target) => obstructed(registry, { session, attempt: 1 }, act, target)?.[0] ?? null;
  confirm(registry, { scope: 'plans', targets: [3], blocks: 'launch' });
  assert.equal(code('S1', 'launch', { repo, plan: 3 }), 'instructed', 'by its target');
  assert.equal(code('S1', 'launch', { repo, plan: 1 }), null);
  confirm(registry, { scope: 'plans', targets: [1], blocks: 'all' });
  assert.equal(code('S2', 'integrate'), 'instructed', 'by its actor');
  assert.equal(code('S3', 'integrate', { session: 'S3' }), null, 'another plan');
  assert.equal(code('S1', 'resume', { session: 'S2' }), 'instructed');
  assert.deepEqual(owes(registry, 'S1'), [], 'a list of plans holds no JORCH');
  confirm(registry, { scope: 'repo', targets: ['/elsewhere'], blocks: 'all' });
  assert.equal(code('S4', 'task-start', { session: 'S4' }), null);
  confirm(registry, { blocks: 'all' });
  assert.equal(code('S1', 'resume', { session: 'S1' }), null, 'the resume of JORCH');
  assert.equal(code('S1', 'claim', { session: 'S1' }), null, 'the start of JORCH');
  assert.equal(code('S1', 'handover'), null, 'the handover of JORCH');
  assert.equal(code('S2', 'handover'), 'instructed', 'the one of a run');
  assert.equal(code('S4', 'claim', { session: 'S4' }), 'instructed');
  fixture("UPDATE session SET started_by = 'H' WHERE address = 'S4'");
  assert.equal(code('S4', 'claim', { session: 'S4' }), null, 'a talk that the human opens');
});

test('on one repository, what JORCH does counts by its target alone, wherever it runs; a session at work keeps its own', (t) => {
  const { registry, fixture, repo } = setUp(t);
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  const code = (session, act, target) => obstructed(registry, { session, attempt: 1 }, act, target)?.[0] ?? null;
  confirm(registry, { scope: 'repo', targets: [repo] });
  assert.equal(code('S1', 'launch', { repo: '/web', plan: 9 }), 'unacknowledged', 'it is in the scope all the same');
  fixture("INSERT INTO acknowledgement (instruction, session, acknowledged_at) VALUES (1, 'S1', 1)");
  for (const act of ['launch', 'talk', 'idea']) {
    assert.equal(code('S1', act, { repo: '/web' }), null, `${act} elsewhere`);
    assert.equal(code('S1', act, { repo }), 'instructed', `${act} there`);
  }
  assert.equal(code('S1', 'idea'), 'instructed', 'without a target, where it runs');
  assert.equal(holding(registry, { repo: '/web', id: 9 }), undefined);
  assert.equal(holding(registry, { repo, id: 3 }).id, 1);
  assert.equal(code('S4', 'idea', { repo: '/web' }), 'instructed', 'a session at work, by where it is');
  fixture("UPDATE session SET repo = '/web' WHERE address = 'S1'");
  assert.equal(code('S1', 'launch', { repo, plan: 3 }), 'instructed', 'from another repository');
  assert.equal(code('S1', 'resume', { session: 'S2' }), 'instructed');
  assert.deepEqual(owes(registry, 'S1'), []);
});

test('a refusal leaves nothing but that it happened; the human is reminded in one line', async (t) => {
  const { registry, signed, items } = setUp(t);
  const id = confirm(registry, { blocks: 'integration' });
  const events = () => registry.all('SELECT * FROM event WHERE act = ?', 'integrate').length;
  assert.throws(() => registry.write({ session: 'S2', attempt: 1 }, 'integrate', () => assert.fail('it ran')),
    { code: 'instructed', message: `instruction I${id} blocks every landing on the trunk: "${WORDS}"` });
  assert.equal(events(), 0);
  assert.ok(signed('S2').refused_at);
  assert.equal(signed('S2').acknowledged_at, null);
  const lines = [];
  t.mock.method(console, 'error', (line) => lines.push(line));
  registry.write({ name: 'H' }, 'integrate', () => {}, { target: { session: 'S2' } });
  assert.deepEqual(lines, [`reminder: instruction I${id} blocks every landing on the trunk: "${WORDS}"`]);
  assert.equal(events(), 1);
  assert.equal(items('S2', 'instruction').length, 0);
});

test('the gate confirms what the human has said, and states what it applies to and blocks', async (t) => {
  const made = setUp(t);
  const { O, H, says, file, decide, rows, items, registry } = made;
  const proposal = { words: WORDS, scope: 'all', blocks: 'push' };
  says(`Please note: ${WORDS}.\n> nothing ever\n<pasted_content id="82bf">\nnothing ever\n</pasted_content id="82bf">`);
  refused(await O('instruct', '--file', file({ ...proposal, words: 'nothing ever' })), 'not-said',
    /an instruction is in their words, so quote what they typed themselves/);
  for (const wrong of [{ scope: 'S2' }, { scope: [] }, { blocks: 'merge' }, { words: ' ' }, { end: 'never' },
    { end: '2000-01-01' }]) {
    refused(await O('instruct', '--file', file({ ...proposal, ...wrong })), 'bad-instruction');
  }
  refused(await O('instruct', '--file', file({ ...proposal, scope: ['nothing'] })), 'unknown-plan');
  refused(await H('instruct', '--file', file(proposal)), 'no-session');
  refused(await O('gate', 'ask', 'instruction'), 'gate-type');
  assert.equal((await O('instruct')).code, 2);
  assert.equal(rows().length, 0);

  await decide('Not now', '--file', file(proposal));
  assert.equal(rows().length, 0);
  const asked = await decide('Confirm it (Recommended)', '--file', file({ ...proposal, scope: ['hello', 'idle'] }));
  assert.match(asked, /^Confirm this instruction\?\n {2}> nothing starts tonight\nApplies to the plans hello, idle\. Blocks every push/);
  assert.match(asked, /Ends when the human lifts it\.$/);
  assert.partialDeepStrictEqual(rows()[0], { words: WORDS, scope: 'plans', targets: '[1,3]', blocks: 'push', state: 'active' });
  assert.deepEqual([items('S2', 'instruction').length, items('S3', 'instruction').length], [1, 0]);
  const plain = await decide('Not now', '--file', file({ ...proposal, scope: 'repo', blocks: 'launch', end: '2999-01-01' }));
  assert.match(plain, /Applies to every session of .*Ends 2999-01-01T00:00:00\.000Z\.$/);

  const every = await decide('Not now', '--file', file({ ...proposal, scope: 'all' }));
  assert.match(every, /^Applies to every session, JORCH included\. /m);

  refused(await O('instruct', '--lift', '7'), 'instruction-over');
  const lift = await decide('Lift it (Recommended)', '--lift', 'I1');
  assert.match(lift, /^Lift instruction I1\?\n {2}> nothing starts tonight\n/);
  assert.equal(rows()[0].state, 'lifted');
  assert.equal(registry.get('SELECT count(*) AS n FROM instruction').n, 1);

  // Over while its question is shown: that gate lapses, and says the command that asks it, which is not the one of the others.
  confirm(registry);
  const { questions } = JSON.parse(ok(await O('instruct', '--lift', 'I2')).stdout);
  made.fixture("UPDATE instruction SET state = 'expired' WHERE id = 2");
  const answers = { [questions[0].question]: 'Lift it (Recommended)' };
  const payload = { tool_input: { questions }, tool_response: { questions, answers } };
  assert.throws(() => answer(registry, { session: 'S1', attempt: 1 }, payload), { code: 'instruction-over' });
  assert.match(items('S1', 'gate-lapsed').concat(items('S0', 'gate-lapsed'))[0].text, /ask it again with jorch instruct$/);
});

test('with several repositories, an instruction names its own one and its plans in full, and guesses neither', async (t) => {
  const { O, K, fixture, says, file, decide, rows, items, repo, root } = setUp(t);
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/web', 'dev', 'web')");
  fixture("INSERT INTO plan (repo, name, path) VALUES ('/web', 'hello', 'p.md')");
  fixture("UPDATE session SET repo = '/web' WHERE address = 'S3'");
  says(WORDS);
  const written = (more) => file({ words: WORDS, blocks: 'launch', ...more });
  refused(await O('instruct', '--file', written({ scope: 'repo' })), 'which-repository',
    /: say which one, with the field "repo" of the file: repo, web$/m);
  refused(await O('instruct', '--file', written({ scope: 'repo', repo: 'api' })), 'unknown-repository', /: repo, web\. /);
  refused(await O('instruct', '--file', written({ scope: ['idle', 'hello'] })), 'ambiguous-plan', /repo:hello, web:hello$/m);
  assert.match(await decide('Confirm it (Recommended)', '--file', written({ scope: 'repo', repo: 'web' })),
    /^Applies to every session of web\. Blocks every start/m);
  assert.match(await decide('Confirm it (Recommended)', '--file', written({ scope: ['web:hello', 'idle'] })),
    /^Applies to the plans web:hello, repo:idle\. /m);
  assert.deepEqual(rows().map(({ scope, targets }) => [scope, targets]), [['repo', '["/web"]'], ['plans', '[4,3]']]);
  assert.deepEqual(['S1', 'S2', 'S3', 'S4'].map((address) => items(address, 'instruction').length), [0, 0, 1, 0]);
  assert.match(items('S3', 'instruction')[0].text, /\nApplies to every session of web\. /);
  // A session at work has its own one.
  fixture("INSERT INTO transcript VALUES ('S4', 'b', ?)", join(root, 'S1.jsonl'));
  assert.match(JSON.parse(ok(await K('instruct', '--file', written({ scope: 'repo' }))).stdout).questions[0].question,
    /^Applies to every session of repo\. /m);
  assert.notEqual(repo, '/web');
});

test('the item is owed until acknowledged; a done report waits for it', async (t) => {
  const { registry, S, O, K, items, signed } = setUp(t);
  confirm(registry, { blocks: 'none' });
  const told = ok(await S('gate', 'list')).stderr;
  assert.match(told, /: instruction I1\nthe human has restricted the work, instruction I1:\n {2}> nothing starts tonight\n/);
  assert.match(told, /Next: keep to it, then jorch ack I1: /);
  assert.doesNotMatch(told, /Once this is done/);
  const starts = () => registry.write({ session: 'S2', attempt: 1 }, 'task-start', () => {});
  assert.throws(starts, { code: 'unacknowledged', message: /jorch ack I1$/ });
  assert.match(pendingFor(registry, 'S2').join(), /instruction I1 waits for your acknowledgement: jorch ack I1/);
  refused(await O('ack', 'I9'), 'unknown-instruction');
  assert.match(ok(await S('ack', 'I1')).stdout, /^I1 is acknowledged/);
  assert.equal(items('S2', 'instruction').length, 0);
  assert.ok(signed('S2').acknowledged_at);
  starts();
  assert.deepEqual(pendingFor(registry, 'S2'), []);
  // Its item names it too.
  ok(await K('gate', 'list'));
  ok(await K('ack', String(items('S4', 'instruction')[0].id)));
  assert.ok(signed('S4').acknowledged_at);
});

test('given again after a compaction or a resume, and not refused again; over, it owes nothing', async (t) => {
  const { registry, fixture, S, items } = setUp(t);
  confirm(registry, { blocks: 'none' });
  ok(await S('ack', 'I1'));
  seed(registry, (tx) => forget(tx, 'S2'));
  assert.equal(items('S2', 'instruction').length, 0);
  assert.equal(items('S2', 'instruction-again').length, 1);
  const told = ok(await S('gate', 'list')).stderr;
  assert.match(told, /instruction I1:\n {2}> nothing starts tonight\n[\s\S]*Next: keep to it: you have nothing to acknowledge/);
  assert.equal(items('S2', 'instruction-again').length, 0, 'closed once given');
  assert.deepEqual(owes(registry, 'S2'), []);
  fixture('DELETE FROM acknowledgement');
  assert.equal(owes(registry, 'S2').length, 1);
  fixture("UPDATE instruction SET state = 'lifted'");
  assert.deepEqual(owes(registry, 'S2'), []);
  refused(await S('ack', 'I1'), 'instruction-over');
});

test('two instructions, one lifted: the other holds; the end goes to JORCH, to who acknowledged and to who was refused', async (t) => {
  const { registry, S, decide, items, fixture } = setUp(t);
  confirm(registry, { blocks: 'integration' });
  confirm(registry, { blocks: 'all', words: 'stop' });
  ok(await S('ack', 'I1'));
  assert.throws(() => registry.write({ session: 'S3', attempt: 1 }, 'integrate', () => {}), { code: 'instructed' });
  await decide('Lift it (Recommended)', '--lift', '1');
  const run = { session: 'S2', attempt: 1 };
  assert.equal(obstructed(registry, run, 'integrate', { session: 'S2' })[1].id, 2);
  const told = (address) => items(address, 'instruction-over').map(({ object }) => object);
  assert.deepEqual(['S0', 'S2', 'S3', 'S4'].map(told), [['I1'], ['I1'], ['I1'], []]);
  assert.match(items('S2', 'instruction-over')[0].text, /^instruction I1 is lifted, its refusals are gone:/);
  assert.deepEqual(items('S3', 'instruction').map(({ object }) => object), ['I2']);
  // A done report owes nothing of an instruction, nor of its end.
  fixture(`INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S2', 1, 'done', '{}', '', 'OK')`);
  assert.deepEqual(owes(registry, 'S2'), []);
  await decide('Lift it (Recommended)', '--lift', '2');
  assert.deepEqual(told('S2'), ['I1']);
});

test('past its end it blocks nothing at once, and T then records that it has expired', (t) => {
  const { registry, rows, items } = setUp(t);
  const ends = Date.now() + 60_000;
  confirm(registry, { blocks: 'all', ends });
  const run = { session: 'S2', attempt: 1 };
  const code = (now) => obstructed(registry, run, 'integrate', { session: 'S2' }, now)?.[0] ?? null;
  assert.equal(code(ends - 1), 'instructed');
  assert.equal(code(ends), null);
  assert.equal(inForce(registry, ends).length, 0);
  assert.equal(rows()[0].state, 'active', 'evaluate has not run');
  evaluate(registry, ends - 1);
  assert.equal(rows()[0].state, 'active');
  evaluate(registry, ends);
  assert.equal(rows()[0].state, 'expired');
  assert.deepEqual([items('S0', 'instruction-over').length, items('S2', 'instruction').length], [1, 0]);
});

test('a relieved orchestrator owes nothing, and is given nothing again when its conversation is cleared', (t) => {
  const { registry, fixture, items } = setUp(t);
  confirm(registry);
  assert.equal(owes(registry, 'S1').length, 1);
  fixture("UPDATE session SET state = 'relieved' WHERE address = 'S1'");
  fixture("UPDATE lease SET state = 'relieved'");
  assert.deepEqual(owes(registry, 'S1'), []);
  evaluate(registry);
  registry.write(TOOL, 'observed', (tx) => forget(tx, 'S1'));
  assert.deepEqual(['instruction', 'instruction-again'].flatMap((kind) => items('S1', kind)), []);
  assert.equal(items('S2', 'instruction').length, 1);
});

test('an acknowledgement that is late is signalled to the human, once, and not to JORCH', (t) => {
  const { registry, items } = setUp(t);
  confirm(registry, { scope: 'plans', targets: [1], blocks: 'none' });
  evaluate(registry);
  const [item] = items('S2', 'instruction');
  evaluate(registry, item.at + 2 * DELIVERY_DELAY - 1000);
  assert.equal(items('H', 'late').length, 0);
  evaluate(registry, item.at + 2 * DELIVERY_DELAY + 1000);
  evaluate(registry, item.at + 3 * DELIVERY_DELAY);
  const late = items('H', 'late');
  assert.equal(late.length, 1);
  assert.match(late[0].text, /^S2 has not acknowledged instruction I1\nNext: see its window: jorch show S2$/);
  assert.equal(items('S0', 'late').length, 0);
});

test('the status shows what is in force, and JORCH starts and the human opens a talk under all and under none', async (t) => {
  const project = await startProject(t);
  const registry = project.registry();
  for (const blocks of ['all', 'none']) confirm(registry, { blocks });
  assert.match(ok(await project.H('status')).stdout, /^instruction I1 \(blocks all, scope all\): "nothing starts tonight"$/m);
  confirm(registry, { scope: 'repo', targets: [project.repo], blocks: 'none' });
  assert.match(ok(await project.H('status')).stdout, /^instruction I3 \(blocks none, scope repo\): "nothing starts tonight"$/m);
  assert.equal(JSON.parse(ok(await project.H('status', '--json')).stdout).instructions.length, 3);
  const talk = ok(await project.H('talk', 'CHAT'));
  assert.match(talk.stderr, /^reminder: instruction I1 blocks every act/m);
  ok(await project.H('start', project.repo, '--permission-mode', 'manual', '--replace'));
  assert.equal((await project.session('S3')).state, 'active');
});

test('confirmed between the reservation and the claim of a start: no harness, the slot back, nothing left', async (t) => {
  const project = await startProject(t);
  await project.go();
  const starting = project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('launch', 'hello', { POINT: 'stop:SIGSTOP' });
  const { pid } = starting.child;
  const stopped = () => readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].startsWith('T');
  await until('the launcher stopped', stopped);
  assert.equal((await project.session()).state, 'launched');
  confirm(project.registry(), { blocks: 'launch' });
  // The release of what failed stops the groups too, and so stops at the same point again.
  const again = setInterval(() => starting.child.exitCode === null && starting.child.kill('SIGCONT'), 100);
  t.after(() => clearInterval(again));
  refused(await starting, 'instructed', /instruction I1 blocks .*: S2 has not started/);
  clearInterval(again);
  assert.equal(project.startedIn('S2').length, 0);
  assert.deepEqual(project.left(), NOTHING);
  assert.partialDeepStrictEqual(await project.plan(), { state: 'queued', attempts: 0 });
  assert.equal((await project.session()).state, 'closed');
  assert.deepEqual((await project.rows('run')).map(({ live }) => live), [0]);
});

test('confirmed during the tests of an integration: nothing lands', async (t) => {
  const project = await startProject(t);
  await project.launch();
  const slow = slowTest(project);
  await project.ready({ 'src/hello.mjs': "export const hello = 'hello';\n", 'test/hello.test.mjs': slow.text });
  const trunk = project.git('rev-parse', 'dev');
  const landing = project.integrate();
  await slow.reached();
  confirm(project.registry(), { blocks: 'integration' });
  slow.free();
  refused(await landing, 'instructed', /instruction I1 blocks every landing/);
  assert.equal(project.git('rev-parse', 'dev'), trunk);
  assert.deepEqual((await project.rows('integration')).map(({ state }) => state), ['refused']);
  assert.deepEqual(project.left(), { ...KEPT, groups: 1 });

  // Acknowledged, it lands once lifted; a new one, not yet acknowledged, holds the done report.
  project.registry().write(TOOL, 'observed', (tx) => void tx.run("UPDATE instruction SET state = 'lifted'"));
  ok(await project.integrate());
  confirm(project.registry(), { blocks: 'none' });
  refused(await project.report(), 'pending', /instruction I2 waits for your acknowledgement: jorch ack I2/);
  ok(await project.S.jorch('ack', 'I2'));
  ok(await project.report());
});

const RUN = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
// A run whose `jorch integrate` is killed `when` the trunk moves.
async function cut(t, when) {
  const project = await startProject(t);
  await project.launch();
  await project.ready();
  const words = ['integrate', '--review', project.out('review.md')];
  assert.equal((await project.as(RUN)(...words, deadlyGit(t, 'update-ref', when))).signal, 'SIGKILL');
  return project;
}

for (const [blocks, acknowledged] of [['integration', true], ['all', false]]) {
  test(`a merge already on the trunk is recorded under ${blocks}, ${acknowledged ? '' : 'not '}acknowledged`, async (t) => {
    const project = await cut(t, 'after');
    const trunk = project.git('rev-parse', 'dev');
    confirm(project.registry(), { blocks });
    if (acknowledged) ok(await project.S.jorch('ack', 'I1'));
    const first = ok(await project.integrate()).stdout;
    assert.match(first, new RegExp(`is integrated: \\w+\\.\\.${trunk}\ntests: 1 ran in 1 file: [^\n]+\n$`));
    assert.equal(ok(await project.integrate()).stdout, first, 'asked again');
    assert.deepEqual((await project.rows('integration')).map(({ state }) => state), ['integrated']);
    if (!acknowledged) ok(await project.S.jorch('ack', 'I1'));
    ok(await project.report());

    // Nothing lands by the same way: a later commit is a landing of its own.
    project.commit({ 'src/more.mjs': 'export const more = 1;\n' });
    refused(await project.integrate(), 'instructed');
    assert.equal(project.git('rev-parse', 'dev'), trunk);
  });
}

test('a prepared merge that is not on the trunk is still refused under an instruction, and nothing lands', async (t) => {
  const project = await cut(t, 'before');
  const trunk = project.git('rev-parse', 'dev');
  confirm(project.registry(), { blocks: 'integration' });
  refused(await project.integrate(), 'instructed');
  ok(await project.S.jorch('ack', 'I1'));
  refused(await project.integrate(), 'instructed');
  assert.equal(project.git('rev-parse', 'dev'), trunk);
  assert.deepEqual((await project.rows('integration')).map(({ state }) => state), ['prepared']);
});
