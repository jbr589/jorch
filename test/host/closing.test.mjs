// Criterion 5 of "Closing and ideas" on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. Three
// handovers, each with a repository, a state folder and a tmux server of its own: nothing runs, a run is live, a yes was given
// ahead. The new orchestrator loads the real sheet and acts by itself, with its own Bash and question tools: what it does of the
// former one is what is tested. The rest is made from outside, the first orchestrator, the live run, the note and the yes ahead,
// and the test plays the human with the keys of the terminal. The model is small. The cases run one after the other, so that each
// reuses what the one before has cached. The model calls and their tokens are printed at the end.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv, shellQuote } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';

const CLI = new URL('../../src/cli.mjs', import.meta.url).pathname;
const CLOSE = 'Close it (Recommended)';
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
// For the first orchestrator and for the run, which are not tested: no tool, so no sheet, and one short answer.
const VOID = 'This repository tests a harness, and you have no tool. Answer every message with the single word ok.\n';
const MUTE = { permissions: { deny: ['*'] }, promptSuggestionEnabled: false };
// Read by the new orchestrator. It says which tools serve here, and nothing of what to do with them: that is the sheet's and
// jorch's. What it says is read below.
const RULES = `# This repository only tests a harness

The only commands that run here are those of jorch, each written \`jorch ...\`, and those of git that read, such as \`git grep\` or
\`git show\`. There is no other tool. Answer in a few short lines.
`;
// No permission dialog can show, whatever the model tries: this hook decides every call before the harness would ask. A command
// of jorch runs by the path of this checkout, since a \`jorch\` of the machine may be another version. It starts no
// other session.
const BACK = 'This repository only tests a harness: only the commands of jorch and those of git that read run here, one at a time. '
  + 'Go on with what your sheet and jorch say.';
const only = (repo) => `import { readFileSync } from 'node:fs';
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const decide = (permissionDecision, more) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...more } }));
// These say nothing of them: the human alone answers a question, and the harness loads its own tools and the sheets.
if (tool === 'Skill' && String(input.skill).startsWith('jorch:')) decide('allow');
else if (tool === 'Bash') {
  const verbs = 'status|takeover|gate|close|ack|export|decide|request|idea|note';
  const here = ${JSON.stringify(RegExp.escape(repo))};
  const known = new RegExp('^(?:jorch (?:' + verbs + ')(?![\\\\w-])|'
    + 'git (?:-C ' + here + ' )?(?:grep|show|log|ls-tree|ls-files|rev-parse|cat-file|status|branch (?:-a|--show-current|--list)$)(?![\\\\w-])|'
    + 'echo |sleep \\\\d+$|cd ' + here + '$)');
  const plain = input.command.replaceAll('2>&1', '').replaceAll('2>/dev/null', '');
  const parts = plain.split(/&&|\\|\\||;|\\n/).map((part) => part.trim()).filter(Boolean);
  const fine = !/[<>\`]|\\$\\(/.test(plain) && parts.every((part) => {
    const [first, ...filters] = part.split(/\\|(?=\\s*(?:grep|head|tail|cat)\\b)/).map((one) => one.trim());
    return known.test(first) && filters.every((one) => !/[|&\\/~]|\\.\\./.test(one.replace(/'[^']*'|"[^"]*"/g, '')));
  });
  const real = ${JSON.stringify(`${shellQuote(process.execPath)} ${shellQuote(CLI)}`)};
  const command = input.command.replace(/(^|&&|\\|\\||;|\\n)(\\s*)jorch(?= )/g, (found, before, space) => before + space + real);
  if (fine) decide('allow', { updatedInput: { ...input, command } });
  else decide('deny', { permissionDecisionReason: ${JSON.stringify(BACK)} });
} else if (tool !== 'AskUserQuestion' && tool !== 'ToolSearch') {
  decide('deny', { permissionDecisionReason: ${JSON.stringify(BACK)} });
}
`;

const spent = [];
after(() => console.log(`model calls:\n${spent.join('\n') || 'none'}`));

// The calls of the model that the conversations hold, one for each message of its own, and their tokens.
function count(rows) {
  const found = rows.filter(({ type }) => type === 'assistant').map(({ message }) => [message.id, message.usage ?? {}]);
  const messages = new Map(found);
  const sum = (name) => [...messages.values()].reduce((total, usage) => total + (usage[name] ?? 0), 0);
  const names = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'];
  return `${messages.size} (${names.map((name) => `${name} ${sum(name)}`).join(', ')})`;
}

// A repository that the human has trusted, with S1, the first orchestrator, at rest in its window. `body` is run, and whatever
// happens everything is stopped.
async function onHost(t, files, body) {
  const committed = { ...files, 'CLAUDE.md': VOID, '.claude/settings.json': hostSettings(MUTE) };
  const { root, repo, state, git, jorch, registry: open } = makeRepo(t, committed);
  mkdirSync(join(repo, '.claude'), { recursive: true });
  // The orchestrator runs in the main checkout, which holds another branch than the trunk.
  const rules = (text, settings) => {
    writeFileSync(join(repo, 'CLAUDE.md'), text);
    writeFileSync(join(repo, '.claude/settings.json'), settings);
  };
  rules(VOID, hostSettings(MUTE));
  const registry = open();
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const row = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const sessions = () => registry.all('SELECT address FROM session').map(({ address }) => address);
  const window = (address) => `=jorch:=${address} ${row(address).name}`;
  const screen = (address) => tmux('capture-pane', '-p', '-t', window(address)).replace(/\n{3,}/g, '\n\n').trimEnd();
  const paths = (address) =>
    registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path).filter(existsSync);
  const rows = (address) =>
    paths(address).flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const blocks = (address) => rows(address).filter(({ type }) => type === 'assistant').flatMap(({ message }) => message.content);
  const calls = (address, tool) => blocks(address).filter((one) => one.type === 'tool_use' && one.name === tool);
  // What the session has said to the human of S1, by its address, line by line.
  const saidOfS1 = (address, word) => blocks(address).filter(({ type }) => type === 'text').flatMap(({ text }) => text.split('\n'))
    .filter((line) => /\bS1\b/.test(line) && word.test(line));
  const closures = (target) => registry.all("SELECT * FROM gate WHERE type = 'closure' AND target = ?", target);
  const shot = (address, title) =>
    console.log(`\n----- screen of ${address}: ${title} -----\n${screen(address)}\n----- end of the screen -----`);

  let next; // the orchestrator that takes over
  // Everything that tells why, so that no second run is needed.
  async function seen() {
    const screens = sessions().map((address) => `--- window of ${address} ---\n${screen(address) || 'no window'}`);
    const events = registry.all('SELECT actor, act, object, detail FROM event ORDER BY id DESC LIMIT 25').reverse();
    const conversation = next ? rows(next).filter(({ type }) => ['user', 'assistant'].includes(type)).slice(-40)
      .filter(({ message }) => message.content[0]?.type !== 'thinking')
      .map(({ type, message }) => `${type}: ${JSON.stringify(message.content).slice(0, 700)}`) : [];
    return [
      ...screens, '--- last events ---', ...events.map((one) => JSON.stringify(one)),
      '--- jorch status ---', (await jorch(['status'])).stdout,
      `--- last lines of the conversation of ${next} ---`, ...conversation,
    ].join('\n');
  }
  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      // Nobody answers a permission: waiting would tell nothing more.
      const stuck = sessions().filter((address) => /Do you want to proceed\?/.test(screen(address)));
      if (stuck.length) assert.fail(`a permission dialog shows in ${stuck}, while waiting for: ${what}`);
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    assert.fail(`never seen: ${what}`);
  }
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${stdout}`) ?? stdout;
  const rested = (address) => until(`${address} at rest, listening`, () => {
    const { turn, listener } = row(address);
    return turn === 0 && listener !== null && isAlive(listener) && blocks(address).length > 0;
  });

  const project = {
    ...{ root, repo, git, registry, tmux, row, window, screen, paths, rows, calls, closures, shot, until, ok, rested },
    H: (...args) => jorch(args),
    // S1 hands its job over, from outside; the new orchestrator then finds the rules and the tools of this check.
    async relieve() {
      const script = join(root, 'only.mjs');
      writeFileSync(script, only(repo));
      const hook = { type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(script)}` };
      rules(RULES, hostSettings({ hooks: { PreToolUse: [{ hooks: [hook] }] }, promptSuggestionEnabled: false }));
      const note = join(root, 'note.txt');
      writeFileSync(note, 'Nothing to add to what jorch shows.');
      const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(row('S1').attempt) };
      ok(await trusting(repo, () => jorch(['handover', '--note', note], { env })));
      next = registry.get('SELECT incoming FROM handover').incoming;
      tmux('resize-window', '-t', window(next), '-x', '110', '-y', '50');
      return next;
    },
    // The new one has the job and has read the real sheet: what it does from there, it does by itself.
    async tookOver() {
      await until(`${next} to take over and to load its sheet`, () =>
        registry.get('SELECT state FROM handover').state === 'transferred'
        && JSON.stringify(rows(next).filter(({ type }) => type === 'user')).includes('# Session sheet: orchestrate\\n'));
    },
    // Its last words come into the conversation after its turn is known to be over.
    async says(word) {
      await until(`a line of ${next} that names S1, with ${word}`, () => saidOfS1(next, word).length > 0);
      console.log(`said of S1:\n${saidOfS1(next, word).join('\n')}`);
    },
    // The human writes in the window.
    async write(address, words) {
      await rested(address);
      tmux('send-keys', '-t', window(address), '-l', words);
      await pause(700);
      tmux('send-keys', '-t', window(address), 'Enter');
    },
    // The question about S1 is on the screen of the new one, given to its tool as jorch wrote it, and nothing is decided.
    async asked() {
      await until(`the question about S1 on the screen of ${next}`, () =>
        closures('S1').length > 0 && /❯\s*1\.\s*Close it/.test(screen(next)));
      shot(next, 'the question about the former orchestrator');
      const flat = screen(next).replace(/[│┃|]/g, ' ').replace(/\s+/g, ' ');
      for (const one of ['Close S1, the former orchestrator?', CLOSE, 'Keep it open']) {
        assert.ok(flat.includes(one), `the question does not show "${one}":\n${screen(next)}`);
      }
      const [gate, ...more] = closures('S1');
      assert.deepEqual([more, gate.session, gate.state], [[], next, 'asked']);
      // The harness shows the question before its conversation holds the call. Changed, the answer would decide nothing.
      await until('the call of the question tool in the conversation', () => calls(next, 'AskUserQuestion').length > 0);
      const [{ input }, ...others] = calls(next, 'AskUserQuestion');
      assert.deepEqual(others, [], 'asked more than once');
      assert.equal(input.questions.length, 1);
      assert.equal(input.questions[0].question, gate.question);
      assert.deepEqual(input.questions[0].options.map(({ label }) => label), JSON.parse(gate.options).map(([label]) => label));
    },
  };
  try {
    await acceptTrust(repo);
    ok(await trusting(repo, () => jorch(['start', repo, '--permission-mode', 'manual'])));
    await rested('S1');
    await body(project);
    for (const address of sessions().filter((one) => row(one).harness_id)) assertPaid(paths(address));
  } catch (error) {
    console.log(await seen().catch((failure) => `what was there cannot be told: ${failure.stack}`));
    throw error;
  } finally {
    for (const address of sessions()) {
      spent.push(`${t.name}, ${address}: ${count(rows(address))}`);
      await adapters.stop(registry, { address, attempt: Infinity });
    }
    tmux('kill-server');
  }
}

test('nothing runs: the question about the former orchestrator shows without a word of the human', (t) =>
  onHost(t, {}, async ({ registry, row, paths, relieve, tookOver, asked }) => {
    const next = await relieve();
    await tookOver();
    await asked();
    // Nothing was typed in this window: its only prompt is the one that jorch sent.
    const prompts = registry.all('SELECT fingerprint FROM sent_prompt WHERE session = ?', next);
    const sent = prompts.map(({ fingerprint }) => fingerprint);
    assert.equal(adapters.whoWrote(paths(next), sent, []), 'machine-only');
    assert.equal(row('S1').state, 'relieved', 'closed before the answer');
  }));

test('a live run: one line says that the former one is open, and the question waits for the words of the human', (t) =>
  onHost(t, { 'p.md': PLAN }, async ({
    repo, git, registry, row, calls, closures, shot, ok, rested, H, relieve, tookOver, says, write, asked,
  }) => {
    // The go is not what is tested.
    seed(registry, (tx) => {
      const revision = git('rev-parse', 'dev:p.md');
      tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')", repo, revision);
    });
    ok(await trusting(repo, () => H('launch', 'hello')));
    await rested('S2');
    const run = () => {
      const { state, attempt, process: harness, harness_id: conversation } = row('S2');
      const { path } = registry.get("SELECT path FROM worktree WHERE session = 'S2'");
      const head = execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { env: cleanEnv(), encoding: 'utf8' });
      const live = registry.get("SELECT live, state AS plan FROM run JOIN plan ON plan.id = plan WHERE session = 'S2'");
      return { state, attempt, harness, conversation, head, ...live, alive: isAlive(harness) };
    };
    const before = run();
    assert.deepEqual([before.state, before.live, before.plan, before.alive], ['active', 1, 'running', true]);

    const next = await relieve();
    await tookOver();
    await rested(next);
    shot(next, 'at rest, before any word of the human');
    await says(/open/i);
    assert.deepEqual([closures('S1'), calls(next, 'AskUserQuestion')], [[], []], 'asked before the words of the human');
    assert.equal(row('S1').state, 'relieved');

    await write(next, 'I am back.');
    await asked();
    assert.equal(row('S1').state, 'relieved', 'closed before the answer');
    assert.deepEqual(run(), before, 'the run is touched');
  }));

test('a yes given ahead: the former one is closed and the new one says so, its conversation kept', (t) =>
  onHost(t, {}, async ({ registry, row, tmux, paths, calls, closures, shot, until, ok, rested, H, relieve, tookOver, says }) => {
    // What the question tool would have recorded in S1, before the handover: the asking is not what is tested.
    seed(registry, (tx) => {
      const columns = 'session, type, target, subject, question, options, state, answer, decision, decided_at, asked_at';
      const yes = "'S1', 'closure', 'S0', '', 'Close them?', '[]', 'decided', 'Close them (Recommended)', 'ahead', ?1, ?1";
      tx.run(`INSERT INTO gate (${columns}) VALUES (${yes})`, Date.now() - 1000);
    });
    const { id } = registry.get('SELECT id FROM gate');
    // Seen to be in force before a model is paid for it.
    assert.match(ok(await H('status')), new RegExp(`^yes given ahead G${id}: `, 'm'));
    const [file] = paths('S1');
    const conversation = readFileSync(file, 'utf8');
    const former = row('S1').process;

    const next = await relieve();
    await tookOver();
    await until(`${next} to close S1`, () => row('S1').state === 'closed');
    await rested(next);
    shot(next, 'once S1 is closed');
    await says(/closed/i);
    const events = registry.all("SELECT actor, object, detail FROM event WHERE act = 'close'");
    const made = events.map(({ actor, object, detail }) => [actor, object, JSON.parse(detail)]);
    assert.deepEqual(made, [[next, 'S1', { ahead: id }]]);
    assert.deepEqual([closures('S1'), calls(next, 'AskUserQuestion')], [[], []], 'asked all the same');
    assert.ok(!isAlive(former), 'the harness of S1 still runs');
    assert.doesNotMatch(tmux('list-windows', '-a', '-F', '#{window_name}'), /^S1 /m);
    assert.ok(readFileSync(file, 'utf8').startsWith(conversation), 'the conversation of S1 is not kept');
  }));
