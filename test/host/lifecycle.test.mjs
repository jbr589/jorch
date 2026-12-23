// The real commands on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. A window killed with work
// that is not committed, and what the resume finds.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { assertPaid, hostSettings } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { CHECK_DELAY } from '../../src/config.mjs';
import { take } from '../../src/hold.mjs';
import { observedState } from '../../src/launch.mjs';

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
// The settings of the target repository: the model of the test, and a hook that leaves a detached child, as a command of the agent
// may do. It ignores the polite signal, and writes for ever in a file of its attempt.
const CHILD = `setsid sh -c 'trap "" TERM HUP; while echo x >> "$JORCH_OUT/child-$JORCH_ATTEMPT"; do sleep 0.05; done' > /dev/null 2>&1 &`;
const SETTINGS = hostSettings({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: CHILD }] }] } });

async function until(what, check, screen) {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(100)) if (check()) return;
  assert.fail(`never seen: ${what}\n${screen()}`);
}

test('a window killed with files not committed: resumed at the same place, the files identical, the old child silent', async (t) => {
  const { repo, state, git, jorch, registry: open } = makeRepo(t, { 'p.md': PLAN, 'src/a.js': 'one\n', '.claude/settings.json': SETTINGS });
  const registry = open();
  const tmux = (...args) => spawnSync('tmux', ['-L', `jorch-${registry.id}`, ...args], { encoding: 'utf8' }).stdout;
  const screen = () => tmux('capture-pane', '-p');
  const row = (address = 'S2') => registry.get('SELECT * FROM session WHERE address = ?', address);
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${screen()}`) ?? stdout;
  try {
    // Trust is asked once, in the main checkout, and answered by the human, here the test.
    mkdirSync(join(repo, '.claude'));
    writeFileSync(join(repo, '.claude/settings.json'), hostSettings());
    fixture("INSERT INTO repo VALUES (?, 'dev')", repo);
    fixture("INSERT INTO session (address, name, repo, type, permission_mode) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual')", repo);
    fixture("INSERT INTO lease (session) VALUES ('S1')");
    const main = seed(registry, (tx) => take(tx, 'session', 'S1', CHECK_DELAY));
    adapters.open(registry, main, { cwd: repo, prompt: 'Use no tool. Answer with the single word ok.' });
    await until('the trust question', () => /Yes, I trust/.test(screen()), screen);
    for (let round = 0; round < 20 && /Yes, I trust/.test(screen()); round++) {
      tmux('send-keys', /❯.*Yes, I trust/.test(screen()) ? 'Enter' : 'Down');
      await pause(700); // the question ignores keys for a moment after it shows
    }
    await until('the start of the orchestrator', () => row('S1').state === 'active', screen);
    await adapters.stop(registry, main);

    const revision = git('rev-parse', 'dev:p.md');
    fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')", repo, revision);
    ok(await jorch(['launch', 'hello']));
    const paths = () => registry.all("SELECT path FROM transcript WHERE session = 'S2'").map(({ path }) => path).filter(existsSync);
    const answered = () => paths().some((path) => readFileSync(path, 'utf8').includes('"type":"assistant"'));
    await until('a first word of the model', answered, screen); // without one, there is no conversation to resume
    const child = (attempt) => join(state, `out/S2/child-${attempt}`);
    const size = (attempt) => (existsSync(child(attempt)) ? statSync(child(attempt)).size : 0);
    await until('the child', () => size(1) > 0, screen);

    const path = join(state, 'worktrees/S2');
    writeFileSync(join(path, 'src/a.js'), 'two\n');
    writeFileSync(join(path, 'src/new.bin'), Buffer.from([0, 255, 10, 13]));
    mkdirSync(join(path, 'notes'));
    writeFileSync(join(path, 'notes/half.txt'), 'half a sent');
    const files = () => execFileSync('sh', ['-c', 'find . -type f ! -path ./.git | sort | xargs sha256sum'], { cwd: path, encoding: 'utf8' });
    const before = files();
    tmux('kill-server');
    await until('the end of the harness', () => observedState(registry, row()) === 'interrupted', screen);
    const orphan = size(1);
    await until('the orphan still writes', () => size(1) > orphan, screen);

    const { harness_id: id, attempt } = row();
    ok(await jorch(['resume', 'S2']));
    const silent = size(1);
    await until('the child of the second start', () => size(2) > 0, screen);
    await pause(500);
    assert.equal(size(1), silent, 'the old child still writes');
    assert.equal(files(), before);
    assert.deepEqual([row().harness_id, row().attempt, row().state], [id, attempt + 1, 'active']);
    assert.equal(registry.get("SELECT path FROM worktree WHERE session = 'S2'").path, path);
    assert.match(ok(await jorch(['status'])), /S2 HELLO: active\n.*running, 2 of 5 attempts; interactive: no\n.*files 3, commits 0\n/);

    ok(await jorch(['abandon', 'S2'])); // the act of the human
    assert.equal(files(), before);
    const last = size(2);
    await pause(300);
    assert.equal(size(2), last);
    assertPaid(registry.all('SELECT path FROM transcript').map(({ path: file }) => file).filter(existsSync));
  } finally {
    for (const address of ['S1', 'S2']) await adapters.stop(registry, { address, attempt: Infinity });
    tmux('kill-server');
  }
});
