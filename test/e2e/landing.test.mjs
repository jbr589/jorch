// A talk lands by `jorch integrate` the work that the human accepts in it, from its first commit to its closure. Only `jorch`
// commands.
import { PROJECT } from '../helpers/repo.mjs';
import { KEPT, NOTHING, WORK, ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

const MERGE = 'Merge it (Recommended)';
const CLOSE = 'Close it (Recommended)';
const STAYS = 'Then dev stays on this machine: jorch does not push this repository. To have it do so: docs/getting-started.md, "The push of the trunk"';
const SETTINGS = JSON.stringify({ ...PROJECT, notCode: ['docs/**', 'art/**'] });

// The talk S2 of a started project, and what it does there.
async function talking(t) {
  const project = await startProject(t, { 'jorch.json': SETTINGS, 'p.md': planText() });
  ok(await project.H('talk', 'CHAT'));
  await until('the turn of the talk', async () => (await project.session('S2')).turn === 1);
  const talk = project.harness('S2');
  const review = project.out('review.md', 'S2');
  const trial = () => project.text('Run it: it says hello.');
  return {
    ...project,
    talk,
    reviewed: review,
    yes: (...args) => project.gate(talk, MERGE, 'acceptance', '--file', trial(), ...args),
    ask: (...args) => talk.jorch('gate', 'ask', 'acceptance', '--file', trial(), ...args),
    async closes() {
      const fields = { Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'd', Frictions: 'none', Review: 'n/a', Tests: 'n/a' };
      const file = project.out('report.md', 'S2');
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      ok(await talk.jorch('report', file));
    },
    async agrees() {
      await project.gate(talk, CLOSE, 'closure');
      await talk.endTurn();
    },
  };
}

test('a talk lands code, then a picture alone, lands again once the human has written after its report, and closes', async (t) => {
  const made = await talking(t);
  const { O, git, talk, reviewed: review } = made;
  const landed = async (...args) => {
    const [base, head] = [git('rev-parse', 'dev'), made.inTree('S2', 'rev-parse', 'HEAD')];
    const { stdout } = ok(await talk.jorch('integrate', ...args));
    const [first, ...rest] = stdout.split('\n');
    assert.equal(first, `${head} is integrated: ${base}..${git('rev-parse', 'dev')}`);
    return rest;
  };

  const code = made.commit(WORK);
  made.review(code);
  await made.yes('--review', review);
  assert.deepEqual(await landed('--review', review), ['tests: 1 ran in 1 file: test/hello.test.mjs.', STAYS, '']);

  made.commit({ 'art/legs.png': 'legs\n' });
  await made.yes();
  // The test of the former landing is played again, though nothing of this one needs a test.
  assert.deepEqual(await landed(), ['tests: 1 ran in 1 file: test/hello.test.mjs.', STAYS, '']);

  // A yes given before the report does not land after it, until the human writes there.
  made.commit({ 'art/arms.png': 'arms\n' });
  await made.yes();
  await made.closes();
  await talk.endTurn();
  refused(await talk.jorch('integrate'), 'reported');
  refused(await made.ask(), 'reported', /the human has not written since/);
  assert.equal(made.merges(), 2);
  await talk.type('keep the arms too');
  await made.yes(); // the question itself takes these words, before any merge
  assert.deepEqual(await landed(), ['tests: 1 ran in 1 file: test/hello.test.mjs.', STAYS, '']);
  assert.equal((await made.session('S2')).state, 'active');

  await made.closes();
  await talk.endTurn();
  await made.agrees();
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(made.left('S2'), NOTHING);
  assert.equal(made.merges(), 3);
  assert.equal(git('show', 'dev:art/arms.png'), 'arms');
});

// The question of the merge in the talk S2, as `ask` prints it, and what `jorch close` says of it once the talk has reported.
const asking = async (made) => JSON.parse(ok(await made.ask()).stdout);
const merge = async (made) => (await made.rows('gate')).find((row) => row.type === 'acceptance');
const OPEN = 'it is the acceptance of a work, asked in S2: its answer ends it. When its window shows it no more, the human writes there, '
  + 'and S2 asks it again';

test('a done report of a talk ends the question of a merge that was answered in words, or whose commit it has taken out: it closes', async (t) => {
  const cases = [
    // [what happens, the words of the human in the dialog, whether the commit is taken out, a yes given ahead]
    ['words, the commit kept', 'No, I do not want it any more.', false, false],
    ['words, the commit taken out', 'No, I do not want it any more.', true, true],
    ['no answer, the commit taken out', undefined, true, false],
    ['no answer, the commit taken out, a yes given ahead', undefined, true, true],
  ];
  for (const [name, words, out, ahead] of cases) {
    await t.test(name, async (t) => {
      const made = await talking(t);
      const { O, talk } = made;
      if (ahead) await made.gate(O, 'Close them (Recommended)', 'closure', '--ahead');
      made.commit({ 'art/legs.png': 'legs\n' });
      await talk.answer(await asking(made), words);
      if (out) made.inTree('S2', 'reset', '-q', '--hard', 'HEAD~1');
      assert.equal((await merge(made)).state, 'asked');
      await made.closes();
      await talk.endTurn();
      const { state, decision, decided_at: at } = await merge(made);
      assert.deepEqual([state, decision, at !== null], ['lapsed', null, true]);
      if (!ahead) await made.gate(O, 'Close them (Recommended)', 'closure', '--session', 'S2');
      ok(await O.jorch('close', 'S2'));
      assert.equal((await made.session('S2')).state, 'closed');
      assert.deepEqual(made.left('S2'), out ? NOTHING : KEPT);
      assert.equal(made.merges(), 0);
    });
  }
});

test('the question of a merge that nobody has answered holds the closure of its talk back, and what jorch says of it ends it', async (t) => {
  for (const ahead of [false, true]) {
    await t.test(ahead ? 'a yes given ahead' : 'none', async (t) => {
      const made = await talking(t);
      const { H, O, talk } = made;
      if (ahead) await made.gate(O, 'Close them (Recommended)', 'closure', '--ahead');
      made.commit({ 'art/legs.png': 'legs\n' });
      await talk.answer(await asking(made));
      await made.closes();
      await talk.endTurn();
      const { id, state } = await merge(made);
      assert.equal(state, 'asked');
      const refusal = await O.jorch('close', 'S2');
      refused(refusal, 'gate-open');
      assert.ok(refusal.stderr.split('\n')[0].endsWith(`: G${id} waits for the human in S2: ${OPEN}`), refusal.stderr);
      refused(await H('gate', 'withdraw', `G${id}`), 'not-withdrawable', new RegExp(`: ${OPEN}$`, 'm'));
      // As it says: the human writes there, and the same question comes back.
      await talk.type('Ask me again.');
      const again = await asking(made);
      assert.equal(again.questions[0].header, `G${id}`);
      await talk.answer(again, 'Not as it is');
      made.inTree('S2', 'reset', '-q', '--hard', 'HEAD~1');
      await made.closes();
      await talk.endTurn();
      if (!ahead) await made.gate(O, 'Close them (Recommended)', 'closure', '--session', 'S2');
      ok(await O.jorch('close', 'S2'));
      assert.deepEqual(made.left('S2'), NOTHING);
    });
  }
});

test('a talk reopened asks for its yes again, and still tests what others landed before its last merge', async (t) => {
  const made = await talking(t);
  const { H, O, git, talk, reviewed: review } = made;
  const [base] = (await made.rows('worktree')).map((row) => row.base);
  // Somebody else lands a test of the word, which the talk has not in its branch.
  const guard = "import assert from 'node:assert/strict';\nimport { existsSync, readFileSync } from 'node:fs';\nimport { test } from 'node:test';\n"
    + "test('the word', () => assert.ok(!existsSync('src/word.mjs') || !readFileSync('src/word.mjs', 'utf8').includes('bye')));\n";
  made.commitOnTrunk({ 'test/word.test.mjs': guard });

  made.review(made.commit(WORK));
  await made.yes('--review', review);
  ok(await talk.jorch('integrate', '--review', review));
  made.review(made.commit({ 'src/word.mjs': "export const word = 'bye';\n", 'test/bye.test.mjs': testFile('says bye') }));
  await made.yes('--review', review);
  await made.closes();
  await talk.endTurn();
  await made.agrees();
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(made.left('S2'), KEPT);

  ok(await H('reopen', 'S2'));
  await until('the reopened talk', async () => (await made.session('S2')).turn === 1);
  assert.deepEqual((await made.rows('worktree')).map((row) => row.base), [base]);
  const trunk = git('rev-parse', 'dev');
  refused(await talk.jorch('integrate', '--review', review), 'not-accepted');
  await made.yes('--review', review);
  refused(await talk.jorch('integrate', '--review', review), 'tests-red', /the word/);
  assert.equal(git('rev-parse', 'dev'), trunk);
});
