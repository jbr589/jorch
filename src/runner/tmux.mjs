// The window of a harness, on a tmux server of the registry. Nothing here sends keys: the harness would take them for the human.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanEnv, refuse } from '../config.mjs';
import { groupName } from './scope.mjs';

export const available = () => spawnSync('tmux', ['-V'], { env: cleanEnv() }).status === 0;

// The folder of a session, outside its worktree.
export function outDir(registry, address) {
  const dir = join(registry.dir, 'out', address);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

// What the pane runs. The arguments, which hold the prompt, and the environment stay out of the process list and of the length
// limit of tmux. `env` is the whole environment of the harness: a tmux server keeps the one of whoever started it.
export function launchFile(registry, session, { cwd, command, env = {} }) {
  const out = outDir(registry, session.address);
  const file = join(out, `launch-${session.attempt}.json`);
  const identity = { JORCH_SESSION: session.address, JORCH_ATTEMPT: String(session.attempt) };
  Object.assign(identity, { JORCH_STATE_DIR: registry.dir, JORCH_OUT: out });
  if (process.env.JORCH_ADAPTERS) identity.JORCH_ADAPTERS = resolve(process.env.JORCH_ADAPTERS);
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify({ cwd, command, env: cleanEnv({ ...identity, ...env }) }), { mode: 0o600, flag: 'wx' });
  return file;
}

// Attaches the terminal of the caller to the window of this attempt.
export function show(registry, session) {
  const select = ['-L', `jorch-${registry.id}`, 'select-window', '-t', `=jorch:=${groupName(registry, session)}`];
  const { status } = spawnSync('tmux', [...select, ';', 'attach-session', '-t', '=jorch'], { env: cleanEnv(), stdio: 'inherit' });
  if (status !== 0) refuse('no-window', `tmux cannot show ${session.address}: run this from a terminal, and see jorch status`);
}

// Returns the command with which the human looks at the window.
export function openWindow(registry, session, command) {
  const server = `jorch-${registry.id}`;
  // tmux may ask systemd to move a new pane into a scope of its own, after the command has entered ours: the harness would then
  // live outside its group. A server that does not know where the user manager is cannot; only the window is told.
  const { XDG_RUNTIME_DIR: bus, ...env } = cleanEnv();
  const tmux = (...args) => spawnSync('tmux', ['-L', server, '-f', '/dev/null', ...args], { env, encoding: 'utf8', timeout: 5000 });
  const window = ['-d', '-n', groupName(registry, session), '-c', '/', '-e', `XDG_RUNTIME_DIR=${bus}`, '--', ...command];
  let result = tmux('new-window', '-t', '=jorch:', ...window);
  if (result.status !== 0) result = tmux('new-session', '-s', 'jorch', ...window);
  if (result.status !== 0) refuse('no-window', `tmux cannot open a window: ${result.stderr || result.error?.message}`);
  return `tmux -L ${server} attach`;
}
