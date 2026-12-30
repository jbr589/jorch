// jorch is updated beside a real Claude Code that is idle, on a workstation only: `node --test test/host/update.test.mjs`. It opens one
// session of the smallest model, paid by the key of HOST_CHECK_KEY_FILE, with about four answers. The folder that is updated is a clone
// made by the test. What a false harness cannot show: the real one still follows the wait that has replaced itself, and is woken by it.
// And it says that reading the new sheet, which is outside the worktree, shows a question of permission in the mode `manual`.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { answerTrust, assertPaid, hostSettings } from '../helpers/host.mjs';
import { ok } from '../helpers/e2e.mjs';
import { EDITS, copiesIn, makeFolder, rowsIn } from '../helpers/update.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { CHECK_DELAY } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { SCHEMA } from '../../src/registry.mjs';
import { take } from '../../src/reserve.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const PROMPT = `Answer with the single word ok, and use no tool now. Later, when a message names a file to read, read it at once with the
tool Read, then answer with the single word ok.`;

test('an idle session goes on through an update with a step of the schema, and its wait of before wakes it', async (t) => {
  const { folder, cli, target } = makeFolder(t);
  const { repo, state, jorch, registry: open } = makeRepo(t, {}, 'dev', cli);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), hostSettings({ permissions: { deny: ['Bash'] } }));
  const commit = target('one more step', [EDITS.step, EDITS.sheet('talk')]);
  // The code of the clone starts the session: its hooks and its wait run from there.
  const adapters = await import(pathToFileURL(join(folder, 'src/adapters.mjs')).href);
  const registry = open();
  sliceAtEnd(t, registry);
  const server = `jorch-${registry.id}`;
  const row = () => rowsIn(state, "SELECT * FROM session WHERE address = 'S1'")[0];
  const paths = () => rowsIn(state, 'SELECT path FROM transcript').map(({ path }) => path).filter(existsSync);
  const lines = () => paths().flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean)).map((line) => JSON.parse(line));
  const screen = () => spawnSync('tmux', ['-L', server, 'capture-pane', '-p'], { encoding: 'utf8' }).stdout;
  const until = async (what, check) => {
    for (const end = Date.now() + 120_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      await answerTrust(server);
    }
    assert.fail(`never seen: ${what}\n${JSON.stringify(row(), null, 1)}\n${screen()}`);
  };
  // What the harness has given to the model as a message of the machine.
  const isGiven = (words) => lines().some(({ type, origin, message, attachment }) =>
    (type === 'user' ? origin : attachment?.origin)?.kind === 'task-notification' && JSON.stringify(message ?? attachment).includes(words));
  const armed = () => row().turn === 0 && row().listener !== null && isAlive(row().listener);
  try {
    const session = seed(registry, (tx) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
      tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'CHAT', ?, 'talk', 'manual')", repo);
      tx.run("INSERT INTO sent_prompt (session, fingerprint) VALUES ('S1', ?)", adapters.fingerprint(PROMPT));
      return take(tx, 'session', 'S1', CHECK_DELAY);
    });
    adapters.open(registry, session, { cwd: repo, prompt: PROMPT });
    await until('the first turn over and a wait armed', () => armed() && lines().some(({ type }) => type === 'assistant'));
    const { process: harness, listener } = row();

    ok(await jorch(['update', commit]));
    assert.deepEqual(rowsIn(state, 'SELECT schema FROM meta'), [{ schema: SCHEMA + 1 }]);
    assert.equal(copiesIn(state).length, 1);
    assert.deepEqual([row().process, row().listener], [harness, listener]);

    // The session is idle: only the wait of before can give it this.
    const sheet = join(folder, '.claude/commands/talk.md');
    await until('the wake-up with the notice of the new sheet', () => isGiven(`read ${sheet} whole`));
    assert.deepEqual([row().process, isAlive(harness)], [harness, true]);
    const uses = () => lines().filter(({ type }) => type === 'assistant').flatMap(({ message }) => message.content)
      .filter(({ type, name, input }) => type === 'tool_use' && name === 'Read' && input.file_path === sheet);
    const asked = () => rowsIn(state, "SELECT * FROM event WHERE act = 'PermissionRequest'").length > 0;
    const read = () => lines().some(({ type, message }) => type === 'user' && Array.isArray(message.content)
      && message.content.some((part) => part.type === 'tool_result' && part.tool_use_id === uses()[0]?.id && !part.is_error));
    await until('the new sheet read, or a question about it', () => asked() || read());
    assert.equal(asked(), true, `the harness reads a sheet outside the worktree without a question: the guide says that it asks\n${screen()}`);
    await until('the question on the screen', () => /Do you want to proceed\?\s+❯ 1\. Yes/.test(screen()));
    spawnSync('tmux', ['-L', server, 'send-keys', 'Enter']);
    await until('the new sheet read, once the human has said yes', read);

    // Idle again, with a wait that the new code has started: a notice wakes it once more.
    await until('the end of its turn and a new wait', () => armed() && row().listener !== listener);
    const { notify, openRegistry } = await import(`${pathToFileURL(join(folder, 'src/registry.mjs')).href}?updated`);
    const updated = openRegistry({ dir: state });
    t.after(() => updated.close());
    seed(updated, (tx) => notify(tx, 'S1', 'sent-back', 'S1', 'a second notice', 'answer with the single word ok'));
    await until('the second wake-up', () => isGiven('a second notice'));
    assertPaid(paths());
    console.log(`model answers: ${new Set(lines().filter(({ type }) => type === 'assistant').map(({ message }) => message.id)).size}`);
  } finally {
    await adapters.stop(registry, { address: 'S1', attempt: Infinity });
    spawnSync('tmux', ['-L', server, 'kill-server']);
  }
});
