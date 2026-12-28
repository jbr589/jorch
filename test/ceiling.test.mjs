// The ceiling of the day of the Claude quota: its share, the launches that it holds, the question to the human and the warnings,
// with fixed times and a fixed time zone. The date is a false one, far ahead, so that the windows of the fake harness, which have
// the real one, find their start still under way.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import fs, { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { ceilingOf, quotaAt } from '../src/ceiling.mjs';
import { etaText } from '../src/eta.mjs';
import { answer as receive, pendingArbitration } from '../src/gates.mjs';
import { told } from '../src/handover.mjs';
import { launch, startSession } from '../src/launch.mjs';
import { evaluate, prove } from '../src/pending.mjs';
import { needs, waits, wakeUp } from '../src/slots.mjs';
import { answer, writeRow } from './helpers/answer.mjs';
import { ask } from './helpers/ask.mjs';
import { ok, planText, startProject } from './helpers/e2e.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

process.env.TZ = 'Europe/Paris';
await approveAll();

const MIN = 60_000;
const HOUR = 60 * MIN;
// Monday 30 December 2030 to Thursday 2 January 2031, in Paris.
const MON = (time = '00:00') => Date.parse(`2030-12-30T${time}:00+01:00`);
const TUE = (time = '00:00') => Date.parse(`2030-12-31T${time}:00+01:00`);
const THU = (time = '00:00') => Date.parse(`2031-01-02T${time}:00+01:00`);
const NOW = MON('13:07');
const ENDS = THU('12:00'); // of the week: 84 hours after Monday at 0:00
// The example of the plan, the ceiling of Monday being 51%.
const week = (used, more = {}) => ({ at: NOW, used, resets: ENDS, start: { at: MON(), used: 31.4 }, ...more });

const FIGURES = "55% of the week used, today's ceiling 51%, reset Thu 2 Jan at 12:00";
const ABOVE = `the ceiling of the day is passed: ${FIGURES}`;
const HELD = `${ABOVE}; ask the human: jorch gate ask usage`;
const waiting = (id) => `the human said on G${id} to wait until tomorrow: nothing starts before midnight or a reset of the week`;
const [LAUNCH, WAIT] = ['Launch until midnight (Recommended)', 'Wait until tomorrow'];
const ORCHESTRATOR = { session: 'S1', attempt: 1 };

const usage = (dir, value) => writeFileSync(join(dir, 'usage.json'), typeof value === 'string' ? value : JSON.stringify({ seven_day: value }));
const settings = (dir, value) => writeFileSync(join(dir, 'config.json'), JSON.stringify(value));

// A repository with the plans `a` and `b` in the queue, the orchestrator S1, and the date at NOW.
function setUp(t, used = 55) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const made = makeRepo(t, { 'a.md': planText('a'), 'b.md': planText('b') });
  const registry = made.registry();
  const sql = (text, ...values) => seed(registry, (tx) => void tx.run(text, ...values));
  sql("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  sql(`INSERT INTO session (address, name, repo, type, state, attempt, permission_mode)
    VALUES ('S1', 'JORCH', ?, 'orchestrator', 'active', 1, 'manual')`, made.repo);
  sql("INSERT INTO lease (session) VALUES ('S1')");
  for (const name of ['a', 'b']) {
    sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, 'queued')",
      made.repo, name, `${name}.md`, made.git('rev-parse', `dev:${name}.md`));
  }
  const { state: dir } = made;
  usage(dir, week(used));
  const plan = (name) => registry.get('SELECT plan.*, trunk FROM plan JOIN repo ON repo.path = repo WHERE name = ?', name);
  const gate = (id) => registry.get('SELECT * FROM gate WHERE id = ?', id);
  // The registry stamps a question with the real date: it takes the false one, unless it has one already.
  const stamp = () => sql('UPDATE gate SET asked_at = ? WHERE asked_at < ?', Date.now(), MON());
  const question = () => {
    const asked = ask(registry, ORCHESTRATOR, 'arbitration', undefined, { usage: true });
    stamp();
    return asked.questions[0];
  };
  const payload = (asked, label) => ({ tool_input: { questions: [asked] }, tool_response: { answers: { [asked.question]: label } } });
  const say = (asked, label) => answer(registry, ORCHESTRATOR, payload(asked, label));
  const notices = (kind) => registry.all('SELECT * FROM notice WHERE kind = ? ORDER BY id', kind);
  return {
    ...made, dir, registry, sql, plan, gate, question, say, payload, notices,
    at: (time) => t.mock.timers.setTime(time),
    why: (name = 'a', now = Date.now()) => waits(registry, plan(name), dir, true, new Map(), now),
    line: () => etaText(registry, Date.now()).split('\n\n').find((part) => part.startsWith('Claude quota')),
    held: (name) => etaText(registry, Date.now()).split('\n').find((part) => part.includes(`| ${name} `)).split('|')[3].trim(),
  };
}

// ---- D1: the ceiling ----

test('the ceiling of a day spreads what is left until the reset over the hours, from the start of the day', (t) => {
  const { registry, dir } = setUp(t);
  const at = (now) => quotaAt(registry, dir, now).ceiling;
  assert.equal(at(NOW), 51);
  assert.equal(at(MON('23:59')), 51);
  // The next day, without a reading: what was used is the start, and 60 hours are left: 55 + 45 × 24 / 60.
  assert.equal(at(TUE('09:00')), 73);
  // On the day of the reset, all of it until the reset.
  assert.equal(at(THU('10:00')), 100);
  // Then the share of the hours left until midnight: 12 of 168.
  usage(dir, week(1, { at: THU('13:00'), resets: ENDS + 7 * 24 * HOUR, start: { at: ENDS, used: 0 }, reset: ENDS }));
  assert.equal(at(THU('13:00')), 7.142857);
  // The window of 5 hours does not count.
  writeFileSync(join(dir, 'usage.json'), JSON.stringify({ five_hour: { at: NOW, used: 99, resets: MON('15:00') }, seven_day: week(40) }));
  assert.equal(ceilingOf(registry, dir).held, undefined);
  usage(dir, week(40, { start: { at: ENDS, used: 1 } }));
  assert.equal(ceilingOf(registry, dir).unknown, 'the quota is unknown: usage.json does not hold the start of this day');
});

test('jorch eta shows the ceiling in the line of the quota, whether it is passed, and what the human has said of it', (t) => {
  const made = setUp(t, 35);
  const start = 'Claude quota, read at 13:07: ';
  const line = (used) => `${start}${used}% of the week used, ${used - 31} points of it today; reset Thu 2 Jan at 12:00`;
  assert.equal(made.line(), `${line(35)}; today's ceiling: 51%`);
  usage(made.dir, week(55));
  const passed = `${line(55)}; today's ceiling: 51%, passed`;
  assert.equal(made.line(), `${passed}: the orchestrator asks you before a launch`);
  made.say(made.question(), LAUNCH);
  assert.equal(made.line(), `${passed}; you said to go on until midnight (G1)`);
  made.sql("UPDATE gate SET decision = 'wait' WHERE id = 1");
  assert.equal(made.line(), `${passed}; you said to wait until tomorrow (G1)`);
  usage(made.dir, '{');
  assert.equal(made.line(), 'Claude quota: unknown: usage.json is not JSON; you said to wait until tomorrow (G1)');
  fs.rmSync(join(made.dir, 'usage.json'));
  assert.match(made.line(), /^Claude quota: not read yet\..* since the update; you said to wait until tomorrow \(G1\)$/);
});

test('the line gives no ceiling that it cannot know, and says when the setting cannot be used', (t) => {
  const made = setUp(t);
  made.at(TUE('09:00'));
  made.sql(`INSERT INTO session (address, name, repo, type, state) VALUES ('S9', 'X', ?, 'talk', 'closed')`, made.repo);
  made.sql("INSERT INTO event (at, actor, act, object) VALUES (?, 'S9', 'Stop', 'S9')", MON('18:00'));
  // Read on a former day and worked since: the start of today is not known either.
  assert.match(made.line(), /reset Thu 2 Jan at 12:00; not read since, and sessions have worked since$/);
  usage(made.dir, week(55, { at: TUE('07:00') }));
  made.sql("UPDATE event SET at = ? WHERE actor = 'S9'", TUE('08:30'));
  assert.match(made.line(), /sessions have worked since; today's ceiling: 73%$/);
  usage(made.dir, week(99, { at: TUE('09:00') }));
  settings(made.dir, { quota: 'off' });
  assert.match(made.line(), /reset Thu 2 Jan at 12:00; no ceiling is applied: "quota" in config\.json must be "none" or absent, not "off"$/);
});

// ---- D2: a plan is held ----

test('at the ceiling or above a launch by the orchestrator is refused, and the queue says that the plan waits for the human', async (t) => {
  const made = setUp(t, 50.9);
  assert.equal(made.why(), null);
  usage(made.dir, week(51));
  assert.equal(made.why().code, 'over-quota');
  usage(made.dir, week(55));
  assert.deepEqual(made.why(), { code: 'over-quota', reason: HELD });
  await assert.rejects(launch(made.registry, ORCHESTRATOR, 'a'), { code: 'over-quota', message: HELD });
  assert.equal(made.plan('a').state, 'queued', 'it keeps its go');
  assert.equal(made.held('a'), `waits for you: ${HELD}`);
  assert.deepEqual(needs(made.registry, made.plan('a'), made.why()), { code: 'over-quota', reason: HELD });
});

test('slot-free gives the command that asks the human, never a new go; a go that says to launch says what holds its plan', (t) => {
  const made = setUp(t);
  made.sql(`INSERT INTO gate (session, type, repo, target, plan, question, options, state, decision)
    VALUES ('S1', 'go', ?, 'a', ?, '', '[]', 'decided', 'go')`, made.repo, made.plan('a').id);
  made.sql(`INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'gate-decided', 'G1', 'the go
Next: run jorch launch a')`);
  evaluate(made.registry, NOW);
  assert.equal(made.notices('gate-decided')[0].text, `the go\nNext: tell the human what waits for them: ${HELD}`);
  const [free] = made.notices('slot-free');
  const lines = ['a', 'b'].map((name) => `plan ${name} (${made.repo}) waits for the human: ${HELD}`);
  assert.equal(free.text, `the queue, in order:\n${lines.join('\n')}\nNext: tell the human that the ceiling of the day is passed, \
and ask them once they write: jorch gate ask usage`);
});

test('the file of the quota is read once for each look at the queue, not once for each plan', (t) => {
  const made = setUp(t);
  const read = t.mock.method(fs, 'readFileSync');
  syncBuiltinESMExports();
  t.after(() => {
    read.mock.restore();
    syncBuiltinESMExports();
  });
  const reads = () => read.mock.calls.filter(({ arguments: [file] }) => String(file).endsWith('usage.json')).length;
  wakeUp(made.registry, NOW);
  assert.equal(reads(), 1);
  etaText(made.registry, NOW);
  assert.equal(reads(), 2);
});

// ---- D3: the question and its two answers ----

test('gate ask usage is of the orchestrator alone, and refused while nothing is held, with the two figures', (t) => {
  const made = setUp(t, 35);
  const nothing = (words) => assert.throws(() => made.question(), { code: 'nothing-held', message: `nothing is held: ${words}` });
  nothing("35% of the week used, today's ceiling 51%, reset Thu 2 Jan at 12:00");
  usage(made.dir, '{');
  nothing('the quota is unknown: usage.json is not JSON');
  usage(made.dir, week(55));
  made.sql("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'T', ?, 'talk', 'active', 1)", made.repo);
  assert.throws(() => ask(made.registry, { session: 'S2', attempt: 1 }, 'arbitration', undefined, { usage: true }),
    { code: 'not-orchestrator' });
  const asked = made.question();
  assert.equal(asked.question, `The ceiling of the day holds the queue: ${FIGURES}. May the plans start until midnight?`);
  assert.deepEqual(asked.options, [
    { label: LAUNCH, description: 'Every plan with its go may start until midnight.' },
    { label: WAIT, description: 'Nothing starts, and what runs goes on.' },
  ]);
  const { type, subject, target } = made.gate(1);
  assert.deepEqual([type, subject, target], ['arbitration', 'usage', '2030-12-30']);
});

test('their yes lets every plan start until midnight, whatever happens to the week, and asks for nothing more', (t) => {
  const made = setUp(t);
  evaluate(made.registry, NOW);
  made.say(made.question(), LAUNCH);
  assert.deepEqual([made.why('a'), made.why('b')], [null, null]);
  assert.equal(made.notices('gate-decided')[0].text,
    `G1 (arbitration, S1): "${LAUNCH}"\nNext: launch what can start until midnight: jorch status gives the queue`);
  assert.equal(pendingArbitration(made.registry, 'S1'), undefined, 'no run that failed twice');
  assert.throws(() => made.question(), { code: 'nothing-held', message: `nothing is held: ${FIGURES}, and G1 lets every plan start until midnight` });
  usage(made.dir, week(60, { reset: MON('14:00') }));
  made.at(MON('23:59'));
  assert.equal(made.why(), null);
  usage(made.dir, week(99, { at: TUE('00:00'), start: { at: TUE(), used: 60 } }));
  made.at(TUE('00:00'));
  assert.equal(made.why().code, 'over-quota', 'the yes is over at midnight');
});

test('their no holds the queue until midnight and asks for nothing; the queue goes on by itself after it', (t) => {
  const made = setUp(t);
  made.say(made.question(), WAIT);
  assert.match(made.notices('gate-decided')[0].text,
    /\nNext: nothing starts before midnight: launch nothing, and ask again only if the human speaks of it$/);
  assert.equal(made.notices('gate-decided')[0].handled, 0);
  assert.deepEqual(made.why(), { code: 'over-quota', reason: waiting(1), declined: 1 });
  assert.equal(needs(made.registry, made.plan('a'), made.why()), null);
  assert.equal(made.held('a'), 'waits for tomorrow: you said to wait (G1)');
  evaluate(made.registry, NOW);
  assert.deepEqual(made.notices('slot-free'), []);
  made.at(MON('23:59'));
  evaluate(made.registry, Date.now());
  assert.deepEqual(made.notices('slot-free'), []);
  made.at(TUE('00:00'));
  evaluate(made.registry, Date.now()); // as a `jorch wait` does, with no command before
  const [free] = made.notices('slot-free');
  assert.equal(free.text, `the queue, in order:\n${['a', 'b'].map((name) => `plan ${name} (${made.repo}) can start`).join('\n')}\n\
Next: jorch launch a, then jorch launch b, until no-slot`);
  // They speak of it again: the last answer about the day counts.
  made.at(NOW);
  made.say(made.question(), LAUNCH);
  assert.equal(made.why(), null);
});

test('their no ends once the week is reset after it, read or not, and holds through a file that says nothing of it', (t) => {
  const made = setUp(t);
  usage(made.dir, week(55, { reset: MON('09:00') }));
  made.say(made.question(), WAIT);
  made.at(MON('16:00'));
  const holds = () => made.why()?.declined === 1;
  assert.ok(holds(), 'a reset before the answer');
  for (const value of ['{', week(5, { start: { at: MON(), used: 5 } })]) {
    usage(made.dir, value);
    assert.ok(holds(), JSON.stringify(value));
  }
  fs.rmSync(join(made.dir, 'usage.json'));
  assert.ok(holds());
  usage(made.dir, week(1, { reset: MON('15:00'), start: { at: MON('15:00'), used: 0 } }));
  assert.equal(made.why(), null);
  usage(made.dir, week(55, { resets: MON('15:00') })); // past, and nothing read since
  assert.equal(made.why(), null);
});

test('a choice worded by a session with the same subject passes for no answer', (t) => {
  const made = setUp(t);
  made.say(made.question(), WAIT);
  made.sql(`INSERT INTO gate (session, type, repo, target, subject, question, options, state, answer, decided_at)
    VALUES ('S1', 'arbitration', ?, '2030-12-30', 'usage', 'q', ?, 'decided', ?, ?)`,
  made.repo, JSON.stringify([[LAUNCH, null, 'x']]), LAUNCH, NOW + HOUR);
  assert.equal(made.why().declined, 1);
});

// ---- D4: an answer that comes too late ----

const lapsed = (made, id, reason) => {
  assert.equal(made.gate(id).state, 'lapsed');
  const notice = made.notices('gate-lapsed').at(-1);
  assert.deepEqual([notice.recipient, notice.object, notice.text], ['S0', `G${id}`, `G${id} (arbitration) has lapsed: ${reason}\n\
Next: look at the queue again (jorch status), and ask only if a plan is still held: jorch gate ask usage`]);
};

test('an answer given after the day of its question counts for nothing, one given before and judged after counts', (t) => {
  const made = setUp(t);
  const late = made.question();
  made.at(TUE('00:00'));
  assert.throws(() => made.say(late, LAUNCH), { code: 'too-late' });
  lapsed(made, 1, 'its day, 2030-12-30, was over when it was answered');
  made.at(NOW);
  const inTime = made.question();
  made.at(MON('23:59'));
  const call = { ...made.payload(inTime, LAUNCH), tool_use_id: 'toolu_1' };
  receive(made.registry, ORCHESTRATOR, call);
  made.at(TUE('00:01'));
  evaluate(made.registry, Date.now());
  assert.equal(made.gate(2).state, 'asked', 'answered, it is not void');
  writeRow(made.registry, 'S1', call);
  prove(made.registry);
  assert.deepEqual([made.gate(2).state, made.gate(2).decision], ['decided', 'over']);
});

test('an answer after a reset of the week since the question counts for nothing, read or not', (t) => {
  const made = setUp(t);
  usage(made.dir, week(55, { reset: MON('09:00') }));
  const first = made.question();
  made.at(MON('15:00'));
  usage(made.dir, week(55, { reset: MON('14:00') }));
  assert.throws(() => made.say(first, LAUNCH), { code: 'too-late' });
  lapsed(made, 1, 'the week was reset between the question and its answer');
  usage(made.dir, week(100, { resets: MON('16:00') }));
  const unread = made.question();
  made.at(MON('16:00'));
  assert.throws(() => made.say(unread, WAIT), { code: 'too-late' });
  // Answered before the reset, judged after it.
  made.at(MON('15:30'));
  usage(made.dir, week(55, { reset: MON('09:00') }));
  const before = made.question();
  const call = { ...made.payload(before, LAUNCH), tool_use_id: 'toolu_2' };
  receive(made.registry, ORCHESTRATOR, call);
  usage(made.dir, week(55, { reset: MON('15:45') }));
  made.at(MON('16:00'));
  writeRow(made.registry, 'S1', call);
  prove(made.registry);
  assert.equal(made.gate(3).decision, 'over');
});

test('a new question lapses the former ones still open, the one of the same day too, and has its own time', (t) => {
  const made = setUp(t);
  made.question();
  made.at(MON('15:00'));
  usage(made.dir, week(55, { reset: MON('14:00') }));
  const again = made.question();
  assert.deepEqual([again.header, made.gate(1).state, made.gate(2).asked_at], ['G2', 'lapsed', MON('15:00')]);
  made.say(again, LAUNCH);
  assert.equal(made.gate(2).decision, 'over');
  // Of a former day too.
  made.sql("UPDATE gate SET state = 'asked', target = '2030-12-29' WHERE id = 1");
  made.at(TUE('09:00'));
  usage(made.dir, week(99, { at: TUE('09:00'), start: { at: TUE(), used: 55 } }));
  made.question();
  assert.deepEqual([made.gate(1).state, made.gate(3).state], ['lapsed', 'asked']);
});

test('a question left without an answer is void once its day is over, and is told to be asked only if still held', (t) => {
  const made = setUp(t);
  made.question();
  made.at(MON('23:59'));
  evaluate(made.registry, Date.now());
  assert.equal(made.gate(1).state, 'asked');
  made.at(TUE('00:00'));
  evaluate(made.registry, Date.now());
  lapsed(made, 1, 'its day, 2030-12-30, is over');
});

test('the new orchestrator is told to ask again only if a plan is still held', (t) => {
  const made = setUp(t);
  made.question();
  made.sql("UPDATE gate SET state = 'lapsed'");
  made.sql("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S2', 'JORCH', ?, 'orchestrator', 'active', 1)",
    made.repo);
  const text = told(made.registry, { outgoing: 'S1', incoming: 'S2', note: 'n', at: NOW, lapsed: '[1]' });
  assert.match(text, /\n {2}ask it again only if a plan is still held: jorch gate ask usage\n/);
});

// ---- D5 and D7: what holds nothing ----

test('what cannot be read holds nothing back, and says why the quota is unknown', (t) => {
  const made = setUp(t);
  const unknown = (why) => {
    assert.equal(made.why(), null, why);
    assert.equal(ceilingOf(made.registry, made.dir).unknown, `the quota is unknown: ${why}`);
  };
  fs.rmSync(join(made.dir, 'usage.json'));
  unknown('it is not read yet');
  usage(made.dir, '{');
  unknown('usage.json is not JSON');
  writeFileSync(join(made.dir, 'usage.json'), JSON.stringify({ five_hour: { at: NOW, used: 99, resets: MON('15:00') } }));
  unknown('the week is not read yet');
  usage(made.dir, week(99, { resets: MON('13:00') }));
  unknown('the week was reset Mon 30 Dec at 13:00, and nothing of it was read since');
  usage(made.dir, week(99, { at: MON('10:00') }));
  made.sql(`INSERT INTO session (address, name, repo, type, state) VALUES ('S9', 'X', ?, 'talk', 'closed')`, made.repo);
  made.sql("INSERT INTO event (at, actor, act, object) VALUES (?, 'S9', 'Stop', 'S9')", MON('12:00'));
  unknown('not read since Mon 30 Dec at 10:00, and sessions have worked since');
  usage(made.dir, week(99));
  settings(made.dir, { quota: 0 });
  unknown('"quota" in config.json must be "none" or absent, not 0');
});

test('"quota": "none", or a key that pays for the new sessions, takes the ceiling out; the share used stays shown', (t) => {
  const made = setUp(t);
  made.say(made.question(), WAIT);
  const free = (why) => {
    assert.equal(made.why(), null, why);
    assert.equal(made.line(), 'Claude quota, read at 13:07: 55% of the week used, 24 points of it today; reset Thu 2 Jan at 12:00');
    assert.throws(() => made.question(), { code: 'nothing-held', message: `nothing is held: ${why}` });
  };
  settings(made.dir, { quota: 'none' });
  free('"quota" is "none" in config.json');
  settings(made.dir, {});
  assert.equal(made.why().code, 'over-quota');
  made.sql("UPDATE session SET key_file = '/a/key' WHERE address = 'S1'");
  free('an API key pays for the sessions, which have no ceiling');
  // The payer is the one of the new session: of the last orchestrator, not of the one that calls.
  made.sql("UPDATE session SET key_file = NULL, harness_id = 'h' WHERE address = 'S1'");
  made.sql(`INSERT INTO session (address, name, repo, type, state, key_file, harness_id)
    VALUES ('S2', 'JORCH', ?, 'orchestrator', 'relieved', '/a/key', 'i')`, made.repo);
  made.sql("INSERT INTO lease (session, state) VALUES ('S2', 'closed')");
  assert.equal(made.why(), null);
});

// ---- D6, and the warnings of D5: real starts ----

test('nothing of the human, nor a talk, is held; they are warned above the ceiling, as is a launch of an unknown quota', async (t) => {
  const files = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`${name}.md`, planText(name, { scope: [`${name}/**`] })]));
  const project = await startProject(t, files);
  for (const name of ['a', 'b', 'c', 'd']) await project.go(`${name}.md`);
  for (const name of ['T', 'U', 'W']) {
    await project.gate(project.O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', name, '--need', `the need of ${name}`);
  }
  const needsGiven = (await project.rows('gate')).filter(({ plan, type }) => type === 'go' && !plan).map(({ id }) => id);
  const registry = project.registry();
  const { state } = project;
  // Through the command, with the real date: the question of a plan that is held.
  const now = Date.now();
  const real = { at: now, used: 99, resets: now + 72 * HOUR, start: { at: now, used: 10 } };
  usage(state, real);
  const asked = ok(await project.O.jorch('gate', 'ask', 'usage'));
  assert.match(asked.stdout, /The ceiling of the day holds the queue: 99% of the week used/);
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  usage(state, week(55));
  settings(state, { slots: 1 });
  const human = { name: 'H' };
  const above = await launch(registry, human, 'a');
  assert.deepEqual(above.warnings, [ABOVE]);
  const both = await launch(registry, human, 'b');
  assert.equal(both.warnings.length, 2);
  assert.match(both.warnings[0], /^no slot is free, 1 taken of 1, by /);
  assert.equal(both.warnings[1], ABOVE);
  const talk = await startSession(registry, ORCHESTRATOR, 'launch', { gate: needsGiven[0] });
  assert.deepEqual(talk.warnings, [ABOVE]);
  const theirs = await startSession(registry, human, 'talk', { type: 'talk', name: 'V' });
  assert.deepEqual(theirs.warnings, []);
  settings(state, { slots: 9 });
  usage(state, '{');
  const unknown = await launch(registry, ORCHESTRATOR, 'c');
  assert.deepEqual(unknown.warnings, ['the quota is unknown: usage.json is not JSON']);
  usage(state, week(35));
  assert.deepEqual((await startSession(registry, ORCHESTRATOR, 'launch', { gate: needsGiven[1] })).warnings, []);
  // After their yes, the orchestrator launches above the ceiling without a warning; a talk that it starts is still told.
  usage(state, week(55));
  seed(registry, (tx) => void tx.run(`INSERT INTO gate (session, type, repo, target, subject, question, options, state, decision,
    decided_at) VALUES ('S1', 'arbitration', ?, '2030-12-30', 'usage', '', '[["y", "over", ""]]', 'decided', 'over', ?)`,
  project.repo, NOW));
  assert.deepEqual((await launch(registry, ORCHESTRATOR, 'd')).warnings, []);
  assert.deepEqual((await startSession(registry, ORCHESTRATOR, 'launch', { gate: needsGiven[2] })).warnings, [ABOVE]);
  // A session at work is resumed as ever, by the command and with the real date.
  await project.harness('S2').die();
  t.mock.timers.reset();
  usage(state, real);
  ok(await project.H('resume', 'S2'));
});
