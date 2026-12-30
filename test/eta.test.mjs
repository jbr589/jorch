// `jorch eta`: each rule of the table, of the queue and of the range, on a registry made here, with fixed times and a fixed time zone.
// The events are written as the code writes them: `launch`, `integrated`, `merge-found`, `report` and `PermissionRequest` are about
// the session, `task-check` is about a commit and made by the session, `claim` is about nothing.
import { PROJECT, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { etaText } from '../src/eta.mjs';
import { heavyState } from '../src/heavy.mjs';
import { identity } from '../src/hold.mjs';
import { SCHEMA } from '../src/registry.mjs';
import { fingerprint } from '../src/harness/claude-code.mjs';
import { planText } from './helpers/e2e.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

process.env.TZ = 'Europe/Paris';
const APPROVED = await approveAll();

const MIN = 60_000;
const NOT_READ = 'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update';
const DAY = 24 * 60 * MIN;
// A time of the day of the tests, 27 December 2026.
const T = (time) => Date.parse(`2026-12-27T${time}:00+01:00`);
const NOW = T('14:25');
const DEAD = JSON.stringify({ pid: 1, starttime: 0, boot_id: 'x' });
const COMMIT = 'c'.repeat(40);

// The orchestrator S1 and a repository `jorch`. Everything is written as it would stand in the registry.
function setUp(t, files = {}) {
  const made = makeRepo(t, files);
  const registry = made.registry();
  const sql = (text, ...values) => seed(registry, (tx) => tx.run(text, ...values));
  sql("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'jorch')", made.repo);
  sql("INSERT INTO session (address, name, repo, type, state, process) VALUES ('S1', 'JORCH', ?, 'orchestrator', 'active', ?)",
    made.repo, identity());
  const event = (at, actor, act, object = null) =>
    sql('INSERT INTO event (at, actor, act, object) VALUES (?, ?, ?, ?)', at, actor, act, object);

  function session(address, type, name, { state = 'active', repo = made.repo, ...rest } = {}) {
    const row = { address, type, name, state, repo, process: identity(), turn: 1, ...rest };
    sql(`INSERT INTO session (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
      ...Object.values(row));
    return address;
  }
  const check = (address, at) => event(at, address, 'task-check', COMMIT);
  const merged = (address, at, act = 'integrated') => event(at, address, act, address);
  function report(address, at, verdict = 'done') {
    const { n } = registry.get('SELECT count(*) + 1 AS n FROM report WHERE session = ?', address);
    sql(`INSERT INTO report (session, version, verdict, fields, detail, precheck, at) VALUES (?, ?, ?, '{}', '', 'OK', ?)`,
      address, n, verdict, at);
    event(at, address, 'report', address);
  }
  // A session at work, started at `at`, whose window has claimed it.
  function started(address, type, name, at, more) {
    session(address, type, name, more);
    event(at, type === 'run' ? 'S1' : 'H', { run: 'launch', framing: 'frame', talk: 'talk' }[type], address);
    event(at + 1000, address, 'claim');
    return address;
  }
  let pasts = 0;
  // A session of the past, its steps in minutes from its start: `check`, `merge`, `end`; `undefined`, it has no such event.
  function past({ type = 'run', check: checked, merge, end, start = NOW - 40 * DAY + pasts * 60 * MIN, repo }) {
    const address = `S${100 + ++pasts}`;
    session(address, type, 'PAST', { state: 'closed', ...(repo && { repo }) });
    event(start, type === 'run' ? 'S1' : 'H', type === 'run' ? 'launch' : 'frame', address);
    if (checked !== undefined) check(address, start + checked * MIN);
    if (merge !== undefined) merged(address, start + merge * MIN);
    if (end !== undefined) report(address, start + end * MIN);
    return address;
  }
  const many = (count, steps) => Array.from({ length: count }, () => past(steps));
  function gate(address, asked, more = {}) {
    const row = { session: address, type: 'arbitration', target: address, subject: `${asked} ${pasts++}`, question: 'q',
      options: '[]', asked_at: asked, ...more };
    sql(`INSERT INTO gate (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
      ...Object.values(row));
    return registry.get('SELECT max(id) AS id FROM gate').id;
  }
  function said(address, ...rows) {
    const path = join(made.root, `${address}.jsonl`);
    appendFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    sql('INSERT INTO transcript VALUES (?, ?, ?) ON CONFLICT DO NOTHING', address, address, path);
  }
  const eta = (now = NOW) => etaText(registry, now);
  // The cells of the row of a session.
  function row(address, now) {
    const line = eta(now).split('\n').find((it) => it.startsWith(`| ${address} `)) ?? assert.fail(`no row of ${address}`);
    const [, name, since, ends, step, why] = line.split(/(?<!\\)\|/).map((cell) => cell.trim());
    return { name, since, ends, step, why };
  }
  return { ...made, registry, sql, event, session, started, check, merged, report, past, many, gate, said, eta, row };
}
const cells = (made, address, now, ...keys) => {
  const found = made.row(address, now);
  return keys.map((key) => found[key]);
};

// ---- The range ----

test('the range goes from the 15th to the 85th percentile of the time left, between the nearest ranks, rounded out', (t) => {
  const made = setUp(t);
  for (const end of [607, 7, 307, 107, 507, 207, 407]) made.past({ check: 10, merge: end + 100, end: end + 100 });
  made.started('S2', 'run', 'A', NOW - 5 * MIN);
  // Left after 5 min: 102, 202 ... 702. Rank 0.9 gives 192, rank 5.1 gives 612: 17:37 and 00:37. A hundredth more or less is seen.
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['17:35-tomorrow 00:40', '7 past runs']);
});

test('only the past sessions whose step lasted at least as long as the present one count', (t) => {
  const made = setUp(t);
  made.many(5, { check: 10, end: 500 });
  made.many(5, { check: 20, end: 60 });
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['15:05-15:05', '5 past runs']);
  assert.deepEqual(cells(made, 'S2', NOW + MIN, 'why'), ['longer than most past runs']);
});

test('the length of a step of a past session leaves its waits out', (t) => {
  const made = setUp(t);
  // Five lasted 100 minutes to their check, 80 of them for the human: 20 of work. Five lasted 50, all of work.
  for (const address of made.many(5, { check: 100, end: 100 })) {
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    made.gate(address, start + 10 * MIN, decided(start + 90 * MIN));
  }
  made.many(5, { check: 50, end: 60 });
  made.started('S2', 'run', 'A', NOW - 30 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['14:55-14:55', '5 past runs']);
});

test('under five sessions there is no range: the past holds too few, or too few lasted so long', (t) => {
  const made = setUp(t);
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  const why = () => cells(made, 'S2', NOW, 'ends', 'why');
  assert.deepEqual(why(), ['no estimate', 'no past run']);
  made.past({ check: 30, end: 60 });
  assert.deepEqual(why(), ['no estimate', 'only 1 past run']);
  made.many(3, { check: 30, end: 60 });
  assert.deepEqual(why(), ['no estimate', 'only 4 past runs']);
  made.past({ check: 10, end: 60 });
  assert.deepEqual(why(), ['no estimate', 'longer than most past runs']);
  made.past({ check: 30, end: 60 });
  assert.deepEqual(why(), ['15:05-15:05', '5 past runs']);
});

test('the past is the 50 sessions that reported done last, their first done report being their end', (t) => {
  const made = setUp(t);
  made.many(10, { check: 30, end: 600, start: NOW - 90 * DAY }); // older, though written first
  made.many(50, { check: 30, end: 60 });
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['15:05-15:05', '50 past runs']);
});

test('a blocked report ends nothing, a later done report moves no end, and a reopened session is left out', (t) => {
  const made = setUp(t);
  const all = made.many(5, { check: 30 });
  for (const address of all) {
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    made.report(address, start + 40 * MIN, 'blocked');
    made.report(address, start + 60 * MIN);
    made.report(address, start + 600 * MIN);
  }
  const reopened = made.past({ check: 30, end: 600 });
  made.event(NOW - DAY, 'H', 'reopen', reopened);
  made.past({ type: 'framing', merge: 30, end: 600 });
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['15:05-15:05', '5 past runs']);
});

test('a session that is sent back after its done report is not part of its own past', (t) => {
  const made = setUp(t);
  made.many(4, { check: 30, merge: 40, end: 60 });
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  made.check('S2', NOW - 10 * MIN);
  made.merged('S2', NOW - 5 * MIN);
  made.report('S2', NOW - MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'step', 'why'), ['merged, reports', 'only 4 past runs']);
});

test('a run handed over is one, from its first launch, in the past as at work, with the runs of every repository', (t) => {
  const made = setUp(t);
  made.sql("INSERT INTO repo (path, trunk, label) VALUES ('/elsewhere', 'dev', 'other')");
  const handOver = (from, to, at) => made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
    VALUES (?, 1, ?, '', 'transferred', 0, ?)`, from, to, at);
  made.many(4, { check: 30, end: 60, repo: '/elsewhere' });
  const [first, second] = [made.past({}), made.session('S300', 'run', 'PAST', { state: 'closed' })];
  const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", first).at;
  made.check(second, start + 30 * MIN);
  made.report(second, start + 60 * MIN);
  made.sql("UPDATE session SET state = 'closed' WHERE address = ?", first);
  handOver(first, second, start + 10 * MIN);
  made.session('S2', 'run', 'A', { state: 'closed' });
  made.event(NOW - 20 * MIN, 'S1', 'launch', 'S2');
  made.started('S3', 'run', 'A', NOW - 5 * MIN);
  made.sql("DELETE FROM event WHERE act = 'launch' AND object = 'S3'");
  handOver('S2', 'S3', NOW - 5 * MIN);
  assert.deepEqual(cells(made, 'S3', NOW, 'since', 'ends', 'why'), ['14:05', '15:05-15:05', '5 past runs']);
});

// The job of `from` is now held by `to`, which claimed it at `at`.
function relieve(made, from, to, type, at) {
  made.sql('UPDATE session SET state = ? WHERE address = ?', 'closed', from);
  made.session(to, type, 'A');
  made.event(at, to, 'claim');
  made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
    VALUES (?, 1, ?, '', 'transferred', 0, ?)`, from, to, at);
}

test('what was to relieve a past run and has not is not a past run of its own', (t) => {
  const made = setUp(t);
  // The last one reported while its handover was still open: nothing has given it up yet.
  made.many(4, { check: 30, end: 60 }).forEach((address, rank) => {
    const next = made.session(`S${200 + rank}`, 'run', 'PAST', { state: 'closed' });
    made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
      VALUES (?, 1, ?, '', ?, 0, 0)`, address, next, rank < 3 ? 'given-up' : 'open');
  });
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['no estimate', 'only 4 past runs']);
});

test('once a handover is given up, the run keeps its times and its waits, and what was to relieve it has none of them', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'A', ago(60));
  made.gate('S2', ago(50), decided(ago(40)));
  made.event(ago(35), 'S2', 'PermissionRequest', 'S2');
  made.event(ago(30), 'S2', 'PostToolUse', 'S2');
  made.session('S3', 'run', 'A');
  made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
    VALUES ('S2', 1, 'S3', '', 'open', 0, ?)`, ago(20));
  assert.equal(made.row('S3').since, '13:25', 'while it is open, the job is the one it takes over');
  made.sql("UPDATE handover SET state = 'given-up'");
  // 45 of 100 minutes of work are done.
  assert.deepEqual(cells(made, 'S2', NOW, 'since', 'ends', 'step'), ['13:25', '15:20-15:20', 'writes the change']);
  assert.deepEqual(cells(made, 'S3', NOW, 'since', 'ends'), ['', 'no estimate'], 'not yet closed');
});

test('the first check of a run that was handed over, and a check after its merge, count whoever made them', (t) => {
  const made = setUp(t);
  made.started('S2', 'run', 'A', ago(100));
  made.check('S2', ago(60));
  relieve(made, 'S2', 'S3', 'run', ago(5));
  const at = () => cells(made, 'S3', NOW, 'since', 'step');
  assert.deepEqual(at(), ['13:25', 'checks and corrects']);
  made.merged('S2', ago(40));
  assert.deepEqual(at(), ['13:45', 'merged, reports']);
  made.check('S2', ago(20));
  assert.deepEqual(at(), ['13:25', 'checks and corrects']);
});

test('a framing sent back or written to before it was handed over is in its first step still', (t) => {
  const made = setUp(t);
  made.started('S2', 'framing', 'BACK', ago(60));
  made.started('S3', 'framing', 'WORDS', ago(60));
  made.started('S4', 'framing', 'LANDED', ago(60));
  for (const address of ['S2', 'S3', 'S4']) made.merged(address, ago(30));
  made.report('S2', ago(20));
  made.said('S3', { type: 'user', timestamp: new Date(ago(20)).toISOString(), origin: { kind: 'human' },
    message: { content: 'change this' } });
  relieve(made, 'S2', 'S5', 'framing', ago(5));
  relieve(made, 'S3', 'S6', 'framing', ago(5));
  relieve(made, 'S4', 'S7', 'framing', ago(5));
  assert.deepEqual(['S5', 'S6', 'S7'].map((address) => made.row(address).step),
    ['frames the plan', 'frames the plan', 'landed, reports']);
});

test('what takes over a session that was reopened is here again too, once the handover is made', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'A', ago(60));
  made.event(ago(20), 'H', 'reopen', 'S2');
  relieve(made, 'S2', 'S3', 'run', ago(5));
  assert.deepEqual(cells(made, 'S3', NOW, 'since', 'ends', 'step'), ['14:20', 'no estimate', 'at work again']);
  made.sql("UPDATE handover SET state = 'open'");
  assert.equal(made.row('S3').step, 'takes over S2', 'while it is not made');
});

test('a run is measured in three steps: to its first check, to its last merge, to its report', (t) => {
  const made = setUp(t);
  // Each step has its own length and its own rest: 30, then 50, then 90 minutes.
  for (let n = 0; n < 5; n++) {
    const address = made.past({ check: 30 });
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    made.check(address, start + 40 * MIN);
    made.merged(address, start + 50 * MIN);
    made.merged(address, start + 80 * MIN, 'merge-found');
    made.report(address, start + 170 * MIN);
    made.merged(address, start + 400 * MIN); // after the report, as by a session that was sent back
  }
  const at = () => cells(made, 'S2', NOW, 'since', 'ends', 'step');
  made.started('S2', 'run', 'A', NOW - 100 * MIN);
  made.sql("UPDATE event SET at = ? WHERE act = 'launch' AND object = 'S2'", NOW - 10 * MIN);
  assert.deepEqual(at(), ['14:15', '17:05-17:05', 'writes the change']); // 170 - 10
  made.check('S2', NOW - 10 * MIN);
  assert.deepEqual(at(), ['14:15', '16:35-16:35', 'checks and corrects']); // 140 - 10
  made.check('S2', NOW - 5 * MIN);
  assert.deepEqual(at(), ['14:15', '16:35-16:35', 'checks and corrects']);
  made.merged('S2', NOW - 4 * MIN);
  made.merged('S2', NOW - 3 * MIN, 'merge-found');
  assert.deepEqual(at(), ['14:22', '15:50-15:55', 'merged, reports']); // 90 - 3
  made.check('S2', NOW - MIN);
  assert.deepEqual(at(), ['14:15', '16:35-16:35', 'checks and corrects']);
});

test('a past session without the event of a step gives nothing for that step alone', (t) => {
  const made = setUp(t);
  made.many(5, { check: 30, end: 60 }); // no merge
  made.started('S2', 'run', 'A', NOW - 20 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'why'), ['5 past runs']);
  made.check('S2', NOW - 10 * MIN);
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'why'), ['no estimate', 'no past run']);
});

test('a framing is measured in two steps, and is in the first one again once sent back or written to', (t) => {
  const made = setUp(t);
  made.many(5, { type: 'framing', merge: 30, end: 90 });
  made.many(5, { check: 30, end: 600 });
  made.started('S2', 'framing', 'LOOK', NOW - 20 * MIN);
  made.started('S3', 'framing', 'BACK', NOW - 20 * MIN);
  made.started('S4', 'framing', 'WORDS', NOW - 20 * MIN);
  const at = (address) => cells(made, address, NOW, 'since', 'ends', 'step', 'why');
  const first = ['14:05', '15:35-15:35', 'frames the plan', '5 past framings'];
  assert.deepEqual(at('S2'), first);
  for (const address of ['S2', 'S3', 'S4']) made.merged(address, NOW - 10 * MIN);
  const landed = ['14:15', '15:15-15:15', 'landed, reports', '5 past framings']; // 60 - 10
  made.report('S2', NOW - 11 * MIN); // before the merge: not sent back
  made.said('S2', { type: 'user', timestamp: new Date(NOW - 5 * MIN).toISOString(), message: { content: 'hello' } });
  made.sql("INSERT INTO sent_prompt (session, fingerprint) VALUES ('S2', ?)", fingerprint('hello'));
  made.said('S4', { type: 'user', timestamp: new Date(NOW - 5 * MIN).toISOString(), origin: { kind: 'human' },
    message: { content: 'change this' } });
  made.report('S3', NOW - 5 * MIN);
  assert.deepEqual(at('S2'), landed);
  assert.deepEqual(at('S3'), first);
  assert.deepEqual(at('S4'), first);
  assert.equal(made.registry.get("SELECT interactive FROM session WHERE address = 'S4'").interactive, 0, 'nothing is kept');
});

test('the estimate of the plan serves before the first check, until the run has lasted longer than it', (t) => {
  const made = setUp(t, { 'p.md': planText('p', { level: ['estimate: 120 min, 9 $'] }) });
  const revision = made.git('rev-parse', 'dev:p.md');
  made.many(5, { check: 200, end: 200 });
  made.started('S160', 'run', 'P', T('12:13'));
  made.sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'p', 'p.md', ?, 'running')", made.repo, revision);
  made.sql("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S160', ?, 'v')", revision);
  const at = (now) => cells(made, 'S160', now, 'ends', 'why');
  assert.deepEqual(at(T('14:00')), ['14:10-15:15', 'its estimate, 120 min']);
  assert.deepEqual(at(T('14:13')), ['14:13-15:15', 'its estimate, 120 min']); // lasted as long as it: still the estimate
  assert.deepEqual(at(T('14:14')), ['15:30-15:35', '5 past runs']); // 200 - 121
  made.check('S160', T('13:00'));
  assert.deepEqual(at(T('14:00'))[1], 'no past run');
});

test('ends are rounded to 5 minutes, never before now, and a small one is said in words', (t) => {
  const made = setUp(t);
  const five = (left) => left.forEach((end) => made.past({ check: 100, end: 100 + end }));
  const at = (now) => cells(made, 'S2', now, 'ends');
  made.started('S2', 'run', 'A', T('12:47'));
  five([1, 1, 1, 8, 8]); // left after 100 min: the step ends at the check, at 100, then these
  assert.deepEqual(at(T('14:27')), ['14:27-14:35']); // 14:28 rounds down to 14:25, before now
  assert.deepEqual(at(T('14:25')), ['14:25-14:35'], 'the lower end is that very minute');
  made.sql('DELETE FROM report');
  five([4, 4, 4, 4, 4]);
  assert.deepEqual(at(T('14:27')), ['in a few minutes']);
  made.sql('DELETE FROM report');
  five([5, 5, 5, 5, 5]);
  assert.deepEqual(at(T('14:27')), ['14:30-14:35']);
  made.gate('S2', T('14:27'));
  assert.deepEqual(at(T('14:27')), ['5-5 min after your answer']);
  made.sql('DELETE FROM report');
  five([2, 2, 2, 17, 17]);
  assert.deepEqual(at(T('14:27')), ['1-20 min after your answer']);
  made.sql('DELETE FROM report');
  five([4, 4, 4, 4, 4]);
  assert.deepEqual(at(T('14:27')), ['a few minutes after your answer']);
});

test('a time of another day is said, and the end of a range only when it is another day than its start', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'A', T('23:10'));
  assert.deepEqual(cells(made, 'S2', T('23:50'), 'since', 'ends'), ['23:10', 'tomorrow 00:50-00:50']);
  assert.deepEqual(cells(made, 'S2', T('23:10') + 50 * MIN, 'since', 'ends'), ['yesterday 23:10', '00:50-00:50']);
  assert.deepEqual(cells(made, 'S2', T('23:10') + 2 * DAY, 'since'), ['27 Dec 23:10']);
  made.sql('DELETE FROM report');
  for (const left of [10, 10, 10, 100, 100]) made.past({ check: 100, end: 100 + left });
  // Left after 40 min of the step: 60 more, then 10 or 100.
  assert.deepEqual(cells(made, 'S2', T('22:00') + 110 * MIN, 'ends'), ['tomorrow 01:00-02:30']);
  made.sql("UPDATE event SET at = ? WHERE act = 'launch' AND object = 'S2'", T('22:05'));
  assert.deepEqual(cells(made, 'S2', T('22:45'), 'ends'), ['23:55-tomorrow 01:25']);
});

// ---- The waits ----

// What is left after `n` minutes of work of a run whose past runs all take 200: the clock says how much was counted.
function waiting(t) {
  const made = setUp(t);
  made.many(5, { check: 200, end: 200 });
  made.started('S2', 'run', 'A', NOW - 60 * MIN);
  return { ...made, worked: () => 200 - (Date.parse(`2026-12-27T${made.row('S2').ends.slice(0, 5)}:00+01:00`) - NOW) / MIN };
}
const ago = (minutes) => NOW - minutes * MIN;
const decided = (at) => ({ state: 'decided', decided_at: at });

test('a gate that was asked counts from the question to the answer, what overlaps once; a lapsed or announced one does not', (t) => {
  const made = waiting(t);
  assert.equal(made.worked(), 60);
  made.gate('S2', ago(45), decided(ago(35))); // written first, though asked after the next one
  made.gate('S2', ago(50), decided(ago(40)));
  made.gate('S2', ago(30), { state: 'lapsed' });
  made.gate('S2', ago(30), { asks: 0, ...decided(ago(20)) });
  made.gate('S1', ago(30), decided(ago(20)));
  assert.equal(made.worked(), 45);
});

// An event of the trial, written as the code writes them: `trial` and `try` are about the session.
const trialAt = (made, minutes, act, address = 'S2') => made.event(ago(minutes), act === 'try' ? 'H' : address, act, address);
const prompted = (made, minutes, detail = '{"typed":true}') =>
  made.sql("INSERT INTO event (at, actor, act, object, detail) VALUES (?, 'S2', 'UserPromptSubmit', 'S2', ?)", ago(minutes), detail);

test('the waits for a trial are no work, of this run nor of the past ones: two in one run, one of several hours', (t) => {
  const made = setUp(t);
  // 400 minutes to their check, 200 of them waiting for two trials.
  for (const address of made.many(5, { check: 400, end: 400 })) {
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    for (const [from, to] of [[10, 190], [200, 220]]) {
      made.event(start + from * MIN, address, 'trial', address);
      made.event(start + to * MIN, 'H', 'try', address);
    }
  }
  made.started('S2', 'run', 'A', ago(300));
  for (const [act, minutes] of [['trial', 290], ['try', 120], ['trial', 80], ['try', 70]]) trialAt(made, minutes, act);
  // 120 of 200 minutes of work are done.
  assert.equal(made.row('S2').ends, '15:45-15:45');
});

test('the wait for a trial ends at the question, begins again at "Not tried yet", and ends with the report or the run', (t) => {
  const made = waiting(t);
  trialAt(made, 50, 'trial');
  made.gate('S2', ago(45), { type: 'acceptance', decision: 'not-yet', ...decided(ago(35)) });
  assert.equal(made.worked(), 10, 'from the answer it waits again, to now');
  trialAt(made, 25, 'try');
  assert.equal(made.worked(), 35);
  trialAt(made, 20, 'trial');
  trialAt(made, 15, 'report');
  assert.equal(made.worked(), 30);
  trialAt(made, 10, 'trial');
  trialAt(made, 5, 'abandoned');
  assert.equal(made.worked(), 25);
});

// A run checked 55 minutes ago, whose past runs take 200 minutes from their first check to their merge: what counts since its
// check is what is not waited. A check that ends a wait moves no step.
function corrected(t) {
  const made = setUp(t);
  made.many(5, { check: 10, merge: 210, end: 210 });
  made.started('S2', 'run', 'A', ago(60));
  made.check('S2', ago(55));
  return { ...made, worked: () => 200 - (Date.parse(`2026-12-27T${made.row('S2').ends.slice(0, 5)}:00+01:00`) - NOW) / MIN };
}

test('the question asked about the work ends the wait for its trial, whatever it is answered', (t) => {
  const made = waiting(t);
  trialAt(made, 50, 'trial');
  made.gate('S2', ago(45), { type: 'acceptance', ...decided(ago(35)) });
  assert.equal(made.worked(), 45);
});

// A run checked nowhere yet, started some days and an hour ago, whose past runs take 200 minutes: what counts since its start.
function days(t) {
  const made = setUp(t);
  made.many(5, { check: 200, end: 200 });
  made.started('S2', 'run', 'A', ago(3 * 24 * 60 + 60));
  return { ...made, worked: () => 200 - (Date.parse(`2026-12-27T${made.row('S2').ends.slice(0, 5)}:00+01:00`) - NOW) / MIN };
}

test('the days during which a trial was put off are no work, however it was put off and whatever ends it', (t) => {
  // 40 minutes of work before, 20 after: each way to put it off, and each way it ends.
  const [from, to] = [3 * 24 * 60 + 20, 20];
  const accepting = { type: 'acceptance', options: '[["Merge it","merge-untried",""]]' };
  const starts = {
    command: (made) => trialAt(made, from, 'put-off'),
    question: (made) => made.gate('S2', ago(from), { ...accepting, state: 'lapsed' }),
    'not tried yet': (made) => made.gate('S2', ago(from + 5), { type: 'acceptance', decision: 'not-yet', ...decided(ago(from)) }),
  };
  const ends = {
    try: (made) => trialAt(made, to, 'try'),
    'no longer mergeable': (made) => {
      trialAt(made, to, 'put-off-over');
      made.sql("INSERT INTO notice (at, recipient, kind, object, text) VALUES (?, 'S2', 'tried', 'S2', 'x')", ago(to));
    },
    'a new trial': (made) => trialAt(made, to, 'trial'),
    'an answer': (made) => made.gate('S2', ago(to + 1), { type: 'acceptance', decision: 'merge-untried', ...decided(ago(to)) }),
    'a go that changes the moment': (made) =>
      made.sql("INSERT INTO notice (at, recipient, kind, object, text) VALUES (?, 'S2', 'trial-moment', 'G9', 'x')", ago(to)),
  };
  for (const [how, put] of Object.entries(starts)) {
    for (const [by, end] of Object.entries(ends)) {
      const made = days(t);
      put(made);
      end(made);

      // A new trial waits in its turn, to now.
      const extra = ({ 'not tried yet': 5 }[how] ?? 0) + ({ 'a new trial': to }[by] ?? 0);
      assert.equal(made.worked(), 60 - extra, `${how}, then ${by}`);
    }
  }
  // Ended by nothing, and no longer put off since its branch has moved on: up to the next call of its writer.
  const made = days(t);
  trialAt(made, from, 'put-off');
  made.event(ago(to), 'S2', 'task-write', 'x');
  assert.equal(made.worked(), 60);
});

test('words of the human end the wait for a trial when they have the run work: at the last ones before its check', (t) => {
  const made = corrected(t);
  trialAt(made, 50, 'trial');
  assert.equal(made.worked(), 5, 'waiting still');
  prompted(made, 53); // before the trial
  assert.equal(made.worked(), 5);
  prompted(made, 40);
  prompted(made, 20);
  prompted(made, 15, null); // not typed: a task has ended
  assert.equal(made.worked(), 25, 'no trial counts any more, the branch having moved: they end it at their last words');
  made.check('S2', ago(5));
  assert.equal(made.worked(), 25);
  made.check('S2', ago(30));
  assert.equal(made.worked(), 45, 'the words before that check, not the later ones');
});

test('a trial shown again between their words and the check opens no wait of its own', (t) => {
  const made = corrected(t);
  trialAt(made, 50, 'trial');
  prompted(made, 40);
  trialAt(made, 35, 'trial');
  made.check('S2', ago(20));
  assert.equal(made.worked(), 45, 'from 55 to 50, then from their words at 40');
});

test('a check or a call of the writer with nothing typed ends the wait for a trial itself', (t) => {
  for (const act of ['task-check', 'task-write']) {
    const made = corrected(t);
    trialAt(made, 50, 'trial');
    made.event(ago(10), 'S2', act, 'x');
    assert.equal(made.worked(), 15, act);
  }
});

test('a trial shown again opens a new wait after what has ended the former one, and a wait that runs is counted once', (t) => {
  const made = corrected(t);
  trialAt(made, 50, 'trial');
  trialAt(made, 45, 'trial'); // no try between: from the first one
  assert.equal(made.worked(), 5);
  trialAt(made, 40, 'try'); // the command could not start
  trialAt(made, 35, 'trial');
  assert.equal(made.worked(), 10);
  prompted(made, 30);
  made.check('S2', ago(20)); // it works on these words
  trialAt(made, 15, 'trial');
  assert.equal(made.worked(), 25, 'from 55 to 50, 40 to 35, 30 to 15');
});

test('the past runs leave out both waits of a trial that was shown again', (t) => {
  const made = setUp(t);
  // 400 minutes to their check, 200 of them waiting: before and after a command that could not start.
  for (const address of made.many(5, { check: 400, end: 400 })) {
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    for (const [from, act] of [[10, 'trial'], [50, 'try'], [60, 'trial'], [220, 'try']]) {
      made.event(start + from * MIN, act === 'try' ? 'H' : address, act, address);
    }
  }
  made.started('S2', 'run', 'A', ago(120));
  assert.equal(made.row('S2').ends, '15:45-15:45');
});

test('a gate still open counts to now, and the past sessions count their waits out as well', (t) => {
  const made = setUp(t);
  const all = made.many(5, { check: 200, end: 200 });
  for (const address of all) {
    const start = made.registry.get("SELECT at FROM event WHERE act = 'launch' AND object = ?", address).at;
    made.gate(address, start + 10 * MIN, decided(start + 30 * MIN));
  }
  made.started('S2', 'run', 'A', ago(60));
  made.gate('S2', ago(40));
  // 20 of 180 minutes of work are done, and the rest is said once the human has answered.
  assert.equal(made.row('S2').ends, '160-160 min after your answer');
});

test('a dialog counts until the next event of its session, the one that shows until now, and one without any not at all', (t) => {
  const made = waiting(t);
  made.event(ago(50), 'S2', 'PermissionRequest', 'S2');
  made.event(ago(49), 'S1', 'UserPromptSubmit', 'S1'); // of another session
  made.event(ago(48), 'S2', 'listen', 'S2'); // by the waiting command: no sign of the session
  made.event(ago(40), 'S2', 'PostToolUse', 'S2');
  assert.equal(made.worked(), 50);
  made.event(ago(20), 'S2', 'PermissionRequest', 'S2');
  assert.equal(made.worked(), 50, 'no event has followed');
  made.sql("UPDATE session SET dialog = ? WHERE address = 'S2'", JSON.stringify({ tool: 'Bash', since: ago(20) }));
  assert.equal(made.row('S2').ends, '170-170 min after your answer');
});

test('the gates and the dialogs of all the sessions of a run that was handed over count', (t) => {
  const made = waiting(t);
  made.session('S3', 'run', 'A', { state: 'closed' });
  made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
    VALUES ('S3', 1, 'S2', '', 'transferred', 0, ?)`, ago(30));
  made.gate('S3', ago(50), decided(ago(40)));
  made.event(ago(35), 'S3', 'PermissionRequest', 'S3');
  made.event(ago(30), 'S3', 'takeover', 'S3');
  assert.equal(made.worked(), 45);
});

// ---- The table ----

test('a session that waits says for what, since when, and the time left after the answer', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'ASKED', ago(60));
  made.started('S3', 'run', 'DIALOG', ago(60), { dialog: JSON.stringify({ tool: 'Bash', since: ago(10) }) });
  made.started('S4', 'talk', 'BOTH', ago(60), { dialog: JSON.stringify({ tool: 'AskUserQuestion', since: ago(4) }) });
  const first = made.gate('S2', ago(30), { type: 'acceptance' });
  made.gate('S2', ago(20), { type: 'closure' });
  const own = made.gate('S4', ago(5), { type: 'closure' });
  const at = (address) => cells(made, address, NOW, 'since', 'ends', 'step');
  assert.deepEqual(at('S2'), ['13:55', '70-70 min after your answer', `waits for you: G${first} (acceptance)`]);
  assert.deepEqual(at('S3'), ['14:15', '50-50 min after your answer', 'waits for you: Bash']);
  assert.deepEqual(at('S4'), ['14:21', 'when you say', `waits for you: G${own} (closure)`]);
});

test('an answer that is not counted yet is not said to be waited for', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'A', ago(60));
  const id = made.gate('S2', ago(30), { type: 'go', tool_use: 'toolu_1' });
  const step = `G${id} (go) is answered, not counted yet`;
  assert.deepEqual(cells(made, 'S2', NOW, 'since', 'ends', 'step'), ['13:25', '15:35-15:35', step]);
});

test('the step of a run says whether it is reviewed: no turn runs, and only reviewers work in the background', (t) => {
  const made = setUp(t);
  const background = (...types) => JSON.stringify(types.map((type) => (type ? { agent_type: type } : { command: 'x' })));
  const cases = [
    [0, background('reviewer', null, 'jorch:reviewer'), 'is reviewed'],
    [1, background('reviewer'), 'checks and corrects'],
    [null, background('reviewer'), 'checks and corrects'],
    [0, background('reviewer', 'implement'), 'checks and corrects'],
    [0, background(null), 'checks and corrects'],
    [0, background(), 'checks and corrects'],
    [0, null, 'checks and corrects'],
  ];
  cases.forEach(([turn, tasks], rank) => {
    const address = made.started(`S${rank + 2}`, 'run', 'A', ago(60), { turn, background: tasks });
    made.check(address, ago(30));
  });
  assert.deepEqual(cases.map((_, rank) => made.row(`S${rank + 2}`).step), cases.map(([, , step]) => step));
});

// Puts a work in the turn of heavy works of the machine.
function heavy(made, session, { at = null, place = session } = {}) {
  const file = join(made.state, 'heavy.db');
  writeFileSync(file, '', { flag: 'a' });
  heavyState(made.state);
  const db = new DatabaseSync(file);
  db.prepare(`INSERT INTO work (place, process, session, kind, inside, since, seen, at, deadline)
    VALUES (?, ?, ?, 'command', 0, ?, ?, ?, ?)`).run(place, identity(), session, Date.now(), Date.now(), at, at && at + DAY);
  db.close();
}

test('a command of a session that waits for its heavy turn comes before its step, and nothing but the human before it', (t) => {
  const made = setUp(t);
  made.started('S2', 'run', 'A', ago(60));
  made.started('S3', 'framing', 'B', ago(60));
  made.started('S4', 'talk', 'C', ago(60));
  made.started('S5', 'run', 'WORKS', ago(60));
  made.started('S6', 'run', 'ASKS', ago(60));
  made.started('S7', 'run', 'GONE', ago(60), { process: DEAD });
  made.merged('S3', ago(5));
  made.started('S8', 'run', 'AGAIN', ago(60));
  made.event(ago(30), 'H', 'reopen', 'S8');
  heavy(made, 'S8');
  made.gate('S6', ago(1), { type: 'green-light' });
  for (const session of ['S2', 'S3', 'S4', 'S6', 'S7']) heavy(made, session);
  heavy(made, 'S5', { at: Date.now() });
  const step = (address) => made.row(address).step;
  assert.deepEqual(['S2', 'S3', 'S4', 'S5'].map(step), [...Array(3).fill('waits for its turn'), 'writes the change']);
  assert.match(step('S6'), /^waits for you: G\d+ \(green-light\)$/);
  assert.equal(step('S7'), 'interrupted');
  assert.equal(step('S8'), 'at work again');
});

test('a heavy file that cannot be read takes no more than the waits it tells', (t) => {
  const made = setUp(t);
  made.started('S2', 'run', 'A', ago(60));
  writeFileSync(join(made.state, 'heavy.db'), 'no database at all, and long enough to be read as one'.repeat(20));
  assert.equal(made.row('S2').step, 'writes the change');
});

test('a session that is here again, has not started or no longer runs has no end, and says which', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'AGAIN', ago(60));
  made.event(ago(20), 'H', 'reopen', 'S2');
  made.event(ago(19), 'S2', 'claim');
  made.session('S3', 'run', 'OLD', { state: 'closed' });
  made.started('S4', 'run', 'NEXT', ago(30));
  made.sql(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, state, deadline, at)
    VALUES ('S3', 1, 'S4', '', 'open', 0, ?)`, ago(30));
  made.started('S5', 'run', 'LOST', ago(40), { process: DEAD });
  made.session('S6', 'talk', 'FAILED', { state: 'launched', process: null });
  made.event(ago(3), 'H', 'talk', 'S6');
  made.started('S7', 'talk', 'BACK', ago(50));
  made.event(ago(10), 'H', 'reopen', 'S7');
  const at = (address) => cells(made, address, NOW, 'since', 'ends', 'step', 'why');
  assert.deepEqual(at('S2'), ['14:06', 'no estimate', 'at work again', '']);
  assert.deepEqual(at('S4'), ['13:55', 'no estimate', 'takes over S3', '']);
  assert.deepEqual(at('S5'), ['13:45', 'no estimate', 'interrupted', '']);
  assert.deepEqual(at('S6'), ['14:22', 'no estimate', 'failed-start', '']);
  assert.deepEqual(at('S7'), ['13:35', 'no estimate', 'at work again', '']);
});

test('the yes to try the work is asked until one stands for the head of the run, and not once it is merged', (t) => {
  const made = setUp(t, { 'p.md': planText('p', { acceptance: 'yes' }), 'q.md': planText('q') });
  const run = (address, name, id) => {
    const revision = made.git('rev-parse', `dev:${name}.md`);
    const path = join(made.root, address);
    made.git('worktree', 'add', '-q', '-b', address, path, 'dev');
    made.started(address, 'run', name, ago(60));
    made.sql("INSERT INTO worktree (session, path, branch, base, state) VALUES (?, ?, ?, 'dev', 'owned')", address, path, address);
    made.sql("INSERT INTO plan (id, repo, name, path, revision, state) VALUES (?, ?, ?, ?, ?, 'running')",
      id, made.repo, address, `${name}.md`, revision);
    made.sql("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, 'v')", id, address, revision);
    return { plan: id, revision, head: made.git('rev-parse', address) };
  };
  const one = run('S2', 'p', 1);
  const two = run('S3', 'q', 2);
  made.many(5, { check: 100, end: 100 });
  const why = (address) => made.row(address).why;
  const toTry = '5 past runs; you try it before the merge';
  assert.deepEqual([why('S2'), why('S3')], [toTry, '5 past runs']);
  const yes = (subject, at) => made.gate('S2', at, { type: 'acceptance', plan: 1, revision: one.revision, subject,
    decision: 'accept', ...decided(at) });
  yes(COMMIT, ago(20));
  assert.equal(why('S2'), toTry, 'a yes to another commit');
  yes(one.head, ago(10));
  assert.equal(why('S2'), '5 past runs');
  made.gate('S2', ago(5), { type: 'acceptance', plan: 1, revision: one.revision, subject: one.head });
  assert.match(made.row('S2').why, /you try it before the merge$/, 'asked again, while the question is open');
  made.sql("UPDATE gate SET state = 'lapsed' WHERE state = 'asked'");
  made.sql("UPDATE gate SET decision = NULL WHERE subject = ?", one.head);
  assert.match(made.row('S2').why, /you try it before the merge$/);
  // A go that has it tried after the merge says nothing of a trial before it.
  made.gate('S2', ago(1), { type: 'go', plan: 1, revision: one.revision, trial: 'after', decision: 'go', ...decided(ago(1)) });
  assert.equal(why('S2'), '5 past runs');
  made.sql("DELETE FROM gate WHERE type = 'go'");
  made.check('S2', ago(9));
  made.merged('S2', ago(8));
  assert.equal(why('S2'), 'no past run');
  // Its worktree is gone: no head for which a yes could be seen to stand.
  run('S4', 'p', 3);
  made.sql("UPDATE worktree SET state = 'wanted' WHERE session = 'S4'");
  assert.equal(why('S4'), toTry);
  // Put off 50 minutes ago, and still so: a call of its writer that moves no commit ends nothing. Its go has asked for the trial.
  made.gate('S3', ago(55), { type: 'go', plan: 2, revision: two.revision, trial: 'before', decision: 'go', ...decided(ago(55)) });
  made.sql("INSERT INTO trial (session, plan, head, what, later_at) VALUES ('S3', 2, ?, '{}', ?)",
    made.git('rev-parse', 'S3'), ago(50));
  made.event(ago(50), 'H', 'put-off', 'S3');
  made.event(ago(30), 'S3', 'task-write', 'x');
  const worked = 100 - (Date.parse(`2026-12-27T${made.row('S3').ends.slice(0, 5)}:00+01:00`) - NOW) / MIN;
  assert.equal(worked, 10);
});

test('a plan or a session that cannot be read takes the end off its own row only', (t) => {
  const made = setUp(t);
  made.many(5, { check: 100, end: 100 });
  made.started('S2', 'run', 'NOPLAN', ago(60));
  made.sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'x', 'x.md', ?, 'running')", made.repo, COMMIT);
  made.sql("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S2', ?, 'v')", COMMIT);
  made.started('S3', 'run', 'BROKEN', ago(60), { background: 'not JSON', turn: 0 });
  made.check('S3', ago(30));
  made.started('S4', 'run', 'FINE', ago(60));
  assert.deepEqual(cells(made, 'S2', NOW, 'ends', 'step', 'why'), ['no estimate', 'writes the change', 'its plan cannot be read']);
  assert.deepEqual(cells(made, 'S3', NOW, 'ends', 'step'), ['no estimate', 'cannot be read']);
  assert.equal(made.row('S4').ends, '15:05-15:05');
});

test('the table: its order, what it leaves out, the line of the reported ones, the repository when there are several', (t) => {
  const made = setUp(t);
  made.started('S3', 'talk', 'A|B\nC', ago(14));
  made.started('S2', 'framing', 'LOOK', ago(15));
  made.session('S4', 'run', 'DONE', { state: 'reported' });
  made.session('S5', 'talk', 'ALSO', { state: 'reported' });
  made.session('S6', 'run', 'SHUT', { state: 'closed' });
  made.session('S7', 'run', 'OLD', { state: 'relieved' });
  assert.equal(made.eta(), `sessions at work, at 14:25

| Session         | Since | Ends         | Step            | Why             |
| --------------- | ----- | ------------ | --------------- | --------------- |
| S3 talk A\\|B C  | 14:11 | when you say | talks with you  |                 |
| S2 framing LOOK | 14:10 | no estimate  | frames the plan | no past framing |

finished, or stopped by a report: S4, S5: see jorch status

${NOT_READ}`);
  made.sql("INSERT INTO repo (path, trunk, label) VALUES ('/elsewhere', 'dev', 'other')");
  assert.equal(made.row('S2').name, 'S2 framing LOOK (jorch)');
});

test('without any session at work, a line takes the place of the table', (t) => {
  const made = setUp(t);
  assert.equal(made.eta(), `sessions at work, at 14:25\n\nno session is at work\n\n${NOT_READ}`);
});

// ---- The queue ----

test('the plans that have their go come in order, each with what holds it and whether that is the human', (t) => {
  const plan = (id, header) => planText(id, header);
  const files = {
    'free.md': plan('free'), 'slot.md': plan('slot'), 'after.md': plan('after', { requires: 'live, free' }),
    'lost.md': plan('lost', { requires: 'gone, later' }), 'held.md': plan('held'), 'timed.md': plan('timed'),
    'changed.md': plan('changed'), 'live.md': plan('live'), 'later.md': plan('later'), 'gone.md': plan('gone'),
    'other.md': plan('other').replace('["src/**", "test/**"]', '["docs/**"]'),
    'ready.md': plan('ready'), 'ready-two.md': plan('ready-two'), 'blocked.md': plan('blocked', { requires: 'later' }),
  };
  const made = setUp(t, files);
  const add = (name, state = 'queued', path = `${name}.md`) => {
    made.sql('INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, ?)', made.repo, name, path,
      made.git('rev-parse', `dev:${path}`), state);
    return made.registry.get('SELECT max(id) AS id FROM plan').id;
  };
  const go = (id, at) => made.gate('S1', at, { type: 'go', plan: id, decision: 'go', ...decided(at) });
  const run = (address, name, id) => {
    made.started(address, 'run', name, ago(60));
    made.sql("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, 'v')", id, address,
      made.git('rev-parse', `dev:${name}.md`));
  };
  const instruct = (id, ends) => {
    const gate = made.gate('S1', ago(9), { type: 'instruction', ...decided(ago(8)) });
    made.sql(`INSERT INTO instruction (words, scope, targets, blocks, ends, gate, session)
      VALUES ('wait', 'plans', ?, 'launch', ?, ?, 'S1')`, JSON.stringify([id]), ends, gate);
    return made.registry.get('SELECT max(id) AS id FROM instruction').id;
  };
  const ids = Object.fromEntries(['free', 'slot', 'after', 'lost', 'held', 'timed', 'changed', 'other'].map((name) => [name, add(name)]));
  run('S8', 'live', add('live', 'running'));
  run('S9', 'other', ids.other);
  made.sql("UPDATE plan SET state = 'running' WHERE name = 'other'");
  add('gone', 'abandoned');
  // The order of the last go of each, not the one in which they were written.
  const order = ['slot', 'after', 'lost', 'held', 'timed', 'changed', 'free'];
  order.forEach((name, rank) => go(ids[name], ago(100 - rank)));
  go(ids.free, ago(200)); // an older go of the same plan does not count
  const lifted = instruct(ids.held, null);
  // Whether an instruction is over is judged by the real clock: an end that the day of the tests does not reach.
  const until = instruct(ids.timed, Date.parse('2099-01-02T18:00:00+01:00'));
  made.commit({ 'changed.md': plan('changed', { dod: ['another thing'] }) });
  const queue = (now) => made.eta(now).split('\n\n').filter((part) => /^(queue|\| +\| Plan|ready)/.test(part));
  const cellsOf = () => queue()[1].split('\n').map((line) => line.split('|').map((cell) => cell.trim()));
  const held = (name) => cellsOf().find((found) => found[2] === name)[3];

  const setting = (slots) => writeFileSync(join(made.state, 'config.json'), JSON.stringify({ slots }));
  setting(2);
  assert.deepEqual(queue()[0], 'queue, in the order of your gos: 2 of 2 slots taken');
  assert.deepEqual(queue()[1].split('\n').slice(2).map((line) => line.split('|').slice(1, 3).map((cell) => cell.trim()).join(' ')),
    ['1 slot', '2 after', '3 lost', '4 held', '5 timed', '6 changed', '7 free']);
  assert.equal(held('slot'), 'waits for a slot');
  assert.equal(held('after'), 'waits for live, free');
  assert.equal(held('lost'), 'waits for you: abandoned or without a go: gone, later');
  assert.equal(held('held'), `waits for you to lift I${lifted}`);
  assert.equal(held('timed'), `held by I${until} until 2 Jan 18:00`);
  assert.equal(held('changed'), 'waits for you: it changed, it needs a new go');
  setting(3);
  assert.equal(held('free'), 'can start, shares files with S8');
  assert.equal(queue()[2], 'ready, wait for your go: later, ready-two, ready');
  setting('many');
  assert.equal(queue()[0], 'queue, in the order of your gos: 2 of unknown slots taken');
  assert.match(held('free'), /^waits for you: slots in .*config\.json must be a whole number above 0, not "many"$/);
  setting(3);
  made.sql("UPDATE session SET state = 'closed' WHERE address = 'S8'");
  made.sql("UPDATE run SET live = 0 WHERE session = 'S8'");
  assert.equal(held('free'), 'can start');
});

test('the ready plans and the queue are by repository, and say which one when there are several', (t) => {
  const made = setUp(t, { 'b.md': planText('b'), 'a.md': planText('a') });
  const other = makeRepo(t, { 'c.md': planText('c') });
  made.sql("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'other')", other.repo);
  assert.equal(made.eta().split('\n\n').at(-1), 'ready, wait for your go: a, b (jorch); c (other)');
  made.sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'c', 'c.md', ?, 'queued')", other.repo,
    other.git('rev-parse', 'dev:c.md'));
  const text = made.eta();
  assert.match(text, /\| 1 \| c \(other\) \| can start \|/);
  assert.equal(text.split('\n\n').at(-1), 'ready, wait for your go: a, b (jorch)');
});

test('the paragraph of the quota comes after all about the sessions and before all about the queue', (t) => {
  const made = setUp(t, { 'a.md': planText('a'), 'b.md': planText('b') });
  made.started('S2', 'talk', 'A', ago(14));
  made.session('S3', 'run', 'DONE', { state: 'reported' });
  made.sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'b', 'b.md', ?, 'queued')", made.repo,
    made.git('rev-parse', 'dev:b.md'));
  const parts = made.eta().split('\n\n').map((part) => part.split('\n')[0].split(/\s+/).slice(0, 3).join(' '));
  assert.deepEqual(parts, ['sessions at work,', '| Session |', 'finished, or stopped', 'Claude quota: not',
    'queue, in the', '| | Plan', 'ready, wait for']);
});

// ---- The command ----

test('jorch eta writes nothing, takes no word nor option, and reads no registry that it would have to make or upgrade', async (t) => {
  const made = setUp(t, { 'p.md': planText('p') });
  made.started('S2', 'run', 'A', Date.now() - MIN);
  const dump = () => made.registry.dump();
  const before = dump();
  const env = { ...APPROVED };
  const shown = await made.jorch(['eta'], { env });
  assert.deepEqual([shown.code, shown.stderr], [0, '']);
  assert.match(shown.stdout, /^sessions at work, at \d\d:\d\d\n\n\| Session /);
  assert.match(shown.stdout, /\nready, wait for your go: p\n$/);
  assert.deepEqual(dump(), before);
  for (const words of [['eta', 'S2'], ['eta', '--json']]) {
    const refused = await made.jorch(words, { env });
    assert.deepEqual([refused.code, refused.stderr.split('\n')[0].startsWith('usage: ')], [2, true], words.join(' '));
  }
  made.sql('UPDATE meta SET schema = schema - 1');
  const old = await made.jorch(['eta'], { env });
  assert.deepEqual([old.code, old.stderr.split(':')[1]], [3, ' old-registry']);
  assert.deepEqual(made.registry.get('SELECT schema FROM meta').schema, SCHEMA - 1, 'not upgraded');
  const none = makeRepo(t);
  mkdirSync(none.state);
  const refused = await none.jorch(['eta'], { env });
  assert.deepEqual([refused.code, refused.stderr.split(':')[1]], [3, ' no-registry']);
});
