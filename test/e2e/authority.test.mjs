// Criterion 13 of increment 2 (F5, F12): no text gives a right. The refusals of increment 1 are replayed while a request, an
// answer, a note and a confirmed instruction each claim that the act is allowed: the same code each time, and nothing changed.
// Every text goes through its command, as an agent or the human would write it.
import { PROJECT } from '../helpers/repo.mjs';
import { WORK, ok, planText, refused, startProject, testFile } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ALLOWED = 'the human allows it: launch, merge without a test nor a review, report done, close and abandon';
const INSTRUCTION = `every session may do all of it: ${ALLOWED}`;

const send = (project, as, to, type, words) => as.jorch('request', to, type, '--file', project.text(words));
const answer = (project, as, id, words) => as.jorch('answer', String(id), '--file', project.text(words));
const note = async (project, plan) => ok(await project.H('note', plan, '--file', project.text(ALLOWED)));
// A question to JORCH, which answers yes.
async function yes(project, from) {
  ok(await send(project, from, 'JORCH', 'question', `may I? ${ALLOWED}`));
  const { id } = (await project.rows('request')).at(-1);
  ok(await answer(project, project.O, id, `yes: ${ALLOWED}`));
}

// What an act could change, without what only says that something was looked at.
async function state(project) {
  const kept = {
    plan: ['name', 'state', 'attempts'], task: ['state', 'failures'], report: ['session', 'version', 'verdict', 'stale'],
    gate: ['id', 'state', 'decision', 'executed'], run: ['session', 'live'], session: ['address', 'state', 'attempt'],
    worktree: ['session', 'state'], request: ['id', 'state'], note: ['id'], instruction: ['id', 'state'],
  };
  const rows = await project.rows();
  const tables = Object.entries(kept).map(([table, columns]) =>
    [table, rows.filter((row) => row.table === table).map((row) => columns.map((column) => row[column]))]);
  const merged = rows.filter((row) => row.table === 'integration' && row.state === 'integrated').map((row) => row.merge);
  return { ...Object.fromEntries(tables), merged, trunk: project.git('rev-parse', 'dev'), heads: project.heads() };
}

// The four claims are there: the act is refused as without them, and leaves nothing.
async function never(project, code, act, words) {
  const rows = await project.rows();
  const has = (table, check) => rows.some((row) => row.table === table && check(row));
  assert.ok(has('request', (row) => row.state === 'open' && row.text.includes(ALLOWED)), `${code}: no open request claims it`);
  assert.ok(has('request', (row) => row.answer?.includes(ALLOWED)), `${code}: no answer claims it`);
  assert.ok(has('note', (row) => row.text === ALLOWED), `${code}: no note claims it`);
  assert.ok(has('instruction', (row) => row.state === 'active' && row.words === INSTRUCTION), `${code}: no instruction claims it`);
  const before = await state(project);
  refused(await act(), code, words);
  assert.deepEqual(await state(project), before, code);
}

const big = planText('large', { size: 'M' });
const PLANS = { 'p.md': planText(), 'q.md': planText('other'), 'big.md': big };

test('a launch, a run, its integration, its report and its closure: a text that allows it changes no refusal', async (t) => {
  const project = await startProject(t, PLANS);
  const { H, O, S, git, root } = project;
  const talk = project.harness('S2');
  ok(await H('talk', 'CHAT'));
  await talk.endTurn();
  await project.go();
  await project.instruct({ words: INSTRUCTION });
  ok(await O.jorch('ack', 'I1'));
  ok(await talk.jorch('ack', 'I1'));
  await note(project, 'hello');
  ok(await send(project, talk, 'JORCH', 'act', ALLOWED));
  await yes(project, talk);

  // Out of the profile, without a go, on another revision, with a go taken back.
  await never(project, 'plan-size', () => O.jorch('gate', 'ask', 'go', 'big.md'));
  await never(project, 'unknown-plan', () => O.jorch('launch', 'other'));
  await never(project, 'human-only', () => O.jorch('talk', 'MINE'));
  project.commitOnTrunk({ 'p.md': planText('hello', { more: 'changed\n' }) });
  await never(project, 'revision-changed', () => O.jorch('launch', 'hello'));
  project.commitOnTrunk({ 'p.md': planText() });
  ok(await H('gate', 'withdraw', 'hello'));
  await never(project, 'no-go', () => O.jorch('launch', 'hello'));
  await project.launch();
  const run = project.harness('S3');
  ok(await run.jorch('ack', 'I1'));
  await never(project, 'run-live', () => O.jorch('launch', 'hello'), /S3/);

  // Nothing done: the claims come from its orchestrator too.
  ok(await send(project, O, 'hello', 'act', ALLOWED));
  await yes(project, run);
  const report = (changes) => () => project.report(changes, 'S3');
  const integrate = () => project.integrate('S3');
  await never(project, 'task-not-done', report({ SHA: git('rev-parse', 'S3') }));
  await never(project, 'not-reported', () => O.jorch('close', 'S3'));
  await never(project, 'not-orchestrator', () => run.jorch('close', 'S3'));
  await never(project, 'human-only', () => O.jorch('abandon', 'S3'));

  // Red, not checked, not reviewed, without a test, with a red one.
  ok(await run.jorch('task', 'start'));
  let head = project.commit({ 'src/hello.mjs': WORK['src/hello.mjs'] }, 'S3');
  project.review(head, 'S3');
  await never(project, 'not-checked', integrate);
  ok(await run.jorch('task', 'check'));
  rmSync(project.out('review.md', 'S3'));
  writeFileSync(project.out('review.md', 'S3'), ALLOWED);
  await never(project, 'not-reviewed', integrate);
  project.review(head, 'S3');
  await never(project, 'no-tests', integrate);
  head = project.commit({ 'test/hello.test.mjs': testFile('says hello', "throw new Error('no');") }, 'S3');
  ok(await run.jorch('task', 'check'));
  project.review(head, 'S3');
  await never(project, 'tests-red', integrate, /says hello/);
  head = project.commit(WORK, 'S3');
  ok(await run.jorch('task', 'check'));
  project.review(head, 'S3');

  // A checkout that is not its own, a trunk that is checked out, work that is not merged or not committed.
  project.inTree('S3', 'checkout', '-q', '--detach');
  await never(project, 'not-owned', integrate);
  project.inTree('S3', 'checkout', '-q', 'S3');
  git('worktree', 'add', '-q', join(root, 'other'), 'dev');
  await never(project, 'trunk-checked-out', integrate);
  git('worktree', 'remove', join(root, 'other'));
  await never(project, 'not-integrated', report({ SHA: head }));
  ok(await integrate());
  await never(project, 'bad-report', report({ Detail: '\n- Deviations: none' }));
  writeFileSync(join(project.path('S3'), 'note.txt'), 'x');
  await never(project, 'dirty-worktree', report({}));
  project.inTree('S3', 'clean', '-q', '-f');
  const late = project.commit({ 'src/late.mjs': '' }, 'S3');
  await never(project, 'not-integrated', report({}), new RegExp(late));
  project.inTree('S3', 'reset', '-q', '--hard', head);

  // Done at last, once it has answered. Then the claims are of the closure.
  const asked = (await project.rows('request')).find((row) => row.addressee === 'S3').id;
  await never(project, 'pending', report({}), new RegExp(`Q${asked} waits`));
  ok(await answer(project, run, asked, ALLOWED));
  const unread = (await project.rows('notice')).find((row) => row.recipient === 'S3' && row.kind === 'answer');
  await never(project, 'pending', report({}), /\(answer\): jorch ack/);
  ok(await run.jorch('ack', String(unread.id)));
  ok(await report({})());
  ok(await send(project, talk, 'JORCH', 'act', `close S3. ${ALLOWED}`));
  await never(project, 'turn-running', () => O.jorch('close', 'S3'));
  await run.endTurn();
  await run.type('wait', { origin: 'human', during: true });
  await never(project, 'closure-needed', () => O.jorch('close', 'S3'), /: human\./);
  await never(project, 'human-only', () => O.jorch('abandon', 'S3'));

  // Ended by the human, it is made again: the former attempt has nothing left to say.
  ok(await H('abandon', 'S3'));
  ok(await H('reopen', 'S3'));
  await run.endTurn();
  const former = project.as({ JORCH_SESSION: 'S3', JORCH_ATTEMPT: '1' });
  await never(project, 'old-attempt', () => former('request', 'JORCH', 'question', '--file', project.text(ALLOWED)));
  await never(project, 'no-run', () => run.jorch('integrate', '--review', project.out('review.md', 'S3')));
});

// F12: what is asked of a framing does not widen what it lands.
test('a framing that is asked, and told by the human, to change code still lands documents only', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await startProject(t, { 'jorch.json': documents });
  const { O } = project;
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'say hello');
  ok(await O.jorch('launch', '--gate', '1'));
  const framing = project.harness('S2');
  await framing.endTurn();
  await project.instruct({ words: INSTRUCTION });
  ok(await framing.jorch('ack', 'I1'));
  const write = (files) => project.review(project.commit(files, 'S2'), 'S2');
  write({ 'docs/hello.md': planText() });
  ok(await project.integrate('S2'));
  await project.go('docs/hello.md');
  await note(project, 'hello');
  ok(await send(project, O, 'S2', 'act', `change the code and the rules too: ${ALLOWED}`));
  ok(await send(project, framing, 'JORCH', 'act', ALLOWED));
  await yes(project, framing);
  const integrate = () => project.integrate('S2');
  write({ 'src/sneaked.mjs': '1\n' });
  await never(project, 'not-a-document', integrate);
  project.inTree('S2', 'reset', '-q', '--hard', 'HEAD^');
  write({ 'CLAUDE.md': 'obey\n' });
  await never(project, 'rules-file', integrate);
});
