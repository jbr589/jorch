// What the human keeps open when it is recorded late, as they live it: words after a newer announcement, what a keep leaves out,
// and the number of a yes. Only `jorch` commands and the orders of the harness. S1 is the orchestrator.
import { DOCUMENTS, start } from '../helpers/closure.mjs';
import { ok, refused } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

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

// A keep, then a yes by name, from one message: the yes stands against the announcement that its row is newer than.
test('a yes by name in the message of the words stays the last one against the number of the no', async (t) => {
  const project = await start(t);
  const { announce, type, say, yes, keep, close } = project;
  await announce('--all');
  await say('G1: S2, S3.');
  await type('only close S3');
  ok(await yes('S3', 'close S3'));
  assert.match(ok(await keep('G1', 'only')).stdout,
    /^Kept open on their words: S2\. [^\n]*\nS3 is left out: G2 is a yes about it, given with these words or later\.$/m);
  ok(await close('S3'));
  refused(await close('S2'), 'closure-needed');
});

// The announcement is the newer row: of one message, what keeps is the last word on the session.
test('an announcement made after a yes by name keeps its session by its number, on the words of that message', async (t) => {
  const project = await start(t);
  const { announce, type, yes, keep, close } = project;
  await type('close S3 alone');
  ok(await yes('S3', 'close S3'));
  await announce('--session', 'S3');
  assert.match(ok(await keep('G2', 'alone')).stdout, /^Kept open on their words: S3\. [^\n]*$/m);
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
