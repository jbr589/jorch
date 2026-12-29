// The two acts of a trial: the run shows it with `jorch trial`, the human runs it with `jorch try`.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { oneLine, refuse, shown } from './config.mjs';
import { inFlight } from './git.mjs';
import { lapseFormer, mergeable, refuseUnjudged } from './gates-about.mjs';
import { obstacle } from './gates-ask.mjs';
import { heirOf } from './lifecycle.mjs';
import { notify, openRegistry } from './registry.mjs';
import { refOf } from './repo.mjs';
import { screened, textIn } from './secrets.mjs';
import { commandLine, openTrial, openTrials, tryCommand } from './trials.mjs';

// The limits of the file, so that the whole message is read at a glance.
const [POINTS, WORDS, COMMAND, LENGTH] = [3, 20, 300, 200];
const EXPECTED = `{ "run": [command, arguments...], "look": [one to ${POINTS} points], "note": optional }: at most ${WORDS} words \
in "run" and ${COMMAND} characters in all of them, ${LENGTH} characters for each point and for the note, each in one line`;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isLine = (value) => isText(value) && value.length <= LENGTH && !/[\r\n]/.test(value);

// The content of the file of a trial: { run, look, note }.
function trialFile(file) {
  const text = textIn(file);
  const bad = (why) => refuse('bad-trial', `${file} ${why}: it must be ${EXPECTED}`);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    bad('is not JSON');
  }
  const { run, look, note, ...more } = Object(value);
  const extra = Object.keys(more);
  if (Array.isArray(value) || extra.length) bad(extra.length ? `has ${extra.join(', ')}` : 'is not an object');
  const words = Array.isArray(run) && run.length >= 1 && run.length <= WORDS && run.every(isText);
  if (!words || run.join(' ').length > COMMAND) bad('has a wrong "run"');
  if (!Array.isArray(look) || look.length < 1 || look.length > POINTS || !look.every(isLine)) bad('has a wrong "look"');
  if (note !== undefined && !isLine(note)) bad('has a wrong "note"');
  [...run, ...look, note ?? ''].forEach((one) => screened(one, `a text of ${file}`)); // each may be written escaped
  return { run, look, ...(note !== undefined && { note }) };
}

// What the run says to the human. No control character of the file reaches their screen.
function message(tx, run, session, { run: words, look, note }) {
  return [
    `To try, ${session} (${refOf(tx, run)}):`, '', `    ${tryCommand(session)}`, '',
    ...look.map((point) => `- ${shown(point)}`), ...(note ? [shown(note)] : []), `It runs: ${shown(commandLine(words))}`,
  ].join('\n');
}

// Records the trial of the head of the run, and returns the message. Refused wherever the question of the acceptance would be.
export function showTrial(registry, actor, file) {
  const what = trialFile(file);
  return registry.write(actor, 'trial', (tx, event) => {
    const { run, head } = mergeable(tx, actor);
    const { session } = actor;
    const about = { type: 'acceptance', session, plan: run.plan, revision: run.revision, target: run.name, repo: run.repo };
    const why = obstacle(tx, about);
    if (why) refuse(...why);
    refuseUnjudged(tx.get(`SELECT id FROM gate WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND subject = ?
      AND tool_use IS NOT NULL`, session, head));
    const open = tx.get("SELECT * FROM trial WHERE session = ? AND state = 'open' AND merge IS NULL", session);
    const said = JSON.stringify(what);
    const same = open?.head === head && open.what === said;
    if (!same) {
      lapseFormer(tx, actor, head);
      if (open) tx.run("UPDATE trial SET state = 'dropped' WHERE id = ?", open.id);
      tx.run('INSERT INTO trial (session, plan, head, what) VALUES (?, ?, ?, ?)', session, run.plan, head, said);
    }
    // Not tried: the event names the session, so that `jorch eta` waits from here again if something has ended the former wait, a
    // command that could not start or a check say. A wait that still runs is counted once, from its first event.
    if (!same || open.tried_at === null) {
      tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
      event.object = session;
    }
    return message(tx, run, session, what);
  });
}

// What waits for a trial, in one line for each.
const waiting = (tx) => openTrials(tx).filter(({ tried_at: at }) => at === null)
  .map((row) => `${tryCommand(row.session)}  (${refOf(tx, row)}) since ${new Date(row.at).toISOString()}`);

// The trial that `address` names, whoever has its job now.
function toTry(registry, address) {
  const known = registry.get('SELECT 1 FROM session WHERE address = ?', address);
  const session = known ? heirOf(registry, address) : address;
  const trial = openTrial(registry, session);
  if (trial) return trial;
  const rows = waiting(registry);
  const list = rows.length ? `Trials that wait: ${rows.join('; ')}` : 'No trial waits';
  const gone = 'nothing was shown there, or it has been judged, its branch has moved on, its go is withdrawn, or its run has ended';
  return refuse('no-trial', `nothing is to be tried in ${address}: ${gone}. ${list}`);
}

// Runs the command on the terminal of the human, without a limit of time. Ctrl+C stops it, and not jorch: it is how a server ends.
// Returns how it ended: { error } when it could not start.
async function play([command, ...args], cwd) {
  const state = mkdtempSync(join(tmpdir(), 'jorch-try-')); // a trial of jorch itself must never open the registry of the human
  const env = { ...process.env, JORCH_STATE_DIR: state };
  for (const given of ['JORCH_SESSION', 'JORCH_ATTEMPT', 'JORCH_OUT', 'JORCH_ADAPTERS', 'CLAUDE_ENV_FILE']) delete env[given];
  let interrupted = false;
  // Left there once the command is over: a second Ctrl+C must not lose the record of the trial.
  process.on('SIGINT', () => (interrupted = true));
  try {
    const { code, signal, error } = await new Promise((resolve) => {
      const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
      child.on('error', (failure) => resolve({ error: failure })).on('exit', (status, by) => resolve({ code: status, signal: by }));
    });
    if (error) return { error };
    return { ...(signal ? { signal } : { code }), ...((interrupted || signal === 'SIGINT') && { interrupted: true }) };
  } catch (error) {
    return { error };
  } finally {
    try {
      rmSync(state, { recursive: true, force: true });
    } catch (error) {
      console.error(`warning: ${state} is not removed: ${oneLine(error.message)}`);
    }
  }
}

const ending = ({ code, signal }) => (signal ? `ended by ${signal}` : `exit code ${code}`);

// Records how a trial went, and tells its run: only for the trial that was run, if it still counts.
function record(actor, { id }, how) {
  const registry = openRegistry({ timeout: 30_000 });
  return registry.write(actor, 'try', (tx, event) => {
    const { session } = tx.get('SELECT session FROM trial WHERE id = ?', id);
    const trial = openTrial(tx, session);
    if (trial?.id !== id) return null;
    const about = `${session} (plan ${refOf(tx, trial)}), commit ${trial.head.slice(0, 12)}`;
    event.object = session;
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
    if (how.error) {
      const why = `the command of the trial of ${about} cannot start: ${oneLine(how.error.message)}`;
      const next = 'correct it, then show it again: jorch trial --file <json>';
      notify(tx, session, 'tried', session, why, next);
      return session;
    }
    tx.run('UPDATE trial SET tried_at = ?, tried = ? WHERE id = ?', Date.now(), JSON.stringify(how), id);
    const fine = how.code === 0 || how.interrupted;
    const next = fine ? 'ask the acceptance: jorch gate ask acceptance'
      : 'look at why it ended so before you ask; then jorch gate ask acceptance, or correct it and jorch trial again';
    const ended = `${ending(how)}${how.interrupted ? ', after Ctrl+C' : ''}`;
    notify(tx, session, 'tried', session, `the human has tried ${about}: ${ended}`, next);
    return session;
  });
}

// The act of the human: shows what to look at, runs the recorded command in the worktree of the run, records that they have tried.
// Without an address, lists the trials that wait. `registry` is closed while the command runs: it may last for hours.
export async function tryTrial(registry, actor, address) {
  if (actor.session || process.env.JORCH_SESSION) {
    refuse('human-only', 'only the human tries a work, in a terminal of their own, never a session nor a ! command in its window');
  }
  if (address === undefined) return waiting(registry).join('\n') || 'no trial waits';
  const trial = toTry(registry, address);
  const worktree = registry.get('SELECT * FROM worktree WHERE session = ?', trial.session);
  const { files } = inFlight(trial.repo, worktree, registry.get('SELECT trunk FROM repo WHERE path = ?', trial.repo).trunk, false);
  if (files.length) {
    refuse('dirty-worktree', `files not committed in ${worktree.path}, which would not be merged: ${files.join(', ')}`);
  }
  const { run, look, note } = JSON.parse(trial.what);
  console.log([...look.map((point) => `- ${shown(point)}`), ...(note ? [shown(note)] : []), '',
    shown(`${commandLine(run)}  (in ${worktree.path})`)].join('\n'));
  registry.close();
  const how = await play(run, worktree.path);
  const session = record(actor, trial, how);
  if (how.error) {
    process.exitCode = 1;
    const told = session ? `. ${session} is told` : '';
    return `the command cannot start: ${shown(oneLine(how.error.message))}. Nothing is recorded as tried${told}`;
  }
  if (!session) {
    const moved = 'the branch, the go or the run has changed meanwhile';
    return `${ending(how)}. Nothing is recorded, since ${moved}: see jorch try`;
  }
  return `${ending(how)}. Recorded: the question is in the window of the run, jorch show ${session}`;
}
