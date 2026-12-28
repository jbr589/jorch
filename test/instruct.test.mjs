// The question that confirms or lifts an instruction: what it takes from the file, what it says, and what it refuses.
import { answer } from './helpers/answer.mjs';
import { ok, refused } from './helpers/e2e.mjs';
import { WORDS, confirm, setUp } from './helpers/instruction.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

test('words too long for the question of their confirmation are refused, and make no gate', async (t) => {
  const { registry, says, file, O } = setUp(t);
  const words = 'no launch tonight '.repeat(120).trim();
  says(words);
  const result = await O('instruct', '--file', file({ words, scope: 'all', blocks: 'launch' }));
  refused(result, 'question-too-long', /take \d+ characters off the question\. Shorten the text, then ask again/);
  assert.deepEqual(registry.all('SELECT * FROM gate'), []);
  assert.deepEqual(registry.all("SELECT act FROM event WHERE act = 'gate-ask'"), []);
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
