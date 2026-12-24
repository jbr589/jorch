// Scenario X, with criterion 2 of several repositories: two of them have a plan of the same name and the same text. A bare name is
// refused by every command that reads one, and starts nothing in the wrong repository. Only `jorch` commands.
import { addWeb, ok, planText, refused, startProject } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const GO = 'Give the go (Recommended)';
const BOTH = /: give one of repo:kiwi, web:kiwi$/m;
const UNKNOWN = /No repository is named api: repo, web/;

test('scenario X: two gos for the same name, one slot free: the plan named in full runs, the other waits for the slot', async (t) => {
  const project = await startProject(t, { 'kiwi.md': planText('kiwi') });
  const { O, state, rows } = project;
  const web = await addWeb(t, project, { 'kiwi.md': planText('kiwi') });
  writeFileSync(join(state, 'config.json'), JSON.stringify({ slots: 1 }));
  for (const name of ['repo', 'web']) await project.go(`${name}:kiwi.md`);
  assert.deepEqual((await rows('gate')).map(({ repo }) => repo), [project.repo, web.repo]);
  assert.deepEqual((await rows('plan')).map(({ repo, state: at }) => [repo, at]), [[project.repo, 'queued'], [web.repo, 'queued']]);

  refused(await O.jorch('launch', 'kiwi'), 'ambiguous-plan', BOTH);
  assert.equal((await rows('session')).length, 1, 'nothing has started');
  assert.match(ok(await O.jorch('launch', 'web:kiwi')).stdout, /^S2 runs web:kiwi\. /);
  refused(await O.jorch('launch', 'repo:kiwi'), 'no-slot', /by S2 \(web:kiwi\)/);
  await project.finish();
  ok(await O.jorch('close', 'S2'));
  assert.match(ok(await O.jorch('launch', 'repo:kiwi')).stdout, /^S3 runs repo:kiwi\. /);
  assert.equal((await project.session('S3')).repo, project.repo);
});

test('each command that names a plan: a bare name of two is refused with both, one of a single repository is accepted', async (t) => {
  const project = await startProject(t, { 'kiwi.md': planText('kiwi'), 'solo.md': planText('solo') });
  const { H, O, text, rows } = project;
  await addWeb(t, project, { 'kiwi.md': planText('kiwi'), 'lone.md': planText('lone') });
  const proposal = (scope) => text(JSON.stringify({ words: 'no push today', scope, blocks: 'push' }));

  // gate ask: a bare path.
  refused(await O.jorch('gate', 'ask', 'go', 'kiwi.md'), 'ambiguous-plan', /: give one of repo:kiwi\.md, web:kiwi\.md$/m);
  for (const file of ['solo.md', 'lone.md', 'repo:kiwi.md', 'web:kiwi.md']) await project.gate(O, GO, 'go', file);
  // launch.
  refused(await O.jorch('launch', 'kiwi'), 'ambiguous-plan', BOTH);
  assert.match(ok(await O.jorch('launch', 'solo')).stdout, /^S2 runs repo:solo\. /);
  // gate withdraw.
  refused(await H('gate', 'withdraw', 'kiwi'), 'ambiguous-plan', BOTH);
  ok(await H('gate', 'withdraw', 'lone'));
  assert.deepEqual((await rows('plan')).map(({ name, state }) => `${name} ${state}`).sort(),
    ['kiwi queued', 'kiwi queued', 'lone no go', 'solo running']);
  // gate list.
  refused(await H('gate', 'list', '--about', 'kiwi'), 'ambiguous-plan', BOTH);
  assert.match(ok(await H('gate', 'list', '--about', 'solo')).stdout, /^G1 go decided/);
  // note.
  refused(await H('note', 'kiwi', '--file', text('the port is taken')), 'ambiguous-plan', BOTH);
  ok(await H('note', 'solo', '--file', text('the port is taken')));
  // request.
  refused(await O.jorch('request', 'kiwi', 'question', '--file', text('which port?')), 'ambiguous-plan', BOTH);
  assert.match(ok(await O.jorch('request', 'solo', 'question', '--file', text('which port?'))).stdout, /^Q1 is sent to repo:solo/);
  // decide.
  await O.type('keep port 80');
  const decide = (about, subject) => O.jorch('decide', '--about', about, '--subject', subject, '--words', 'keep port 80');
  refused(await decide('kiwi', 'port'), 'ambiguous-plan', BOTH);
  ok(await decide('solo', 'web:port')); // a subject with a colon is taken as it is
  // instruct.
  await O.type('no push today');
  refused(await O.jorch('instruct', '--file', proposal(['kiwi'])), 'ambiguous-plan', BOTH);
  ok(await O.jorch('instruct', '--file', proposal(['solo'])));

  // An unknown repository is refused with those known, wherever a plan is named.
  refused(await O.jorch('launch', 'api:kiwi'), 'unknown-plan', UNKNOWN);
  refused(await O.jorch('gate', 'ask', 'go', 'api:kiwi.md'), 'no-plan', UNKNOWN);
  refused(await H('gate', 'withdraw', 'api:kiwi'), 'unknown-plan', UNKNOWN);
  refused(await H('note', 'api:kiwi', '--file', text('x')), 'unknown-plan', UNKNOWN);
  refused(await O.jorch('request', 'api:kiwi', 'question', '--file', text('x')), 'unknown-addressee', UNKNOWN);
  refused(await decide('api:kiwi', 'port'), 'unknown-target', UNKNOWN);
  refused(await O.jorch('instruct', '--file', proposal(['api:kiwi'])), 'unknown-plan', UNKNOWN);

  // So is an object with a colon that says no revision.
  ok(await O.jorch('request', 'repo:solo', 'question', '--file', text('and this?'), '--object', 'api:the port'));
  assert.equal((await rows('request')).at(-1).object, 'api:the port');
  assert.equal((await rows('gate')).find(({ source }) => source === 'free').subject, 'web:port');
  assert.equal((await rows('session')).length, 2);
});
