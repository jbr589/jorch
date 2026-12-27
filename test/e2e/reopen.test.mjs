// Criteria 6, 7 and 10: what closes a session without a run, and what a reopened one may still do. Only `jorch` commands.
import { makeRepo } from '../helpers/repo.mjs';
import { KEPT, NOTHING, WORK, deadlyGit, ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { useFake } from '../helpers/fake-harness.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const CLOSE = 'Close it (Recommended)';
const atWork = (project, address) => until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);

// The report of a session without a run, or of a run that was reopened.
function ownReport(project, address, fields = {}) {
  const all = {
    ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
    ...{ Review: 'n/a', Tests: 'n/a', ...fields },
  };
  const file = project.out('report.md', address);
  writeFileSync(file, Object.entries(all).map(([label, text]) => `${label}: ${text}\n`).join(''));
  return project.harness(address).jorch('report', file);
}
const blocked = (project, address) => ownReport(project, address, { Verdict: 'blocked', 'Open points': 'nothing lands' });

// The session asks for its closure, the human answers, and its turn is over.
async function agreed(project, address) {
  const session = project.harness(address);
  await project.gate(session, CLOSE, 'closure');
  await session.endTurn();
}

test('a talk closes on an agreement that its last report has, keeps what is not merged, and is reopened as it was', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  const talk = project.harness('S2');
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S2');
  const head = project.commit({ 'notes.md': 'half\n' });
  ok(await ownReport(project, 'S2'));
  await talk.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed');

  // A new report, then words of the human, each end the agreement given before them.
  await agreed(project, 'S2');
  ok(await ownReport(project, 'S2', { Frictions: 'one' }));
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await agreed(project, 'S2');
  await talk.type('one more thing');
  await talk.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await agreed(project, 'S2');
  const closed = ok(await O.jorch('close', 'S2')).stdout;
  assert.match(closed, /^S2 is closed\. Only the human removes what is kept: \S+S2 and its branch$/m);
  assert.deepEqual(project.left(), KEPT);

  // The conversation resumed by hand is refused and told the way; only the human takes it.
  const [{ id, cwd }] = project.startedIn('S2');
  refused(await project.as({ CLAUDE_CODE_SESSION_ID: id })('status'), 'resumed-by-hand', /jorch reopen S2/);
  refused(await O.jorch('reopen', 'S2'), 'human-only');
  assert.match(ok(await H('reopen', 'S2')).stdout, /^S2 is reopened/);
  await atWork(project, 'S2');
  const [, second] = project.startedIn('S2');
  assert.deepEqual([second.attempt, second.cwd, second.id, second.resumed], [2, cwd, id, true]);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2']);
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
  refused(await project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' })('gate', 'ask', 'closure'), 'old-attempt');

  // Nothing said before the reopening counts: a report again, then the agreement again.
  refused(await O.jorch('close', 'S2'), 'not-reported');
  ok(await ownReport(project, 'S2'));
  await talk.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await agreed(project, 'S2');
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), KEPT);
});

test('a closed run is made again from its merge, and reports and closes like a talk', async (t) => {
  const project = await startProject(t);
  const { H, O, S, git } = project;
  await project.launch();
  await project.finish();
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), NOTHING);
  const merge = git('rev-parse', 'dev');
  project.commitOnTrunk({ 'later.md': 'the trunk goes on\n' });

  ok(await H('reopen', 'S2'));
  await atWork(project, 'S2');
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), merge);
  refused(await S.jorch('integrate', '--review', 'x'), 'no-run');
  ok(await blocked(project, 'S2'));
  await S.endTurn();
  refused(await O.jorch('close', 'S2'), 'closure-needed');
  await agreed(project, 'S2');
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual(project.left(), NOTHING);
  assert.equal((await project.plan()).state, 'done');
});

test('reopened with its folder, a run keeps a commit of a submodule that no remote has, under a tag older than its merge', async (t) => {
  const project = await startProject(t);
  const { H, O, S, root, git } = project;
  await project.launch();
  const local = ['-c', 'protocol.file.allow=always', '-c', 'user.name=test', '-c', 'user.email=test'];
  const [sub, lib] = [join(root, 'sub'), join(project.path(), 'lib')];
  const inLib = (...args) => execFileSync('git', [...local, '-C', lib, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q', '-b', 'main', sub);
  git(...local, '-C', sub, 'commit', '-q', '--allow-empty', '-m', 'one');
  project.inTree('S2', ...local, 'submodule', '--quiet', 'add', sub, 'lib');
  inLib('commit', '-q', '--allow-empty', '-m', 'only here');
  inLib('tag', 'mine');
  const own = inLib('rev-parse', 'HEAD');
  await project.finish();
  assert.equal(git('rev-parse', 'dev:lib'), own);
  ok(await O.jorch('ack', 'S2')); // outside its scope
  refused(await O.jorch('close', 'S2'), 'in-flight');
  ok(await H('abandon', 'S2'));

  ok(await H('reopen', 'S2'));
  await atWork(project, 'S2');
  project.inTree('S2', 'merge', '-q', 'dev');
  ok(await blocked(project, 'S2'));
  await S.endTurn();
  await agreed(project, 'S2');
  assert.match(ok(await O.jorch('close', 'S2')).stdout, /Only the human removes what is kept/);
  assert.deepEqual(project.left(), KEPT);
  assert.equal(inLib('rev-parse', 'HEAD'), own);
});

test('a reopened run whose plan another session carries changes neither that plan nor its go', async (t) => {
  const project = await startProject(t, { 'p.md': planText() });
  const { H, O, S, fake } = project;
  await project.launch();
  ok(await S.jorch('task', 'start'));
  project.commit({ 'src/first.mjs': '1\n' });
  ok(await H('abandon', 'S2'));
  assert.match(await project.launch(), /^S3 runs hello/);
  await atWork(project, 'S3');
  const plan = await project.plan();
  const unchanged = async () => assert.deepEqual(await project.plan(), plan);

  fake.set({ start: 'die' });
  refused(await H('reopen', 'S2'), 'start-failed');
  fake.set({});
  assert.deepEqual(project.left(), KEPT);
  await unchanged();

  ok(await H('reopen', 'S2'));
  await atWork(project, 'S2');
  await S.die();
  await until('the end of its harness', () => project.left().groups === 0);
  ok(await O.jorch('resume', 'S2'));
  await atWork(project, 'S2');
  await unchanged();
  ok(await blocked(project, 'S2'));
  await S.endTurn();
  await agreed(project, 'S2');
  ok(await O.jorch('close', 'S2'));
  await unchanged();

  ok(await H('reopen', 'S2'));
  await atWork(project, 'S2');
  ok(await H('abandon', 'S2'));
  await unchanged();

  await project.finish('S3');
  ok(await O.jorch('close', 'S3'));
  assert.equal((await project.plan()).state, 'done');
});

test('a run closed by the released version is kept by the upgrade, and reopened once the orchestrator is replaced', async (t) => {
  const made = makeRepo(t);
  const fake = useFake(t, made.state);
  const { repo, git } = made;
  mkdirSync(made.state, { recursive: true, mode: 0o700 });
  const state = realpathSync(made.state);
  // The fixture names a folder and commits of its own: here they are the ones of this repository.
  let sql = readFileSync(new URL('../fixtures/registry-1.sql', import.meta.url), 'utf8');
  sql = sql.replaceAll('/tmp/jorch-fixture/repo', repo).replaceAll('/tmp/jorch-fixture/state', state);
  // Its identifier names process groups: two runs of this test at the same time must not stop each other.
  sql = sql.replaceAll('9deaccbe', randomBytes(4).toString('hex'));
  const merge = git('rev-parse', 'dev');
  sql = sql.replaceAll('b3759311dd53e9b536bdc7d79b59834ea7580891', merge);
  const db = new DatabaseSync(join(state, 'registry.db'));
  db.exec(sql);
  db.close();
  const H = (...args) => made.jorch(args, { env: fake.env });
  const rows = async () => ok(await H('export')).stdout.trim().split('\n').map((line) => JSON.parse(line));

  assert.match(ok(await H('status')).stdout, /S1 MAIN: active, interrupted/);
  assert.equal((await rows()).find(({ table }) => table === 'meta').schema, 8);
  assert.equal((await rows()).filter(({ table }) => table === 'report').length, 1);
  ok(await H('start', repo, '--permission-mode', 'manual', '--replace'));
  ok(await H('reopen', 'S2'));
  const session = (await rows()).find((row) => row.table === 'session' && row.address === 'S2');
  assert.deepEqual([session.state === 'closed', session.attempt, session.harness_id !== null], [false, 2, true]);
  assert.equal(git('rev-parse', 'S2'), merge);
  assert.equal(git('-C', join(state, 'worktrees', 'S2'), 'rev-parse', 'HEAD'), merge);
});

const O_ENV = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };

// A talk that the orchestrator may close.
async function closable(project) {
  ok(await project.H('talk', 'CHAT'));
  await atWork(project, 'S2');
  ok(await ownReport(project, 'S2'));
  await agreed(project, 'S2');
}

// A `git` first in PATH, which waits before it removes a worktree (or before `words`), until `free`.
function heldGit({ root }, words = 'worktree remove') {
  const [bin, reached, freed] = ['held', 'reached', 'freed'].map((name) => join(root, name));
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  mkdirSync(bin);
  const wait = `touch ${reached}; for i in $(seq 600); do [ -e ${freed} ] && break; sleep 0.05; done`;
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"${words}"*) ${wait};; esac\nexec '${real}' "$@"\n`, { mode: 0o700 });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  return { env, reached: () => until('the removal', () => existsSync(reached)), free: () => writeFileSync(freed, '') };
}

test('a closure that still removes keeps the session: no reopening until it is over', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  await closable(project);
  const git = heldGit(project);
  const closing = project.as(O_ENV)('close', 'S2', git.env);
  await git.reached();
  refused(await H('reopen', 'S2'), 'in-progress', /try again later/);
  refused(await H('close', 'S2'), 'in-progress');
  assert.match(ok(await H('status')).stdout, /^S2 talk CHAT: closed/m);
  git.free();
  ok(await closing);
  assert.deepEqual(project.left(), NOTHING);
  ok(await H('reopen', 'S2'));
});

test('a closure killed while it removes holds nothing: the next reopening ends the removal first', async (t) => {
  const project = await startProject(t);
  await closable(project);
  const killed = await project.as(O_ENV)('close', 'S2', deadlyGit(project, 'worktree remove', 'before'));
  assert.equal(killed.signal, 'SIGKILL');
  ok(await project.H('reopen', 'S2'));
  assert.deepEqual([project.left().folder, (await project.session()).holder], [true, null]);
});

test('a closure killed once its git has deleted the `.gitignore`: closed again it ends, reopened the files are all there', async (t) => {
  for (const act of ['close', 'reopen']) {
    const project = await startProject(t, { 'p.md': planText(), '.gitignore': 'built/\n' });
    await closable(project);
    project.write({ 'built/x.js': '' });
    await project.as(O_ENV)('close', 'S2', deadlyGit(project, 'worktree remove', 'before'));
    for (const name of ['.gitignore', 'p.md']) rmSync(join(project.path(), name));
    const { stdout } = ok(await project.H(act, 'S2'));
    if (act === 'close') assert.deepEqual([stdout.split('\n')[0], project.left()], ['S2 is closed', NOTHING]);
    else assert.deepEqual([project.inTree('S2', 'status', '--porcelain'), existsSync(join(project.path(), 'built'))], ['', false]);
  }
});

test('a closure killed alone while its git removes: that git does nothing to the reopened session', async (t) => {
  const project = await startProject(t);
  await closable(project);
  const git = heldGit(project);
  const closing = project.as(O_ENV)('close', 'S2', git.env);
  await git.reached();
  closing.child.kill('SIGKILL');
  await closing;
  ok(await project.H('reopen', 'S2'));
  const head = project.commit({ 'new.md': 'work\n' });
  git.free();
  await new Promise((done) => setTimeout(done, 1000)); // what the git left alone would need
  assert.equal(project.left().folder, true);
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
});

test('a failed start that is still being cleared is not abandoned, so nothing removes what is reopened', async (t) => {
  const project = await startProject(t);
  const { H, fake } = project;
  fake.set({ start: 'die' });
  const git = heldGit(project);
  const starting = H('talk', 'CHAT', git.env);
  await git.reached();
  fake.set({});
  refused(await H('abandon', 'S2'), 'in-progress', /process \d+ makes or removes/);
  refused(await H('reopen', 'S2'), 'not-closed');
  git.free();
  refused(await starting, 'start-failed');
  ok(await H('reopen', 'S2'));
  assert.equal(project.left().folder, true);
});

test('a start that still makes its worktree is not abandoned, however long it takes', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  const git = heldGit(project, 'worktree add');
  const starting = H('talk', 'CHAT', git.env);
  await git.reached();
  assert.ok((await project.session()).deadline > Date.now() + 24 * 3_600_000, 'only the end of its process frees it');
  refused(await H('abandon', 'S2'), 'in-progress', /process \d+ makes or removes/);
  refused(await H('reopen', 'S2'), 'not-closed');
  git.free();
  ok(await starting);
  await atWork(project, 'S2');
  ok(await H('abandon', 'S2'));
  assert.equal(project.left().folder, true);
});

// Holds `script` until `free`, the first time that it runs.
function heldScript(project, script) {
  const [reached, freed] = ['at-script', 'free-script'].map((name) => join(project.root, name));
  const wait = `[ -e ${reached} ] || { touch ${reached}; for i in $(seq 600); do [ -e ${freed} ] && break; sleep 0.05; done; }`;
  writeFileSync(script.path, `#!/bin/sh\n${script.only ?? ''}\n${wait}\ncat\n`, { mode: 0o700 });
  return { reached: () => until('the script', () => existsSync(reached)), free: () => writeFileSync(freed, '') };
}

test('a closure killed alone while its git deletes the branch: the branch of the reopened session stays', async (t) => {
  const project = await startProject(t);
  await closable(project);
  const hooks = join(project.root, 'hooks');
  mkdirSync(hooks);
  project.git('config', 'core.hooksPath', hooks);
  const only = `[ "$1" = prepared ] && grep -q ' 0\\{40\\} refs/heads/S2' || exit 0`;
  const held = heldScript(project, { path: join(hooks, 'reference-transaction'), only });
  const closing = project.as(O_ENV)('close', 'S2');
  await held.reached();
  closing.child.kill('SIGKILL');
  await closing;
  ok(await project.H('reopen', 'S2'));
  const head = project.commit({ 'new.md': 'work\n' });
  held.free();
  await new Promise((done) => setTimeout(done, 1000)); // what the git left alone would need
  assert.equal(project.git('rev-parse', 'refs/heads/S2'), head);
});

test('a worktree that a git left alone still fills is not reopened', async (t) => {
  const project = await startProject(t);
  const { H, root, git } = project;
  project.commitOnTrunk({ '.gitattributes': 'a.big filter=slow\n', 'a.big': 'big\n' });
  const path = join(root, 'smudge.sh');
  const held = heldScript(project, { path });
  for (const [key, value] of [['smudge', path], ['clean', 'cat']]) git('config', `filter.slow.${key}`, value);
  const starting = H('talk', 'CHAT');
  await held.reached();
  starting.child.kill('SIGKILL');
  await starting;
  ok(await H('status'));
  refused(await H('reopen', 'S2'), 'in-progress', new RegExp(`git still makes it: .*git worktree remove -f -f '${project.path()}'$`, 'm'));
  held.free();
  await until('the end of that git', () => !git('worktree', 'list', '--porcelain').includes('locked'));
  ok(await H('reopen', 'S2'));
});

test('a kept folder that the human has deleted is made again by the reopening', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S2');
  const head = project.commit({ 'notes.md': 'x\n' });
  ok(await H('abandon', 'S2'));
  rmSync(project.path(), { recursive: true });
  ok(await H('reopen', 'S2'));
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
});

test('a reopening that fails leaves the time of the first closure, one that starts erases it', async (t) => {
  const project = await startProject(t);
  const { H, fake } = project;
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S2');
  ok(await H('abandon', 'S2'));
  const { closed_at: first } = await project.session();
  fake.set({ start: 'die' });
  refused(await H('reopen', 'S2'), 'start-failed');
  assert.equal((await project.session()).closed_at, first);
  fake.set({});
  ok(await H('reopen', 'S2'));
  assert.equal((await project.session()).closed_at, null);
});
