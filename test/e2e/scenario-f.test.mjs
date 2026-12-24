// Scenario F, the part of the acceptance: no yes, no merge, and a yes is the word of the human about one commit, under one go, in
// one run. Publication, the other gate of the scenario, comes with increment 7. S1 is the orchestrator, S2 the run.
import { WORK, ok, planText, refused, startProject, testFile } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { test } from 'node:test';

const YES = 'Accept it (Recommended)';
// A clock that runs 200 times faster, and is the monotonic one: the 90 s of `takeover` pass in half a second.
const FAST = 'const at = Date.now(); Date.now = () => at + Math.round(performance.now() * 200);';
const HURRY = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(FAST)}` };

// A run of a plan that asks the acceptance, its head checked green and reviewed.
async function tried(t) {
  const project = await startProject(t, { 'p.md': planText('hello', { acceptance: 'yes' }) });
  await project.launch();
  return { ...project, head: await project.ready() };
}
const words = (project) => ['acceptance', '--file', project.text('Open the page.')];
const ask = async (project, harness = project.S) => JSON.parse(ok(await harness.jorch('gate', 'ask', ...words(project))).stdout);
const acceptances = async (project) =>
  (await project.rows('gate')).filter(({ type }) => type === 'acceptance').map(({ state, decision }) => `${state} ${decision}`);

test('a yes that a hook gives merges nothing: the run is asked again, and only the yes of the human merges', async (t) => {
  const project = await tried(t);
  const { S, git } = project;
  const base = git('rev-parse', 'dev');
  const asked = await ask(project);
  // As the harness does it: its hook runs, then the conversation says that a hook has answered.
  const [{ question }] = asked.questions;
  const result = { ...asked, answers: { [question]: YES }, annotations: {} };
  const { harness_id: id, attempt } = await project.session('S2');
  const { path } = (await project.rows('transcript')).find((row) => row.harness_id === id);
  const env = { ...project.fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(attempt) };
  const payload = { session_id: id, transcript_path: path, hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' };
  const input = JSON.stringify({ ...payload, tool_input: asked, tool_response: result, tool_use_id: 'toolu_hook' });
  ok(await project.jorch(['hook'], { env, input }));
  const content = [{ type: 'tool_result', tool_use_id: 'toolu_hook', content: 'answered' }];
  const row = { sessionId: id, timestamp: new Date().toISOString(), type: 'user', message: { role: 'user', content } };
  const permissionDecision = { decision: 'accept', source: 'hook', reasonType: 'hook' };
  appendFileSync(path, `${JSON.stringify({ ...row, toolUseResult: result, permissionDecision })}\n`);

  refused(await project.integrate(), 'not-accepted', /last question: G2, asked/);
  assert.deepEqual(await acceptances(project), ['asked null']);
  assert.equal(git('rev-parse', 'dev'), base);
  await S.endTurn();
  await S.answer(await ask(project), YES);
  ok(await project.integrate());
  assert.equal(project.merges(), 1);
});

test('the go withdrawn while the question shows, or after a yes: it lapses, and after a new go the human is asked again',
  async (t) => {
    const project = await tried(t);
    const { H, S, git } = project;
    const base = git('rev-parse', 'dev');
    const asked = await ask(project);
    ok(await H('gate', 'withdraw', 'hello'));
    assert.deepEqual(await acceptances(project), ['lapsed null']);
    await S.answer(asked, YES);
    refused(await project.integrate(), 'no-go');
    await project.go();
    refused(await project.integrate(), 'not-accepted');

    await project.gate(S, YES, ...words(project));
    ok(await H('gate', 'withdraw', 'hello'));
    // Told to integrate nothing more, it is no longer told to integrate.
    const { stderr } = await S.jorch('status');
    assert.match(stderr, /go-withdrawn hello[^]*start and integrate nothing more/);
    assert.doesNotMatch(stderr, /gate-decided/);
    refused(await project.integrate(), 'no-go');
    await project.go();
    refused(await project.integrate(), 'not-accepted', /since its last go/);
    assert.equal(git('rev-parse', 'dev'), base);
    await project.gate(S, YES, ...words(project));
    ok(await project.integrate());
    assert.equal(project.merges(), 1);
  });

test('a yes outlives a resume of its run: merged without a new question', async (t) => {
  const project = await tried(t);
  const { O, S } = project;
  await project.gate(S, YES, ...words(project));
  await S.die();
  ok(await O.jorch('resume', 'S2'));
  ok(await project.integrate());
  assert.equal(project.merges(), 1);
  assert.deepEqual(await acceptances(project), ['decided accept']);
});

test('a yes does not pass to a new run on the same commit, launched after an abandon', async (t) => {
  const project = await tried(t);
  const { H, S, head } = project;
  await project.gate(S, YES, ...words(project));
  ok(await H('abandon', 'S2'));
  await project.launch();
  const next = project.harness('S3');
  ok(await next.jorch('task', 'start'));
  project.inTree('S3', 'reset', '-q', '--hard', head);
  ok(await next.jorch('task', 'check'));
  project.review(head, 'S3');
  refused(await project.integrate('S3'), 'not-accepted');
  assert.equal(project.merges(), 0);
  await project.gate(next, YES, ...words(project));
  ok(await project.integrate('S3'));
  assert.equal(project.merges(), 1);
});

test('a handover while the question shows waits for the answer, and the new session merges on that yes', async (t) => {
  const project = await tried(t);
  const { S } = project;
  const next = project.harness('S3');
  ok(await S.jorch('handover', '--note', project.text('Waiting for the human.')));
  const asked = await ask(project);
  await S.permission('AskUserQuestion');
  const taking = () => project.as({ JORCH_SESSION: 'S3', JORCH_ATTEMPT: '2' })('takeover', HURRY);
  refused(await taking(), 'outgoing-busy', /S2 is in a turn, or shows a question/);
  assert.deepEqual(await acceptances(project), ['asked null']);

  await S.answer(asked, YES);
  await S.endTurn();
  ok(await next.jorch('takeover'));
  ok(await next.jorch('integrate', '--review', project.out('review.md')));
  assert.equal(project.merges(), 1);
  assert.deepEqual(await acceptances(project), ['decided accept']);
});

test('a question left unanswered lapses at the handover: the new session asks it again before it merges', async (t) => {
  const project = await tried(t);
  const { S } = project;
  const next = project.harness('S3');
  await S.answer(await ask(project));
  await S.endTurn();
  ok(await S.jorch('handover', '--note', project.text('The human has not answered.')));
  await S.endTurn();
  const { stdout } = ok(await next.jorch('takeover'));
  assert.match(stdout, /^lapsed at the transfer, to be asked again at once[^\n]*:\nG2 [^]*option: "Accept it \(Recommended\)"/m);
  assert.deepEqual(await acceptances(project), ['lapsed null']);
  const merge = () => next.jorch('integrate', '--review', project.out('review.md'));
  refused(await merge(), 'not-accepted', /last question: G2, lapsed/);
  await next.answer(await ask(project, next), YES);
  ok(await merge());
  assert.equal(project.merges(), 1);
});
