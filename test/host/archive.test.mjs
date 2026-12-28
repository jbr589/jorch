// The mark of an archived conversation, on the real Claude Code, started by jorch: npm run check:host, on a workstation only.
// Nothing is spent: its requests go to an address where nobody listens, and each turn ends on that error.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_MAX_RETRIES: '1' };

test('an abandoned talk is marked as archived, and the harness itself takes the mark off once reopened', async (t) => {
  const files = { '.claude/settings.json': hostSettings({ env }) };
  const { repo, git, jorch, registry: open } = makeRepo(t, files);
  git('merge', '-q', '--ff-only', 'dev'); // the trust is asked in the main checkout, which reads its own settings
  const registry = open();
  sliceAtEnd(t, registry);
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${tmux('capture-pane', '-p')}`) ?? { stderr, stdout };
  async function until(what, check) {
    for (const end = Date.now() + 90_000; !check(); await pause(200)) {
      assert.ok(Date.now() < end, `never seen: ${what}\n${tmux('capture-pane', '-p')}`);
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
    ok(await trusting(repo, () => jorch(['talk', 'CHAT'])));
    await until('the end of the first turn', () => events('StopFailure') === 1);

    const [{ path }, ...others] = registry.all("SELECT path FROM transcript WHERE session = 'S2'");
    assert.deepEqual(others, []);
    const file = join(path.replace(/\.jsonl$/, ''), 'archived.json');
    const mark = () => JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(existsSync(file), false);
    assert.doesNotMatch(ok(await jorch(['abandon', 'S2'])).stderr, /warning/);
    assert.partialDeepStrictEqual(mark(), { archived: true, by: 'sdk' });

    ok(await trusting(repo, () => jorch(['reopen', 'S2'])));
    await until('the mark taken off by the harness', () => mark().archived === false);
    assert.notEqual(mark().by, 'sdk', 'not written by jorch');
    await until('the end of the second turn', () => events('StopFailure') === 2);
    assert.equal(registry.all("SELECT path FROM transcript WHERE session = 'S2'").length, 1);
  } finally {
    await adapters.stop(registry, { address: 'S2', attempt: Infinity });
    tmux('kill-server');
  }
});
