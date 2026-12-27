// Talks and framings: a session with a worktree and no run, started by the human or on the go of a need.
import { PROJECT, seed } from './helpers/repo.mjs';
import { KEPT, NOTHING, addWeb, begun, ok, planText, refused, startProject, until } from './helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fingerprint } from '../src/harness/claude-code.mjs';

const NEED = 'say "goodbye" too';
const YES = 'Give the go (Recommended)';
const ask = (project, need = NEED, option = YES, orchestrator = project.O) =>
  project.gate(orchestrator, option, 'go', '--type', 'framing', '--name', 'READ-CI', '--need', need);
const gate = async (project, id = 1) => (await project.rows('gate')).find((row) => row.id === id);
const interrupted = async (project) => (await project.rows('notice')).filter((row) => row.kind === 'interrupted');
const heard = (project, address = 'S2') => until(`the start of ${address}`, async () => (await project.session(address)).turn === 1);
async function dies(project, address = 'S2') {
  await heard(project, address);
  await project.harness(address).die();
  await until(`the end of ${address}`, () => !project.left(address).groups);
}
// Cut just after its reservation: the command is killed when it comes to clear the groups of the session.
async function killed(project, ...args) {
  assert.equal((await project.H(...args, { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.equal((await project.session()).state, 'launched');
}

// A framing starts only where it could land.
const LANDS = { 'p.md': planText(), 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) };

test('a talk and a framing are acts of the human, with a worktree from the trunk and no run', async (t) => {
  const project = await startProject(t, LANDS);
  const { H, O, git, repo } = project;
  refused(await O.jorch('talk', 'CHAT'), 'human-only');
  refused(await O.jorch('frame', 'IDEA', NEED), 'human-only');
  assert.equal((await H('frame', 'IDEA')).code, 2, 'a framing states its need');
  assert.equal((await H('talk', 'two words')).code, 2);
  assert.equal(await project.session(), undefined);

  assert.match(ok(await H('talk', 'CHAT')).stdout, /^S2 is a talk\. See it with: /);
  assert.match(ok(await H('frame', 'IDEA', NEED, '--repo', repo, '--permission-mode', 'plan')).stdout, /^S3 is a framing/);
  await heard(project, 'S3');
  assert.partialDeepStrictEqual(await project.session(), { type: 'talk', name: 'CHAT', need: null, permission_mode: 'manual' });
  const framing = { type: 'framing', name: 'IDEA', need: NEED, permission_mode: 'plan', started_by: 'H', state: 'active' };
  assert.partialDeepStrictEqual(await project.session('S3'), framing);
  assert.deepEqual(await project.rows('run'), []);
  assert.equal(git('rev-parse', 'S3'), git('rev-parse', 'dev'));
  const [{ prompt, cwd }] = project.startedIn('S3');
  assert.equal(cwd, project.path('S3'));
  for (const said of ['S3', project.path('S3'), JSON.stringify(NEED), 'jorch:frame']) assert.ok(prompt.includes(said), said);
  assert.match(project.startedIn('S2')[0].prompt, /jorch:talk/);
  const sent = (await project.rows('sent_prompt')).find((row) => row.session === 'S3');
  assert.equal(sent.fingerprint, fingerprint(prompt));
  refused(await O.jorch('close', 'S2'), 'not-reported');
});

test('a talk lives beside a run, which integrates and closes', async (t) => {
  const project = await startProject(t);
  await project.launch();
  ok(await project.H('talk', 'CHAT'));
  await project.finish();
  ok(await project.O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), NOTHING);
  assert.partialDeepStrictEqual(await project.session('S3'), { state: 'active' });
  assert.equal(project.left('S3').folder, true);
});

test('the go of a need starts one session, even after its orchestrator was replaced', async (t) => {
  const project = await startProject(t, LANDS);
  const { H, repo } = project;
  await ask(project);
  ok(await H('start', repo, '--permission-mode', 'auto', '--replace'));
  // The new one has to be told: its go is not over with the session that asked it.
  assert.equal((await project.rows('notice')).find((row) => row.kind === 'gate-decided').handled, 0);
  const main = project.harness('S2');
  assert.match(ok(await main.jorch('launch', '--gate', '1')).stdout, /^S3 is a framing/);
  const started = { type: 'framing', name: 'READ-CI', need: NEED, started_by: 'S2', permission_mode: 'auto' };
  assert.partialDeepStrictEqual(await project.session('S3'), started);
  assert.partialDeepStrictEqual(await gate(project), { executed: 1, decision: 'go' });
  assert.equal((await project.rows('notice')).find((row) => row.kind === 'gate-decided').handled, 1);
  refused(await main.jorch('launch', '--gate', '1'), 'no-go');
  refused(await project.harness('S3').jorch('launch', '--gate', '1'), 'not-orchestrator');
  assert.equal(await project.session('S4'), undefined);
  assert.match(ok(await H('gate', 'withdraw', 'G1')).stdout, /S3 runs on it/);
});

test('a go of a need given before it had a name starts its session, named after its gate', async (t) => {
  const project = await startProject(t, LANDS);
  await ask(project);
  seed(project.registry(), (tx) => void tx.run("UPDATE gate SET subject = 'framing'"));
  assert.match(ok(await project.O.jorch('launch', '--gate', '1')).stdout, /^S2 is a framing/);
  assert.partialDeepStrictEqual(await project.session('S2'), { type: 'framing', name: 'FRAMING-G1', need: NEED });
});

test('a framing whose go was given in one repository works there, though the orchestrator that launches it runs in another', async (t) => {
  const project = await startProject(t, LANDS);
  const { H, git, repo } = project;
  const web = await addWeb(t, project, LANDS); // documents in both: only the repository tells them apart
  await project.gate(project.O, YES, 'go', '--type', 'framing', '--name', 'READ-CI', '--need', NEED, '--repo', 'repo');
  ok(await H('start', web.repo, '--permission-mode', 'auto', '--replace'));
  assert.match(ok(await project.harness('S2').jorch('launch', '--gate', '1')).stdout, /^S3 is a framing/);
  assert.equal((await project.session('S3')).repo, repo);
  assert.equal(git('rev-parse', 'S3'), git('rev-parse', 'dev'));
  assert.equal(web.git('branch', '--list', 'S3'), '');
  assert.match(project.startedIn('S3')[0].prompt, /, made from the trunk dev of repo: write nowhere else\.$/m);
});

test('a start killed after its reservation is cleared by the next start, or by status', async (t) => {
  const project = await startProject(t, LANDS);
  const { H, fake } = project;
  await killed(project, 'talk', 'CHAT');
  ok(await H('talk', 'AGAIN'));
  assert.deepEqual(project.left(), NOTHING);
  assert.equal((await project.session()).state, 'closed');
  assert.equal((await project.session('S3')).state, 'active');

  await ask(project);
  fake.set({ start: 'die' });
  refused(await H('launch', '--gate', '1'), 'start-failed');
  assert.deepEqual(project.left('S4'), NOTHING);
  assert.equal((await gate(project)).executed, 0);
  fake.set({});
  assert.equal((await H('launch', '--gate', '1', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  assert.equal((await gate(project)).executed, 1);
  ok(await H('status'));
  assert.deepEqual(project.left('S5'), NOTHING);
  assert.equal((await gate(project)).executed, 0);
  ok(await H('launch', '--gate', '1'));
});

test('a go taken back while its start was lost allows nothing', async (t) => {
  const project = await startProject(t, LANDS);
  await ask(project);
  await killed(project, 'launch', '--gate', '1');
  await ask(project, NEED, 'Not now');
  ok(await project.H('status'));
  assert.deepEqual(project.left(), NOTHING);
  refused(await project.H('launch', '--gate', '1'), 'no-go');
});

test('a talk whose window died is told to the orchestrator once, and resumed with its files', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  ok(await H('talk', 'CHAT', NEED));
  refused(await H('resume', 'S2'), 'not-interrupted');
  project.write({ 'notes.md': 'kept\n' });
  await dies(project);
  ok(await H('status'));
  ok(await O.jorch('status'));
  const [told, ...more] = await interrupted(project);
  assert.deepEqual(more, []);
  assert.match(told.text, /Next: jorch resume S2; .*jorch abandon S2/);
  assert.match(ok(await O.jorch('resume', 'S2')).stdout, /^S2 goes on/);
  await heard(project);
  assert.equal(project.read('notes.md'), 'kept\n');
  assert.partialDeepStrictEqual(await project.session(), { attempt: 2, state: 'active', started_by: 'S1' });
  const { prompt } = project.startedIn('S2').at(-1);
  for (const said of ['resumed', 'What ran before is stopped', JSON.stringify(NEED), 'jorch:talk']) assert.ok(prompt.includes(said), said);

  await dies(project);
  ok(await H('resume', 'S2'));
  assert.equal((await project.session()).started_by, 'H');
});

test('a talk abandoned by the human keeps its worktree and its branch', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  ok(await H('talk', 'CHAT'));
  await heard(project);
  refused(await O.jorch('abandon', 'S2'), 'human-only');
  assert.match(ok(await H('abandon', 'S2')).stdout, /^S2 is closed.*and its branch/);
  assert.deepEqual(project.left(), KEPT);
  assert.ok(existsSync(project.path()));
});

test('a conversation of a session, resumed by hand, cannot act', async (t) => {
  const project = await startProject(t);
  const { H, S, repo } = project;
  ok(await H('talk', 'CHAT'));
  await heard(project);
  const by = async (address) => ({ CLAUDE_CODE_SESSION_ID: (await project.session(address)).harness_id });
  const former = await by('S2');
  await S.clear();
  assert.notDeepEqual(await by('S2'), former);
  await begun(project);
  const kept = async () => (await project.rows()).filter(({ table }) => table !== 'event').length; // where a refusal is recorded
  const before = await kept();
  refused(await H('abandon', 'S2', former), 'resumed-by-hand', /jorch resume S2/);
  refused(await H('talk', 'MORE', await by('S2')), 'resumed-by-hand');
  const back = new RegExp(`jorch resume S1, or if that fails: jorch start '${repo}' --permission-mode manual --replace`);
  refused(await H('status', await by('S1')), 'resumed-by-hand', back); // it holds the job: a new one would lose its conversation
  assert.equal(await kept(), before);
  assert.equal((await H('hook', former)).code, 0);
  assert.equal((await H('talk', former)).code, 2, 'a wrong usage is told as such');
  ok(await H('status', { CLAUDE_CODE_SESSION_ID: 'another' }));
  ok(await H('abandon', 'S2'));
  refused(await H('status', former), 'resumed-by-hand', /jorch reopen S2/);
});

test('the go of a need whose start was cut and then abandoned serves again', async (t) => {
  const project = await startProject(t, LANDS);
  await ask(project);
  await killed(project, 'launch', '--gate', '1');
  ok(await project.H('abandon', 'S2'));
  assert.equal((await gate(project)).executed, 0);
  assert.match(ok(await project.H('launch', '--gate', '1')).stdout, /^S3 is a framing/);
});

test('a framing that could not land does not start: no documents, or the trunk checked out', async (t) => {
  const project = await startProject(t);
  const { H, git } = project;
  refused(await H('frame', 'IDEA', NEED), 'no-documents');
  git('checkout', '-q', 'dev');
  refused(await H('frame', 'IDEA', NEED), 'trunk-checked-out');
  assert.equal(await project.session(), undefined);
  ok(await H('talk', 'CHAT'));
});
