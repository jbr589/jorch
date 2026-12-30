#!/usr/bin/env node
// `jorch-heavy <command> [arguments]`: the command runs where it is called, once its turn has come among the heavy works of the machine.
// All after the first word belongs to the command. It refuses only no command, and words that hold a secret, since they are recorded.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { HEAVY_DELAY, Refusal, oneLine, shellQuote, stateDir } from './config.mjs';
import { groupOf } from './git.mjs';
import { takePlace, warn, yieldSelf } from './heavy.mjs';
import { TOOL, openRegistry } from './registry.mjs';
import { screened } from './secrets.mjs';

const words = process.argv.slice(2);
const session = /^S\d+$/.test(process.env.JORCH_SESSION) ? process.env.JORCH_SESSION : null;
const command = words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word))).join(' ');
const dir = stateDir();
const say = (text) => process.stderr.write(`jorch-heavy: ${text}\n`);

process.stderr.on('error', () => {}); // whoever read it is gone: the command goes on

// By the rights of nobody: a session that has lost its own, or that an instruction holds back, runs its command all the same.
function record(place, act, detail) {
  if (!place.recorded) return;
  try {
    const registry = openRegistry({ dir });
    try {
      registry.write(TOOL, act, (tx, event) => {
        event.detail = { session, command, waited: place.facts.waited, ...detail };
      });
    } finally {
      registry.close();
    }
  } catch (error) {
    warn(`jorch has not recorded this command: ${oneLine(error.message)}`);
  }
}

// The code of the command, with why when it did not end by itself. Its group is stopped by whoever waits for this.
const play = (place, halted) => new Promise((resolve) => {
  halted((signal) => resolve({ code: 128 + constants.signals[signal] }));
  const late = () => resolve({ code: 124, why: `killed after 60 minutes, with all that it had started: ${oneLine(command)}` });
  const missing = (error) => resolve({ code: 127, why: `cannot start: ${oneLine(error.message)}` });
  setTimeout(late, HEAVY_DELAY).unref();
  try {
    yieldSelf();
    const env = { ...process.env, ...place.mark };
    const child = spawn(words[0], words.slice(1), { env, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
    child.on('error', missing);
    child.on('exit', (code, signal) => resolve({ code: signal ? 128 + constants.signals[signal] : code }));
    if (child.pid) place.started(groupOf(child.pid));
  } catch (error) {
    missing(error);
  }
});

async function main() {
  let received;
  let halt = () => {};
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => halt(received ??= signal));
  const place = await takePlace(dir, { kind: 'command', session, command, over: () => received !== undefined });
  if (received) { // while it waited, or just as its turn came
    await place?.leave();
    return 128 + constants.signals[received];
  }
  const began = Date.now();
  record(place, 'heavy', place.facts);
  const { code, why } = await play(place, (act) => { halt = act; });
  const [lasted, cpu] = [Date.now() - began, place.cpu()];
  await place.leave();
  if (why) say(why);
  record(place, 'heavy-ended', { lasted, code, cpu });
  return code;
}

if (!words.length) {
  console.error('usage: jorch-heavy <command> [arguments]');
  process.exit(2);
}
try {
  for (const word of words) screened(word, 'an argument');
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(`refused: ${error.code}: ${error.message}`);
  process.exit(3);
}
process.exit(await main());
