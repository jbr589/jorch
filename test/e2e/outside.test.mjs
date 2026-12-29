// A conversation of Claude Code that jorch has not started: it reads, records an idea and brings the orchestrator back, and
// nothing else. The harness names it by CLAUDE_CODE_SESSION_ID.
import { run, tempDir } from '../helpers/repo.mjs';
import { ok, planText, refused, startProject, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BY_HAND = { CLAUDE_CODE_SESSION_ID: 'opened-by-hand' };
const SAID = /CLAUDE_CODE_SESSION_ID names a conversation of Claude Code that jorch has not started: the human types this in a terminal, outside Claude Code/;
const WAY = /From here, jorch resume without an address brings the orchestrator back/;

// What such a conversation may run. `{file}` is a brief.
const OPEN = [
  ['status'], ['status', '--json'], ['read', 'S1'], ['show', 'S1'], ['export'], ['version'], ['eta'], ['cost'], ['lessons'],
  ['leftovers'], ['gate', 'list'], ['repo', 'list'], ['request', '--list'], ['brief', '--file', '{file}', '--check'],
  ['idea', '--list'], ['resume'], ['resume', 'S0'], ['delegate', '--file', '{file}'], ['hook'],
];
// What it may not, in words that each command takes: every command that is not above, and the forms that act of the others.
const REFUSED = [
  ['abandon', 'S1'], ['ack', '1'], ['answer', '1', '--file', '{file}'], ['close', 'S1'],
  ['decide', '--about', 'hello', '--subject', 'x', '--words', 'y'], ['frame', 'NAME', 'a need'], ['handover', '--note', '{file}'],
  ['instruct', '--lift', '1'], ['integrate', '--review', '{file}'], ['launch', 'hello'], ['note', 'hello', '--file', '{file}'],
  ['push'], ['push', 'repo'], ['push', 'repo', '--first'], ['push', 'repo', '--due'], ['reopen', 'S1'], ['report', '{file}'],
  ['start', '.', '--permission-mode', 'manual', '--replace'], ['takeover'], ['talk', 'CHAT'], ['task', 'start'],
  ['update', 'HEAD'], ['usage', '--take', '[]'], ['wait'], ['trial', '--file', '{file}'], ['try'], ['try', 'S1'],
  ['gate', 'ask', 'go', 'p.md'], ['gate', 'withdraw', 'hello'], ['gate', 'yes', 'G1', '--words', 'yes'],
  ['gate', 'keep', 'G1', '--words', 'no'], ['repo', 'add', '.'], ['repo', 'move', 'repo', '/nowhere'],
  ['request', 'JORCH', 'question', '--file', '{file}'], ['request', '--withdraw', '1'], ['request', '--lapse', '1', 'why'],
  ['brief', '--file', '{file}'], ['idea', '--drop', 'an-idea'],
];

const filled = (project, words) => words.map((word) => (word === '{file}' ? project.text(planText('tidy')) : word));
// The first hook of S1 writes its own rows: what is compared comes after them.
const heard = (project) => until('the turn of S1', async () => (await project.session('S1')).turn === 1);
const kept = async (project) => (await project.rows()).filter(({ table }) => table !== 'event'); // where a refusal is recorded

test('every command is open to a conversation or refused there, and a command added to the folder must be put in one list', () => {
  const folder = readdirSync(join(ROOT, 'src/commands')).map((name) => name.replace(/\.mjs$/, '')).sort();
  const named = new Set([...OPEN, ...REFUSED].map(([verb]) => verb));
  assert.deepEqual([...named].sort(), folder);
});

test('a command that is not open is refused to a conversation that jorch has not started, before it does anything', async (t) => {
  const project = await startProject(t);
  const { H, git } = project;
  await heard(project);
  const trunk = () => git('rev-parse', 'dev');
  const before = [await kept(project), trunk()];
  for (const words of REFUSED) {
    const done = await H(...filled(project, words), BY_HAND);
    refused(done, 'human-only', SAID);
    assert.equal(WAY.test(done.stderr), false, words.join(' '));
    assert.equal(done.stdout, '', words.join(' '));
  }
  assert.deepEqual([await kept(project), trunk()], before);
});

test('what is open to such a conversation does there what it does in a terminal', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  ok(await H('idea', 'typed in a terminal'));
  const names = [];
  for (const words of OPEN) {
    const given = filled(project, words);
    const [there, here] = [await H(...given), await H(...given, BY_HAND)];
    assert.deepEqual([here.code, here.stderr], [there.code, there.stderr], words.join(' '));
    assert.ok([0, 3].includes(here.code), `${words.join(' ')}: ${here.stderr}`);
    if (here.code === 0) names.push(words.join(' '));
  }
  // The brief and the delegation have no setting here: they may be refused, for a reason of their own.
  assert.deepEqual(OPEN.map((words) => words.join(' ')).filter((words) => !names.includes(words) && !/^(brief|delegate) /.test(words)), []);
  ok(await H('idea', 'said from a tablet', BY_HAND));
  const listed = ok(await H('idea', '--list', BY_HAND)).stdout;
  assert.match(listed, /said-from-a-tablet/);
  ok(await H('idea', '--show', 'said-from-a-tablet', BY_HAND));
});

test('a command that the list does not know, one added later, is refused there', async (t) => {
  const copy = tempDir(t);
  for (const part of ['src', 'package.json']) cpSync(join(ROOT, part), join(copy, part), { recursive: true });
  writeFileSync(join(copy, 'src/commands/later.mjs'), "export const run = ([word]) => `later ${word}`;\n");
  const later = (env) => run(process.execPath, [join(copy, 'src/cli.mjs'), 'later', 'on'], { env: { JORCH_STATE_DIR: join(copy, 'state'), ...env } });
  refused(await later(BY_HAND), 'human-only', SAID);
  // Neither an empty variable, which names no conversation, nor a session of jorch, whatever its conversation.
  for (const env of [{}, { CLAUDE_CODE_SESSION_ID: '' }]) assert.equal(ok(await later(env)).stdout, 'later on\n');
});

test('from such a conversation, resume without an address brings the orchestrator back, and no address but S0 is taken', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  const starts = () => project.startedIn('S1').length;
  const gone = async () => {
    await heard(project);
    await O.die();
    await until('the end of S1', () => !project.left('S1').groups);
  };
  await gone();
  assert.match(ok(await H('status', BY_HAND)).stdout, /the orchestrator is gone: jorch resume S1,/);
  const before = await kept(project);
  for (const address of ['S1', 'S2']) refused(await H('resume', address, BY_HAND), 'human-only', WAY);
  assert.deepEqual(await kept(project), before);
  for (const [count, words] of [['resume'], ['resume', 'S0']].entries()) {
    if (count) await gone();
    ok(await H(...words, BY_HAND));
    await until('the orchestrator', () => starts() === count + 2);
  }
});

test('a session of jorch acts whatever conversation it names, and one resumed by hand is still told so', async (t) => {
  const project = await startProject(t);
  const { H } = project;
  // Before the first hook of a conversation, the registry does not know it.
  const own = project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', CLAUDE_CODE_SESSION_ID: 'not-known-yet' });
  ok(await own('usage', '--take', '[]')); // the hook that reads the quota, for the status line
  ok(await own('gate', 'ask', 'go', 'p.md'));
  ok(await own('request', '--list'));
  const known = { CLAUDE_CODE_SESSION_ID: (await project.session('S1')).harness_id };
  for (const words of [['resume'], ['idea', 'a need'], ['talk', 'CHAT']]) refused(await H(...words, known), 'resumed-by-hand');
});

test('before the first start, a refusal makes no registry', async (t) => {
  const root = tempDir(t);
  const [state, repo] = [join(root, 'state'), join(root, 'repo')];
  mkdirSync(repo);
  const jorch = (args, env = BY_HAND) =>
    run(process.execPath, [join(ROOT, 'src/cli.mjs'), ...args], { cwd: repo, env: { JORCH_STATE_DIR: state, ...env } });
  const file = join(root, 'brief.md');
  writeFileSync(file, planText('tidy'));
  for (const words of REFUSED) {
    refused(await jorch(words.map((word) => (word === '{file}' ? file : word))), 'human-only', SAID);
    assert.equal(existsSync(state), false, words.join(' '));
  }
  refused(await jorch(['resume', 'S1']), 'human-only', WAY);
  assert.equal(existsSync(state), false);
  assert.equal(ok(await jorch(['status'])).stdout, ok(await jorch(['status'], {})).stdout);
});
