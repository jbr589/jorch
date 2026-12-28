// Where the conversations of a host test go: the real Claude Code, started as jorch starts it, writes them under the temporary home
// of its file, and none in the real one. npm run check:host, on a workstation only. Nothing is spent: its requests go to an address
// where nobody listens, and its turn ends on that error.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { answerTrust, hostSettings } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { take } from '../../src/reserve.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

// The folders that the harness has made under `home` for the conversations of a folder named `name`: each is named after a path.
function conversations(home, name) {
  const projects = join(home, '.claude', 'projects');
  return existsSync(projects) ? readdirSync(projects).filter((folder) => folder.includes(name)) : [];
}

test('the conversation of a session started by jorch is under the temporary home, and nothing of it in the real one', async (t) => {
  const { root, repo, registry: open } = makeRepo(t);
  mkdirSync(join(repo, '.claude'));
  const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_MAX_RETRIES: '1' };
  writeFileSync(join(repo, '.claude/settings.json'), hostSettings({ env }));
  const registry = open();
  sliceAtEnd(t, registry);
  const server = `jorch-${registry.id}`;
  const screen = () => spawnSync('tmux', ['-L', server, 'capture-pane', '-p'], { encoding: 'utf8' }).stdout;
  const failed = () => registry.get("SELECT 1 FROM event WHERE act = 'StopFailure'");

  try {
    const session = seed(registry, (tx) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
      tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual')", repo);
      return take(tx, 'session', 'S1', CHECK_DELAY);
    });
    adapters.open(registry, session, { cwd: repo, prompt: 'Answer with the single word ok.' });
    for (const end = Date.now() + 90_000; !failed(); await pause(200)) {
      assert.ok(Date.now() < end, `the turn never failed\n${screen()}`);
      await answerTrust(server); // the folder is new to the harness: the human answers, here the test
    }

    const [{ path }, ...others] = registry.all('SELECT path FROM transcript');
    assert.deepEqual(others, []);
    assert.ok(path.startsWith(join(homedir(), '.claude', 'projects', '/')), `the conversation is at ${path}`);
    assert.ok(existsSync(path), `no conversation at ${path}`);
    // `homedir()` follows HOME, `userInfo()` does not: the second is the real home, which is only read.
    assert.notEqual(homedir(), userInfo().homedir);
    assert.equal(conversations(homedir(), basename(root)).length, 1); // so the name does find the folder of this test
    assert.deepEqual(conversations(userInfo().homedir, basename(root)), []);
  } finally {
    await adapters.stop(registry, { address: 'S1', attempt: Infinity });
    spawnSync('tmux', ['-L', server, 'kill-server']);
  }
});
