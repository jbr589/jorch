// Sends the trunk of a repository to the remote that the human has named. The work is done by the same command with `--apart`, in a group
// of its own, under a lock and limited in time: neither the end of the session that called nor a hook that never ends holds the next one.
// `--due` is the call of T, by a live `jorch wait`.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Refusal, cleanEnv, heldOf, loadAdapters, oneLine, pushOf, refuse, tryOr } from '../config.mjs';
import { CLI, checkCaller, failed, hide, isKnown, push } from '../push.mjs';
import { TOOL, caller, checkOrchestrator, openRegistry } from '../registry.mjs';
import { repoFor } from '../repo.mjs';

const TAKEN = '75'; // what flock ends with when another push holds the lock

export const usage = 'jorch push [<name>] [--first]';
export const options = { first: { type: 'boolean' }, due: { type: 'boolean' }, apart: { type: 'boolean' } };
export const valid = (words, { first, due }) => words.length <= 1 && !(first && due);
// Whatever fails in the call that only shows, in either half, is said to its caller in words: never a stack, never a credential.
export function run(words, flags) {
  const call = {};
  return work(words, flags, call).catch((error) => {
    if (!call.shows) throw error;
    refuse(error instanceof Refusal ? error.code : 'push-failed', hide(error.message));
  });
}

async function work([name], { first, due, apart }, call) {
  const registry = openRegistry();
  const { dir } = registry;
  const actor = due ? TOOL : caller();
  const row = repoFor(registry, actor, name, 'jorch push <name>');
  const { label } = row;
  const setting = tryOr(() => pushOf(dir, label), null); // a wrong one is refused in the work, where it is recorded
  if (setting === undefined) refuse('no-remote', `config.json names no remote for ${label}, under "push": nothing is pushed`);
  const known = setting && isKnown(row, setting, heldOf(dir, label));
  if (!known && actor.session) {
    const main = tryOr(() => checkOrchestrator(registry, actor) ?? true, false);
    if (!main) refuse('first-push', `the first push of ${label} is for the human: jorch push ${label}`);
  }
  const shows = !first && !due && !actor.session && !known; // the call of the human that sends nothing and leaves nothing behind
  call.shows = shows;
  checkCaller(registry, actor, row);
  const minutes = first || shows ? 60 : 10;
  const terminal = !due && !actor.session && Boolean(process.stdin.isTTY);
  if (apart) {
    // Its caller may be stopped with its session: a line that nobody can read any more must not end the push.
    for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
    return push(registry, actor, row, { first, due, terminal, limit: minutes * 60_000 });
  }

  mkdirSync(join(dir, 'push'), { recursive: true, mode: 0o700 });
  const flags = Object.entries({ first, due, apart: true }).filter(([, on]) => on).map(([flag]) => `--${flag}`);
  // Without a terminal of its own, or ssh would ask there for a passphrase, whatever git is told.
  const command = [...(terminal ? [] : ['setsid', '-w']), process.execPath, CLI, 'push', label, ...flags];
  const locked = ['flock', '-n', '-o', '-E', TAKEN, join(dir, 'push', `${label}.lock`), ...command];
  const { JORCH_ADAPTERS: adapters, SSH_AUTH_SOCK, JORCH_SESSION, JORCH_ATTEMPT } = process.env;
  const env = cleanEnv({ JORCH_STATE_DIR: dir, JORCH_ADAPTERS: adapters && resolve(adapters),
    ...(!due && { JORCH_SESSION, JORCH_ATTEMPT }), ...(terminal && { SSH_AUTH_SOCK }) });
  const [start, ...args] = (await loadAdapters()).apart(registry, label, minutes * 60_000, locked);
  const began = Date.now();
  const child = spawn(start, args, { cwd: '/', env, stdio: [terminal ? 'inherit' : 'ignore', 'inherit', 'pipe'] });
  let [last, code, held] = ['', null, ''];
  child.stderr.setEncoding('utf8').on('data', (text) => {
    if (shows) return void (held += text); // shown whole at the end: a credential may come in two pieces
    last = (last + text).slice(-1000);
    process.stderr.write(text);
  });
  await new Promise((done) => child.on('error', (error) => done(last = error.message)).on('close', (ended) => done(code = ended)));
  if (held) {
    const clean = held.split('\n').map(hide).join('\n');
    process.stderr.write(clean);
    last = clean.slice(-1000);
  }
  if ([0, 3].includes(code)) return void (process.exitCode = code); // it has said why itself
  if (code === Number(TAKEN)) refuse('in-progress', `another push of ${label} is under way`);
  const kept = heldOf(dir, label);
  if (kept.began >= began) refuse('stopped', `the push of ${label} was stopped before its end: it had ${minutes} minutes in all`);
  const message = `the push of ${label} could not start: ${oneLine(last)}`;
  if (shows) refuse('no-start', message);
  throw failed(registry, row, kept, { code: 'no-start', message });
}
