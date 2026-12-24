// Criteria 3 and 8 of increment 3, as one story: a run in the middle of its task is relieved, with a failed try behind it, files
// that are not committed and processes of its own. The new session ends the same task in the same worktree. S1 is the
// orchestrator, S2 the run, S3 the session that relieves it.
import { NOTHING, WORK, ok, planText, refused, startProject, testFile } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

const TASK = { id: 'b1', type: 'shell', status: 'running', description: 'the server', command: 'npm start' };
// A clock that runs 200 times faster, and is the monotonic one: the 90 s of `takeover` pass in half a second.
const FAST = 'const at = Date.now(); Date.now = () => at + Math.round(performance.now() * 200);';
const HURRY = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(FAST)}` };

test('a run relieved in the middle of its task: the files are as they were, and the new one ends it, merges and reports',
  async (t) => {
    const project = await startProject(t, { 'p.md': planText('hello', { criterion: ['test', '-e', 'src/right.mjs'] }) });
    const { O, S, fake, path, inTree } = project;
    const N = project.harness('S3');
    await project.launch();

    // A first try that is red, then a first merge.
    ok(await S.jorch('task', 'start'));
    project.commit(WORK);
    assert.match(ok(await S.jorch('task', 'check')).stdout, /^red: /);
    ok(await S.jorch('task', 'start'));
    const first = project.commit({ 'src/right.mjs': '', 'NOTES.md': 'out of the scope\n' });
    assert.match(ok(await S.jorch('task', 'check')).stdout, /^green: /);
    project.review(first);
    ok(await project.integrate());
    // Then work in progress: modified, staged, staged then modified, untracked.
    project.write({ 'src/hello.mjs': 'half\0 done\r\n', 'src/staged.mjs': 'a\n', 'src/both.mjs': 'b\n' });
    inTree('S2', 'add', 'src/staged.mjs', 'src/both.mjs');
    project.write({ 'src/both.mjs': 'c\n', 'test/new.test.mjs': '\u00e9\0' });
    const files = ['src/hello.mjs', 'src/staged.mjs', 'src/both.mjs', 'test/new.test.mjs'];
    const print = () => [inTree('S2', 'status', '--porcelain'), inTree('S2', 'ls-files', '--stage'),
      ...files.map((name) => createHash('sha256').update(readFileSync(join(path(), name))).digest('hex'))];
    const child = await S.detach();
    const [before, task] = [print(), await project.rows('task')];

    // Its context is large. The human has written to it, and its server still runs when it ends its turn.
    await S.think(200_000);
    assert.match(ok(await S.jorch('status')).stderr,
      /Next: at a safe point, with nothing left in the background, jorch handover --note <file>/);
    await S.type('Be quick.');
    ok(await S.jorch('handover', '--note', project.text('The parser is half rewritten.')));
    await S.endTurn([TASK]);
    const taking = () => project.as({ JORCH_SESSION: 'S3', JORCH_ATTEMPT: '2' })('takeover', HURRY);
    refused(await taking(), 'outgoing-busy', /S2 still has a check, a merge or a background task under way/);
    assert.deepEqual(fake.groups(), ['S1-1', 'S2-1', 'S3-2']);
    await S.type('The server has stopped.', { origin: 'task-notification' });
    await S.endTurn();

    const { stdout } = ok(await N.jorch('takeover'));
    assert.deepEqual([print(), await project.rows('task')], [before, task]);
    assert.match(stdout, /^slots: 1 of 3, held by S3 \(hello\)$/m);
    assert.match(stdout, /^task: done, 1 of 2 tries failed$/m);
    assert.match(stdout, /^files not committed: .*src\/both\.mjs.*test\/new\.test\.mjs$/m);
    assert.match(stdout, /^note of S2, written at .*:\n {2}> The parser is half rewritten\.$/m);
    assert.deepEqual(fake.groups(), ['S1-1', 'S3-2'], 'S2 is stopped, with what it has started');
    const { size } = statSync(child);
    await pause(200);
    assert.equal(statSync(child).size, size, 'its detached child writes nothing more');

    // The same task goes on: checked, merged and reported by the new one.
    const head = project.commit({ 'src/hello.mjs': WORK['src/hello.mjs'], 'test/new.test.mjs': testFile('new') });
    assert.match(ok(await N.jorch('task', 'check')).stdout, new RegExp(`^green: ${head}\n`));
    project.review(head);
    ok(await N.jorch('integrate', '--review', project.out('review.md')));
    ok(await project.report({ SHA: head }, 'S3'));
    await N.endTurn();
    assert.equal(project.merges(), 2);
    assert.match((await project.rows('report'))[0].anomalies, /outside the scope: NOTES\.md/, 'the merge of S2 is counted too');
    assert.partialDeepStrictEqual(await project.plan(), { state: 'done', attempts: 1 });
    // The human wrote to S2: the run that goes on is theirs to close.
    ok(await O.jorch('ack', 'S3'));
    refused(await O.jorch('close', 'S3'), 'closure-needed', /wrote: human/);
    await project.gate(N, 'Close it (Recommended)', 'closure');
    assert.match(ok(await O.jorch('close', 'S3')).stdout, /^S3 is closed$/m);
    assert.deepEqual(project.left('S2'), NOTHING);
    assert.deepEqual((await project.rows('run')).map(({ session, live }) => `${session} ${live}`), ['S3 0']);
  });
