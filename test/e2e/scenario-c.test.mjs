// Scenario C, with criteria 4, 7, 10 and 12 of increment 3: a handover is cut just before or just after the transfer, by the
// death of one of the two sessions, while two runs live, requests are open and an instruction is in force. Only `jorch` commands
// and the orders of the harness; a delay passes by moving the recorded times back.
import { ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_DELAY, HANDOVER_DELAY } from '../../src/config.mjs';

const PLANS = { 'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('third') };
const leases = async (project) => (await project.rows('lease')).map(({ session, state }) => `${session} ${state}`);
const handovers = async (project) =>
  (await project.rows('handover')).map((row) => `${row.outgoing} ${row.incoming} ${row.state}`);
const hand = (project, harness, note = 'Look at the parser.') => harness.jorch('handover', '--note', project.text(note));
const ago = (project, ms) => seed(project.registry(), (tx) => tx.run('UPDATE handover SET deadline = deadline - ?', ms));

test('scenario C: cut before the transfer the job stays, cut after it only the new holder is resumed, and nothing asked is lost',
  async (t) => {
    const project = await startProject(t, PLANS);
    const { H, O, fake, text } = project;
    const [S, T] = ['S2', 'S3'].map(project.harness);
    await project.launch();
    await project.launch('q.md', 'other');
    await project.go('r.md');
    await project.instruct({ words: 'no push today', blocks: 'push' });
    // The orchestrator has not acknowledged it: once relieved, it owes it no more.
    for (const one of [S, T]) ok(await one.jorch('ack', 'I1'));
    // One request in each direction, between JORCH and a run and between the two runs, each handed to its addressee.
    const ask = async (from, to, words) => ok(await from.jorch('request', to, 'question', '--file', text(words)));
    await ask(O, 'hello', 'Is it slow?');
    await ask(S, 'JORCH', 'Which port?');
    await ask(S, 'other', 'Which file is yours?');
    await ask(T, 'hello', 'Which name?');
    for (const one of [O, S, T]) ok(await one.jorch('status'));
    const handed = async () => (await project.rows('notice')).filter((row) => row.kind === 'request' && row.marks);
    assert.deepEqual((await handed()).map(({ recipient }) => recipient).sort(), ['S0', 'S2', 'S2', 'S3']);

    // Cut before the transfer: the incoming session dies.
    ok(await hand(project, O));
    await project.harness('S4').die();
    await until('its end', () => project.left('S4').groups === 0);
    assert.match(ok(await O.jorch('status')).stderr, /handover-failed S1\nS4 does not relieve S1.*no longer runs/);
    assert.deepEqual([await leases(project), (await project.session('S4')).state], [['S1 active'], 'closed']);
    refused(await H('resume', 'S4'), 'not-orchestrator', /S1 holds the job now/);

    // Cut in the middle: the note says that a plan is queued, the human withdraws its go, and the former holder dies.
    assert.match(ok(await hand(project, O, 'third is queued: launch it.')).stdout,
      /^warning: [^]*\n {2}> third is queued: launch it\.$/m);
    ok(await H('gate', 'withdraw', 'third'));
    await O.die();
    const N = project.harness('S5');
    const { stdout } = ok(await N.jorch('takeover'));
    assert.doesNotMatch(stdout, /^plan third/m);
    assert.match(stdout, /^warning: these lines .*\n {2}> third is queued[^]*^note of S1[^]*> third is queued: launch it\.$/m);
    // The instruction is given to the new holder, which acts no further before it has acknowledged it.
    refused(await N.jorch('launch', 'third'), 'unacknowledged', /jorch ack I1/);
    ok(await N.jorch('ack', 'I1'));
    refused(await N.jorch('launch', 'third'), 'no-go');
    assert.deepEqual(await leases(project), ['S1 relieved', 'S5 active']);
    // One run is relieved in its turn: its requests take the new address, both ways.
    ok(await hand(project, S));
    await S.endTurn();
    const R = project.harness('S6');
    // Both were handed to the former one: the new one is given them again.
    assert.match(ok(await R.jorch('takeover')).stderr, /request Q1\n[^]*request Q4\n/);

    // Cut after the transfer: the new holder dies, and it alone is resumed.
    const { harness_id: id } = await project.session('S5');
    await N.die();
    await until('its end', () => project.left('S5').groups === 0);
    refused(await H('resume', 'S1'), 'relieved', /S5 holds the job now/);
    refused(await H('resume', 'S4'), 'not-orchestrator', /S5 holds the job now/);
    refused(await R.jorch('resume', 'S5'), 'not-orchestrator');
    ok(await H('resume', 'S5'));
    assert.partialDeepStrictEqual(project.startedIn('S5').at(-1), { resumed: true, id });
    refused(await H('resume', 'S5'), 'not-interrupted');
    assert.match(ok(await N.jorch('takeover')).stdout, /> third is queued: launch it\./);

    assert.deepEqual((await project.rows('request')).map(({ sender, addressee, state }) => `${sender} ${addressee} ${state}`),
      ['S0 S6 open', 'S6 S0 open', 'S6 S3 open', 'S3 S6 open']);
    // Each command of a session hands it what waits for it, once: all of it is kept.
    const heard = new Map();
    const run = async (one, ...args) => {
      heard.set(one, (heard.get(one) ?? '') + ok(await one.jorch(...args)).stderr);
      return heard.get(one);
    };
    for (const [one, request] of [[R, 1], [N, 2], [T, 3], [R, 4]]) {
      await run(one, 'answer', String(request), '--file', text(`Answer ${request}.`));
    }
    for (const [one, words] of [[N, /answers Q1[^]*> Answer 1\./], [R, /JORCH answers Q2[^]*> Answer 2\./],
      [R, /answers Q3[^]*> Answer 3\./], [T, /answers Q4[^]*> Answer 4\./]]) {
      await until(`${words}`, async () => words.test(await run(one, 'status')));
    }
    // The instruction is given to the new ones, which owe it. The former ones owe nothing, and are never late.
    ok(await R.jorch('ack', 'I1'));
    for (const one of [N, R, T]) await one.endTurn();
    project.later(3 * DELIVERY_DELAY);
    ok(await H('status'));
    const late = (await project.rows('notice')).filter(({ kind }) => kind === 'late').map(({ object }) => object);
    for (const former of ['S1', 'S2', 'S4']) assert.ok(!late.includes(former), `${former} is said late`);
    assert.deepEqual(fake.groups(), ['S3-1', 'S5-3', 'S6-2']);
  });

test('a turn that never ends gives the handover up at the deadline, and JORCH is told of a run whose two sessions are dead',
  async (t) => {
    const project = await startProject(t);
    const { H, O, S, fake } = project;
    await project.launch();

    // A minute before the deadline, nothing is given up.
    ok(await hand(project, O));
    ago(project, HANDOVER_DELAY - 60_000);
    ok(await H('status'));
    assert.deepEqual(await handovers(project), ['S1 S3 open']);
    ago(project, 60_000);
    assert.match(ok(await O.jorch('status')).stderr, /S3 does not relieve S1.*not taken over in time.*turn running/);
    assert.deepEqual([await handovers(project), await leases(project)], [['S1 S3 given-up'], ['S1 active']]);
    assert.deepEqual(fake.groups(), ['S1-1', 'S2-1']);

    ok(await hand(project, S));
    await S.die();
    await project.harness('S4').die();
    await until('the end of both', () => project.left('S2').groups === 0 && project.left('S4').groups === 0);
    ago(project, HANDOVER_DELAY);
    // Its wait, which the end of its turn arms, wakes the orchestrator with both.
    fake.listen();
    await O.endTurn();
    await until('the wake-up', async () => /interrupted S2\n[^]*jorch resume S2/.test((await O.woken()).join('\n')));
    refused(await O.jorch('resume', 'S4'), 'given-up');
    assert.match(ok(await O.jorch('resume', 'S2')).stdout, /^S2 goes on/);
    assert.deepEqual((await project.rows('run')).map(({ session, live }) => `${session} ${live}`), ['S2 1']);
  });
