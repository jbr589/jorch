// Instructions: who owes an acknowledgement, their end, and the two places where a start or a landing already under way meets one.
// What each act is refused by is in test/guard.test.mjs, the gate that confirms or lifts one in test/instruct.test.mjs.
import { seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY } from '../src/config.mjs';
import { forget } from '../src/reserve.mjs';
import { inForce, obstructed, owes } from '../src/guard.mjs';
import { evaluate } from '../src/pending.mjs';
import { pendingFor } from '../src/request.mjs';
import { TOOL } from '../src/registry.mjs';
import { answer } from './helpers/answer.mjs';
import { KEPT, NOTHING, deadlyGit, ok, refused, slowTest, startProject, until } from './helpers/e2e.mjs';
import { confirm, setUp } from './helpers/instruction.mjs';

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
