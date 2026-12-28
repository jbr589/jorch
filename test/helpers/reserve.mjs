// What the tests of the reservations share: a run reserved by this process, and a process of its own that stops or dies at a given point.
import { killAtEnd } from './cleanup.mjs';
import { run, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { START_DELAY, VERSION } from '../../src/config.mjs';
import { newAddress } from '../../src/registry.mjs';
import { take } from '../../src/reserve.mjs';

export const refused = (code) => (error) => error.code === code;
const src = new URL('../../src/', import.meta.url).href;

// A run as a launch reserves it, by this process: plan P, session S1, attempt 1.
export function reserve(registry, delay = START_DELAY) {
  return seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r')");
    tx.run("INSERT INTO plan (id, repo, name, path, revision, state) VALUES (1, '/r', 'P', 'p.md', 'r1', 'running')");
    const address = newAddress(tx);
    tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'P', '/r', 'run')", address);
    tx.run("INSERT INTO run (id, plan, session, revision, version) VALUES (1, 1, ?, 'r1', ?)", address, VERSION);
    tx.run('INSERT INTO task (run) VALUES (1)');
    return take(tx, 'session', address, delay);
  });
}

// A module of its own process, with the registry and the reservation at hand.
export const script = (state, code, env) =>
  run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { writeSync } from 'node:fs';
      import { openRegistry, caller, TOOL } from '${src}registry.mjs';
      import { claim } from '${src}hold.mjs';
      import { take } from '${src}reserve.mjs';
      const pause = () => { writeSync(1, 'ready'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); };
      ${code}`,
    ],
    { env: { JORCH_STATE_DIR: state, ...env } },
  );

// Runs `code` up to its `pause()`. A script that ends before is a failure, not a test that hangs.
export async function pausedAt(t, state, code, env) {
  const running = killAtEnd(t, script(state, code, env));
  await Promise.race([
    once(running.child.stdout, 'data'),
    running.then(({ stderr }) => assert.fail(`it ended before the pause: ${stderr}`)),
  ]);
  return { child: running.child, end: () => running }; // a promise returned as it is would be waited for
}

// The same, then really kills the process there.
export async function killedAt(t, state, code) {
  const { child, end } = await pausedAt(t, state, code);
  child.kill('SIGKILL');
  assert.equal((await end()).signal, 'SIGKILL');
}
