// The process group of a session: one systemd user scope per attempt. It holds every descendant, even detached.
import { spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv, refuse } from '../config.mjs';

const systemctl = (...args) =>
  spawnSync('systemctl', ['--user', ...args], { env: cleanEnv(), encoding: 'utf8', timeout: 30_000 });

// The id of the registry is in the name: the sessions of another registry, in a test for example, are out of reach.
export const groupName = (registry, session) => `jorch-${registry.id}-${session.address}-${session.attempt}`;

export const available = () => systemctl('show', '--property=Version').status === 0;

// A process that ignores the polite signal is killed after 5 seconds.
export const wrap = (name, command, more = []) => [
  ...['systemd-run', '--user', '--scope', '--quiet', '--collect', `--unit=${name}`, '--property=TimeoutStopSec=5', ...more, '--'],
  ...command,
];

// For a push: a group that `stop` does not look for, and that the system ends whole after `limit` ms. Its name is new each time, since
// what a hook leaves behind may keep the former one.
export const apart = (registry, name, limit, command) =>
  wrap(`jorch-${registry.id}-push-${name}-${Date.now()}`, command, [`--property=RuntimeMaxSec=${limit / 1000}`]);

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
