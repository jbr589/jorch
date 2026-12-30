// What the host checks share: an API key pays for their sessions, never the subscription of whoever runs them. The variable
// gives the path of its file; the key itself is read by the harness alone. Without it, this import fails before any session.
// The import also gives the test file a home of its own.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv } from '../../src/config.mjs';
import { isTrusted } from '../../src/harness/claude-code.mjs';
import { costOfHome } from './host-cost.mjs';
import { MACHINE_TMP } from './repo.mjs';

const NAME = 'HOST_CHECK_KEY_FILE'; // not JORCH_: repo.mjs erases those
const FILE = process.env[NAME] ?? '';
try {
  accessSync(FILE, constants.R_OK);
  assert.ok(FILE.startsWith('/') && statSync(FILE).size > 0);
} catch {
  throw new Error(`${NAME} must give the absolute path of a readable file that holds an API key: it pays for the host checks`);
}

export const KEY_FILE = FILE; // for the check of `--api-key-file`, which gives the path to jorch and reads nothing

// A home of its own for the test file, which `node --test` runs in a process of its own: every harness, started by jorch or by
// hand, writes its conversations and its trust there, and nothing of the real home is in it. The two settings keep the harness from
// installing itself and the catalogue of plugins there; `cleanEnv` would drop them from the environment, so they are in this file.
// It is beside the temporary folder of the test file, which is removed before the cost is read.
const home = mkdtempSync(join(MACHINE_TMP, 'jorch-home-'));
mkdirSync(join(home, '.claude'));
writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }));
const quiet = { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1' };
writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ env: quiet }));
process.env.HOME = home;

// What its sessions have cost is said first. Removed when every test of the file has passed, else kept and named. The listener is told 0
// when only a file-level `after()` has thrown, and is not called when the file throws at its top level after a first `test()`.
process.on('exit', (code) => {
  try {
    console.log(costOfHome(home).text);
  } catch (error) {
    console.log(`the cost of this file cannot be read: ${error.message}`);
  }
  if (code) return console.log(`the home of this test file is kept: ${home}`);
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {} // a harness that ends may still write there, and a green file must stay green
});

// The settings of the temporary repository. A worktree has them only when they are committed. The variable of the harness for a
// key would do nothing: jorch gives its sessions a clean environment, and a dialog would ask about it. What whoever runs the checks
// has written for their own sessions is no part of them: neither their instructions, nor their language. A prompt suggestion is a call
// of the model that no conversation holds, so its cost would not be seen.
export const hostSettings = (more = {}) => JSON.stringify({
  model: 'haiku', apiKeyHelper: `cat '${FILE.replaceAll("'", "'\\''")}'`, remoteControlAtStartup: false,
  promptSuggestionEnabled: false,
  claudeMdExcludes: ['**/.claude/CLAUDE.md', '**/.claude/rules/**'], language: 'english', ...more,
});

// Who has paid, by the conversations: `token` is the helper, `login` the subscription. Not documented, so seen at each check.
export function assertPaid(paths) {
  const rows = paths.flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const payers = new Set(rows.filter(({ type }) => type === 'api-request-route').map(({ credential }) => credential));
  assert.deepEqual([...payers], ['token'], 'the key alone pays for a host check');
}

const tmux = (server, ...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;

// The human answers the trust question, in every window of a tmux server that shows it.
export async function answerTrust(server) {
  for (const window of tmux(server, 'list-windows', '-a', '-F', '#{window_id}').split('\n').filter(Boolean)) {
    const shown = tmux(server, 'capture-pane', '-p', '-t', window);
    if (!/Yes, I trust/.test(shown)) continue;
    tmux(server, 'send-keys', '-t', window, /❯.*Yes, I trust/.test(shown) ? 'Enter' : 'Down');
    await pause(700); // the question ignores keys for a moment after it shows
  }
}

// What the refusal `not-trusted` asks of the human: the harness run once in `repo`, by hand, and its question accepted. No model call.
// A tmux server of its own each time: a window asked of one that is ending is lost, and nobody is told.
let accepted = 0;
export async function acceptTrust(repo, ...options) {
  const server = `jorch-trust-${process.pid}-${++accepted}`;
  tmux(server, '-f', '/dev/null', 'new-session', '-d', '-c', repo, '--', 'claude', ...options);
  try {
    for (const end = Date.now() + 60_000; !isTrusted(repo); await pause(200)) {
      assert.ok(Date.now() < end, `never trusted: ${repo}\n${tmux(server, 'capture-pane', '-p')}`);
      await answerTrust(server);
    }
  } finally {
    tmux(server, 'kill-server');
  }
}

// The result of `act()`, a command of jorch or its preflight, in a repository that the human has trusted. The sessions of one test
// file write the trust in one file, and one may erase what another has just written: when it is no longer there, and only then,
// the human accepts again and gives the same command again. A refusal while it is there is a defect, and is returned. An erasure
// after that look, before the harness makes its own, is not seen here. `options`: of the harness, when it is asked.
export async function trusting(repo, act, ...options) {
  for (let erased = 0; ; erased++) {
    const done = await act();
    if (erased === 5 || !/^refused: not-trusted: /.test(done.stderr) || isTrusted(repo)) return done;
    console.log(`the trust of ${repo} was erased by another session: accepted again`);
    await acceptTrust(repo, ...options);
  }
}
