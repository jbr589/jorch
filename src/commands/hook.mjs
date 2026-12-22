// Called by the hooks of the harness, never by hand. It always exits 0 and prints nothing: the harness would show it to the
// session, or stop it. What could not be recorded is lost: it waits longer than a command does for a registry that is busy.
import { readFileSync } from 'node:fs';
import { caller, notify, openRegistry } from '../registry.mjs';

// The waiting command of the session itself, alone on its line, is not work in progress.
const WAIT = /^\s*(?:\S*\/)?jorch wait(?: --handled \d+)?\s*$/;

const EVENTS = {
  UserPromptSubmit: (tx, session) => tx.run('UPDATE session SET turn = 1 WHERE address = ?', session),
  Stop: (tx, session, { background_tasks: tasks }) => {
    const running = Array.isArray(tasks) ? JSON.stringify(tasks.filter(({ command }) => !WAIT.test(command))) : null;
    tx.run('UPDATE session SET turn = 0, background = ? WHERE address = ?', running, session);
  },
  // Sent instead of `Stop` when the turn ends on an error of the model: the session does not go on by itself.
  StopFailure: (tx, session, { error }) => {
    EVENTS.Stop(tx, session, {});
    const text = `a turn of ${session} ended on an error (${error}): only the human can make it go on, in its window`;
    const next = 'tell the human: jorch resume is refused while the harness lives';
    if (tx.get('SELECT 1 FROM run WHERE session = ?', session)) notify(tx, 'S0', 'turn-failed', session, text, next);
  },
};

export const valid = () => true;
export async function run() {
  try {
    const actor = caller();
    if (!actor.session) return;
    const payload = JSON.parse(readFileSync(0, 'utf8'));
    const registry = openRegistry({ timeout: 25_000 }); // the harness gives some of its hooks 30 seconds
    const { hook_event_name: event, session_id: id, transcript_path: path } = payload;
    registry.write(actor, event, (tx, trace) => {
      trace.object = actor.session;
      // The conversation to resume, and one more to read once the human has cleared the former. Every event gives it: were only its
      // start to do so, and be lost, nobody would see what the human writes there.
      tx.run('UPDATE session SET harness_id = ? WHERE address = ?', id, actor.session);
      tx.run('INSERT INTO transcript VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET path = excluded.path', actor.session, id, path);
      EVENTS[event]?.(tx, actor.session, payload);
    });
    if (event === 'PostToolUse') await (await import('../gates.mjs')).answer(registry, actor, payload);
  } catch {} // nobody can act on it from here
}
