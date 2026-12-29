// What a closed session has cost: how its conversations are read, on files made here, then what is said of it, on a registry made here.
// The commands themselves are in test/e2e/cost.test.mjs.
import { makeRepo, seed, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { costLine, costs } from '../src/cost.mjs';
import { costOf, fingerprint } from '../src/harness/claude-code.mjs';
import { TOOL } from '../src/registry.mjs';
import { ACTS } from '../src/names.mjs';
import { planText } from './helpers/e2e.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

// ---- The reading. Times are in seconds from an instant ----

const ZERO = Date.parse('2026-12-26T10:00:00Z');
const at = (seconds) => (seconds === undefined ? undefined : new Date(ZERO + seconds * 1000).toISOString());
const prompt = (seconds, content = 'go') => ({ type: 'user', timestamp: at(seconds), message: { role: 'user', content } });
let ids = 0;
const answer = (seconds, written, { read = 1000, id = `msg_${++ids}` } = {}) => ({
  type: 'assistant', timestamp: at(seconds),
  message: { id, usage: { input_tokens: 1, cache_creation_input_tokens: 9, cache_read_input_tokens: read - 10, output_tokens: written } },
});
// The row of the harness: `out`, the tokens that it has counted since the beginning, agents included.
const amount = (usd, out, { model = 'small', ...more } = {}) =>
  ({ type: 'cost-state', totalCostUSD: usd, modelUsage: { [model]: { outputTokens: out, costUSD: usd } }, hasUnknownModelCost: false, ...more });
const lines = (rows) => rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n');

function files(t) {
  const dir = tempDir(t);
  return (name, rows) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines(rows));
    return path;
  };
}
const read = (paths, starts = [0]) =>
  costOf(paths.map((it) => (typeof it === 'string' ? { path: it, cleared: 0 } : it)), [fingerprint('go')], starts.map((s) => ZERO + s * 1000));
const whole = (usd, models = { small: usd }) => ({ usd, models, whole: true });

test('the amount is the last row of the conversation, a total: neither the former one nor a resume is added', (t) => {
  const write = files(t);
  const one = write('one.jsonl', [prompt(0), answer(1, 100), { type: 'system', timestamp: at(2) }, amount(1, 100), { type: 'last-prompt' }]);
  assert.deepEqual(read([one]), whole(1));
  // Stopped politely, resumed at 10, then stopped twice.
  const resumed = [prompt(0), answer(1, 100), amount(1, 100), prompt(11), answer(12, 200), amount(3, 300), { type: 'system' }, amount(3, 300)];
  assert.deepEqual(read([write('two.jsonl', resumed)], [0, 10]), whole(3));
});

test('the amounts of the conversations of a session are added, by model, those of its agents with them', (t) => {
  const write = files(t);
  const modelUsage = { small: { outputTokens: 100, costUSD: 1 }, agent: { outputTokens: 900, costUSD: 3 } };
  const one = write('one.jsonl', [prompt(0), answer(1, 100), amount(4, 0, { modelUsage })]);
  write('one/subagents/agent-1.jsonl', [answer(1, 900)]);
  const two = write('two.jsonl', [prompt(5, 'mine'), answer(6, 50), amount(0.5, 50)]);
  assert.deepEqual(read([one, { path: two, cleared: 1 }]), whole(4.5, { small: 1.5, agent: 3 }));
});

// Each has the rows of a conversation, when jorch started it, what is known of the amount, and the tokens written that go with it. The
// agents have written 5,000 more in those marked so: the tokens then hide the loss, and only the starts tell it.
const [A, B] = [[prompt(0), answer(1, 100)], [prompt(11), answer(12, 100)]];
const LOST = {
  'killed before the first amount, then resumed': [[...A, ...B, amount(1, 100)], [0, 10], 1, 200],
  'killed before the first amount, with agents': [[...A, ...B, amount(1, 5100)], [0, 10], 1, 5200, 'agents'],
  'killed between two amounts, then resumed': [[...A, amount(1, 100), ...B, prompt(21), answer(22, 100), amount(2, 200)], [0, 10, 20], 2, 300],
  'killed between two amounts, with agents': [[...A, amount(1, 100), ...B, prompt(21), answer(22, 100), amount(2, 5200)], [0, 10, 20], 2, 5300, 'agents'],
  'a start at the very time of the next row': [[...A, prompt(11), answer(12, 100), amount(1, 5100)], [0, 11], 1, 5200, 'agents'],
  'a start seen by a row that is no message': [[...A, { type: 'system', timestamp: at(11) }, amount(1, 5100)], [0, 10], 1, 5100, 'agents'],
  'killed, and never resumed': [A, [0], null, 100],
  'killed after an amount': [[...A, amount(1, 100), ...B], [0, 10], 1, 200],
  'killed after a prompt that nothing answers': [[...A, amount(1, 100), prompt(11)], [0, 10], 1, 100],
  'an answer after the last amount': [[...A, amount(1, 100), answer(2, 7)], [0], 1, 107],
  'killed, then a start stopped before its prompt': [[...A, amount(0, 0)], [0, 10], 0, 100],
  'the same, for an answer of a few tokens': [[prompt(0), answer(1, 5), amount(0, 0)], [0, 10], 0, 5],
  'the same, after a former amount': [[...A, amount(1, 100), prompt(2), answer(3, 5), amount(1, 100)], [0, 10], 1, 105],
  'killed, then resumed by hand': [[...A, ...B, amount(1, 100)], [0], 1, 200],
  'an answer more than was counted, by 51 tokens': [[prompt(0), answer(1, 151), amount(1, 100)], [0], 1, 151],
  'counted again from zero': [[...A, amount(3, 5000), amount(1, 50)], [0], 1, 100],
  'a model without a price': [[...A, amount(1, 100, { hasUnknownModelCost: true })], [0], 1, 100],
  'an amount cut in the middle': [[...A, JSON.stringify(amount(1, 100)).slice(0, 60)], [0], null, 100],
  'an amount of an unknown form': [[...A, amount('1 $', 100)], [0], null, 100],
};
for (const [name, [rows, starts, usd, written, agents]] of Object.entries(LOST)) {
  test(`at least, with the tokens: ${name}`, (t) => {
    const write = files(t);
    const path = write('one.jsonl', rows);
    if (agents) write('one/subagents/agent-1.jsonl', [answer(2, 5000)]);
    const answers = rows.filter(({ type }) => type === 'assistant').length + (agents ? 1 : 0);
    const found = read([path], starts);
    assert.deepEqual([found.usd, found.whole, found.read, found.written], [usd, false, answers * 1000, written]);
  });
}

test('what tells no loss leaves the amount whole: 50 tokens more than counted, a long silence, and agents that hide a resume by hand', (t) => {
  const write = files(t);
  const found = (rows, starts) => read([write(`${++ids}.jsonl`, rows)], starts);
  assert.deepEqual(found([prompt(0), answer(1, 150), amount(1, 100)]), whole(1));
  assert.deepEqual(found([...A, ...B, amount(1, 200)]), whole(1));
  // The known limit: nobody can tell this from a session that was never killed.
  assert.deepEqual(found([...A, ...B, amount(1, 5100)]), whole(1));
});

test('an answer is counted once whatever its rows, and those of the agents at any depth, a copy of the main ones excepted', (t) => {
  const write = files(t);
  const parts = [answer(1, 3, { id: 'msg_x', read: 700 }), answer(1, 80, { id: 'msg_x', read: 900 }), answer(1, 80, { id: 'msg_x', read: 900 })];
  const path = write('one.jsonl', [prompt(0), ...parts]);
  write('one/subagents/agent-1.jsonl', [parts[1], answer(2, 1000, { read: 5000 })]);
  write('one/subagents/workflows/wf_1/agent-2.jsonl', ['{"type":"assist', answer(3, 20, { read: 100 })]);
  write('one/subagents/agent-1.meta.json', [answer(4, 1)]);
  assert.deepEqual(read([path]), { usd: null, models: {}, whole: false, read: 6000, written: 1100 });
});

test('a conversation that the session did not begin is not counted, and the amount is then at least', (t) => {
  const write = files(t);
  const rows = (first) => [first, answer(1, 100), amount(5, 100)];
  const own = write('own.jsonl', rows(prompt(0)));
  const others = {
    'of the human': write('human.jsonl', rows(prompt(0, 'my own words'))),
    'of another session': write('other.jsonl', rows(prompt(0, 'the prompt of S9'))),
    'begun by a /clear that jorch has not recorded': write('clear.jsonl', rows(prompt(0, '<command-name>/clear</command-name>'))),
    'whose beginning is cut': write('cut.jsonl', ['{"type":"us', ...rows(prompt(0))]),
    'a branch of its own': write('branch.jsonl', rows(prompt(0))),
    'that is gone': join(dirname(own), 'gone.jsonl'),
    'that is empty': write('empty.jsonl', []),
  };
  for (const [name, path] of Object.entries(others)) {
    for (const paths of name.startsWith('a branch') ? [[own, path]] : [[own, path], [path, own]]) {
      const tokens = { read: 1000, written: 100 };
      assert.deepEqual(read(paths), { usd: 5, models: { small: 5 }, whole: false, ...tokens }, name);
    }
    if (!name.startsWith('a branch')) assert.equal(read([path]), null, `${name}, alone: nothing can be read`);
  }
  // A prompt in blocks is known too, as is what `/clear` began in this window, whatever its first words, or without any.
  const blocks = write('blocks.jsonl', rows(prompt(0, [{ type: 'text', text: 'go' }])));
  assert.deepEqual(read([blocks]), whole(5));
  assert.deepEqual(read([own, { path: others['of the human'], cleared: 1 }]), whole(10));
  assert.deepEqual(read([own, { path: others['that is empty'], cleared: 1 }]), whole(5));
});

// A notice of the harness, and a result of a tool in the turn that it opens.
const notice = (kind = 'task-notification') => ({ ...prompt(0, '<task-notification>\n<summary>Stop hook feedback</summary>'),
  origin: { kind }, promptSource: 'system' });
const result = (more, ...beside) => ({ ...prompt(0, [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }, ...beside]),
  toolUseResult: {}, sourceToolAssistantUUID: 'u1', ...more });
const QUESTION = { toolUseResult: { questions: [{}], answers: { q: 'yes' } } };

test('the notices of the harness and the results of their turns are passed: the first other row alone is compared', (t) => {
  const write = files(t);
  const of = (before) => read([write(`${++ids}.jsonl`, [...before, prompt(1), answer(2, 100), amount(1, 100)])]);
  assert.deepEqual(of([notice(), answer(0, 0), result(), answer(0, 0), result(), notice(), result()]), whole(1));
  const left = {
    'words of the human after a notice': [notice(), result(), prompt(0, 'my own words')],
    'the text of a notice, without its origin': [prompt(0, notice().message.content)],
    'a message of another session': [notice('peer')],
    'a turn that goes on by itself': [notice('auto-continuation')],
    'a result without a notice before': [result()],
    'a text beside a result': [notice(), result({}, { type: 'text', text: 'and this' })],
    'an image beside a result': [notice(), result({}, { type: 'image' })],
    'words added to a refusal': [notice(), result({ userFeedback: 'not that' })],
    'a question that the human has answered': [notice(), result(QUESTION)],
    'a refusal with words of the human in it': [notice(),
      prompt(0, [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'the user said: stop' }])],
    'the rows of a /clear': [notice(), { ...prompt(0, '<local-command-caveat>x</local-command-caveat>'), isMeta: true }],
    'a row that cannot be read': [notice(), '{"type":"us'],
  };
  for (const [name, before] of Object.entries(left)) assert.equal(of(before), null, name);
});

test('no form of a row is an error', (t) => {
  const write = files(t);
  const odd = ['null', '7', '"x"', '[]', '{"type":"assistant"}', '{"type":"assistant","message":null}', '{"type":"cost-state"}',
    '{"type":"assistant","message":{"id":"z","usage":{"output_tokens":"many"}}}', '{"type":"cost-state","totalCostUSD":null}',
    '{"type":"cost-state","totalCostUSD":1,"modelUsage":null}', '{"type":"cost-state","totalCostUSD":2,"modelUsage":{"small":null}}'];
  for (const row of odd) {
    const path = write('odd.jsonl', [prompt(0), answer(1, 100), row, amount(5, 100)]);
    assert.equal(read([path]).usd, 5, row);
  }
  assert.deepEqual(read([write('last.jsonl', [prompt(0), odd.at(-1)])]), whole(2, { small: 0 }));
  // One begun by `/clear`, then left before any prompt: nothing was spent, and nothing says so.
  assert.deepEqual(read([{ path: write('empty.jsonl', []), cleared: 1 }]), { usd: null, models: {}, whole: false, read: 0, written: 0 });
  assert.equal(read([tempDir(t)]), null, 'a folder');
  assert.equal(read([]), null);
});

test('a conversation of 40 MB is read in less than a second', (t) => {
  const write = files(t);
  const body = 'x'.repeat(6000);
  const rows = [prompt(0)];
  for (let n = 1; n <= 6000; n++) {
    rows.push(prompt(n, [{ type: 'tool_result', tool_use_id: `t${n}`, content: body }]), { ...answer(n, 10), text: body.slice(0, 700) });
  }
  const path = write('large.jsonl', [...rows, amount(9, 60_000)]);
  const bytes = Buffer.byteLength(lines(rows));
  assert.ok(bytes > 40e6, `${bytes} bytes`);
  // The best of three: what the machine does meanwhile is not the reading.
  const times = [1, 2, 3].map(() => {
    const began = performance.now();
    assert.deepEqual(read([path], [0, 90_000]), whole(9));
    return performance.now() - began;
  });
  t.diagnostic(`${Math.round(Math.min(...times))} ms for ${Math.round(bytes / 1e6)} MB`);
  assert.ok(Math.min(...times) < 1000, `${times} ms`);
});

// ---- What is said of it. The figures are in the column already, unless a test says otherwise ----

const MIN = 60_000;
const cost = (usd, more) => JSON.stringify({ usd, models: { small: usd }, whole: true, ...more });
const PART = { whole: false, read: 1_234_567, written: 35_123 };

// `session`: { address, type, name, cost, closed, state, from, done, resumed, reopened, plan, over, talked }, the times in minutes.
async function world(t, plans = { 'p.md': planText('hello', { level: ['estimate: 40 min, 3 $'] }) }) {
  await approveAll();
  const made = makeRepo(t, plans);
  const registry = made.registry();
  process.env.JORCH_STATE_DIR = made.state;
  t.after(() => delete process.env.JORCH_STATE_DIR);
  const row = (table, values) => seed(registry, (tx) => {
    const keys = Object.keys(values);
    return tx.run(`INSERT INTO ${table} (${keys}) VALUES (${keys.map(() => '?')})`, ...Object.values(values)).lastInsertRowid;
  });
  row('repo', { path: made.repo, trunk: 'dev', label: 'repo' });
  row('plan', { id: 1, repo: made.repo, name: 'hello', path: 'p.md', state: 'done' });
  const event = (minute, act, who) =>
    row('event', { at: ZERO + minute * MIN, actor: act === 'claim' ? who : 'H', act, object: act === 'claim' ? null : who });
  function session({ address, type = 'run', name = 'HELLO', from = 0, closed = 85, state = 'closed', done, plan = 1, over, talked = true, ...it }) {
    const [closedAt, own] = [closed === null ? null : ZERO + closed * MIN, it.cost ?? null];
    row('session', { address, name, repo: it.repo ?? made.repo, type, state, attempt: 1, cost: own, closed_at: closedAt });
    event(from, type === 'run' ? 'launch' : 'talk', address);
    event(from, 'claim', address);
    if (talked) row('transcript', { session: address, harness_id: address, path: join(made.root, address) });
    for (const minute of done ?? []) row('report', { session: address, version: minute, verdict: 'done', fields: '{}', detail: '', precheck: 'OK', at: ZERO + minute * MIN });
    if (over) row('handover', { outgoing: over, outgoing_attempt: 1, incoming: address, note: 'x', state: 'transferred', deadline: 0 });
    if (type !== 'run' || !plan) return;
    // A handover moves the run to its last session.
    if (over) seed(registry, (tx) => tx.run('UPDATE run SET session = ? WHERE session = ?', address, over));
    else row('run', { plan, session: address, revision: it.revision ?? made.git('rev-parse', 'dev:p.md'), version: '0', live: 0 });
  }
  const text = () => costs([], {});
  return { ...made, registry, row, event, session, text, json: async () => JSON.parse(await costs([], { json: true })) };
}

// The harness of a closed session still runs: its cost is not read.
function hold(t, registry, address) {
  const env = { FAKE_GROUP: `jorch-${registry.id}-${address}-1@${registry.dir}` };
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { env, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
}

test('the line of a run: its time to the last done report, waits included, its amount and its estimate', async (t) => {
  const { session, text, row } = await world(t);
  session({ address: 'S1', cost: cost(4.1), done: [20, 55] });
  row('report', { session: 'S1', version: 60, verdict: 'blocked', fields: '{}', detail: '', precheck: 'OK', at: ZERO + 60 * MIN });
  assert.equal(await text(), 'S1 HELLO: used: 55 min, 4.10 $; estimated 40 min, 3 $');
});

test('without a done report, the time goes to the closure; without any time, none is made up', async (t) => {
  const { session, text } = await world(t);
  session({ address: 'S1', cost: cost(4.1) });
  session({ address: 'S2', type: 'talk', name: 'CHAT', cost: cost(0.004), closed: null });
  assert.equal(await text(), 'S1 HELLO: used: 85 min, 4.10 $; estimated 40 min, 3 $\nS2 CHAT: used: 0.00 $');
});

test('the amount in each state of the reading', async (t) => {
  const { registry, session, text } = await world(t);
  session({ address: 'S1', type: 'talk', name: 'CHAT' });
  const said = async (value) => {
    seed(registry, (tx) => tx.run('UPDATE session SET cost = ?', value));
    return (await text()).replace('S1 CHAT: used: 85 min, ', '');
  };
  assert.equal(await said(cost(3.1, PART)), 'at least 3.10 $ (1.2M tokens read, 35k written)');
  assert.equal(await said(cost(null, { ...PART, models: {}, read: 999_499, written: 999 })), 'at least 999k tokens read, 999 written');
  assert.equal(await said(cost(null, { ...PART, models: {}, read: 999_500, written: 1000 })), 'at least 1.0M tokens read, 1k written');
  assert.equal(await said('{}'), 'amount unknown');
});

for (const [name, level, said] of [
  ['no estimate', [], 'no estimate'],
  ['an estimate that cannot be read', ['estimate: two days'], 'estimate cannot be read ("two days")'],
]) {
  test(`the line says ${name}`, async (t) => {
    const { session, text } = await world(t, { 'p.md': planText('hello', { level }) });
    session({ address: 'S1', cost: cost(4.1) });
    assert.equal(await text(), `S1 HELLO: used: 85 min, 4.10 $; ${said}`);
  });
}

test('the estimate is the one of the revision that ran, not the one of the trunk, and is unknown once that text is lost', async (t) => {
  const { session, text, commit, registry } = await world(t);
  session({ address: 'S1', cost: cost(4.1) });
  commit({ 'p.md': planText('hello', { level: ['estimate: 90 min, 9 $'] }) });
  assert.match(await text(), /; estimated 40 min, 3 \$$/);
  seed(registry, (tx) => tx.run("UPDATE run SET revision = 'gone'"));
  assert.match(await text(), /4\.10 \$; estimate unknown$/);
});

test('a resume is said, once or how many times, and one whose window never ran is not', async (t) => {
  const { session, event, text } = await world(t);
  session({ address: 'S1', cost: cost(4.1) });
  event(10, 'resume', 'S1');
  assert.equal(await text(), 'S1 HELLO: used: 85 min, 4.10 $; estimated 40 min, 3 $');
  event(11, 'resume', 'S1');
  event(11, 'claim', 'S1');
  assert.equal(await text(), 'S1 HELLO: used: 85 min, 4.10 $, resumed once; estimated 40 min, 3 $');
  event(12, 'resume', 'S1');
  event(12, 'claim', 'S1');
  assert.equal(await text(), 'S1 HELLO: used: 85 min, 4.10 $, resumed 2 times; estimated 40 min, 3 $');
});

test('a reopened session has neither a time nor an estimate, unless its window never ran', async (t) => {
  const { session, event, text, json } = await world(t);
  session({ address: 'S1', cost: cost(4.1), done: [55] });
  event(100, 'reopen', 'S1');
  assert.match(await text(), /55 min, .*estimated/);
  event(101, 'claim', 'S1');
  assert.equal(await text(), 'S1 HELLO: used: 4.10 $; reopened');
  const [{ minutes, reopened }] = await json();
  assert.deepEqual([minutes, reopened], [null, true]);
});

test('a run handed over is one entry at its last session: the time from the first launch, the amounts added', async (t) => {
  const { session, event, text, json, registry } = await world(t);
  session({ address: 'S1', cost: cost(1.5), closed: 30 });
  session({ address: 'S2', over: 'S1', cost: cost(2, { models: { small: 1, agent: 1 } }), from: 29, closed: 60 });
  session({ address: 'S3', over: 'S2', cost: cost(0.6), from: 59, closed: 90, done: [80] });
  // One that never took over is on its own, and has no plan.
  session({ address: 'S4', cost: cost(0.2), plan: null, from: 10, closed: 20 });
  seed(registry, (tx) => tx.run(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline)
    VALUES ('S3', 1, 'S4', 'x', 'given-up', 0)`));
  event(65, 'resume', 'S3');
  event(65, 'claim', 'S3');
  assert.equal(await text(), 'S3 HELLO: used: 80 min, 4.10 $, resumed once; estimated 40 min, 3 $\nS4 HELLO: used: 10 min, 0.20 $');
  const [first] = await json();
  assert.deepEqual(first, {
    address: 'S3', name: 'HELLO', type: 'run', repo: 'repo', sessions: ['S1', 'S2', 'S3'], closedAt: ZERO + 90 * MIN, minutes: 80,
    resumed: 1, reopened: false, cost: { usd: 4.1, models: { small: 3.1, agent: 1 }, whole: true }, plan: 'hello',
    estimate: { minutes: 40, usd: 3 }, total: null,
  });
  // The closure of the last one says it, and the one of a former one nothing.
  assert.deepEqual(await costLine(registry, 'S3'), ['used: 80 min, 4.10 $, resumed once; estimated 40 min, 3 $']);
  assert.deepEqual(await costLine(registry, 'S2'), []);
});

// The tokens are those of the whole run, or are not said.
for (const [name, former, said] of [
  ['is not whole', cost(1, PART), 'at least 3.00 $'],
  ['has tokens alone', cost(null, { ...PART, models: {} }), 'at least 2.00 $'],
  ['is unknown', '{}', 'at least 2.00 $'],
  ['is not read yet', null, 'at least 2.00 $'],
]) {
  test(`the sum of a run handed over is at least when one of its sessions ${name}, whichever it is`, async (t) => {
    const { registry, session, text } = await world(t);
    session({ address: 'S1', cost: former, closed: 30 });
    session({ address: 'S2', over: 'S1', cost: cost(2), from: 29, closed: 60 });
    const shown = () => text().then((all) => all.replace('S2 HELLO: used: 60 min, ', '').replace(/; estimated.*/, ''));
    if (former === null) hold(t, registry, 'S1');
    assert.equal(await shown(), said);
    seed(registry, (tx) => {
      tx.run("UPDATE session SET cost = ? WHERE address = 'S1'", cost(2));
      tx.run("UPDATE session SET cost = ? WHERE address = 'S2'", former);
    });
    if (former === null) hold(t, registry, 'S2');
    assert.equal(await shown(), said);
  });
}

test('the line of a plan that had other runs ends with the total of all, this one included', async (t) => {
  const { session, text, json, registry } = await world(t);
  const said = async () => (await text()).split('\n').map((line) => line.replace(/ HELLO: .*(3 \$|no estimate)/, ''));
  session({ address: 'S1', cost: cost(1.5), closed: 30 });
  assert.deepEqual(await said(), ['S1']);
  session({ address: 'S2', cost: cost(4), from: 31, closed: 60 });
  assert.deepEqual(await said(), ['S2; 5.50 $ with the 1 other run of this plan', 'S1; 5.50 $ with the 1 other run of this plan']);
  // The sessions of a run handed over are one run; one whose start failed is none; nor does another plan count.
  session({ address: 'S3', over: 'S2', cost: cost(0.3), from: 59, closed: 70 });
  session({ address: 'S4', from: 71, closed: 72, talked: false });
  seed(registry, (tx) => tx.run("INSERT INTO plan (id, repo, name, path) SELECT 2, path, 'other', 'q.md' FROM repo"));
  session({ address: 'S5', plan: 2, cost: cost(50), closed: 73 });
  session({ address: 'S6', cost: cost(4), from: 74, closed: 80 });
  const all = '; 9.80 $ with the 2 other runs of this plan';
  assert.deepEqual(await said(), [`S6${all}`, 'S5', `S3${all}`, `S1${all}`]);
  assert.deepEqual((await json())[0].total, { runs: 3, cost: { usd: 9.8, models: { small: 9.8 }, whole: true } });
  // One that is at work is not read, so not known; as is one that cannot be read.
  session({ address: 'S7', state: 'active', closed: null, from: 81 });
  assert.equal((await said())[0], 'S6; at least 9.80 $ with the 3 other runs of this plan');
  seed(registry, (tx) => {
    tx.run("DELETE FROM run WHERE session = 'S7'");
    tx.run("UPDATE session SET cost = '{}' WHERE address = 'S1'");
  });
  assert.equal((await said())[0], 'S6; at least 8.30 $ with the 2 other runs of this plan');
  seed(registry, (tx) => tx.run('UPDATE session SET cost = ? WHERE address = ?', cost(1.5, PART), 'S1'));
  assert.equal((await said())[0], 'S6; at least 9.80 $ with the 2 other runs of this plan');
});

test('the ten sessions closed last, the latest first, of every repository; none that is open or has no conversation', async (t) => {
  const { session, text, row, root, json } = await world(t);
  session({ address: 'S20', type: 'talk', state: 'active', closed: null });
  assert.equal(await text(), 'no session is closed');
  row('repo', { path: join(root, 'web'), trunk: 'dev', label: 'web' });
  for (let n = 1; n <= 12; n++) {
    const repo = n % 2 ? { repo: join(root, 'web') } : {};
    session({ address: `S${n}`, type: 'talk', name: 'CHAT', cost: cost(n), closed: 100 - n, ...repo });
  }
  session({ address: 'S13', type: 'talk', closed: 200, talked: false });
  session({ address: 'S14', type: 'talk', closed: null, state: 'active' });
  // Closed again at the same time as another one, the one that began last comes first.
  session({ address: 'S15', type: 'talk', name: 'CHAT', cost: cost(15), closed: 99 });
  assert.deepEqual((await json()).map(({ address }) => address), ['S15', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);
  assert.match(await text(), /^S15 CHAT \(repo\): used: 99 min, 15\.00 \$\nS1 CHAT \(web\): used: 99 min, 1\.00 \$\n/);
});

test('every act of the published list, by anybody, gets the same answer with and without a cost', async (t) => {
  const { registry, session } = await world(t);
  session({ address: 'S1', type: 'orchestrator', state: 'active', closed: null });
  session({ address: 'S2', state: 'active', closed: null });
  session({ address: 'S3', type: 'talk' });
  seed(registry, (tx) => tx.run("INSERT INTO lease (session) VALUES ('S1')"));
  const taken = new Error('the act is accepted, and undone');
  const actors = [{ name: 'H' }, TOOL, ...['S1', 'S2', 'S3'].map((address) => ({ session: address, attempt: 1 }))];
  const answers = () => Object.fromEntries(ACTS.map((act) => [act, actors.map((actor) => {
    try {
      return registry.write(actor, act, () => { throw taken; });
    } catch (error) {
      return error === taken ? 'taken' : `${error.code}: ${error.message}`;
    }
  })]));
  const without = answers();
  assert.deepEqual([without.launch[2], without.cost[1], without.close[4]], ['taken', 'taken', 'session-closed: S3 is closed']);
  for (const value of ['{}', cost(4.1), cost(4.1, PART), 'no JSON']) {
    seed(registry, (tx) => tx.run('UPDATE session SET cost = ?', value));
    assert.deepEqual(answers(), without, value);
  }
});
