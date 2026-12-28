// The process apart of a push in a real systemd scope: what only the system does. No session, no forge, no network:
// `node --test test/host/push.test.mjs`.
import { CLI, run } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../../src/config.mjs';
import { identity } from '../../src/hold.mjs';
import * as scope from '../../src/runner/scope.mjs';
import { ok, refused, until } from '../helpers/e2e.mjs';
import { MINUTE, setUp } from '../helpers/push.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const REAL = new URL('../../src/adapters.mjs', import.meta.url).href;

const systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' });
// The live groups of the test: its registry is in each name.
const groups = ({ registry }) => systemctl('list-units', '--type=scope', '--all', '--plain', '--no-legend', `jorch-${registry.id}-*`)
  .stdout.split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/)[0]);

// The adapters are the real ones; those of a push are given their limit, or `seconds` in its place. A first push is made already.
async function onHost(t, { seconds, address } = {}, fn) {
  const made = setUp(t, { address });
  sliceAtEnd(t, made.registry);
  const file = join(made.root, 'adapters.mjs');
  const limits = join(made.root, 'limits');
  writeFileSync(file, `import { appendFileSync } from 'node:fs';
import * as real from ${JSON.stringify(REAL)};
export * from ${JSON.stringify(REAL)};
export const apart = (registry, name, limit, command) => {
  appendFileSync(${JSON.stringify(limits)}, \`\${limit}\\n\`);
  return real.apart(registry, name, ${seconds ? seconds * 1000 : 'limit'}, command);
};
`);
  made.merge();
  await made.begin();
  try {
    await fn({ ...made, ON_HOST: { JORCH_ADAPTERS: file }, limits: () => readFileSync(limits, 'utf8').trim().split('\n') });
  } finally {
    const left = groups(made);
    if (left.length) systemctl('stop', ...left);
  }
  assert.deepEqual(groups(made), []);
}

test('a hook that never ends is stopped with its children, whoever pushes, and the next look tells it', async (t) => {
  await onHost(t, { seconds: 4 }, async ({ ON_HOST, limits, ...made }) => {
    const pids = join(made.root, 'pids');
    made.hook(`trap '' TERM HUP
setsid sh -c "trap '' TERM HUP; echo \\$\\$ >> '${pids}'; while :; do sleep 1; done" &
echo $$ >> '${pids}'
while :; do sleep 1; done`);
    const at = made.forge.tip();
    made.merge();
    const callers = [() => made.due(ON_HOST), () => made.H('push', 'repo', ON_HOST), () => made.O('push', 'repo', ON_HOST)];
    for (const call of callers) {
      made.file.write({ ...made.file.read(), began: undefined, ends: undefined }); // or --due would tell the former one
      writeFileSync(pids, '');
      refused(await call(), 'stopped');
      const started = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
      assert.equal(started.length, 2);
      await until('the end of the group', () => groups(made).length === 0);
      assert.deepEqual(started.map((pid) => identity(pid)), [null, null], 'neither the hook nor its child is left');
    }
    assert.deepEqual([limits(), made.forge.tip()], [['600000', '600000', '600000'], at]);
    refused(await made.H('push', 'repo', '--first', ON_HOST), 'stopped');
    assert.equal(limits().at(-1), '3600000');
    assert.deepEqual(made.notices(), []);
    assert.deepEqual(made.look(59 * MINUTE), [], 'it may still be under way');
    assert.deepEqual(made.look(60 * MINUTE + 1), ['repo']);
    await until('the news', () => made.notices().length === 1);
    assert.match(made.notices()[0].text, /^dev of repo does not leave, stopped: /);
  });
});

test('the scope has the limit that it is given, and a name that the stop of a session does not look for', async (t) => {
  await onHost(t, {}, async ({ ON_HOST, ...made }) => {
    const reached = join(made.root, 'reached');
    made.forge.on('git', `case " $* " in *' push '*) touch '${reached}'; sleep 3;; esac`);
    made.merge();
    const pushing = made.due(ON_HOST);
    await until('the sending', () => existsSync(reached));
    const [name] = groups(made);
    assert.match(name, new RegExp(`^jorch-${made.registry.id}-push-repo-\\d+\\.scope$`));
    assert.equal(systemctl('show', '--property=RuntimeMaxUSec', '--value', name).stdout.trim(), '10min');
    ok(await pushing);
    assert.equal(made.forge.tip(), made.dev());
  });
});

test('a push goes on to its end when the group of the session that started it is stopped, alone or with another one', async (t) => {
  for (const closed of [['S1'], ['S1', 'S2']]) {
    await onHost(t, {}, async ({ ON_HOST, ...made }) => {
      const reached = join(made.root, 'reached');
      made.forge.on('git', `case " $* " in *' push '*) touch '${reached}'; sleep 4;; esac`);
      made.merge();
      const env = { PATH: made.PATH, HOME: made.home, ...ON_HOST, JORCH_STATE_DIR: made.state, JORCH_ATTEMPT: '1' };
      const waits = closed.map((address) => {
        const [command, ...args] = scope.wrap(made.registry, scope.groupName(made.registry, { address, attempt: 1 }), [process.execPath, CLI, 'wait']);
        return run(command, args, { env: { ...env, JORCH_SESSION: address }, cwd: made.repo });
      });
      await until('the sending', () => existsSync(reached));
      assert.equal(groups(made).length, closed.length + 1);
      for (const address of closed) await scope.stop(made.registry, { address, attempt: 1 });
      await Promise.all(waits);
      assert.notEqual(made.forge.tip(), made.dev(), 'the push still runs');
      assert.equal(groups(made).length, 1);
      await until('the end of the push', () => made.file.read().began === undefined);
      assert.equal(made.forge.tip(), made.dev());
    });
  }
});

test('inside the scope, no process of a push has a controlling terminal, but for H in theirs, where ssh can ask', async (t) => {
  await onHost(t, { address: 'ssh://git@gitlab.example.com/acme/widget.git' }, async ({ ON_HOST, ...made }) => {
    const seen = join(made.root, 'terminals');
    // What ssh does for a passphrase, whatever GIT_TERMINAL_PROMPT says; then the terminal of each process above it, up to the lock.
    made.forge.on('ssh', `if read -r word 2>/dev/null < /dev/tty; then echo "read $word" >> '${seen}'; fi
pid=$$
while [ "$(ps -o comm= -p $pid)" != flock ] && [ "$pid" -gt 1 ]; do
  ps -o tty= -p $pid | tr -d ' ' >> '${seen}'
  pid=$(ps -o ppid= -p $pid | tr -d ' ')
done
echo flock >> '${seen}'`);
    const inTerminal = (session, ...flags) => {
      writeFileSync(seen, '');
      const own = session && { JORCH_SESSION: session, JORCH_ATTEMPT: '1' };
      const env = cleanEnv({ PATH: made.PATH, HOME: made.home, ...ON_HOST, JORCH_STATE_DIR: made.state, ...own });
      const command = [process.execPath, CLI, 'push', 'repo', ...flags].map((word) => `'${word}'`).join(' ');
      const input = 'typed\n'.repeat(9);
      const { status, stdout } = spawnSync('script', ['-qec', command, '/dev/null'], { cwd: made.repo, env, input, encoding: 'utf8', timeout: MINUTE });
      assert.equal(status, 0, stdout);
      return new Set(readFileSync(seen, 'utf8').trim().split('\n'));
    };
    for (const [session, ...flags] of [[undefined, '--due'], ['S1']]) {
      made.merge();
      assert.deepEqual(inTerminal(session, ...flags), new Set(['?', 'flock']));
      assert.equal(made.forge.tip(), made.dev());
    }
    made.merge();
    const human = [...inTerminal()];
    assert.ok(human.includes('read typed'));
    assert.ok(human.some((one) => one.startsWith('pts/')) && !human.includes('?'), human.join());
    assert.equal(made.forge.tip(), made.dev());
  });
});
