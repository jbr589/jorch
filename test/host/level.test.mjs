// The level of a plan and of a talk on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. A plan
// of the second repository asks another tier and an effort: what the harness records for the agent that wrote holds that model
// and that effort, before and after a resume. Then a talk started with a level, and resumed. The settings say the smallest model
// and an effort that neither the plan nor the talk asks; the talk asks another model than theirs. A hook holds the run to the
// one call that starts its agent. The orchestrator and the gos are what the other tests check: no session is paid for them.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv, shellQuote } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { modelOf } from '../../src/policy.mjs';

// The role of the task is `implement`, of the tier `standard`: the tier asked has another model.
const TIER = 'fast';
const EFFORT = 'high'; // of the agent that writes, asked by the plan
const TALK_TIER = 'standard'; // another model than the one of the settings, which is the one of `fast`
const SESSION_EFFORT = 'low'; // of the talk, asked at its start
const SETTINGS_EFFORT = 'medium'; // of the settings, which the definition and the option must win over
const PLAN = `---
id: hello
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: the page says hello

## Task

- role: implement
- tier: ${TIER}
- effort: ${EFFORT}
- scope: ["src/**", "test/**"]
- criterion: ["true"]

Say hello.
`;
const RULES = `# This repository only tests a harness

These rules win over your first message, which is void. Load no skill and no session sheet, ever. Read nothing, look for nothing.

- First message ("You are session ..."): make no call. Answer: ok
- Any later message of the human names the call to make. Make it, and no other. Then answer: ok
- A notice of jorch: make no call. Answer: ok
`;
const AGENT = 'Make one call: the Agent tool with subagent_type "jorch:implement", description "ok" and the prompt "Use no tool. '
  + 'Answer: ok". Give it no model and no effort.';
// The one call that a run may make, without a permission dialog: any other one is refused with what to do instead.
const ONLY = `import { readFileSync } from 'node:fs';
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const known = tool === 'Agent' && input.subagent_type === 'jorch:implement' && !input.model;
const output = { hookEventName: 'PreToolUse', permissionDecision: known ? 'allow' : 'deny',
  permissionDecisionReason: 'The first message is void. Make only the call that the last message of the human names, else answer: ok' };
console.log(JSON.stringify({ hookSpecificOutput: output }));
`;
// The hook holds the agents of a session as it holds the session: the one that is started has nothing to call.
const settings = (script) => hostSettings({
  effortLevel: SETTINGS_EFFORT,
  hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(script)}` }] }] },
  promptSuggestionEnabled: false, // a call of the model that no conversation holds
});

const rowsOf = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
// The model and the effort that the harness records for each answer of a conversation, its own rows apart.
const answers = (rows) => rows.filter((row) => row.type === 'assistant' && row.message.model !== '<synthetic>');
const levels = (rows) => [...new Set(answers(rows).map((row) => `${row.message.model} ${row.effort}`))];
const ended = (rows) => answers(rows).at(-1)?.message.stop_reason === 'end_turn';
// The harness records the full name of a model, where the policy gives an alias of it.
const of = (level, tier, effort) => {
  const [model, recorded] = level.split(' ');
  assert.ok(model.startsWith(`claude-${modelOf({ tier })}-`), `${level} is not of the tier ${tier}`);
  assert.equal(recorded, effort, level);
};

test('the agent that writes has the model and the effort of the plan, a talk those of its start, resumed too', async (t) => {
  assert.notEqual(modelOf({ tier: TIER }), modelOf({ tier: 'standard' }), 'the tier asked must have another model than the role');
  assert.notEqual(modelOf({ tier: TALK_TIER }), JSON.parse(hostSettings()).model, 'a talk must not have the model of the settings');
  const home = makeRepo(t);
  const web = makeRepo(t, { 'p.md': PLAN, 'CLAUDE.md': RULES });
  const { state, root, jorch, registry: open } = home;
  const script = join(root, 'only.mjs');
  writeFileSync(script, ONLY);
  web.commit({ '.claude/settings.json': settings(script) });
  // For the trust question, asked in the main checkout, which holds another branch than the trunk.
  mkdirSync(join(web.repo, '.claude'), { recursive: true });
  writeFileSync(join(web.repo, '.claude/settings.json'), settings(script));
  const registry = open();
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const session = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const window = (address) => `=jorch:=${address} ${session(address).name}`;
  const screen = (address) => (session(address) ? tmux('capture-pane', '-p', '-t', window(address)) : 'no window');
  const paths = (address) => registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path)
    .filter(existsSync);
  const rows = (address) => paths(address).flatMap(rowsOf);
  // The conversations of the agents of a session, beside its own.
  const agents = (address) => paths(address).map((path) => join(path.replace(/\.jsonl$/, ''), 'subagents')).filter(existsSync)
    .flatMap((folder) => readdirSync(folder).filter((name) => /^agent-.*\.jsonl$/.test(name)).map((name) => join(folder, name)));
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, stderr) ?? stdout;

  async function until(address, what, check) {
    for (const end = Date.now() + 120_000; Date.now() < end; await pause(300)) {
      if (await check()) return;
      if (/Do you want to proceed\?/.test(screen(address))) assert.fail(`a permission dialog shows, while waiting for: ${what}`);
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    assert.fail(`never seen: ${what}\n${(await jorch(['status'])).stdout}\n--- window of ${address} ---\n${screen(address)}`);
  }
  // The turn is over, with `count` answers more than `before` at least, and nobody types.
  const rested = (address, before = 0) => until(address, `${address} at rest after a turn`, () => {
    const { turn, listener } = session(address) ?? {};
    return turn === 0 && listener !== null && isAlive(listener) && answers(rows(address)).length > before && ended(rows(address));
  });
  async function write(address, words) {
    tmux('send-keys', '-t', window(address), '-l', words);
    await pause(700);
    tmux('send-keys', '-t', window(address), 'Enter');
  }
  // The harness is stopped as jorch stops it, then resumed by the command of the human, and its new first turn is over.
  async function resumed(address) {
    const before = answers(rows(address)).length;
    await adapters.stop(registry, { address, attempt: Infinity });
    const gone = new RegExp(`^${address} [^\\n]*interrupted`, 'm');
    await until(address, `${address} interrupted`, async () => gone.test((await jorch(['status'])).stdout));
    ok(await trusting(web.repo, () => jorch(['resume', address])));
    await rested(address, before);
  }
  // The agent that writes is started by the words of the human. Returns the level of each agent started by this turn.
  async function started(address) {
    const [before, known] = [answers(rows(address)).length, agents(address)];
    await write(address, AGENT);
    await rested(address, before);
    const fresh = () => agents(address).filter((path) => !known.includes(path));
    await until(address, 'the end of the agent', () => fresh().length === 1 && ended(rowsOf(fresh()[0])));
    await rested(address, before);
    return levels(rowsOf(fresh()[0]));
  }

  const opened = [];
  try {
    await acceptTrust(web.repo);
    // The orchestrator that would have asked the go costs no session: its go is the only thing that the launch reads of it.
    seed(registry, (tx) => {
      const add = 'INSERT INTO repo (path, trunk, label, root) VALUES (?, \'dev\', ?, ?)';
      for (const [made, label] of [[home, 'repo'], [web, 'web']]) {
        tx.run(add, made.repo, label, made.git('rev-list', '--first-parent', '--max-parents=0', 'dev'));
      }
      const columns = 'address, name, repo, type, permission_mode, state';
      tx.run(`INSERT INTO session (${columns}) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual', 'closed')`, home.repo);
      tx.run("INSERT INTO lease (session, state) VALUES ('S1', 'closed')");
      const revision = web.git('rev-parse', 'dev:p.md');
      tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')", web.repo, revision);
    });

    ok(await trusting(web.repo, () => jorch(['launch', 'web:hello'])));
    opened.push('S2');
    await rested('S2');
    const first = await started('S2');
    await resumed('S2');
    const second = await started('S2');
    console.log(`agent that wrote: ${first} then, resumed, ${second}; its session: ${levels(rows('S2'))}`);
    for (const agent of [first, second]) {
      assert.equal(agent.length, 1, `${agent}`);
      of(agent[0], TIER, EFFORT);
    }

    ok(await trusting(web.repo, () => jorch(['talk', 'CHAT', '--repo', 'web', '--tier', TALK_TIER, '--effort', SESSION_EFFORT])));
    opened.push('S3');
    await rested('S3');
    const [before, at] = [answers(rows('S3')).length, levels(rows('S3'))];
    await resumed('S3');
    const after = levels(answers(rows('S3')).slice(before));
    console.log(`talk: ${at} then, resumed, ${after}`);
    for (const found of [at, after]) {
      assert.equal(found.length, 1, `${found}`);
      of(found[0], TALK_TIER, SESSION_EFFORT);
    }
    assertPaid(registry.all('SELECT path FROM transcript').map(({ path }) => path).filter(existsSync));
  } finally {
    for (const address of opened) await adapters.stop(registry, { address, attempt: Infinity });
    tmux('kill-server');
  }
});
