// The two host files of the push towards real forges, without HOST_CHECK_REMOTES, run as they are: every command that would send
// something or open a session is a false one, first and alone in PATH.
import { run, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('without HOST_CHECK_REMOTES each file is skipped with one line that says why, with a key or without: nothing is called', async (t) => {
  const root = tempDir(t);
  const [bin, home, key, calls] = ['bin', 'home', 'key', 'calls'].map((name) => join(root, name));
  mkdirSync(bin);
  mkdirSync(home);
  writeFileSync(key, 'a-false-key\n');
  for (const name of ['git', 'ssh', 'gh', 'glab', 'claude', 'tmux', 'systemd-run', 'systemctl']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\nexit 1\n`, { mode: 0o700 });
  }
  for (const file of ['push-forges', 'push-session']) {
    for (const more of [{}, { HOST_CHECK_KEY_FILE: key }]) {
      const path = fileURLToPath(new URL(`./host/${file}.test.mjs`, import.meta.url));
      const env = { PATH: bin, HOME: home, ...more };
      const { code, stdout } = await run(process.execPath, ['--test', '--test-reporter=tap', path], { env });
      assert.equal(code, 0, stdout);
      const skipped = stdout.split('\n').filter((line) => line.includes('# SKIP'));
      assert.equal(skipped.length, 1, stdout);
      assert.match(skipped[0], /# SKIP HOST_CHECK_REMOTES does not name a private throwaway project on a forge \(.+\): nothing is sent$/);
      assert.match(stdout, /^# tests 1$/m);
    }
  }
  assert.deepEqual([existsSync(calls) ? readFileSync(calls, 'utf8') : '', readdirSync(home)], ['', []]);
});
