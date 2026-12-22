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
export const wrap = (name, command) => [
  ...['systemd-run', '--user', '--scope', '--quiet', '--collect', `--unit=${name}`, '--property=TimeoutStopSec=5', '--'],
  ...command,
];

// The live groups of a session, but for those above this attempt (10 is above 9); null when systemd does not answer.
function groups(registry, { address, attempt }) {
  const prefix = `jorch-${registry.id}-${address}-`;
  const { status, stdout } = systemctl('list-units', '--type=scope', '--all', '--plain', '--no-legend', `${prefix}*.scope`);
  if (status !== 0) return null;
  const names = stdout.split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/)[0]);
  return names.filter((name) => !(parseInt(name.slice(prefix.length)) > attempt));
}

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
