// The process group of a session: one systemd user scope per attempt. It holds every descendant, even detached. Its memory is
// limited, and so is that of all the groups of a registry together, in their slice. The slice above those has a low CPU weight.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv, memoryOf, oneLine, refuse, tryOr } from '../config.mjs';

const CGROUPS = '/sys/fs/cgroup';
const SYSTEMD = 253; // the first one that takes OOMPolicy for a scope

const systemctl = (...args) =>
  spawnSync('systemctl', ['--user', ...args], { env: cleanEnv(), encoding: 'utf8', timeout: 30_000 });

// The id of the registry is in the name: the sessions of another registry, in a test for example, are out of reach.
export const groupName = (registry, session) => `jorch-${registry.id}-${session.address}-${session.attempt}`;

// The slice of all the groups of a registry. systemd reads each hyphen as a level: it is under app-jorch.slice.
const sliceName = (id) => `app-jorch-${id}.slice`;
// Where the system shows app-jorch.slice of a user.
export const slicesOf = (uid) => `${CGROUPS}/user.slice/user-${uid}.slice/user@${uid}.service/app.slice/app-jorch.slice`;

export const available = () => systemctl('show', '--property=Version').status === 0;

// Why this machine cannot limit a group, or null. A user manager without the memory controller would set a limit that holds nothing.
function unable() {
  const { status, stdout } = systemctl('show', '--property=Version', '--property=ControlGroup');
  if (status !== 0) return 'systemd does not answer';
  const version = Number.parseInt(/^Version=(.*)$/m.exec(stdout)?.[1], 10);
  if (!(version >= SYSTEMD)) return `systemd ${version || 'of an unknown version'} is older than ${SYSTEMD}`;
  const group = /^ControlGroup=(\/.*)$/m.exec(stdout)?.[1];
  const controllers = group && tryOr(() => readFileSync(join(CGROUPS, group, 'cgroup.controllers'), 'utf8'), '');
  return controllers?.split(/\s+/).includes('memory') ? null : 'the user manager of systemd has no memory controller';
}

const saidBy = ({ error, stderr }) => oneLine(error?.message ?? stderr ?? '');

// The slices of all registries are in this one, which weighs against the other applications: jorch leaves them most of a full
// processor, and still takes all of an idle one. No CPU property goes on a slice or a group below it: its sessions would no longer be
// one CPU group, where the nice of the heavy works counts.
function weigh() {
  const set = systemctl('set-property', '--runtime', 'app-jorch.slice', 'CPUWeight=20');
  if (set.status !== 0) console.error(`warning: the CPU weight of jorch cannot be set: ${saidBy(set)}`);
}

// The options of `systemd-run` that limit a group of the registry, after the limit of its slice has been set. Nothing is refused: what
// cannot be done is said, and the group starts all the same.
function limits({ id, dir }) {
  const { session, total, wrong } = memoryOf(dir);
  if (wrong) console.error(`warning: ${wrong}`);
  const none = session === null && total === null;
  const why = unable();
  if (why) {
    if (!none) console.error(`warning: no limit of memory is set: ${why}`);
    return [];
  }
  weigh();
  // The setting of the slice lives until the machine restarts, hence `infinity` for none. The swap stays closed as long as one of the
  // two limits is there.
  const slice = sliceName(id);
  const properties = [`MemoryMax=${total ?? 'infinity'}`, `MemorySwapMax=${none ? 'infinity' : 0}`];
  const set = systemctl('set-property', '--runtime', slice, ...properties);
  if (set.status !== 0) {
    console.error(`warning: the limit of memory of all sessions together cannot be set: ${saidBy(set)}`);
  }
  if (none) return [`--slice=${slice}`];
  const own = [...(session === null ? [] : [`MemoryMax=${session}`]), 'MemorySwapMax=0', 'OOMPolicy=continue'];
  return [`--slice=${slice}`, ...own.map((property) => `--property=${property}`)];
}

// A process that ignores the polite signal is killed after 5 seconds. A command that goes over the memory of its group is killed
// alone: the group goes on.
export const wrap = (registry, name, command, more = []) => [
  ...['systemd-run', '--user', '--scope', '--quiet', '--collect', `--unit=${name}`, '--property=TimeoutStopSec=5'],
  ...[...limits(registry), ...more, '--'],
  ...command,
];

// The folder of the group of the caller.
const ownGroup = () => join(CGROUPS, /^0::(.*)$/m.exec(readFileSync('/proc/self/cgroup', 'utf8'))[1]);

// How many processes of the group of the caller the system has killed for lack of memory; null when it cannot be told. The file of
// events can be named by `JORCH_MEMORY_EVENTS`, for a test.
export function oomKills(env = process.env) {
  return tryOr(() => {
    const file = env.JORCH_MEMORY_EVENTS ?? join(ownGroup(), 'memory.events');
    const count = /^oom_kill (\d+)$/m.exec(readFileSync(file, 'utf8'))?.[1];
    return count === undefined ? null : Number(count);
  }, null);
}

// The processor time that the group of the caller has used since it began, in milliseconds, all its processes together; undefined when it
// cannot be told. `JORCH_CPU_STAT` names the file, for a test.
export function cpuUsed(env = process.env) {
  return tryOr(() => Math.round(numberIn(env.JORCH_CPU_STAT ?? join(ownGroup(), 'cpu.stat'), /^usage_usec (\d+)$/m) / 1000), undefined);
}

// The id of the registry in `dir`, which names its slice; null where there is none yet. Read in the file alone, since the callers have
// no registry and this must neither make nor upgrade one. Once read, it never changes.
const ids = new Map();
function idIn(dir) {
  const file = join(dir, 'registry.db');
  if (ids.has(dir) || !existsSync(file)) return ids.get(dir) ?? null;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'meta'").get()) return null;
    ids.set(dir, db.prepare('SELECT id FROM meta').get().id);
    return ids.get(dir);
  } finally {
    db.close();
  }
}

// The number that `form` finds in a file of the system.
function numberIn(file, form) {
  const found = form.exec(readFileSync(file, 'utf8'))?.[1];
  if (found === undefined) throw new Error(`${file} does not hold what is looked for`);
  return Number(found);
}

// The bytes of memory that can still be taken: what the machine has available, and no more than what is left under the limit of the
// slice of the registry in `dir`, where it has one. Its cache that is not in use is free: the system takes it back. A program that has
// left the slice, as a snap does, is seen by the figure of the machine alone. Throws when it cannot be told. For a test,
// `JORCH_MEMINFO` names the file of the machine, and `JORCH_SLICES` the folder of the slices.
export function freeMemory(dir, env = process.env) {
  const available = numberIn(env.JORCH_MEMINFO ?? '/proc/meminfo', /^MemAvailable:\s+(\d+) kB$/m) * 1024;
  const id = idIn(dir);
  if (id === null) return available;
  const slice = join(env.JORCH_SLICES ?? slicesOf(process.getuid()), sliceName(id));
  let max;
  try {
    max = readFileSync(join(slice, 'memory.max'), 'utf8').trim();
  } catch (error) {
    if (error.code === 'ENOENT') return available; // no slice at work, so no limit
    throw error;
  }
  if (max === 'max') return available;
  if (!/^\d+$/.test(max)) throw new Error(`${join(slice, 'memory.max')} does not hold what is looked for`);
  const used = numberIn(join(slice, 'memory.current'), /^(\d+)$/m);
  const idle = numberIn(join(slice, 'memory.stat'), /^inactive_file (\d+)$/m);
  return Math.min(available, Math.max(0, Number(max) - used + idle));
}

// For a push: a group that `stop` does not look for, and that the system ends whole after `limit` ms. Its name is new each time, since
// what a hook leaves behind may keep the former one.
export const apart = (registry, name, limit, command) =>
  wrap(registry, `jorch-${registry.id}-push-${name}-${Date.now()}`, command, [`--property=RuntimeMaxSec=${limit / 1000}`]);

// The live groups whose name begins so; null when systemd does not answer.
function named(prefix) {
  const { status, stdout } = systemctl('list-units', '--type=scope', '--all', '--plain', '--no-legend', `${prefix}*.scope`);
  return status === 0 ? stdout.split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/)[0]) : null;
}

// Those of a session, but for those above this attempt (10 is above 9).
function groups(registry, { address, attempt }) {
  const prefix = `jorch-${registry.id}-${address}-`;
  return named(prefix)?.filter((name) => !(parseInt(name.slice(prefix.length)) > attempt)) ?? null;
}

// The addresses that still have one, by one look that stops nothing; null when it cannot be told.
export const living = (registry) => named(`jorch-${registry.id}-S`)?.map((name) => name.split('-')[2]) ?? null;

// Returns once every group of the session, up to the attempt of the caller, is seen gone: a newer one belongs to whoever has
// taken the session since. One that ends by itself meanwhile is not an error.
export async function stop(registry, session) {
  for (const end = Date.now() + 30_000; ; await pause(50)) {
    const found = groups(registry, session);
    if (found?.length === 0) return;
    if (Date.now() > end) refuse('group-alive', `cannot see the processes of ${session.address} gone`);
    if (found) systemctl('stop', ...found);
  }
}
