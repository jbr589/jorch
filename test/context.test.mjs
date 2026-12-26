// The context of a session: how its size is read in what the harness writes, and what T tells it at 200,000 tokens and above. The
// size is known only for the session that calls: a test writes the answer of the model, then looks as that session.
import { makeRepo, seed, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTEXT_STEP, CONTEXT_THRESHOLD, DELIVERY_DELAY as D, VERSION } from '../src/config.mjs';
import { contextSize } from '../src/harness/claude-code.mjs';
import { identity } from '../src/hold.mjs';
import { acknowledge, evaluate, render, take } from '../src/pending.mjs';
import { ok, planText, startProject, until } from './helpers/e2e.mjs';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/transcripts/${name}.jsonl`, import.meta.url));
const row = (value) => `${JSON.stringify(value)}\n`;
const answer = (tokens) => row({ type: 'assistant', message: { role: 'assistant', usage: { cache_read_input_tokens: tokens } } });
const BOUNDARY = row({ type: 'system', subtype: 'compact_boundary' });

// ---- The size ----

test('the size is what the last answer says that the model was given: unknown after a compaction, until the next one', (t) => {
  const sizes = {
    'context-answered': 37_424, // the last row of an assistant is one of the harness itself, with zeros
    'context-cut': 201_005, // the last row is half written
    'context-compacted': null,
    'context-after-compaction': 90_453,
    typed: null, // no answer yet
  };
  for (const [name, size] of Object.entries(sizes)) assert.equal(contextSize(fixture(name)), size, name);
  // What cannot be read: no file, a folder, no conversation known. Not a mode, which root reads through.
  const dir = tempDir(t);
  assert.deepEqual([join(dir, 'none'), dir, undefined].map(contextSize), [null, null, null]);
});

test('100 readings of a file of 40 MB in less than a second; an answer further than its last 512 KiB is unknown', (t) => {
  const file = join(tempDir(t), 'long.jsonl');
  const filler = (length) => row({ type: 'user', message: { role: 'user', content: 'x'.repeat(length) } });
  writeFileSync(file, answer(100_000) + filler(100_000).repeat(400) + answer(150_000) + filler(500_000));
  // The time of the processor: the one of the clock would depend on what else the machine does.
  const before = process.cpuUsage();
  for (let i = 0; i < 100; i++) assert.equal(contextSize(file), 150_000);
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 1_000_000, `${(user + system) / 1000} ms`);
  appendFileSync(file, filler(600_000));
  assert.equal(contextSize(file), null);
});

// ---- The item ----

const [MAIN, RUN, TALK] = ['S1', 'S2', 'S3'].map((session) => ({ session, attempt: 1 }));

// `S1` is the orchestrator, `S2` runs a plan, `S3` is a talk; all idle. The process of the test stands for their harnesses.
function setUp(t) {
  const made = makeRepo(t);
  const registry = made.registry();
  const write = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  write("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, listener, turn, turn_at, harness_id,
    permission_mode) VALUES (?, ?, ?, ?, 'active', 1, ?, ?, 0, ?, 'one', 'manual')`;
  const file = (address, conversation = 'one') => join(made.root, `${address}-${conversation}.jsonl`);
  for (const [address, type] of [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'talk']]) {
    write(session, address, type.toUpperCase(), made.repo, type, identity(), identity(), Date.now());
    write("INSERT INTO transcript VALUES (?, 'one', ?)", address, file(address));
  }
  write("INSERT INTO lease (session) VALUES ('S1')");
  write("INSERT INTO plan (repo, name, path, state) VALUES (?, 'p', 'p.md', 'running')", made.repo);
  write("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S2', 'r', ?)", VERSION);

  const project = {
    ...{ ...made, registry, write, file },
    // What any command of this session does, or its `wait`: `caller()` reads who it is in the environment.
    look({ session: address, attempt }, now) {
      Object.assign(process.env, { JORCH_SESSION: address, JORCH_ATTEMPT: String(attempt) });
      try {
        evaluate(registry, now);
      } finally {
        delete process.env.JORCH_SESSION;
        delete process.env.JORCH_ATTEMPT;
      }
    },
    // The model answers in the window of this session, which then looks.
    reach(actor, tokens) {
      appendFileSync(file(actor.session), answer(tokens));
      project.look(actor);
    },
    hook: (event, source, { session: address }, conversation = 'one') => made.jorch(['hook'], {
      env: { JORCH_SESSION: address, JORCH_ATTEMPT: '1' },
      input: JSON.stringify({ hook_event_name: event, source, session_id: conversation, transcript_path: file(address, conversation) }),
    }),
    items: ({ session: address }) =>
      registry.all("SELECT object, handled FROM notice WHERE kind = 'context' AND recipient = ? ORDER BY id", address)
        .map(({ object, handled }) => `${object}${handled ? ' closed' : ''}`),
  };
  return project;
}

test('an item at 200,000 tokens and none at one less, then one at each 50,000 above, acknowledged or not', (t) => {
  const { look, reach, items, registry } = setUp(t);
  assert.deepEqual([CONTEXT_THRESHOLD, CONTEXT_STEP], [200_000, 50_000]);
  reach(RUN, 199_999);
  assert.deepEqual(items(RUN), []);
  reach(RUN, 200_000);
  assert.deepEqual(items(RUN), ['200000']);
  look(RUN);
  reach(RUN, 249_999);
  assert.deepEqual(items(RUN), ['200000'], 'once');
  reach(RUN, 250_000);
  assert.deepEqual(items(RUN), ['200000 closed', '250000']);
  acknowledge(registry, RUN, 2);
  reach(RUN, 299_999);
  reach(RUN, 240_000);
  reach(RUN, 260_000);
  assert.deepEqual(items(RUN), ['200000 closed', '250000 closed'], 'acknowledged, nothing before the next step');
  reach(RUN, 312_345);
  assert.deepEqual(items(RUN), ['200000 closed', '250000 closed', '300000']);
  // Two steps between two looks make one item.
  reach(TALK, 421_000);
  assert.deepEqual(items(TALK), ['400000']);
});

test('the item is for the session itself, never for the role, and says what its job allows', (t) => {
  const { reach, registry } = setUp(t);
  for (const actor of [MAIN, RUN, TALK]) reach(actor, 200_000);
  const told = registry.all("SELECT recipient FROM notice WHERE kind = 'context' ORDER BY id");
  assert.deepEqual(told.map(({ recipient }) => recipient), ['S1', 'S2', 'S3']);
  assert.match(render(take(registry, MAIN)), /^notice 1: context 200000\nthe context of S1 has reached 200000 tokens\nNext: .*jorch handover --note <file>[^]*jorch ack 1$/);
  assert.match(render(take(registry, RUN)), /\nNext: .*nothing left in the background, jorch handover --note <file>/);
  assert.match(render(take(registry, TALK)), /\nNext: report where it stands, then tell the human/);
  // A run that `jorch handover` would refuse is told what is left to do.
  for (const [tokens, state, next] of [[250_000, 'done', 'only the report is left'], [300_000, 'no go', 'commit, and report']]) {
    seed(registry, (tx) => void tx.run('UPDATE plan SET state = ?', state));
    reach(RUN, tokens);
    const given = render(take(registry, RUN));
    assert.match(given, new RegExp(`\nNext: ${next}`));
    assert.doesNotMatch(given, /handover/);
  }
  seed(registry, (tx) => void tx.run('UPDATE run SET live = 0')); // reopened, it has nothing to hand over
  reach(RUN, 350_000);
  assert.match(render(take(registry, RUN)), /\nNext: report where it stands, then tell the human/);
});

test('only the session that calls is looked at, under its present attempt, and a run that has reported works no more', (t) => {
  const { write, look, reach, items, file, registry } = setUp(t);
  for (const { session } of [MAIN, RUN, TALK]) writeFileSync(file(session), answer(300_000));
  evaluate(registry);
  look(TALK);
  assert.deepEqual([MAIN, RUN, TALK].map(items), [[], [], ['300000']]);
  look({ session: 'S2', attempt: 0 });
  write("UPDATE session SET state = 'reported' WHERE address IN ('S2', 'S3')");
  look(RUN);
  assert.deepEqual(items(RUN), []);
  reach(TALK, 350_000);
  assert.deepEqual(items(TALK), ['300000 closed', '350000'], 'the human may go on in a talk that has reported');
  write("UPDATE session SET state = 'active' WHERE address = 'S2'");
  look(RUN);
  assert.deepEqual(items(RUN), ['300000']);
});

test('what cannot be read signals nothing, and neither do a subagent nor a conversation that the human has cleared', async (t) => {
  const { look, items, file, hook } = setUp(t);
  look(RUN); // no file
  writeFileSync(file('S2'), row({ type: 'user', message: { content: 'x'.repeat(600_000) } }));
  look(RUN);
  mkdirSync(join(file('S2').replace('.jsonl', ''), 'subagents'), { recursive: true });
  writeFileSync(join(file('S2').replace('.jsonl', ''), 'subagents', 'agent-1.jsonl'), answer(300_000));
  look(RUN);
  assert.deepEqual(items(RUN), []);
  // The conversation of 300,000 tokens is a former one before anybody has looked.
  writeFileSync(file('S3'), answer(300_000));
  await hook('SessionStart', 'clear', TALK, 'two');
  look(TALK);
  writeFileSync(file('S3', 'two'), answer(20_000));
  look(TALK);
  assert.deepEqual(items(TALK), []);
});

test('a size back under the threshold closes the item, and every step is told again', (t) => {
  const { reach, items, registry } = setUp(t);
  reach(MAIN, 260_000);
  reach(MAIN, 199_999);
  assert.deepEqual(items(MAIN), ['250000 closed']);
  reach(MAIN, 200_000);
  assert.deepEqual(items(MAIN), ['250000 closed', '200000']);
  acknowledge(registry, MAIN, 2);
  reach(MAIN, 90_453);
  reach(MAIN, 200_000);
  assert.deepEqual(items(MAIN), ['250000 closed', '200000 closed', '200000']);
});

test('a compaction closes the item before the next answer: it is not given again, nor told of the former size', async (t) => {
  const { look, reach, items, file, hook, registry } = setUp(t);
  reach(MAIN, 376_729);
  assert.equal(take(registry, MAIN).length, 1);
  await hook('SessionStart', 'compact', MAIN);
  look(MAIN); // the harness has not written yet that it has compacted
  appendFileSync(file('S1'), BOUNDARY);
  look(MAIN, Date.now() + 5 * D); // idle since then
  assert.deepEqual([take(registry, MAIN), items(MAIN)], [[], ['350000 closed']]);
  assert.equal(registry.get("SELECT count(*) AS n FROM notice WHERE kind = 'late'").n, 0);
  reach(MAIN, 90_453);
  assert.deepEqual(items(MAIN), ['350000 closed']);
  reach(MAIN, 200_000);
  assert.deepEqual(items(MAIN), ['350000 closed', '200000']);
});

test('ignored, the item of a run is signalled to the orchestrator, and the one of the orchestrator to the human', (t) => {
  const { reach, registry } = setUp(t);
  reach(RUN, 200_000);
  reach(MAIN, 200_000);
  const { since } = registry.get('SELECT max(since) AS since FROM notice');
  evaluate(registry, registry.get('SELECT min(since) AS since FROM notice').since + D - 1);
  const signals = () => registry.all("SELECT recipient, object FROM notice WHERE kind = 'late' ORDER BY id").map(Object.values);
  assert.deepEqual(signals(), []);
  evaluate(registry, since + D);
  assert.deepEqual(signals(), [['S0', 'S2'], ['H', 'S1']]);
});

// ---- With the real commands ----

test('a command of the session gives it the item, its own wait wakes it at the next step, and status shows the size', async (t) => {
  const project = await startProject(t, { 'p.md': planText() });
  const { O, H, fake } = project;
  await O.think(212_345);
  assert.match(ok(await O.jorch('status')).stderr, /^notice 1: context 200000\n[^]*jorch handover --note <file>/);
  fake.listen();
  await O.endTurn();
  await O.think(250_000);
  await until('the session is woken', async () => (await O.woken()).some((text) => /^notice 2: context 250000\n/.test(text)));
  assert.match(ok(await H('status')).stdout, /^S1 JORCH: active.*\n {2}context: 250000$/m);
});
