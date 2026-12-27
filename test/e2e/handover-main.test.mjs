// Criteria 1, 2, 5, 6, 7, 9, 11 and 13 of increment 3, as the human lives them: the orchestrator is relieved while its runs
// work, nothing that waited for somebody is lost, and the former one closes on their word alone. Only `jorch` commands and the
// orders of the harness. S1 is the first orchestrator.
import { NOTHING, ok, planText, refused, startProject, testFile } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HANDOVER_DELAY } from '../../src/config.mjs';

const GO = 'Give the go (Recommended)';
const CLOSE = 'Close it (Recommended)';
const PLANS = Object.fromEntries([['p', 'hello'], ['q', 'other'], ['r', 'third'], ['s', 'fourth']]
  .map(([file, name]) => [`${file}.md`, planText(name)]));

const idOf = (stderr, what) =>
  new RegExp(`^notice (\\d+): ${what}$`, 'm').exec(stderr)?.[1] ?? assert.fail(`${what} not in:\n${stderr}`);
const leases = async (project) => (await project.rows('lease')).map(({ session, state }) => `${session} ${state}`);
const hand = (project, harness, note = 'Look at the parser.') => harness.jorch('handover', '--note', project.text(note));

// The work of a run, merged and reported, its turn over.
async function finish(project, address) {
  await project.ready({ [`src/${address}.mjs`]: '', [`test/${address}.test.mjs`]: testFile(address) }, address);
  ok(await project.integrate(address));
  ok(await project.report({ Detail: `\n- D1: test/${address}.test.mjs\n- Deviations: none` }, address));
  await project.harness(address).endTurn();
}

// From one orchestrator to the next.
async function relieve(project, from, to) {
  ok(await hand(project, project.harness(from)));
  await project.harness(from).endTurn();
  return ok(await project.harness(to).jorch('takeover'));
}

test('the orchestrator hands over at its threshold with two runs alive: nothing is lost, and the open question is asked again',
  async (t) => {
    const project = await startProject(t, PLANS);
    const { H, O, fake, text } = project;
    await project.launch();
    await project.launch('q.md', 'other');
    await project.go('r.md');
    const [S, T] = ['S2', 'S3'].map(project.harness);

    // The size of its context is told at the threshold, not one token before, then at the next step.
    const told = async (tokens) => {
      await O.think(tokens);
      return ok(await O.jorch('status')).stderr;
    };
    assert.doesNotMatch(await told(199_999), /context/);
    const first = await told(200_000);
    assert.match(first, /Next: at a safe point, jorch handover --note <file>/);
    ok(await O.jorch('ack', idOf(first, 'context 200000')));
    assert.doesNotMatch(await told(249_999), /context/);
    assert.match(await told(250_000), /^notice \d+: context 250000$/m);

    // What waits for the job: two choices, one of which S1 has dealt with, a report, a request, and a question left open.
    const choose = async (subject) => {
      const options = [{ label: 'One', description: 'The first.' }, { label: 'Two', description: 'The second.' }];
      const file = text(JSON.stringify({ about: 'hello', subject, question: `Which ${subject}?`, options }));
      await project.gate(O, 'Two', 'arbitration', '--file', file);
      return `G${(await project.rows('gate')).at(-1).id}`;
    };
    await choose('port');
    // A choice wakes nobody: what waits for the job is a go, whose command is still to run.
    const need = async (name) => {
      await project.gate(O, GO, 'go', '--type', 'talk', '--name', name, '--need', `${name}, please.`);
      return `G${(await project.rows('gate')).at(-1).id}`;
    };
    const [done, unread] = [await need('ONE'), await need('TWO')];
    const item = (await project.rows('notice')).find(({ object }) => object === done);
    ok(await O.jorch('ack', String(item.id)));
    await finish(project, 'S2');
    ok(await T.jorch('request', 'JORCH', 'act', '--file', text('Tag the trunk.')));
    const asked = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', 's.md')).stdout);

    const written = ok(await hand(project, O, 'Then the parser: S3 found it slow.\nother is active.'));
    assert.match(written.stdout, /^S4 takes over as soon as you have ended your turn[^]*^warning: [^]*> other is active\.$/m);
    assert.doesNotMatch(written.stdout, /> Then the parser/, 'a lead, not a state');
    const N = project.harness('S4');
    refused(await N.jorch('launch', 'third'), 'not-yet', /S1 holds the job/);
    // After the note: the other run reports, and the human writes in the former window.
    await finish(project, 'S3');
    await O.type('And call it Bob.');
    await O.endTurn();
    const { stdout, stderr } = ok(await N.jorch('takeover'));
    assert.deepEqual(await leases(project), ['S1 relieved', 'S4 active']);

    // The state, read at the transfer, then what the registry does not show of it, then the note.
    const parts = [/^S3 run OTHER: reported/m, /^plan third has its go and waits/m, /^decided by the human in S1, /m,
      /^lapsed at the transfer, to be asked again if it still matters, once the human writes in this window:$/m, /"fourth"/,
      /^ {2}option: "Give the go/m, /^the human wrote in S1 after its note$/m, /^warning: .*above the note/m,
      /^ {2}> other is active\.$/m,
      /^note of S1, written at .*:\n {2}> Then the parser: S3 found it slow\.$/m];
    parts.reduce((from, part) => {
      const found = stdout.slice(from).search(part);
      assert.ok(found >= 0, `${part} is not there, or too early, in:\n${stdout}`);
      return from + found + 1;
    }, 0);
    for (const item of ['report S2', 'report S3', 'request Q1', `gate-decided ${unread}`]) idOf(stderr, item);
    assert.doesNotMatch(stderr, new RegExp(`gate-decided ${done}$|context|gate-unanswered`, 'm'));
    // The runs were neither stopped nor told.
    assert.deepEqual(['S2', 'S3'].map((address) => project.startedIn(address).length), [1, 1]);
    assert.deepEqual((await project.rows('notice')).filter(({ recipient }) => ['S2', 'S3'].includes(recipient)), []);
    assert.match(ok(await H('gate', 'list', '--about', 'fourth')).stdout, /^G\d+ go lapsed/m);

    // The former window has nothing left to decide nor to do.
    refused(await O.jorch('launch', 'third'), 'relieved', /S4 holds the job now/);
    await O.answer(asked, GO);
    ok(await H('gate', 'list'));
    assert.doesNotMatch(ok(await H('status')).stdout, /^plan fourth has its go/m);
    // The new one launches on the go given before the transfer, asks again once the human is there, answers, and closes the runs.
    assert.match(ok(await N.jorch('launch', 'third')).stdout, /^S5 runs third/);
    await N.type('What is left?');
    await project.gate(N, GO, 'go', 's.md');
    assert.match(ok(await H('status')).stdout, /^plan fourth has its go and waits/m);
    ok(await N.jorch('answer', '1', '--file', text('Tagged.')));
    assert.equal((await project.rows('request'))[0].state, 'answered');
    for (const address of ['S2', 'S3']) {
      assert.match(ok(await N.jorch('close', address)).stdout, new RegExp(`^${address} is closed`));
      assert.deepEqual(project.left(address), NOTHING);
    }
    assert.deepEqual(fake.groups(), ['S1-1', 'S4-2', 'S5-1']);
  });

test('a relieved orchestrator stays open until the human says yes, through another handover, a resume and a replacement',
  async (t) => {
    const project = await startProject(t);
    const { H, O, fake, repo } = project;
    await relieve(project, 'S1', 'S2');
    const N = project.harness('S2');
    await N.type('Are you there?');
    const open = async (...former) => {
      const { stdout } = ok(await H('status'));
      for (const [address, by] of former) assert.match(stdout, new RegExp(`^${address} JORCH: relieved by ${by}$`, 'm'));
    };
    await open(['S1', 'S2']);
    refused(await N.jorch('close', 'S1'), 'closure-needed');
    await project.gate(N, 'Keep it open', 'closure', '--session', 'S1');
    refused(await N.jorch('close', 'S1'), 'closure-needed', /has not agreed/);
    await project.gate(N, CLOSE, 'closure', '--session', 'S1');

    // The yes was given to S2, which is relieved before it has carried it out.
    await relieve(project, 'S2', 'S3');
    const L = project.harness('S3');
    await open(['S1', 'S2'], ['S2', 'S3']);
    assert.deepEqual(fake.groups(), ['S1-1', 'S2-2', 'S3-3']);
    assert.match(ok(await L.jorch('close', 'S1')).stdout, /^S1 is closed/);
    assert.deepEqual(fake.groups(), ['S2-2', 'S3-3']);

    // The holder dies: it is the one that is resumed, never a relieved one.
    await L.die();
    refused(await H('resume', 'S2'), 'relieved', /S3 holds the job now/);
    ok(await H('resume', 'S3'));
    await open(['S2', 'S3']);
    // Replaced, the holder is stopped. The one relieved before is left as it is.
    assert.match(ok(await H('start', repo, '--permission-mode', 'manual', '--replace')).stdout, /^S4 is the orchestrator/);
    assert.deepEqual(fake.groups().map((name) => name.split('-')[0]), ['S2', 'S4']);
    await open(['S2', 'S3']);
    assert.match(ok(await H('close', 'S2')).stdout, /^S2 is closed: its conversation is kept$/m);
    assert.deepEqual(fake.groups().map((name) => name.split('-')[0]), ['S4']);
  });

test('a relief that cannot be made leaves nothing: the orchestrator keeps the job, and the human is told the second time',
  async (t) => {
    const project = await startProject(t);
    const { H, O, fake } = project;
    await project.go();

    // Refused at once: nothing is written.
    refused(await hand(project, O, ''), 'no-text');
    refused(await hand(project, O, `The key is ghp_${'a1'.repeat(18)}`), 'secret');
    ok(await H('talk', 'CHAT'));
    refused(await hand(project, project.harness('S2')), 'not-orchestrator');
    assert.deepEqual([(await project.rows('handover')).length, (await project.rows('session')).length], [0, 2]);

    // A harness that exits at once, then an agent that never takes over.
    fake.set({ start: 'die' });
    refused(await hand(project, O), 'start-failed', /handover-failed S1\nS3 does not relieve S1/);
    fake.set({});
    assert.doesNotMatch(ok(await H('status')).stdout, /^waits for you/m);
    ok(await hand(project, O));
    refused(await hand(project, O), 'handing-over', /S4/);
    await O.endTurn();
    seed(project.registry(), (tx) => tx.run('UPDATE handover SET deadline = deadline - ?', HANDOVER_DELAY));
    const { stdout } = ok(await H('status'));
    assert.match(stdout, /^waits for you, S1: notice \d+: S4 does not relieve S1.*Given up 2 times in a row/m);
    for (const address of ['S3', 'S4']) {
      assert.equal((await project.session(address)).state, 'closed');
      refused(await H('resume', address), 'not-orchestrator', /S1 holds the job now/);
    }
    assert.deepEqual(fake.groups(), ['S1-1', 'S2-1']);
    assert.deepEqual(await leases(project), ['S1 active']);
    assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S5 runs hello/);
  });
