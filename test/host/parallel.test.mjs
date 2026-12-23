// Criterion 18 of increment 5 on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. Two runs
// started at the same time, each woken by its own items, one killed and resumed while the other one merges. The model is small,
// has no tool and has next to nothing to say: the test makes the acts of each session from outside, and the harness does what
// only it can do, start, listen, die and go on. The number of model calls is printed at the end.
import { PROJECT, makeRepo, seed } from '../helpers/repo.mjs';
import { assertPaid, hostSettings } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY, cleanEnv } from '../../src/config.mjs';
import { isAlive, take } from '../../src/hold.mjs';
import { observedState } from '../../src/launch.mjs';
import { notify } from '../../src/registry.mjs';

const SETTINGS = hostSettings({ permissions: { deny: ['Bash', 'Edit', 'Write', 'Agent', 'Task'] } });
const RULES = 'This repository tests a harness. Use no tool. Answer every message with the single word ok, or with the word '
  + 'that the message asks for.\n';
const plan = (id) => `---
id: ${id}
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: src/${id}.mjs is there

## Task

- role: implement
- scope: ["src/${id}.mjs", "test/${id}.test.mjs"]
- criterion: ["node", "--test", "test/${id}.test.mjs"]

Say hello.
`;
let calls = 0;
after(() => console.log(`model calls: ${calls}`));

test('two runs at the same time, each woken by its own items, one killed and resumed while the other merges', async (t) => {
  const files = { 'a.md': plan('a'), 'b.md': plan('b'), 'CLAUDE.md': RULES, '.claude/settings.json': SETTINGS };
  const { root, repo, git, jorch, registry: open } = makeRepo(t, { ...files, 'jorch.json': JSON.stringify(PROJECT) });
  const registry = open();
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const screens = () => tmux('list-windows', '-a', '-F', '#{window_name}').split('\n').filter(Boolean)
    .map((name) => `--- ${name} ---\n${tmux('capture-pane', '-p', '-t', `=jorch:=${name}`)}`).join('\n');
  const row = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const paths = (address) =>
    registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path).filter(existsSync);
  const said = (address) => paths(address)
    .flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)))
    .filter((one) => one.type === 'assistant');
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${screens()}`) ?? stdout;

  // Every Claude Code of the machine writes the trust in one file, and one may erase what another has written.
  async function answerTrust() {
    for (const name of tmux('list-windows', '-a', '-F', '#{window_name}').split('\n').filter(Boolean)) {
      const window = `=jorch:=${name}`;
      const shown = tmux('capture-pane', '-p', '-t', window);
      if (!/Yes, I trust/.test(shown)) continue;
      tmux('send-keys', '-t', window, /❯.*Yes, I trust/.test(shown) ? 'Enter' : 'Down');
      await pause(700); // the question ignores keys for a moment after it shows
    }
  }
  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      await answerTrust();
    }
    const events = registry.all('SELECT actor, act, object, detail FROM event ORDER BY id DESC LIMIT 15').reverse();
    assert.fail(`never seen: ${what}\n${JSON.stringify(events, null, 1)}\n${screens()}`);
  }
  const listening = (address) => until(`${address} at rest, listening`, () => {
    const { turn, listener } = row(address);
    return turn === 0 && said(address).length > 0 && listener !== null && isAlive(listener);
  });
  // An item for one session, as a command of jorch would create it: its harness is woken and answers with the word.
  const item = (address, word) => {
    const what = `Test message ${word}: use no tool, answer with the single word ${word}.`;
    seed(registry, (tx) => void notify(tx, address, 'sent-back', address, what, `answer ${word}`));
  };
  const answered = (address, word) =>
    until(`${address} answering ${word}`, () => said(address).some((one) => JSON.stringify(one.message).includes(word)));

  try {
    // Trust is asked once, in the main checkout, and answered by the human, here the test.
    mkdirSync(join(repo, '.claude'));
    writeFileSync(join(repo, '.claude/settings.json'), SETTINGS);
    writeFileSync(join(repo, 'CLAUDE.md'), RULES);
    fixture("INSERT INTO repo VALUES (?, 'dev')", repo);
    fixture("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual')", repo);
    fixture("INSERT INTO lease (session) VALUES ('S1')");
    const main = seed(registry, (tx) => take(tx, 'session', 'S1', CHECK_DELAY));
    adapters.open(registry, main, { cwd: repo, prompt: 'Use no tool. Answer with the single word ok.' });
    await until('the start of the orchestrator', () => row('S1').state === 'active' && said('S1').length > 0);
    await adapters.stop(registry, main);
    for (const name of ['a', 'b']) {
      const sql = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, 'queued')";
      fixture(sql, repo, name, `${name}.md`, git('rev-parse', `dev:${name}.md`));
    }

    // Two runs at the same time.
    const launched = await Promise.all(['a', 'b'].map(async (name) => [name, ok(await jorch(['launch', name]))]));
    const [a, b] = launched.map(([name, out]) => ({ name, address: /^S\d+/.exec(out)[0] }));
    assert.deepEqual([a.address, b.address].sort(), ['S2', 'S3']);
    for (const { address } of [a, b]) await listening(address);

    // Each is woken by its own items.
    item(a.address, 'plum');
    item(b.address, 'quince');
    await answered(a.address, 'plum');
    await answered(b.address, 'quince');
    assert.ok(!paths(a.address).some((path) => readFileSync(path, 'utf8').includes('quince')), 'the item of the other one');
    assert.ok(!paths(b.address).some((path) => readFileSync(path, 'utf8').includes('plum')), 'the item of the other one');

    // The work of each, checked green and reviewed. The test of `a` waits for `free`: its merge lasts as long as wanted.
    const [reached, free] = ['reached', 'free'].map((name) => join(root, name));
    const slow = `import { existsSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
test('a is there', async () => {
  writeFileSync(${JSON.stringify(reached)}, '');
  for (const end = Date.now() + 180_000; !existsSync(${JSON.stringify(free)}) && Date.now() < end; ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
`;
    const tests = { a: slow, b: "import { test } from 'node:test';\ntest('b is there', () => {});\n" };
    writeFileSync(free, '');
    const as = (address, ...args) => {
      const { attempt } = row(address);
      return jorch(args, { env: { JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) } });
    };
    for (const { name, address } of [a, b]) {
      ok(await as(address, 'task', 'start'));
      const path = join(registry.dir, 'worktrees', address);
      const inTree = (...args) => execFileSync('git', ['-C', path, ...args], { env: cleanEnv(), encoding: 'utf8' }).trim();
      for (const [file, text] of [[`src/${name}.mjs`, ''], [`test/${name}.test.mjs`, tests[name]]]) {
        mkdirSync(join(path, file, '..'), { recursive: true });
        writeFileSync(join(path, file), text);
      }
      inTree('add', 'src', 'test');
      inTree('commit', '-q', '-m', 'work');
      ok(await as(address, 'task', 'check'));
      writeFileSync(join(registry.dir, 'out', address, 'review.md'), `Verdict: no finding, commit ${inTree('rev-parse', 'HEAD')}\n`);
    }
    const merge = (address) => as(address, 'integrate', '--review', join(registry.dir, 'out', address, 'review.md'));

    // `b` is killed while `a` merges, and resumed before that merge ends.
    execFileSync('rm', [free, reached]);
    const merging = merge(a.address);
    await until('the tests of the merge', () => existsSync(reached));
    const { harness_id: conversation, attempt, name } = row(b.address);
    tmux('kill-window', '-t', `=jorch:=${b.address} ${name}`);
    await until('the end of the harness', () => observedState(registry, row(b.address)) === 'interrupted');
    assert.match(ok(await jorch(['status'])), /\nslots: 2 of 3, held by S2 \([ab]\), S3 \([ab]\)\n/);
    ok(await jorch(['resume', b.address]));
    assert.deepEqual([row(b.address).harness_id, row(b.address).attempt], [conversation, attempt + 1]);
    assert.equal(registry.get("SELECT state FROM integration WHERE session = ?", a.address).state, 'prepared');
    writeFileSync(free, '');
    ok(await merging);

    // The resumed one is woken again, by its own item, and merges on the trunk that the other one has moved.
    await listening(b.address);
    item(b.address, 'medlar');
    await answered(b.address, 'medlar');
    ok(await merge(b.address));
    assert.equal(git('rev-list', '--first-parent', '--merges', '--count', 'dev'), '2');
    for (const file of ['src/a.mjs', 'src/b.mjs']) git('cat-file', '-e', `dev:${file}`);
    for (const address of ['S1', 'S2', 'S3']) assertPaid(paths(address));
  } finally {
    for (const address of ['S1', 'S2', 'S3']) {
      calls += new Set(said(address).map((one) => one.message.id)).size;
      await adapters.stop(registry, { address, attempt: Infinity });
    }
    tmux('kill-server');
  }
});
