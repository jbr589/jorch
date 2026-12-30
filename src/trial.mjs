// The acts of a trial: the run shows it with `jorch trial`; the human runs it with `jorch try`, puts it off, and ends one that is
// left after its merge, in a terminal or by words to the orchestrator.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAdapters, oneLine, readProject, refuse, shown } from './config.mjs';
import { heard } from './decide.mjs';
import { foresee } from './foresee.mjs';
import { atCommit, commitOf, inFlight, observeMerge } from './git.mjs';
import { takeBack } from './gates-withdraw.mjs';
import { lapseFormer, mergeable, refuseUnjudged } from './gates-about.mjs';
import { obstacle } from './gates-ask.mjs';
import { heirOf } from './lifecycle.mjs';
import { checkOrchestrator, notify, openRegistry } from './registry.mjs';
import { projectOf, refOf } from './repo.mjs';
import { screened, textIn } from './secrets.mjs';
import { actOf, commandLine, idleLine, idleTrials, lastQuestion, mergedTrial, momentFor, openTrial, openTrials, tryCommand,
  waitingTrial } from './trials.mjs';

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
function message(tx, run, session, moment, { run: words, look, note }) {
  const head = moment === 'after' ? 'To try after the merge, when you want' : 'To try';
  return [
    `${head}, ${session} (${refOf(tx, run)}):`, '', `    ${tryCommand(session)}`, '',
    ...look.map((point) => `- ${shown(point)}`), ...(note ? [shown(note)] : []), `It runs: ${shown(commandLine(words))}`,
  ].join('\n');
}

// Records the trial of the head of the run, and returns the message. Refused wherever the question of the acceptance would be.
export function showTrial(registry, actor, file) {
  const what = trialFile(file);
  return registry.write(actor, 'trial', (tx, event) => {
    const { run, head, moment } = mergeable(tx, actor);
    const { session } = actor;
    const about = { type: 'acceptance', session, plan: run.plan, revision: run.revision, target: run.name, repo: run.repo };
    const why = obstacle(tx, about);
    if (why) refuse(...why);
    refuseUnjudged(tx.get(`SELECT id FROM gate WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND subject = ?
      AND tool_use IS NOT NULL`, session, head));
    const open = tx.get("SELECT * FROM trial WHERE session = ? AND state = 'open' AND merge IS NULL", session);
    const said = JSON.stringify(what);
    const same = open?.head === head && open.what === said;
    // Its command may have changed since a try that ended badly: the same file is then to be tried again.
    const red = same && open.tried !== null && endedBadly(JSON.parse(open.tried));
    if (red) tx.run('UPDATE trial SET at = ?, tried_at = NULL, tried = NULL WHERE id = ?', Date.now(), open.id);
    if (!same) {
      lapseFormer(tx, actor, head);
      if (open) tx.run("UPDATE trial SET state = 'dropped' WHERE id = ?", open.id);
      tx.run('INSERT INTO trial (session, plan, head, what) VALUES (?, ?, ?, ?)', session, run.plan, head, said);
    }
    // Not tried: the event names the session, so that `jorch eta` waits from here again if something has ended the former wait, a
    // command that could not start or a check say. A wait that still runs is counted once, from its first event.
    // One that is put off stays so when it is only shown again. After the merge, nobody waits for it.
    if (moment === 'before' && (!same || red || open.tried_at === null && open.later_at === null)) {
      tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
      event.object = session;
    }
    return message(tx, run, session, moment, what);
  });
}

// Whether a try that has ended so says that something is wrong. Words of the human say nothing of the kind.
const endedBadly = ({ words, code, interrupted }) => words === undefined && code !== 0 && !interrupted;

// What waits for a trial, in one line for each.
const waiting = (tx) => openTrials(tx).filter((row) => waitingTrial(tx, row.session))
  .map((row) => `${tryCommand(row.session)}  (${refOf(tx, row)}) since ${new Date(row.at).toISOString()}`);

// Whoever has the job of `address` now; `address` itself when nobody had it.
const holderNow = (tx, address) => (tx.get('SELECT 1 FROM session WHERE address = ?', address) ? heirOf(tx, address) : address);

// The trial that `address` names, whoever has its job now: the one before a merge first, then the one left after it.
function toTry(registry, address) {
  const session = holderNow(registry, address);
  const open = openTrial(registry, session);
  if (open && momentFor(registry, open) === 'before') return open;
  const merged = mergedTrial(registry, session);
  if (merged) return merged;
  if (open) refuse('no-trial', `the trial of ${address} comes after the merge: try it once ${session} has merged`);
  const rows = waiting(registry);
  const list = rows.length ? `Trials that wait: ${rows.join('; ')}` : 'No trial waits';
  const gone = 'nothing was shown there, or it has been judged, its branch has moved on, its go is withdrawn, or its run has ended';
  return refuse('no-trial', `nothing is to be tried in ${address}: ${gone}. ${list}`);
}

// Runs the command on the terminal of the human, without a limit of time. Ctrl+C stops it, and not jorch: it is how a server ends.
// `given`: the empty state folder of its checkout, when it has one. Returns how it ended: { error } when it could not start.
async function play([command, ...args], cwd, given) {
  const state = given ?? mkdtempSync(join(tmpdir(), 'jorch-try-')); // a trial of jorch itself must never open the registry of the human
  const env = { ...process.env, JORCH_STATE_DIR: state };
  for (const one of ['JORCH_SESSION', 'JORCH_ATTEMPT', 'JORCH_OUT', 'JORCH_ADAPTERS', 'CLAUDE_ENV_FILE']) delete env[one];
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
      if (!given) rmSync(state, { recursive: true, force: true }); // else it goes with its checkout
    } catch (error) {
      console.error(`warning: ${state} is not removed: ${oneLine(error.message)}`);
    }
  }
}

const ending = ({ code, signal }) => (signal ? `ended by ${signal}` : `exit code ${code}`);
const cannotStart = ({ error }) => `the command cannot start: ${shown(oneLine(error.message))}. Nothing is recorded as tried`;
const points = ({ look, note }) => [...look.map((point) => `- ${shown(point)}`), ...(note ? [shown(note)] : []), ''];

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
    const next = !endedBadly(how) ? 'ask the acceptance: jorch gate ask acceptance'
      : 'look at why it ended so before you ask; then jorch gate ask acceptance, or correct it and jorch trial again';
    const ended = `${ending(how)}${how.interrupted ? ', after Ctrl+C' : ''}`;
    notify(tx, session, 'tried', session, `the human has tried ${about}: ${ended}`, next);
    return session;
  });
}

// Refused when a merge of this commit has landed without being written yet, its call killed for instance, or when git cannot tell.
function checkNotLanded(tx, { session, head, repo }) {
  const { trunk } = tx.get('SELECT trunk FROM repo WHERE path = ?', repo);
  const { base } = tx.get('SELECT base FROM worktree WHERE session = ?', session);
  const sql = 'SELECT "merge" FROM integration WHERE session = ? AND head = ?';
  for (const { merge } of tx.all(sql, session, head)) {
    const seen = observeMerge({ repo, trunk, base, head, merge });
    if (seen === 'unknown') refuse('unknown', `git cannot tell whether the work of ${session} is on ${trunk}: nothing is put off`);
    if (seen !== 'absent') refuse('already-merged', `the work of ${session} is on ${trunk} already: nothing waits for its trial`);
  }
}

// The yes that the human has given to merge this commit, judged or not yet, is over: putting its trial off is their last word. A
// landing under way looks for that yes again in the transaction that moves the trunk. Returns its gate, if there was one.
function endYes(tx, trial) {
  const gate = lastQuestion(tx, trial, trial.head);
  const act = gate?.state === 'asked' ? actOf(gate) : gate?.decision;
  if (!['accept', 'merge-untried'].includes(act)) return undefined;
  if (gate.state === 'asked') tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
  else takeBack(tx, gate.id);
  return `G${gate.id}`;
}

// The human puts off a trial needed before its merge: nothing runs, and the run is not woken, since it has nothing to do.
function putOff(registry, actor, { session }, why) {
  const words = oneLine(why ?? '').trim();
  if (words) screened(words, 'your reason');
  return registry.write(actor, 'put-off', (tx, event) => {
    const trial = openTrial(tx, session);
    // Also when `jorch try` has found the trial of a former merge: the one of the new commit holds no merge back.
    if (trial && momentFor(tx, trial) !== 'before') {
      const why = `the trial of ${session} (plan ${refOf(tx, trial)}) comes after the merge`;
      refuse('no-trial', `${why}: the merge does not wait for it, so nothing is put off`);
    }
    if (!trial) refuse('already-merged', `the work of ${session} is merged: nothing waits for its trial`);
    if (trial.tried_at !== null) {
      refuse('already-tried', `the work of ${session} has been tried: answer the question in its window, jorch show ${session}`);
    }
    checkNotLanded(tx, trial);
    const ended = endYes(tx, trial);
    tx.run('UPDATE trial SET later_at = ifnull(later_at, ?), later = ? WHERE id = ?', Date.now(), words || null, trial.id);
    event.object = session;
    const over = ended ? ` Your yes to merge it (${ended}) is taken back.` : '';
    return `the trial of ${session} (plan ${refOf(tx, trial)}) is put off. Its work waits, without being merged.${over} To merge it \
without a trial, tell ${session} so in its window`;
  });
}

// Before the merge: a branch that has waited may no longer merge. `jorch try` ends the putting off, and then says so to the run when
// the merge would refuse its commit for a conflict or for missing tests.
function ready(registry, actor, trial) {
  const { session, head, repo, revision } = trial;
  const run = registry.get('SELECT * FROM run WHERE session = ? AND live = 1', session);
  const { trunk } = registry.get('SELECT trunk FROM repo WHERE path = ?', repo);
  const { attempt } = registry.get('SELECT attempt FROM session WHERE address = ?', session);
  const no = foresee(registry, { id: run.id, session, repo, trunk, revision }, head, attempt);
  if (no || trial.later_at !== null) {
    registry.write(actor, 'put-off-over', (tx, event) => {
      if (trial.later_at !== null) event.object = session;
      tx.run('UPDATE trial SET later_at = NULL, later = NULL WHERE id = ?', trial.id);
      if (!no) return;
      tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
      const why = `the human cannot try ${session} (plan ${refOf(tx, trial)}): ${no.message}`;
      const next = 'bring your branch up to date with the trunk, have it checked and reviewed, then show the trial again: jorch trial';
      notify(tx, session, 'tried', session, why, next);
    });
  }
  if (no) throw no;
}

const VERDICTS = { good: 'good', bad: 'bad', drop: 'dropped', dropped: 'dropped' };

// Ends a trial left after its merge. A bad one reverts nothing: the orchestrator is told, to propose a correction at once.
function endTrial(tx, { id }, verdict, words) {
  const trial = tx.get("SELECT * FROM trial WHERE id = ? AND state = 'open' AND merge IS NOT NULL", id);
  if (!trial) refuse('no-trial', 'this trial has been ended or replaced meanwhile: see jorch try');
  tx.run('UPDATE trial SET state = ?, words = ? WHERE id = ?', verdict, words || null, id);
  if (verdict !== 'bad') return;
  const plan = tx.get('SELECT * FROM plan WHERE id = ?', trial.plan);
  const said = words ? `: "${oneLine(words)}"` : ', without a word of why';
  const what = `the human has tried plan ${refOf(tx, plan)}, merged by ${trial.session}, and says it is bad${said}`;
  const next = 'propose at once a small task or a framing that corrects it, as for any need; nothing is reverted by itself';
  notify(tx, 'S0', 'trial-bad', trial.session, what, next);
}

// After the merge: the command runs on the tip of the trunk, not on the merge, in a checkout of its own that is removed afterwards.
// `answer` asks the human on their terminal; without one, the trial stays.
async function playMerged(registry, actor, trial, answer) {
  const { session, repo } = trial;
  const what = JSON.parse(trial.what);
  const { trunk } = registry.get('SELECT trunk FROM repo WHERE path = ?', repo);
  const tip = commitOf(repo, `refs/heads/${trunk}`);
  const { prepare } = readProject(repo, tip, projectOf(registry, repo, tip));
  console.log([...points(what), shown(`${commandLine(what.run)}  (on ${trunk} at ${tip.slice(0, 12)})`)].join('\n'));
  const { dir } = registry;
  registry.close();
  const checkout = { repo, dir, commit: tip, prepare, interruptible: true };
  const how = await atCommit(checkout, ({ path, state }) => play(what.run, path, state));
  if (how.error) {
    process.exitCode = 1;
    return cannotStart(how);
  }
  openRegistry({ timeout: 30_000 }).write(actor, 'try', (tx, event) => {
    event.object = session;
    const sql = "UPDATE trial SET tried_at = ?, tried = ? WHERE id = ? AND state = 'open'";
    tx.run(sql, Date.now(), JSON.stringify(how), trial.id);
  });
  const said = answer && (await answer('good, bad, drop or later? ')).trim();
  const [, word = '', why = ''] = /^(\S+)\s*([^]*)$/.exec(said ?? '') ?? [];
  const verdict = VERDICTS[word.toLowerCase()];
  if (!verdict) {
    return `${ending(how)}. Kept in the list: to end it, ${tryCommand(session)} again in a terminal, or tell the orchestrator`;
  }
  const words = oneLine(why).trim();
  if (words) screened(words, 'your reason');
  openRegistry({ timeout: 30_000 }).write(actor, 'trial-end', (tx, event) => {
    event.object = session;
    endTrial(tx, trial, verdict, words);
  });
  return `${ending(how)}. Recorded: ${verdict}`;
}

// The act of the human: shows what to look at, runs the recorded command, records that they have tried. Before the merge it runs in
// the worktree of the run. Without an address, lists the trials. `later`, the reason if any, puts the trial off instead. `registry`
// is closed while the command runs: it may last for hours.
export async function tryTrial(registry, actor, address, { later, answer } = {}) {
  if (actor.session || process.env.JORCH_SESSION) {
    refuse('human-only', 'only the human tries a work, in a terminal of their own, never a session nor a ! command in its window');
  }
  if (address === undefined) {
    const lines = [...waiting(registry), ...idleTrials(registry).map((row) => idleLine(registry, row))];
    return lines.join('\n') || 'no trial waits';
  }
  const trial = toTry(registry, address);
  if (later !== undefined) return putOff(registry, actor, trial, later);
  if (trial.merge) return playMerged(registry, actor, trial, answer);
  const worktree = registry.get('SELECT * FROM worktree WHERE session = ?', trial.session);
  const { files } = inFlight(trial.repo, worktree, registry.get('SELECT trunk FROM repo WHERE path = ?', trial.repo).trunk, false);
  if (files.length) {
    refuse('dirty-worktree', `files not committed in ${worktree.path}, which would not be merged: ${files.join(', ')}`);
  }
  ready(registry, actor, trial);
  const what = JSON.parse(trial.what);
  console.log([...points(what), shown(`${commandLine(what.run)}  (in ${worktree.path})`)].join('\n'));
  registry.close();
  const how = await play(what.run, worktree.path);
  const session = record(actor, trial, how);
  if (how.error) {
    process.exitCode = 1;
    return `${cannotStart(how)}${session ? `. ${session} is told` : ''}`;
  }
  if (!session) {
    const moved = 'the branch, the go or the run has changed meanwhile';
    return `${ending(how)}. Nothing is recorded, since ${moved}: see jorch try`;
  }
  return `${ending(how)}. Recorded: the question is in the window of the run, jorch show ${session}`;
}

// By the orchestrator, on the words that the human has typed in its window since the merge. Before it, the question decides.
export async function endByWords(registry, actor, address, verdict, words) {
  const { typedSince } = await loadAdapters();
  if (!actor.session) refuse('no-session', 'the orchestrator ends a trial on your words: in a terminal, jorch try <session>');
  return registry.write(actor, 'trial-end', (tx, event) => {
    checkOrchestrator(tx, actor);
    const session = holderNow(tx, address);
    const trial = mergedTrial(tx, session);
    if (!trial && openTrial(tx, session)) {
      refuse('not-merged', `the work of ${address} is not merged: before its merge, the question of the acceptance decides`);
    }
    if (!trial) refuse('no-trial', `no trial of ${address} is left after a merge: see jorch status`);
    const said = typedSince(...heard(tx, actor.session), words);
    if (!said || said.at < JSON.parse(trial.merge).at) {
      refuse('not-said', 'no message that the human has typed in this window since the merge holds these words: quote theirs');
    }
    screened(words, 'these words');
    endTrial(tx, trial, verdict, words);
    event.object = session;
    return `the trial of ${session} ends as ${verdict}${verdict === 'bad' ? ': a notice says what to do' : ''}`;
  });
}
