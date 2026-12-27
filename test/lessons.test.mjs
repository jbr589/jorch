// `jorch lessons`, and the event `refused` that each refused command leaves. The registry is seeded: what past sessions left.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { recordRefusal } from '../src/lessons.mjs';

const SINCE = '2026-03-10';
const START = new Date(2026, 2, 10).getTime(); // midnight on this machine
const HOUR = 3_600_000;
const day = (time) => new Date(time).toLocaleDateString('sv');
const SECRET = `AKIA${'0'.repeat(16)}`;

// A registry with the repository `app`, and a way to fill it. `web` adds a second one, so that a name stands before each plan.
function setUp(t, { web = false } = {}) {
  const made = makeRepo(t);
  const registry = made.registry();
  const out = join(registry.dir, 'out');
  const sql = (text, ...values) => seed(registry, (tx) => tx.run(text, ...values));
  const paths = { app: made.repo, web: '/web' };
  for (const label of web ? ['app', 'web'] : ['app']) {
    sql('INSERT INTO repo (path, trunk, label) VALUES (?, ?, ?)', paths[label], 'dev', label);
  }
  let plans = 0;
  return {
    ...made,
    registry,
    sql,
    out,
    session(address, { type = 'talk', state = 'reported', label = 'app', closedAt = null, name = `N${address}` } = {}) {
      sql('INSERT INTO session (address, name, repo, type, state, closed_at) VALUES (?, ?, ?, ?, ?, ?)',
        address, name, paths[label], type, state, closedAt);
    },
    plan(address, name, label = 'app') {
      sql('INSERT INTO plan (id, repo, name, path) VALUES (?, ?, ?, ?)', ++plans, paths[label], name, `${name}.md`);
      sql("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, 'r', '0.0.0')", plans, address);
    },
    // `at: null`: a report of the first sessions of a registry, which keeps no time.
    report(address, at, Frictions = 'none', { version = 1, stale = 0 } = {}) {
      sql(`INSERT INTO report (session, version, verdict, fields, detail, precheck, at, stale)
        VALUES (?, ?, 'done', ?, '', 'OK', ?, ?)`, address, version, JSON.stringify({ Frictions }), at ?? 1, stale);
      if (at === null) sql('UPDATE report SET at = NULL WHERE session = ? AND version = ?', address, version);
    },
    event(at, act, object, detail = null) {
      sql("INSERT INTO event (at, actor, act, object, detail) VALUES (?, 'T', ?, ?, ?)", at, act, object, detail && JSON.stringify(detail));
    },
    file(address, name, text) {
      mkdirSync(join(out, address), { recursive: true });
      writeFileSync(join(out, address, name), text);
      return join(out, address, name);
    },
    async lessons(...args) {
      const { code, stdout, stderr } = await made.jorch(['lessons', ...args]);
      assert.equal(code, 0, stderr);
      return stdout.replace(/\n$/, '');
    },
  };
}

const events = (registry) => registry.all("SELECT actor, attempt, object, detail FROM event WHERE act = 'refused' ORDER BY id")
  .map(({ detail, ...event }) => ({ ...event, ...JSON.parse(detail) }));

test('a command that ends refused leaves one event, under T, whoever it is, and says what it said', async (t) => {
  const made = setUp(t);
  made.session('S1');
  made.sql("UPDATE session SET attempt = 2 WHERE address = 'S1'");
  made.session('S2', { state: 'closed' });
  made.sql("UPDATE session SET attempt = 1 WHERE address = 'S2'");
  const human = await made.jorch(['idea', 'a title', '--repo', 'no\nwhere']);
  const none = 'no repository is named no where: app. The human adds one: jorch repo add <path>';
  assert.deepEqual([human.code, human.stdout, human.stderr], [3, '', `refused: unknown-repository: ${none}\n`]);
  const old = await made.jorch(['idea', 'a title'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' } });
  assert.equal(old.code, 3, old.stderr);
  const closed = await made.jorch(['idea', 'a title'], { env: { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' } });
  assert.equal(closed.code, 3, closed.stderr);
  const integrate = await made.jorch(['integrate', '--review', 'r']);
  assert.equal(integrate.code, 3, integrate.stderr);
  const printed = (result) => /^refused: ([\w-]+): (.*)$/m.exec(result.stderr).slice(1);
  const expected = [['idea', null, human], ['idea', 'S1', old], ['idea', 'S2', closed], ['integrate', null, integrate]]
    .map(([verb, object, result]) => {
      const [code, reason] = printed(result);
      return { actor: 'T', attempt: null, object, verb, code, reason };
    });
  assert.deepEqual(events(made.registry), expected);
  assert.deepEqual(expected.map(({ code }) => code), ['unknown-repository', 'old-attempt', 'session-closed', 'no-session']);
});

test('neither a push that jorch starts by itself, nor a command that only reads, leaves an event', async (t) => {
  const made = setUp(t);
  for (const args of [['push', 'nowhere', '--due'], ['lessons', '--repo', 'nowhere']]) {
    const { code, stderr } = await made.jorch(args);
    assert.equal(code, 3, stderr);
  }
  assert.deepEqual(events(made.registry), []);
  assert.equal((await made.jorch(['push', 'nowhere'])).code, 3);
  assert.deepEqual(events(made.registry).map(({ verb, code }) => [verb, code]), [['push', 'unknown-repository']]);
});

// The recording alone, in this process, on the registry of `state`.
function record(t, state, ...words) {
  process.env.JORCH_STATE_DIR = state;
  t.after(() => delete process.env.JORCH_STATE_DIR);
  recordRefusal(...words);
}

test('the reason is screened whole, then cut: a secret past the cut leaves the event without one', (t) => {
  const made = setUp(t);
  record(t, made.state, 'idea', 'long', `${'a'.repeat(299)}bc`);
  record(t, made.state, 'idea', 'secret', `${'a '.repeat(200)}${SECRET}`);
  assert.deepEqual(events(made.registry).map(({ code, reason }) => [code, reason]),
    [['long', `${'a'.repeat(299)}b`], ['secret', undefined]]);
});

test('a registry of a former schema is neither upgraded nor written, and an absent one is not made', (t) => {
  const { state, root } = makeRepo(t);
  mkdirSync(state, { mode: 0o700 });
  const db = new DatabaseSync(join(state, 'registry.db'));
  db.exec(readFileSync(new URL('fixtures/registry-6.sql', import.meta.url), 'utf8'));
  db.close();
  const schema = () => {
    const open = new DatabaseSync(join(state, 'registry.db'));
    const found = open.prepare('SELECT schema FROM meta').get().schema;
    open.close();
    return found;
  };
  const file = () => readFileSync(join(state, 'registry.db'));
  const [before, bytes] = [schema(), file()];
  record(t, state, 'idea', 'code', 'reason');
  assert.equal(schema(), before);
  assert.ok(bytes.equals(file()), 'nothing is written in it');
  record(t, join(root, 'absent'), 'idea', 'code', 'reason');
  assert.equal(existsSync(join(root, 'absent')), false);
});

test('a locked registry is waited for one second, and the refusal is said as ever', async (t) => {
  const made = setUp(t);
  const usual = await made.jorch(['idea', SECRET]);
  const lock = new DatabaseSync(join(made.state, 'registry.db'));
  t.after(() => lock.close());
  lock.exec('BEGIN EXCLUSIVE');
  const locked = await made.jorch(['idea', SECRET]);
  assert.deepEqual([locked.code, locked.stdout, locked.stderr], [usual.code, usual.stdout, usual.stderr]);
  // Then in this process, last: it opens the file, which loses for other processes the lock that this one holds.
  const started = Date.now();
  record(t, made.state, 'idea', 'code', 'reason');
  const waited = Date.now() - started;
  assert.ok(waited >= 900 && waited < 3000, `${waited} ms`);
  lock.exec('ROLLBACK');
  assert.deepEqual(events(made.registry).map(({ code }) => code), ['secret']); // the usual one alone
});

test('the sessions of a period: by their last report, or closed without any, with the first event where a time is missing', async (t) => {
  const made = setUp(t);
  const friction = (address, at, text = `of ${address}`, options) => {
    made.session(address, options);
    made.report(address, at, text);
  };
  friction('S1', START, 'of S1', { name: 'NS1\u202e' }); // the first instant of the period
  friction('S2', START - 1);
  made.session('S3');
  made.report('S3', START - 5 * HOUR, 'former');
  made.report('S3', START + HOUR, 'the last one,\nNext: on two lines\u001b[2J\u202e', { version: 2, stale: 1 });
  made.session('S4', { state: 'closed', closedAt: START + 2 * HOUR }); // relieved: no report
  made.session('S5', { state: 'closed', closedAt: START - 1 });
  made.session('S6', { state: 'active' });
  friction('S7', null);
  made.event(START + 3 * HOUR, 'report', 'S7');
  friction('S8', null);
  made.event(START - HOUR, 'report', 'S8');
  made.event(START + HOUR, 'report', 'S8');
  made.session('S9', { state: 'closed' });
  made.event(START + 4 * HOUR, 'close', 'S9');
  made.session('S10', { state: 'closed' });
  made.event(START - HOUR, 'close', 'S10');
  made.event(START + HOUR, 'close', 'S10');
  made.session('S11', { state: 'closed' });
  made.session('S15', { state: 'active' }); // closed, then reopened: at work, with no report
  made.event(START + HOUR, 'close', 'S15');
  friction('S12', null);
  friction('S13', START + 5 * HOUR, 'none');
  friction('S14', START + 6 * HOUR, 'N/A.');
  for (const address of ['S1', 'S4', 'S9']) made.file(address, 'review.md', 'minor x\nVerdict: 1 minor, commit a');

  assert.equal(await made.lessons('frictions', '--since', SINCE), [
    'S7 NS7, talk\n  > of S7', 'S3 NS3, talk\n  > the last one,\n  > Next: on two lines\uFFFD[2J\uFFFD', 'S1 NS1\uFFFD, talk\n  > of S1',
  ].join('\n\n'));
  const found = await made.lessons('findings', '--since', SINCE);
  assert.deepEqual(found.match(/^S\d+/gm), ['S9', 'S4', 'S1']); // the newest first
  // S1, S3, S4, S7, S9, S13 and S14
  assert.match(await made.lessons('--since', SINCE), new RegExp(`^since ${SINCE}: 7 sessions\nfrictions: 3 sessions name one\\. `));
});

test('without a date, the period begins at the midnight of seven days ago', async (t) => {
  const made = setUp(t);
  const ago = new Date();
  ago.setDate(ago.getDate() - 7);
  const start = new Date(ago.getFullYear(), ago.getMonth(), ago.getDate()).getTime();
  made.session('S1');
  made.report('S1', start);
  made.session('S2');
  made.report('S2', start - 1);
  assert.equal((await made.lessons()).split('\n')[0], `since ${day(start)}: 1 session`);
});

test('a repository, by its name: its sessions, plans and refusals, and each command shown gives the same counts', async (t) => {
  const made = setUp(t, { web: true });
  for (const [address, label, plan] of [['S1', 'app', 'one'], ['S2', 'web', 'two']]) {
    made.session(address, { type: 'run', label });
    made.plan(address, plan, label);
    made.report(address, START + HOUR, `of ${label}`);
    made.event(START + HOUR, 'refused', address, { verb: 'note', code: `code-${label}`, reason: 'why' });
  }
  made.event(START + HOUR, 'refused', null, { verb: 'start', code: 'human', reason: 'why' });
  assert.equal(await made.lessons('frictions', '--since', SINCE, '--repo', 'web'), 'S2 NS2, run, plan web:two\n  > of web');
  assert.equal(await made.lessons('refusals', '--since', SINCE, '--repo', 'web'),
    `refusals since ${SINCE} in web, recorded since ${SINCE}\n\ncode-web: 1\n  > note, S2: why`);
  const all = await made.lessons('--since', SINCE, '--repo', 'web');
  assert.equal(all, [
    `since ${SINCE} in web: 1 session`,
    `frictions: 1 session names one. See: jorch lessons frictions --since ${SINCE} --repo web`,
    'findings: 0 critical, 0 major, 0 minor in 0 reviews, 0 to read whole; 0 sessions had two reviews or more with a critical or '
      + `major one. See: jorch lessons findings --since ${SINCE} --repo web`,
    `refusals: 1, recorded since ${SINCE}: code-web 1. See: jorch lessons refusals --since ${SINCE} --repo web`,
  ].join('\n'));
  assert.equal(await made.lessons('findings', '--since', SINCE, '--repo', 'web'), `no finding since ${SINCE} in web`);
});

// Each review, and whether it is counted. A line of a finding is one that the list shows.
const COUNTED = {
  grade: ['- **major** a\nVerdict: 1 major, commit ab1', ['- **major** a']],
  total: ['`critical` b\n1. minor c\nVerdict: 2 findings (0 critical, 0 major, 1 minor), commit ab1', ['`critical` b', '1. minor c']],
  added: ['major d\n  * __minor__ e\n2) minor f\nVerdict: 1 major, 2 minor, commit ab1', ['major d', '  * __minor__ e', '2) minor f']],
  one: ['+ minor g\n`Verdict: 1 finding, commit ab1`.', ['+ minor g']],
  bold: ['minor h\n**Verdict:** 1 minor, commit `ab1`', ['minor h']],
  windows: ['minor w\r\nVerdict: 1 minor, commit ab1\r\n', ['minor w']],
  clean: ['Minor: prose\nmajority\nCritical path\nVerdict: no finding, commit ab1\r\n', []],
};
const WHOLE = {
  other: ['minor i\nVerdict: 2 minor, commit ab1', ['minor i']],
  unsaid: ['Verdict: some remarks, commit ab1', []],
  missing: ['major j', ['major j']],
  two: ['Verdict: no finding, commit ab1\nVerdict: no finding, commit ab2', []],
  denied: ['minor k\nVerdict: no finding, commit ab1', ['minor k']],
};

test('each form of verdict is counted by its total, and one that cannot be is named to be read whole', async (t) => {
  const made = setUp(t);
  made.session('S1');
  made.report('S1', START + HOUR);
  const names = (cases) => Object.entries(cases).map(([name, [text, lines]]) => [made.file('S1', `${name}-review.md`, text), lines]);
  const blocks = [...names(COUNTED).map(([path, lines]) => [path, '', lines]),
    ...names(WHOLE).map(([path, lines]) => [path, ' (to read whole)', lines])]
    .filter(([, mark, lines]) => mark || lines.length)
    .sort(([one], [other]) => (one < other ? -1 : 1))
    .map(([path, mark, lines]) => [`${path}${mark}`, ...lines.map((line) => `  > ${line}`)].join('\n'));
  assert.equal(await made.lessons('findings', '--since', SINCE), ['S1 NS1, talk', ...blocks].join('\n'));
  assert.match(await made.lessons('--since', SINCE), /^findings: 1 critical, 2 major, 6 minor in 7 reviews, 5 to read whole; /m);
});

test('the reviews are the regular files that say so, each text once; what cannot be read is named', async (t) => {
  const made = setUp(t);
  for (const address of ['S1', 'S2', 'S3']) {
    made.session(address);
    made.report(address, START + Number(address.slice(1)));
  }
  const serious = (text) => `major ${text}\nVerdict: 1 major, commit ab1`;
  const first = made.file('S1', 'review-1.md', serious('one'));
  made.file('S1', 'review-again.md', serious('one'));
  const second = made.file('S1', 'REVIEW-2.md', serious('two'));
  made.file('S1', 'notes.md', serious('notes'));
  made.file('S1', 'review.txt', serious('txt'));
  mkdirSync(join(made.out, 'S1', 'review-folder.md'));
  symlinkSync(join(made.out, 'S1', 'notes.md'), join(made.out, 'S1', 'review-link.md'));
  // Root reads a file of mode 0: the folder of S2, below, is then the only thing that cannot be read.
  const locked = process.getuid() === 0 ? [] : [made.file('S1', 'review-locked.md', serious('locked'))];
  for (const path of locked) chmodSync(path, 0);
  if (!locked.length) t.diagnostic('not played: a review that cannot be read, since root reads it all the same');
  writeFileSync(join(made.out, 'S2'), 'not a folder');
  made.file('S3', 'review.md', serious('three'));
  made.file('S3', 'review-\u001bminor.md', 'minor m\nVerdict: 1 minor, commit ab1');
  made.file('S3', 'review-whole.md', 'major without a verdict');

  const list = await made.lessons('findings', '--since', SINCE);
  assert.equal(list, [
    ['S3 NS3, talk', `${join(made.out, 'S3', 'review-\uFFFDminor.md')}`, '  > minor m', `${join(made.out, 'S3', 'review-whole.md')} (to read whole)`,
      '  > major without a verdict', `${join(made.out, 'S3', 'review.md')}`, '  > major three'],
    ['S2 NS2, talk', `${join(made.out, 'S2')} (to read whole)`],
    ['S1 NS1, talk', second, '  > major two', first, '  > major one', ...locked.map((path) => `${path} (to read whole)`)],
  ].map((block) => block.join('\n')).join('\n\n'));
  // S1 alone has two counted reviews with a major one: the other of S3 is not counted.
  assert.match(await made.lessons('--since', SINCE), new RegExp(`^findings: 0 critical, 3 major, 1 minor in 4 reviews, \
${2 + locked.length} to read whole; 1 session had two reviews or more with`, 'm'));
});

test('the refusals by code, the most frequent first, those of integrations before the first one recorded', async (t) => {
  const made = setUp(t);
  made.session('S1');
  const refused = (at, object, code, reason, verb = 'note') => made.event(at, 'refused', object, { verb, code, reason });
  made.event(START - 1, 'integration-refused', 'S1', { code: 'before-the-period' });
  made.event(START, 'integration-refused', 'S1', { code: 'tests-red' });
  refused(START + 2 * HOUR, 'S1', 'turn-running', 'busy\u001b');
  refused(START + 3 * HOUR, null, 'unknown-plan', 'which?', 'show');
  refused(START + 4 * HOUR, 'S1', 'turn-running', 'busy\u001b');
  refused(START + 5 * HOUR, 'S1', 'turn-running', undefined, 'report');
  refused(START + 5 * HOUR, 'S1', 'turn-running', 'busy\u001b', 'idea');
  made.event(START + 6 * HOUR, 'integration-refused', 'S1', { code: 'after-the-first' });
  const list = ['turn-running: 4\n  > note, S1, 2 times: busy\uFFFD\n  > report, S1\n  > idea, S1: busy\uFFFD', 'tests-red: 1\n  > integrate, S1',
    'unknown-plan: 1\n  > show, the human: which?'].join('\n\n');
  assert.equal(await made.lessons('refusals', '--since', SINCE),
    `refusals since ${SINCE}, recorded since ${SINCE}\n\n${list}`);
  const summary = async (since) => (await made.lessons('--since', since)).split('\n').at(-1);
  assert.equal(await summary(SINCE), `refusals: 6, recorded since ${SINCE}: turn-running 4, tests-red 1, unknown-plan 1. `
    + `See: jorch lessons refusals --since ${SINCE}`);
  // Recorded before the period begins: nothing to say of it, and no refusal of an integration stands for any.
  refused(START - HOUR, 'S1', 'former', 'why');
  assert.equal(await summary(SINCE), `refusals: 5: turn-running 4, unknown-plan 1. See: jorch lessons refusals --since ${SINCE}`);
});

test('while no refusal is recorded, those of integrations are all listed', async (t) => {
  const made = setUp(t);
  made.session('S1');
  made.event(START + HOUR, 'integration-refused', 'S1', { code: 'tests-red' });
  assert.equal(await made.lessons('refusals', '--since', SINCE),
    `refusals since ${SINCE}, only those of integrations are recorded\n\ntests-red: 1\n  > integrate, S1`);
});

test('a zero says when nothing was recorded; each empty list says so in one line; nothing is written', async (t) => {
  const made = setUp(t);
  const before = made.registry.dump();
  assert.equal((await made.lessons('--since', SINCE)).split('\n').at(-1),
    `refusals: 0, only those of integrations are recorded. See: jorch lessons refusals --since ${SINCE}`);
  assert.equal(await made.lessons('frictions', '--since', SINCE), `no friction since ${SINCE}`);
  assert.equal(await made.lessons('findings', '--since', SINCE), `no finding since ${SINCE}`);
  assert.equal(await made.lessons('refusals', '--since', SINCE),
    `no refusal since ${SINCE}, only those of integrations are recorded`);
  assert.deepEqual(made.registry.dump(), before);
});

test('a date that does not exist, or another list, is a wrong usage; without a registry, none is made', async (t) => {
  const made = setUp(t);
  for (const args of [['--since', '2026-02-30'], ['--since', '10/03/2026'], ['--since', ''], ['others'], ['frictions', 'findings']]) {
    const { code, stderr } = await made.jorch(['lessons', ...args]);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^usage: jorch lessons \[frictions\|findings\|refusals\]/);
  }
  const bare = makeRepo(t);
  const { code, stderr } = await bare.jorch(['lessons']);
  assert.equal(code, 3, stderr);
  assert.match(stderr, /^refused: no-registry: /);
  assert.equal(existsSync(join(bare.state, 'registry.db')), false);
});
