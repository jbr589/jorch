// The Claude quota: the hook of the sessions with a false engine, `jorch usage --take`, the start of the day and the line of
// `jorch eta`, with fixed times and a fixed time zone. Real processes where two write at once.
import { CLI, makeRepo, run, seed, tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { register } from '../.claude/hooks/register.js';
import { etaText } from '../src/eta.mjs';
import { dayStart, takeUsage } from '../src/quota.mjs';

process.env.TZ = 'Europe/Paris';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// A time of December 2026, in Paris: Monday is the 28th.
const T = (day, time = '00:00') => Date.parse(`2026-12-${day}T${time}:00+01:00`);
const NOW = T(28, '13:07');
const ENDS = T(31, '12:00'); // of the week: it began on the 24th
const FIVE = T(28, '15:00');
const iso = (at) => new Date(at).toISOString();
const week = (used, more = {}) => ({ kind: 'seven_day', percentUsed: used, resetsAt: iso(ENDS), fresh: true, ...more });
const five = (used, more = {}) => ({ kind: 'five_hour', percentUsed: used, resetsAt: iso(FIVE), fresh: true, ...more });
const usageOf = (dir) => JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8'));

// ---- The hook ----

// The hook of `session.measure`, with all that it asked of a false engine whose commands run `act`.
function hooked(act = () => ({ exitCode: 0, stdout: '', stderr: '' })) {
  const hooks = new Map();
  register((event, matcher, hook) => hooks.set(event, hook ?? matcher));
  const [ran, passed] = [[], []];
  const $ = { process: { run: async (...args) => (ran.push(args), act()) } };
  const measure = async (rateLimits) => {
    const e = { rateLimits };
    const answer = await hooks.get('session.measure')($, e, async (given) => (passed.push(given), 'from next'));
    assert.equal(answer, 'from next');
    assert.equal(passed.at(-1), e);
  };
  const sent = () => ran.map(([argv]) => JSON.parse(argv[3]));
  return { measure, ran, sent, passed };
}
const limit = (kind, percentUsed, resetsAt = iso(ENDS)) => ({ kind, percentUsed, resetsAt });
const fresh = (given, mark) => ({ ...given, fresh: mark });

test('the hook gives the two windows to jorch usage, and nothing of another kind', async () => {
  const hook = hooked();
  const windows = [limit('five_hour', 12, iso(FIVE)), limit('seven_day', 35.2)];
  await hook.measure([...windows, limit('spend_limit', 3), null]);
  const given = JSON.stringify(windows.map((window) => fresh(window, true)));
  assert.deepEqual(hook.ran, [[['jorch', 'usage', '--take', given], { timeoutMs: 10_000 }]]);
});

test('a window is fresh when its figure or its reset differs from what the session last gave, each alone', async () => {
  const hook = hooked();
  const [fiveAt, weekAt] = [limit('five_hour', 12, iso(FIVE)), limit('seven_day', 35)];
  await hook.measure([fiveAt, weekAt]);
  await hook.measure([fiveAt, weekAt]);
  await hook.measure([{ ...fiveAt, percentUsed: 13 }, weekAt]);
  await hook.measure([]); // a window that is not there is not forgotten
  await hook.measure([{ ...fiveAt, percentUsed: 13 }, { ...weekAt, resetsAt: iso(ENDS + MIN) }]);
  await hook.measure([weekAt]);
  await hook.measure([weekAt]);
  assert.deepEqual(hook.sent().map((windows) => windows.map((window) => window.fresh)),
    [[true, true], [false, false], [true, false], [false, true], [true], [false]]);
});

test('an empty list, or one without a window of the quota, runs nothing', async () => {
  const hook = hooked();
  await hook.measure([]);
  await hook.measure([limit('spend_limit', 3)]);
  assert.deepEqual([hook.ran, hook.passed.length], [[], 2]);
});

test('a failure of the process, or an event without its list, is dropped and the event goes on', async () => {
  const failures = [() => { throw new Error('spawn jorch ENOENT'); }, async () => Promise.reject(new Error('timed out')),
    () => ({ exitCode: 1, stdout: '', stderr: 'broken' })];
  for (const failure of failures) {
    const hook = hooked(failure);
    await hook.measure([limit('seven_day', 35)]);
    assert.equal(hook.ran.length, 1);
  }
  const hook = hooked();
  await hook.measure(undefined);
  assert.deepEqual([hook.ran, hook.passed.length], [[], 1]);
});

// ---- What is taken ----

test('a reading is written with the time of its reading and the day that begins with it', (t) => {
  const dir = tempDir(t);
  takeUsage(dir, [five(12), week(35.2)], NOW);
  assert.deepEqual(usageOf(dir), {
    five_hour: { at: NOW, used: 12, resets: FIVE },
    seven_day: { at: NOW, used: 35.2, resets: ENDS, start: { at: NOW, used: 35.2 } },
  });
  assert.equal(statSync(join(dir, 'usage.json')).mode & 0o777, 0o600);
});

test('each wrong or unknown window is left out alone, and with none to write the file is not touched', (t) => {
  const wrong = [week(-1), week(100.1), week('35'), week(null), week(35, { resetsAt: undefined }), week(35, { resetsAt: 'soon' }),
    week(35, { resetsAt: ENDS }), week(35, { resetsAt: iso(NOW) }), week(35, { kind: 'spend_limit' }), null, 'seven_day'];
  const dir = tempDir(t);
  takeUsage(dir, wrong, NOW);
  assert.equal(existsSync(join(dir, 'usage.json')), false);
  takeUsage(dir, [week(35)], NOW);
  const before = [readFileSync(join(dir, 'usage.json'), 'utf8'), statSync(join(dir, 'usage.json')).ino];
  for (const one of wrong) takeUsage(dir, [one], NOW + MIN);
  takeUsage(dir, [], NOW + MIN);
  assert.deepEqual([readFileSync(join(dir, 'usage.json'), 'utf8'), statSync(join(dir, 'usage.json')).ino], before);
  takeUsage(dir, [week(101), five(0)], NOW + MIN);
  assert.deepEqual([usageOf(dir).five_hour.used, usageOf(dir).seven_day.at], [0, NOW]);
  takeUsage(dir, [week(100), five(101)], NOW + 2 * MIN);
  assert.deepEqual([usageOf(dir).five_hour.used, usageOf(dir).seven_day.used], [0, 100]);
});

test('a window that is not fresh only moves the time of the figure that the file holds', (t) => {
  const dir = tempDir(t);
  takeUsage(dir, [five(12, { fresh: false }), week(35, { fresh: false })], NOW);
  assert.equal(existsSync(join(dir, 'usage.json')), false);
  takeUsage(dir, [five(12), week(35)], NOW);
  takeUsage(dir, [five(11, { fresh: false }), week(35, { fresh: false, resetsAt: iso(ENDS + MIN) })], NOW + MIN);
  takeUsage(dir, [week(34, { fresh: 'yes' })], NOW + MIN);
  assert.deepEqual([usageOf(dir).five_hour, usageOf(dir).seven_day.at], [{ at: NOW, used: 12, resets: FIVE }, NOW]);
  takeUsage(dir, [five(12, { fresh: false }), week(35, { fresh: false })], NOW + 2 * MIN);
  assert.deepEqual([usageOf(dir).five_hour.at, usageOf(dir).seven_day.at], [NOW + 2 * MIN, NOW + 2 * MIN]);
});

test('a fresh window is believed, lower or with an earlier reset, and the one that the event lacks stays', (t) => {
  const dir = tempDir(t);
  takeUsage(dir, [five(12), week(35)], NOW);
  takeUsage(dir, [week(10, { resetsAt: iso(ENDS - 2 * DAY) })], NOW + MIN);
  const { five_hour: kept, seven_day: taken } = usageOf(dir);
  assert.deepEqual(kept, { at: NOW, used: 12, resets: FIVE });
  assert.deepEqual([taken.used, taken.resets], [10, ENDS - 2 * DAY]);
});

test('a file that is wrong is replaced by the next reading, and a file left half written by a killed writer is no obstacle', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'usage.json'), '{"seven_day":');
  writeFileSync(join(dir, 'usage.json.new'), 'half', { mode: 0o400 });
  takeUsage(dir, [week(35)], NOW);
  assert.equal(usageOf(dir).seven_day.used, 35);
});

test('the file is written apart then renamed: what had it open keeps the whole former text', (t) => {
  const dir = tempDir(t);
  takeUsage(dir, [week(35)], NOW);
  const former = readFileSync(join(dir, 'usage.json'), 'utf8');
  linkSync(join(dir, 'usage.json'), join(dir, 'held'));
  takeUsage(dir, [week(36)], NOW + MIN);
  assert.equal(readFileSync(join(dir, 'held'), 'utf8'), former);
  assert.equal(usageOf(dir).seven_day.used, 36);
});

// ---- The command, by real processes ----

const FAR = '2099-01-01T00:00:00.000Z';
const far = (kind, used) => JSON.stringify([{ kind, percentUsed: used, resetsAt: FAR, fresh: true }]);
const take = (state, json, env = {}) => run(process.execPath, [CLI, 'usage', '--take', json], { env: { JORCH_STATE_DIR: state, ...env } });

test('a second writer waits for the first, and keeps what it has written', async (t) => {
  const dir = tempDir(t);
  const lock = new DatabaseSync(join(dir, 'usage.lock'));
  t.after(() => lock.close());
  lock.exec('BEGIN IMMEDIATE');
  const other = take(dir, far('five_hour', 12));
  let ended = false;
  other.then(() => (ended = true));
  await pause(1500);
  assert.deepEqual([ended, existsSync(join(dir, 'usage.json'))], [false, false]);
  const held = { at: 1, used: 40, resets: Date.parse(FAR), start: { at: 1, used: 40 } };
  writeFileSync(join(dir, 'usage.json'), JSON.stringify({ seven_day: held }));
  lock.exec('COMMIT');
  assert.equal((await other).code, 0);
  assert.deepEqual([usageOf(dir).seven_day, usageOf(dir).five_hour.used], [held, 12]);
});

test('many sessions that give at once all end well, and the file holds both windows', async (t) => {
  const dir = tempDir(t);
  const all = Array.from({ length: 16 }, (_, n) => take(dir, far(n % 2 ? 'five_hour' : 'seven_day', 20)));
  assert.deepEqual((await Promise.all(all)).map(({ code, stderr }) => [code, stderr]), all.map(() => [0, '']));
  assert.deepEqual([usageOf(dir).five_hour.used, usageOf(dir).seven_day.used], [20, 20]);
});

test('jorch usage --take opens no registry, hands over no notice, and refuses what is no list', async (t) => {
  const made = makeRepo(t);
  const registry = made.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
    tx.run("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S1', 'X', ?, 'talk', 'active', 1)", made.repo);
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S1', 'answer', 'Q1', 'the answer')");
  });
  const before = registry.dump();
  const env = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const taken = await take(made.state, far('seven_day', 35), env);
  assert.deepEqual([taken.code, taken.stdout, taken.stderr], [0, '', '']);
  assert.equal(usageOf(made.state).seven_day.used, 35);
  assert.deepEqual(registry.dump(), before);
  for (const json of ['not JSON', '{"kind":"seven_day"}']) {
    const refused = await take(made.state, json, env);
    assert.deepEqual([refused.code, refused.stderr], [2, 'usage: jorch usage --take <json>\n']);
  }
});

test('what the hook gives is what jorch usage takes', async (t) => {
  const [hook, dir] = [hooked(), tempDir(t)];
  await hook.measure([limit('five_hour', 12, iso(FIVE)), limit('seven_day', 35.2)]);
  takeUsage(dir, hook.sent()[0], NOW);
  const { five_hour: hours, seven_day: days } = usageOf(dir);
  assert.deepEqual([hours.used, hours.resets, days.used, days.resets], [12, FIVE, 35.2, ENDS]);
});

// ---- The start of the day ----

// The week of the file, read on Monday at 9:00 with 35% used, the day begun with 31%.
const FORMER = { at: T(28, '09:00'), used: 35, resets: ENDS, start: { at: T(28), used: 31 }, reset: T(24, '12:00') };
const reading = (at, used, resets = ENDS) => ({ at, used, resets });
const started = (at, used, reset) => ({ start: { at, used }, ...(reset !== undefined && { reset }) });
const startOf = (former, next, now = next.at) => JSON.parse(JSON.stringify(dayStart(former, next, now)));

test('without a former content the day starts at the reading, and no reset is known', () => {
  assert.deepEqual(startOf(undefined, reading(NOW, 35)), started(NOW, 35));
  assert.deepEqual(dayStart(undefined, undefined, NOW), {});
});

test('another window: the day starts when it did, or at the reading when it began on a former day', () => {
  // Seven days before its reset, today at 10:00.
  const today = T(28, '10:00');
  assert.deepEqual(startOf(FORMER, reading(NOW, 5, today + 7 * DAY)), started(today, 0, today));
  assert.deepEqual(startOf(FORMER, reading(NOW, 5, T(28) + 7 * DAY)), started(T(28), 0, T(28)));
  assert.deepEqual(startOf(FORMER, reading(NOW, 5, T(28) + 7 * DAY - MIN)), started(NOW, 5, T(28) - MIN));
  // The former one is past, even by the same date.
  const past = { ...FORMER, resets: T(28, '10:00') };
  assert.deepEqual(startOf(past, reading(NOW, 5, today + 7 * DAY)), started(today, 0, today));
  assert.deepEqual(startOf(past, reading(NOW, 36, T(28, '10:30'))), started(NOW, 36, T(21, '10:30')));
  assert.deepEqual(startOf({ ...FORMER, resets: NOW }, reading(NOW, 36, NOW + MIN)), started(NOW, 36, NOW + MIN - 7 * DAY));
  // A date more than seven days ahead gives no reset to come.
  assert.deepEqual(startOf(FORMER, reading(NOW, 5, NOW + 8 * DAY)), started(NOW, 0, NOW));
});

test('a date that moves by an hour at most is the same window', () => {
  const same = started(T(28), 31, FORMER.reset);
  for (const by of [MIN, HOUR, -HOUR]) assert.deepEqual(startOf(FORMER, reading(NOW, 36, ENDS + by)), same);
  for (const by of [HOUR + MIN, -HOUR - MIN]) {
    assert.deepEqual(startOf(FORMER, reading(NOW, 36, ENDS + by)), started(NOW, 36, ENDS + by - 7 * DAY));
  }
});

test('more than one point less in the same window is a reset given to the human', () => {
  assert.deepEqual(startOf(FORMER, reading(NOW, 33.9)), started(NOW, 33.9, NOW));
  const decimals = { ...FORMER, used: 35.2 };
  assert.deepEqual(startOf(decimals, reading(NOW, 34.2)), started(T(28), 31, FORMER.reset));
  assert.deepEqual(startOf(decimals, reading(NOW, 34.1)), started(NOW, 34.1, NOW));
  // One point, which the subtraction of the two figures puts a little above.
  assert.deepEqual(startOf({ ...FORMER, used: 16.1 }, reading(NOW, 15.1)), started(T(28), 31, FORMER.reset));
});

test('a new day starts at midnight with the former figure, or at the reading after a day without one', () => {
  const at = T(29, '08:00');
  assert.deepEqual(startOf(FORMER, reading(at, 37)), started(T(29), 35, FORMER.reset));
  assert.deepEqual(startOf(FORMER, undefined, at), started(T(29), 35, FORMER.reset));
  // Read on Monday, and next on Wednesday.
  assert.deepEqual(startOf(FORMER, reading(T(30, '08:00'), 50)), started(T(30, '08:00'), 50, FORMER.reset));
  assert.deepEqual(startOf(FORMER, undefined, T(30, '08:00')), started(T(30), 35, FORMER.reset));
  assert.deepEqual(startOf({ ...FORMER, at: T(29), start: { at: T(29), used: 35 } }, reading(T(30, '08:00'), 50)),
    started(T(30), 35, FORMER.reset));
});

test('on the same day the start stays, and past the reset without a new reading there is none', () => {
  assert.deepEqual(startOf(FORMER, reading(T(28, '23:59'), 60)), started(T(28), 31, FORMER.reset));
  assert.deepEqual(startOf(FORMER, undefined, T(28, '23:59')), started(T(28), 31, FORMER.reset));
  assert.deepEqual(dayStart(FORMER, undefined, ENDS), { reset: ENDS });
  assert.ok(dayStart(FORMER, undefined, ENDS - 1).start);
});

test('midnight is taken from the calendar on a day of 23 hours and on one of 25', () => {
  // In Paris, 29 March 2026 has 23 hours and 25 October 2026 has 25.
  for (const [eve, day, next, hours] of [['2026-03-28T23:00Z', '2026-03-29T22:00Z', '2026-03-30T22:00Z', 23],
    ['2026-10-24T22:00Z', '2026-10-25T23:00Z', '2026-10-26T23:00Z', 25]]) {
    const [first, second, third] = [eve, day, next].map((at) => Date.parse(at));
    assert.equal(second - first, hours * HOUR);
    const former = { at: second - MIN, used: 40, resets: third + 3 * DAY, start: { at: first, used: 30 } };
    assert.deepEqual(startOf(former, undefined, second - MIN), started(first, 30));
    assert.deepEqual(startOf(former, undefined, second), started(second, 40));
    // The former day is yesterday from its first minute, whatever its length: the figure still counts.
    const early = { ...former, at: first, start: { at: first, used: 30 } };
    assert.deepEqual(startOf(early, reading(second + MIN, 50, former.resets)), started(second, 40));
    const older = { ...former, at: first - MIN, start: { at: first - MIN, used: 30 } };
    assert.deepEqual(startOf(older, reading(second + MIN, 50, former.resets)), started(second + MIN, 50));
  }
});

// ---- The line of jorch eta ----

// A state with an empty registry, and the line that `jorch eta` gives of the quota at `now`: its last one.
function shown(t) {
  const made = makeRepo(t);
  const registry = made.registry();
  const line = (now = NOW) => etaText(registry, now).split('\n\n').at(-1);
  const file = (value) => writeFileSync(join(made.state, 'usage.json'), typeof value === 'string' ? value : JSON.stringify(value));
  let sessions = 0;
  seed(registry, (tx) => tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo));
  const stop = (at, { key = null, act = 'Stop' } = {}) => seed(registry, (tx) => {
    const address = `S${++sessions}`;
    tx.run("INSERT INTO session (address, name, repo, type, state, key_file) VALUES (?, 'X', ?, 'talk', 'closed', ?)",
      address, made.repo, key);
    tx.run('INSERT INTO event (at, actor, act, object) VALUES (?, ?, ?, ?)', at, address, act, address);
  });
  return { ...made, line, file, stop, eta: () => etaText(registry, NOW) };
}
// The file of the example of the plan: read on Monday at 13:07, the day begun with 31.4%.
const WEEK = { at: NOW, used: 35.2, resets: ENDS, start: { at: T(28), used: 31.4 } };
const HOURS = { at: NOW, used: 12, resets: FIVE };
const READ = 'Claude quota, read at 13:07: 35% of the week used, 4 points of it today; reset Thu 31 Dec at 12:00';
// With the ceiling of the day.
const LINE = `${READ}; today's ceiling: 51%`;

test('the line shows the week, the part of today, the reset, the time of the reading and the window of 5 hours', (t) => {
  const made = shown(t);
  made.file({ five_hour: HOURS, seven_day: WEEK });
  assert.equal(made.line(), `${LINE}. 5 hours: 12% used; reset at 15:00`);
  made.file({ seven_day: WEEK });
  assert.equal(made.line(), LINE);
  made.file({ seven_day: { ...WEEK, used: 32.4 }, five_hour: { ...HOURS, used: 99.6, resets: T(29, '01:00') } });
  assert.equal(made.line(), 'Claude quota, read at 13:07: 32% of the week used, 1 point of it today; reset Thu 31 Dec at 12:00;'
    + " today's ceiling: 51%. 5 hours: 100% used; reset tomorrow at 01:00");
  // Less than at the start of the day, and the difference rounded, not the two figures.
  made.file({ seven_day: { ...WEEK, used: 30.4 } });
  assert.match(made.line(), /30% of the week used, 0 points of it today;/);
  made.file({ seven_day: { ...WEEK, used: 35.4, start: { at: T(28), used: 31.6 } } });
  assert.match(made.line(), /35% of the week used, 4 points of it today;/);
  // The next day, without a reading: nothing used yet.
  made.file({ seven_day: WEEK });
  assert.equal(made.line(T(29, '08:00')),
    'Claude quota, read yesterday at 13:07: 35% of the week used, 0 points of it today; reset Thu 31 Dec at 12:00;'
    + " today's ceiling: 61%");
});

test('without a reading, or with a file that is wrong, the line says so and the rest of eta is unchanged', (t) => {
  const made = shown(t);
  const rest = (text) => text.split('\n\n').slice(0, -1);
  const none = made.eta();
  assert.equal(made.line(), 'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update');
  const wrong = [null, 7, {}, { seven_day: { ...WEEK, used: 101 } }, { seven_day: { ...WEEK, at: 'now' } },
    { seven_day: { ...WEEK, resets: 1e300 } }, { seven_day: { ...WEEK, start: undefined } },
    { seven_day: { ...WEEK, start: { at: T(28) } } }, { seven_day: { ...WEEK, start: { used: 1 } } },
    { seven_day: { ...WEEK, reset: 'no' } }, { seven_day: WEEK, five_hour: null }];
  for (const value of wrong) {
    made.file(value);
    assert.equal(made.line(), 'Claude quota: unknown: usage.json does not hold a reading', JSON.stringify(value));
  }
  made.file('{"seven_day":');
  assert.equal(made.line(), 'Claude quota: unknown: usage.json is not JSON');
  assert.deepEqual(rest(made.eta()), rest(none));
});

test('a file that the system refuses to read is said with its code, and the rest of eta is unchanged', (t) => {
  const made = shown(t);
  const rest = (text) => text.split('\n\n').slice(0, -1);
  const none = made.eta();
  // A link to itself: refused to root too, which mode 000 is not.
  symlinkSync('usage.json', join(made.state, 'usage.json'));
  assert.equal(made.line(), 'Claude quota: unknown: usage.json cannot be read (ELOOP)');
  assert.deepEqual(rest(made.eta()), rest(none));
});

test('a file that is no file is said at once, without waiting on it', async (t) => {
  const made = shown(t);
  mkdirSync(join(made.state, 'usage.json'));
  assert.equal(made.line(), 'Claude quota: unknown: usage.json is not a file');
  const other = shown(t);
  assert.equal((await run('mkfifo', [join(other.state, 'usage.json')], {})).code, 0);
  const eta = run(process.execPath, [CLI, 'eta'], { env: { JORCH_STATE_DIR: other.state } });
  const timer = setTimeout(() => eta.child.kill('SIGKILL'), 20_000);
  const { code, stdout } = await eta;
  clearTimeout(timer);
  assert.equal(code, 0);
  assert.ok(stdout.endsWith('\n\nClaude quota: unknown: usage.json is not a file\n'), stdout);
});

test('a window reset since the reading: the one of 5 hours goes, the week says when and gives no figure', (t) => {
  const made = shown(t);
  made.file({ five_hour: HOURS, seven_day: WEEK });
  assert.equal(made.line(FIVE - 1), `${LINE}. 5 hours: 12% used; reset at 15:00`);
  assert.equal(made.line(FIVE), LINE);
  assert.equal(made.line(ENDS),
    'Claude quota, read 28 Dec at 13:07: the week was reset Thu 31 Dec at 12:00, and nothing of it was read since');
  made.file({ five_hour: { ...HOURS, resets: ENDS + HOUR }, seven_day: WEEK });
  assert.equal(made.line(ENDS), 'Claude quota, read 28 Dec at 13:07: the week was reset Thu 31 Dec at 12:00, and nothing of it was'
    + ' read since. 5 hours: 12% used; reset at 13:00');
  made.file({ five_hour: HOURS });
  assert.equal(made.line(), 'Claude quota, read at 13:07: the week not read yet. 5 hours: 12% used; reset at 15:00');
  assert.equal(made.line(FIVE), 'Claude quota, read at 13:07: the week not read yet');
});

test('out of date: a turn without an API key ended more than one hour after the reading, two minutes ago at least', (t) => {
  const made = shown(t);
  made.file({ seven_day: WEEK });
  const now = NOW + 3 * HOUR;
  const stale = `${READ}; not read since, and sessions have worked since; today's ceiling: 51%`;
  made.stop(NOW + HOUR);
  made.stop(NOW + 2 * HOUR, { key: '/a/key' });
  made.stop(NOW + 2 * HOUR, { act: 'UserPromptSubmit' });
  made.stop(now - 2 * MIN + 1);
  assert.equal(made.line(now), LINE);
  assert.equal(made.line(now + 1), stale);
  made.stop(NOW + HOUR + 1);
  assert.equal(made.line(now), stale);
});

test('out of date from a former day, the line gives no part of today, which is not known', (t) => {
  const made = shown(t);
  made.file({ seven_day: WEEK });
  made.stop(T(29, '09:00'));
  assert.equal(made.line(T(29, '10:00')), 'Claude quota, read yesterday at 13:07: 35% of the week used; reset Thu 31 Dec at 12:00;'
    + ' not read since, and sessions have worked since');
});
