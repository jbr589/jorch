import { PROJECT, gitBehind, makeRepo, run, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { HOOKS, START_DELAY } from '../src/config.mjs';
import { answer } from './helpers/answer.mjs';
import { identity, isAlive, takeRights } from '../src/hold.mjs';
import { endSession, observedState } from '../src/launch.mjs';
import { TOOL } from '../src/registry.mjs';
import { killAtEnd } from './helpers/cleanup.mjs';
import { MODELS, PLUGIN, addWeb, ok, planText as leveled, refused, startProject, until, withPoints } from './helpers/e2e.mjs';
import { useFake } from './helpers/fake-harness.mjs';

const GO = 'Give the go (Recommended)';
const FAKE = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
const src = (name) => new URL(`../src/${name}`, import.meta.url).href;
const DEAD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' });
const planText = (id, changes) => leveled(id, { scope: ['src/**'], ...changes });

// `S1` is the orchestrator, active, without a harness of its own; the plan `hello` has its go.
function setUp(t, files = { 'p.md': planText() }) {
  const made = makeRepo(t, files);
  const fake = useFake(t, made.state);
  const env = { JORCH_ADAPTERS: withPoints(made.root) };
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const go = (name, path) => {
    const sql = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, 'queued')";
    fixture(sql, made.repo, name, path, made.git('rev-parse', `dev:${path}`));
  };
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const main = `INSERT INTO session (address, name, repo, type, state, attempt, process, permission_mode)
    VALUES ('S1', 'JORCH', ?, 'orchestrator', 'active', 1, ?, 'manual')`;
  fixture(main, made.repo, identity());
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  if (files['p.md']) go('hello', 'p.md');
  const branches = () => made.git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');
  const session = (address = 'S2') => registry.get('SELECT * FROM session WHERE address = ?', address);
  return {
    ...made,
    ...{ fake, env, registry, fixture, go, session, branches },
    plan: (name = 'hello') => registry.get('SELECT * FROM plan WHERE name = ?', name),
    notices: () => registry.all('SELECT recipient, kind, object, text FROM notice ORDER BY id'),
    path: (address = 'S2') => join(made.state, 'worktrees', address),
    // `more`: POINT, PATH, or the identity of a session.
    launch: (more = {}, name = 'hello') => made.jorch(['launch', name], { env: { ...env, ...more } }),
    expire: (address = 'S2') => fixture('UPDATE session SET deadline = 0 WHERE address = ?', address),
    // The first harness runs, and has read its options: they can change without reaching it.
    ran: () => until('the first harness', () => fake.runs().length === 1),
    // Nothing of these sessions is left, neither in git nor in the registry.
    gone(...addresses) {
      for (const address of addresses) {
        assert.equal(session(address).state, 'closed');
        assert.ok(!existsSync(join(made.state, 'worktrees', address)), `the folder of ${address} is left`);
        assert.ok(!branches().includes(address), `the branch of ${address} is left`);
        assert.ok(!made.git('worktree', 'list').includes(`/${address} `), `git still knows the worktree of ${address}`);
        assert.equal(registry.get('SELECT state FROM worktree WHERE session = ?', address).state, 'removed');
        assert.equal(registry.get('SELECT live FROM run WHERE session = ?', address).live, 0);
      }
    },
  };
}

// SIGSTOP is only seen from outside; the child of `jorch()` is jorch itself.
const paused = ({ child }) =>
  until('the pause of the launcher', () => {
    assert.equal(child.exitCode ?? child.signalCode, null, 'the launcher ended before its pause');
    return / T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'));
  });
const started = (project, address = 'S2') => until(`the start of ${address}`, () => project.session(address)?.turn === 1);

test('the whole way by the commands: start, go, launch by the orchestrator', async (t) => {
  const project = makeRepo(t, { 'p.md': planText() });
  const { repo, state, jorch, git } = project;
  const fake = useFake(t, state);
  const options = { env: fake.env };
  assert.match(ok(await jorch(['start', repo, '--permission-mode', 'manual'], options)).stdout, /^S1 is the orchestrator/);
  const main = fake.harness('S1');
  const asked = await main.jorch('gate', 'ask', 'go', 'p.md');
  await main.answer(JSON.parse(ok(asked).stdout), 'Give the go (Recommended)');
  assert.match(ok(await main.jorch('launch', 'hello')).stdout, /^S2 runs hello/);

  const registry = project.registry();
  await until('the first turn', () => registry.get("SELECT turn FROM session WHERE address = 'S2'").turn === 1);
  const path = join(state, 'worktrees', 'S2');
  const base = git('rev-parse', 'dev');
  const revision = git('rev-parse', 'dev:p.md');
  const { process: harness, harness_id: id, turn_at: seen, ...run } = registry.get("SELECT * FROM session WHERE address = 'S2'");
  assert.ok(harness && id && seen);
  assert.deepEqual(
    { ...run },
    {
      ...{ address: 'S2', name: 'HELLO', repo, type: 'run', state: 'active', attempt: 1, holder: null, deadline: null },
      ...{ permission_mode: 'manual', interactive: 0, turn: 1, background: null, hooks: HOOKS },
      ...{ need: null, kept: null, noted: null, key_file: null, tier: null, effort: null, cost: null, chrome: 0 },
      ...{ gate: null, started_by: 'S1', listener: null, deaf_since: null, dialog: null, closed_at: null },
    },
  );
  assert.deepEqual({ ...registry.get('SELECT * FROM worktree') }, { session: 'S2', path, branch: 'S2', base, state: 'owned' });
  assert.equal(git('-C', path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'S2');
  const plan = registry.get('SELECT state, attempts FROM plan');
  assert.deepEqual({ ...plan }, { state: 'running', attempts: 1 });
  assert.equal(registry.get('SELECT revision FROM run WHERE live = 1').revision, revision);
  assert.equal(registry.get('SELECT state FROM task').state, 'todo');
  const [first, second] = fake.runs();
  assert.equal(first.cwd, repo);
  assert.match(first.prompt, /S1 .*JORCH.*dev[^]*jorch:orchestrate/);
  assert.equal(second.cwd, path);
  for (const said of ['S2', 'hello', 'p.md', revision, path, 'the trunk dev', 'jorch:run']) assert.ok(second.prompt.includes(said), said);
  assert.ok(!second.prompt.startsWith('/')); // a command would leave a row that nobody signs
  // The fingerprints are recorded: nobody but jorch wrote in these sessions, but for the answer that decided the gate.
  const { whoWrote } = await import(FAKE);
  for (const address of ['S1', 'S2']) {
    const list = (sql) => registry.all(sql, address).map((row) => Object.values(row)[0]);
    const prompts = list('SELECT fingerprint FROM sent_prompt WHERE session = ?');
    const tools = list('SELECT tool_use FROM gate WHERE session = ?');
    assert.equal(whoWrote(list('SELECT path FROM transcript WHERE session = ?'), prompts, tools), 'machine-only');
  }
});

test('only the human starts the orchestrator, once, in a main checkout and on a trunk that exists', async (t) => {
  const { root, repo, state, jorch, git, registry } = makeRepo(t);
  const fake = useFake(t, state);
  const start = (args = [], env = {}, path = repo) =>
    jorch(['start', path, '--permission-mode', 'manual', ...args], { env: { ...fake.env, ...env } });
  assert.equal((await jorch(['start', repo], { env: fake.env })).code, 2);
  const read = registry();
  const nothing = () => assert.equal(read.get('SELECT count(*) AS n FROM session').n, 0);
  refused(await start([], { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }), 'human-only');
  git('worktree', 'add', '-q', '--detach', join(root, 'other'), 'dev');
  refused(await start([], {}, join(root, 'other')), 'not-main-checkout');
  refused(await start([], {}, root), 'not-main-checkout');
  refused(await start(['--trunk', 'nope']), 'no-trunk');
  fake.set({ preflight: 'no-tmux' });
  refused(await start(), 'no-tmux');
  nothing();
  fake.set({});
  ok(await start());
  refused(await start(), 'lease-held', /S1 is the orchestrator: --replace closes it/);
  await fake.harness('S1').die();
  await until('the end of the orchestrator', () => !isAlive(read.get('SELECT process FROM session').process));
  refused(await start(), 'lease-held', /jorch resume S1 brings it back; if that fails, --replace closes it/);
  assert.equal(fake.runs().length, 1);
});

test('a failed start of the orchestrator frees the lease, also when its launcher was killed', async (t) => {
  const { root, repo, state, jorch, git, registry } = makeRepo(t);
  const fake = useFake(t, state);
  const env = { JORCH_ADAPTERS: withPoints(root) };
  const start = (more, ...args) => jorch(['start', repo, '--permission-mode', 'manual', ...args], { env: { ...env, ...more } });
  git('branch', 'work', 'dev');
  fake.set({ start: 'die' });
  refused(await start({}, '--trunk', 'work'), 'start-failed');
  const read = registry();
  assert.equal(read.get("SELECT count(*) AS n FROM lease WHERE state = 'active'").n, 0);
  assert.equal(read.get('SELECT state FROM session').state, 'closed');
  fake.set({ hold: true });
  assert.equal((await start({ POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  fake.set({});
  ok(await start());
  assert.deepEqual(read.all('SELECT address, state FROM session').map(Object.values), [['S1', 'closed'], ['S2', 'closed'], ['S3', 'active']]);
  assert.deepEqual(fake.runs().map(({ address }) => address), ['S1', 'S3']);
  assert.equal(read.get('SELECT trunk FROM repo').trunk, 'work'); // kept when it is not given again
});

test('--replace closes the former orchestrator, stops every former one, and hands the notices of the role over', async (t) => {
  const { repo, state, jorch, registry } = makeRepo(t);
  const fake = useFake(t, state);
  const start = (...args) => jorch(['start', repo, '--permission-mode', 'manual', ...args], { env: fake.env });
  ok(await start());
  const read = registry();
  const old = fake.harness('S1');
  const written = await old.detach();
  seed(read, (tx) => {
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'x', 'x', 'x')");
    // As if a first replacement had died before it stopped anything.
    tx.run("UPDATE session SET state = 'closed' WHERE address = 'S1'");
  });
  ok(await start());
  const size = readFileSync(written).length;
  await pause(100);
  assert.equal(readFileSync(written).length, size, 'a child of a former orchestrator still writes');
  assert.throws(() => process.kill(fake.runs()[0].pid, 0));

  ok(await start('--replace'));
  const sessions = read.all('SELECT address, state, attempt FROM session').map(Object.values);
  assert.deepEqual(sessions.map(([address, now]) => [address, now]), [['S1', 'closed'], ['S2', 'closed'], ['S3', 'active']]);
  assert.ok(sessions[2][2] > sessions[1][2] && sessions[1][2] > sessions[0][2], 'the number of the role must go up');
  assert.deepEqual(read.all("SELECT session FROM lease WHERE state = 'active'").map(Object.values), [['S3']]);
  assert.throws(() => process.kill(fake.runs()[1].pid, 0));
  assert.deepEqual(read.all('SELECT recipient, handled FROM notice').map(Object.values), [['S0', 0]]);
  // The former one has no right left.
  const env = { ...fake.env, JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(sessions[1][2]) };
  refused(await jorch(['launch', 'hello'], { env }), 'not-orchestrator');
});

test('the start of an orchestrator stops the former ones that are closed, never one that was relieved', async (t) => {
  const { repo, state, jorch, registry } = makeRepo(t);
  const fake = useFake(t, state);
  const start = (...args) => jorch(['start', repo, '--permission-mode', 'manual', ...args], { env: fake.env });
  ok(await start());
  seed(registry(), (tx) => ['session', 'lease'].forEach((table) => tx.run(`UPDATE ${table} SET state = 'relieved'`)));
  ok(await start());
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-2']);
  ok(await start('--replace'));
  assert.deepEqual(fake.groups(), ['S1-1', 'S3-4']); // the rights of S2 were taken first
});

test('a launch cut by the closure of the former orchestrator is released, and the plan is launched again', async (t) => {
  const project = setUp(t);
  const group = `jorch-${project.registry.id}-S1-1`;
  const first = project.launch({ FAKE_GROUP: group, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', POINT: 'stop:SIGSTOP' });
  await paused(first);
  project.fixture("UPDATE session SET state = 'relieved' WHERE address = 'S1'");
  project.fixture("UPDATE lease SET state = 'relieved'");
  ok(await project.jorch(['close', 'S1'], { env: project.env }));
  await until('the end of the launcher, stopped with the group of its session', () => first.child.signalCode);
  ok(await project.launch());
  project.gone('S2');
  assert.equal(project.session('S3').state, 'active');
});

test('an orchestrator replaced while it starts: its launcher says so, and its window starts nothing', async (t) => {
  const { repo, state, jorch, registry } = makeRepo(t);
  const fake = useFake(t, state);
  const start = (...args) => jorch(['start', repo, '--permission-mode', 'manual', ...args], { env: fake.env });
  fake.set({ hold: true });
  const first = start();
  await until('the first window', () => existsSync(join(state, 'out', 'S1', 'launch-1.json')));
  const second = start('--replace');
  refused(await first, 'reservation-lost');
  fake.set({});
  ok(await second);
  assert.deepEqual(fake.runs().map(({ address }) => address), ['S2']);
  assert.deepEqual(registry().all('SELECT address, state FROM session').map(Object.values), [['S1', 'closed'], ['S2', 'active']]);
});

test('the human and the orchestrator launch at the same time: one run, one worktree', async (t) => {
  const project = setUp(t);
  const results = await Promise.all([project.launch(), project.launch({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })]);
  const lost = results.find(({ code }) => code !== 0);
  assert.equal(results.filter(({ code }) => code === 0).length, 1);
  assert.match(lost.stderr, /^refused: (launch-in-progress|run-live): /);
  assert.match(results.find(({ code }) => code === 0).stdout, /^S2 runs hello/);
  const sessions = project.registry.all('SELECT address, state FROM session').map(Object.values);
  assert.deepEqual(sessions, [['S1', 'active'], ['S2', 'active']]);
  assert.equal(project.plan().attempts, 1);
  assert.equal(project.git('worktree', 'list').split('\n').length, 2, 'the main checkout and one worktree');
  assert.equal(project.registry.get('SELECT count(*) AS n FROM run').n, 1);
  assert.deepEqual(project.branches(), ['S2', 'dev', 'main']);
  assert.equal(project.fake.runs().length, 1);
});

test('a launcher paused before the creation keeps its reservation, then finishes', async (t) => {
  const project = setUp(t);
  const first = project.launch({ POINT: 'stop:SIGSTOP' });
  await paused(first);
  refused(await project.launch(), 'launch-in-progress');
  first.child.kill('SIGCONT');
  ok(await first);
  assert.equal(project.session().state, 'active');
  assert.deepEqual(project.branches(), ['S2', 'dev', 'main']);
});

test('paused past its deadline, or killed there, a launcher is released and leaves nothing', async (t) => {
  for (const signal of ['SIGSTOP', 'SIGKILL']) {
    const project = setUp(t);
    const first = project.launch({ POINT: `stop:${signal}` });
    if (signal === 'SIGKILL') await first;
    else {
      await paused(first);
      project.expire();
    }
    ok(await project.launch());
    project.gone('S2');
    first.child.kill('SIGCONT');
    if (signal === 'SIGSTOP') refused(await first, 'reservation-lost');
    project.gone('S2');
    assert.equal(project.session('S3').state, 'active');
    assert.equal(project.session('S3').attempt, 1);
    assert.equal(project.registry.get("SELECT state FROM worktree WHERE session = 'S3'").state, 'owned');
    assert.equal(project.registry.get("SELECT live FROM run WHERE session = 'S3'").live, 1);
    assert.deepEqual([project.plan().state, project.plan().attempts], ['running', 2]);
    assert.equal(project.fake.runs().length, 1);
    assert.deepEqual(project.notices(), []);
  }
});

// A `git` that waits before it creates a worktree: `reached` once it is there, until `free` is called.
function slowGit(t, { root }) {
  const [reached, freed] = ['reached', 'freed'].map((name) => join(root, name));
  const wait = `touch '${reached}'; while [ ! -e '${freed}' ]; do sleep 0.02; done`;
  return {
    env: gitBehind(t, `case "$*" in *"worktree add"*) ${wait};; esac`),
    reached: () => until('the creation', () => existsSync(reached)),
    free: () => writeFileSync(freed, ''),
  };
}

test('a launcher that creates its worktree after its release removes it', async (t) => {
  const project = setUp(t);
  const git = slowGit(t, project);
  const first = project.launch(git.env);
  await git.reached();
  project.expire();
  ok(await project.launch());
  git.free();
  refused(await first, 'reservation-lost');
  project.gone('S2');
  assert.deepEqual(project.fake.runs().map(({ address }) => address), ['S3']);
});

test('a go withdrawn while the worktree is created: nothing starts and nothing is left; given again meanwhile, it starts', async (t) => {
  const project = setUp(t);
  const git = slowGit(t, project);
  const first = project.launch(git.env);
  await git.reached();
  ok(await project.jorch(['gate', 'withdraw', 'hello']));
  git.free();
  refused(await first, 'no-go', /S2 has not started/);
  project.gone('S2');
  assert.deepEqual([project.plan().state, project.fake.runs()], ['no go', []]);

  const other = setUp(t);
  const slow = slowGit(t, other);
  const second = other.launch(slow.env);
  await slow.reached();
  ok(await other.jorch(['gate', 'withdraw', 'hello']));
  other.fixture("UPDATE plan SET state = 'running'"); // what a go does to a plan that has its run
  slow.free();
  ok(await second);
  assert.equal(other.session().state, 'active');
});

test('a worktree longer to create than the delay of a start: the window still has the whole delay', async (t) => {
  const project = setUp(t);
  const git = slowGit(t, project);
  project.fake.set({ hold: true });
  const first = project.launch(git.env);
  await git.reached();
  project.expire();
  git.free();
  await until('the window', () => project.fake.groups().length === 1);
  assert.ok(project.session().deadline > Date.now() + START_DELAY - 30_000);
  project.fake.set({});
  ok(await first);
  assert.deepEqual(project.fake.runs().map(({ address, attempt }) => [address, attempt]), [['S2', 1]]);
});

test('an outdated start wakes up after a newer one: it does not stop the harness that replaced it', async (t) => {
  // No command resumes yet: this one starts a harness again under the same address.
  const project = setUp(t);
  const script = join(project.root, 'again.mjs');
  const text = `import { startHarness } from '${src('launch.mjs')}';
import { TOOL, openRegistry } from '${src('registry.mjs')}';
const { failure } = await startHarness(openRegistry(), TOOL, 'resume', () => ({ address: 'S2', prompt: 'Go on.' }));
console.log(failure?.code ?? 'started');
`;
  writeFileSync(script, text);
  const env = { JORCH_STATE_DIR: project.state, ...project.env };
  const again = (more) => killAtEnd(t, run(process.execPath, [script], { env: { ...env, ...more } }));
  ok(await project.launch());
  await started(project);
  await project.fake.harness('S2').die();
  project.fixture("UPDATE session SET attempt = 8 WHERE address = 'S2'"); // then 9 and 10, which are not in this order as text
  const first = again({ POINT: 'stop:SIGSTOP' });
  await paused(first);
  project.expire();
  assert.equal((await again()).stdout, 'started\n');
  first.child.kill('SIGCONT');
  assert.equal((await first).stdout, 'reservation-lost\n');
  assert.deepEqual(project.fake.groups(), ['S2-10']);
  process.kill(project.fake.runs().at(-1).pid, 0);
});

test('an outdated start of the orchestrator does not stop the one that replaced it', async (t) => {
  const { root, repo, state, jorch } = makeRepo(t);
  const fake = useFake(t, state);
  // Paused as soon as its reservation is written: it has not read yet which sessions it must stop.
  const script = join(root, 'start.mjs');
  const text = `import { startOrchestrator } from '${src('launch.mjs')}';
import { openRegistry } from '${src('registry.mjs')}';
const registry = openRegistry();
const write = (actor, act, ...rest) => {
  const result = registry.write(actor, act, ...rest);
  if (act === 'start') process.kill(process.pid, 'SIGSTOP');
  return result;
};
await startOrchestrator({ ...registry, write }, { name: 'H' }, { path: ${JSON.stringify(repo)}, mode: 'manual' })
  .catch((error) => console.log(error.code));
`;
  writeFileSync(script, text);
  const first = killAtEnd(t, run(process.execPath, [script], { env: { JORCH_STATE_DIR: state, ...fake.env } }));
  await paused(first);
  ok(await jorch(['start', repo, '--permission-mode', 'manual', '--replace'], { env: fake.env }));
  first.child.kill('SIGCONT');
  assert.equal((await first).stdout, 'reservation-lost\n');
  assert.deepEqual(fake.groups(), ['S2-3']);
  process.kill(fake.runs()[0].pid, 0);
});

test('killed just after its window opened: the late window starts nothing', async (t) => {
  const project = setUp(t);
  project.fake.set({ hold: true });
  assert.equal((await project.launch({ POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  const second = project.launch();
  await until('the release', () => project.session('S3'));
  project.gone('S2');
  project.fake.set({});
  ok(await second);
  assert.deepEqual(project.fake.runs().map(({ address }) => address), ['S3']);

  // Left alone, before anything releases its session, the window starts nothing either.
  const alone = setUp(t);
  alone.fake.set({ hold: true });
  assert.equal((await alone.launch({ POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  assert.ok(existsSync(alone.path()) && alone.branches().includes('S2'));
  assert.equal(alone.fake.groups().length, 1);
  alone.fake.set({});
  await until('the end of the late window', () => alone.fake.groups().length === 0);
  assert.equal(alone.fake.runs().length, 0);
  ok(await alone.launch());
  alone.gone('S2');
  assert.deepEqual(alone.fake.runs().map(({ address }) => address), ['S3']);
});

test('a window whose rights were taken before its claim runs no harness', async (t) => {
  const project = setUp(t);
  project.fake.set({ hold: true });
  const first = project.launch();
  await until('the window', () => existsSync(join(project.state, 'out', 'S2', 'launch-1.json')));
  project.fixture("UPDATE session SET attempt = attempt + 1, holder = NULL, deadline = NULL WHERE address = 'S2'");
  project.fake.set({});
  refused(await first, 'reservation-lost');
  await until('the end of the window', () => !existsSync(join(project.state, 'out', 'S2', 'launch-1.json')));
  await pause(300);
  assert.equal(project.fake.runs().length, 0);
  assert.equal(project.session().state, 'launched'); // whoever took the rights finishes
});

test('a harness that dies or stays silent: the slot is back and nothing is left', async (t) => {
  for (const start of ['die', 'silent']) {
    const project = setUp(t);
    project.fake.set({ start });
    const first = project.launch();
    if (start === 'silent') {
      await project.ran();
      refused(await project.launch(), 'launch-in-progress');
      project.expire();
    }
    refused(await first, 'start-failed');
    project.gone('S2');
    assert.deepEqual([project.plan().state, project.plan().attempts], ['queued', 1]);
    assert.throws(() => process.kill(project.fake.runs()[0].pid, 0));
    project.fake.set({});
    ok(await project.launch());
  }
});

// The command of the harness, which an update takes away. `back` puts it there again, as a link to node.
function goneCommand(project) {
  const command = join(project.root, 'claude');
  project.fake.set({ command });
  return { command, back: () => symlinkSync(process.execPath, command) };
}

test('a harness that ends before its start: the refusal gives its exit code', async (t) => {
  const project = setUp(t);
  project.fake.set({ start: 'die' });
  const failed = await project.launch();
  refused(failed, 'start-failed');
  assert.equal(failed.stderr, 'refused: start-failed: the harness of S2 has not reported its start: exit code 1\n');
  assert.deepEqual(readdirSync(join(project.state, 'out', 'S2')).filter((name) => /^(launch|failure)/.test(name)), []);
});

test('a command that is missing for a moment: the same start goes on, for one attempt', async (t) => {
  const project = setUp(t);
  const { back } = goneCommand(project);
  const launch = project.launch();
  await until('the claim', () => project.session()?.process);
  await pause(1500);
  assert.deepEqual([project.session().state, project.fake.runs()], ['launched', []]);
  back();
  ok(await launch);
  assert.deepEqual(project.fake.runs().map(({ address, attempt }) => [address, attempt]), [['S2', 1]]);
  assert.deepEqual([project.plan().state, project.plan().attempts], ['running', 1]);
});

test('a command that stays missing: refused with the reason, no attempt used even at the last one, and nothing left', async (t) => {
  const project = setUp(t);
  const { command, back } = goneCommand(project);
  project.fixture('UPDATE plan SET attempts = 4');
  const failed = await project.launch();
  refused(failed, 'start-failed');
  assert.ok(failed.stderr.includes(`: spawn ${command} ENOENT, tried for 10 seconds. No attempt of the go is used`), failed.stderr);
  assert.deepEqual([project.plan().state, project.plan().attempts], ['queued', 4]);
  assert.deepEqual([project.fake.groups(), project.notices().map(({ kind }) => kind)], [[], ['slot-free']]);
  const details = project.registry.all("SELECT detail FROM event WHERE act = 'released' ORDER BY id").map(({ detail }) => detail);
  assert.deepEqual(details, ['{"uncounted":true}', null]);
  project.gone('S2');
  back();
  ok(await project.launch());
  assert.deepEqual([project.plan().state, project.plan().attempts], ['running', 5]);
});

test('a command that stays missing uses no attempt either when its launcher is killed', async (t) => {
  const project = setUp(t);
  goneCommand(project);
  project.fixture('UPDATE plan SET attempts = 4');
  const launch = project.launch();
  await until('the claim', () => project.session()?.process);
  launch.child.kill('SIGKILL');
  await until('the end of the window', () => project.fake.groups().length === 0);
  ok(await project.jorch(['status'], { env: project.env }));
  const kinds = project.notices().map(({ kind }) => kind);
  assert.deepEqual([project.plan().state, project.plan().attempts, kinds], ['queued', 4, ['slot-free']]);
  project.gone('S2');
  assert.deepEqual(readdirSync(join(project.state, 'out', 'S2')).filter((name) => /^failure/.test(name)), []);
});

test('a folder that is gone gives the error of a missing command: it is an attempt, and not tried again', async (t) => {
  const project = setUp(t);
  project.fake.set({ hold: true });
  const launch = project.launch();
  await until('the window', () => existsSync(join(project.state, 'out', 'S2', 'launch-1.json')));
  rmSync(project.path(), { recursive: true });
  const at = performance.now();
  project.fake.set({});
  const failed = await launch;
  assert.ok(performance.now() - at < 9000, 'tried again');
  refused(failed, 'start-failed');
  assert.match(failed.stderr, /ENOENT\n/);
  assert.deepEqual([project.plan().state, project.plan().attempts], ['queued', 1]);
});

test('a start reported just before its release stays active', async (t) => {
  // The launcher believes that its start has failed, and the harness reports before the transaction that would release it.
  const project = setUp(t);
  project.fake.set({ start: 'silent' });
  const first = project.launch({ POINT: 'open:SIGSTOP:throw' });
  await project.ran();
  await project.fake.harness('S2').report();
  refused(await project.launch(), 'run-live');
  await paused(first);
  first.child.kill('SIGCONT');
  ok(await first);
  assert.deepEqual([project.session().state, project.session().attempt], ['active', 1]);
  assert.equal(project.plan().state, 'running');
  assert.ok(existsSync(project.path()));
});

test('two launches that release the same failed start: one is refused, and nothing false is told', async (t) => {
  const project = setUp(t);
  await project.launch({ POINT: 'stop:SIGKILL' });
  const slow = project.launch({ POINT: 'stop:SIGSTOP' }); // it has taken the rights of S2, and stops there
  await paused(slow);
  assert.equal(project.session().attempt, 2);
  refused(await project.launch(), 'launch-in-progress'); // it clears in the name of its caller
  assert.deepEqual(project.notices(), []);
  slow.child.kill('SIGCONT');
  ok(await slow);
  await started(project, 'S3');
  assert.deepEqual([project.plan().state, project.plan().attempts], ['running', 2]);
  assert.deepEqual(project.registry.all("SELECT kind FROM notice WHERE kind = 'worktree-kept'"), []);
  project.gone('S2');
});

test('a release killed with its git, half way through the worktree, leaves nothing that the next launch cannot clear', async (t) => {
  const project = setUp(t);
  project.fake.set({ hold: true });
  assert.equal((await project.launch({ POINT: 'open:SIGKILL' })).signal, 'SIGKILL');
  project.fake.set({});
  const half = 'for last; do :; done; rm -f "$last/.git" "$last/p.md"; kill -9 $PPID; exit 1';
  assert.equal((await project.launch(gitBehind(t, `case "$*" in *"worktree remove"*) ${half};; esac`))).signal, 'SIGKILL');
  ok(await project.launch());
  await started(project, 'S3');
  project.gone('S2');
});

test('the release of a failed start ends the notice that told of it', async (t) => {
  const project = setUp(t);
  await project.launch({ POINT: 'stop:SIGKILL' });
  const told = () => project.registry.all('SELECT kind, object, handled FROM notice').map((row) => ({ ...row }));
  ok(await project.jorch(['wait'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } }));
  assert.deepEqual(told(), [{ kind: 'failed-start', object: 'S2', handled: 0 }]);
  ok(await project.launch()); // it releases S2 first
  assert.deepEqual(told(), [{ kind: 'failed-start', object: 'S2', handled: 1 }]);
});

test('the abandon of a failed start ends the notice that told of it', async (t) => {
  const project = setUp(t);
  await project.launch({ POINT: 'stop:SIGKILL' });
  ok(await project.jorch(['wait'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } }));
  ok(await project.jorch(['abandon', 'S2'], { env: project.env }));
  assert.equal(project.registry.get("SELECT handled FROM notice WHERE kind = 'failed-start'").handled, 1);
});

test('a go withdrawn while a start fails stays withdrawn, whoever releases', async (t) => {
  for (const killed of [false, true]) {
    const project = setUp(t);
    project.fake.set({ start: 'silent' });
    const first = project.launch(killed ? { POINT: 'open:SIGSTOP' } : {});
    await project.ran();
    if (killed) first.child.kill('SIGKILL');
    ok(await project.jorch(['gate', 'withdraw', 'hello']));
    project.expire();
    const result = await first;
    if (!killed) refused(result, 'start-failed');
    project.fake.set({});
    refused(await project.launch(), 'no-go');
    assert.equal(project.plan().state, 'no go');
    project.gone('S2');
    assert.equal(project.fake.runs().length, 1);
  }
});

test('at the ceiling of attempts the go is withdrawn and the orchestrator warned', async (t) => {
  const project = setUp(t);
  project.fake.set({ start: 'die' });
  assert.equal(project.plan().ceiling, 5);
  refused(await project.launch(), 'start-failed');
  assert.deepEqual([project.plan().state, project.notices().map(({ kind }) => kind)], ['queued', ['slot-free']]);
  for (let n = 2; n <= 4; n++) {
    refused(await project.launch(), 'start-failed');
    assert.equal(project.plan().state, 'queued');
  }
  // A go answered and not judged yet: the ceiling takes back the former one only.
  project.fixture(`INSERT INTO gate (session, type, plan, revision, target, question, options, answer, tool_use, decided_at)
    VALUES ('S1', 'go', 1, 'r', 'hello', '', '[]', 'a', 'later', ?)`, Date.now());
  const last = await project.launch({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  refused(last, 'start-failed');
  // The refused command itself hands over what it wrote.
  assert.match(last.stderr, /go-withdrawn hello in .*\n.*has used its 5 attempts/);
  assert.deepEqual([project.plan().state, project.plan().attempts], ['no go', 5]);
  assert.equal(project.registry.get("SELECT state FROM gate WHERE tool_use = 'later'").state, 'asked');
  const [{ text, ...notice }, ...rest] = project.notices().filter(({ kind }) => kind !== 'slot-free');
  assert.deepEqual([notice, rest], [{ recipient: 'S0', kind: 'go-withdrawn', object: `hello in ${project.repo}` }, []]);
  assert.match(text, /5 attempts\nNext: .*new go/);
  refused(await project.launch(), 'no-go');
  project.gone('S2', 'S3', 'S4', 'S5', 'S6');
  assert.deepEqual(project.fake.groups(), []);
  // A new go launches the plan again.
  const input = ask(project.registry, { session: 'S1', attempt: 1 }, 'go', 'p.md');
  const [{ question }] = input.questions;
  const tool_response = { answers: { [question]: GO }, annotations: {} };
  answer(project.registry, { session: 'S1', attempt: 1 }, { tool_input: input, tool_response });
  project.fake.set({});
  assert.match(ok(await project.launch()).stdout, /^S7 runs hello/);
});

test('what is outside the profile, not authorized, or a second run of a plan leaves no worktree and no reservation', async (t) => {
  const bad = {
    'plan-size': { size: 'M' },
    'plan-requires': { requires: 'plan-requires' },
    'plan-acceptance': { acceptance: 'maybe' },
    'plan-publication': { publication: 'yes' },
    'plan-tasks': { more: '\n## Task 2\n\nMore.\n' },
    'plan-key': { type: 'talk' },
  };
  const files = Object.fromEntries(Object.entries(bad).map(([code, change]) => [`${code}.md`, planText(code, change)]));
  const project = setUp(t, { ...files, 'p.md': planText(), 'q.md': planText('second') });
  const nothing = (sessions) => {
    assert.equal(project.registry.get('SELECT count(*) AS n FROM session').n, sessions);
    assert.deepEqual(project.branches().filter((name) => /^S/.test(name)).length, sessions - 1);
    assert.ok(!existsSync(project.path(`S${sessions + 1}`)));
  };
  for (const code of Object.keys(bad)) {
    project.go(code, `${code}.md`);
    refused(await project.launch({}, code), code);
    assert.deepEqual([project.plan(code).state, project.plan(code).attempts], ['queued', 0]);
  }
  refused(await project.launch({}, 'q.md'), 'unknown-plan');
  refused(await project.launch({}, 'second'), 'unknown-plan'); // no go was given
  project.fake.set({ preflight: 'no-user-manager' });
  refused(await project.launch(), 'no-user-manager');
  project.fake.set({});
  nothing(1);
  ok(await project.launch());
  project.go('second', 'q.md');
  refused(await project.launch(), 'run-live', /S2/);
  assert.equal(project.plan().attempts, 1);
  refused(await project.launch({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' }, 'second'), 'not-orchestrator');
  // Refused at once under an old number, before it could release the failed start of another call.
  refused(await project.launch({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '0' }, 'second'), 'not-orchestrator');
  nothing(2);
  // A plan changed after its go: the revision is judged before the new text, whether this version runs that text or not.
  for (const change of [{ more: 'More.\n' }, { size: 'M' }]) {
    const changed = setUp(t);
    changed.commit({ 'p.md': planText('hello', change) });
    refused(await changed.launch(), 'revision-changed');
    assert.equal(changed.session(), undefined);
  }
  for (const [text, code] of [[null, 'no-project-file'], ['{}', 'bad-project-file']]) {
    const judged = setUp(t);
    judged.commit({ 'jorch.json': text });
    refused(await judged.launch(), code);
    assert.equal(judged.session(), undefined);
    assert.deepEqual([judged.plan().state, judged.plan().attempts], ['queued', 0]);
    assert.ok(!judged.branches().includes('S2'));
  }
});

test('nothing is done to a checkout that jorch does not own', async (t) => {
  // A branch with the name of the next session is there before it.
  const taken = setUp(t);
  taken.git('branch', 'S2', 'dev');
  refused(await taken.launch(), 'worktree-conflict');
  assert.equal(taken.session(), undefined);
  assert.equal(taken.plan().attempts, 0);
  assert.ok(taken.branches().includes('S2'));
  // And checked out in a worktree of somebody else.
  const theirs = join(taken.root, 'mine');
  taken.git('worktree', 'add', '-q', theirs, 'S2');
  refused(await taken.launch(), 'worktree-conflict');
  assert.equal(taken.session(), undefined);
  assert.equal(taken.plan().attempts, 0);
  assert.equal(taken.git('-C', theirs, 'rev-parse', '--abbrev-ref', 'HEAD'), 'S2');

  // Something moves the new worktree to another branch before the window opens: no harness runs there.
  const moved = setUp(t);
  const [hooks, once] = [join(moved.root, 'hooks'), join(moved.root, 'once')];
  mkdirSync(hooks);
  const hook = `#!/bin/sh\n[ -e '${once}' ] || { touch '${once}'; git checkout -q -b mine; }\n`;
  writeFileSync(join(hooks, 'post-checkout'), hook, { mode: 0o700 });
  moved.git('config', 'core.hooksPath', hooks);
  refused(await moved.launch(), 'not-owned');
  assert.equal(moved.git('-C', moved.path(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'mine');
  assert.equal(moved.fake.runs().length, 0);

  // The worktree of a failed start now holds another branch: its HEAD does not move, and the orchestrator is told.
  const project = setUp(t);
  project.fake.set({ start: 'silent' });
  const first = project.launch();
  await project.ran();
  project.git('-C', project.path(), 'checkout', '-q', '-b', 'mine');
  project.expire();
  refused(await first, 'start-failed');
  assert.equal(project.git('-C', project.path(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'mine');
  const [notice] = project.notices();
  assert.deepEqual([notice.recipient, notice.kind, notice.object], ['S0', 'worktree-kept', 'S2']);
  assert.ok(notice.text.includes(project.path()));
  assert.match(notice.text, /\nNext: tell the human/);
});

test('a trunk checked out somewhere is refused at the launch, not once the work is done', async (t) => {
  const project = setUp(t);
  project.git('checkout', '-q', 'dev');
  refused(await project.launch(), 'trunk-checked-out');
  assert.equal(project.git('rev-parse', '--abbrev-ref', 'HEAD'), 'dev');
  assert.deepEqual([project.session(), project.plan().state, project.plan().attempts], [undefined, 'queued', 0]);
  project.git('checkout', '-q', 'main');
  ok(await project.launch());
});

test('a worktree kept from a launcher killed while git was creating it is recorded as owned', async (t) => {
  const project = setUp(t);
  const first = project.launch({ POINT: 'stop:SIGKILL' });
  await first;
  // The git of the killed launcher went on alone.
  project.git('worktree', 'add', '-q', '-b', 'S2', project.path(), 'dev');
  writeFileSync(join(project.path(), 'work.txt'), 'work');
  assert.equal(project.registry.get('SELECT state FROM worktree').state, 'wanted');
  ok(await project.launch());
  assert.equal(project.session().state, 'closed');
  assert.equal(project.registry.get("SELECT state FROM worktree WHERE session = 'S2'").state, 'owned');
  assert.equal(project.notices()[0].kind, 'worktree-kept');
});

test('a session whose rights were taken by a call that died is seen as interrupted', async (t) => {
  const project = setUp(t);
  ok(await project.launch());
  await started(project);
  assert.equal(observedState(project.registry, project.session()), null);
  seed(project.registry, (tx) => takeRights(tx, 'S2'));
  assert.equal(observedState(project.registry, project.session()), 'interrupted');
});

test('the release of a start keeps a worktree with work, and says where', async (t) => {
  const project = setUp(t);
  project.fake.set({ start: 'silent' });
  const first = project.launch({ POINT: 'open:SIGSTOP' });
  await project.ran();
  first.child.kill('SIGKILL');
  writeFileSync(join(project.path(), 'work.txt'), 'work');
  project.expire();
  project.fake.set({});
  ok(await project.launch());
  assert.equal(readFileSync(join(project.path(), 'work.txt'), 'utf8'), 'work');
  assert.equal(project.session().state, 'closed');
  assert.equal(project.registry.get("SELECT state FROM worktree WHERE session = 'S2'").state, 'owned');
  const [{ text, ...notice }] = project.notices();
  assert.deepEqual(notice, { recipient: 'S0', kind: 'worktree-kept', object: 'S2' });
  assert.ok(text.includes(project.path()) && text.includes('work.txt'));
});

test('a failed start whose worktree git will not remove as usual does not block the next launch', async (t) => {
  // With a submodule, checked out by a hook as a project would do it, a clean worktree is still removed.
  const project = setUp(t);
  const [sub, hooks] = ['sub', 'hooks'].map((name) => join(project.root, name));
  const local = ['-c', 'protocol.file.allow=always'];
  project.git('init', '-q', sub);
  project.git('-C', sub, '-c', 'user.name=test', '-c', 'user.email=test', 'commit', '-q', '--allow-empty', '-m', 'x');
  project.git('checkout', '-q', '--detach', 'dev');
  project.git(...local, 'submodule', 'add', '-q', sub, 'lib');
  project.git('commit', '-q', '-m', 'submodule');
  project.git('branch', '-f', 'dev', 'HEAD');
  project.git('checkout', '-q', 'main');
  mkdirSync(hooks);
  const hook = `#!/bin/sh\ngit ${local.join(' ')} submodule update -q --init && touch '${join(project.root, 'filled')}'\n`;
  writeFileSync(join(hooks, 'post-checkout'), hook, { mode: 0o700 });
  project.git('config', 'core.hooksPath', hooks);
  project.fake.set({ start: 'die' });
  refused(await project.launch(), 'start-failed');
  assert.ok(existsSync(join(project.root, 'filled')));
  project.gone('S2');
  assert.deepEqual(project.notices().map(({ kind }) => kind), ['slot-free']);

  // Locked, git refuses for good: the worktree is kept and named, the slot is back.
  const locked = setUp(t);
  locked.fake.set({ start: 'silent' });
  const first = locked.launch();
  await locked.ran();
  locked.git('worktree', 'lock', locked.path());
  locked.expire();
  refused(await first, 'start-failed');
  assert.equal(locked.session().state, 'closed');
  assert.equal(locked.registry.get('SELECT state FROM worktree').state, 'owned');
  const [{ text, ...notice }] = locked.notices().filter(({ kind }) => kind !== 'slot-free');
  assert.deepEqual(notice, { recipient: 'S0', kind: 'worktree-kept', object: 'S2' });
  assert.ok(text.includes(locked.path()) && text.includes('locked'));
  locked.fake.set({});
  ok(await locked.launch());
});

test('a release that finds the session ended by somebody else says nothing more of its worktree', async (t) => {
  for (const work of [false, true]) {
    const project = setUp(t);
    project.fake.set({ start: 'silent' });
    const first = project.launch({ POINT: 'open:SIGSTOP' });
    await project.ran();
    first.child.kill('SIGKILL');
    if (work) writeFileSync(join(project.path(), 'work.txt'), 'work');
    project.expire();
    project.fake.set({});
    const second = project.launch({ POINT: 'stop:SIGSTOP' });
    await paused(second);
    seed(project.registry, (tx) => endSession(tx, 'S2', takeRights(tx, 'S2')));
    second.child.kill('SIGCONT');
    ok(await second);
    assert.equal(project.registry.get("SELECT state FROM worktree WHERE session = 'S2'").state, 'owned');
    assert.deepEqual(project.notices(), []);
  }
});

test('the trunk stays the same during a run', async (t) => {
  const project = setUp(t);
  ok(await project.launch());
  project.git('branch', 'work', 'dev');
  const start = (trunk) =>
    project.jorch(['start', project.repo, '--permission-mode', 'manual', '--replace', '--trunk', trunk], { env: project.env });
  refused(await start('work'), 'run-live');
  assert.equal(project.registry.get('SELECT trunk FROM repo').trunk, 'dev');
  assert.equal(project.session('S1').state, 'active');
  ok(await start('dev'));
});

test('a run takes the permission mode of the last orchestrator', async (t) => {
  const project = setUp(t);
  ok(await project.jorch(['start', project.repo, '--permission-mode', 'plan', '--replace'], { env: project.env }));
  ok(await project.launch());
  assert.equal(project.session('S3').permission_mode, 'plan');
});

test('what the orchestrator starts has its own permission mode, whichever repository it is in', async (t) => {
  const project = await startProject(t);
  const { H, repo, rows } = project;
  const web = await addWeb(t, project);
  // Another one led `web` before, in another mode.
  ok(await H('start', web.repo, '--permission-mode', 'plan', '--replace'));
  ok(await H('start', repo, '--permission-mode', 'acceptEdits', '--replace'));
  const O = project.harness('S3');
  await project.gate(O, GO, 'go', 'web:p.md');
  assert.match(ok(await O.jorch('launch', 'web:hello')).stdout, /^S4 runs web:hello/);
  await project.gate(O, GO, 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'x', '--repo', 'web');
  ok(await O.jorch('launch', '--gate', '2'));
  ok(await H('talk', 'CHAT', '--repo', 'web'));
  const modes = (await rows('session')).slice(3).map(({ address, repo: at, permission_mode: mode }) => [address, at, mode]);
  assert.deepEqual(modes, ['S4', 'S5', 'S6'].map((address) => [address, web.repo, 'acceptEdits']));
});

test('a repository where no orchestrator was ever started: its plans, its talks and its framings start there', async (t) => {
  const project = await startProject(t, { 'p.md': planText() });
  const { H, O, root, fake, repo } = project;
  const web = makeRepo(t, { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['**/*.md'] }) });
  web.git('branch', '-m', 'dev', 'next');
  ok(await H('repo', 'add', web.repo, '--name', 'web', '--trunk', 'next'));
  // As the human, from a folder.
  const from = (cwd, ...args) => project.jorch(args, { cwd, env: fake.env });
  refused(await from(root, 'talk', 'CHAT'), 'which-repository', /say which one, with --repo <name>: repo, web$/m);
  refused(await from(root, 'talk', 'CHAT', '--repo', 'api'), 'unknown-repository', /no repository is named api: repo, web\./);
  ok(await from(web.repo, 'talk', 'CHAT'));
  ok(await from(root, 'frame', 'IDEA', 'a need', '--repo', 'web'));
  ok(await from(root, 'talk', 'HERE', '--repo', 'repo'));
  await project.gate(O, GO, 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'speak', '--repo', 'web');
  ok(await O.jorch('launch', '--gate', '1'));
  const sessions = (await project.rows('session')).slice(1).map(({ address, repo: at }) => [address, at]);
  assert.deepEqual(sessions, [['S2', web.repo], ['S3', web.repo], ['S4', repo], ['S5', web.repo]]);
  for (const address of ['S2', 'S3', 'S5']) {
    assert.equal(web.git('rev-parse', address), web.git('rev-parse', 'next'));
    const [{ prompt }] = project.startedIn(address);
    assert.match(prompt, new RegExp(`, on the branch ${address}, made from the trunk next of web: write nowhere else\\.$`, 'm'));
  }
  assert.match(project.startedIn('S4')[0].prompt, /, made from the trunk dev of repo: write nowhere else\.$/m);
  assert.equal(project.git('branch', '--list', 'S2', 'S3', 'S5'), '');
  // A framing needs documents there, whatever the other one has.
  refused(await from(repo, 'frame', 'IDEA', 'a need'), 'no-documents', /: jorch\.json of repo has no documents$/m);
});

test('the first message of the orchestrator gives every repository, and its folder as the place where it runs', async (t) => {
  const project = await startProject(t);
  const [{ prompt, args }] = project.startedIn('S1');
  // The same name in the registry and in the list of Claude Code.
  assert.equal((await project.session('S1')).name, 'JORCH');
  assert.equal(args[args.indexOf('--name') + 1], 'S1 JORCH');
  assert.equal(prompt, `You are session S1 of jorch, named JORCH: the orchestrator of every repository that jorch repo list gives. \
${project.repo}, whose trunk is dev, is only where you run.
You only read this checkout, you never write in it.
Load the session sheet jorch:orchestrate with the Skill tool, then follow it.`);
  await project.O.die();
  ok(await project.H('resume', 'S1'));
  const again = project.startedIn('S1')[1].prompt.split('\n')[0];
  assert.equal(again, prompt.split('\n')[0].replace('named JORCH:', 'named JORCH, resumed:'));
});

test('a bare name that two repositories have starts nothing', async (t) => {
  const project = await startProject(t);
  const web = await addWeb(t, project);
  for (const file of ['repo:p.md', 'web:p.md']) await project.go(file);
  for (const word of ['hello', 'p.md']) {
    refused(await project.O.jorch('launch', word), 'ambiguous-plan', /: give one of repo:hello, web:hello$/m);
    refused(await project.H('launch', word), 'ambiguous-plan');
  }
  assert.match(ok(await project.O.jorch('launch', 'web:p.md')).stdout, /^S2 runs web:p\.md/);
  assert.match(project.startedIn('S2')[0].prompt, /^You are session S2 of jorch\. You run the plan web:hello \(p\.md, revision /);
  assert.equal((await project.session()).repo, web.repo);
  refused(await project.O.jorch('launch', 'web:hello'), 'run-live', /plan web:hello has its run already: S2 /);
  assert.deepEqual((await project.rows('plan')).map(({ state }) => state), ['queued', 'running']);
});

test('an orchestrator replaced during its launch reserves nothing', async (t) => {
  const project = setUp(t);
  await project.launch({ POINT: 'stop:SIGKILL' });
  const launch = project.launch({ POINT: 'stop:SIGSTOP', JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }); // it releases S2 first
  await paused(launch);
  seed(project.registry, (tx) => endSession(tx, 'S1', takeRights(tx, 'S1')));
  launch.child.kill('SIGCONT');
  refused(await launch, 'old-attempt');
  assert.equal(project.session('S3'), undefined);
  assert.equal(project.plan().state, 'queued');
});

test('a plan file moved on the trunk is launched after a new go', async (t) => {
  const project = setUp(t);
  project.commit({ 'p.md': null, 'docs/p.md': planText() });
  refused(await project.launch(), 'revision-changed');
  const main = { session: 'S1', attempt: 1 };
  const input = ask(project.registry, main, 'go', 'docs/p.md');
  const [{ question, options }] = input.questions;
  answer(project.registry, main, { tool_input: input, tool_response: { answers: { [question]: options[0].label }, annotations: {} } });
  ok(await project.launch());
  assert.ok(project.fake.runs()[0].prompt.includes('docs/p.md'));
});

test('the observed states', (t) => {
  const { registry, fixture, session } = setUp(t);
  const [alive, later] = [identity(), Date.now() + 60_000];
  const cases = [
    // stored state, holder, deadline, process of the harness, observed
    ['launched', alive, later, null, null],
    ['launched', alive, 0, alive, 'failed-start'],
    ['launched', DEAD, later, null, 'failed-start'],
    ['launched', null, null, null, 'failed-start'],
    ['active', null, null, alive, null],
    ['active', null, null, DEAD, 'interrupted'],
    ['reported', null, null, DEAD, 'interrupted'],
    ['active', alive, later, null, null],
    ['active', alive, later, DEAD, null],
    ['active', alive, 0, alive, 'interrupted'],
    ['reported', alive, 0, alive, 'interrupted'],
    ['active', DEAD, later, null, 'interrupted'],
    ['closed', null, null, DEAD, null],
  ];
  const observed = () => observedState(registry, session('S1'));
  for (const [state, holder, deadline, process, expected] of cases) {
    fixture('UPDATE session SET state = ?, holder = ?, deadline = ?, process = ?', state, holder, deadline, process);
    assert.equal(observed(), expected, `${state}, ${holder}, ${deadline}, ${process}`);
  }
  fixture("UPDATE session SET state = 'active', holder = NULL, deadline = NULL, process = ?", alive);
  const gate = 'INSERT INTO gate (session, type, plan, revision, target, question, options)';
  fixture(`${gate} VALUES ('S1', 'go', 1, 'r', 'P', 'q', '[]')`);
  assert.equal(observed(), 'waiting');
  fixture('UPDATE session SET process = ?', DEAD);
  assert.equal(observed(), 'interrupted');
  fixture("UPDATE gate SET state = 'decided'");
  fixture('UPDATE session SET process = ?', alive);
  assert.equal(observed(), null);
});

test('the end of a session changes nothing once its rights were taken again, and requeues only a running plan', async (t) => {
  const project = setUp(t);
  ok(await project.launch());
  await started(project);
  const { attempt } = project.session();
  const end = (number) => seed(project.registry, (tx) => endSession(tx, 'S2', number));
  assert.equal(end(attempt - 1), false);
  assert.deepEqual([project.session().state, project.plan().state], ['active', 'running']);
  assert.equal(end(attempt), true);
  assert.deepEqual([project.session().state, project.plan().state], ['closed', 'queued']);
  project.fixture("UPDATE plan SET state = 'running'"); // by another run, since
  assert.equal(end(attempt), false);
  assert.equal(project.plan().state, 'running');
});

test('a plan without a level is launched with the command of always; at a level, a start that failed gives it to the next one', async (t) => {
  const texts = { 'p.md': leveled(), 'q.md': leveled('other', { level: ['tier: deep'] }) };
  const project = await startProject(t, texts);
  const { O, fake } = project;
  await project.launch();
  const args = ['claude', '--name', 'S2 HELLO', '--permission-mode', 'manual', '--settings', project.out('settings.json')];
  assert.deepEqual(project.startedIn('S2')[0].args, [...args, '--plugin-dir', PLUGIN, '--no-chrome', '--']);
  await project.gate(O, GO, 'go', 'q.md', '--effort', 'max');
  fake.set({ start: 'die' });
  assert.equal((await O.jorch('launch', 'other')).code, 3);
  fake.set({});
  ok(await O.jorch('launch', 'other'));
  for (const address of ['S3', 'S4']) assert.deepEqual(project.level(address), ['none none', `${MODELS.deep} max`, true], address);
});

test('each start takes the model that the policy gives that day; a tier that has none any more makes its plan wait, and starts nothing', async (t) => {
  const project = await startProject(t, { 'p.md': leveled('hello', { level: ['tier: deep'] }) });
  const { root, state, fake, O } = project;
  // jorch as it is installed elsewhere, with the policy of the test. The other provider is not the one in use.
  const own = join(root, 'jorch');
  for (const name of ['src', 'setup', '.claude', 'package.json']) {
    cpSync(new URL(`../${name}`, import.meta.url), join(own, name), { recursive: true });
  }
  const policy = (tiers) => writeFileSync(join(own, 'setup/model-policy.toml'), `# A comment: deep = "wrong"
default_provider = "mine" # this one

[tiers.other]
deep = "wrong"

[tiers.mine]
fast = "model-a"
${tiers}
[tiers.last]
deep = "wrong"
`);
  const as = (identity) => (...args) =>
    run(process.execPath, [join(own, 'src/cli.mjs'), ...args], { env: { JORCH_STATE_DIR: state, ...fake.env, ...identity } });
  const [H, main] = [as({}), as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })];
  const plan = async () => JSON.parse(ok(await H('status', '--json')).stdout).plans[0];
  const reason = 'no model for the tier "deep" in setup/model-policy.toml of jorch: ask one of fast, or give it one there';

  policy('deep = "model-b"\n');
  const asked = JSON.parse(ok(await main('gate', 'ask', 'go', 'p.md')).stdout);
  assert.match(asked.questions[0].question, /\nWrites the work: implement, tier deep \(model-b today\), usual effort\.\nEstimate: none given\.$/);
  await O.answer(asked, GO);
  policy('');
  assert.deepEqual((await plan()).waits, { code: 'plan-tier', reason });
  for (const who of [main, H]) refused(await who('launch', 'hello'), 'plan-tier', /ask one of fast, or give it one there$/m);
  assert.deepEqual([(await project.rows('session')).length, (await project.plan()).attempts], [1, 0]);
  const told = (await project.rows('notice')).filter(({ kind }) => kind === 'slot-free').at(-1);
  assert.match(told.text, /waits for the human: no model for the tier "deep"/);

  policy("deep = 'model-c'\n");
  assert.equal((await plan()).waits, null);
  ok(await main('launch', 'hello'));
  assert.deepEqual(project.level(), ['none none', 'model-c none', true]);
  await project.dies();
  policy('');
  refused(await main('resume', 'S2'), 'plan-tier');
  assert.deepEqual([(await project.plan()).attempts, project.startedIn('S2').length], [1, 1], 'no attempt is spent');
  policy('deep = "model-d"\n');
  ok(await main('resume', 'S2'));
  assert.deepEqual(project.level(), ['none none', 'model-d none', true]);
});
