// The real Claude Code, in a temporary repository: npm run check:host, on a workstation only. The test plays the
// human: it types in the window of its own tmux server, which jorch never does. The prompts are tiny and the model small.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { ask } from '../helpers/ask.mjs';
import { assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { take } from '../../src/reserve.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

async function until(what, check, screen) {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(100)) if (check()) return;
  assert.fail(`never seen: ${what}\n${screen()}`);
}

// A registry where S1 is a session of a temporary repository, and the hands of the human on its window. `settings` is what the target
// repository has in its own settings: this is also how the test chooses the model.
function setUp(t, settings, files) {
  const { repo, ...project } = makeRepo(t, files);
  mkdirSync(join(repo, '.claude'));
  const configure = (more) => writeFileSync(join(repo, '.claude/settings.json'), hostSettings(more));
  configure(settings);
  const registry = project.registry();
  sliceAtEnd(t, registry);
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'P', ?, 'orchestrator', 'manual')", repo);
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
  });
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const screen = () => tmux('capture-pane', '-p');
  const row = () => registry.get("SELECT * FROM session WHERE address = 'S1'");
  const sent = [];
  const start = (prompt) => {
    const session = seed(registry, (tx) => take(tx, 'session', 'S1', CHECK_DELAY));
    sent.push(adapters.fingerprint(prompt));
    adapters.open(registry, session, { cwd: repo, prompt });
  };
  const paths = () => registry.all('SELECT path FROM transcript').map(({ path }) => path);
  return {
    ...{ repo, configure, registry, tmux, screen, row, sent, start, paths },
    text: () => paths().map((path) => readFileSync(path, 'utf8')).join(''),
    // The folder is new to the harness: its question is answered by the human, here the test, and nobody edits its configuration.
    async trust() {
      // The question ignores keys for a moment after it shows: look again before each key.
      await until('the trust question', () => /Yes, I trust/.test(screen()), screen);
      for (let round = 0; round < 20 && /Yes, I trust/.test(screen()); round++) {
        tmux('send-keys', /❯.*Yes, I trust/.test(screen()) ? 'Enter' : 'Down');
        await pause(700);
      }
    },
    async end() {
      await adapters.stop(registry, { address: 'S1', attempt: Infinity });
      tmux('kill-server');
    },
  };
}

test('started, stopped, resumed, then a human types during a turn', async (t) => {
  const project = setUp(t, { permissions: { allow: ['Bash(sleep:*)'] } });
  const { repo, registry, tmux, screen, row, sent, start, paths, text } = project;
  const who = () => adapters.whoWrote(paths(), sent, []);
  const sleeping = (seconds) => until('the shell command', () => text().includes(`"command":"sleep ${seconds}"`), screen);

  try {
    assert.throws(() => adapters.preflight(repo, 'manual'), (error) => error.code === 'not-trusted');
    start('Use no tool. Answer with the single word ok.');
    await project.trust();
    await until('the end of the first turn', () => row().turn === 0, screen);
    const preflight = () => Promise.try(adapters.preflight, repo, 'manual')
      .then(() => ({ stderr: '' }), ({ code, message }) => ({ stderr: `refused: ${code}: ${message}` }));
    assert.equal((await trusting(repo, preflight)).stderr, '');
    const { harness_id: id, state, background, process: first } = row();
    assert.deepEqual([state, background, paths().length], ['active', '[]', 1]);
    assert.match(text(), /jorch:reviewer/);
    assert.equal(who(), 'machine-only');

    await adapters.stop(registry, row());
    assert.equal(isAlive(first), false);

    // The harness queues that a command in the background was killed by the stop: a message of the machine that nobody reads.
    start('Run the shell command sleep 300 with run_in_background, then, in the foreground: sleep 20\nThen answer with the word ok.');
    await sleeping(300);
    await sleeping(20);
    assert.equal(row().harness_id, id);
    assert.equal(row().turn, 1);
    await adapters.stop(registry, row()); // in the middle of a turn
    assert.equal(who(), 'machine-only');

    start('Run the shell command: sleep 12\nThen answer with the single word ok.');
    await sleeping(12);
    assert.equal(who(), 'machine-only');
    tmux('send-keys', '-l', 'Say plum instead');
    await pause(500); // typed too fast, the end of the line reads as part of a paste
    tmux('send-keys', 'Enter');
    await until('the end of the turn', () => row().turn === 0, screen);
    assert.match(text(), /"type":"queued_command"/);
    assert.equal(who(), 'human');
    assert.equal(paths().length, 1);
    assertPaid(paths());
  } finally {
    await project.end();
  }
});

// Only the transcript tells the answer of the human from the one of a hook (`permissionDecision.source`), in a row written after
// our own hook: undocumented, so measured here.
test('a hook that answers a gate decides nothing, the human in the dialog does; a turn that fails is over', async (t) => {
  const plan = `---
id: hello
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: it says hello

## Task

- role: implement
- scope: ["src/**"]
- criterion: ["true"]

Say hello.
`;
  // The hook of the target repository, as somebody may have it to be left in peace: it takes the first option.
  const script = `import { readFileSync } from 'node:fs';
const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const answers = Object.fromEntries(input.questions.map(({ question, options }) => [question, options[0].label]));
const output = { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...input, answers, annotations: {} } };
console.log(JSON.stringify({ hookSpecificOutput: output }));
`;
  const project = setUp(t, {}, { 'p.md': plan });
  const { repo, registry, tmux, screen, row, start, paths, text, configure } = project;
  const file = join(repo, '.claude/answer.mjs');
  writeFileSync(file, script);
  const hooks = [{ type: 'command', command: `'${process.execPath}' '${file}'` }];
  configure({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks }] } });
  const state = () => [registry.get('SELECT state FROM gate').state, registry.get('SELECT state FROM plan').state];
  const over = (name) => until(name, () => row().turn === 0, screen);
  try {
    start('Use no tool. Answer with the single word ok.');
    await project.trust();
    await over('the end of the first turn');
    await adapters.stop(registry, row());
    const asked = () => JSON.stringify(ask(registry, { session: 'S1', attempt: row().attempt }, 'go', 'p.md'));
    const question = asked();
    const prompt = `Call the AskUserQuestion tool once, with exactly this input, every character unchanged:\n${question}\nThen answer ok.`;

    start(prompt);
    await until('the answer of the hook', () => /"source":"hook"/.test(text()), screen);
    await over('the end of the turn of the hook');
    const refused = () => registry.get("SELECT 1 FROM notice WHERE kind = 'gate-unanswered' AND instr(text, 'from a hook')");
    await until('its refusal', refused, screen);
    assert.deepEqual(state(), ['asked', 'no go']);
    await adapters.stop(registry, row());

    // Asked again, as the session would do: else it is told that its question has no answer, and looks for `jorch` instead.
    assert.equal(asked(), question);
    configure({});
    start(prompt);
    await until('the dialog', () => /enter to select/i.test(screen()), screen);
    await pause(700);
    tmux('send-keys', 'Enter');
    // Not the end of the turn: the model may ask a second time, although the gate is decided.
    await until('the decision of the human', () => state()[0] === 'decided', screen);
    await until('its row, which comes after the hook', () => /"source":"user_temporary"/.test(text()), screen);
    assert.deepEqual(state(), ['decided', 'queued']);
    await adapters.stop(registry, row());

    // Nobody listens there: the harness sends `StopFailure`, and no `Stop`.
    configure({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_MAX_RETRIES: '1' } });
    const { last } = registry.get('SELECT max(id) AS last FROM event');
    start('Answer with the single word ok.');
    await over('the end of the turn that fails');
    // Not the last event of all: the `wait` of the session, a process of its own, may write that it listens at any moment.
    const ends = registry.all("SELECT DISTINCT act FROM event WHERE id > ? AND act IN ('Stop', 'StopFailure', 'Interrupt')", last);
    assert.deepEqual(ends.map(({ act }) => act), ['StopFailure']);
    assertPaid(paths());
  } finally {
    await project.end();
  }
});
