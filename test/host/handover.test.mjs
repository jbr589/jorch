// Criterion 15 of increment 3 on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. Two
// handovers, one of an orchestrator and one of a run with files not committed, each with a repository, a state folder and a tmux
// server of its own, so that they run at the same time. The model is small and has no tool: the test makes the acts of each
// session from outside, under its identity, and the harness does what only it can do, start beside another one, listen, be woken
// or not, and die. The number of model calls is printed at the end.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv } from '../../src/config.mjs';
import { identity, isAlive } from '../../src/hold.mjs';
import { notify } from '../../src/registry.mjs';

const PLAN = `---
id: hello
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: it says hello

## Task

- role: implement
- scope: ["src/**"]
- criterion: ["true"]

Say hello.
`;
const RULES = 'This repository tests a harness, and you have no tool. Answer every message with the single word ok.\n';
// Every window shows the tokens of its context as the harness counts them, which gives them to the command of its status line.
const SIZE = '"total_input_tokens":';
const SETTINGS = {
  permissions: { deny: ['*'] }, statusLine: { type: 'command', command: `grep -oE '${SIZE}[0-9]+'` },
  promptSuggestionEnabled: false, // a call of the model that no conversation holds
};
// What a command of the agent may leave: a detached child, here of S2 alone, which ignores the polite signal. The stop of its
// group then lasts five seconds: a transfer made without waiting for its end would be seen.
const STUBBORN = 'trap "" TERM HUP; echo $$ > "$JORCH_OUT/child"; exec sleep 600';
const CHILD = `[ "$JORCH_SESSION" = S2 ] && setsid sh -c '${STUBBORN}' > /dev/null 2>&1 &`;

let calls = 0;
after(() => console.log(`model calls: ${calls}`));

// A repository that the human has trusted. `body` is run, and everything is stopped whatever happens.
async function onHost(t, files, body) {
  const { root, repo, state, jorch, registry: open } = makeRepo(t, files);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), hostSettings(SETTINGS));
  writeFileSync(join(repo, 'CLAUDE.md'), RULES);
  const registry = open();
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const row = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const sessions = () => registry.all('SELECT address FROM session').map(({ address }) => address);
  const window = (address) => `=jorch:=${address} ${row(address).name}`;
  const screen = (address) => tmux('capture-pane', '-p', '-t', window(address));
  const paths = (address) =>
    registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path).filter(existsSync);
  const rows = (address) =>
    paths(address).flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const said = (address) =>
    new Set(rows(address).filter(({ type }) => type === 'assistant').map(({ message }) => message.id)).size;
  const screens = () => sessions().map((address) => `--- ${address} ---\n${screen(address)}`).join('\n');

  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    const events = registry.all('SELECT actor, act, object, detail FROM event ORDER BY id DESC LIMIT 15').reverse();
    assert.fail(`never seen: ${what}\n${JSON.stringify(events, null, 1)}\n${(await jorch(['status'])).stdout}\n${screens()}`);
  }

  const project = {
    ...{ registry, repo, state, tmux, row, window, rows, said, until },
    ok: ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${screens()}`) ?? stdout,
    // A command that starts a harness.
    starts: async (act) => project.ok(await trusting(repo, act)),
    H: (...args) => jorch(args),
    as: (address, ...args) =>
      jorch(args, { env: { JORCH_SESSION: address, JORCH_ATTEMPT: String(row(address).attempt) } }),
    status: async () => JSON.parse(project.ok(await jorch(['status', '--json']))).sessions,
    note() {
      const file = join(root, 'note.txt');
      writeFileSync(file, 'Look at the parser.');
      return file;
    },
    listening: (address) => until(`${address} at rest, listening`, () => {
      const { turn, listener } = row(address);
      return turn === 0 && said(address) > 0 && listener !== null && isAlive(listener);
    }),
    // The size that jorch reads in the transcript is the one that the window shows.
    sized: (address) => until(`the size of the context of ${address}, the same for jorch and in its window`, async () => {
      const { context } = (await project.status()).find((one) => one.address === address);
      return context > 0 && screen(address).split(/\s+/).includes(`${SIZE}${context}`);
    }),
  };
  try {
    await acceptTrust(repo);
    await body(project);
    for (const address of sessions().filter((one) => row(one).harness_id)) assertPaid(paths(address));
  } finally {
    for (const address of sessions()) {
      calls += said(address);
      await adapters.stop(registry, { address, attempt: Infinity });
    }
    tmux('kill-server');
  }
}

describe('handover on the real harness', { concurrency: true }, () => {
  test('an orchestrator relieved: the new one has the job and its items, the former one is silent and may not act', (t) =>
    onHost(t, {}, async ({ registry, repo, row, rows, said, until, ok, starts, H, as, note, listening, sized }) => {
      await starts(() => H('start', repo, '--permission-mode', 'manual'));
      await listening('S1');
      await starts(() => as('S1', 'handover', '--note', note()));
      ok(await as('S2', 'takeover'));
      assert.deepEqual([row('S1').state, row('S2').state], ['relieved', 'active']);
      const { process: harness, listener } = row('S1');
      await until('the end of the wait of S1', () => !isAlive(listener));
      const before = said('S1');

      // One item for the role, and one for the former session itself, which nothing gives to it any more.
      await listening('S2');
      const [mine, its] = [['S0', 'plum'], ['S1', 'quince']].map(([to, word]) => {
        const what = `Test message ${word}: answer with the single word ok.`;
        seed(registry, (tx) => void notify(tx, to, 'sent-back', 'S1', what, 'answer ok'));
        return { what, ...registry.get('SELECT id FROM notice ORDER BY id DESC') };
      });
      const given = (address, { what }) => JSON.stringify(rows(address)).includes(what);
      await until('the item of the role given to S2', () => given('S2', mine));
      await listening('S2');
      assert.ok(isAlive(harness), 'S1 is silent because it is dead');
      const silence = [said('S1'), row('S1').turn, given('S1', mine), given('S1', its)];
      assert.deepEqual(silence, [before, 0, false, false], 'S1 was woken');

      const refusal = await as('S1', 'ack', String(its.id));
      assert.equal(refusal.code, 3, refusal.stderr || refusal.stdout);
      assert.match(refusal.stderr, /^refused: relieved: S1 has been relieved, and S2 holds the job now: /);
      for (const address of ['S1', 'S2']) await sized(address);
    }));

  test('a run relieved: the same files in the same worktree, the former harness and its child dead before the transfer', (t) => {
    const hooks = { SessionStart: [{ hooks: [{ type: 'command', command: CHILD }] }] };
    const settings = hostSettings({ ...SETTINGS, hooks });
    const files = { 'p.md': PLAN, 'src/a.js': 'one\n', 'CLAUDE.md': RULES, '.claude/settings.json': settings };
    return onHost(t, files, async ({
      registry, repo, state, tmux, row, window, rows, until, ok, starts, H, as, note, status, listening, sized,
    }) => {
      // The orchestrator that would have asked the go is not what is tested: it costs no session.
      seed(registry, (tx) => {
        tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
        const columns = 'address, name, repo, type, permission_mode, state';
        tx.run(`INSERT INTO session (${columns}) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual', 'closed')`, repo);
        tx.run("INSERT INTO lease (session, state) VALUES ('S1', 'closed')");
        const revision = execFileSync('git', ['-C', repo, 'rev-parse', 'dev:p.md'], { env: cleanEnv(), encoding: 'utf8' }).trim();
        tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')", repo, revision);
      });
      await starts(() => H('launch', 'hello'));
      await listening('S2');

      const worktree = registry.get('SELECT * FROM worktree');
      const { path } = worktree;
      writeFileSync(join(path, 'src/a.js'), 'two\n');
      writeFileSync(join(path, 'src/new.bin'), Buffer.from([0, 255, 10, 13]));
      mkdirSync(join(path, 'notes'));
      writeFileSync(join(path, 'notes/half.txt'), 'half a sent');
      const look = 'git status --porcelain --branch && find . -type f ! -path ./.git | sort | xargs sha256sum';
      const inside = { cwd: path, env: cleanEnv({ GIT_OPTIONAL_LOCKS: '0' }), encoding: 'utf8' };
      const print = () => execFileSync('sh', ['-c', look], inside);
      const before = print();
      assert.match(before, /^## S2\n M src\/a\.js\n\?\? notes\/\n\?\? src\/new\.bin\n/);

      // What the stop has to end: the process of the window, the harness under it, and the child.
      const { pid } = JSON.parse(row('S2').process);
      const known = [`/proc/${pid}/task/${pid}/children`, join(state, 'out/S2/child')];
      const former = [pid, ...known.map((file) => Number(readFileSync(file, 'utf8')))].map((one) => identity(one));
      assert.equal(former.filter(isAlive).length, 3, `not all alive before the handover: ${former}`);
      // And what it has to spare.
      const pane = tmux('split-window', '-d', '-P', '-F', '#{pane_id} #{pane_pid}', '-t', window('S2'), 'sleep 600');

      await starts(() => as('S2', 'handover', '--note', note()));
      assert.equal(former.filter(isAlive).length, 3, 'S2 is stopped before anything has taken its run over');
      let over = false;
      const taking = as('S3', 'takeover').finally(() => (over = true));
      const holder = () => registry.get('SELECT session FROM run WHERE live = 1').session;
      await until('the transfer', () => over || holder() === 'S3');
      const left = former.filter(isAlive);
      ok(await taking);
      assert.deepEqual(left, [], 'something of S2 was still alive once S3 had its run');

      assert.equal(print(), before);
      assert.deepEqual({ ...registry.get('SELECT * FROM worktree') }, { ...worktree, session: 'S3' });
      const seen = (await status()).map(({ address, state: is, run, files: changed }) => [address, is, run.plan, changed]);
      assert.deepEqual(seen, [['S3', 'active', 'hello', 3]]);
      const panes = () => tmux('list-panes', '-t', window('S2'), '-F', '#{pane_id} #{pane_pid}');
      await until('the pane of the human alone in the window of S2', () => panes() === pane);
      await listening('S3');
      assert.equal(rows('S3').find(({ cwd }) => cwd).cwd, path, 'the harness of S3 is in another folder');
      await sized('S3');
    });
  });
});
