// The share of the OpenAI quota that is used: what `jorch eta` and the question of `jorch delegate` show of it, in one line. OpenCode
// gives it nowhere: jorch asks the address below, which OpenAI does not document, with the login that OpenCode keeps. It does so only
// when `quota` is true in the key `opencode` of `config.json`. It reads that
// login, never changes nor renews it, sends it to this address alone and keeps none of it. The figures and the last try are in
// `openai-usage.json` in the state folder, no part of the registry. Nothing is decided on them.
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { clock, dated, dayOf, moment, percent } from './ceiling.mjs';
import { tryOr } from './config.mjs';
import { dataHome } from './harness/opencode.mjs';
import { isShare, isTime } from './quota.mjs';

// A constant, which nothing may change: the token goes there.
const ADDRESS = 'https://chatgpt.com/backend-api/wham/usage';
const FRESH = 5 * 60_000; // within it, after a try, nothing is asked again
// The whole reading takes 7 seconds at most: the two waits for a lock, and the call, with room for what is around them.
const WAIT = 1000;
const CALL = 4800;
// The windows by their length in seconds, in the order of their places in the answer.
const WINDOWS = { five_hour: 18_000, seven_day: 604_800 };
const KINDS = Object.keys(WINDOWS);

// Why the figures could not be read: the closed list, whose words the line says.
const REASONS = {
  'no-login': 'OpenCode has no login for OpenAI with a subscription',
  database: 'the database of OpenCode cannot be read',
  login: 'the login of OpenCode cannot be read',
  expired: 'the login of OpenCode has expired, its next call renews it',
  refused: 'OpenAI refuses the login of OpenCode',
  silent: 'OpenAI gave no answer',
  error: 'OpenAI answered with an error',
  answer: 'the answer of OpenAI is not understood',
};

export const isOpenai = (model) => model.startsWith('openai/');
// Whether the quota is read for a call to `model`. `opencode`: the key of `config.json`, without which nothing is read.
export const readsQuota = (opencode, model) => opencode?.quota === true && isOpenai(model);

// ---- The login ----

// What may stand in a header: else the error of the call would quote it.
const isHeader = (value) => typeof value === 'string' && /^[\x21-\x7e]+$/.test(value);

// { access, account } of the latest login of a subscription, or { why }. An API key is none.
function loginAt(now) {
  let rows;
  try {
    const file = join(dataHome(), 'opencode', 'opencode.db');
    if (!statSync(file).isFile()) return { why: 'database' }; // before the opening: a FIFO would hang it
    const db = new DatabaseSync(file, { readOnly: true, timeout: WAIT });
    try {
      rows = db.prepare("SELECT value FROM credential WHERE integration_id = 'openai' ORDER BY time_updated DESC").all();
    } finally {
      db.close();
    }
  } catch {
    return { why: 'database' };
  }
  let odd = false;
  for (const { value } of rows) {
    const found = tryOr(() => JSON.parse(value), null);
    if (found?.key !== undefined && found.access === undefined) continue;
    const { access, expires, metadata } = Object(found);
    if (!isHeader(access) || !isHeader(metadata?.accountID) || !(expires == null || Number.isFinite(expires))) {
      odd = true;
      continue;
    }
    return expires != null && expires <= now ? { why: 'expired' } : { access, account: metadata.accountID };
  }
  return { why: odd ? 'login' : 'no-login' };
}

// ---- The call ----

// As `fetch`, for this one call, in a process that is killed at the signal.
const fetchApart = (address, { headers, signal }) => new Promise((done, failed) => {
  const script = fileURLToPath(new URL('./runner/openai-fetch.mjs', import.meta.url));
  const child = execFile(process.execPath, [script], (error, stdout) => {
    const [status, body] = tryOr(() => JSON.parse(stdout), []);
    if (error || status === undefined) return failed(new Error('no answer'));
    return done({ status, text: async () => body });
  });
  // Not the `signal` of `execFile`, which would send SIGTERM.
  signal.addEventListener('abort', () => child.kill('SIGKILL'));
  child.stdin.on('error', () => {}).end(JSON.stringify([address, headers]));
});

// The windows of the answer `text`, read at `at`, or { why }.
function windowsOf(text, at) {
  const limits = tryOr(() => JSON.parse(text).rate_limit, undefined);
  const found = {};
  for (const [place, window] of [limits?.primary_window, limits?.secondary_window].entries()) {
    const { used_percent: used, reset_at: reset, limit_window_seconds: length } = Object(window);
    const kind = length == null ? KINDS[place] : KINDS.find((one) => WINDOWS[one] === length);
    const resets = reset * 1000;
    if (kind && isShare(used) && Number.isInteger(reset) && isTime(resets)) found[kind] = { at, used, resets };
  }
  return Object.keys(found).length ? found : { why: 'answer' };
}

async function ask({ access, account }, at, fetch) {
  const control = new AbortController();
  let timer;
  // The time holds whatever `fetch` makes of the signal.
  const late = new Promise((_, failed) => {
    timer = setTimeout(() => {
      control.abort();
      failed(new Error('no answer'));
    }, CALL);
  });
  const call = async () => {
    const headers = { Authorization: `Bearer ${access}`, 'ChatGPT-Account-Id': account };
    const answer = await fetch(ADDRESS, { headers, redirect: 'error', signal: control.signal });
    if ([401, 403].includes(answer.status)) return { why: 'refused' };
    if (!(answer.status >= 200 && answer.status < 300)) return { why: 'error' };
    return windowsOf(await answer.text(), at);
  };
  try {
    return await Promise.race([call(), late]);
  } catch {
    return { why: 'silent' }; // its text is never kept: it may quote what was sent
  } finally {
    clearTimeout(timer);
  }
}

// ---- The file ----

const isWindow = (window) => isTime(window?.at) && isShare(window.used) && isTime(window.resets);
const windowsIn = (reading) => Object.fromEntries(KINDS.filter((kind) => reading?.[kind]).map((kind) => [kind, reading[kind]]));

// What the file holds, or undefined without one that is right.
function kept(dir) {
  const file = join(dir, 'openai-usage.json');
  const found = tryOr(() => (statSync(file).isFile() ? JSON.parse(readFileSync(file, 'utf8')) : undefined), undefined);
  if (!isTime(found?.tried) || !KINDS.every((kind) => found[kind] === undefined || isWindow(found[kind]))) return undefined;
  const isSaid = found.why === undefined ? KINDS.some((kind) => found[kind]) : Object.hasOwn(REASONS, found.why);
  return isSaid ? found : undefined;
}

// Writes what the try made at `tried` has `found`, and returns it. A failed one keeps the figures of the last good one. Without the
// lock, or in a folder that cannot be written, it is returned all the same.
function keep(dir, tried, found) {
  const made = () => (found.why ? { tried, why: found.why, ...windowsIn(kept(dir)) } : { tried, ...found });
  let lock;
  let next;
  try {
    lock = new DatabaseSync(join(dir, 'openai-usage.lock'), { timeout: WAIT });
    lock.exec('BEGIN IMMEDIATE');
    next = made();
    const [file, apart] = [join(dir, 'openai-usage.json'), join(dir, 'openai-usage.json.new')];
    rmSync(apart, { force: true }); // left by a writer that was killed
    writeFileSync(apart, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    renameSync(apart, file); // none is read half
  } catch {
    // Nothing is said of it: the figures are shown all the same, and are asked again next time.
  } finally {
    lock?.close();
  }
  return next ?? made();
}

// The reading for both its callers: { tried, why?, five_hour?, seven_day? }, each window { at, used, resets }. The file when its last
// try is less than 5 minutes old, else a new try. It never throws.
export async function openaiUsage(dir, { now = Date.now(), fetch = fetchApart } = {}) {
  const former = kept(dir);
  if (former && former.tried <= now && now - former.tried < FRESH) return former;
  const login = loginAt(now);
  return keep(dir, now, login.why ? login : await ask(login, now, fetch));
}

// ---- The line ----

// The reading in words, always what is used. `isOpenaiLine` below knows each of its forms: the two change together.
export function openaiLine({ why, five_hour: five, seven_day: week }, now) {
  const windows = [week, five].filter(Boolean);
  if (why && !windows.some(({ resets }) => resets > now)) return `OpenAI quota: unknown: ${REASONS[why]}`;
  const parts = [
    week && (week.resets > now ? `${percent(week.used)} of the week used; reset ${dated(week.resets)}`
      : `the week was reset ${dated(week.resets)}`),
    five && `5 hours: ${five.resets > now ? `${percent(five.used)} used; reset` : 'was reset'} ${moment(five.resets, now)}`,
  ].filter(Boolean).join('. ');
  const at = Math.min(...windows.map((window) => window.at));
  return why ? `OpenAI quota: not read since ${dayOf(at, now)}${clock(at)}, ${REASONS[why]}: ${parts}`
    : `OpenAI quota, read ${moment(at, now)}: ${parts}`;
}

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const CLOCK = '\\d\\d:\\d\\d';
const DAY = `(?:tomorrow |yesterday |\\d\\d? ${MONTH} )?`;
const MOMENT = `${DAY}at ${CLOCK}`;
const DATED = `(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) \\d\\d? ${MONTH} at ${CLOCK}`;
const USED = '(?:100|[1-9]?\\d)%';
const WEEK_PART = `(?:${USED} of the week used; reset|the week was reset) ${DATED}`;
const FIVE_PART = `5 hours: (?:${USED} used; reset|was reset) ${MOMENT}`;
const PARTS = `(?:${WEEK_PART}(?:\\. ${FIVE_PART})?|${FIVE_PART})`;
const WHY = `(?:${Object.values(REASONS).join('|')})`;
const LINE = new RegExp(`^OpenAI quota(?:, read ${MOMENT}: ${PARTS}|: not read since ${DAY}${CLOCK}, ${WHY}: ${PARTS}|: unknown: ${WHY})$`);
// No line is longer: the room that the question of `jorch delegate` leaves to a brief is counted with it.
export const LONGEST_LINE = 199;

export const isOpenaiLine = (line) => line.length <= LONGEST_LINE && LINE.test(line);
