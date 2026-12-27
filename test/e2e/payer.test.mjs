// Who pays: the account that Claude Code is set up with, or an API key named at the start of the orchestrator. Only `jorch`
// commands. The key of these tests is a false one: it is only searched for.
import { PROJECT, makeRepo } from '../helpers/repo.mjs';
import { ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import { useFake } from '../helpers/fake-harness.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const KEY = 'false-key-of-the-payer-tests-7c1e9a';
const YES = 'Give the go (Recommended)';
const files = { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'p.md': planText(), 'q.md': planText('other') };
const atWork = (project, address) => until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
const quoted = (path) => `'${path.replaceAll("'", "'\\''")}'`;

// The project of `startProject`, its orchestrator S1 paid by the account, with two key files outside the state folder.
async function setUp(t) {
  const project = await startProject(t, files);
  // `start` reads the settings of the user in their home folder: here, one of the test.
  const { HOME } = process.env;
  t.after(() => (process.env.HOME = HOME));
  process.env.HOME = join(project.root, 'home');
  const [key, other] = ['key', 'other key'].map((name) => join(project.root, name));
  for (const file of [key, other]) writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
  // Another orchestrator, by the human: `file` names the key, and without it the account pays.
  const replace = (file, repo = project.repo, env = {}) => {
    const option = file ? ['--api-key-file', file] : [];
    return project.H('start', repo, '--permission-mode', 'manual', ...option, '--replace', env);
  };
  const helper = (address) => JSON.parse(readFileSync(project.out('settings.json', address), 'utf8')).apiKeyHelper;
  // What the registry and the settings of the harness say of the payer of a session.
  const paidBy = async (address, file) => {
    assert.equal((await project.session(address)).key_file, file, address);
    assert.equal(helper(address), file ? `cat ${quoted(file)}` : undefined, address);
  };
  // The harness of a session dies, as when its window is closed.
  const kill = async (address) => {
    await atWork(project, address);
    await project.harness(address).die();
    const dead = new RegExp(`^${address} (?:(?:run|talk) )?[A-Z]+: active, interrupted`, 'm');
    await until(`the interruption of ${address}`, async () => dead.test(ok(await project.H('status')).stdout));
  };
  const counts = async () => ({
    sessions: (await project.rows('session')).map(({ address, state, attempt }) => `${address} ${state} ${attempt}`),
    attempts: (await project.plan())?.attempts, // no plan before its go
    branches: project.git('for-each-ref', '--format=%(refname:short)', 'refs/heads'),
    worktrees: project.heads(),
  });
  return { ...project, key, other, replace, paidBy, kill, counts };
}

test('every type of session takes the payer of the orchestrator, however it is started', async (t) => {
  const project = await setUp(t);
  const { H, key } = project;
  await project.paidBy('S1', null);
  ok(await project.replace(key));
  const O = project.harness('S2');
  ok(await H('talk', 'CHAT'));
  ok(await H('frame', 'DOCS', 'say what it does'));
  await project.gate(O, YES, 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'hear them');
  ok(await O.jorch('launch', '--gate', '1'));
  await project.gate(O, YES, 'go', 'p.md');
  ok(await O.jorch('launch', 'hello'));
  const sessions = (await project.rows('session')).slice(1);
  assert.deepEqual(sessions.map(({ type }) => type), ['orchestrator', 'talk', 'framing', 'talk', 'run']);
  for (const { address } of sessions) await project.paidBy(address, key);
});

test('a key pays for every session: the one of the last orchestrator, of whatever repository', async (t) => {
  const project = await setUp(t);
  const { H, key, repo } = project;
  const second = makeRepo(t).repo;
  await project.gate(project.O, YES, 'go', 'p.md');
  await project.gate(project.O, YES, 'go', 'q.md');
  // Started with a key on another repository, it pays for a run and a talk of the first one.
  ok(await project.replace(key, second));
  ok(await H('launch', 'hello'));
  ok(await H('talk', 'CHAT', '--repo', repo));
  for (const address of ['S3', 'S4']) await project.paidBy(address, key);
  // The other way round: the key of the orchestrator of this repository is over once another one is started elsewhere without.
  ok(await project.replace(key));
  ok(await project.replace(null, second));
  ok(await H('launch', 'other'));
  ok(await H('talk', 'MORE', '--repo', repo));
  for (const address of ['S7', 'S8']) await project.paidBy(address, null);
});

test('a start that failed changes the payer of nobody, unless no orchestrator ever started', async (t) => {
  const project = await setUp(t);
  const { H, key } = project;
  const fails = async (file) => {
    project.fake.set({ start: 'die' });
    refused(await project.replace(file), 'start-failed');
    project.fake.set({});
  };
  await fails(key);
  ok(await H('talk', 'ACCOUNT'));
  await project.paidBy('S3', null);
  ok(await project.replace(key));
  await fails(null);
  ok(await H('talk', 'KEY'));
  await project.paidBy('S6', key);

  // The human has named a key, and nothing else is known: the account does not pay in silence.
  const made = makeRepo(t);
  const fake = useFake(t, made.state);
  const jorch = (...args) => made.jorch(args, { env: { JORCH_ADAPTERS: project.fake.env.JORCH_ADAPTERS } });
  fake.set({ start: 'die' });
  refused(await jorch('start', made.repo, '--permission-mode', 'manual', '--api-key-file', key), 'start-failed');
  fake.set({});
  ok(await jorch('talk', 'CHAT'));
  assert.equal(made.registry().get("SELECT key_file FROM session WHERE address = 'S2'").key_file, key);
  // It has paid for that talk: what comes next says that it changes.
  assert.match(ok(await jorch('start', made.repo, '--permission-mode', 'manual')).stdout, /\nthe payer has changed: until now the key of /);
});

test('while an orchestrator starts, its payer is already the one of a talk and of a launch', async (t) => {
  const project = await setUp(t);
  const { H, key, fake } = project;
  await project.gate(project.O, YES, 'go', 'p.md');
  fake.set({ start: 'silent' });
  const start = project.replace(key);
  await until('the harness of S2', () => fake.runs().some(({ address }) => address === 'S2'));
  fake.set({});
  ok(await H('talk', 'CHAT'));
  ok(await H('launch', 'hello'));
  for (const address of ['S3', 'S4']) await project.paidBy(address, key);
  await project.harness('S2').report();
  ok(await start);
});

test('a talk and a launch that cross the start of another orchestrator take its payer', async (t) => {
  const project = await setUp(t);
  const { H, key } = project;
  ok(await project.replace(key));
  await project.gate(project.harness('S2'), YES, 'go', 'p.md');
  // Both have read who pays, and have reserved nothing yet.
  const calls = [H('talk', 'CHAT', { POINT: 'preflight:SIGSTOP' }), H('launch', 'hello', { POINT: 'preflight:SIGSTOP' })];
  const stopped = ({ child }) => /\) T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'));
  await until('both calls stopped', () => calls.every(stopped));
  ok(await project.replace(null));
  for (const { child } of calls) child.kill('SIGCONT');
  for (const call of calls) ok(await call);
  for (const address of ['S4', 'S5']) await project.paidBy(address, null);
});

for (const [from, to, names] of [['account', 'key', [null, 'key']], ['key', 'account', ['key', null]], ['key', 'other key', ['key', 'other']]]) {
  test(`begun on the ${from}, a session keeps it when it is resumed or reopened under an orchestrator on the ${to}`, async (t) => {
    const project = await setUp(t);
    const { H } = project;
    const [first, next] = names.map((name) => name && project[name]);
    ok(await project.replace(first));
    await project.gate(project.harness('S2'), YES, 'go', 'p.md');
    ok(await H('launch', 'hello'));
    ok(await H('talk', 'CHAT'));
    ok(await H('talk', 'LATER'));
    await atWork(project, 'S5');
    ok(await H('abandon', 'S5'));
    await project.kill('S3');
    await project.kill('S4');
    ok(await project.replace(next));
    for (const address of ['S3', 'S4', 'S5']) rmSync(project.out('settings.json', address));
    ok(await H('resume', 'S3'));
    ok(await H('resume', 'S4'));
    ok(await H('reopen', 'S5'));
    for (const address of ['S3', 'S4', 'S5']) await project.paidBy(address, first);
  });
}

test('a key that cannot pay refuses the start before anything is reserved', async (t) => {
  const project = await setUp(t);
  const { H, key, root } = project;
  await project.gate(project.O, YES, 'go', 'p.md');
  const fifo = join(root, 'fifo'); // as `<(command)` gives: reading it would hang
  execFileSync('mkfifo', [fifo]);
  let before = await project.counts();
  for (const file of [join(root, 'nothing'), fifo, root]) refused(await project.replace(file), 'no-key');
  assert.deepEqual(await project.counts(), before);
  assert.equal((await project.rows('lease')).at(-1).state, 'active'); // the former orchestrator is still there

  ok(await project.replace(key));
  ok(await H('talk', 'CHAT'));
  ok(await H('talk', 'LATER'));
  await atWork(project, 'S4');
  ok(await H('abandon', 'S4'));
  await project.kill('S3');
  writeFileSync(key, ' \n\t\n');
  before = await project.counts();
  for (const words of [['launch', 'hello'], ['talk', 'MORE'], ['resume', 'S3'], ['reopen', 'S4']]) {
    refused(await H(...words), 'no-key', /is empty/);
  }
  assert.deepEqual(await project.counts(), before);
  assert.equal(before.attempts, 0);
});

test('a resume and a reopening look at the key file of the session, not at the one of the orchestrator', async (t) => {
  const project = await setUp(t);
  const { H, key, other } = project;
  ok(await project.replace(key));
  ok(await H('talk', 'CHAT'));
  ok(await H('talk', 'LATER'));
  await atWork(project, 'S4');
  ok(await H('abandon', 'S4'));
  await project.kill('S3');
  ok(await project.replace(other));
  const before = await project.counts();
  rmSync(key);
  for (const words of [['resume', 'S3'], ['reopen', 'S4']]) {
    const result = await H(...words);
    refused(result, 'no-key', /is missing/);
    assert.ok(result.stderr.includes(`the key file ${key} `), result.stderr);
  }
  assert.deepEqual(await project.counts(), before);
  // The file of the orchestrator is gone, its own is back.
  writeFileSync(key, KEY, { mode: 0o600 });
  rmSync(other);
  ok(await H('resume', 'S3'));
  ok(await H('reopen', 'S4'));
  for (const address of ['S3', 'S4']) await project.paidBy(address, key);
});

for (const words of [['launch', 'hello'], ['talk', 'CHAT']]) {
  test(`after a start that was killed, a ${words[0]} looks at the key file that will pay, and at no other`, async (t) => {
    const project = await setUp(t);
    const { H, key, other, repo } = project;
    ok(await project.replace(key));
    await project.gate(project.harness('S2'), YES, 'go', 'p.md');
    const cut = () => H('start', repo, '--permission-mode', 'manual', '--api-key-file', other, '--replace', { POINT: 'stop:SIGKILL' });
    assert.equal((await cut()).signal, 'SIGKILL');
    rmSync(key);
    refused(await H(...words), 'no-key', /is missing/);
    const { attempts } = await project.plan();
    assert.deepEqual([attempts, (await project.rows('session')).length], [0, 3]);
    writeFileSync(key, KEY, { mode: 0o600 });
    assert.equal((await cut()).signal, 'SIGKILL');
    rmSync(other);
    ok(await H(...words));
    await project.paidBy('S5', key);
  });
}

test('a value that is no absolute path is a usage error, the empty one included', async (t) => {
  const project = await setUp(t);
  for (const value of ['', 'key', './key', '~/key', '/a\nkey']) {
    const result = await project.H('start', project.repo, '--permission-mode', 'manual', '--api-key-file', value, '--replace');
    assert.deepEqual([result.code, result.stderr.startsWith('usage: jorch start ')], [2, true], value);
  }
  assert.equal((await project.rows('session')).length, 1);
});

test('start says who pays, that the agents can read the file, and a payer that changes', async (t) => {
  const project = await setUp(t);
  const { key, other } = project;
  const said = async (file) => ok(await project.replace(file)).stdout.trimEnd().split('\n').slice(1);
  const pays = (file) => `the key of ${file} pays for this session and for those started from now on. The agents can read this file.`;
  const was = (by) => `the payer has changed: until now ${by}. The open sessions keep theirs.`;
  const account = 'Claude Code paid as it is set up';
  assert.deepEqual(await said(key), [pays(key), was(account)]);
  assert.deepEqual(await said(key), [pays(key)]);
  assert.deepEqual(await said(other), [pays(other), was(`the key of ${key} paid`)]);
  assert.deepEqual(await said(null), [was(`the key of ${other} paid`)]);
  assert.deepEqual(await said(null), []);

  // A start that failed has paid nothing: the former payer is the one of the last orchestrator that really started.
  project.fake.set({ start: 'die' });
  refused(await project.replace(key), 'start-failed');
  project.fake.set({});
  assert.deepEqual(await said(key), [pays(key), was(account)]);

  chmodSync(key, 0o644);
  const open = await project.replace(key);
  assert.equal(ok(open).stderr, `warning: others can read ${key}: chmod 600 it\n`);
  assert.deepEqual(open.stdout.trimEnd().split('\n').slice(1), [pays(key)]);

  // The first start has nothing to compare with.
  const made = makeRepo(t);
  useFake(t, made.state);
  const first = await made.jorch(['start', made.repo, '--permission-mode', 'manual', '--api-key-file', other], {
    env: { JORCH_ADAPTERS: project.fake.env.JORCH_ADAPTERS },
  });
  assert.equal(ok(first).stdout.trimEnd().split('\n').length, 2);
  assert.equal(made.registry().get('SELECT key_file FROM session').key_file, other);
});

test('start warns at once when a settings file of Claude Code can win over the key, even when it then fails', async (t) => {
  const project = await setUp(t);
  const { key, repo, root, fake } = project;
  const secret = 'false-value-of-a-settings-file';
  const user = join(root, 'home', '.claude', 'settings.json');
  const [shared, local] = ['settings.json', 'settings.local.json'].map((name) => join(repo, '.claude', name));
  const set = (file, env) => {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, JSON.stringify({ env }));
  };
  const rival = (file, names) => `warning: ${file} sets ${names} under env: another account may pay, or your key may be sent elsewhere. `
    + 'If you do not want that, take it out of env, then run jorch start again with --replace';
  set(user, { ANTHROPIC_BASE_URL: secret, CLAUDE_CODE_USE_BEDROCK: '1' });
  set(shared, { ANTHROPIC_API_KEY: secret });
  set(local, { ANTHROPIC_AUTH_TOKEN: secret });
  chmodSync(key, 0o644);
  const warnings = [
    `warning: others can read ${key}: chmod 600 it`,
    rival(user, 'ANTHROPIC_BASE_URL, CLAUDE_CODE_USE_BEDROCK'),
    rival(shared, 'ANTHROPIC_API_KEY'),
    rival(local, 'ANTHROPIC_AUTH_TOKEN'),
  ];
  // The lines of the error stream, the refusal cut to its reason. No value on either stream.
  const said = async (file, code) => {
    const result = await project.replace(file);
    assert.equal(result.code, code, result.stderr);
    assert.ok(!(result.stdout + result.stderr).includes(secret));
    assert.ok(!result.stdout.includes('warning: '), result.stdout);
    return result.stderr.split('\n').filter(Boolean).map((line) => line.replace(/^(refused: [a-z-]+): .*/, '$1'));
  };
  assert.deepEqual(await said(key, 0), warnings);
  fake.set({ start: 'die' });
  assert.deepEqual(await said(key, 3), [...warnings, 'refused: start-failed']);
  fake.set({ preflight: 'not-trusted' });
  assert.deepEqual(await said(key, 3), [...warnings, 'refused: not-trusted']);
  fake.set({});
  assert.deepEqual(await said(null, 0), []); // without the option, nothing to warn about
});

test('every command that jorch gives to start the orchestrator again keeps its payer', async (t) => {
  const project = await setUp(t);
  const { H, key, other, repo } = project;
  const spaced = join(project.root, "the key's  file");
  writeFileSync(spaced, `${KEY}\n`, { mode: 0o600 });
  ok(await project.replace(spaced));
  await atWork(project, 'S2');
  const again = `jorch start ${quoted(repo)} --permission-mode manual --api-key-file ${quoted(spaced)} --replace`;

  const held = (option) => H('start', repo, '--permission-mode', 'manual', ...option);
  const lease = 'refused: lease-held: S2 is the orchestrator: --replace closes it and starts another one';
  const kept = `${lease}. To keep its payer, add --api-key-file ${quoted(spaced)}\n`;
  assert.equal((await held([])).stderr, kept);
  assert.equal((await held(['--api-key-file', other])).stderr, kept);
  assert.equal((await held(['--api-key-file', spaced])).stderr, `${lease}\n`);

  const stuck = await H('resume', 'S2');
  assert.ok(stuck.stderr.startsWith('refused: not-interrupted: S2 is "active"'), stuck.stderr);
  assert.ok(stuck.stderr.endsWith(`the human ends it: ${again}\n`), stuck.stderr);
  const gone = await H('close', 'S2');
  assert.ok(gone.stderr.startsWith('refused: no-run: S2 runs no plan.'), gone.stderr);
  assert.ok(gone.stderr.endsWith(`if it no longer runs, jorch resume S2, or if that fails: ${again}\n`), gone.stderr);
  // A line feed in what a refusal quotes never makes a second line.
  assert.equal((await H('resume', 'S9\n9')).stderr, 'refused: unknown-session: there is no session S9 9\n');
  const { harness_id: id } = await project.session('S2');
  const byHand = await H('status', { CLAUDE_CODE_SESSION_ID: id });
  assert.ok(byHand.stderr.endsWith(`run from a terminal: jorch resume S2, or if that fails: ${again}\n`), byHand.stderr);

  await project.harness('S2').die();
  const line = `waits for you, S2: the orchestrator is gone: jorch resume S2, or if that fails: ${again}\n`;
  await until('the end of the orchestrator', async () => ok(await H('status')).stdout.includes(line));
  // Its hooks are those of a former version: what it asks is refused.
  const file = join(project.state, 'registry.db');
  execFileSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite');
    new DatabaseSync(process.argv[1]).exec("UPDATE session SET hooks = 1 WHERE address = 'S2'")`, file]);
  const { attempt } = await project.session('S2');
  const old = await project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(attempt) })('note', 'hello', '--file', project.text('x'));
  assert.ok(old.stderr.startsWith('refused: old-hooks: '), old.stderr);
  assert.ok(old.stderr.includes(`then runs: jorch resume S2, or if that fails: ${again}`), old.stderr);
});

test('a turn that a key pays and that fails is told with the key file', async (t) => {
  const project = await setUp(t);
  const { H, key } = project;
  const notices = async () => (await project.rows('notice')).filter(({ kind }) => kind === 'turn-failed')
    .map(({ recipient, object, handled }) => `${recipient} ${object} ${handled}`);
  const check = `, paid by the key of ${key}: check that it is valid, under its limit, and has purchased credit`;
  const shown = async () => ok(await H('status')).stdout;
  const line = (address, how) => `waits for you, ${address}: notice \\d+: a turn of ${address} ${how}${check}. Only the human can `
    + 'make it go on, in its window since ';

  // Without a key, nobody is told of a turn of the orchestrator.
  await atWork(project, 'S1');
  await project.O.failTurn('authentication_failed');
  assert.deepEqual(await notices(), []);

  ok(await project.replace(key));
  const O = project.harness('S2');
  await atWork(project, 'S2');
  await O.failTurn('authentication_failed');
  assert.match(await shown(), new RegExp(line('S2', 'ended on an error \\(authentication_failed\\)'), 'm'));
  await O.failTurn('authentication_failed');
  assert.deepEqual(await notices(), ['H S2 0']); // once
  await O.type('go on');
  assert.doesNotMatch(await shown(), /a turn of S2/); // over once a turn begins
  await O.interrupt(); // the human stops it: the key has nothing to do with that
  assert.deepEqual(await notices(), ['H S2 1']);

  // A talk, and the end of its session.
  ok(await H('talk', 'CHAT'));
  await atWork(project, 'S3');
  await project.harness('S3').interrupt();
  await project.harness('S3').type('go on');
  await project.harness('S3').failTurn('billing_error');
  assert.match(await shown(), new RegExp(line('S3', 'ended on an error \\(billing_error\\)'), 'm'));
  assert.deepEqual(await notices(), ['H S2 1', 'H S3 0']);
  ok(await H('abandon', 'S3'));
  assert.deepEqual(await notices(), ['H S2 1', 'H S3 1']);

  // A run: the orchestrator is told, as without a key.
  await O.type('go on');
  await project.gate(O, YES, 'go', 'p.md');
  ok(await O.jorch('launch', 'hello'));
  await atWork(project, 'S4');
  const S = project.harness('S4');
  await S.failTurn('billing_error');
  assert.deepEqual((await notices()).at(-1), 'S0 S4 0');
  assert.match(await shown(), new RegExp(line('S4', 'ended on an error \\(billing_error\\)'), 'm'));
  await S.type('go on');
  await shown();
  await S.interrupt();
  const texts = async () => (await project.rows('notice')).filter(({ kind }) => kind === 'turn-failed');
  const stopped = (await texts()).at(-1);
  assert.deepEqual([stopped.recipient, stopped.object, stopped.text.includes(key)], ['S0', 'S4', false]);
  // Its next turn fails before anything looks: an account without credit answers in less than a second.
  const count = (await texts()).length;
  await S.type('go on');
  await S.failTurn('billing_error');
  const all = await texts();
  assert.deepEqual([all.length, all.at(-2).handled, all.at(-1).handled, all.at(-1).text.includes(check)], [count + 1, 1, 0, true]);
  await S.type('go on');
  await S.endTurn([]);
  assert.equal((await texts()).at(-1).handled, 1); // a turn that ends well leaves nothing to say, seen or not

  // Its run is over once it is closed: reopened, it has the human in front of it.
  ok(await H('abandon', 'S4'));
  ok(await H('reopen', 'S4'));
  await atWork(project, 'S4');
  await S.failTurn('billing_error');
  assert.equal((await notices()).at(-1), 'H S4 0');
  // The turn of a session ends the notice of that session only.
  await O.failTurn('billing_error');
  await S.type('go on');
  assert.deepEqual((await notices()).slice(-2), ['H S4 1', 'H S2 0']);
});

test('the key is written nowhere: neither in the state folder nor in what the commands print', async (t) => {
  const project = await setUp(t);
  const { key, state } = project;
  const printed = [];
  const keep = async (running) => {
    const result = await running;
    printed.push(result.stdout, result.stderr);
    return ok(result);
  };
  const H = (...words) => keep(project.H(...words));
  await keep(project.replace(key));
  const O = project.harness('S2');
  await H('talk', 'CHAT');
  await project.gate(O, YES, 'go', 'p.md');
  await keep(O.jorch('launch', 'hello'));
  for (const address of ['S2', 'S3', 'S4']) {
    await atWork(project, address);
    await project.harness(address).failTurn('authentication_failed');
  }
  await project.harness('S3').type('go on');
  await project.kill('S3');
  await H('resume', 'S3');
  await H('status');
  await H('status', '--json');
  await H('export');

  // Nor in the environment of a harness, which every command of the agent inherits.
  const alive = project.fake.runs().filter(({ pid }) => existsSync(`/proc/${pid}/environ`));
  const environments = alive.map(({ pid }) => readFileSync(`/proc/${pid}/environ`, 'utf8'));
  assert.ok(new Set(alive.map(({ address }) => address)).isSupersetOf(new Set(['S2', 'S3', 'S4'])));
  assert.ok(environments.every((text) => text.includes('JORCH_SESSION=') && !text.includes(KEY)));

  const all = readdirSync(state, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  assert.ok(all.some((file) => file.endsWith('registry.db')) && all.length > 10, all.join('\n'));
  const holding = (word) => all.filter((file) => existsSync(file) && readFileSync(file).includes(word));
  assert.deepEqual(holding(KEY), []);
  assert.ok(!printed.join('').includes(KEY));
  // The search does find what is written: the path of the file.
  assert.ok(holding(key).some((file) => file.endsWith('registry.db') || file.endsWith('registry.db-wal')));
  assert.ok(holding(key).some((file) => file.endsWith('settings.json')));
  assert.ok(printed.join('').includes(key));
});
