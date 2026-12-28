// What the human keeps open when words and yeses cross, as they live it: whatever the order in which they are recorded, their last
// words about a session win. Only `jorch` commands and the orders of the harness. S1 is the orchestrator.
import { keptS3, start } from '../helpers/closure.mjs';
import { ok, refused } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

// What a keep of S3 leaves of a yes about S2 and S3: S2 alone is ordered and closes.
async function keptIn({ notices, closureLine, refuses, close }, gate) {
  assert.match(await closureLine('S3'), /the human keeps S3 open/);
  await refuses(() => close('S3'), 'closure-needed', /keeps S3 open/);
  const last = (await notices('gate-decided')).filter(({ handled }) => !handled).at(-1);
  assert.deepEqual([last.object, last.text.split('\n')[1]], [gate, 'Next: run jorch close S2']);
  ok(await close('S2'));
}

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
