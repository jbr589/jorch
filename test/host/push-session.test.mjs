// A push outlives the real session whose `wait` has started it, on a workstation only: `node --test test/host/push-session.test.mjs`.
// It opens one session of the real Claude Code, paid by the key of HOST_CHECK_KEY_FILE, with the smallest model. HOST_CHECK_REMOTES
// names a private throwaway project on a forge, `gitlab=<ssh address>,github=<ssh address>`; one of the two may be missing. One
// remote only is used, the one of GitLab if it is there. Without the variable, nothing is sent and no session is opened.
import { REMOTES, SKIP, forgeRepo, pushGroups, within } from '../helpers/forges.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { take } from '../../src/reserve.mjs';
import { ok } from '../helpers/e2e.mjs';
import { seed } from '../helpers/repo.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const PROMPT = 'Use no tool. Answer with the single word ok.';

// Each process of a push that the `wait` of a session has started: what it was called with, and its group.
const pushes = (state) => readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
  try {
    const words = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const env = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
    if (!words.includes('--due') || !env.includes(`JORCH_STATE_DIR=${state}`)) return [];
    return [{ apart: words.includes('--apart'), group: readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim() }];
  } catch {
    return []; // gone meanwhile, or of somebody else
  }
});

if (SKIP) test('a push that outlives its session', { skip: SKIP }, () => {});
else {
  // Not static: this import throws without a key, and gives the file a home of its own.
  const { answerTrust, assertPaid, hostSettings } = await import('../helpers/host.mjs');
  const remote = REMOTES.find(({ forge }) => forge === 'gitlab') ?? REMOTES[0];

  test(`a push that the wait of a real session has started ends on ${remote.forge} after that session is closed`, async (t) => {
    const made = forgeRepo(t, remote, 'none'); // whether the project is private is seen by push-forges.test.mjs
    sliceAtEnd(t, made.registry);
    const { root, repo, state, trunk, registry, file, git, jorch } = made;
    const server = `jorch-${registry.id}`;
    const row = () => registry.get("SELECT * FROM session WHERE address = 'S2'");
    const paths = () => registry.all("SELECT path FROM transcript WHERE session = 'S2'").map(({ path }) => path).filter(existsSync);
    const answers = () => paths().flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean))
      .map((line) => JSON.parse(line)).filter((one) => one.type === 'assistant');
    const screen = () => spawnSync('tmux', ['-L', server, 'capture-pane', '-p'], { encoding: 'utf8' }).stdout;
    try {
      mkdirSync(join(repo, '.claude'));
      writeFileSync(join(repo, '.claude/settings.json'), hostSettings({ permissions: { deny: ['Bash'] } }));
      assert.ok(made.ls().main, 'a project without any branch would keep ours, as its main one');

      // The first push, by the test as the human. The next one is slow: the closure comes in its middle.
      const [hooks, slow, reached] = ['hooks', 'slow', 'reached'].map((name) => join(root, name));
      mkdirSync(hooks);
      writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\nif [ -e '${slow}' ]; then touch '${reached}'; sleep 45; fi\n`, { mode: 0o700 });
      git('config', 'core.hooksPath', hooks);
      const before = made.merge();
      assert.deepEqual(made.committed(), ['.gitleaks.toml', 'jorch.json', 'work-1.txt'], 'a file of the session would leave');
      ok(await jorch(['push', 'repo', '--first']));
      assert.equal(made.ls().branches.get(trunk), before);
      writeFileSync(slow, '');

      const session = seed(registry, (tx) => {
        tx.run(`INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S2', 'CHAT', ?, 'talk', 'manual')`, repo);
        tx.run("INSERT INTO sent_prompt (session, fingerprint) VALUES ('S2', ?)", adapters.fingerprint(PROMPT));
        return take(tx, 'session', 'S2', CHECK_DELAY);
      });
      adapters.open(registry, session, { cwd: repo, prompt: PROMPT });
      await within(120, `the first turn over and a wait armed\n${screen()}`, async () => {
        await answerTrust(server);
        const { turn, listener } = row();
        return turn === 0 && answers().length > 0 && listener !== null && isAlive(listener);
      });
      assert.deepEqual(pushGroups(registry), [], 'no push before there is something to send');

      const merge = made.merge();
      assert.deepEqual(made.committed(), ['.gitleaks.toml', 'jorch.json', 'work-1.txt', 'work-2.txt']);
      await within(90, 'the push that the wait of the session starts', () => existsSync(reached));
      const started = pushes(state);
      const outer = started.find(({ apart }) => !apart);
      assert.match(outer?.group ?? '', new RegExp(`/jorch-${registry.id}-S2-1\\.scope$`), 'not started from the session');
      assert.match(started.find(({ apart }) => apart)?.group ?? '', new RegExp(`/jorch-${registry.id}-push-repo-\\d+\\.scope$`));

      // The session is over, and the human closes it.
      await within(60, 'the end of its turn and of what it runs', () => row().turn === 0 && row().background === '[]');
      const { process: harness } = row();
      seed(registry, (tx) => {
        tx.run(`INSERT INTO report (session, version, verdict, fields, detail, precheck, acknowledged)
          VALUES ('S2', 1, 'done', '{}', '', 'OK', 1)`);
        tx.run("UPDATE session SET state = 'reported' WHERE address = 'S2'");
      });
      const conversations = paths();
      assert.match(ok(await jorch(['close', 'S2'])).stdout, /^S2 is closed/);
      assert.equal(row().state, 'closed');
      assert.equal(isAlive(harness), false, 'the harness lives after the closure');

      // The push was still under way when the session was gone.
      assert.deepEqual([...new Set(pushes(state).map(({ apart }) => apart))], [true], 'what the session held is gone, the push is not');
      assert.equal(pushGroups(registry).length, 1);
      assert.ok(file.read().began, 'the push was over before the closure');
      assert.equal(made.ls().branches.get(trunk), before, 'the push was over before the closure');

      await within(600, 'the end of the push', () => !file.read().began);
      assert.equal(made.ls().branches.get(trunk), merge);
      assert.equal(file.read().commit, merge);
      assertPaid(conversations);
      console.log(`model answers: ${conversations.flatMap((path) => readFileSync(path, 'utf8').split('\n'))
        .filter((line) => line.includes('"type":"assistant"')).length}`);
    } finally {
      await adapters.stop(registry, { address: 'S2', attempt: Infinity });
      spawnSync('tmux', ['-L', server, 'kill-server']);
      made.remove();
    }
  });
}
