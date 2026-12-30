// Criterion 1: one run from the go to the closure, with a fix asked by the review, and the whole registry that it leaves.
import { MODELS, NOTHING, ok, planText, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { HOOKS, VERSION } from '../../src/config.mjs';

const CRITERION = ['node', '--test', 'test/hello.test.mjs'];
const PLAN = planText('hello', { criterion: CRITERION, dod: ['it says hello', 'it says it to somebody'] });
const code = (body) => `export const hello = (name) => ${body};\n`;
const says = (...lines) =>
  `import assert from 'node:assert/strict';\nimport { hello } from '../src/hello.mjs';\n${testFile('says hello', lines.join(' '))}`;

test('one run, from the go to the closure, with a review fix: the registry is the expected one', async (t) => {
  const began = Date.now();
  const project = await startProject(t, { 'p.md': PLAN });
  const { O, S, git, repo, state } = project;
  const base = git('rev-parse', 'dev');

  // The orchestrator asks the go, the human gives it, and a waiting command says what to do next, each time.
  await project.go();
  await O.endTurn(null); // during the turn of the answer, a wait keeps it back
  const go = ok(await O.jorch('wait')).stdout;
  assert.match(go, /^notice 1: gate-decided G1\n[^]*\nNext: run jorch launch hello\n/);
  await O.type(go, { origin: 'task-notification' }); // woken by it
  assert.match(ok(await O.jorch('launch', 'hello')).stdout, /^S2 runs hello\. /);
  ok(await S.jorch('status')); // its harness listens once its first prompt is recorded: the order of the events is then known
  ok(await O.jorch('ack', '1'));
  const waiting = O.jorch('wait');
  const listens = async () => (await project.rows('event')).filter(({ act }) => act === 'listen').length;
  await until('the second wait', async () => (await listens()) === 2);

  // The task, checked green; then a finding of the review, fixed, checked again and reviewed again.
  ok(await S.jorch('task', 'start'));
  const first = project.commit({ 'src/hello.mjs': code("'hello'"), 'test/hello.test.mjs': says("assert.equal(hello(), 'hello');") });
  assert.match(ok(await S.jorch('task', 'check')).stdout, new RegExp(`^green: ${first}\n.*fresh review`));
  project.review(first, 'S2', '1 finding');
  const head = project.commit({
    'src/hello.mjs': code("(name ? `hello ${name}` : 'hello')"),
    'test/hello.test.mjs': says("assert.equal(hello(), 'hello');", "assert.equal(hello('Ada'), 'hello Ada');"),
  });
  assert.match(ok(await S.jorch('task', 'check')).stdout, new RegExp(`^green: ${head}\n`));
  project.review(head);
  const integrated = ok(await project.integrate()).stdout;
  const merge = git('rev-parse', 'dev');
  assert.equal(integrated, `${head} is integrated: ${base}..${merge}\ntests: 1 ran in 1 file: test/hello.test.mjs. \
The criterion was not played again: the merge holds the files that the check has judged.\n`);

  const filed = await project.report({ Detail: '\n- D1: src/hello.mjs\n- D2: test/hello.test.mjs\n- Deviations: none' });
  assert.equal(ok(filed).stdout, 'report 1 is filed: done, OK. What becomes of it will be handed to you\n');
  const told = ok(await waiting).stdout;
  await S.endTurn([{ id: 'b1', type: 'shell', status: 'running', description: 'waits', command: 'jorch wait' }]);
  assert.match(told, /^notice 2: report S2\nS2 reports done \(report 1, OK\)\nNext: jorch close S2\n/);
  assert.match(ok(await O.jorch('close', 'S2')).stdout, /^S2 is closed\nused: \d+ min, at least 0 tokens read, 0 written; no estimate\n$/);

  // Git: one merge of the reviewed head on the trunk, nothing left of the session, the checkout of the human untouched.
  assert.equal(git('rev-parse', 'dev'), merge);
  assert.equal(git('show', '-s', '--format=%P', merge), `${base} ${head}`);
  assert.equal(git('diff', '--name-only', base, 'dev'), 'src/hello.mjs\ntest/hello.test.mjs');
  assert.deepEqual(project.left(), NOTHING);
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.deepEqual(project.fake.groups(), ['S1-1']);
  assert.equal(ok(await O.jorch('status')).stdout, 'S1 JORCH: active\n  context: unknown\n');

  // The registry. What git, the harness and this test know is replaced by its name, times and processes by what they are.
  const revision = git('rev-parse', 'dev:p.md');
  const root = git('rev-parse', 'main');
  const names = { [root]: 'ROOT', [base]: 'BASE', [first]: 'FIRST', [head]: 'HEAD', [merge]: 'MERGE', [revision]: 'PLAN' };
  for (const { address, id, prompt } of project.fake.runs()) {
    names[id] = `TALK-${address}`;
    names[createHash('sha256').update(prompt.trim()).digest('hex')] = `PROMPT-${address}`;
  }
  Object.assign(names, { [state]: 'STATE', [repo]: 'REPO', [revision.slice(0, 12)]: 'SHORT' });
  const known = (text) => Object.entries(names).reduce((all, [id, name]) => all.replaceAll(id, name), text);
  const isTime = (value) => Number.isInteger(value) && value >= began && value <= Date.now();
  const neutral = (key, value) => {
    if (/(^|_)at$/.test(key)) return isTime(value) ? 'TIME' : value;
    if (['process', 'listener'].includes(key) && value) return Object.keys(JSON.parse(value)).join(' ');
    return typeof value === 'string' ? known(value).replace(/^toolu_[\w-]{36}$/, 'CALL') : value;
  };
  const found = {};
  for (const { table, ...row } of await project.rows()) {
    (found[table] ??= []).push(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, neutral(key, value)])));
  }
  const { event, meta, ...tables } = found;
  assert.match(meta[0].id, /^[0-9a-f]{8}$/);
  assert.deepEqual(meta, [{ id: meta[0].id, schema: 10, tool: VERSION }]);
  assert.deepEqual(tables, expected);
  assert.ok(event.every(({ at, id }, index) => at === 'TIME' && id === index + 1));
  const line = ({ actor, attempt, act, object, detail }) => [actor, attempt, act, object, detail].filter((one) => one !== null).join(' ');
  // T notes a session seen idle without its wait, and erases the note: when a command falls there is a matter of timing.
  assert.deepEqual(event.map(unmeasured).map(line).filter((one) => one !== 'T observed'), EVENTS);
  for (const { detail } of event.filter(({ act }) => ['task-check', 'integrate'].includes(act))) assert.ok(JSON.parse(detail).waited >= 0);
});

const session = {
  ...{ repo: 'REPO', attempt: 1, holder: null, deadline: null, process: 'pid starttime boot_id' },
  ...{ permission_mode: 'manual', interactive: 0, need: null, gate: null, hooks: HOOKS, noted: null, tier: null, effort: null },
  ...{ deaf_since: null, turn_at: 'TIME', dialog: null, kept: null, key_file: null, chrome: 0 },
};
// Given once to the orchestrator by its wait, while its turn ran: the start of its delays waits for the end of that turn.
const notice = {
  ...{ recipient: 'S0', attempt: null, handled: 1, at: 'TIME', marks: 1, marked_at: 'TIME', mark_attempt: 1 },
  ...{ since: null, signalled: 0 },
};
const expected = {
  repo: [{ path: 'REPO', trunk: 'dev', label: 'repo', root: 'ROOT' }],
  plan: [{ id: 1, repo: 'REPO', name: 'hello', path: 'p.md', revision: 'PLAN', state: 'done', attempts: 1, ceiling: 5 }],
  session: [
    { ...session, address: 'S1', name: 'JORCH', type: 'orchestrator', state: 'active', started_by: 'H',
      harness_id: 'TALK-S1', turn: 1, background: null, closed_at: null, cost: null, listener: 'pid starttime boot_id' },
    { ...session, address: 'S2', name: 'HELLO', type: 'run', state: 'closed', started_by: 'S1',
      harness_id: 'TALK-S2', turn: 0, background: '[]', closed_at: 'TIME', listener: null,
      cost: '{"usd":null,"models":{},"whole":false,"read":0,"written":0}' },
  ],
  lease: [{ id: 1, session: 'S1', state: 'active' }],
  run: [{ id: 1, plan: 1, session: 'S2', revision: 'PLAN', version: VERSION, live: 0 }],
  transcript: ['S1', 'S2'].map((one) => ({ session: one, harness_id: `TALK-${one}`, path: `STATE/fake/TALK-${one}.jsonl` })),
  sent_prompt: [{ id: 1, session: 'S1', fingerprint: 'PROMPT-S1' }, { id: 2, session: 'S2', fingerprint: 'PROMPT-S2' }],
  worktree: [{ session: 'S2', path: 'STATE/worktrees/S2', branch: 'S2', base: 'BASE', state: 'removed' }],
  task: [
    {
      ...{ run: 1, state: 'done', holder: null, deadline: null, failures: 0, start_commit: 'BASE', checked_commit: 'HEAD' },
      results: '{"FIRST":{"green":true},"HEAD":{"green":true}}',
      ...{ started_at: 'TIME', ended_at: 'TIME', writer: null },
    },
  ],
  gate: [
    {
      ...{ id: 1, session: 'S1', type: 'go', plan: 1, revision: 'PLAN', state: 'decided', decision: 'go', executed: 0, note: null, chrome: 0 },
      question: `Give the go to plan hello (p.md, revision SHORT)?
Writes the work: implement, tier standard (${MODELS.standard} today), usual effort.
Estimate: none given.
Trial: none.`,
      answer: 'Give the go (Recommended)',
      options: JSON.stringify([
        ['Give the go (Recommended)', 'go', 'It may be launched, then merged into the trunk once green, at this revision only.'],
        ['Not now', null, 'Nothing starts, and a go already given is withdrawn: nothing more is merged.'],
      ]),
      ...{ tool_use: 'CALL', decided_at: 'TIME' },
      ...{ target: 'hello', subject: '', source: 'question', entry: null, asks: 1, asked_at: 'TIME' },
      ...{ repo: 'REPO', tier: null, effort: null, writer: null, trial: null },
    },
  ],
  integration: [
    {
      ...{ id: 1, session: 'S2', run: 1, at: 'TIME', state: 'integrated', holder: null, deadline: null },
      ...{ head: 'HEAD', expected: 'BASE', merge: 'MERGE' },
      evidence: JSON.stringify({
        review: { file: 'STATE/out/S2/review.md', verdict: 'Verdict: no finding, commit HEAD', critical: 0, major: 0, minor: 0 },
        tests: { files: ['test/hello.test.mjs'], ran: 1 },
      }),
    },
  ],
  report: [
    {
      ...{ id: 1, session: 'S2', version: 1, verdict: 'done', stale: 0, precheck: 'OK', anomalies: '[]', acknowledged: 1 },
      fields: JSON.stringify({
        ...{ Verdict: 'done', Integration: 'BASE..MERGE', SHA: 'HEAD', 'Open points': 'none', Frictions: 'none' },
        ...{ Review: 'no finding', Tests: '1 passed', Deviations: 'none' },
      }),
      detail: '- D1: src/hello.mjs\n- D2: test/hello.test.mjs\n- Deviations: none',
      at: 'TIME',
    },
  ],
  notice: [
    { ...notice, id: 1, kind: 'gate-decided', object: 'G1', text: 'G1 (go, S1): "Give the go (Recommended)"\nNext: run jorch launch hello' },
    { ...notice, id: 2, kind: 'report', object: 'S2', text: 'S2 reports done (report 1, OK)\nNext: jorch close S2' },
  ],
};
// An event without what jorch measured of its turn, which is never the same twice, or is missing.
const MEASURES = ['waited', 'held', 'beside', 'free', 'load', 'cpu'];
function unmeasured({ detail, ...event }) {
  if (!detail?.startsWith('{')) return { ...event, detail };
  const kept = Object.entries(JSON.parse(detail)).filter(([key]) => !MEASURES.includes(key));
  return { ...event, detail: kept.length ? JSON.stringify(Object.fromEntries(kept)) : null };
}
// Who, under which attempt number, did what, to what, without these measures.
const EVENTS = [
  ...['H start S1', 'T opening S1', 'S1 1 claim', 'S1 1 SessionStart S1 {"source":"startup","conversation":"TALK-S1"}', 'S1 1 UserPromptSubmit S1'],
  ...['S1 1 gate-ask G1', 'S1 1 PostToolUse S1', 'S1 1 gate-answer G1 [{"gate":"G1","answered":"Give the go (Recommended)"}]', 'S1 1 Stop S1'],
  ...['S1 1 listen S1', 'S1 1 deliver S1 [1]', 'S1 1 UserPromptSubmit S1', 'S1 1 launch S2', 'T opening S2', 'S2 1 claim', 'S2 1 SessionStart S2 {"source":"startup","conversation":"TALK-S2"}', 'S2 1 UserPromptSubmit S2', 'S1 1 handled 1', 'S1 1 listen S1'],
  ...['S2 1 task-start BASE', 'S2 1 task-check FIRST', 'S2 1 task-checked FIRST {"green":true}'],
  ...['S2 1 task-check HEAD', 'S2 1 task-checked HEAD {"green":true}', 'S2 1 integrate S2'],
  // The merge is recorded, then its tests, then its landing.
  ...['S2 1 prepared S2 {"expected":"BASE","merge":"MERGE"}', 'S2 1 prepared S2 {"expected":"BASE","merge":"MERGE"}'],
  ...['S2 1 integrated S2 {"expected":"BASE","merge":"MERGE"}'],
  ...['S2 1 report S2 {"version":1,"verdict":"done","precheck":"OK"}', 'S1 1 deliver S1 [2]', 'S2 1 Stop S2', 'S1 1 close S2', 'T removing S2', 'T removed S2'],
  'T cost S2 {"kept":true}',
];
