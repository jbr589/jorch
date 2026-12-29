// The share of the Claude quota that is used: `usage.json` in the state folder, which the hook of the sessions gives to
// `jorch usage --take`. It is no part of the registry. `jorch eta` shows it, and the ceiling of the day of `ceiling.mjs` is read in it.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tryOr } from './config.mjs';

const HOUR = 60 * 60_000;
const WEEK = 7 * 24 * HOUR;
const KINDS = ['five_hour', 'seven_day'];

// The midnight that begins the day of `at`, or `days` days later, on the clock of the machine: a day may have 23 or 25 hours.
export function midnight(at, days = 0) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

// What was used when the day of `now` began, `start`, and `reset`, the last time when the week is known to have gone back to 0.
// `former`: the week of the file. `reading`: a new one, or none. No `start`: what is used is unknown.
export function dayStart(former, reading, now) {
  const from = ({ at, used }) => ({ at, used });
  if (!reading) {
    if (!former) return {};
    if (former.resets <= now) return { reset: former.resets };
  }
  if (!former) return { start: from(reading) };
  // The date of a window is seen to move by a minute.
  if (reading && (former.resets <= now || Math.abs(former.resets - reading.resets) > HOUR)) {
    const began = Math.min(reading.resets - WEEK, now);
    return { start: began >= midnight(now) ? { at: began, used: 0 } : from(reading), reset: began };
  }
  // More than one point less, in tenths: the figures have one decimal.
  if (reading && Math.round((former.used - reading.used) * 10) > 10) return { start: from(reading), reset: reading.at };
  const { start, reset } = former;
  if (start.at >= midnight(now)) return { start, reset };
  // After a day without a reading, what was used in between is of no known day.
  const lost = reading && former.at < midnight(now, -1);
  return { start: lost ? from(reading) : { at: midnight(now), used: former.used }, reset };
}

export const isTime = (value) => Number.isInteger(value) && !Number.isNaN(new Date(value).getTime());
export const isShare = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
const isWindow = (kind, window) => isTime(window?.at) && isShare(window.used) && isTime(window.resets) && (kind === 'five_hour'
  || isTime(window.start?.at) && isShare(window.start.used) && (window.reset === undefined || isTime(window.reset)));

// The content of the file, undefined without one. It throws, with the reason, when it cannot be read or is wrong.
export function readUsage(dir) {
  const file = join(dir, 'usage.json');
  let text;
  try {
    // Before the reading: a FIFO would hang it.
    if (!statSync(file).isFile()) throw new Error('usage.json is not a file');
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error.code ? new Error(`usage.json cannot be read (${error.code})`) : error;
  }
  let found;
  try {
    found = JSON.parse(text);
  } catch {
    throw new Error('usage.json is not JSON');
  }
  const held = KINDS.filter((kind) => found?.[kind] !== undefined);
  if (!held.length || !held.every((kind) => isWindow(kind, found[kind]))) throw new Error('usage.json does not hold a reading');
  return found;
}

// Takes what the event of a session gives, `list`, each window judged alone. Under a lock, which a process that dies lets go: what
// two sessions give at once is read, judged and written one after the other.
export function takeUsage(dir, list, now) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(dir, 'usage.lock'), { timeout: 5000 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    const at = now ?? Date.now();
    // A file that is wrong counts as none: the next reading replaces it.
    const former = tryOr(() => readUsage(dir), undefined) ?? {};
    const next = { ...former };
    let taken = false;
    for (const window of list) {
      const { kind, percentUsed: used, resetsAt, fresh } = Object(window);
      const resets = typeof resetsAt === 'string' ? Date.parse(resetsAt) : NaN;
      if (!KINDS.includes(kind) || !isShare(used) || !(resets > at)) continue;
      const old = former[kind];
      // Not fresh, it says nothing new: it only confirms the figure that the file holds.
      if (fresh !== true && !(old?.used === used && old.resets === resets)) continue;
      const reading = { at, used, resets };
      next[kind] = kind === 'seven_day' ? { ...reading, ...dayStart(old, reading, at) } : reading;
      taken = true;
    }
    if (!taken) return;
    const [file, apart] = [join(dir, 'usage.json'), join(dir, 'usage.json.new')];
    rmSync(apart, { force: true }); // left by a writer that was killed
    writeFileSync(apart, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    renameSync(apart, file); // none is read half
  } finally {
    lock.close();
  }
}

// Whether a session without an API key has ended a turn more than one hour after the reading made at `at`. A turn counts two minutes
// after its end only: the reading that it brings may come just after it.
export function workedSince(tx, at, now) {
  return tx.get(`SELECT 1 FROM event JOIN session ON address = actor
    WHERE act = 'Stop' AND key_file IS NULL AND event.at > ? AND event.at <= ? LIMIT 1`, at + HOUR, now - 2 * 60_000) !== undefined;
}
