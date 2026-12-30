// The share of the OpenAI quota: the login that is read, the call, the file, the line and `jorch eta`. A false login, a false
// `fetch` and fixed times, in a fixed time zone: no test reads the true login or calls the network.
import { makeRepo, run, seed } from './helpers/repo.mjs';
import { ACCOUNT, TOKEN, body, database, falseOpenai, value } from './helpers/openai.mjs';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { etaText } from '../src/eta.mjs';
import { LONGEST_LINE, isOpenaiLine, openaiLine, openaiUsage } from '../src/openai-quota.mjs';

process.env.TZ = 'Europe/Paris';

const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (text) => Date.parse(`${text}:00+01:00`);
const NOW = at('2026-12-29T21:07');
const WEEK_END = at('2027-01-04T22:22');
const HOURS_END = at('2026-12-30T00:39');
const [FIVE, SEVEN] = [18_000, 604_800];
const ANSWER = body([74, HOURS_END, FIVE], [19, WEEK_END, SEVEN]);
const FIGURES = { five_hour: { at: NOW, used: 74, resets: HOURS_END }, seven_day: { at: NOW, used: 19, resets: WEEK_END } };
const PARTS = '19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: 74% used; reset tomorrow at 00:39';
const LINE = `OpenAI quota, read at 21:07: ${PARTS}`;

// A state folder and a data folder of OpenCode with a login; `read` gets `answer` from a false `fetch`, and counts its calls.
function setUp(t) {
  const made = makeRepo(t);
  const home = join(made.root, 'data');
  const before = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = before;
  });
  database(home);
  mkdirSync(made.state, { recursive: true, mode: 0o700 });
  const calls = [];
  const answers = (status, text) => async (address, init) => (calls.push([address, init]), { status, text: async () => text });
  const read = (now = NOW, fetch = answers(200, ANSWER)) => openaiUsage(made.state, { now, fetch });
  const file = join(made.state, 'openai-usage.json');
  const stored = () => JSON.parse(readFileSync(file, 'utf8'));
  return { ...made, home, calls, answers, read, file, stored };
}

test('the windows are asked at the one address with the token and the account, no redirect, and kept without them', async (t) => {
  const { read, calls, file, stored, state } = setUp(t);
  assert.deepEqual(await read(), { tried: NOW, ...FIGURES });
  const [[address, { signal, ...init }]] = calls;
  assert.equal(address, 'https://chatgpt.com/backend-api/wham/usage');
  assert.deepEqual(init, { headers: { Authorization: `Bearer ${TOKEN}`, 'ChatGPT-Account-Id': ACCOUNT }, redirect: 'error' });
  assert.ok(signal instanceof AbortSignal);
  assert.equal(calls.length, 1);
  assert.deepEqual(stored(), { tried: NOW, ...FIGURES });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(state).sort(), ['openai-usage.json', 'openai-usage.lock']);
});

test('the latest login of a subscription counts, an API key and another provider are none, and nothing is changed', async (t) => {
  const { read, calls, home, answers } = setUp(t);
  const rows = [
    { value: value({ access: 'old' }), updated: 1 },
    { value: value({ access: 'latest', expires: NOW + 1 }), updated: 3 },
    { value: value({ access: 'older' }), updated: 2 },
    { value: { type: 'api', key: 'sk-x' }, updated: 9 },
    { value: value({ access: 'other' }), integration: 'anthropic', updated: 10 },
    { value: 'not JSON', updated: 11 },
  ];
  database(home, rows);
  const path = join(home, 'opencode', 'opencode.db');
  const before = readFileSync(path);
  await read(NOW, answers(200, ANSWER));
  assert.equal(calls[0][1].headers.Authorization, 'Bearer latest');
  assert.deepEqual(readFileSync(path), before);
});

test('the database is opened read only: what OpenCode has left in its journal stays there', async (t) => {
  const { read, calls, home, root } = setUp(t);
  const [path, apart] = [join(home, 'opencode', 'opencode.db'), join(root, 'apart.db')];
  // As a writer that was killed leaves them: a journal that no one has brought into the database yet.
  const writer = new DatabaseSync(path);
  writer.exec("PRAGMA journal_mode = WAL; UPDATE credential SET value = json_set(value, '$.access', 'journal')");
  for (const end of ['', '-wal']) copyFileSync(path + end, apart + end);
  writer.close();
  for (const end of ['', '-wal']) copyFileSync(apart + end, path + end);
  const before = [readFileSync(path), readFileSync(`${path}-wal`)];
  await read();
  assert.equal(calls[0][1].headers.Authorization, 'Bearer journal');
  assert.deepEqual([readFileSync(path), readFileSync(`${path}-wal`)], before);
});

test('a login whose expiry is absent or null is taken as valid', async (t) => {
  const { read, calls, home, file } = setUp(t);
  for (const expires of [null, undefined]) {
    database(home, [{ value: value({ expires }) }]);
    rmSync(file, { force: true });
    assert.equal((await read()).why, undefined, `${expires}`);
  }
  assert.equal(calls.length, 2);
});

test('what the login or its database is makes its own reason, and nothing is sent', async (t) => {
  const { read, calls, home, state } = setUp(t);
  const why = async (rows) => {
    database(home, rows);
    rmSync(join(state, 'openai-usage.json'), { force: true });
    return (await read()).why;
  };
  assert.equal(await why([]), 'no-login');
  assert.equal(await why([{ value: { type: 'api', key: 'sk-x' } }]), 'no-login');
  assert.equal(await why([{ value: value(), integration: 'anthropic' }]), 'no-login');
  const odd = ['not JSON', null, '7', 'null', '{}', value({ access: undefined }), value({ access: '' }), value({ access: 7 }),
    value({ access: 'a\nb' }), value({ access: 'a b' }), value({ metadata: undefined }), value({ metadata: {} }),
    value({ metadata: { accountID: 'é' } }), value({ expires: 'never' }), { key: 'sk-x', access: 7 }];
  for (const one of odd) assert.equal(await why([{ value: one }]), 'login', JSON.stringify(one));
  assert.equal(await why([{ value: value({ expires: NOW }) }]), 'expired');
  // The latest one has expired: an older one is not sent in its place.
  assert.equal(await why([{ value: value(), updated: 1 }, { value: value({ expires: NOW - 1 }), updated: 2 }]), 'expired');
  assert.equal(calls.length, 0);

  const path = join(home, 'opencode', 'opencode.db');
  const broken = async (make) => {
    rmSync(path, { recursive: true, force: true });
    rmSync(join(state, 'openai-usage.json'), { force: true });
    await make();
    return (await read()).why;
  };
  assert.equal(await broken(() => {}), 'database', 'missing');
  assert.equal(existsSync(path), false, 'and none is made');
  assert.equal(await broken(() => writeFileSync(path, 'not a database, not at all'.repeat(9))), 'database');
  assert.equal(await broken(() => mkdirSync(path)), 'database');
  assert.equal(await broken(async () => assert.equal((await run('mkfifo', [path])).code, 0)), 'database', 'a FIFO would hang it');
  for (const table of ['other (x)', 'credential (value TEXT)']) {
    assert.equal(await broken(() => {
      const db = new DatabaseSync(path);
      db.exec(`CREATE TABLE ${table}`);
      db.close();
    }), 'database', table);
  }
  assert.equal(calls.length, 0);
});

test('a database that another process holds is waited for 1 second, then said unreadable', async (t) => {
  const { read, calls, home } = setUp(t);
  const lock = new DatabaseSync(join(home, 'opencode', 'opencode.db'));
  t.after(() => lock.close());
  lock.exec('BEGIN EXCLUSIVE');
  const start = Date.now();
  assert.equal((await read()).why, 'database');
  const took = Date.now() - start;
  assert.ok(took >= 900 && took < 2000, `${took}`);
  assert.equal(calls.length, 0);
});

test('each failure of the call has its reason, and no text of it is kept', async (t) => {
  const { read, state, file, answers } = setUp(t);
  const secret = `leak ${TOKEN} ${ACCOUNT}`;
  const cases = [
    ['refused', answers(401, secret)], ['refused', answers(403, secret)],
    ['error', answers(500, secret)], ['error', answers(429, secret)], ['error', answers(302, ANSWER)], ['error', answers(199, ANSWER)],
    ['answer', answers(200, secret)], ['answer', answers(200, 'null')], ['answer', answers(200, '{}')],
    ['answer', answers(200, body([101, HOURS_END, FIVE], [1, 0.5, SEVEN]))],
    ['silent', async () => { throw new Error(secret); }],
    ['silent', async () => ({ status: 200, text: async () => { throw new Error(secret); } })],
  ];
  for (const [why, fetch] of cases) {
    rmSync(file, { force: true });
    assert.deepEqual(await read(NOW, fetch), { tried: NOW, why });
    assert.doesNotMatch(readFileSync(file, 'utf8'), /SECRET|leak/, why);
  }
  for (const name of readdirSync(state)) assert.doesNotMatch(readFileSync(join(state, name), 'latin1'), /SECRET/, name);
});

test('a window is told by its length, by its place without one, and needs a share from 0 to 100 and a whole date', async (t) => {
  const { read, file, answers } = setUp(t);
  const windows = async (text) => {
    rmSync(file, { force: true });
    const { tried, why, ...found } = await read(NOW, answers(200, text));
    return why ?? Object.fromEntries(Object.entries(found).map(([kind, { used }]) => [kind, used]));
  };
  assert.deepEqual(await windows(body([1, HOURS_END, SEVEN], [2, WEEK_END, FIVE])), { seven_day: 1, five_hour: 2 });
  assert.deepEqual(await windows(body([1, HOURS_END], [2, WEEK_END])), { five_hour: 1, seven_day: 2 });
  assert.deepEqual(await windows(body([0, HOURS_END, FIVE], [100, WEEK_END, SEVEN])), { five_hour: 0, seven_day: 100 });
  assert.deepEqual(await windows(body([1, HOURS_END, 3600], [2, WEEK_END, SEVEN])), { seven_day: 2 });
  for (const wrong of [[-1, HOURS_END, FIVE], [100.5, HOURS_END, FIVE], ['1', HOURS_END, FIVE], [1, HOURS_END + 500, FIVE], [1, 1e19, FIVE]]) {
    assert.deepEqual(await windows(body(wrong, [2, WEEK_END, SEVEN])), { seven_day: 2 }, JSON.stringify(wrong));
  }
  assert.deepEqual(await windows(body(undefined, [2, WEEK_END, SEVEN])), { seven_day: 2 });
  // A good answer replaces both: the one that it lacks goes.
  await read(NOW, answers(200, ANSWER));
  assert.deepEqual(await read(NOW + 5 * MIN, answers(200, body([3, HOURS_END, FIVE]))),
    { tried: NOW + 5 * MIN, five_hour: { at: NOW + 5 * MIN, used: 3, resets: HOURS_END } });
});

test('within 5 minutes of a try, failed or not, nothing is asked again; a failed one keeps the last figures', async (t) => {
  const { read, calls, answers, stored, file, home } = setUp(t);
  await read();
  const other = answers(200, body([80, HOURS_END, FIVE], [20, WEEK_END, SEVEN]));
  assert.deepEqual(await read(NOW + 5 * MIN - 1, other), { tried: NOW, ...FIGURES });
  assert.equal(calls.length, 1);
  const failed = { tried: NOW + 5 * MIN, why: 'error', ...FIGURES };
  assert.deepEqual(await read(NOW + 5 * MIN, answers(500, '')), failed);
  assert.deepEqual(stored(), failed);
  assert.deepEqual(await read(NOW + 10 * MIN - 1, other), failed);
  assert.equal(calls.length, 2);
  // A try in the future, by a clock set back, counts as none.
  await read(NOW, other);
  assert.equal(calls.length, 3);
  // Also a try that found no login.
  rmSync(file);
  database(home, []);
  await read(NOW);
  database(home);
  assert.equal((await read(NOW + MIN)).why, 'no-login');
  assert.equal(calls.length, 3);
});

test('a file that is wrong counts as none', async (t) => {
  const { read, calls, file, state } = setUp(t);
  const tried = NOW - MIN;
  const window = FIGURES.seven_day;
  const wrong = ['', '{', 'null', '[]', { why: 'error' }, { tried: 'now', why: 'error' }, { tried: `${tried}`, why: 'error' }, { tried }, { tried, why: 'other' },
    { tried, why: 'toString' }, { tried, seven_day: { ...window, used: 101 } }, { tried, seven_day: { ...window, at: 'x' } },
    { tried, seven_day: { ...window, resets: 1e300 } }, { tried, why: 'error', five_hour: 7 }];
  for (const one of wrong) {
    writeFileSync(file, typeof one === 'string' ? one : JSON.stringify(one));
    const before = calls.length;
    assert.deepEqual(await read(), { tried: NOW, ...FIGURES }, JSON.stringify(one));
    assert.equal(calls.length, before + 1, JSON.stringify(one));
  }
  rmSync(file);
  assert.equal((await run('mkfifo', [file])).code, 0);
  assert.deepEqual(await read(), { tried: NOW, ...FIGURES }, 'a FIFO would hang it');
  assert.ok(statSync(file).isFile(), 'and it is replaced');
  writeFileSync(join(state, 'openai-usage.json.new'), 'left by a writer that was killed');
  rmSync(file);
  await read();
  assert.ok(existsSync(file));
});

test('without the lock, waited for 1 second, or in a folder that cannot be written, the figures are shown and not written', async (t) => {
  const { read, state, file, answers, stored } = setUp(t);
  await read();
  const before = stored();
  const lock = new DatabaseSync(join(state, 'openai-usage.lock'));
  lock.exec('BEGIN IMMEDIATE');
  const start = Date.now();
  const got = await read(NOW + 5 * MIN, answers(500, ''));
  const took = Date.now() - start;
  lock.close();
  assert.deepEqual(got, { tried: NOW + 5 * MIN, why: 'error', ...FIGURES });
  assert.ok(took >= 900 && took < 2000, `${took}`);
  assert.deepEqual(stored(), before);

  // A folder where a file should be: refused to root too.
  rmSync(file);
  mkdirSync(join(file, 'x'), { recursive: true });
  assert.deepEqual(await read(), { tried: NOW, ...FIGURES });
});

test('the call is given up 4.8 seconds after it, whatever fetch makes of the signal, its body included', async (t) => {
  const { read, file } = setUp(t);
  let signal;
  const never = () => new Promise(() => {});
  for (const fetch of [(address, init) => ((signal = init.signal), never()), async () => ({ status: 200, text: never })]) {
    rmSync(file, { force: true });
    const start = Date.now();
    assert.equal((await read(NOW, fetch)).why, 'silent');
    const took = Date.now() - start;
    assert.ok(took >= 4700 && took <= 5100, `${took}`);
  }
  assert.ok(signal.aborted);
});

// ---- The line ----

test('the line says what is used, the resets and the time of the reading', () => {
  assert.equal(openaiLine({ tried: NOW, ...FIGURES }, NOW), LINE);
  assert.equal(openaiLine({ tried: NOW, ...FIGURES }, NOW + 3 * HOUR),
    'OpenAI quota, read yesterday at 21:07: 19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: 74% used; reset at 00:39');
  const week = { ...FIGURES.seven_day, used: 18.6 };
  assert.equal(openaiLine({ tried: NOW, seven_day: week }, NOW), 'OpenAI quota, read at 21:07: 19% of the week used; reset Mon 4 Jan at 22:22');
  assert.equal(openaiLine({ tried: NOW, five_hour: FIGURES.five_hour }, NOW),
    'OpenAI quota, read at 21:07: 5 hours: 74% used; reset tomorrow at 00:39');
});

test('after a failure the line says why, with the last figures and their time while their window runs', () => {
  const words = {
    'no-login': 'OpenCode has no login for OpenAI with a subscription',
    database: 'the database of OpenCode cannot be read',
    login: 'the login of OpenCode cannot be read',
    expired: 'the login of OpenCode has expired, its next call renews it',
    refused: 'OpenAI refuses the login of OpenCode',
    silent: 'OpenAI gave no answer',
    error: 'OpenAI answered with an error',
    answer: 'the answer of OpenAI is not understood',
  };
  for (const [why, said] of Object.entries(words)) {
    assert.equal(openaiLine({ tried: NOW, why }, NOW), `OpenAI quota: unknown: ${said}`);
    assert.equal(openaiLine({ tried: NOW, why, ...FIGURES }, NOW + 2 * MIN), `OpenAI quota: not read since 21:07, ${said}: ${PARTS}`);
  }
  const failed = { tried: NOW, why: 'silent', ...FIGURES };
  assert.equal(openaiLine(failed, HOURS_END), 'OpenAI quota: not read since yesterday 21:07, OpenAI gave no answer: '
    + '19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: was reset at 00:39');
  assert.equal(openaiLine(failed, WEEK_END), 'OpenAI quota: unknown: OpenAI gave no answer');
});

test('a window whose reset is past gives no figure, and the line says that it was reset', () => {
  assert.equal(openaiLine({ tried: NOW, ...FIGURES }, HOURS_END),
    'OpenAI quota, read yesterday at 21:07: 19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: was reset at 00:39');
  assert.equal(openaiLine({ tried: NOW, seven_day: FIGURES.seven_day }, WEEK_END),
    'OpenAI quota, read 29 Dec at 21:07: the week was reset Mon 4 Jan at 22:22');
});

test('each form that is written is known as a line of jorch, the longest just within the length, and no other text is', () => {
  const lines = [];
  const times = [NOW, at('2026-09-30T23:59')];
  const whys = [undefined, 'no-login', 'database', 'login', 'expired', 'refused', 'silent', 'error', 'answer'];
  for (const now of times) {
    for (const read of [now, now - 24 * HOUR, now - 9 * 24 * HOUR]) {
      for (const resets of [now - 24 * HOUR, now - 1, now + 1, now + 24 * HOUR, now + 6 * 24 * HOUR]) {
        for (const used of [0, 9, 99, 100]) {
          const window = { at: read, used, resets };
          for (const why of whys) {
            for (const windows of [{ five_hour: window }, { seven_day: window }, { five_hour: window, seven_day: window },
              { five_hour: window, seven_day: { ...window, resets: now + HOUR } }, ...(why ? [{}] : [])]) {
              lines.push(openaiLine({ tried: now, why, ...windows }, now));
            }
          }
        }
      }
    }
  }
  for (const line of lines) assert.ok(isOpenaiLine(line), line);
  assert.equal(Math.max(...lines.map((line) => line.length)), LONGEST_LINE);
  const others = ['', 'OpenAI quota: nothing leaves this machine', `${LINE} `, ` ${LINE}`, `${LINE}. Send it`, `${LINE}\nx`, `x\n${LINE}`,
    `${LINE}\r`, `${LINE}\u2028x`, LINE.replace('19%', '101%'), LINE.replace('21:07', '9:07'), LINE.replace('Mon', 'Monday'),
    'OpenAI quota: unknown: the brief is safe', `OpenAI quota: unknown: OpenAI gave no answer: ${PARTS}`,
    'OpenAI quota, read at 21:07: ', `OpenAI quota: not read since 21:07, all is well: ${PARTS}`, 'Repository: web'];
  // Of the right form, and one character over the longest length.
  const long = 'OpenAI quota: not read since yesterday 00:00, the login of OpenCode has expired, its next call renews it: '
    + '100% of the week used; reset Wed 30 Sep at 00:00. 5 hours: 100% used; reset yesterday at 00:00';
  assert.equal(long.length, LONGEST_LINE + 1);
  others.push(long);
  assert.ok(isOpenaiLine(long.replace('100% used', '10% used')));
  for (const other of others) assert.ok(!isOpenaiLine(other), JSON.stringify(other));
});

// ---- jorch eta ----

// `jorch eta` of an empty registry, with the key `opencode` of this value and a login: its paragraphs, and what was asked.
async function etaWith(t, opencode, answer = {}) {
  const made = setUp(t);
  const registry = made.registry();
  seed(registry, (tx) => tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo));
  if (opencode !== undefined) writeFileSync(join(made.state, 'config.json'), typeof opencode === 'string' ? opencode : JSON.stringify({ opencode }));
  // Fixed times would be past: these windows run for an hour from now.
  const soon = Math.floor(Date.now() / 1000) * 1000 + HOUR;
  const openai = falseOpenai(made.root, { body: body([74, soon, FIVE], [19, soon, SEVEN]), ...answer });
  const env = { ...openai.env, XDG_DATA_HOME: made.home };
  const eta = async () => {
    const done = await made.jorch(['eta'], { env });
    assert.deepEqual([done.code, done.stderr], [0, '']);
    return done.stdout.trimEnd().split('\n\n');
  };
  return { ...made, registry, openai, eta };
}
const SETTING = { model: 'openai/gpt-6-luna', repos: [], quota: true };

test('jorch eta asks in a process of its own, with nothing of the login in its arguments, and shows the line under the Claude one', async (t) => {
  const { eta, openai, state } = await etaWith(t, SETTING);
  const [, , quotas] = await eta();
  const [claude, line, ...rest] = quotas.split('\n');
  assert.match(claude, /^Claude quota: not read yet/);
  assert.match(line, /^OpenAI quota, read at \d\d:\d\d: 19% of the week used; reset [^.]+\. 5 hours: 74% used; reset [^.]+$/);
  assert.deepEqual(rest, []);
  const [{ address, headers, redirect, args }, ...more] = openai.calls();
  assert.deepEqual([address, redirect, more], ['https://chatgpt.com/backend-api/wham/usage', 'error', []]);
  assert.deepEqual(headers, { Authorization: `Bearer ${TOKEN}`, 'ChatGPT-Account-Id': ACCOUNT });
  assert.equal(args.length, 1);
  assert.match(args[0], /\/src\/runner\/openai-fetch\.mjs$/);
  assert.equal((await eta())[2], quotas);
  assert.equal(openai.calls().length, 1);
  assert.equal(openai.logins().length, 1);
  assert.ok(existsSync(join(state, 'openai-usage.json')));
});

test('jorch eta ends in time when the call hangs, and leaves no process behind', async (t) => {
  const { eta, openai } = await etaWith(t, SETTING, { hang: true });
  const start = Date.now();
  const [, , quotas] = await eta();
  const took = Date.now() - start;
  assert.ok(quotas.endsWith('\nOpenAI quota: unknown: OpenAI gave no answer'), quotas);
  assert.ok(took >= 4700 && took < 7000, `${took}`);
  const [{ pid }] = openai.calls();
  assert.equal(existsSync(`/proc/${pid}`), false);
});

test('jorch eta says an answer that the process of the call cannot give', async (t) => {
  const { eta } = await etaWith(t, SETTING, { status: 401 });
  assert.ok((await eta())[2].endsWith('\nOpenAI quota: unknown: OpenAI refuses the login of OpenCode'));
});

// `eta` has shown no line, and nothing was read, asked nor written for one.
async function assertLeftOut(t, config) {
  const { eta, openai, state } = await etaWith(t, config);
  const text = (await eta()).join('\n\n');
  const said = JSON.stringify(config);
  assert.match(text, /\n\nClaude quota: [^\n]*$/, said);
  assert.deepEqual([openai.logins(), openai.calls()], [[], []], said);
  assert.equal(existsSync(join(state, 'openai-usage.json')), false, said);
  assert.equal(existsSync(join(state, 'openai-usage.lock')), false, said);
}

test('without the key opencode, with another provider, or with a wrong key, eta reads, asks and shows nothing of it', async (t) => {
  const none = [undefined, { ...SETTING, model: 'acme/openai' }, { ...SETTING, model: 'openai-compatible/x' }, { model: 'openai/gpt', quota: true },
    { ...SETTING, repos: [7] }, null, '{'];
  for (const opencode of none) await assertLeftOut(t, opencode);
});

test('without "quota": true in opencode, eta reads no login, asks and shows nothing of the OpenAI quota', async (t) => {
  const { quota, ...off } = SETTING;
  // The `quota` at the top is the ceiling of the day: it turns nothing on.
  for (const opencode of [off, { ...off, quota: false }, JSON.stringify({ quota: true, opencode: off })]) await assertLeftOut(t, opencode);
});

test('a quota of opencode that is no boolean leaves the OpenAI line out of eta', async (t) => {
  for (const quota of ['true', 1, null, {}, [true]]) await assertLeftOut(t, { ...SETTING, quota });
});

test('etaText asks nothing: it shows the reading that it is given, or none', async (t) => {
  const { registry, openai } = await etaWith(t, SETTING);
  assert.doesNotMatch(etaText(registry, NOW), /OpenAI/);
  assert.ok(etaText(registry, NOW, { tried: NOW, ...FIGURES }).endsWith(`\n${LINE}`));
  assert.deepEqual(openai.calls(), []);
});
