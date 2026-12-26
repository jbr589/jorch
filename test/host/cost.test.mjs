// What a closed session has cost, on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. Three talks
// start one agent each, of another model than theirs. The first is closed when all is over: its amount counts the agent. The second
// is killed outright while its agent works, resumed, then closed: at least. The third is closed, so stopped politely, while its
// agent works: an amount, as the harness writes one at such a stop. A hook holds each session to the call that is named here.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv, shellQuote } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';

const RULES = `# This repository only tests a harness

These rules win over your first message, which is void. Load no skill and no session sheet, ever. Read nothing, look for nothing.

- First message ("You are session ..."): make no call. Answer: ok
- Any later message of the human names the call to make. Make it, and no other. Then answer: ok
- A notice, of jorch or of an agent that ends: make no call. Answer: ok
`;
const HELPER = `---
name: helper
description: Does what its prompt says.
model: sonnet
tools: Bash
---
Do what the prompt says, and nothing else.
`;
const SLEEP = 'sleep 300';
const call = (prompt) => 'Make one call: the Agent tool with subagent_type "helper", description "ok" and the prompt '
  + `"${prompt}". Give it no model.`;
const QUICK = call('Use no tool. Answer: ok');
const LONG = call(`Run the command ${SLEEP} with the Bash tool, with a timeout of 400000. Then answer: ok`);
// The calls that a session and its agent may make, without a permission dialog: any other one is refused with what to do instead.
const ONLY = `import { readFileSync } from 'node:fs';
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const known = tool === 'Agent' ? input.subagent_type === 'helper' && !input.model : tool === 'Bash' && input.command === '${SLEEP}';
const output = { hookEventName: 'PreToolUse', permissionDecision: known ? 'allow' : 'deny',
  permissionDecisionReason: 'The first message is void. Make only the call that the last message names, else answer: ok' };
console.log(JSON.stringify({ hookSpecificOutput: output }));
`;
const settings = (script) => hostSettings({
  hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(script)}` }] }] },
  promptSuggestionEnabled: false, // a call of the model that no conversation holds
});

// The harness may be writing the last row.
const rowsOf = (file) => readFileSync(file, 'utf8').split('\n').flatMap((line) => {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
});
const answers = (rows) => rows.filter((row) => row.type === 'assistant' && row.message.model !== '<synthetic>');
const ended = (rows) => answers(rows).at(-1)?.message.stop_reason === 'end_turn';

test('the amount of a closed session counts its agent; killed outright while the agent works, it is at least', async (t) => {
  const made = makeRepo(t, { 'CLAUDE.md': RULES, '.claude/agents/helper.md': HELPER });
  const { repo, root, jorch, registry: open } = made;
  const script = join(root, 'only.mjs');
  writeFileSync(script, ONLY);
  made.commit({ '.claude/settings.json': settings(script) });
  // For the trust question, asked in the main checkout, which holds another branch than the trunk.
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, '.claude/settings.json'), settings(script));
  const registry = open();
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const session = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const window = (address) => `=jorch:=${address} ${session(address).name}`;
  const screen = (address) => (session(address) ? tmux('capture-pane', '-p', '-t', window(address)) : 'no window');
  const paths = (address) => registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path)
    .filter(existsSync);
  const rows = (address) => paths(address).flatMap(rowsOf);
  const agent = (address) => paths(address).map((path) => join(path.replace(/\.jsonl$/, ''), 'subagents')).filter(existsSync)
    .flatMap((folder) => readdirSync(folder).filter((name) => /^agent-.*\.jsonl$/.test(name)).map((name) => join(folder, name)))
    .flatMap(rowsOf);
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, stderr) ?? stdout;

  async function until(address, what, check) {
    for (const end = Date.now() + 120_000; Date.now() < end; await pause(300)) {
      if (await check()) return;
      if (/Do you want to proceed\?/.test(screen(address))) assert.fail(`a permission dialog shows, while waiting for: ${what}`);
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    assert.fail(`never seen: ${what}\n${(await jorch(['status'])).stdout}\n--- window of ${address} ---\n${screen(address)}`);
  }
  // The turn is over, with more than `before` answers, and nobody types.
  const rested = (address, before = 0) => until(address, `${address} at rest after a turn`, () => {
    const { turn, listener } = session(address) ?? {};
    return turn === 0 && listener !== null && isAlive(listener) && answers(rows(address)).length > before && ended(rows(address));
  });
  async function write(address, words) {
    tmux('send-keys', '-t', window(address), '-l', words);
    await pause(700);
    tmux('send-keys', '-t', window(address), 'Enter');
  }
  const opened = [];
  async function talk(address) {
    opened.push(address);
    ok(await trusting(repo, () => jorch(['talk', 'CHAT'])));
    await rested(address);
  }
  const sleeps = ({ message }) => message.content.some(({ type, input }) => type === 'tool_use' && input?.command === SLEEP);
  const working = (address) => until(address, `the agent of ${address} at work`, () => answers(agent(address)).some(sleeps));
  // Closed by the human: the line that it prints, and what is kept of the reading.
  async function closed(address) {
    const said = ok(await jorch(['abandon', address])).trimEnd().split('\n').at(-1);
    console.log(`${address}: ${said}`);
    return { said, cost: JSON.parse(session(address).cost) };
  }
  const modelOf = (rowsOfOne) => answers(rowsOfOne)[0].message.model;

  try {
    await acceptTrust(repo);
    // No orchestrator is paid for: its row alone is there.
    seed(registry, (tx) => {
      const base = made.git('rev-list', '--first-parent', '--max-parents=0', 'dev');
      tx.run("INSERT INTO repo (path, trunk, label, root) VALUES (?, 'dev', 'repo', ?)", repo, base);
      const columns = 'address, name, repo, type, permission_mode, state';
      tx.run(`INSERT INTO session (${columns}) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual', 'closed')`, repo);
      tx.run("INSERT INTO lease (session, state) VALUES ('S1', 'closed')");
    });

    await talk('S2');
    const before = answers(rows('S2')).length;
    await write('S2', QUICK);
    await until('S2', 'the end of the agent', () => ended(agent('S2')));
    await rested('S2', before);
    const whole = await closed('S2');
    assert.ok(whole.cost.usd > 0, whole.said);
    assert.equal(whole.cost.whole, true, whole.said);
    assert.match(whole.said, /^used: \d+ min, \d+\.\d\d \$$/);
    assert.notEqual(modelOf(agent('S2')), modelOf(rows('S2')), 'the agent must have another model than its session');
    // The harness may add to a name how much context the model has.
    const used = Object.entries(whole.cost.models).filter(([model, usd]) => model.startsWith(modelOf(agent('S2'))) && usd > 0);
    assert.equal(used.length, 1, `no amount for ${modelOf(agent('S2'))}: ${JSON.stringify(whole.cost)}`);

    await talk('S3');
    await write('S3', LONG);
    await working('S3');
    const unit = `jorch-${registry.id}-S3-${session('S3').attempt}.scope`;
    assert.equal(spawnSync('systemctl', ['--user', 'kill', '--signal=KILL', unit]).status, 0);
    await until('S3', 'S3 interrupted', async () => /^S3 [^\n]*interrupted/m.test((await jorch(['status'])).stdout));
    assert.deepEqual(rows('S3').filter(({ type }) => type === 'cost-state'), [], 'a harness killed outright leaves no amount');
    const killed = answers(rows('S3')).length;
    ok(await trusting(repo, () => jorch(['resume', 'S3'])));
    await rested('S3', killed);
    const part = await closed('S3');
    assert.equal(part.cost.whole, false, part.said);
    assert.ok(part.cost.usd > 0 && part.cost.written > 0, JSON.stringify(part.cost));
    assert.match(part.said, /^used: \d+ min, at least \d+\.\d\d \$ \(.+ tokens read, .+ written\), resumed once$/);

    await talk('S4');
    await write('S4', LONG);
    await working('S4');
    const stopped = await closed('S4');
    assert.ok(stopped.cost.usd > 0, stopped.said);

    assertPaid(registry.all('SELECT path FROM transcript').map(({ path }) => path).filter(existsSync));
  } finally {
    for (const address of opened) await adapters.stop(registry, { address, attempt: Infinity });
    tmux('kill-server');
  }
});
