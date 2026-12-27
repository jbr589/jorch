// What the tab of a conversation of OpenCode runs, inside its scope: `node delegate.mjs <state folder> <name>`. It plays in sight the turns
// that commands leave for it, and, on Enter, opens the interface of OpenCode in the same boxes. `q` closes it.
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { quoted, tryOr } from '../config.mjs';
import { FOLLOW_UPS, conversationOf, drop, get, harmless, locked, modelFor, play, put, release, show } from '../delegate.mjs';
import { identity, isAlive } from '../hold.mjs';

const [dir, name] = process.argv.slice(2);
const own = identity();
const { stdin, stdout } = process;
// No control character of another program reaches the terminal, but for ends of lines and tabulations.
const plain = (text) => stripVTControlCharacters(text).replace(/[^\P{Cc}\n\t]/gu, '');
const say = (text) => stdout.write(`${plain(text)}\n`);

let writes = false; // the interface has the terminal
let keys = '';
const mark = () => put(dir, name, 'tab', { process: own, writes });
locked(dir, mark);
process.on('SIGINT', () => {}); // for the interface
for (const signal of ['SIGHUP', 'SIGTERM']) process.on(signal, () => process.exit());
// An answer that a command still waits for stays: that command removes it.
process.on('exit', () => tryOr(() => {
  drop(dir, name, 'tab');
  drop(dir, name, 'turn');
  if (!tryOr(() => isAlive(get(dir, name, 'done')?.waiter ?? null), false)) drop(dir, name, 'done');
}));
stdin.setRawMode?.(true);
stdin.setEncoding('utf8').on('data', (text) => {
  if (text.includes('\u0003')) process.exit();
  keys += text;
});

// OpenCode in sight: what it writes of its work goes to the screen as it comes.
const inSight = (path) => ([command, ...args], limit) => new Promise((resolve) => {
  const out = { stdout: '', stderr: '' };
  const child = spawn(command, args, { cwd: path, env: {}, stdio: ['ignore', 'pipe', 'pipe'] });
  const late = setTimeout(() => {
    out.signal = 'SIGKILL, out of time';
    child.kill('SIGKILL');
  }, limit);
  child.stdout.setEncoding('utf8').on('data', (text) => (out.stdout += text));
  child.stderr.setEncoding('utf8').on('data', (text) => {
    out.stderr += text;
    stdout.write(plain(text));
  });
  const end = (code, signal) => {
    clearTimeout(late);
    resolve({ code, signal, ...out });
  };
  child.on('error', (error) => end(null, error.message)).on('close', (code, signal) => end(code, out.signal ?? signal));
});

// What the human can do now.
function prompt() {
  const held = tryOr(() => conversationOf(dir, name), null);
  if (!held) return say('\n-- q: close this tab.');
  const more = held.sent < FOLLOW_UPS ? `A follow-up: jorch delegate --to ${name} --file <brief> --send` : `Its ${FOLLOW_UPS} follow-ups are sent.`;
  return say(`\n-- Enter: go on in OpenCode. q: close this tab. ${more}`);
}

let last = null; // the last turn that OpenCode has answered

async function turn({ waiter, env, ...what }) {
  Object.assign(process.env, env);
  const { label, commit, model, brief } = what;
  say(`\n== ${name}: ${model} on ${label} at ${commit}\n${quoted(brief)}\n\nPreparing the copy...`);
  const before = tryOr(() => conversationOf(dir, name), null);
  let done;
  try {
    const answer = await play(dir, what, inSight);
    say(`\n== Answer\n${harmless(answer)}`);
    done = { answer };
  } catch (error) {
    say(`\nrefused: ${error.code ?? 'opencode-failed'}: ${error.message}`);
    done = { code: error.code ?? 'opencode-failed', message: error.message };
  }
  const held = tryOr(() => conversationOf(dir, name), null);
  if (held?.answered && (!before?.answered || held.sent > before.sent)) last = what;
  release(dir, name, undefined, { ...done, waiter });
}

// The interface, on the copy of the last turn. A follow-up that has come meanwhile goes first.
async function write() {
  const isFree = locked(dir, () => !get(dir, name, 'turn') && (writes = true, mark(), true));
  if (!isFree) return;
  say('\nPreparing the copy for OpenCode...');
  stdin.setRawMode?.(false);
  stdin.pause(); // the keys are for the interface
  try {
    modelFor(dir, last.label); // the human may have taken the repository out of the setting
    await show(dir, last);
  } catch (error) {
    say(`\nrefused: ${error.code ?? 'opencode-failed'}: ${error.message}`);
  }
  stdin.setRawMode?.(true);
  stdin.resume();
  locked(dir, () => (writes = false, mark()));
  prompt();
}

for (;;) {
  const order = locked(dir, () => {
    const found = get(dir, name, 'turn');
    if (found) {
      drop(dir, name, 'turn');
      const held = conversationOf(dir, name);
      if (held) put(dir, name, 'json', { ...held, holder: own });
    }
    return found;
  });
  if (order) {
    await turn(order);
    keys = ''; // typed while it was at work
    prompt();
    continue;
  }
  const typed = keys;
  keys = '';
  // Under the lock: no turn is left for a tab that closes.
  if (typed.includes('q') && locked(dir, () => !get(dir, name, 'turn') && (drop(dir, name, 'tab'), true))) process.exit();
  if (/[\r\n]/.test(typed) && last) await write();
  await pause(100);
}
