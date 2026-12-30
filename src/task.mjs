// The one task of a run: judged on a commit by the criterion of the authorized plan, tried twice at most. Without a go no try
// starts, but a commit can still be judged and a try given up: these are facts, they give no right.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { CHECK_DELAY, git, loadAdapters, oneLine, readProject, refuse, tryOr } from './config.mjs';
import { foresee } from './foresee.mjs';
import { pendingArbitration } from './gates.mjs';
import { ask } from './gates-ask.mjs';
import { atCommit, headOf, inFlight, quotable, touchedFiles } from './git.mjs';
import { inTurn } from './heavy.mjs';
import { finish } from './hold.mjs';
import { planAt } from './plan.mjs';
import { ownRun } from './registry.mjs';
import { take } from './reserve.mjs';
import { outDir } from './runner/tmux.mjs';
import { strays } from './scan.mjs';
import { hidden } from './secrets.mjs';
import { writerOf } from './writer-of.mjs';

const { QUESTION_LIMIT: limit } = await loadAdapters();

const taskOf = (tx, run) => tx.get('SELECT * FROM task WHERE run = ?', run.id);
const fail = (tx, run) => tx.run("UPDATE task SET state = 'failed', failures = failures + 1 WHERE run = ?", run.id);

// The run, and the head of its worktree. Read outside the transactions: git may be slow.
function context(registry, actor) {
  const run = ownRun(registry, actor);
  return { run, head: headOf(run.worktree) };
}

// Since the first start, also for a retry: a fix committed before `task start` is then judged like any other.
const hasWork = (run, head, { start_commit: start }) => git(run.repo, ['rev-list', '-1', head, `^${start}`]) !== '';

export function start(registry, actor) {
  const { run, head } = context(registry, actor);
  registry.write(actor, 'task-start', (tx, event) => {
    const { state, failures } = taskOf(tx, run);
    const plan = tx.get('SELECT state FROM plan WHERE id = ?', run.plan);
    if (plan.state !== 'running') refuse('no-go', `the plan is "${plan.state}": nothing starts without a go`);
    const { writer } = writerOf(tx, run);
    const way = writer ? 'jorch task write' : 'commit';
    if (['running', 'done'].includes(state)) refuse('task-started', `it is "${state}": ${way}, then jorch task check`);
    if (failures > 1) refuse('failed-twice', 'only the human can decide now: jorch gate ask arbitration');
    tx.run("UPDATE task SET state = 'running', start_commit = ifnull(start_commit, ?) WHERE run = ?", head, run.id);
    event.object = head;
  });
  const { writer, former } = writerOf(registry, run);
  return writer ? `The task is running. Next: jorch task write, in the background: OpenCode does it, with ${writer}. Then jorch task check.`
    : `The task is running. Next: a fresh agent does it and commits, then jorch task check.${former}`;
}

// A line by which the usual tools say that a test has failed.
const FAILED = /^\s*(?:[✖✘×✕●] |not ok \d|--- FAIL|FAIL(?:ED)?\b|\d+\) )(?!.*# (?:TODO|SKIP))/;

// Adds to `found` the failed tests of one stream, each name once, with where its line starts in it: the name is without colours,
// mark, number, rule and duration.
function failedIn(stream, found) {
  let next = 0;
  for (const line of stream.text.split(/\r\n|\r|\n/)) {
    const at = next;
    next += line.length + (stream.text.startsWith('\r\n', at + line.length) ? 2 : 1);
    const plain = stripVTControlCharacters(line);
    if (!FAILED.test(plain)) continue;
    const name = oneLine(plain.slice(0, 2000))
      // Playwright gives a number after its mark, or before it in its summary, where the name has a rule and no duration.
      .replace(/^(?:✘ +\d+ +(?=.*›)|[✖✘×✕●] +|\d+\) +)/, '')
      .replace(/ *─+$/, '')
      .replace(/ *\(\d+(?:\.\d+)? ?(?:ms|s|m|h)\)$/, '')
      .replace(/ *\(retry #\d+\)$/, '')
      .slice(0, 200);
    if (name && name !== 'failing tests:' && !found.has(name)) found.set(name, { stream, at });
  }
}

// What a red says of the output of the criterion: the failed tests found in all of it, joined by `between`, the end of each of the
// two streams, and the file of the session that holds both, unless it cannot be written. No secret of a known form is in any of
// these: the failed tests are found in what `quotable` gives, and one whose line is hidden in its stream is given as the name that
// hides it. What the output misses is said, before the path of the file, and at the end of it.
export function redOutput(registry, session, name, output, between = '\n') {
  const wholeOf = (one, other) => `${one}${one && !one.endsWith('\n') ? '\n' : ''}${other}`;
  const quoted = quotable(output);
  const streams = [quoted.stdout, quoted.stderr].map((text) => ({ text, asked: new Map() }));
  const found = new Map();
  for (const stream of streams) failedIn(stream, found);
  const first = [...found].slice(0, 10);
  for (const [, { stream, at }] of first) stream.asked.set(at, undefined);
  const [stdout, stderr] = streams.map(({ text, asked }) => hidden(text, asked));
  const names = first.map(([test, { stream, at }]) => stream.asked.get(at) ?? test);
  if (found.size > 10) names.push(`and ${found.size - 10} more`);
  const notes = quoted.notes.join('\n');
  const file = tryOr(() => {
    const path = join(outDir(registry, session), name);
    rmSync(path, { force: true }); // what is there is not written into: a link or a pipe would take it elsewhere, or hang
    const whole = wholeOf(stdout, stderr);
    writeFileSync(path, notes ? wholeOf(whole, `${notes}\n`) : whole, { mode: 0o600, flag: 'wx' });
    return path;
  }, null);
  return [
    names.length && `Failed tests:\n${names.join(between)}`,
    stdout.trim().slice(-2000),
    stderr.trim() && `Error output:\n${stderr.trim().slice(-1000)}`,
    notes,
    file && `Whole output: ${file}`,
  ].filter(Boolean).join('\n');
}

// The result of the criterion at `head`, recorded. A check that has lost its place meanwhile records nothing.
async function play(registry, actor, { run, head, criterion, prepare, taken }, place) {
  const judge = () => atCommit({ repo: run.repo, dir: registry.dir, commit: head, prepare }, async (checkout) => {
    const output = await checkout.run(criterion);
    const { code, signal } = output;
    if (code === 0) return { green: true };
    const said = redOutput(registry, run.session, `check-${head.slice(0, 12)}.log`, output);
    return { green: false, why: `the criterion ended with ${signal ?? code ?? 'no start'}\n${said}` };
  });
  // The machine is shared: beside another live run, a red is played once more, and the second result counts. In a new checkout:
  // what the first try has left in its own could turn the second one green.
  const beside = () => registry.get('SELECT 1 FROM run WHERE live = 1 AND id <> ?', run.id);
  const twice = async (first) => (first.green || !beside() ? first : { ...(await judge()), tries: 2 });
  const result = await judge().then(twice).catch((error) => ({ error }));
  registry.write(actor, 'task-checked', (tx, event) => {
    place.check();
    finish(tx, 'task', taken);
    const said = result.error ? { error: result.error.message } : result;
    Object.assign(event, { object: head, detail: { ...said, cpu: place.cpu() } });
    if (result.error) return; // nothing was judged: the same commit can be checked again
    const { state, results } = taskOf(tx, run);
    const { tries, ...kept } = result;
    tx.run('UPDATE task SET results = ? WHERE run = ?', JSON.stringify({ ...JSON.parse(results), [head]: kept }), run.id);
    if (result.green) tx.run("UPDATE task SET state = 'done', checked_commit = ? WHERE run = ?", head, run.id);
    else if (state === 'running') fail(tx, run);
  });
  if (result.error) throw result.error;
  return result;
}

export async function check(registry, actor) {
  const judged = () => {
    const { run, head } = context(registry, actor);
    return Boolean(JSON.parse(taskOf(registry, run).results)[head]);
  };
  // All is read once the turn has come: the head and the state may have changed while waiting.
  const { run, head, result } = await inTurn(registry, 'task', actor.session, judged, (turn) => {
    const { run, head } = context(registry, actor);
    const { files } = inFlight(run.repo, run.worktree, run.trunk, false);
    if (files.length) refuse('dirty-worktree', `a check judges a commit, and these files are in none: ${files.join(', ')}`);
    const { criterion } = planAt(run.repo, run.revision);
    const { prepare } = readProject(run.repo, run.worktree.base);
    const found = registry.write(actor, 'task-check', (tx, event) => {
      event.object = head;
      const task = taskOf(tx, run);
      const known = JSON.parse(task.results)[head];
      // The branch may come back to a commit that was green before a later fix.
      if (known?.green) tx.run('UPDATE task SET checked_commit = ? WHERE run = ?', head, run.id);
      if (known) return { result: known };
      if (!['running', 'done'].includes(task.state)) refuse('task-not-running', `it is "${task.state}": jorch task start first`);
      if (!hasWork(run, head, task)) refuse('no-commit', 'nothing new to judge: commit, or jorch task failed <reason>');
      turn(tx, event);
      return { taken: take(tx, 'task', run.id, CHECK_DELAY) };
    });
    return { run, head, criterion, prepare, ...found };
  }, async (found, place) => (found.taken ? { ...found, result: await play(registry, actor, found, place) } : found));
  const no = foresee(registry, run, head, actor.attempt);
  const refusal = no ? `warning: jorch integrate would refuse this commit now: ${no.code}: ${oneLine(no.message)}\n` : '';
  const said = result.green ? `green: ${head}` : `red: ${head}: ${result.why}`;
  return `${said}\n${warning(run, head)}${refusal}${next(registry, actor, run, head, no)}`;
}

// A line on the files that would leave with the merge, even those that a later commit takes out, while the branch can be rewritten.
function warning(run, head) {
  const { scope } = planAt(run.repo, run.revision);
  const seen = tryOr(() => strays(touchedFiles(run.repo, `refs/heads/${run.trunk}`, head), scope), { 'files of its commits': 'unknown' });
  const found = Object.entries(seen).filter(([, files]) => files !== 'none').map(([what, files]) => `${what}: ${files}`);
  return found.length ? `warning, in the commits of the branch: ${found.join('; ')}\n` : '';
}

// A try that ends without a commit.
export function failed(registry, actor, reason) {
  const { run, head } = context(registry, actor);
  registry.write(actor, 'task-failed', (tx, event) => {
    const task = taskOf(tx, run);
    if (task.state !== 'running') refuse('task-not-running', `it is "${task.state}": there is no try to give up`);
    // Taken for an instant: a check past its deadline can then no longer add its own result to this one.
    finish(tx, 'task', take(tx, 'task', run.id, CHECK_DELAY));
    const unknown = !JSON.parse(task.results)[head] && hasWork(run, head, task);
    if (unknown) refuse('unchecked-commit', `${head} has no result yet: jorch task check`);
    fail(tx, run);
    Object.assign(event, { object: head, detail: { reason } });
  });
  return next(registry, actor, run, head);
}

function next(registry, actor, run, head, refusal) {
  const { state, failures, checked_commit: checked } = taskOf(registry, run);
  const { writer, former } = writerOf(registry, run);
  const say = (claude, openCode) => (writer ? openCode : `${claude}${former}`);
  if (state === 'running') {
    return say('Already counted. Next: commit a change and check it, or jorch task failed <reason>.',
      'Already counted. Next: jorch task write, then jorch task check, or jorch task failed <reason>.');
  }
  if (state === 'done' && checked !== head) {
    return say(`The task stays done on ${checked}. Next: commit a fix and check it.`,
      `The task stays done on ${checked}. Next: jorch task write --file <what is red>, then check what it brings.`);
  }
  if (state === 'done' && refusal) {
    return say('The task is done. Next: correct what jorch integrate would refuse, commit, then check it again.',
      'The task is done. Next: correct what jorch integrate would refuse, by jorch task write --file <text>, or by a fresh agent \
for a merge of the trunk or a rewrite, then check it again.');
  }
  if (state === 'done') {
    return say('The task is done. Next: a fresh review of this commit, then jorch integrate.',
      'The task is done. Next: a fresh review of this commit, then jorch integrate. Findings go to jorch task write --file <findings>.');
  }
  if (failures < 2) {
    return say('First failure. Next: jorch task start, then a last try by a fresh agent.',
      'First failure. Next: jorch task start, then jorch task write: a last try by OpenCode.');
  }
  const decided = pendingArbitration(registry, actor.session);
  if (decided) return `Second failure, and the human has decided: ${decided.answer}. The orchestrator carries it out.`;
  const question = JSON.stringify(ask(registry, actor, 'arbitration', undefined, { limit }), null, 2);
  return `Second failure. Next: ask the human this, unchanged, with the question tool, then report blocked.\n${question}`;
}
