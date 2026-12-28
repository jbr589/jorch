// The real Claude Code, started as jorch starts it: does a session see the sheets and the typed agents of the plugin folder, and can
// it load the sheets with its Skill tool? npm run check:host, on a workstation only. One short turn of a small model.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { assertPaid, hostSettings } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { take } from '../../src/reserve.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const SHEETS = ['orchestrate', 'run', 'talk', 'frame'];
const AGENTS = ['edit', 'implement', 'reviewer', 'scout', 'test'];
// The words of the start prompts of src/launch.mjs, but for the last ones: here nobody follows a sheet.
const PROMPT = `${SHEETS.map((name) => `Load the session sheet jorch:${name} with the Skill tool.`).join('\n')}
This is a test of the loading alone: do nothing of what they say, use no other tool, then answer with the single word ok.`;

test('a session started by jorch sees the four sheets and the five typed agents, and loads the sheets', async (t) => {
  const { repo, registry: open } = makeRepo(t);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), hostSettings());
  const registry = open();
  sliceAtEnd(t, registry);
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const screen = () => tmux('capture-pane', '-p');
  const row = () => registry.get("SELECT * FROM session WHERE address = 'S1'");
  const rows = () => {
    const paths = registry.all('SELECT path FROM transcript').map(({ path }) => path);
    return paths.flatMap((path) => readFileSync(path, 'utf8').trim().split('\n')).map((line) => JSON.parse(line));
  };
  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(100)) if (check()) return;
    assert.fail(`never seen: ${what}\n${screen()}`);
  }

  try {
    const session = seed(registry, (tx) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
      tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual')", repo);
      return take(tx, 'session', 'S1', CHECK_DELAY);
    });
    adapters.open(registry, session, { cwd: repo, prompt: PROMPT });
    // The folder is new to the harness: its question is answered by the human, here the test.
    await until('the trust question', () => /Yes, I trust/.test(screen()));
    for (let round = 0; round < 20 && /Yes, I trust/.test(screen()); round++) {
      tmux('send-keys', /❯.*Yes, I trust/.test(screen()) ? 'Enter' : 'Down');
      await pause(700); // the question ignores keys for a moment after it shows
    }
    await until('the end of the turn', () => row().turn === 0);
    const listed = (type) => JSON.stringify(rows().filter((one) => one.attachment?.type === type));
    const missing = [
      ...AGENTS.filter((name) => !listed('agent_listing_delta').includes(`"jorch:${name}"`)),
      ...SHEETS.filter((name) => !listed('skill_listing').includes(`jorch:${name}: `)),
    ];
    assert.deepEqual(missing, [], 'not offered to the session');
    // Loaded: the text itself is in the conversation, not only the name that the prompt gives.
    const said = JSON.stringify(rows().filter(({ type }) => type === 'user'));
    for (const name of SHEETS) assert.ok(said.includes(`# Session sheet: ${name}\\n`), `${name} is not loaded\n${screen()}`);
    // The text of a sheet enters the conversation as a row of the user: were it read as unknown, no run could be closed by O.
    const paths = registry.all('SELECT path FROM transcript').map(({ path }) => path);
    assert.equal(adapters.whoWrote(paths, [adapters.fingerprint(PROMPT)], []), 'machine-only');
    assertPaid(paths);
  } finally {
    await adapters.stop(registry, { address: 'S1', attempt: Infinity });
    tmux('kill-server');
  }
});
