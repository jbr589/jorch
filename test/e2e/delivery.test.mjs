// Criteria 1, 8 and 9: what a session must learn reaches it, at work, idle or started again, and what nobody takes is signalled.
// Only `jorch` commands and the orders of the harness. A delay passes by moving the recorded times back in the registry.
import { seed } from '../helpers/repo.mjs';
import { ok, planText, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_DELAY as D, SILENCE_DELAY as SILENT } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';

const MIN = 60_000;
const DATE = '\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z';

// Everything recorded is that much older.
function mover(project) {
  const registry = project.registry();
  return (ms) =>
    seed(registry, (tx) => {
      tx.run('UPDATE notice SET at = at - ?1, since = since - ?1, marked_at = marked_at - ?1', ms);
      tx.run('UPDATE session SET turn_at = turn_at - ?1, deaf_since = deaf_since - ?1', ms);
      tx.run('UPDATE gate SET asked_at = asked_at - ?', ms);
    });
}
const notices = async (project, kind, object) =>
  (await project.rows('notice')).filter((row) => row.kind === kind && (!object || row.object === object));
// Before a jump of time, where every session listens: one that was just woken has no wait until its next one has started, and the
// jump would make hours of that instant. The end of a turn arms one, should the item have come during a turn.
const armed = (project) => until('a live wait of each session', async () => {
  const deaf = (await project.rows('session')).filter(({ listener }) => !isAlive(listener));
  for (const { address } of deaf) await project.harness(address).endTurn();
  return !deaf.length;
});
const status = async (project, ...args) => ok(await project.H('status', ...args)).stdout;
const atWork = (project) => until('the turn of S2', async () => (await project.session()).turn === 1);
const heard = async (harness, what, times) => (await harness.woken()).filter((text) => what.test(text)).length >= times;
const woken = (harness, what, times = 1) => until(`${times} wake-up(s) with ${what}`, () => heard(harness, what, times));
// The same for a session that takes several items: the end of each of its turns arms the next wait.
const told = (harness, what) =>
  until(`a wake-up with ${what}`, async () => (await heard(harness, what, 1)) || void (await harness.endTurn()));

test('an item is given at work, again 10 minutes after the turn, never a third time, and signalled once', async (t) => {
  const project = await startProject(t);
  const { H, O, S } = project;
  await project.launch();
  await atWork(project);
  const pass = mover(project);
  // What a command of the session gives it, on the error stream. The session has no wait: nothing else gives it anything.
  const given = async () => ok(await S.jorch('status')).stderr;
  const item = /^notice (\d+): go-withdrawn /m;

  ok(await H('gate', 'withdraw', 'hello'));
  const [, id] = (await given()).match(item);
  assert.doesNotMatch(await given(), item);
  pass(60 * MIN); // a turn that runs holds everything back
  assert.doesNotMatch(await given(), item);
  await status(project);
  assert.deepEqual(await notices(project, 'late', 'S2'), []);

  await S.endTurn();
  pass(D - MIN);
  assert.doesNotMatch(await given(), item);
  pass(MIN);
  assert.equal((await given()).match(item)?.[1], id);
  pass(D - MIN);
  assert.doesNotMatch(await given(), item);
  assert.deepEqual(await notices(project, 'late', 'S2'), []);
  pass(MIN);
  assert.doesNotMatch(await given(), item, 'a third delivery');
  const [late, ...more] = await notices(project, 'late', 'S2');
  assert.deepEqual([late.recipient, more], ['S0', []]);
  const forO = ok(await O.jorch('status')).stderr;
  assert.match(forO, /S2 is late: go-withdrawn /);
  // Acknowledged, the signal does not come back for the same cause.
  ok(await O.jorch('ack', String(late.id)));
  pass(D);
  await status(project);
  assert.equal((await notices(project, 'late', 'S2')).length, 1);
  assert.equal((await project.rows('notice')).find((row) => row.id === Number(id)).marks, 2);
});

test('two turns of the orchestrator end on an error: the report comes back once the outage is over, and is never called nothing', async (t) => {
  const project = await startProject(t);
  const { O } = project;
  await project.launch();
  ok(await O.jorch('ack', '1'));
  await O.endTurn();
  await project.finish();
  const pass = mover(project);
  // The wait that a hook starts, with a time limit such that it has `left` seconds before it ends by itself.
  const wait = async (left) => (await O.jorch('wait', '--hook', String(3600 + left))).stderr;
  const report = /^notice \d+: report S2$/m;
  for (const later of [0, D]) {
    pass(later);
    const text = await wait(60);
    assert.match(text, report);
    await O.type(text, { origin: 'task-notification' });
    await O.failTurn('overloaded_error');
  }
  pass(D);
  assert.doesNotMatch(ok(await O.jorch('status')).stderr, report); // what else is due is given here
  assert.match(await wait(0), report, 'its last word names what is open');
  assert.match(await status(project), /S1 is late: report S2 has waited too long/);
  pass(SILENT);
  assert.match(await wait(60), report);
  ok(await O.jorch('close', 'S2'));
  assert.equal(await wait(0), 'nothing is pending, end your turn\n');
});

test('an idle session is woken with the text, again after a compaction, a clear and a resume of its dead harness', async (t) => {
  const project = await startProject(t);
  const { O, S, fake } = project;
  fake.listen(); // from the next turn of the orchestrator, and from the start of the run
  await O.type('go on');
  await project.launch();
  await atWork(project);
  await project.finish();

  const sent = /sends back report 1: say more/;
  ok(await O.jorch('ack', 'S2', '--send-back', 'say more'));
  await woken(S, sent);
  await S.compact();
  await woken(S, sent, 2);
  await S.clear();
  await woken(S, sent, 3);

  await S.endTurn(); // what was queued runs now: a turn that goes on once stopped would end what T says of it
  await S.interrupt();
  await told(O, /turn-failed S2[^]*stopped by the human/);
  await S.die();
  await until('the end of the harness', () => project.left().groups === 0);
  ok(await project.H('status'));
  await told(O, /interrupted S2[^]*Next: jorch close S2, or jorch resume S2/);
  ok(await O.jorch('resume', 'S2'));
  // Another attempt: the marks of the former one do not count, and nobody else gives it again.
  await woken(S, sent);
  const [row] = await notices(project, 'sent-back', 'S2');
  assert.deepEqual([row.mark_attempt, row.marks], [2, 1]);
});

test('a permission, a failed turn, a silence, a killed wait and a question left open are shown and signalled', async (t) => {
  const project = await startProject(t, { 'p.md': planText(), 'q.md': planText('other') });
  const { O, S, fake } = project;
  fake.listen();
  await O.type('go on');
  await project.launch();
  await atWork(project);
  const pass = mover(project);

  await S.permission('Bash');
  const shown = await status(project);
  assert.match(shown, new RegExp(`^waits for you, S2: Bash waits for your answer since ${DATE}$`, 'm'));
  assert.match(shown, new RegExp(`^S2 run HELLO: active, waiting since ${DATE}$`, 'm'));
  const json = JSON.parse(await status(project, '--json'));
  const run = json.sessions.find(({ address }) => address === 'S2');
  assert.equal(run.observed, 'waiting');
  assert.equal(json.human.find(({ kind }) => kind === 'dialog').since, run.since);

  await S.failTurn('overloaded');
  await told(O, /turn-failed S2[^]*ended on an error \(overloaded\)/);
  await armed(project);
  pass(SILENT);
  await status(project);
  await told(O, /silent S2[^]*S2 stays silent/);
  await S.type('back');
  await S.endTurn();
  await status(project);
  assert.deepEqual((await notices(project, 'silent', 'S2')).map(({ handled }) => handled), [1]);

  // Hours of rest with a wait that lives: it is neither deaf nor late.
  await armed(project);
  pass(3 * SILENT);
  await status(project);
  assert.deepEqual(await notices(project, 'deaf'), []);
  assert.deepEqual(await notices(project, 'late', 'S2'), []);

  // Its wait, a process that the harness of this test has started, is killed: T starts no turn for it.
  await until('the deafness is seen', async () => {
    const { listener } = await project.session();
    try {
      if (listener) process.kill(JSON.parse(listener).pid, 'SIGKILL');
    } catch (error) {
      assert.equal(error.code, 'ESRCH');
    }
    await status(project);
    return (await project.session()).deaf_since !== null;
  });
  pass(D - MIN);
  await status(project);
  assert.deepEqual(await notices(project, 'deaf'), []);
  pass(MIN);
  await status(project);
  assert.equal((await notices(project, 'deaf', 'S2')).length, 1);
  await told(O, /deaf S2[^]*out of reach/);
  await S.type('again'); // the next turn arms another one
  await until('the signal is over', async () => {
    await status(project);
    return (await notices(project, 'deaf', 'S2'))[0].handled === 1;
  });

  // A question left open is asked again once, then shown to the human.
  ok(await O.jorch('gate', 'ask', 'go', 'q.md'));
  await told(O, /gate-unanswered G2/);
  pass(SILENT);
  await status(project); // what a command finds due is shown by the next one
  const late = await status(project);
  assert.match(late, new RegExp(`^waits for you, S1: G2 \\(go\\) waits for your answer since ${DATE}$`, 'm'));
  assert.match(late, /^waits for you, G2: notice \d+: G2 \(go\) waits for your answer in S1 /m);
});
