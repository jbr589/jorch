// Waits for something to give to a session, in the background: started by a hook of the harness, which its exit code 2 wakes
// with what it says. One per session.
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal, refuse } from '../config.mjs';
import { settle } from '../handover.mjs';
import { identity, isAlive } from '../hold.mjs';
import { evaluate, render, take } from '../pending.mjs';
import { startDue } from '../push.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { showStates } from '../tabs.mjs';

const MARGIN = 60 * 60_000; // ends by itself this long before the harness would end it in silence

// Refused while another one lives. A start erases the former one, so what is recorded is of the present attempt.
function listen(registry, actor) {
  registry.write(actor, 'listen', (tx, event) => {
    event.object = actor.session;
    const { listener } = tx.get('SELECT listener FROM session WHERE address = ?', actor.session);
    if (isAlive(listener)) refuse('listening', 'another wait lives');
    tx.run('UPDATE session SET listener = ?, deaf_since = NULL WHERE address = ?', identity(), actor.session);
  });
}

export const usage = 'jorch wait [--hook <timeout in seconds>]';
export const options = { hook: { type: 'string' } };
export const valid = (words, { hook = '0' }) => !words.length && /^\d+$/.test(hook);
export async function run(words, { hook }) {
  const actor = caller();
  const end = hook ? Date.now() + Number(hook) * 1000 - MARGIN : Infinity;
  // For a hook, the text goes to the error stream, with the exit code that wakes the session.
  const give = (text) => (hook ? void (console.error(text), (process.exitCode = 2)) : text);
  let [registry, listening, later] = [undefined, false, 0];
  for (;; await pause(1000)) { // no statement is open meanwhile: the others can write
    try {
      registry ??= openRegistry();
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
      // After its own items: this may wait for the end of a group. One that does not end is left alone for a minute.
      if (Date.now() >= later && (await settle(registry)).length) later = Date.now() + 60_000;
      if (Date.now() >= end) return give(render(take(registry, actor, Date.now(), true)) || 'nothing is pending, end your turn');
    } catch (error) {
      // An error of the registry is retried: were it to end, the session would be deaf. A rule ends it, silently for a hook.
      if (!(error instanceof Refusal)) continue;
      if (hook || error.code === 'listening') return;
      throw error;
    }
  }
}
