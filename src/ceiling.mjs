// The ceiling of the day: the share of the week from which the orchestrator asks the human before it launches, and their answer.
// What cannot be known holds nothing back.
import { settingsOf } from './config.mjs';
import { dayStart, midnight, readUsage, workedSince } from './quota.mjs';
import { PAYER } from './registry.mjs';

const DAYS = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pad = (n) => String(n).padStart(2, '0');

export const percent = (used) => `${Math.round(used)}%`;
export const dated = (at) => {
  const it = new Date(at);
  return `${DAYS[it.getDay()]} ${it.getDate()} ${MONTHS[it.getMonth()]} at ${pad(it.getHours())}:${pad(it.getMinutes())}`;
};
// The day that a question about the ceiling is about, on the clock of the machine: the target of its gate.
export const dayKey = (at) => {
  const it = new Date(at);
  return `${it.getFullYear()}-${pad(it.getMonth() + 1)}-${pad(it.getDate())}`;
};

// The question that jorch words about the ceiling. A choice worded by a session has no act, so none passes for it.
export const isUsage = ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'usage' && JSON.parse(options).some(([, act]) => act === 'over');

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

export const figures = ({ used, ceiling, resets }) =>
  `${percent(used)} of the week used, today's ceiling ${percent(ceiling)}, reset ${dated(resets)}`;

// The last decided question about today, if what it says still stands: a yes until midnight, a no also until the week is reset.
function answerAt(tx, now, { reset }) {
  const sql = `SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'usage' AND state = 'decided' AND target = ?
    ORDER BY decided_at DESC, id DESC`;
  const last = tx.all(sql, dayKey(now)).find(isUsage);
  return last?.decision === 'wait' && reset > last.decided_at ? undefined : last;
}

// What the ceiling says at `now` of a new session of the orchestrator:
// - `off`: why there is no ceiling at all;
// - `yes`, `no`: the gate of their answer that stands;
// - `unknown`: why the quota is unknown, `wrong`: the setting that cannot be used;
// - `above`: the ceiling is passed; `held`: why a plan is not to be launched.
export function ceilingOf(tx, dir, now = Date.now()) {
  const quota = quotaAt(tx, dir, now);
  if (tx.get(PAYER)?.key_file) return { quota, off: 'an API key pays for the sessions, which have no ceiling' };
  let wrong;
  try {
    const { quota: setting } = settingsOf(dir);
    if (setting === 'none') return { quota, off: '"quota" is "none" in config.json' };
    if (setting !== undefined) wrong = `"quota" in config.json must be "none" or absent, not ${JSON.stringify(setting)}`;
  } catch (error) {
    wrong = error.message;
  }
  const answer = answerAt(tx, now, quota);
  const [yes, no] = ['over', 'wait'].map((decision) => (answer?.decision === decision ? answer : undefined));
  const why = wrong ?? quota.why;
  const passed = !why && quota.used >= quota.ceiling;
  const above = passed ? `the ceiling of the day is passed: ${figures(quota)}` : undefined;
  const waiting = no && `the human said on G${no.id} to wait until tomorrow: nothing starts before midnight or a reset of the week`;
  const ask = above && !yes ? `${above}; ask the human: jorch gate ask usage` : undefined;
  const unknown = why && `the quota is unknown: ${why.replace(/\s*\n\s*/g, ' ')}`;
  return { quota, wrong, yes, no, unknown, above, waiting, held: waiting ?? ask };
}
