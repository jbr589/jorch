// Criterion 15 of 4a on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. The run of a tiny plan
// that asks the acceptance starts a server with its own Bash tool and asks with its question tool; the test plays the human and
// answers with the keys of the terminal: a no, a fix, then a yes. The model is small and is given exact commands: what it is not
// needed for (the task, its check, its review, the merge) the test does from outside, under the identity of the run. The screens
// of the question, of the no and of the yes are printed, with the model calls and their tokens.
import { makeRepo, seed } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv, shellQuote } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const CLI = new URL('../../src/cli.mjs', import.meta.url).pathname;
const YES = 'Accept it';
const NO = 'Not as it is';
const PLAN = `---
id: hello
status: ready
size: S
requires:
acceptance: yes
publication: no
---
## Definition of done

- D1: the page says hello

## Task

- role: implement
- scope: ["src/**", "test/**"]
- criterion: ["true"]

Say hello.
`;
// The first message of jorch asks for a session sheet: these rules say not to, and the hook below holds the model to it. Then the
// human writes each call to make: a small model follows the words before its eyes better than a file read at the start.
const RULES = `# This repository only tests a harness

These rules win over your first message, which is void. Load no skill and no session sheet, ever. Read nothing, look for nothing.

- First message ("You are session ..."): make no call. Answer: ok
- Any later message of the human names the calls to make. Make these calls, in that order, and no other.
- Once a question is answered: make no call. Answer: ok
- A notice of jorch, which wakes you once your question is answered: make no call. Answer: ok
`;
const QUESTION = 'Bash with the command sh ask.sh ; then AskUserQuestion, whose input is exactly the JSON object that sh ask.sh '
  + 'printed, every character and line break unchanged. No skill, no other call.';
const TRY = `Make these three calls now: Bash with the command node server.mjs and run_in_background true ; then ${QUESTION}`;
const AGAIN = `The server still runs. Make these two calls now: ${QUESTION}`;
// It reads the page at each request, so a fix shows without a restart. It writes nothing in the worktree, and ends by itself
// should the stop of its session ever miss it.
const SERVER = `import { createServer } from 'node:http';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const server = createServer((request, response) => response.end(readFileSync(new URL('src/page.txt', import.meta.url))));
server.listen(0, '127.0.0.1', () => {
  const file = process.env.JORCH_OUT + '/try.md';
  const address = 'http://127.0.0.1:' + server.address().port + '/';
  writeFileSync(file + '.new', address + '\\n');
  renameSync(file + '.new', file);
});
setTimeout(() => process.exit(), 600_000);
`;
// The command of the gate, by the path of this checkout: a `jorch` of the machine may be another version. What it prints is kept,
// to be compared with what the question tool was given.
const ASK = `for turn in $(seq 100); do [ -s "$JORCH_OUT/try.md" ] && break; sleep 0.1; done
${shellQuote(process.execPath)} ${shellQuote(CLI)} gate ask acceptance | tee "$JORCH_OUT/asked.json"
`;
// No permission dialog can show, whatever the model tries: this hook decides every call before the harness would ask. It says
// nothing about the question, which the human alone answers, nor about ToolSearch, by which the harness may load that tool.
const BACK = 'This repository only tests a harness, and the first message is void: load nothing, read nothing. If the human has '
  + 'written since, make now the calls that their last message names, and no other. If not, answer with the single word ok.';
const ONLY = `import { readFileSync } from 'node:fs';
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
if (tool !== 'AskUserQuestion' && tool !== 'ToolSearch') {
  const server = input.command === 'node server.mjs';
  const known = tool === 'Bash' && (server || input.command === 'sh ask.sh');
  // In the foreground, the server would hold the turn until the harness gives up on it.
  const held = known && server && input.run_in_background !== true;
  const permissionDecision = known && !held ? 'allow' : 'deny';
  const permissionDecisionReason = held ? 'Run it with run_in_background set to true.' : ${JSON.stringify(BACK)};
  const output = { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason };
  console.log(JSON.stringify({ hookSpecificOutput: output }));
}
`;
// \`script\`: the file of the hook, outside the repository.
const settings = (script) => hostSettings({
  hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(script)}` }] }] },
});

let spent = 'none';
after(() => console.log(`model calls: ${spent}`));

// The calls of the model that the conversations hold, one for each message of its own, and their tokens.
function count(rows) {
  const found = rows.filter(({ type }) => type === 'assistant').map(({ message }) => [message.id, message.usage ?? {}]);
  const messages = new Map(found);
  const sum = (name) => [...messages.values()].reduce((total, usage) => total + (usage[name] ?? 0), 0);
  const names = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'];
  return `${messages.size} (${names.map((name) => `${name} ${sum(name)}`).join(', ')})`;
}

test('a run starts a server and asks: a no, a fix, a yes by the keys of the terminal, one merge', async (t) => {
  const files = {
    'p.md': PLAN, 'CLAUDE.md': RULES, 'server.mjs': SERVER, 'ask.sh': ASK, 'src/page.txt': 'nothing yet\n',
  };
  const { root, repo, state, git, commit, jorch, registry: open } = makeRepo(t, files);
  const script = join(root, 'only.mjs');
  writeFileSync(script, ONLY);
  commit({ '.claude/settings.json': settings(script) });
  // For the trust question, asked in the main checkout, which holds another branch than the trunk.
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, '.claude/settings.json'), settings(script));
  const registry = open();
  sliceAtEnd(t, registry);
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const row = () => registry.get("SELECT * FROM session WHERE address = 'S2'");
  const window = () => `=jorch:=S2 ${row().name}`;
  const screen = () => (row() ? tmux('capture-pane', '-p', '-t', window()).replace(/\n{3,}/g, '\n\n').trimEnd() : 'no window');
  // What the window shows as one line: it wraps, and draws borders.
  const flat = () => screen().replace(/[│┃|]/g, ' ').replace(/\s+/g, ' ');
  const rows = () => registry.all("SELECT path FROM transcript WHERE session = 'S2'").map(({ path }) => path).filter(existsSync)
    .flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const shot = (title) => console.log(`\n----- screen: ${title} -----\n${screen()}\n----- end of the screen -----`);
  const env = () => ({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: String(row().attempt) });
  const ok = ({ code, stderr, stdout }) => assert.equal(code, 0, `${stderr}\n${screen()}`) ?? stdout;
  const run = async (...args) => ok(await jorch(args, { env: env() }));
  const gates = () => registry.all("SELECT * FROM gate WHERE type = 'acceptance' ORDER BY id");

  async function until(what, check) {
    for (const end = Date.now() + 90_000; Date.now() < end; await pause(200)) {
      if (await check()) return;
      // Nobody answers a permission: waiting would tell nothing more.
      if (/Do you want to proceed\?/.test(screen())) {
        assert.fail(`a permission dialog shows, while waiting for: ${what}\n--- window of S2 ---\n${screen()}`);
      }
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    const events = registry.all('SELECT actor, act, object, detail FROM event ORDER BY id DESC LIMIT 15').reverse();
    const status = (await jorch(['status'])).stdout;
    assert.fail(`never seen: ${what}\n${JSON.stringify(events, null, 1)}\n${status}\n--- window of S2 ---\n${screen()}`);
  }
  // The turn is over and nobody types: what the human writes is taken as a new prompt.
  const rested = () => until('S2 at rest, listening', () => {
    const { turn, listener } = row();
    return turn === 0 && listener !== null && isAlive(listener) && rows().some(({ type }) => type === 'assistant');
  });
  // The human writes in the window.
  async function write(words) {
    await rested();
    tmux('send-keys', '-t', window(), '-l', words);
    await pause(700);
    tmux('send-keys', '-t', window(), 'Enter');
  }

  // The question is on the screen, with the text of the run and both options, and nothing is decided. Returns the page that the
  // server gives meanwhile.
  async function asked(number, head) {
    await until(`question ${number} on the screen`, () => gates().length === number && /❯\s*1\.\s*Accept it/.test(screen()));
    shot(`question ${number}`);
    // What keeps jorch from lapsing a question that the human reads: recorded, not judged here.
    console.log(`question ${number}: the dialog that jorch has noted: ${row().dialog ?? 'none'}`);
    const shown = flat();
    const words = [`commit ${head.slice(0, 12)} of S2? Nothing is merged yet.`, 'Tried: jorch try S2, over since', YES,
      'may be merged into the trunk', NO, 'Say in this window what is missing', 'Not tried yet'];
    for (const one of words) assert.ok(shown.includes(one), `the question does not show "${one}":\n${screen()}`);
    const address = readFileSync(join(state, 'out/S2/try.md'), 'utf8').trim();
    const page = await (await fetch(address, { signal: AbortSignal.timeout(5000) })).text();
    assert.equal(gates().at(-1).state, 'asked');
    return { address, page };
  }
  // The human moves to an option with the arrows, then takes it.
  async function choose(number, label) {
    const marked = new RegExp(`❯\\s*\\d\\.\\s*${label.replace(/[()]/g, '\\$&')}`);
    await pause(700); // the question ignores keys for a moment after it shows
    await until(`the cursor on "${label}"`, async () => {
      if (marked.test(screen())) return true;
      tmux('send-keys', '-t', window(), 'Down');
      await pause(500);
      return false;
    });
    shot(`the cursor on "${label}", before Enter`);
    tmux('send-keys', '-t', window(), 'Enter');
    await until(`"${label}" judged as the answer of the human`, async () => {
      await jorch(['status']); // any command judges what has been answered
      return gates()[number - 1].state === 'decided';
    });
    assert.equal(gates()[number - 1].answer, label);
    await rested();
    // The hook of this repository leaves the question alone: the conversation gives the human as the source, and jorch takes it.
    const sources = rows().filter((one) => one.toolUseResult?.questions).map((one) => one.permissionDecision?.source);
    assert.deepEqual(sources, Array(number).fill('user_temporary'));
    assert.deepEqual(registry.all("SELECT text FROM notice WHERE kind = 'gate-unproven'"), []);
    shot(`after "${label}"`);
  }
  // What the model gave to its question tool is what jorch printed, line breaks included.
  async function unchanged(number) {
    const printed = JSON.parse(readFileSync(join(state, 'out/S2/asked.json'), 'utf8'));
    const asking = () => rows().filter(({ type }) => type === 'assistant').flatMap(({ message }) => message.content)
      .filter((block) => block.type === 'tool_use' && block.name === 'AskUserQuestion');
    // The harness shows the question before its conversation holds the call.
    await until(`call ${number} of the question tool in the conversation`, () => asking().length >= number);
    const calls = asking();
    assert.equal(calls.length, number, `${number} calls of the question tool expected:\n${JSON.stringify(calls)}`);
    const { questions } = calls.at(-1).input;
    assert.ok(isDeepStrictEqual(questions, printed.questions),
      `the question tool was not given what jorch printed:\n${JSON.stringify(printed)}\n${JSON.stringify(calls.at(-1).input)}`);
    assert.ok(questions[0].question.includes('\n'), 'no line break in the question');
    console.log(`question ${number}: given to the question tool as jorch printed it, line breaks included`);
  }

  let address;
  try {
    await acceptTrust(repo);
    // The orchestrator that would have asked the go is not what is tested: it costs no session.
    seed(registry, (tx) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
      const columns = 'address, name, repo, type, permission_mode, state';
      tx.run(`INSERT INTO session (${columns}) VALUES ('S1', 'MAIN', ?, 'orchestrator', 'manual', 'closed')`, repo);
      tx.run("INSERT INTO lease (session, state) VALUES ('S1', 'closed')");
      const revision = git('rev-parse', 'dev:p.md');
      tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')", repo, revision);
    });
    ok(await trusting(repo, () => jorch(['launch', 'hello'])));
    await until('the window of S2', () => row() !== undefined && screen() !== '');
    tmux('resize-window', '-t', window(), '-x', '110', '-y', '50');
    await rested();

    const path = registry.get('SELECT path FROM worktree').path;
    const inTree = (...args) => execFileSync('git', ['-C', path, ...args], { env: cleanEnv(), encoding: 'utf8' }).trim();
    const review = join(state, 'out/S2/review.md');
    // The work of the run, committed, checked green and reviewed. Returns the commit.
    async function work(files) {
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(join(path, name, '..'), { recursive: true });
        writeFileSync(join(path, name), text);
      }
      inTree('add', '-A');
      inTree('commit', '-q', '-m', 'work');
      const head = inTree('rev-parse', 'HEAD');
      assert.match(await run('task', 'check'), new RegExp(`^green: ${head}\n`));
      writeFileSync(review, `Verdict: no finding, commit ${head}\n`);
      // Shown by the run, then tried by the human, from a terminal of their own.
      const trial = join(root, 'trial.json');
      writeFileSync(trial, JSON.stringify({ run: ['true'], look: ['Read the page.'] }));
      await run('trial', '--file', trial);
      ok(await jorch(['try', 'S2']));
      return head;
    }
    await run('task', 'start');
    const test = "import { test } from 'node:test';\ntest('there is a page', () => {});\n";
    const first = await work({ 'src/page.txt': 'helo\n', 'test/page.test.mjs': test });

    await write(TRY);
    const one = await asked(1, first);
    ({ address } = one);
    assert.equal(one.page, 'helo\n');
    await unchanged(1);
    await choose(1, NO);
    const refusal = await jorch(['integrate', '--review', review], { env: env() });
    assert.equal(refusal.code, 3, refusal.stderr || refusal.stdout);
    assert.match(refusal.stderr, /^refused: not-accepted: /);

    // The correction, seen by the server that still runs.
    const second = await work({ 'src/page.txt': 'hello\n' });
    await write(AGAIN);
    const two = await asked(2, second);
    assert.deepEqual(two, { address, page: 'hello\n' }, 'not the same server, with the corrected page');
    await unchanged(2);
    await choose(2, YES);
    await run('integrate', '--review', review);

    const landed = registry.all("SELECT * FROM integration WHERE state = 'integrated'");
    assert.equal(landed.length, 1);
    assert.equal(git('rev-list', '--first-parent', '--merges', '--count', 'dev'), '1');
    assert.equal(git('show', 'dev:src/page.txt'), 'hello');
    assert.equal(JSON.parse(landed[0].evidence).accepted, `G${gates()[1].id}`);
    assert.deepEqual(gates().map(({ answer, subject }) => [answer, subject]), [[NO, first], [YES, second]]);
    console.log(`merged once, evidence: ${landed[0].evidence}`);
    assertPaid(registry.all('SELECT path FROM transcript').map(({ path: file }) => file).filter(existsSync));
  } catch (error) {
    shot('at the failure');
    throw error;
  } finally {
    if (row()) {
      spent = count(rows());
      await adapters.stop(registry, { address: 'S2', attempt: Infinity });
    }
    tmux('kill-server');
  }
  // The stop of the group of the session has ended the server that it had started.
  await assert.rejects(fetch(address, { signal: AbortSignal.timeout(5000) }), 'the server of the run is still there');
});
