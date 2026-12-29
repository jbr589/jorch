// The harness, the window and the process group without tmux, systemd nor Claude Code. One file, three roles: the module that
// JORCH_ADAPTERS names, the process of the window (it runs the real pane.mjs) and the harness itself.
// A test uses `useFake`. This module is also loaded by jorch: it must not import repo.mjs, which cleans the environment.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { cleanEnv, loadAdapters, refuse, stateDir } from '../../src/config.mjs';
import { checkKey, checkMode, keyRivals, launchArgs } from '../../src/harness/claude-code.mjs';
import { groupName } from '../../src/runner/scope.mjs';
import { launchFile, markTab as realMarkTab, outDir } from '../../src/runner/tmux.mjs';
import { stopAtEnd } from './cleanup.mjs';

const SELF = fileURLToPath(import.meta.url);
const src = (name) => fileURLToPath(new URL(`../../src/${name}`, import.meta.url));

// ---- The interface of src/adapters.mjs ----

export {
  answeredBy, archive, callerConversation, contextSize, costOf, dialogWaits, effortRival, fingerprint, hasWords, humanSaid, isRules,
  QUESTION_LIMIT, readConversations, refusalIn, typedByHuman, typedSince, whoWrote,
} from '../../src/harness/claude-code.mjs';

export function preflight(repo, permissionMode, keyFile, warn) {
  // The one point of a launch before its reservation: a test stops two of them here, then lets them race.
  if (process.env.POINT === 'preflight:SIGSTOP') process.kill(process.pid, 'SIGSTOP');
  checkMode(permissionMode);
  if (keyFile) [checkKey(keyFile), ...keyRivals(repo)].filter(Boolean).forEach((text) => warn?.(text));
  const { preflight: code } = options(stateDir());
  if (code) refuse(code, 'the test said so');
  // As the real one: a folder that is gone is not one that somebody has approved.
  if (!existsSync(repo) || !isTrusted(repo)) refuse('not-trusted', `run claude once in ${repo} and accept its trust question`);
}

export function open(registry, session, { cwd, prompt, level }) {
  const group = { FAKE_GROUP: `${groupName(registry, session)}@${registry.dir}` };
  // Not run, but read by a test, with the files that it names.
  const real = JSON.stringify(launchArgs(session, outDir(registry, session.address), prompt, level).slice(0, -1));
  const command = [options(registry.dir).command ?? process.execPath, SELF, 'harness', session.harness_id ?? '', prompt, real];
  const file = launchFile(registry, session, { cwd, command, env: group });
  const args = [SELF, 'window', file, registry.dir];
  spawn(process.execPath, args, { cwd: '/', detached: true, stdio: 'ignore', env: cleanEnv(group) }).unref();
  return 'no window to look at';
}

// Every folder is approved, but those of the option `untrusted`.
export const isTrusted = (repo) => !options(stateDir()).untrusted?.includes(repo);

export { takeFailure, wasKilled } from '../../src/runner/tmux.mjs';

// The tmux of the fake: it only says what it would show.
export const show = (registry, session) => console.log(`window of ${session.address}-${session.attempt}`);

// No tab to mark: the calls are recorded, and answered as the option `tabs` says, for all sessions or by address: 'done' (as
// without it), 'refused', 'hung', 'throw', { slow: ms }, or 'real' for the real function, whose tmux the test puts in PATH.
export function markTab(registry, session, state) {
  const dir = join(registry.dir, 'fake');
  const { address, attempt } = session;
  const row = { by: process.env.JORCH_SESSION ?? null, address, attempt, state, at: Date.now() };
  if (existsSync(dir)) appendFileSync(join(dir, 'tabs.jsonl'), `${JSON.stringify(row)}\n`);
  const { tabs } = options(registry.dir);
  const answer = tabs?.[address] ?? tabs ?? 'done';
  if (answer === 'real') return realMarkTab(registry, session, state);
  if (answer === 'throw') throw new Error('no tab to mark');
  if (answer.slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, answer.slow);
  return typeof answer === 'string' ? answer : 'done';
}

// A push is in none of the groups that a session names. It has no limit here: only a system sets one.
export const apart = (registry, name, limit, command) => ['env', `FAKE_GROUP=push-${name}@${registry.dir}`, ...command];

export function stop(registry, { address, attempt }) {
  if (options(registry.dir).stuck === address) throw new Error(`the group of ${address} does not stop`);
  const prefix = `jorch-${registry.id}-${address}-`;
  return killAll((name) => name.startsWith(prefix) && !(parseInt(name.slice(prefix.length)) > attempt));
}

export const living = (registry) => members((name) => name.startsWith(`jorch-${registry.id}-`)).map(({ name }) => name.split('-')[2]);

// ---- The process group: every process that inherited the variable, detached or not ----

// As [{ pid, name }].
function members(wanted) {
  const found = readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => {
    try {
      const all = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
      return { pid, name: all.find((entry) => entry.startsWith('FAKE_GROUP='))?.slice('FAKE_GROUP='.length) };
    } catch {
      return {}; // gone meanwhile
    }
  });
  return found.filter(({ name }) => name && wanted(name)); // a zombie has no environment left
}

// Politely first, like the real stop: the harness has the time to write its last rows.
async function killAll(match) {
  const polite = Date.now() + 5000;
  for (let left = members(match); left.length; left = members(match)) {
    for (const { pid } of left) {
      try {
        process.kill(Number(pid), Date.now() < polite ? 'SIGTERM' : 'SIGKILL');
      } catch {
        // gone meanwhile
      }
    }
    await pause(10);
  }
}

// ---- What a test uses ----

function options(state) {
  const file = join(state, 'fake', 'options.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

// For a test that calls jorch in its own process, or a command without `useFake`: nobody has approved the folders of the tests in the
// harness of this machine, and all of them are in this one. Returns the variable that its commands need.
export async function approveAll() {
  process.env.JORCH_ADAPTERS = SELF;
  await loadAdapters();
  return { JORCH_ADAPTERS: SELF };
}

// `state`: the state folder of `makeRepo`. Everything it started is killed at the end of the test.
export function useFake(t, state) {
  const dir = join(state, 'fake');
  mkdirSync(state, { recursive: true, mode: 0o700 });
  mkdirSync(dir, { recursive: true });
  stopAtEnd(t, () => killAll((name) => name.endsWith(`@${state}`)));
  return {
    env: { JORCH_ADAPTERS: SELF },
    // Replaces the options, read when they are needed; `set({})` goes back to a harness that starts at once.
    // `claimDelay` (ms) or `hold` (until it is no longer set): before the window claims. `startDelay` (ms): before the harness
    // reports its start. `start`: `silent` never reports it, `die` ends at once. `preflight`: the code of a refusal.
    // `stuck`: the address whose group does not stop. `command`: what the window runs in the place of node. `untrusted`: the
    // folders that are not approved.
    // Renamed into place: a window that waits reads the file all the time, and would die on one half written.
    set(values) {
      writeFileSync(join(dir, 'options.new'), JSON.stringify(values));
      renameSync(join(dir, 'options.new'), join(dir, 'options.json'));
    },
    // From now on, the harness of each session starts a `wait` as the background hook does; `timeout`, in seconds, is the one of
    // the hook: it is given to `wait`, and the harness kills it then. Without this call, no hook starts any.
    listen: (timeout = 86_400) => writeFileSync(join(dir, 'listen'), String(timeout)),
    // Every harness that ever ran, in order: { address, attempt, pid, cwd, resumed, id, prompt, args }, whose `args` is
    // the command of the real one, without its prompt.
    runs() {
      const file = join(dir, 'runs.jsonl');
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
    },
    // Every mark of a tab, in order: { by, address, attempt, state, at }.
    tabs() {
      const file = join(dir, 'tabs.jsonl');
      return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
    },
    // The live process groups, detached children included, as `<address>-<attempt>`.
    groups: () => [...new Set(members((name) => name.endsWith(`@${state}`)).flatMap(({ name }) => /S\d+-\d+(?=@)/.exec(name) ?? []))].sort(),
    harness(address) {
      const order = (act) => (...args) => send(join(dir, `${address}.sock`), { act, args });
      return Object.fromEntries(Object.keys(ACTS).map((act) => [act, order(act)]));
    },
  };
}

// One order, one connection. A harness that is not there yet is waited for; one that dies while it answers gives `undefined`.
async function send(socket, order) {
  for (let turns = 750; ; turns--, await pause(20)) {
    const client = connect(socket);
    try {
      await new Promise((resolve, reject) => client.once('connect', resolve).once('error', reject));
    } catch (error) {
      if (turns < 1) throw new Error(`no fake harness listens on ${socket}: ${error.code}`);
      continue;
    }
    client.end(JSON.stringify(order));
    const answer = await text(client).catch(() => '');
    if (!answer) return undefined;
    const { error, value } = JSON.parse(answer);
    if (error) throw new Error(error);
    return value;
  }
}

// ---- The harness ----

// The conversation is { id, path }; `tasks`: what runs in the background; `busy`: a turn runs; `queued`: what a `wait` has said
// during it; `woken`: every text that a `wait` has given.
const me = { tasks: [], waits: new Set(), busy: false, queued: [], woken: [] };

// Same payloads and same form of rows as Claude Code, as far as jorch reads them.
const write = (row) => {
  const timestamp = new Date().toISOString();
  appendFileSync(me.path, `${JSON.stringify({ sessionId: me.id, timestamp, ...row })}\n`);
};
const user = (content, rest) => write({ type: 'user', message: { role: 'user', content }, ...rest });

function command(args, { input = '' } = {}) {
  const child = spawn(process.execPath, [src('cli.mjs'), ...args]);
  child.stdin.on('error', () => {}).end(input);
  const closed = new Promise((resolve) => child.on('close', resolve));
  return Promise.all([closed, text(child.stdout), text(child.stderr)]).then(([code, stdout, stderr]) => ({ code, stdout, stderr }));
}
const ARMING = ['SessionStart', 'UserPromptSubmit', 'Stop'];
async function hook(event, rest) {
  const input = JSON.stringify({ session_id: me.id, transcript_path: me.path, hook_event_name: event, ...rest });
  await command(['hook'], { input });
  const file = join(process.env.JORCH_STATE_DIR, 'fake', 'listen');
  if (ARMING.includes(event) && existsSync(file)) listen(Number(readFileSync(file, 'utf8')));
}

// The background hook: a child, so that the end of the group ends it, and killed with the harness. Its exit code 2 wakes the
// session with what it said; at its timeout it is killed, and nothing is said.
function listen(timeout) {
  const args = [src('cli.mjs'), 'wait', '--hook', String(timeout)];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: Math.min(timeout * 1000, 2 ** 31 - 1) });
  me.waits.add(child);
  const said = text(child.stderr);
  child.on('close', async (code) => {
    me.waits.delete(child);
    if (code !== 2) return;
    me.queued.push((await said).trim());
    me.woken.push(me.queued.at(-1));
    if (!me.busy) await wake();
  });
}
process.on('exit', () => me.waits.forEach((child) => child.kill()));

// What was said during a turn starts one as soon as that one is over, however it ends.
async function wake() {
  if (me.queued.length) await ACTS.type(me.queued.splice(0).join('\n\n'), { origin: 'task-notification' });
}

// The harness marks what a machine queues, and nothing else tells it from the words of the human there.
const MARKS = { peer: 'agent-message', 'task-notification': 'task-notification' };
const marked = (content, origin) => (MARKS[origin] ? `<${MARKS[origin]}>\n${content}\n</${MARKS[origin]}>` : content);
const enqueue = (content) => write({ type: 'queue-operation', operation: 'enqueue', content });

// What the present conversation has cost, which goes on from its last row, when a test has said so. The real one always has a row.
function leaveCost() {
  if (me.cost) write({ type: 'cost-state', timestamp: undefined, ...me.cost });
  me.cost = undefined;
}

// Stopped while commands run in the background, it queues that they were killed, and nobody reads it.
function stopped() {
  for (const { id } of me.tasks) enqueue(marked(`<task-id>${id}</task-id>\n<status>killed</status>`, 'task-notification'));
  leaveCost();
  process.exit(143);
}

function converse(id) {
  if (me.id) leaveCost();
  me.id = id;
  me.path = join(process.env.JORCH_STATE_DIR, 'fake', `${id}.jsonl`);
  appendFileSync(me.path, '');
}

// The orders of a test, by name; each resolves when its effect, hooks included, is over.
const ACTS = {
  // The start reported, and the first turn begun: done alone, unless the option `start` is `silent`.
  async report(prompt = me.prompt) {
    me.busy = true; // what a `wait` says now comes after the prompt
    await hook('SessionStart', { source: me.resumed ? 'resume' : 'startup' });
    // Resumed after `stopped`, it goes through its queue first, and the prompt with it: queued without its text.
    const queued = me.resumed && readFileSync(me.path, 'utf8').includes('<status>killed') ? { sentAtMs: Date.now() } : undefined;
    // One instant for both: the time between two calls of the clock depends on the machine.
    if (queued) write({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(queued.sentAtMs).toISOString() });
    await ACTS.type(prompt, { rest: queued });
  },
  // A message received. `origin`: human, peer, task-notification, auto-continuation, or null for a row without origin.
  // `during`: it arrives while a turn runs, and leaves no row of type `user`; `rest` may date it before the rows that follow, as
  // the harness does, with the time of its typing.
  async type(words, { origin = 'human', during = false, rest = {} } = {}) {
    const content = marked(words, origin);
    const signed = origin ? { origin: { kind: origin } } : {};
    if (!during) {
      me.busy = true;
      // The mark of an archived conversation is taken off by the harness itself, at a prompt.
      const mark = join(dirname(me.path), me.id, 'archived.json');
      if (existsSync(mark)) writeFileSync(mark, JSON.stringify({ archived: false, at: new Date().toISOString(), by: 'cli' }));
      user(content, { ...signed, ...rest });
      await hook('UserPromptSubmit', { prompt: content });
      return;
    }
    enqueue(content);
    write({ type: 'queue-operation', operation: 'remove', content });
    const attachment = { type: 'queued_command', prompt: content, commandMode: 'prompt', ...signed };
    write({ type: 'attachment', attachment, ...rest });
  },
  // A text of the assistant, which the human reads.
  say: async (words) => write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: words }] } }),
  // A message of the human that nothing takes out of the queue.
  queue: async (content) => enqueue(content),
  // The turn is over. `tasks`: what still runs, as [{ id, type, status, description, command }]; `stop` leaves a message of the
  // machine in the queue for each.
  async endTurn(tasks = []) {
    me.tasks = tasks ?? [];
    await hook('Stop', { background_tasks: tasks });
    me.busy = false;
    await wake();
  },
  // The turn ends on an error of the model: the harness says so instead of `Stop`, and nothing of what runs in the background.
  async failTurn(error) {
    await hook('StopFailure', { error });
    me.busy = false;
    await wake();
  },
  // The human stops the turn.
  async interrupt(reason = 'stop') {
    await hook('Interrupt', { source: 'user', reason });
    me.busy = false;
    await wake();
  },
  // The harness shows the human a permission, or a question.
  permission: (tool = 'Bash') => hook('PermissionRequest', { tool_name: tool }),
  // The model answers, its context then holding that many tokens. Until the next answer, that is what jorch reads.
  think: async (tokens) => {
    const usage = { input_tokens: 2, cache_read_input_tokens: tokens - 2, cache_creation_input_tokens: 0, output_tokens: 9 };
    write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Working.' }], usage } });
  },
  // An answer of the model, or of an agent, that costs so many dollars and tokens: in the row that a polite stop, a `/clear` or a
  // `/resume` leaves, and in none once the harness is killed. `answer` false: the harness only counts, as one stopped before its prompt.
  async spend({ usd = 0, model = 'small', read = 1000, written = 100, agent = false, priced = true, answer = true } = {}) {
    const last = readFileSync(me.path, 'utf8').split('\n').findLast((line) => line.includes('"cost-state"'));
    me.cost ??= last ? JSON.parse(last) : { totalCostUSD: 0, modelUsage: {}, hasUnknownModelCost: false };
    if (!answer) return;
    const { costUSD = 0, outputTokens = 0 } = me.cost.modelUsage[model] ?? {};
    me.cost.modelUsage[model] = { outputTokens: outputTokens + written, costUSD: costUSD + usd };
    me.cost.totalCostUSD += usd;
    me.cost.hasUnknownModelCost ||= !priced;
    const usage = { input_tokens: 1, cache_read_input_tokens: read - 1, cache_creation_input_tokens: 0, output_tokens: written };
    const row = { type: 'assistant', message: { id: `msg_${randomUUID()}`, model, role: 'assistant', content: [], usage } };
    if (!agent) return void write(row);
    const folder = join(dirname(me.path), me.id, 'subagents');
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, `agent-${randomUUID()}.jsonl`), `${JSON.stringify({ isSidechain: true, ...row })}\n`);
  },
  async compact() {
    write({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' });
    user('A summary of what was said.', { isCompactSummary: true });
    await hook('SessionStart', { source: 'compact' });
  },
  // Every text that a `wait` has given to the session, in order.
  woken: async () => me.woken,
  // The question tool. `input` is what `jorch gate ask` printed, parsed: { questions: [{ header, question, options }] }; `answer`,
  // given to each question, is the label of an option or a free text; without it, the question closes and nobody answered. `notes`:
  // a free note joined to each answer. The row comes after the hook, as in the real one.
  async answer(input, answer, notes) {
    const id = `toolu_${randomUUID()}`;
    const each = (value) => Object.fromEntries(value ? input.questions.map(({ question }) => [question, value]) : []);
    const result = { ...input, answers: each(answer), annotations: each(notes && { notes }) };
    await hook('PostToolUse', { tool_name: 'AskUserQuestion', tool_input: input, tool_response: result, tool_use_id: id });
    const permissionDecision = { decision: 'accept', source: 'user_temporary' }; // the human, in the dialog
    user([{ type: 'tool_result', tool_use_id: id, content: 'answered' }], { toolUseResult: result, permissionDecision });
  },
  // `jorch <args>` run by the session, with its rights: { code, stdout, stderr }.
  jorch: (...args) => command(args),
  // The human clears the conversation: another one begins in the same harness. `written`: with the rows that the real one writes
  // there, both without an origin.
  async clear(written) {
    converse(randomUUID());
    await hook('SessionStart', { source: 'clear' });
    if (!written) return;
    user('<local-command-caveat>Caveat: a command of the human follows.</local-command-caveat>', { isMeta: true });
    user('<command-name>/clear</command-name>');
  },
  // `/resume` in the window: the harness goes on in another conversation, which is on disk already.
  async switchTo(id) {
    converse(id);
    await hook('SessionStart', { source: 'resume' });
  },
  // Leaves a detached child that survives the harness and writes to the file returned until its group is stopped.
  async detach() {
    const file = join(process.env.JORCH_STATE_DIR, 'fake', `${randomUUID()}.log`);
    writeFileSync(file, '');
    spawn('sh', ['-c', 'while echo x >> "$0"; do sleep 0.02; done', file], { detached: true, stdio: 'ignore' }).unref();
    return file;
  },
  die: async () => process.exit(1),
};

async function harness(known, prompt, args) {
  const { JORCH_STATE_DIR: state, JORCH_SESSION: address, JORCH_ATTEMPT: attempt } = process.env;
  const { start = 'report', startDelay = 0 } = options(state);
  converse(known || randomUUID());
  process.on('SIGTERM', stopped);
  Object.assign(me, { prompt, resumed: known !== '' });
  const own = { address, attempt: Number(attempt), pid: process.pid, cwd: process.cwd() };
  const run = { ...own, resumed: me.resumed, id: me.id, prompt, args: JSON.parse(args) };
  appendFileSync(join(state, 'fake', 'runs.jsonl'), `${JSON.stringify(run)}\n`);
  if (start === 'die') process.exit(1);
  await pause(startDelay);
  if (start === 'report') await ACTS.report();
  const socket = join(state, 'fake', `${address}.sock`);
  rmSync(socket, { force: true });
  createServer({ allowHalfOpen: true }, (client) => {
    let order = ''; // collected by hand: `text` would destroy the socket before the answer
    client.setEncoding('utf8').on('error', () => {}).on('data', (chunk) => (order += chunk)).on('end', async () => {
      const { act, args } = JSON.parse(order);
      const answer = await ACTS[act](...args).then((value) => ({ value }), (error) => ({ error: error.stack }));
      client.end(JSON.stringify(answer));
    });
  }).listen(socket);
}

// ---- The window ----

async function window(file, state) {
  await pause(options(state).claimDelay ?? 0);
  while (options(state).hold) await pause(10);
  process.argv[2] = file;
  await import('../../src/runner/pane.mjs');
}

if (process.argv[1] === SELF) {
  const [role, ...args] = process.argv.slice(2);
  await { harness, window }[role](...args);
}
