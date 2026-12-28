// Waits for something to give to a session, in the background: started by a hook of the harness, which its exit code 2 wakes
// with what it says. One per session. Once jorch is updated, it goes on with the new code, in the same process: the harness still follows it.
import { existsSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal, refuse } from '../config.mjs';
import { settle } from '../handover.mjs';
import { identity, isAlive } from '../hold.mjs';
import { tellLeftovers } from '../leftovers.mjs';
import { evaluate, render, take } from '../pending.mjs';
import { startDue } from '../push.mjs';
import { caller, isNewer, openRegistry } from '../registry.mjs';
import { showStates } from '../tabs.mjs';

const MARGIN = 60 * 60_000; // ends by itself this long before the harness would end it in silence
const PATIENCE = 60_000; // for a folder whose code is still older than the registry
const KEPT = 'JORCH_WAIT'; // JSON, what it keeps when it replaces itself: its `end`, and `since` when it has met something newer

// Refused while another one lives. A start erases the former one, so what is recorded is of the present attempt.
function listen(registry, actor) {
  registry.write(actor, 'listen', (tx, event) => {
    event.object = actor.session;
    const { listener } = tx.get('SELECT listener FROM session WHERE address = ?', actor.session);
    if (isAlive(listener) && listener !== identity()) refuse('listening', 'another wait lives');
    tx.run('UPDATE session SET listener = ?, deaf_since = NULL WHERE address = ?', identity(), actor.session);
  });
}

export const usage = 'jorch wait [--hook <timeout in seconds>]';
export const options = { hook: { type: 'string' } };
export const valid = (words, { hook = '0' }) => !words.length && /^\d+$/.test(hook);
export async function run(words, { hook }) {
  const actor = caller();
  const kept = JSON.parse(process.env[KEPT] ?? '{}');
  const end = kept.end ?? (hook ? Date.now() + Number(hook) * 1000 - MARGIN : Infinity);
  let { since } = kept;
  // For a hook, the text goes to the error stream, with the exit code that wakes the session.
  const give = (text) => (hook ? void (console.error(text), (process.exitCode = 2)) : text);
  let [registry, listening, later, weekly] = [undefined, false, 0, 0];
  for (;; await pause(1000)) { // no statement is open meanwhile: the others can write
    try {
      registry ??= openRegistry();
      registry.check();
      since = undefined;
      const me = "SELECT state FROM session WHERE address = ? AND attempt = ? AND state <> 'closed'";
      const mine = registry.get(me, actor.session ?? null, actor.attempt ?? null);
      if (!mine) refuse('old-attempt', 'only a session waits, under its present attempt number');
      if (mine.state === 'relieved') return; // without a word: nothing wakes it any more
      listening ||= (listen(registry, actor), true);
      evaluate(registry);
      const items = take(registry, actor, Date.now(), false, true);
      if (items.length) return give(render(items));
      showStates(registry); // the signs of the tabs, of every session: what is due already has gone first
      startDue(registry); // started and not awaited: it delays no item, and it throws nothing, or this wait would end
      // It throws nothing either. With nothing worth telling, or after a failure, it is looked at again an hour later.
      if (Date.now() >= weekly && !tellLeftovers(registry, actor)) weekly = Date.now() + 60 * 60_000;
      // After its own items: this may wait for the end of a group. One that does not end is left alone for a minute.
      if (Date.now() >= later && (await settle(registry)).length) later = Date.now() + 60_000;
      if (Date.now() >= end) return give(render(take(registry, actor, Date.now(), true)) || 'nothing is pending, end your turn');
    } catch (error) {
      // An error of the registry is retried: were it to end, the session would be deaf. A rule ends it, silently for a hook.
      if (!(error instanceof Refusal)) continue;
      // The code of the folder is ahead of its registry: an update was cut, and it is run again.
      if (error.code === 'live-run') continue;
      if (isNewer(error) && !(Date.now() - since > PATIENCE)) {
        registry?.close();
        registry = undefined;
        if (since !== undefined) await pause(1000);
        since ??= Date.now();
        const args = [process.execPath, ...process.execArgv, ...process.argv.slice(1)];
        const env = { ...process.env, [KEPT]: JSON.stringify({ end, since }) }; // no end is null there
        if (existsSync(process.execPath)) process.execve(process.execPath, args, env); // it does not come back, not even where it fails
        continue;
      }
      if (hook || error.code === 'listening') return;
      throw error;
    }
  }
}
