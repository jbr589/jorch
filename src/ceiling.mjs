// The ceiling of the day: the share of the week from which the orchestrator asks the human before it launches, their answer, and
// their correction of the ceiling of one day. What cannot be known holds nothing back.
import { settingsOf } from './config.mjs';
import { dayStart, midnight, readUsage, workedSince } from './quota.mjs';
import { PAYER } from './registry.mjs';

const DAYS = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pad = (n) => String(n).padStart(2, '0');

export const percent = (used) => `${Math.round(used)}%`;
export const clock = (at) => `${pad(new Date(at).getHours())}:${pad(new Date(at).getMinutes())}`;
const dayNumber = (at) => {
  const it = new Date(at);
  return Date.UTC(it.getFullYear(), it.getMonth(), it.getDate()) / (24 * 60 * 60_000);
};
// Said before a time of another day than the one of `now`.
export function dayOf(at, now) {
  const days = dayNumber(at) - dayNumber(now);
  const named = { 0: '', 1: 'tomorrow ', '-1': 'yesterday ' }[days];
  return named ?? `${new Date(at).getDate()} ${MONTHS[new Date(at).getMonth()]} `;
}
export const moment = (at, now) => `${dayOf(at, now)}at ${clock(at)}`;
export const dated = (at) => {
  const it = new Date(at);
  return `${DAYS[it.getDay()]} ${it.getDate()} ${MONTHS[it.getMonth()]} at ${pad(it.getHours())}:${pad(it.getMinutes())}`;
};
// The day that a question about the ceiling is about, on the clock of the machine: the target of its gate.
export const dayKey = (at) => {
  const it = new Date(at);
  return `${it.getFullYear()}-${pad(it.getMonth() + 1)}-${pad(it.getDate())}`;
};
// Such a day in words: `Tue 31 Dec`. Its noon is in it, whatever the change of time.
export const dayName = (day) => dated(Date.parse(`${day}T12:00`)).split(' at ')[0];

// The questions that jorch words about the ceiling. A choice worded by a session has no act, so none passes for them.
const withAct = (wanted) => ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'usage' && JSON.parse(options).some(([, act]) => act === wanted);
// Whether to launch above it.
export const isUsage = withAct('over');
// Whether one day has the ceiling that the human says. Its target is the day, then the percentage.
export const isCorrection = withAct('set');
export const correctionIn = (target) => {
  const [day, to] = target.split(' ');
  return { day, to: Number(to) };
};

// What `usage.json` says at `now`: { usage, error, used, ceiling, resets, reset, why }. `why`: why what is used is unknown.
// No `ceiling` without the start of the day.
export function quotaAt(tx, dir, now) {
  let usage;
  try {
    usage = readUsage(dir);
  } catch (error) {
    return { error: error.message, why: error.message };
  }
  const week = usage?.seven_day;
  if (!week) return { usage, why: usage ? 'the week is not read yet' : 'it is not read yet' };
  const { used, resets } = week;
  const { start, reset } = dayStart(week, undefined, now);
  if (!start) return { usage, reset, why: `the week was reset ${dated(resets)}, and nothing of it was read since` };
  const end = Math.min(midnight(now, 1), resets);
  if (!(start.at < end)) return { usage, reset, why: 'usage.json does not hold the start of this day' };
  // To the millionth: a share that is exactly the ceiling must not pass under it by the error of a division.
  const ceiling = Math.round((start.used + ((100 - start.used) * (end - start.at)) / (resets - start.at)) * 1e6) / 1e6;
  const stale = workedSince(tx, week.at, now);
  const why = stale ? `not read since ${dated(week.at)}, and sessions have worked since` : undefined;
  // Read on a former day and worked since, what was used when this day began is not known either.
  return { usage, reset, used, resets, stale, why, ...(!(stale && week.at < midnight(now)) && { ceiling }) };
}

// The one that the human has set is shown as they gave it, not rounded.
export const ceilingShare = ({ ceiling, set }) => (set ? `${ceiling}%` : percent(ceiling));

export const figures = ({ used, resets, ...quota }) =>
  `${percent(used)} of the week used, today's ceiling ${ceilingShare(quota)}, reset ${dated(resets)}`;

const DECIDED = `SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'usage' AND state = 'decided' AND target LIKE ?
  ORDER BY decided_at DESC, id DESC`;

// The correction of today that holds at `now`, with its percentage `to`: the last decided one, unless it keeps the computed
// ceiling, or the week was reset during the day and since the answer.
function correctionAt(tx, now, { reset }) {
  const last = tx.all(DECIDED, `${dayKey(now)} %`).find(isCorrection);
  if (last?.decision !== 'set' || reset > Math.max(last.decided_at, midnight(now))) return undefined;
  return { ...last, ...correctionIn(last.target) };
}

// The last decided question about today, if what it says still stands: a yes until midnight, a no also until the week is reset.
// A correction `set` after it takes its place.
function answerAt(tx, now, { reset }, set) {
  const last = tx.all(DECIDED, dayKey(now)).find(isUsage);
  if (set && (last?.decided_at - set.decided_at || last?.id - set.id) < 0) return undefined;
  return last?.decision === 'wait' && reset > last.decided_at ? undefined : last;
}

// What the ceiling says at `now` of a new session of the orchestrator:
// - `off`: why there is no ceiling at all;
// - `set`: the correction of today that holds, with its percentage `to`; `quota.ceiling` is then that one, and `quota.set` its id;
// - `yes`, `no`: the gate of their answer that stands;
// - `unknown`: why the quota is unknown, `wrong`: the setting that cannot be used;
// - `above`: the ceiling is passed; `held`: why a plan is not to be launched.
export function ceilingOf(tx, dir, now = Date.now()) {
  const computed = quotaAt(tx, dir, now);
  if (tx.get(PAYER)?.key_file) return { quota: computed, off: 'an API key pays for the sessions, which have no ceiling' };
  let wrong;
  try {
    const { quota: setting } = settingsOf(dir);
    if (setting === 'none') return { quota: computed, off: '"quota" is "none" in config.json' };
    if (setting !== undefined) wrong = `"quota" in config.json must be "none" or absent, not ${JSON.stringify(setting)}`;
  } catch (error) {
    wrong = error.message;
  }
  const set = correctionAt(tx, now, computed);
  const quota = set ? { ...computed, ceiling: set.to, set: set.id } : computed;
  const answer = answerAt(tx, now, computed, set);
  const [yes, no] = ['over', 'wait'].map((decision) => (answer?.decision === decision ? answer : undefined));
  const why = wrong ?? quota.why;
  // Set to 100, there is no ceiling: not even with the whole week used.
  const passed = !why && quota.used >= quota.ceiling && set?.to !== 100;
  const above = passed ? `the ceiling of the day is passed: ${figures(quota)}` : undefined;
  const waiting = no && `the human said on G${no.id} to wait until tomorrow: nothing starts before midnight or a reset of the week`;
  const ask = above && !yes ? `${above}; ask the human: jorch gate ask usage` : undefined;
  const unknown = why && `the quota is unknown: ${why.replace(/\s*\n\s*/g, ' ')}`;
  return { quota, wrong, set, yes, no, unknown, above, waiting, held: waiting ?? ask };
}
