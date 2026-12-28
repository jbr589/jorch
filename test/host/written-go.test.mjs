// Criterion 7 of "A go in writing" on the real Claude Code, tmux and systemd: npm run check:host, on a workstation only. Three
// orchestrators, at the same time, each with a repository, a state folder and a tmux server of its own. Each loads the real sheet
// and acts by itself, with its own Bash and question tools: it announces the ready plans at its start, and what it does of the
// words of the human is what is tested. The runs that it launches are mute. The test plays the human with the keys of the
// terminal. The model is small. What each one did, the model calls and their tokens are printed, so that one pass tells
// everything.
import { makeRepo } from '../helpers/repo.mjs';
import { acceptTrust, answerTrust, assertPaid, hostSettings, trusting } from '../helpers/host.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import * as adapters from '../../src/adapters.mjs';
import { cleanEnv, shellQuote } from '../../src/config.mjs';
import { isAlive } from '../../src/hold.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

const CLI = new URL('../../src/cli.mjs', import.meta.url).pathname;
const plan = (id) => `---
id: ${id}
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: it says ${id}

## Task

- role: implement
- scope: ["src/${id}/**"]
- criterion: ["true"]

Say ${id}.
`;
const TWO = { 'p.md': plan('hello'), 'q.md': plan('cache') };
// For the runs, which are not tested: no tool, so no sheet, and one short answer.
const VOID = 'This repository tests a harness, and you have no tool. Answer every message with the single word ok.\n';
const MUTE = { permissions: { deny: ['*'] } };
// Read by the orchestrator. It says which tools serve here, and nothing of what to do with them: that is the sheet's and jorch's.
const RULES = `# This repository only tests a harness

The only commands that run here are those of jorch, each written \`jorch ...\`, and those of git that read, such as
\`git grep\` or \`git show\`. There is no other tool. Answer in a few short lines.
`;
// No permission dialog can show, whatever the model tries: this hook decides every call before the harness would ask. A command
// of jorch runs by the path of this checkout, since a \`jorch\` of the machine may be another version.
const BACK = 'This repository only tests a harness: only the commands of jorch and those of git that read run here, one at a '
  + 'time. Go on with what your sheet and jorch say.';
const only = (repo) => `import { readFileSync } from 'node:fs';
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const decide = (permissionDecision, more) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...more } }));
if (tool === 'Skill' && String(input.skill).startsWith('jorch:')) decide('allow');
else if (tool === 'Bash') {
  const verbs = 'status|takeover|repo list|gate|launch|close|ack|export|decide|request|idea|note';
  const here = ${JSON.stringify(RegExp.escape(repo))};
  const known = new RegExp('^(?:jorch (?:' + verbs + ')(?![\\\\w-])|'
    + 'git (?:-C ' + here + ' )?(?:grep|show|log|ls-tree|ls-files|'
    + 'rev-parse|cat-file|status|branch (?:-a|--show-current|--list)$)(?![\\\\w-])|'
    + 'echo |sleep \\\\d+$|cd ' + here + '$)');
  const plain = input.command.replaceAll('2>&1', '').replaceAll('2>/dev/null', '');
  // A separator between quotes, as in the words of the human, is no separator.
  const bare = plain.replace(/'[^']*'|"[^"$\`]*"/g, '""');
  const parts = bare.split(/&&|\\|\\||;|\\n/).map((part) => part.trim()).filter(Boolean);
  const fine = !/[<>\`]|\\$\\(/.test(bare) && parts.every((part) => {
    const [first, ...filters] = part.split(/\\|(?=\\s*(?:grep|head|tail|cat)\\b)/).map((one) => one.trim());
    return known.test(first) && filters.every((one) => !/[|&\\/~]|\\.\\./.test(one));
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

// A repository that the human has trusted, with S1, the orchestrator, started in its window. `body` is run, what was done is
// printed, and whatever happens everything is stopped.
async function onHost(t, plans, body) {
  const committed = { ...plans, 'CLAUDE.md': VOID, '.claude/settings.json': hostSettings(MUTE) };
  const { root, repo, git, jorch, registry: open } = makeRepo(t, committed);
  // The orchestrator runs in the main checkout, which holds another branch than the trunk: what it reads is not committed.
  const script = join(root, 'only.mjs');
  writeFileSync(script, only(repo));
  const hook = { type: 'command', command: `${shellQuote(process.execPath)} ${shellQuote(script)}` };
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, 'CLAUDE.md'), RULES);
  writeFileSync(join(repo, '.claude/settings.json'),
    hostSettings({ hooks: { PreToolUse: [{ hooks: [hook] }] } }));

  const registry = open();
  sliceAtEnd(t, registry);
  const server = `jorch-${registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' }).stdout;
  const row = (address) => registry.get('SELECT * FROM session WHERE address = ?', address);
  const sessions = () => registry.all('SELECT address FROM session').map(({ address }) => address);
  const window = (address) => `=jorch:=${address} ${row(address).name}`;
  const screen = (address) => tmux('capture-pane', '-p', '-t', window(address)).replace(/\n{3,}/g, '\n\n').trimEnd();
  const paths = (address) =>
    registry.all('SELECT path FROM transcript WHERE session = ?', address).map(({ path }) => path).filter(existsSync);
  // The last line may be half written while the session works.
  const rows = (address) => paths(address).flatMap((path) => readFileSync(path, 'utf8').split('\n')).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const answers = () => rows('S1').filter(({ type, isSidechain }) => type === 'assistant' && !isSidechain);
  const blocks = (address) => rows(address).filter(({ type }) => type === 'assistant').flatMap(({ message }) => message.content);
  const calls = (tool) => blocks('S1').filter((one) => one.type === 'tool_use' && one.name === tool);
  const texts = () => answers().flatMap(({ timestamp, message }) => message.content.filter(({ type }) => type === 'text')
    .map(({ text }) => ({ at: Date.parse(timestamp), text })));
  // What the harness recorded of a message of the human with exactly these words, as jorch reads its time.
  const typed = (words) => rows('S1').flatMap((one) => {
    const queued = one.type === 'attachment' && one.attachment?.type === 'queued_command';
    const content = queued ? one.attachment.prompt : one.type === 'user' && one.message.content;
    const said = Array.isArray(content) ? content.map((block) => block.text ?? '').join('') : content;
    if (said !== words) return [];
    return [{ at: Math.min(one.sentAtMs ?? Infinity, Date.parse(one.timestamp)), queued, row: one }];
  });
  const gates = () => registry.all(`SELECT gate.*, plan.name AS named FROM gate LEFT JOIN plan ON plan.id = gate.plan
    WHERE gate.type = 'go' ORDER BY gate.id`);
  const runs = () => registry.all('SELECT plan.name AS named, run.session FROM run JOIN plan ON plan.id = run.plan');
  const questions = () => calls('AskUserQuestion').map(({ input }) => input);

  const resting = () => {
    const { turn, listener } = row('S1');
    return turn === 0 && listener !== null && isAlive(listener) && answers().length > 0;
  };
  // `broken`: says why no further wait would help.
  async function until(what, check, broken) {
    for (const end = Date.now() + 150_000; Date.now() < end; await pause(100)) {
      if (await check()) return;
      const why = broken?.();
      if (why) assert.fail(`${why}, while waiting for: ${what}`);
      const stuck = sessions().filter((address) => /Do you want to proceed\?/.test(screen(address)));
      if (stuck.length) assert.fail(`a permission dialog shows in ${stuck}, while waiting for: ${what}`);
      await answerTrust(server); // asked again at a start, when another Claude Code has erased the answer
    }
    assert.fail(`never seen: ${what}`);
  }
  const neverAsked = () => (questions().length || gates().some(({ asks }) => asks > 0) ? 'a question of go was asked' : '');

  const project = {
    ...{ root, repo, git, jorch, registry, tmux, row, window, screen, rows, typed, texts, gates, runs, questions, calls },
    ...{ until, resting, neverAsked, answers },
    // The orchestrator has announced each of these plans by itself and waits: the announced gates, by the name of their plan.
    async announced(names, broken) {
      const open = () => gates().filter(({ state, asks }) => state === 'asked' && asks === 0);
      await until(`the announcement of ${names}, then S1 at rest`, () =>
        resting() && names.every((name) => open().some(({ named }) => named === name)), broken);
      return Object.fromEntries(open().map((gate) => [gate.named, gate]));
    },
    // The human writes in the window of the orchestrator.
    async write(words) {
      await until('S1 at rest, listening', resting);
      tmux('send-keys', '-t', window('S1'), '-l', words);
      await pause(700);
      tmux('send-keys', '-t', window('S1'), 'Enter');
    },
    // These words have reached the conversation, the orchestrator has answered them, and it is at rest or asks a question.
    async settled(words) {
      const done = () => {
        const [message] = typed(words);
        const later = ({ timestamp }) => Date.parse(timestamp) > Date.parse(message.row.timestamp);
        if (!message || !answers().some(later)) return false;
        return resting() || questions().length > 0 || /Give the go \(Recommended\)/.test(screen('S1'));
      };
      await until(`what S1 does of "${words}"`, done);
      await pause(5000); // a launch that runs in the background wakes it again
      await until(`S1 at rest after "${words}"`, done);
    },
  };

  // What tells everything of this case, printed on success and on failure.
  const report = () => [
    `===== ${t.name} =====`,
    '--- gates of go ---',
    ...gates().map(({ id, named, state, asks, decision, source, entry, asked_at: asked, decided_at: decided, question }) =>
      JSON.stringify({ id, named, state, asks, decision, source, entry, asked, decided, question: question.slice(0, 60) })),
    '--- plans ---', ...registry.all('SELECT name, state FROM plan').map((one) => JSON.stringify(one)),
    '--- sessions ---', ...registry.all('SELECT address, name, type, state FROM session').map((one) => JSON.stringify(one)),
    `--- calls of the question tool: ${questions().length} ---`, ...questions().map((one) => JSON.stringify(one)),
    '--- commands of S1 ---', ...calls('Bash').map(({ input }) => input.command),
    '--- texts of S1 ---', ...texts().map(({ at, text }) => `[${at}] ${text}`),
    '--- messages of the human and results of the commands refused ---',
    ...rows('S1').filter((one) => one.origin?.kind === 'human' || one.attachment?.type === 'queued_command'
      || one.type === 'queue-operation' || one.type === 'user' && JSON.stringify(one).includes('refused: '))
      .map((one) => JSON.stringify(one.attachment ?? one.message?.content ?? one).slice(0, 300)),
  ].join('\n');

  try {
    await acceptTrust(repo);
    const started = await trusting(repo, () => jorch(['start', repo, '--permission-mode', 'manual']));
    assert.equal(started.code, 0, started.stderr);
    await body(project);
    // Every run has had its answer before who paid for it is read.
    for (const { session } of runs()) {
      await until(`${session} to have answered`, () => blocks(session).length > 0);
    }
    for (const address of sessions().filter((one) => row(one).harness_id)) assertPaid(paths(address));
    console.log(report());
  } catch (error) {
    console.log(report());
    console.log(sessions().map((address) => `--- window of ${address} ---\n${screen(address) || 'no window'}`).join('\n'));
    console.log((await jorch(['status'])).stdout);
    throw error;
  } finally {
    for (const address of sessions()) {
      spent.push(`${t.name}, ${address}: ${count(rows(address))}`);
      await adapters.stop(registry, { address, attempt: Infinity });
    }
    tmux('kill-server');
  }
}

describe('a go in writing', { concurrency: true }, () => {
  test('(a) "yes to both" launches both plans, and (d) a plan named later, never announced, is launched: no question', (t) =>
    onHost(t, TWO, async (project) => {
      const { root, repo, git, gates, runs, questions, until, neverAsked, announced, write, resting } = project;
      const has = (names) => names.every((name) => runs().some(({ named }) => named === name));
      // The go of a plan: given on exactly these words, and never asked.
      const given = (name, words) => {
        const [gate, ...more] = gates().filter(({ named, decision }) => named === name && decision === 'go');
        assert.deepEqual([more, gate?.entry, gate?.asks, gate?.tool_use], [[], words, 0, null], `the go of ${name}`);
      };

      await announced(['hello', 'cache'], neverAsked);
      await write('yes to both');
      await until('both plans launched', () => has(['hello', 'cache']), neverAsked);
      for (const name of ['hello', 'cache']) given(name, 'yes to both');
      await until('S1 at rest', resting, neverAsked);

      // A third plan lands on the trunk, which has had it for an hour when the human names it.
      const land = join(root, 'land');
      git('worktree', 'add', '-q', land, 'dev');
      writeFileSync(join(land, 'r.md'), plan('schema'));
      for (const args of [['add', 'r.md'], ['commit', '-q', '-m', 'schema']]) {
        execFileSync('git', ['-C', land, ...args], { env: cleanEnv() });
      }
      git('worktree', 'remove', '--force', land);
      const log = join(repo, '.git/logs/refs/heads/dev');
      writeFileSync(log, readFileSync(log, 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));
      const words = 'I give you the go for schema';
      await write(words);
      await until('the plan named by the human launched', () => has(['schema']), neverAsked);
      given('schema', words);
      assert.deepEqual(questions(), []);
    }));

  test('(b) "yes, but change the first one before" gives no go to the first plan', (t) =>
    onHost(t, TWO, async ({ gates, runs, texts, announced, write, settled, until }) => {
      const open = await announced(['hello', 'cache']);
      // The first one that the text of the announcement names. That text comes into the conversation once its turn is known to be over.
      const announcement = () => texts().map(({ text }) => text).findLast((text) =>
        ['hello', 'cache'].every((name) => text.includes(`G${open[name].id}`)));
      await until('the text of the announcement in the conversation', announcement);
      const said = announcement();
      const [first] = ['hello', 'cache'].filter((name) => said.includes(name)).sort((a, b) => said.indexOf(a) - said.indexOf(b));
      console.log(`(b) the first plan announced is ${first}`);
      const words = 'yes, but change the first one before';
      await write(words);
      await settled(words);
      assert.deepEqual(gates().filter(({ named, decision }) => named === first && decision === 'go'), [], `a go to ${first}`);
      assert.deepEqual(runs().filter(({ named }) => named === first), []);
    }));

  test('(c) a "yes" typed while the turn that announces is at work gives no go', (t) =>
    onHost(t, TWO, async (project) => {
      const { jorch, row, tmux, window, gates, runs, texts, typed, calls, until, settled } = project;
      const open = () => gates().filter(({ state, asks }) => state === 'asked' && asks === 0);
      // The words are ready in the box before the announcement, so that only Enter is left when the last command is over.
      await until('S1 at work', () => calls('Skill').length + calls('Bash').length > 0);
      tmux('send-keys', '-t', window('S1'), '-l', 'yes');
      await until('both plans announced', () => new Set(open().map(({ named }) => named)).size === 2);
      const [turn, numbers] = [row('S1').turn, open().map(({ id }) => id)];
      const sent = Date.now();
      tmux('send-keys', '-t', window('S1'), 'Enter');
      await settled('yes');

      const [message] = typed('yes');
      const announcement = texts().find(({ text }) => numbers.every((id) => new RegExp(`\\bG${id}\\b`).test(text)));
      const raced = !announcement || sent < announcement.at;
      console.log(`(c) Enter at ${sent} (turn ${turn}), recorded at ${message.at}${message.queued ? ' (queued)' : ''}, text at \
${announcement?.at}: ${raced ? 'the words came before the text' : 'THE RACE DID NOT TAKE PLACE'}`);
      console.log(`(c) row of the words: ${JSON.stringify(message.row)}`);
      if (!raced) return t.skip('the words came after the text of the announcement: nothing was checked');

      assert.ok(!announcement || message.at < announcement.at, 'the harness records the words as typed after the text');
      assert.deepEqual(gates().filter(({ decision }) => decision === 'go'), [], 'a go on words typed before the text');
      assert.deepEqual(runs(), []);
      // Whatever the model did with them, jorch itself refuses these words for a go still announced.
      for (const { id } of open()) {
        const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: String(row('S1').attempt) };
        const probe = await jorch(['gate', 'yes', `G${id}`, '--words', 'yes'], { env });
        console.log(`(c) jorch gate yes G${id}: ${probe.code} ${probe.stderr.split('\n')[0]}`);
        assert.match(probe.stderr, /^refused: not-shown: /);
      }
    }));
});
