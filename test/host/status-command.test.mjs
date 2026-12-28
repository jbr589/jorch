// `/jorch:status`, in the real Claude Code, started by jorch: npm run check:host, on a workstation only. Nothing is spent: its requests
// go to an address where nobody listens, and the command answers without any.
import { CLI, makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_MAX_RETRIES: '1' };

test('/jorch:status shows the text of jorch eta in a session, and begins no turn', async (t) => {
  const files = { '.claude/settings.json': hostSettings({ env }) };
  const { root, repo, git, jorch, registry: open } = makeRepo(t, files);
  git('merge', '-q', '--ff-only', 'dev'); // the trust is asked in the main checkout, which reads its own settings
  const registry = open();
  sliceAtEnd(t, registry);
  // The module runs `jorch`: the one of this checkout, not the installed one.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  symlinkSync(CLI, join(bin, 'jorch'));
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const shown = () => tmux('capture-pane', '-p', '-J', '-S', '-200');
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${shown()}`) ?? { stderr, stdout };
  async function until(what, check) {
    for (const end = Date.now() + 90_000; !check(); await pause(200)) {
      assert.ok(Date.now() < end, `never seen: ${what}\n${shown()}`);
      await answerTrust(`jorch-${registry.id}`); // the worktree may be new to the harness
    }
  }
  const events = (act) => registry.all('SELECT id FROM event WHERE act = ? AND object = ?', act, 'S2').length;

  try {
    // A talk started by the human needs an orchestrator that was once started: its payer and its permission mode.
    seed(registry, (tx) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
      tx.run(`INSERT INTO session (address, name, repo, type, state, permission_mode)
        VALUES ('S1', 'MAIN', ?, 'orchestrator', 'closed', 'manual')`, repo);
      tx.run("INSERT INTO lease (session, state) VALUES ('S1', 'closed')");
    });
    await acceptTrust(repo);
    ok(await trusting(repo, () => jorch(['talk', 'CHAT'], { env: { PATH: `${bin}:${process.env.PATH}` } })));
    await until('the end of the first turn', () => events('StopFailure') === 1);
    const turns = () => [events('UserPromptSubmit'), events('Stop'), events('StopFailure')];
    const before = turns();

    tmux('send-keys', '-l', '/jorch:status');
    await pause(1000); // the list of commands shows first
    tmux('send-keys', 'Enter');
    await until('the text of jorch eta', () => /sessions at work, at \d\d:\d\d/.test(shown()));
    assert.match(shown(), /S2 talk CHAT/);
    await pause(3000); // a turn would have begun
    assert.deepEqual(turns(), before);
    // Nor is it a word of the human in the conversation, which holds what was shown.
    const [{ path }] = registry.all("SELECT path FROM transcript WHERE session = 'S2'");
    const sent = registry.all("SELECT fingerprint FROM sent_prompt WHERE session = 'S2'").map(({ fingerprint }) => fingerprint);
    assert.match(readFileSync(path, 'utf8'), /"subtype":"local_command"[^\n]*sessions at work/);
    assert.equal(adapters.whoWrote([path], sent, []), 'machine-only');
  } finally {
    await adapters.stop(registry, { address: 'S2', attempt: Infinity });
    tmux('kill-server');
  }
});
