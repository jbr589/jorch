// `/jorch:status`: the hooks module of the plugin, called with a false engine, the files that declare it, and what `jorch eta` run by
// a session leaves alone. In the real harness: test/host/status-command.test.mjs.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { register } from '../.claude/hooks/register.js';
import { HOOKS } from '../src/config.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

const APPROVED = await approveAll();
const plugin = (path) => new URL(`../.claude/${path}`, import.meta.url);
const read = (path) => readFileSync(plugin(path), 'utf8');

// What the module answers when the command runs `run`, and all that it has asked of the engine.
async function answer(run) {
  const [hooks, ran] = [[], []];
  register((event, matcher, hook) => hooks.push(hook ? { event, matcher, hook } : { event, hook: matcher }));
  assert.deepEqual(hooks.map(({ event, matcher }) => [event, matcher]),
    [['session.measure', undefined], ['command.run', { command: 'jorch:status' }]]);
  const $ = { process: { run: async (...args) => (ran.push(args), run()) } };
  const next = () => assert.fail('next was called: it costs a turn');
  const result = await hooks[1].hook($, { name: 'jorch:status', args: '' }, next);
  assert.deepEqual(ran, [[['jorch', 'eta']]]);
  return result;
}
const shown = (text) => ({ text, isTextDisplayOnly: true });
const ended = (exitCode, stdout = '', stderr = '') => () => ({ exitCode, stdout, stderr });

test('the command shows the text of jorch eta unchanged, to the human alone', async () => {
  const text = 'sessions at work, at 14:25\n\n| Session  |\n| -------- |\n| S2  run  |';
  assert.deepEqual(await answer(ended(0, `${text}\n`, 'warning: heavy.busy says nothing\n')), shown(text));
});

test('a failure shows its error output, on any exit code but 0, and never an empty text', async () => {
  for (const code of [1, 2, 3, 127]) {
    assert.deepEqual(await answer(ended(code, 'half a text\n', `refused: no-registry: ${code}\n`)), shown(`refused: no-registry: ${code}`));
  }
  assert.deepEqual(await answer(ended(1, 'only this\n')), shown('only this'));
  assert.deepEqual(await answer(ended(1)), shown('jorch eta ended with exit code 1, and said nothing'));
});

test('a command that cannot be started, or runs past its timeout, is said with its message', async () => {
  for (const message of ['spawn jorch ENOENT', 'timed out after 30000 ms']) {
    const throws = () => { throw new Error(message); };
    assert.deepEqual(await answer(throws), shown(`jorch eta gave no answer: ${message}`));
  }
});

test('the plugin declares the module and its command, which is no command of this repository', () => {
  assert.deepEqual(JSON.parse(read('hooks/hooks.json')), { modules: ['./register.js'] });
  assert.deepEqual(JSON.parse(read('.claude-plugin/plugin.json')).commands, ['./commands/', './plugin-commands/']);
  const [, header, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(read('plugin-commands/status.md'));
  assert.match(header, /^description: ".+"\ndisable-model-invocation: true$/);
  assert.equal(body, 'Run `jorch eta` and give its output unchanged. Add nothing.\n');
  assert.equal(existsSync(plugin('commands/status.md')), false, '/status must stay the one of Claude Code here');
});

test('jorch eta run by a session leaves its waiting notice to be given, and writes nothing', async (t) => {
  const made = makeRepo(t);
  const registry = made.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
    tx.run("INSERT INTO session (address, name, repo, type, state, attempt, hooks) VALUES ('S1', 'X', ?, 'talk', 'active', 1, ?)",
      made.repo, HOOKS);
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S1', 'answer', 'Q1', 'the answer')");
  });
  const before = registry.dump();
  const env = { ...APPROVED, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const eta = await made.jorch(['eta'], { env });
  assert.deepEqual([eta.code, eta.stderr], [0, '']);
  assert.deepEqual(registry.dump(), before);
  // Any other command gives it: the notice was there to be given.
  assert.match((await made.jorch(['status'], { env })).stderr, /^notice 1: answer Q1\nthe answer\n/);
});
