// Criteria 2 to 5 and 9 of increment 5: the slots of the live runs, the queue, the prerequisites, the warning of files that
// two runs share and the wake-up of the orchestrator.
import { PROJECT, makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { VERSION } from '../src/config.mjs';
import { evaluate } from '../src/pending.mjs';
import { liveRuns, queued, shares, slotsOf, waits } from '../src/slots.mjs';
import { addWeb, ends, ok, planText, refused, startProject, until } from './helpers/e2e.mjs';
import { approveAll } from './helpers/fake-harness.mjs';

const APPROVED = await approveAll();

const setting = (state, text) => writeFileSync(join(state, 'config.json'), text);
const slots = (state, value) => setting(state, JSON.stringify({ slots: value }));

test('the number of slots is 3 unless the setting gives a whole number above 0', (t) => {
  const { state } = makeRepo(t);
  assert.equal(slotsOf(state), 3, 'no state folder yet');
  mkdirSync(state);
  setting(state, '{}');
  assert.equal(slotsOf(state), 3);
  slots(state, 1);
  assert.equal(slotsOf(state), 1);
  slots(state, 12);
  assert.equal(slotsOf(state), 12, 'read at each call');
  const wrong = ['', '{"slots": 1', ...[0, -1, 1.5, '2', null, [2]].map((value) => JSON.stringify({ slots: value }))];
  for (const text of [...wrong, '2', 'null', '[1]', '"slots"']) {
    setting(state, text);
    const named = (error) => error.code === 'bad-config' && error.message.includes(join(state, 'config.json'));
    assert.throws(() => slotsOf(state), named, text);
  }
});

test('a wrong `push` holds no launch, and a wrong number of slots is not one of `push`', (t) => {
  const { state, registry, add, plan } = seeded(t, { 'free.md': planText('free') });
  add('free');
  for (const push of [null, 3, 'origin', [], {}, { repo: null }, { repo: { remote: 'origin' } }]) {
    setting(state, JSON.stringify({ slots: 2, push }));
    assert.equal(slotsOf(state), 2);
    assert.equal(waits(registry, plan('free'), state), null, JSON.stringify(push));
  }
});

const scoped = (id, scope, header = {}) => planText(id, header).replace('["src/**", "test/**"]', JSON.stringify(scope));

// Plans in the registry, each with the revision of its file on the trunk, and the orchestrator S1.
function seeded(t, files) {
  const made = makeRepo(t, files);
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  fixture("INSERT INTO session (address, name, repo, type) VALUES ('S1', 'JORCH', ?, 'orchestrator')", made.repo);
  const plan = (name) => registry.get('SELECT plan.*, trunk FROM plan JOIN repo ON repo.path = repo WHERE name = ?', name);
  function add(name, state = 'queued', repo = made.repo) {
    const file = `${name}.md`;
    const revision = files[file] ? made.git('rev-parse', `dev:${file}`) : null;
    fixture('INSERT INTO plan (repo, name, path, revision, state) VALUES (?, ?, ?, ?, ?)', repo, name, file, revision, state);
    return plan(name);
  }
  function runs(name, address) {
    const { id, revision, repo } = plan(name);
    fixture("INSERT INTO session (address, name, repo, type) VALUES (?, 'P', ?, 'run')", address, repo);
    fixture("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, 'v')", id, address, revision);
  }
  return { ...made, registry, fixture, add, runs, plan };
}

test('the queue is in the order of the last go of each plan', (t) => {
  const { registry, fixture, add } = seeded(t, {});
  const go = (plan, at) =>
    fixture(`INSERT INTO gate (session, type, plan, target, question, options, state, decision, decided_at)
      VALUES ('S1', 'go', ?, '', '', '[]', 'decided', 'go', ?)`, plan.id, at);
  const [a, b, c] = [add('a'), add('b'), add('c')];
  add('d', 'running');
  go(a, 1);
  go(b, 2);
  go(c, 3);
  go(a, 4); // given again: behind the others
  assert.deepEqual(queued(registry).map(({ name }) => name), ['b', 'c', 'a']);
  assert.deepEqual(queued(registry)[0].trunk, 'dev');
});

test('why a plan cannot start: a changed text, then a prerequisite, then the slots; nothing is thrown', (t) => {
  const after = planText('after', { requires: 'first, gone, never, elsewhere' });
  const files = { 'after.md': after, 'free.md': planText('free'), 'first.md': planText('first') };
  const project = seeded(t, files);
  const { registry, state, add, runs, plan, commit, fixture } = project;
  add('after');
  add('free');
  add('first', 'running');
  add('gone', 'abandoned');
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/nowhere', 'dev', 'nowhere')");
  add('elsewhere', 'done', '/nowhere'); // done, but in another repository
  const why = (name) => waits(registry, plan(name), state);
  assert.equal(why('free'), null);
  runs('first', 'S2');
  slots(state, 1);
  assert.deepEqual(liveRuns(registry).map(({ session, name }) => [session, name]), [['S2', 'first']]);
  assert.deepEqual(why('free'), { code: 'no-slot', reason: 'no slot is free, 1 taken of 1, by S2 (repo:first)' });
  const missing = (...names) => `not done yet: ${names.map((name) => `repo:${name}`).join(', ')}`;
  assert.deepEqual(why('after'), { code: 'prerequisite', reason: missing('first', 'gone', 'never', 'elsewhere') });
  fixture("UPDATE plan SET state = 'done' WHERE name = 'first'");
  assert.equal(why('after').reason, missing('gone', 'never', 'elsewhere'));
  setting(state, '{');
  assert.equal(why('free').code, 'bad-config');
  commit({ 'after.md': planText('after') });
  assert.equal(why('after').code, 'revision-changed');
  assert.equal(waits(registry, { ...plan('free'), repo: '/nowhere' }, state).code, 'moved');
  assert.equal(waits(registry, { ...plan('free'), revision: null, path: 'none.md' }, state).code, 'no-plan');
  assert.deepEqual(shares(registry, { ...plan('free'), repo: '/nowhere' }), []);
});

test('the files that two scopes share are named, five at most, and never across repositories', (t) => {
  const files = {
    'all.md': scoped('all', ['src/**']),
    'same.md': scoped('same', ['src/**']),
    'one.md': scoped('one', ['src/a.mjs', 'test/**']),
    'new.md': scoped('new', ['src/later.mjs']),
    'apart.md': scoped('apart', ['docs/**']),
    ...Object.fromEntries([...'abcdef'].map((name) => [`src/${name}.mjs`, ''])),
  };
  const { registry, repo, fixture, add, runs, plan } = seeded(t, files);
  for (const name of ['all', 'same', 'one', 'new', 'apart']) add(name);
  runs('all', 'S2');
  const named = (name) => shares(registry, plan(name));
  const found = (list, more = 0) => [{ session: 'S2', plan: 'all', files: list, more }];
  assert.deepEqual(named('same'), found(['a', 'b', 'c', 'd', 'e'].map((name) => `src/${name}.mjs`), 2));
  assert.deepEqual(named('one'), found(['src/a.mjs']));
  assert.deepEqual(named('new'), found(['src/later.mjs']), 'a file that is not there yet');
  assert.deepEqual(named('apart'), []);
  assert.deepEqual(named('all'), [], 'not with its own run');
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/other', 'dev', 'other')");
  assert.equal(named('one')[0].plan, 'repo:all');
  fixture("UPDATE plan SET repo = '/other' WHERE name = 'all'");
  assert.deepEqual(shares(registry, { ...plan('same'), repo }), []);
});

const NAMES = ['hello', 'other', 'third', 'fourth', 'fifth'];
const FILES = Object.fromEntries(NAMES.map((name) => [`${name}.md`, planText(name)]));

// Each plan of `names` has its go; `O` launches as the orchestrator does, in a process that can be stopped.
async function authorized(t, names = NAMES) {
  const project = await startProject(t, FILES);
  for (const name of names) await project.go(`${name}.md`);
  const O = project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  const live = async () => (await project.rows('run')).filter((run) => run.live).map((run) => run.session);
  return { ...project, O: (name, more) => (more ? O('launch', name, more) : O('launch', name)), resume: (s) => O('resume', s), live };
}
const stoppedAt = ({ child }) =>
  until('the pause of the launcher', () => {
    assert.equal(child.exitCode, null, 'the launcher ended before its pause');
    return / T /.test(readFileSync(`/proc/${child.pid}/stat`, 'utf8'));
  });

test('two launches for the last slot: one run, and nothing is left of the other; a failed start gives it back', async (t) => {
  const project = await authorized(t, ['hello', 'other']);
  const { O, state, fake, rows, plan, heads } = project;
  slots(state, 1);
  fake.set({ start: 'die' });
  refused(await O('hello'), 'start-failed');
  fake.set({});
  const calls = ['hello', 'other'].map((name) => O(name, { POINT: 'preflight:SIGSTOP' }));
  await Promise.all(calls.map(stoppedAt));
  calls.forEach(({ child }) => child.kill('SIGCONT'));
  const results = await Promise.all(calls);
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 3], results.map(({ stderr }) => stderr).join(''));
  refused(results.find(({ code }) => code === 3), 'no-slot', /by S3 /);
  const [won] = results.flatMap(({ code }, index) => (code ? [] : [['hello', 'other'][index]]));
  const lost = await plan(won === 'hello' ? 'other' : 'hello');
  assert.deepEqual([lost.state, lost.attempts], ['queued', won === 'hello' ? 0 : 1]);
  assert.equal((await rows('run')).filter((run) => run.live).length, 1);
  assert.equal(heads().match(/^worktree /gm).length, 2);
  assert.equal(project.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/S*'), 'S3');
});

test('a lowered number stops no run and holds the orchestrator back, not the human', async (t) => {
  const project = await authorized(t);
  const { O, H, state, fake, live, resume, harness } = project;
  assert.match(ok(await O('hello')).stdout, /^S2 runs hello\. See it with: [^\n]+\n$/);
  assert.match(ok(await O('other')).stdout, /\nwarning: S2 \(hello\) may change the same files: src\/\*\*, test\/\*\*\n$/);
  ok(await O('third'));
  refused(await O('fourth'), 'no-slot', /3 taken of 3, by S2 \(hello\), S3 \(other\), S4 \(third\)/);
  slots(state, 1);
  refused(await O('fourth'), 'no-slot');
  assert.deepEqual(await live(), ['S2', 'S3', 'S4']);
  assert.deepEqual(fake.groups(), ['S1-1', 'S2-1', 'S3-1', 'S4-1'], 'none is stopped');
  // Dead, it keeps its slot, and its resume needs no free one.
  await harness('S3').die();
  await until('its end', async () => JSON.parse(ok(await H('status', '--json')).stdout).sessions[2].observed === 'interrupted');
  refused(await O('fourth'), 'no-slot', /S3 \(other\)/);
  ok(await resume('S3'));
  slots(state, 2);
  ok(await H('abandon', 'S2'));
  refused(await O('fourth'), 'no-slot', /2 taken of 2/);
  ok(await H('abandon', 'S3'));
  ok(await O('fourth'));
  // A setting half written refuses the orchestrator, by the name of the file; a go is still judged.
  setting(state, '{"slots":');
  refused(await O('fifth'), 'bad-config', /config\.json/);
  await project.go('hello.md');
  assert.match(ok(await H('launch', 'fifth')).stdout, /^S\d+ runs fifth[^]*\nwarning: [^\n]*config\.json/);
  slots(state, 1);
  assert.match(ok(await H('launch', 'hello')).stdout, /\nwarning: no slot is free, 3 taken of 1, by S4 \(third\), S5/);
});

test('a reported run keeps its slot until it is closed, and a dead launcher gives it back', async (t) => {
  const project = await authorized(t, ['hello', 'other', 'third']);
  const { O, H, state } = project;
  slots(state, 1);
  ok(await O('hello'));
  await project.finish('S2');
  refused(await O('other'), 'no-slot', /S2 \(hello\)/);
  ok(await H('close', 'S2'));
  assert.equal((await H('launch', 'other', { POINT: 'stop:SIGKILL' })).signal, 'SIGKILL');
  ok(await O('third'));
});

test('a plan waits until each plan that it requires is done, for the human too', async (t) => {
  const after = planText('after', { requires: 'hello, never' });
  const project = await startProject(t, { 'p.md': planText(), 'after.md': after, 'next.md': planText('next', { requires: 'hello' }) });
  const { H } = project;
  for (const file of ['after.md', 'next.md']) await project.go(file);
  await project.launch();
  refused(await H('launch', 'next'), 'prerequisite', /: not done yet: hello$/m);
  refused(await H('launch', 'after'), 'prerequisite', /hello, never/);
  await project.finish();
  ok(await H('launch', 'next'));
  refused(await H('launch', 'after'), 'prerequisite', /: not done yet: never$/m);
});

// ---- The wake-up ----

// Plans `queued` in the registry, a run `r` that is live, one slot, and the orchestrator S1. A delay is none: T is asked to look.
function queueing(t, names = ['a', 'b'], files = {}) {
  const all = Object.fromEntries(['r', ...names].map((name) => [`${name}.md`, planText(name)]));
  const made = seeded(t, { ...all, ...files });
  const { registry, fixture, add, runs, plan, state } = made;
  fixture("UPDATE session SET state = 'active', attempt = 1 WHERE address = 'S1'");
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  let last = 1;
  // The reservation of a run of `name`; `started`: its harness has reported.
  function launch(name, started = true) {
    const address = `S${++last}`;
    runs(name, address);
    fixture('UPDATE run SET version = ? WHERE session = ?', VERSION, address);
    fixture("UPDATE plan SET state = 'running' WHERE name = ?", name);
    if (started) fixture("UPDATE session SET state = 'active' WHERE address = ?", address);
    return address;
  }
  add('r');
  launch('r');
  slots(state, 1);
  names.forEach((name) => add(name));
  const end = (address, state_ = 'done') => {
    const { id } = registry.get('SELECT plan AS id FROM run WHERE session = ?', address);
    fixture('UPDATE plan SET state = ? WHERE id = ?', state_, id);
    fixture("UPDATE session SET state = 'closed' WHERE address = ?", address);
  };
  const look = (after = 0) => evaluate(registry, Date.now() + after);
  const all_ = () => registry.all("SELECT * FROM notice WHERE kind = 'slot-free' ORDER BY id");
  const open = () => all_().filter((one) => !one.handled);
  // The only open notice, as the ids of its object and the lines of its plans.
  function told() {
    look();
    const [one, ...others] = open();
    assert.deepEqual(others, [], 'never two open');
    if (!one) return null;
    const lines = one.text.split('\n').slice(1, -1).map((line) => line.replace(/ \(\/[^)]*\)/, ''));
    return { id: one.id, object: one.object, lines, next: one.text.split('\n').at(-1), at: one.at };
  }
  const events = () => registry.get('SELECT count(*) AS n FROM event').n;
  const ack = () => fixture("UPDATE notice SET handled = 1 WHERE kind = 'slot-free'");
  const id = (name) => plan(name).id;
  return { ...made, launch, end, look, told, notices: all_, events, ack, id, free: () => end('S2') };
}

test('a freed slot names the plans that can start, in order, once, and again only the day they can again', (t) => {
  const made = queueing(t);
  const { told, events, id, fixture, end, launch, ack, notices } = made;
  assert.equal(told(), null, 'no slot is free');
  made.free();
  const first = told();
  assert.deepEqual(first.lines, ['plan a can start', 'plan b can start']);
  assert.equal(first.object, `${id('a')} ${id('b')}`);
  assert.equal(first.next, 'Next: jorch launch a, then jorch launch b, until no-slot');
  const seen = events();
  assert.deepEqual(told(), first);
  assert.equal(events(), seen, 'the same state writes nothing');
  // A go withdrawn: gone from the object and from the text, and `at` does not move.
  fixture("UPDATE plan SET state = 'no go' WHERE name = 'b'");
  assert.deepEqual(told(), { ...first, object: `${id('a')}`, lines: ['plan a can start'], next: 'Next: jorch launch a' });
  fixture("UPDATE plan SET state = 'queued' WHERE name = 'b'");
  const back = told();
  assert.deepEqual([back.lines, back.id > first.id], [first.lines, true]);
  // Acknowledged: nothing more, however long.
  ack();
  made.look(60 * 60_000);
  assert.equal(told(), null);
  // A start under way keeps its plan; one that fails names again who had left, not the plan that failed.
  const failing = launch('a', false);
  assert.equal(told(), null);
  assert.equal(notices().at(-1).object, `${id('a')}`);
  end(failing, 'queued');
  assert.deepEqual(told().lines, first.lines);
  ack();
  // Launched for good: the plan leaves, and T closes what has nothing left to say.
  fixture('UPDATE notice SET handled = 0 WHERE id = ?', notices().at(-1).id);
  launch('a');
  assert.equal(told(), null);
  assert.equal(notices().at(-1).object, '');
});

test('a plan that an instruction holds waits with its own code, is named to nobody, and again once the instruction ends', (t) => {
  const made = queueing(t);
  const { registry, state, told, plan, fixture, free, ack } = made;
  free();
  ack();
  fixture("UPDATE notice SET handled = 1");
  const restrict = (name, ends) => {
    fixture(`INSERT INTO gate (session, type, target, question, options, state) VALUES ('S1', 'instruction', ?, '', '[]',
      'decided')`, name);
    fixture(`INSERT INTO instruction (words, scope, targets, blocks, ends, gate, session) VALUES ('not ${name}', 'plans', ?,
      'launch', ?, (SELECT max(id) FROM gate), 'S1')`, JSON.stringify([plan(name).id]), ends);
  };
  restrict('a', Date.now() + 60_000);
  assert.deepEqual(waits(registry, plan('a'), state), { code: 'instructed',
    reason: 'instruction I1 blocks every start and resume of a session: "not a"' });
  assert.equal(waits(registry, plan('a'), state, false), null, 'the launch itself, which write judges');
  assert.equal(waits(registry, plan('b'), state), null);
  // A new notice, for another reason: it names neither the plan as able to start, nor as waiting for the human. Its go, however
  // old, is not late: nothing can be done with it.
  fixture('DELETE FROM notice');
  assert.deepEqual(told().lines, ['plan b can start']);
  fixture(`INSERT INTO gate (session, type, plan, target, question, options, state, decision) VALUES ('S1', 'go', ?, 'a', '', '[]',
    'decided', 'go')`, plan('a').id);
  fixture(`INSERT INTO notice (recipient, kind, object, text, since, at) SELECT 'S0', 'gate-decided', 'G' || max(id), 'go', 1, 1
    FROM gate`);
  made.look(60 * 60_000);
  assert.deepEqual(made.registry.all("SELECT * FROM notice WHERE kind = 'late' AND text LIKE '%gate-decided%'"), []);
  fixture("UPDATE instruction SET state = 'lifted'");
  assert.deepEqual(told().lines, ['plan a can start', 'plan b can start']);
});

test('an instruction on the repository of the orchestrator alone holds no plan of another one', (t) => {
  const { registry, state, plan, fixture, repo } = queueing(t);
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/main', 'dev', 'main')");
  fixture("UPDATE session SET repo = '/main' WHERE address = 'S1'");
  fixture("INSERT INTO gate (session, type, target, question, options, state) VALUES ('S1', 'instruction', '', '', '[]', 'decided')");
  fixture(`INSERT INTO instruction (words, scope, targets, blocks, gate, session) VALUES ('not here', 'repo', '["/main"]', 'launch',
    (SELECT max(id) FROM gate), 'S1')`);
  assert.equal(waits(registry, plan('a'), state).code, 'no-slot');
  fixture("UPDATE instruction SET targets = json_array(?)", repo);
  assert.equal(waits(registry, plan('a'), state).code, 'instructed');
});

test('a start made by the human that fails: the open notice still names the plan, renewed meanwhile or not', (t) => {
  for (const renewed of [false, true]) {
    const { state, told, launch, end, commit, free } = queueing(t);
    free();
    slots(state, renewed ? 2 : 1);
    const first = told();
    const run = launch('b', false);
    if (renewed) commit({ 'a.md': planText('a', { more: 'changed' }) });
    assert.equal(told().lines.at(-1), 'plan b can start');
    assert.equal(told().id > first.id, renewed);
    end(run, 'queued');
    assert.equal(told().lines.at(-1), 'plan b can start');
  }
});

test('a start acknowledged before another plan is named adds no line to the notice of that one', (t) => {
  const { state, told, launch, ack, free, add } = queueing(t, ['a'], { 'b.md': planText('b') });
  free();
  slots(state, 2);
  told();
  launch('a', false);
  ack();
  add('b');
  const named = told();
  assert.deepEqual([named.lines, named.next], [['plan b can start'], 'Next: jorch launch b']);
  assert.deepEqual(told(), named);
});

test('five failed starts of a plan already named give no other notice', (t) => {
  const made = queueing(t, ['a']);
  made.free();
  assert.ok(made.told());
  made.ack();
  for (let time = 0; time < 5; time++) {
    const address = made.launch('a', false);
    made.look();
    made.end(address, 'queued');
    made.look();
  }
  assert.equal(made.notices().length, 1);
});

test('two runs closed in a row: one open notice with both plans; a number raised adds nothing that was named', (t) => {
  const made = queueing(t, ['a', 'b', 'c']);
  const { state, told, launch, end } = made;
  slots(state, 2);
  const second = launch('c');
  assert.equal(told(), null);
  made.free();
  const first = told();
  assert.deepEqual(first.lines, ['plan a can start', 'plan b can start']);
  end(second);
  assert.deepEqual(told(), first, 'the second closure adds no plan: `at` does not move');
  slots(state, 3);
  assert.deepEqual(told(), first);
});

test('while the slots are full, a plan not held for the human is not read; a number raised then names it', (t) => {
  const made = queueing(t, ['a']);
  const { commit, told, state } = made;
  commit({ 'a.md': planText('a', { more: 'changed' }) });
  assert.equal(told(), null, 'not even a changed plan');
  slots(state, 3);
  assert.match(told().lines[0], /^plan a waits for the human: a\.md is no longer on dev/);
});

test('a plan that waits for the human is named once by reason, even alone, and those behind it start', (t) => {
  const files = { 'a.md': planText('a', { requires: 'b' }) };
  const made = queueing(t, ['a', 'b', 'c'], files);
  made.fixture("UPDATE plan SET state = 'no go' WHERE name = 'c'");
  const { told, ack, fixture, commit, launch, end, id, git, notices } = made;
  slots(made.state, 2);
  assert.deepEqual(told().lines, ['plan b can start'], 'a prerequisite on its way says nothing');
  ack();
  fixture("UPDATE plan SET state = 'abandoned' WHERE name = 'b'");
  const lost = told();
  assert.deepEqual([lost.lines, lost.object], [['plan a waits for the human: abandoned: b'], `${id('a')}:prerequisite`]);
  assert.match(lost.next, /^Next: tell the human what waits for them; .*jorch gate ask go <plan file> --announce$/);
  ack();
  // Another reason of the same plan is told too.
  commit({ 'a.md': planText('a') });
  assert.match(told().lines[0], /^plan a waits for the human: a\.md is no longer on dev/);
  ack();
  // The slots fill and one is freed: not again.
  const other = launch('c');
  assert.equal(told(), null);
  assert.equal(notices().at(-1).object, `${id('a')}:revision-changed`);
  end(other);
  assert.equal(told(), null);
  // Authorized again, it can start: named.
  fixture("UPDATE plan SET revision = ? WHERE name = 'a'", git('rev-parse', 'dev:a.md'));
  assert.deepEqual(told().lines, ['plan a can start']);
});

test('a new go given while the slots are full ends the wait of a plan, and closes its notice; a new need is named again', (t) => {
  const made = queueing(t);
  const { state, told, launch, end, commit, fixture, git, events, notices } = made;
  slots(state, 2);
  told();
  commit({ 'a.md': planText('a', { more: 'changed' }) });
  assert.match(told().lines[0], /^plan a waits for the human: a\.md is no longer on dev/);
  const other = launch('b', false); // its start is under way
  assert.equal(told().lines.length, 2);
  fixture("UPDATE plan SET revision = ? WHERE name = 'a'", git('rev-parse', 'dev:a.md'));
  assert.deepEqual(told().lines, ['plan b can start']);
  fixture("UPDATE session SET state = 'active' WHERE address = ?", other);
  assert.equal(told(), null);
  assert.equal(notices().at(-1).object, '');
  const seen = events();
  assert.equal(told(), null);
  assert.equal(events(), seen, 'the same state writes nothing');
  commit({ 'a.md': planText('a', { more: 'changed again' }) });
  assert.equal(told(), null, 'a new need waits for a free slot');
  end(other, 'abandoned');
  assert.match(told().lines[0], /^plan a waits for the human: a\.md is no longer on dev/);
});

test('a setting repaired while the slots are full ends the wait; broken again, it is told again', (t) => {
  const made = queueing(t, ['a']);
  const { state, told } = made;
  setting(state, '{');
  const first = told();
  assert.equal(first.object, `${made.id('a')}:bad-config`);
  slots(state, 1);
  assert.equal(told(), null);
  setting(state, '{');
  assert.ok(told().id > first.id);
});

test('another reason of a plan held for the human is told at once, the slots full too', (t) => {
  const made = queueing(t, ['a', 'b', 'z'], { 'a.md': planText('a', { requires: 'z' }) });
  const { told, commit, events, launch, state } = made;
  made.fixture("UPDATE plan SET state = 'abandoned' WHERE name = 'z'");
  slots(state, 2);
  assert.deepEqual(told().lines, ['plan a waits for the human: abandoned: z', 'plan b can start']);
  launch('b');
  const first = told();
  assert.deepEqual(first.lines, ['plan a waits for the human: abandoned: z']);
  commit({ 'a.md': planText('a') });
  const next = told();
  assert.match(next.lines[0], /^plan a waits for the human: a\.md is no longer on dev/);
  assert.ok(next.id > first.id);
  const seen = events();
  assert.deepEqual(told(), next);
  assert.equal(events(), seen);
});

test('what cannot be read is named once: a setting, a lost text, a repository that is gone; a wait lives on', async (t) => {
  const made = queueing(t, ['a', 'b']);
  const { state, told, ack, fixture, events, jorch } = made;
  made.free();
  told();
  ack();
  setting(state, '{"slots":');
  const unread = told();
  assert.deepEqual(unread.lines.map((line) => /^plan \w waits for the human: \S+config\.json cannot be read/.test(line)), [true, true]);
  assert.deepEqual(told(), unread, 'once');
  slots(state, 1);
  assert.deepEqual(told().lines, ['plan a can start', 'plan b can start']);
  ack();
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/nowhere', 'dev', 'nowhere')");
  fixture("UPDATE plan SET repo = '/nowhere' WHERE name = 'a'");
  fixture("UPDATE plan SET path = 'none.md', revision = NULL WHERE name = 'b'"); // git has no text of it
  const lost = told();
  assert.match(lost.lines.join('\n'), new RegExp('^plan nowhere:a waits for the human: nowhere is no longer in /nowhere: '
    + 'jorch repo move nowhere <its new path>\\nplan repo:b waits for the human: cannot read the plan'));
  ack();
  setting(state, '{"slots":');
  assert.equal(told(), null, 'neither plan has passed to another reason');
  const seen = events();
  assert.equal(told(), null);
  assert.equal(events(), seen);
  // The armed wait of the orchestrator lives, then tells a dead run of another plan.
  const env = { ...APPROVED, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const waiting = jorch(['wait', '--hook', '86400'], { env });
  t.after(() => waiting.child.kill('SIGKILL'));
  assert.equal(await Promise.race([waiting, pause(2500, 'silent')]), 'silent');
  const other = makeRepo(t, { 'x.md': planText('x') });
  const revision = other.git('rev-parse', 'dev:x.md');
  const dead = 'S3';
  // In one transaction: the wait would tell what it sees of a plan that is still queued.
  seed(made.registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'other')", other.repo);
    const sql = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'x', 'x.md', ?, 'running')";
    const { lastInsertRowid: plan } = tx.run(sql, other.repo, revision);
    tx.run("INSERT INTO session (address, name, repo, type, state) VALUES (?, 'P', ?, 'run', 'active')", dead, other.repo);
    tx.run('INSERT INTO run (plan, session, revision, version) VALUES (?, ?, ?, ?)', plan, dead, revision, VERSION);
  });
  const woken = await ends(waiting);
  assert.match(woken.stderr, new RegExp(`interrupted ${dead} \\(other\\)\\n`));
  const status = ok(await jorch(['status'], { env }));
  assert.match(status.stdout, /^waits for you, config\.json: \S+config\.json cannot be read/);
  assert.match(status.stdout, /\nslots: 1 of unknown, held by /);
});

test('the same name in two repositories: each one is named', (t) => {
  const made = queueing(t, ['a']);
  const other = makeRepo(t, { 'a.md': planText('a') });
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'other')", other.repo);
  made.fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'a', 'a.md', ?, 'queued')", other.repo,
    other.git('rev-parse', 'dev:a.md'));
  made.free();
  made.look();
  const [{ text }] = made.notices();
  for (const [name, path] of [['repo:a', made.repo], ['other:a', other.repo]]) {
    assert.ok(text.includes(`plan ${name} (${path}) can start`), text);
  }
  assert.ok(text.endsWith('\nNext: jorch launch repo:a, then jorch launch other:a, until no-slot'), text);
});

test('one look at the queue reads each repository once, however many plans it has there', async (t) => {
  // How many times a status reads the `jorch.json` of the trunk, with these plans in the queue.
  const reads = async (names) => {
    const { root, jorch, free } = queueing(t, names);
    free();
    ok(await jorch(['status'], { env: APPROVED })); // it writes what is new; the next one only looks
    const [bin, log] = [join(root, 'bin'), join(root, 'git.log')];
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o700 });
    const { stdout } = ok(await jorch(['status'], { env: { ...APPROVED, PATH: `${bin}:${process.env.PATH}` } }));
    assert.equal(stdout.match(/^plan . has its go and waits: jorch launch .$/gm).length, names.length);
    return readFileSync(log, 'utf8').split('\n').filter((line) => line.endsWith(':jorch.json')).length;
  };
  const one = await reads(['a']);
  assert.ok(one > 0);
  assert.equal(await reads(['a', 'b', 'c', 'd', 'e']), one);
});

test('an abandoned prerequisite is named with its repository', (t) => {
  const { fixture, told, free } = queueing(t, ['a', 'b'], { 'a.md': planText('a', { requires: 'b' }) });
  fixture("INSERT INTO repo (path, trunk, label) VALUES ('/other', 'dev', 'other')");
  fixture("UPDATE plan SET state = 'abandoned' WHERE name = 'b'");
  free();
  assert.deepEqual(told().lines, ['plan repo:a waits for the human: abandoned: repo:b']);
});

// An abandon withdraws the go at once, and frees the slot only once the processes are gone: it is held between the two, or the wait
// would be given one of them or both. The harness arms another wait when the turn that the first one has woken is over.
test('a run abandoned from a terminal while the orchestrator is idle: a wait ends with the lost go, the next one with `slot-free`', async (t) => {
  const project = await authorized(t, ['hello', 'other']);
  const { O, H, state, as, rows } = project;
  slots(state, 1);
  ok(await O('hello'));
  await project.go('third.md');
  const goes = async () => (await rows('notice')).filter((row) => row.kind === 'gate-decided').map((row) => row.text.split('\n')[1]);
  const full = 'Next: nothing to launch yet: no slot is free, 1 taken of 1, by S2 (hello). '
    + 'jorch tells when that changes';
  // The go given while a slot was free says what is true now, and the one given since says it at once.
  assert.deepEqual((await goes()).slice(1), ['Next: nothing to launch yet: no slot is free. jorch tells when that changes', full]);
  const open = (await rows('notice')).filter((row) => row.kind === 'gate-decided' && !row.handled);
  assert.deepEqual(open, [], 'the first is closed by its launch, the two others ask for nothing');
  const main = as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  ok(await main('status'));
  const idle = async () => {
    const waiting = main('wait', '--hook', '86400');
    assert.equal(await Promise.race([waiting, pause(2500, 'silent')]), 'silent');
    return { waiting };
  };
  const { waiting: first } = await idle();
  const leaving = H('abandon', 'S2', { POINT: 'stopped:SIGSTOP' });
  await stoppedAt(leaving);
  assert.match((await first).stderr, /^notice \d+: go-withdrawn hello [^\n]+\nS2, which runs plan hello, is abandoned\n/);
  const { waiting: second } = await idle();
  leaving.child.kill('SIGCONT');
  ok(await leaving);
  const { stderr } = await second;
  assert.match(stderr, /slot-free [^\n]+\nthe queue, in order:\nplan other [^\n]+ can start\nplan third [^\n]+ can start\n/);
});

test('a go that can start is its own notice; left without a launch once acknowledged, it is named once', async (t) => {
  const project = await authorized(t, ['hello']);
  const { rows, as } = project;
  const told = async () => (await rows('notice')).filter((row) => row.kind === 'slot-free');
  const main = as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  ok(await main('status'));
  assert.deepEqual(await told(), []);
  const [go] = (await rows('notice')).filter((row) => row.kind === 'gate-decided');
  assert.match(go.text, /\nNext: run jorch launch hello$/);
  ok(await main('ack', String(go.id)));
  ok(await main('status'));
  assert.equal((await told()).length, 1);
  // A go is judged whatever the setting, and says that it cannot be read.
  setting(project.state, '{');
  await project.go('other.md');
  const judged = (await rows('notice')).filter((row) => row.kind === 'gate-decided').at(-1);
  assert.match(judged.text, /\nNext: tell the human what waits for them: \S+config\.json cannot be read: [^\n]+$/);
  assert.equal(judged.handled, 0);
});

// ---- A repository that is not ready ----

const NOT_READY = [
  ['it is not approved in the harness', 'not-trusted', /: run claude once in \S+ and accept its trust question$/m,
    ({ fake }, { repo }) => fake.set({ untrusted: [repo] }), ({ fake }) => fake.set({})],
  ['its jorch.json is missing', 'no-project-file', /: cannot read jorch\.json of web: /,
    (_, web) => web.commit({ 'jorch.json': null }), (_, web) => web.commit({ 'jorch.json': JSON.stringify(PROJECT) })],
  ['its jorch.json is wrong', 'bad-project-file', /: jorch\.json of web: prepare must be a list of non-empty strings$/m,
    (_, web) => web.commit({ 'jorch.json': '{"prepare": 1}' }), (_, web) => web.commit({ 'jorch.json': JSON.stringify(PROJECT) })],
  ['its trunk is gone', 'no-trunk', /: there is no branch dev in \S+$/m,
    (_, { git }) => git('branch', '-m', 'dev', 'other'), (_, { git }) => git('branch', '-m', 'other', 'dev')],
  ['its folder is gone', 'moved', /: web is no longer in \S+: jorch repo move web <its new path>$/m,
    ({ root }, web) => web.moveTo(join(root, 'elsewhere')), (_, web) => web.moveTo(web.repo)],
];
for (const [what, code, words, spoil, repair] of NOT_READY) {
  test(`the plans of a repository wait when ${what}: told once, without a slot or an attempt; those of the other one start`, async (t) => {
    const project = await startProject(t);
    const { H, O, rows, state, session } = project;
    const web = await addWeb(t, project, { 'p.md': planText(), 'q.md': planText('q') });
    for (const file of ['web:p.md', 'web:q.md', 'repo:p.md']) await project.go(file);
    // The queue follows the time of each go, and WSL2 sometimes sets the clock back by a second, maybe between two of them.
    seed(project.registry(), (tx) => void tx.run('UPDATE gate SET decided_at = (SELECT min(decided_at) FROM gate) + id'));
    slots(state, 1);
    spoil(project, web);
    const queue = async () => (await rows('notice')).filter(({ kind }) => kind === 'slot-free');
    ok(await H('status'));
    const [first, ...others] = await queue();
    assert.deepEqual([others, first.text.match(/^plan \S+ .* waits for the human: /gm).map((line) => line.split(' ')[1])],
      [[], ['web:hello', 'web:q']]);
    ok(await O.jorch('ack', first.id.toString()));
    refused(await O.jorch('launch', 'web:hello'), code, words);
    refused(await H('launch', 'web:q'), code, words);
    assert.match(ok(await O.jorch('launch', 'repo:hello')).stdout, /^S2 runs repo:hello/, 'the slot is free');
    assert.deepEqual([(await queue()).length, await session('S3')], [1, undefined], 'nothing more is said, nothing was reserved');
    const attempts = async () => (await rows('plan')).map(({ repo, attempts: used }) => [repo === web.repo, used]);
    assert.deepEqual(await attempts(), [[true, 0], [true, 0], [false, 1]]);

    slots(state, 3);
    repair(project, web);
    ok(await H('status'));
    const last = (await queue()).at(-1);
    assert.match(last.text, /^plan web:hello \S+ can start\nplan web:q \S+ can start\n/m);
    assert.match(last.text, /\nNext: jorch launch web:hello, then jorch launch web:q, until no-slot$/);
    assert.match(ok(await O.jorch('launch', 'web:hello')).stdout, /^S3 runs web:hello/);
  });
}

test('the notice of a go given when there was one repository still says what its plan waits for once there are two', async (t) => {
  const project = await startProject(t);
  await project.go();
  const last = async () => (await project.rows('notice')).findLast(({ kind }) => kind === 'gate-decided').text.split('\n').at(-1);
  assert.equal(await last(), 'Next: run jorch launch hello');
  await addWeb(t, project);
  project.fake.set({ untrusted: [project.repo] });
  ok(await project.H('status'));
  assert.match(await last(), /^Next: tell the human what waits for them: repo is not approved in the harness: /);
});

test('the prerequisites of a plan are those of its own repository, named in full', async (t) => {
  const files = { 'p.md': planText(), 'next.md': planText('next', { requires: 'hello' }) };
  const project = await startProject(t, files);
  await addWeb(t, project, files);
  for (const file of ['repo:p.md', 'web:next.md']) await project.go(file);
  ok(await project.O.jorch('launch', 'repo:hello'));
  await project.finish();
  refused(await project.O.jorch('launch', 'web:next'), 'prerequisite', /: not done yet: web:hello$/m);
});
