// Real tmux and real systemd scopes, on a workstation only: npm run check:host. The registry of the test names the tmux server
// and the scopes, so nothing here reaches another session.
import { makeRepo, run, seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CHECK_DELAY } from '../../src/config.mjs';
import { isAlive, takeRights } from '../../src/hold.mjs';
import { take } from '../../src/reserve.mjs';
import * as scope from '../../src/runner/scope.mjs';
import * as tmux from '../../src/runner/tmux.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const src = new URL('../../src/', import.meta.url).href;
const pane = fileURLToPath(new URL('../../src/runner/pane.mjs', import.meta.url));

// The live groups, asked of systemd by the test itself.
function groups({ id }, address) {
  const pattern = `jorch-${id}-${address}-*.scope`;
  const { status, stdout } = spawnSync('systemctl', ['--user', 'list-units', '--all', '--plain', '--no-legend', pattern], { encoding: 'utf8' });
  assert.equal(status, 0);
  return stdout.split('\n').filter(Boolean).map((line) => Number(/-(\d+)\.scope/.exec(line)[1])).sort((a, b) => a - b);
}

async function until(what, check) {
  for (const end = Date.now() + 20_000; Date.now() < end; await pause(50)) if (check()) return;
  assert.fail(`never seen: ${what}`);
}

// Sessions S1 and S2 reserved, and a way to open their window on any command. Everything is stopped even when the test fails.
async function onHost(t, fn) {
  const { state, repo, ...project } = makeRepo(t);
  const registry = project.registry();
  sliceAtEnd(t, registry);
  const sessions = seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    return ['S1', 'S2'].map((address) => {
      tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'P', ?, 'run')", address, repo);
      return take(tx, 'session', address, CHECK_DELAY);
    });
  });
  const open = (session, script) => {
    const file = tmux.launchFile(registry, session, { cwd: repo, command: ['bash', '-c', script] });
    tmux.openWindow(registry, session, scope.wrap(registry, scope.groupName(registry, session), [process.execPath, pane, file]));
  };
  const killServer = () => spawnSync('tmux', ['-L', `jorch-${registry.id}`, 'kill-server']);
  const live = (address) => isAlive(registry.get('SELECT process FROM session WHERE address = ?', address).process);
  try {
    await fn({ registry, sessions, open, killServer, live, state });
  } finally {
    for (const address of ['S1', 'S2']) await scope.stop(registry, { address, attempt: Infinity });
    killServer();
  }
}

// Leaves a detached child that ignores the polite signal and writes for ever.
const CHILD = `setsid bash -c 'trap "" TERM HUP; while echo x >> "$JORCH_OUT/log"; do sleep 0.05; done' & sleep 600`;

test('a detached child survives the tmux server, not the stop of its group', async (t) => {
  await onHost(t, async ({ registry, sessions: [session], open, killServer, live, state }) => {
    const log = join(state, 'out/S1/log');
    const size = () => (existsSync(log) ? statSync(log).size : 0);
    assert.deepEqual(groups(registry, 'S1'), []);
    open(session, CHILD);
    await until('the child writes', () => size() > 0);
    assert.ok(live('S1'));
    const twice = spawnSync('systemd-run', scope.wrap(registry, scope.groupName(registry, session), ['true']).slice(1));
    assert.notEqual(twice.status, 0, 'a second group with the name of a live one');

    killServer();
    await until('the end of the harness', () => !live('S1'));
    const before = size();
    await until('the child still writes', () => size() > before);
    assert.deepEqual(groups(registry, 'S1'), [1]);

    await scope.stop(registry, session);
    assert.deepEqual(groups(registry, 'S1'), []);
    const after = size();
    await pause(400);
    assert.equal(size(), after);
    await scope.stop(registry, session); // already gone: nothing to do, not an error
  });
});

test('stop leaves alone a newer attempt of the session, and the same session and attempt of another registry', async (t) => {
  await onHost(t, async ({ registry, sessions: [session, second], open }) => {
    const other = { id: registry.id.replace(/./g, (digit) => (digit === 'f' ? '0' : 'f')), dir: registry.dir };
    sliceAtEnd(t, other);
    const name = scope.groupName(other, session);
    const foreign = run('systemd-run', scope.wrap(other, name, ['sleep', '600']).slice(1));
    try {
      open(session, 'sleep 600');
      open(second, 'sleep 600');
      for (const attempt of [9, 10]) {
        tmux.openWindow(registry, session, scope.wrap(registry, scope.groupName(registry, { ...session, attempt }), ['sleep', '600']));
      }
      const seen = () => [groups(registry, 'S1'), groups(registry, 'S2'), groups(other, 'S1')];
      await until('five groups', () => seen().flat().length === 5);
      await scope.stop(registry, { address: 'S1', attempt: 9 });
      assert.deepEqual(seen(), [[10], [1], [1]]);
    } finally {
      await scope.stop(other, session);
      await foreign;
    }
  });
});

// tmux may move a new pane into a scope of its own: a race, hence the number of windows and of servers.
test('every window stays in its own group', async (t) => {
  for (let round = 0; round < 3; round++) {
    await onHost(t, async ({ registry, sessions: [session], state }) => {
      const windows = [1, 2, 3, 4, 5, 6].map((attempt) => ({ ...session, attempt }));
      const seen = (attempt) => join(state, `cgroup-${attempt}`);
      for (const window of windows) {
        const script = 'sleep 1; cat /proc/self/cgroup > "$0.tmp"; mv "$0.tmp" "$0"; sleep 600';
        const command = ['bash', '-c', script, seen(window.attempt)];
        tmux.openWindow(registry, window, scope.wrap(registry, scope.groupName(registry, window), command));
      }
      for (const window of windows) {
        await until('the group of the window', () => existsSync(seen(window.attempt)));
        assert.match(readFileSync(seen(window.attempt), 'utf8'), new RegExp(`/${scope.groupName(registry, window)}\\.scope$`, 'm'));
      }
    });
  }
});

test('a window whose claim is refused runs nothing', async (t) => {
  await onHost(t, async ({ registry, sessions: [session, second], open, live, state }) => {
    seed(registry, (tx) => takeRights(tx, 'S1'));
    open(session, 'touch "$JORCH_OUT/ran"; sleep 600');
    open(second, 'touch "$JORCH_OUT/ran"; sleep 600');
    await until('the other window', () => existsSync(join(state, 'out/S2/ran')));
    await until('the end of the refused one', () => groups(registry, 'S1').length === 0);
    assert.equal(existsSync(join(state, 'out/S1/launch-1.json')), false);
    assert.equal(existsSync(join(state, 'out/S1/ran')), false);
    assert.equal(live('S1'), false);
  });
});

test('a harness that ends before its start: its last lines are read in the window', async (t) => {
  await onHost(t, async ({ registry, sessions: [session, second], open, live }) => {
    const claimed = ({ address }) => registry.get('SELECT process FROM session WHERE address = ?', address).process;
    const said = async (one, script) => {
      open(one, script);
      await until('the end of the window', () => claimed(one) && !live(one.address));
      return tmux.takeFailure(registry, one);
    };
    assert.equal(await said(session, 'echo first; echo "no such option" >&2; exit 3'), 'exit code 3: first | no such option');
    assert.equal(await said(second, 'exit 4'), 'exit code 4');
    await until('the end of the windows', () => [...groups(registry, 'S1'), ...groups(registry, 'S2')].length === 0);
  });
});

test('from inside a window, the user manager answers and another window opens', async (t) => {
  await onHost(t, async ({ registry, sessions: [session, second], open, live, state }) => {
    const script = join(state, 'inside.mjs');
    const seen = join(state, 'seen');
    writeFileSync(
      script,
      `import { writeFileSync } from 'node:fs';
      import { openRegistry } from '${src}registry.mjs';
      import * as scope from '${src}runner/scope.mjs';
      import * as tmux from '${src}runner/tmux.mjs';
      const registry = openRegistry();
      const session = ${JSON.stringify(second)};
      const file = tmux.launchFile(registry, session, { cwd: '/', command: ['sleep', '600'] });
      tmux.openWindow(registry, session, scope.wrap(registry, scope.groupName(registry, session), [process.execPath, '${pane}', file]));
      writeFileSync('${seen}', String(scope.available()));`,
    );
    open(session, `'${process.execPath}' '${script}' 2> '${seen}.err'; sleep 600`);
    await until('the second harness', () => live('S2'));
    await until('the answer of systemd', () => existsSync(seen));
    assert.equal(readFileSync(seen, 'utf8'), 'true');
    await scope.stop(registry, session);
    assert.ok(live('S2'), 'the second window does not live in the group of the first');
  });
});
