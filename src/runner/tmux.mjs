// The window of a harness, on a tmux server of the registry. Nothing here sends keys: the harness would take them for the human.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { cleanEnv, refuse, tryOr } from '../config.mjs';
import { temporaryEnv } from '../harness/claude-code.mjs';
import { makeTmp, outsideTmp } from '../temporary.mjs';
import { groupName } from './scope.mjs';

export const available = () => spawnSync('tmux', ['-V'], { env: cleanEnv() }).status === 0;

const FAILURE = 'failure.txt'; // in the folder of a session, until it is read or the session is started again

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
  for (const old of [file, join(out, FAILURE)]) rmSync(old, { force: true });
  const folder = makeTmp(registry, session.address); // without it, as before, but never in the folder of whoever starts
  const temporary = folder ? temporaryEnv(folder) : outsideTmp(registry);
  const text = JSON.stringify({ cwd, command, env: cleanEnv({ ...identity, ...temporary, ...env }) });
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  return file;
}

// Said by the window of a start that failed, before it closes: `what` happened, and the last lines that it shows.
export function leaveFailure({ JORCH_OUT: out }, what) {
  const { TMUX, TMUX_PANE: pane } = process.env;
  const read = { env: { ...cleanEnv(), TMUX }, encoding: 'utf8', timeout: 5000 };
  const seen = (pane && spawnSync('tmux', ['capture-pane', '-p', '-t', pane], read).stdout) || '';
  const last = seen.split('\n').map((line) => line.trim()).filter(Boolean).slice(-5).join(' | ').slice(-500);
  writeFileSync(join(out, FAILURE), last ? `${what}: ${last}` : what, { mode: 0o600 });
}

// Read once, by whoever waits for the start; null when the window has said nothing.
export function takeFailure(registry, { address }) {
  const file = join(outDir(registry, address), FAILURE);
  const found = tryOr(() => readFileSync(file, 'utf8'), null);
  rmSync(file, { force: true });
  return found;
}

const killedFile = (out, attempt) => join(out, `killed-${attempt}`);

// Said by the window of a harness that the system has most likely killed for lack of memory. One that cannot be written says
// nothing: the session is told as any other that ended.
export function leaveKilled({ JORCH_OUT: out, JORCH_ATTEMPT: attempt }) {
  tryOr(() => writeFileSync(killedFile(out, attempt), '', { mode: 0o600 }));
}

export const wasKilled = (registry, { address, attempt }) => existsSync(killedFile(join(registry.dir, 'out', address), attempt));

// What the human reads in the list of windows: the address, then the plan of a run or the name of the session.
const windowName = ({ address, name }) => `${address} ${name}`;

// The process that a window runs, null when the window is gone, or when tmux does not answer.
export function paneOf(registry, session) {
  const target = `=jorch:=${windowName(session)}`;
  const args = ['-L', `jorch-${registry.id}`, 'list-panes', '-t', target, '-F', '#{pane_pid}'];
  const { status, stdout } = spawnSync('tmux', args, { env: cleanEnv(), encoding: 'utf8', timeout: 5000 });
  return status === 0 ? Number.parseInt(stdout, 10) || null : null;
}

// The sign of a tab. A tmux that hangs may answer 0 to a polite signal: it is killed, and the error is read before the status.
export function markTab(registry, session, state) {
  const args = ['-L', `jorch-${registry.id}`, 'set-option', '-w', '-t', `=jorch:=${windowName(session)}`, '@jorch-state', state];
  const { error, status } = spawnSync('tmux', args, { env: cleanEnv(), stdio: 'ignore', timeout: 500, killSignal: 'SIGKILL' });
  return error?.code === 'ETIMEDOUT' ? 'hung' : !error && status === 0 ? 'done' : 'refused';
}

// Attaches the terminal of the caller to the window of this session. A terminal that is inside this tmux already only changes its
// window: attached from there, it would show itself.
export function show(registry, session) {
  const server = `jorch-${registry.id}`;
  const tmux = (args, options) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), ...options }).status;
  // A tmux that hangs must not hold the command for ever; once attached, the human stays as long as they want.
  const select = { stdio: 'ignore', timeout: 2000, killSignal: 'SIGKILL' };
  // A window that version 2a has opened has the name of its group.
  const found = [windowName(session), groupName(registry, session)]
    .find((name) => tmux(['select-window', '-t', `=jorch:=${name}`], select) === 0);
  const inside = basename(process.env.TMUX?.split(',')[0] ?? '') === server;
  const status = found && (inside ? 0 : tmux(['attach-session', '-t', '=jorch'], { stdio: 'inherit' }));
  if (status !== 0) refuse('no-window', `tmux cannot show ${session.address}: run this from a terminal, and see jorch status`);
}

// Returns the command with which the human looks at the window.
export function openWindow(registry, session, command) {
  const server = `jorch-${registry.id}`;
  // tmux may ask systemd to move a new pane into a scope of its own, after the command has entered ours: the harness would then
  // live outside its group. A server that does not know where the user manager is cannot; only the window is told.
  const { XDG_RUNTIME_DIR: bus, ...env } = cleanEnv(outsideTmp(registry)); // the server outlives the session that asks
  const tmux = (...args) => spawnSync('tmux', ['-L', server, '-f', '/dev/null', ...args], { env, encoding: 'utf8', timeout: 5000 });
  const name = windowName(session).replaceAll('#', '##'); // tmux would run the command of a `#(...)`
  const window = ['-d', '-n', name, '-c', '/', '-e', `XDG_RUNTIME_DIR=${bus}`, '--', ...command];
  const main = session.type === 'orchestrator'; // it opens before all the others, which keep their order
  const add = () => tmux('new-window', ...(main ? ['-b', '-t', '=jorch:0'] : ['-t', '=jorch:']), ...window);
  let result = add();
  if (result.status !== 0) result = tmux('new-session', '-s', 'jorch', ...window);
  if (result.stderr?.startsWith('duplicate session')) result = add(); // another start has just made it
  if (result.status !== 0) refuse('no-window', `tmux cannot open a window: ${result.stderr || result.error?.message}`);
  showTabs(registry, main, tmux);
  return `tmux -L ${server} attach`;
}

// The letter of a tab for each type, with its space; an orchestrator has none, its diamond says it.
const TAB_TYPES = { framing: 'F ', run: 'R ', talk: 'T ' };

// The window is open: whatever tmux refuses of its tabs is a warning at most. The type of a session tells an orchestrator, not its
// name, which a plan may have too. All are marked each time: one may have been opened by an earlier version.
function showTabs(registry, main, tmux) {
  for (const row of registry.all("SELECT address, name, type FROM session WHERE state <> 'closed'")) {
    const mark = row.type === 'orchestrator' ? ['@jorch-main', '1'] : ['@jorch-type', TAB_TYPES[row.type]];
    // A window that is gone fails alone; a tmux that hangs is not asked once for each of the others.
    const { error } = tmux('set-option', '-w', '-t', `=jorch:=${windowName(row)}`, ...mark);
    if (error) {
      console.error(`warning: tmux does not answer, so some tabs may not say what their session is: ${error.message}`);
      break;
    }
  }
  // Whoever looks at the former orchestrator goes to the new one; any other tab stays the current one.
  if (main) tmux('if-shell', '-F', '-t', '=jorch:', '#{@jorch-main}', 'select-window -t =jorch:0');
  const { status, stderr, error } = tmux('source-file', join(import.meta.dirname, 'tabs.conf'));
  if (status !== 0) console.error(`warning: tmux refuses a part of the tab bar: ${(stderr || error?.message || '').trim()}`);
}
