// Called by the hooks of the harness, never by hand. It always exits 0 and prints nothing: the harness would show it to the
// session, or stop it. What could not be recorded is lost: it waits longer than a command does for a registry that is busy, or that an
// update has still to upgrade.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { loadAdapters } from '../config.mjs';
import { MINE } from '../hold.mjs';
import { caller, isNewer, notify, openRegistry } from '../registry.mjs';
import { forget } from '../reserve.mjs';

const PATIENCE = 25_000; // the harness gives some of its hooks 30 seconds
const AGAIN = 'JORCH_HOOK_AGAIN';

// The waiting command of the session itself, alone on its line, is not work in progress.
const WAIT = /^\s*(?:\S*\/)?jorch wait\s*$/;

// However a turn ends: what it received, or could not, starts its delays. No dialog outlives it.
function ended(tx, session, running = null) {
  tx.run('UPDATE session SET turn = 0, background = ?, dialog = NULL WHERE address = ?', running, session);
  tx.run(`UPDATE notice SET since = ? WHERE since IS NULL AND handled = 0 AND ${MINE}`, Date.now(), session, session);
  // A question left open is asked again once: `asks` counts, and the item is written once whatever the number of turns. Not one that
  // the human has answered in words: they talk, and the form does not come back by itself.
  const open = `SELECT 'G' || id AS gate, type FROM gate WHERE session = ? AND state = 'asked' AND tool_use IS NULL AND asks = 1
    AND note IS NULL
    AND NOT EXISTS (SELECT 1 FROM notice WHERE kind = 'gate-unanswered' AND object = 'G' || gate.id)`;
  for (const { gate, type } of tx.all(open, session)) {
    const same = type === 'instruction' ? 'jorch instruct' : 'jorch gate ask';
    const next = `ask ${gate} again, once: the same ${same}, then pass what it prints to the question tool, unchanged`;
    notify(tx, session, 'gate-unanswered', gate, `${gate} (${type}) has no answer`, next);
  }
}

// A turn that ended otherwise than by itself: the session does not go on alone. The orchestrator is told of a live run. Elsewhere
// the human is there, and is told only of an error where a key pays, which may be why.
function failed(tx, session, how, error = false) {
  const open = "SELECT 1 FROM notice WHERE kind = 'turn-failed' AND object = ? AND handled = 0"; // told once
  const row = tx.get(`SELECT key_file, nullif(background, '[]') AS background, EXISTS (SELECT 1 FROM run
    WHERE session = address AND live = 1) AS live FROM session WHERE address = ?`, session);
  // The harness lists nothing here. What the last turn named works on when the human stops this one, which may have started more.
  ended(tx, session, error ? null : row.background);
  const key = error && row.key_file;
  if (!(row.live || key) || tx.get(open, session)) return;
  const check = key ? `, paid by the key of ${key}: check that it is valid, under its limit, and has purchased credit. Only` : ': only';
  const text = `a turn of ${session} ${how}${check} the human can make it go on, in its window`;
  const next = row.live ? 'tell the human: jorch resume is refused while the harness lives' : `jorch show ${session}`;
  notify(tx, row.live ? 'S0' : 'H', 'turn-failed', session, text, next);
}

const EVENTS = {
  SessionStart: (tx, session, { source }) => {
    if (!['compact', 'clear'].includes(source)) return;
    // Its context is no longer full: given this again before its next answer tells the size, it would hand over for nothing.
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'context' AND recipient = ?", session);
    forget(tx, session);
  },
  // What was said of a former turn is over at once: this one may fail too before anything looks.
  UserPromptSubmit: (tx, session) => {
    tx.run('UPDATE session SET turn = 1, dialog = NULL, deaf_since = NULL WHERE address = ?', session);
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'turn-failed' AND object = ?", session);
  },
  Stop: (tx, session, { background_tasks: tasks }) => {
    ended(tx, session, Array.isArray(tasks) ? JSON.stringify(tasks.filter(({ command }) => !WAIT.test(command))) : null);
  },
  // Both sent instead of `Stop`: on an error of the model, and when the human stops the turn.
  StopFailure: (tx, session, { error }) => failed(tx, session, `ended on an error (${error})`, true),
  Interrupt: (tx, session, { reason }) => failed(tx, session, `was stopped by the human (${reason})`),
  // The harness shows the human a permission or a question.
  PermissionRequest: (tx, session, { tool_name: tool }) =>
    tx.run('UPDATE session SET dialog = ? WHERE address = ?', JSON.stringify({ tool, since: Date.now() }), session),
  PostToolUse: (tx, session) => tx.run('UPDATE session SET dialog = NULL WHERE address = ?', session), // the question tool only
};

// The events that come once a turn is over, or before the next one: what its calls have written is there. Not at a compaction,
// which may come in the middle of one.
const turnOver = (event, source) => ['Stop', 'StopFailure'].includes(event) || event === 'SessionStart' && source !== 'compact';

async function open() {
  for (const end = Date.now() + PATIENCE; ; await pause(200)) {
    try {
      return openRegistry({ timeout: Math.max(end - Date.now(), 0) });
    } catch (error) {
      if (error.code !== 'live-run' || Date.now() >= end) throw error;
    }
  }
}

export const valid = () => true;
export async function run() {
  let input;
  try {
    const actor = caller();
    if (!actor.session) return;
    // Before the input, which an update may follow: loaded after it, they would be those of another version, beside this one.
    const [{ prove }, { answer }] = [await import('../pending.mjs'), await import('../gates-answer.mjs')];
    const [{ heard }, { typedByHuman }] = [await import('../decide.mjs'), await loadAdapters()];
    input = readFileSync(0, 'utf8');
    const payload = JSON.parse(input);
    const registry = await open();
    const { hook_event_name: event, session_id: id, transcript_path: path, source } = payload;
    // Before the event: it looks at which gates are still open.
    prove(registry, turnOver(event, source) ? actor.session : null);
    registry.write(actor, event, (tx, trace) => {
      trace.object = actor.session;
      // Which conversations `/clear` began in this window: nothing in them says it, and their cost is this session's.
      if (event === 'SessionStart') trace.detail = { source, conversation: id };
      // The conversation to resume, and one more to read once the human has cleared the former. Every event gives it: were only its
      // start to do so, and be lost, nobody would see what the human writes there.
      tx.run('UPDATE session SET harness_id = ? WHERE address = ?', id, actor.session);
      tx.run('INSERT INTO transcript VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET path = excluded.path', actor.session, id, path);
      // `jorch eta` ends the wait for a trial at the words of the human that have led to another work.
      if (event === 'UserPromptSubmit' && typedByHuman(payload.prompt, heard(tx, actor.session)[1])) trace.detail = { typed: true };
      EVENTS[event]?.(tx, actor.session, payload);
    });
    if (event === 'PostToolUse') answer(registry, actor, payload);
  } catch (error) { // nobody can act on it from here
    // Updated meanwhile: the new code records it, once.
    if (!isNewer(error) || process.env[AGAIN]) return;
    const [args, env] = [[...process.execArgv, ...process.argv.slice(1)], { ...process.env, [AGAIN]: '1' }];
    spawnSync(process.execPath, args, { input, env, stdio: ['pipe', 'ignore', 'ignore'] });
  }
}
