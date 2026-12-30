// The work of a run, or the documents of a framing, go to the trunk: merge prepared, tested as it will land, then landed in the
// transaction that checks the rights. Whatever stopped an earlier call, the next one first looks at what is really on the trunk.
import { realpathSync } from 'node:fs';
import { matchesGlob, relative, resolve } from 'node:path';
import { INTEGRATION_DELAY, Refusal, UsageError, git, heldOf, oneLine, pushOf, readProject, refuse, shellQuote, tryOr } from './config.mjs';
import { goOn } from './finished.mjs';
import { atCommit, changedFiles, commitOf, discardLeftovers, headOf, inFlight, land, linesOf, list, observeMerge,
  prepareMerge, quotable } from './git.mjs';
import { guarded, selectTests } from './foresee.mjs';
import { freedIn } from './gates.mjs';
import { checkAccepted, checkDelivered, checkTalk, checkTalkAccepted, namedIn } from './gates-about.mjs';
import { inTurn } from './heavy.mjs';
import { checkMine, finish, isMine } from './hold.mjs';
import { checkPlans, planAt, revisionOf } from './plan.mjs';
import { TOOL, notify, ownWork } from './registry.mjs';
import { projectOf, refOf } from './repo.mjs';
import { take } from './reserve.mjs';
import { landTrial, untriedAt } from './trials.mjs';
import { readReview } from './review.mjs';
import { scan } from './scan.mjs';
import { hidden } from './secrets.mjs';
import { redOutput } from './task.mjs';
import { playTexts } from './texts.mjs';

const ROUNDS = 3; // how many times it is prepared and tested, when the trunk moves meanwhile
const FOR_O = ['conflict', 'unknown', 'nothing-to-merge']; // S cannot settle these alone

function checkGo(tx, { session, plan, name, repo, trunk, file, revision }) {
  const sql = 'SELECT plan.state, revision, session.state AS now FROM plan, session WHERE id = ? AND address = ?';
  const { state, revision: authorized, now } = tx.get(sql, plan, session);
  const named = (it) => refOf(tx, { repo, name: it });
  if (state === 'done') refuse('plan-done', `plan ${named(name)} is done: a new change is a new plan`);
  if (state !== 'running') refuse('no-go', `plan ${named(name)} has no go: it is ${state}`);
  const same = authorized === revision && revisionOf(repo, trunk, file) === revision;
  if (!same) refuse('revision-changed', `${named(file)} is no longer on ${trunk} as this run was authorized`);
  if (now === 'reported') hasReported(session);
}

const hasReported = (session) =>
  refuse('reported', `${session} has reported: nothing more is merged before its report is sent back`);

// A framing has no go and no test. It lands documents only, by the list of the expected trunk, and neither the rules that every
// session reads nor a plan that somebody relies on, nor one that jorch cannot run.
function checkFraming(tx, { session, repo }, { expected, merge }) {
  if (tx.get('SELECT state FROM session WHERE address = ?', session).state === 'reported') hasReported(session);
  const project = projectOf(tx, repo) ?? 'jorch.json on the trunk';
  const { documents } = readProject(repo, expected, projectOf(tx, repo, expected));
  if (!documents) refuse('no-documents', `${project} has no documents key: a framing lands nothing`);
  const check = guarded(tx, repo, 'a framing');
  const changed = changedFiles(repo, expected, merge);
  for (const file of changed) { // both names of a rename are there
    check(file);
    const listed = documents.some((glob) => matchesGlob(file, glob));
    if (!listed) refuse('not-a-document', `${file} matches no pattern of documents in ${project}`);
  }
  checkPlans(repo, merge, changed);
}

// What others landed since the worktree was made, along the first parents of the trunk: each commit with the files that it changed,
// the plan of its run, if it is of one, and the tests that its talk has named, in the gate that its evidence keeps. Always counted
// from the base: the merge base of git, or the last merge of the run, would forget some of them. The merges of this run, or of this framing, are its own work.
function landedSince(registry, repo, { id, session, worktree: { base } }, expected) {
  const sql = `SELECT "merge", run.revision, ifnull(run = ?, integration.session = ?) AS own, gate.subject
    FROM integration LEFT JOIN run ON run.id = run
    LEFT JOIN gate ON gate.id = substr(integration.evidence ->> '$.accepted', 2)`;
  const merged = new Map(registry.all(sql, id ?? null, session).map((row) => [row.merge, row]));
  return list(repo, ['rev-list', '--first-parent', `${base}..${expected}`], '\n')
    .filter((commit) => !merged.get(commit)?.own)
    .map((commit) => {
      const { revision, subject } = merged.get(commit) ?? {};
      return { commit, changed: changedFiles(repo, `${commit}^`, commit), revision, named: namedIn(subject) };
    });
}

// The test files that the former merges of this talk have changed or named: without a criterion, nothing else judges them at each
// landing, however old they are.
function formerTests(registry, repo, session) {
  const sql = `SELECT expected, "merge", gate.subject FROM integration LEFT JOIN gate ON gate.id = substr(evidence ->> '$.accepted', 2)
    WHERE integration.session = ? AND integration.state = 'integrated'`;
  return registry.all(sql, session).flatMap(({ expected, merge, subject }) => [...changedFiles(repo, expected, merge), ...namedIn(subject)]);
}

// The files from which the merge takes out a line that others landed there meanwhile: the report says it, since no test may. A line
// that is still there, or that the merge adds elsewhere, has only moved. One that others took elsewhere without having written it is not
// theirs.
function undoneIn(repo, { expected, merge }, landed) {
  const by = (file) => landed.filter(({ changed }) => changed.includes(file));
  const files = changedFiles(repo, expected, merge).filter((file) => by(file).length);
  const added = files.length ? linesOf(repo, expected, merge, '+') : [];
  const diff = (commit, signs, file) => linesOf(repo, `${commit}^`, commit, signs, file);
  const wrote = new Set(!files.length ? [] : landed.flatMap(({ commit }) => {
    const moved = new Set(diff(commit, '-'));
    return diff(commit, '+').filter((line) => !moved.has(line));
  }));
  return files.filter((file) => {
    const theirs = new Set(by(file).flatMap(({ commit }) => diff(commit, '+', file)).filter((line) => wrote.has(line)));
    const left = new Set([...added, ...linesOf(repo, expected, merge, ' +', file)]);
    return linesOf(repo, expected, merge, '-', file).some((line) => theirs.has(line) && !left.has(line));
  });
}

const TAG = /<(?:(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>)?/g; // or a lone <, which no XML allows
const MARKS = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

// The test cases of a JUnit document, each with its file and what was found in it; null when it cannot be read to its end.
export function readJunit(text) {
  const [cases, open] = [[], []];
  const clean = text.replace(/<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>/g, '');
  for (const [, close, tag, attributes, empty] of clean.matchAll(TAG)) {
    if (!tag || (close && open.pop()?.tag !== tag)) return null;
    if (close) continue;
    const node = { tag, file: open.at(-1)?.file };
    for (const [, key, value] of attributes.matchAll(/([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
      if (['name', 'file'].includes(key)) node[key] = value.slice(1, -1).replace(/&\w+;/g, (mark) => MARKS[mark] ?? mark);
    }
    if (tag === 'testcase') cases.push(node);
    if (['skipped', 'failure', 'error'].includes(tag)) {
      const test = open.findLast((one) => one.tag === 'testcase');
      if (!test) return null; // found outside any test: nobody can say what it is about
      test[tag] = true;
    }
    if (!empty) open.push(node);
  }
  return cases.length && !open.length ? cases : null;
}

// Green, or a refusal. The exit code is not enough: `node --test` is green on a missing file beside another one, and counts a
// file without any test as one test, named after the file.
async function runTests(registry, repo, { expected, merge, head }, now, landed, talk) {
  const at = (commit) => readProject(repo, commit, projectOf(registry, repo, commit));
  const { prepare, suite, ...project } = at(expected); // of the trunk: the work must not choose what judges it
  at(merge); // it judges what comes next: unreadable, nothing would start or land any more, its repair included
  const criterion = talk ? null : planAt(repo, now.revision).criterion; // a talk has none
  const { files, own } = selectTests(repo, { expected, merge }, project, criterion, landed, talk);
  // The check has judged these files already, unless something landed beside the branch.
  const tree = (commit) => git(repo, ['rev-parse', `${commit}^{tree}`]);
  const merged = criterion && tree(merge) !== tree(head) && { criterion: true };
  // The suite holds the files of others: only those of the work are then played apart.
  const apart = suite ? own : files;
  if (!apart.length && !merged && !suite) return { files: apart, ran: 0 };
  return atCommit({ repo, dir: registry.dir, commit: merge, prepare }, async ({ path, run }) => {
    const inTree = (name = '') => relative(realpathSync(path), resolve(realpathSync(path), name));
    // Those of the work alone, then those of others, which never make up for them: Node gives an empty suite as a test case, and
    // tells it only by the count of what passed, one for the whole command, where a file without any test is one more.
    const groups = [own, apart.filter((file) => !own.includes(file))].filter((group) => group.length);
    let ran = 0;
    for (const group of groups) {
      const output = await run([...project.test.command, ...group]);
      const { code, signal, stdout } = output;
      const why = () => {
        const { stderr, notes } = quotable(output, ['stderr']); // nothing of `stdout` is quoted: it is read as a result
        return [`(${signal ?? code}) ${hidden(stderr).trim().slice(-500)}`, ...notes].join('\n');
      };
      const cases = readJunit(stdout) ?? refuse('tests-unreadable', `no whole JUnit result on stdout ${why()}`);
      const red = cases.filter((one) => (one.failure || one.error) && !one.skipped).map((one) => one.name);
      // Some tools fail when all is skipped: alone in the second command, such files of others say nothing of this merge.
      const idle = group !== groups[0] && !signal && cases.every((one) => one.skipped);
      if ((code !== 0 && !idle) || red.length) refuse('tests-red', `${red.map((name = '') => hidden(name)).join(', ')} ${why()}`); // the names after the reading
      const unseen = group.filter((file) => !cases.some((one) => inTree(one.file) === file));
      if (unseen.length) refuse('tests-not-run', `the result does not name the file ${unseen.join(', ')}`);
      const isFile = (one) => inTree(one.name) === inTree(one.file);
      const real = cases.filter((one) => !one.skipped && group.includes(inTree(one.file)) && !isFile(one)).length;
      const passed = (/[^]*<!-- pass (\d+) -->/.exec(stdout)?.[1] ?? Infinity) - cases.filter((one) => !one.skipped && isFile(one)).length;
      if (group === groups[0] && Math.min(real, passed) < 1) refuse('tests-not-run', `no test really ran in ${group.join(', ')}`);
      ran += Math.max(0, Math.min(real, passed));
    }
    // After the tests: what these commands make in this checkout, a build for instance, would turn green one that is red on the trunk.
    for (const [what, command] of [['criterion', merged && criterion], ['suite', suite]]) {
      if (!command) continue;
      const output = await run(command);
      const { code, signal } = output;
      if (code !== 0) {
        const said = redOutput(registry, now.session, `merge-${head.slice(0, 12)}.log`, output, '; ');
        refuse('tests-red', `the ${what} is red once merged (${signal ?? code ?? 'no start'})\n${said}`);
      }
    }
    return { files: apart, ran, ...merged, ...(suite && { suite: true }) };
  });
}

// No secret in the commits of a branch, where jorch pushes the trunk: only its session has them, and can still rewrite them. A setting
// that cannot be read is one. What cannot be scanned holds nothing back here: the push will.
async function checkSecrets(registry, repo, expected, head) {
  const { label } = registry.get('SELECT label FROM repo WHERE path = ?', repo);
  if (!tryOr(() => pushOf(registry.dir, label), true)) return;
  const warn = (text) => process.stderr.write(`warning: ${text}\n`);
  const { commit } = heldOf(registry.dir, label);
  const known = /^[0-9a-f]{40,64}$/.test(commit) && commitOf(repo, commit);
  if (!known) return warn(`not scanned for secrets: no commit is known here that the remote of ${label} holds, before its first push`);
  const lost = (error) => {
    if (error.code === 'reservation-lost') throw error;
    return warn(`not scanned for secrets: ${error.message}. The merge goes on, a push will not`);
  };
  const { findings = [], said } = await scan(repo, expected, head, known, freedIn(registry, repo)).catch(lost) ?? {};
  if (said) warn(said);
  if (!findings.length) return;
  const names = findings.map(oneLine);
  // A question on another name would free nothing.
  const none = names.every((one, index) => one === findings[index])
    ? `If it is none: jorch gate ask secret ${names.map(shellQuote).join(' ')}`
    : 'Nobody can let these through, since a control character in the name of a file is not shown: the branch must be rewritten';
  const way = 'rewrite the branch until no commit of it holds one, then have it checked and reviewed again';
  refuse('secret', `the scanner finds, as <commit>:<file>:<rule>:<line>, ${names.join(', ')}: ${way}. ${none}`);
}

// One request under its reservation, from the observation to the landing. True once it has landed the merge itself; false when
// the merge was already there: the branch may have moved on since.
async function work(registry, actor, row, now, review, place) {
  const { id: run, type, repo, trunk, revision, worktree, head } = now;
  // `move` comes last: if it refuses, nothing is written; if this process dies right after it, the next call sees the merge.
  const save = (state, values, move, act = state) =>
    registry.write(actor, act, (tx, event) => {
      checkMine(tx, 'integration', row);
      place?.check();
      if (state === 'integrated') finish(tx, 'integration', row);
      const { expected, merge, evidence } = Object.assign(row, values);
      [event.object, event.detail] = [actor.session, { expected, merge, cpu: place?.cpu() }];
      const sql = 'UPDATE integration SET state = ?, expected = ?, "merge" = ?, evidence = ? WHERE id = ?';
      tx.run(sql, state, expected, merge, evidence, row.id);
      move?.(tx);
    });
  const [talk, framing] = [type === 'talk', type === 'framing'];
  if (!framing) await discardLeftovers(registry.dir); // nothing starts beside the command of a killed call
  const seen = observeMerge({ repo, trunk, base: worktree.base, head: row.head, merge: row.merge });
  // A landing found afterwards leaves its trial as the call that was killed would have.
  const late = (tx) => void (type || landTrial(tx, actor.session, row.head, row.merge));
  if (seen === 'done') return save('integrated', {}, late, 'merge-found') ?? false;
  if (seen !== 'absent') refuse(seen, `${row.head} of ${actor.session} is on ${trunk} by another commit, or nobody can tell`);
  if (row.head !== head) refuse('head-moved', `${actor.session} is now at ${head}`);
  if (!type) {
    checkGo(registry, now);
    const checked = registry.get("SELECT checked_commit AS at FROM task WHERE run = ? AND state = 'done'", run)?.at;
    if (checked !== head) refuse('not-checked', `the task is not checked green at ${head}`);
  }
  const { files } = inFlight(repo, worktree, trunk, false);
  if (files.length) refuse('dirty-worktree', `files not committed: ${files.join(', ')}`);
  // A talk gives none when no code changes: whether it may is judged on the files of the merge.
  const reviewed = talk && !review ? null : readReview(review, head);
  const { review: found, subject } = reviewed ?? {};
  // The gate of the yes that a serious finding needs, undefined without one: what has no such finding needs none.
  const delivery = (tx) => (subject ? checkDelivered(tx, now, found, subject) : undefined);
  const yes = talk ? checkTalkAccepted(registry, now) : null;
  const accepted = (tx) => (type ? undefined : checkAccepted(tx, now));
  const evidence = { review: found ? { ...found, gate: delivery(registry) } : null, accepted: yes?.gate ?? accepted(registry) };
  if (!type && untriedAt(registry, actor.session, head)?.tried_at === null) evidence.untried = true;
  const expected = commitOf(repo, `refs/heads/${trunk}`);
  await checkSecrets(registry, repo, expected, head);
  // A git that outlived its killed call may still land the recorded commit: on the same trunk, no other one is made.
  const kept = row.expected === expected && commitOf(repo, row.merge);
  const merge = kept || prepareMerge({ repo, expected, head, run, session: actor.session, attempt: actor.attempt });
  const landed = landedSince(registry, repo, now, expected);
  const undone = tryOr(() => undoneIn(repo, { expected, merge }, landed), ['unknown']); // it warns, and holds nothing back
  if (undone.length) evidence.undone = undone;
  const checked = talk ? checkTalk(registry, now, { expected, merge }, yes.tests, reviewed) : null; // before anything is played
  save('prepared', { expected, merge, evidence: JSON.stringify(evidence) });
  if (!framing) {
    const played = talk ? { named: yes.tests, earlier: formerTests(registry, repo, actor.session) } : undefined;
    const tests = await runTests(registry, repo, row, now, landed, played);
    save('prepared', { evidence: JSON.stringify({ ...evidence, tests }) }); // now, or a crash at the landing would lose it
  }
  let warning = null;
  if (framing) checkFraming(registry, now, row); // these refusals cost nothing, and say more than the command of the texts
  if (framing || (talk && !checked.code.length && !checked.project.suite)) {
    warning = await playTexts(registry, { repo, expected, commit: merge });
  }
  save('integrated', {}, (tx) => {
    if (framing) checkFraming(tx, now, row);
    else if (!type) checkGo(tx, now);
    let last = accepted(tx); // taken back during the tests, or given again by another gate
    if (talk) {
      const again = checkTalkAccepted(tx, now);
      // The evidence would name tests that were not played.
      if (again.subject !== yes.subject) refuse('not-accepted', `${again.gate} names other tests than those played: jorch integrate again`);
      checkTalk(tx, now, row, yes.tests, reviewed);
      last = again.gate;
    }
    if (last) tx.run("UPDATE integration SET evidence = json_set(evidence, '$.accepted', ?) WHERE id = ?", last, row.id);
    const gate = delivery(tx); // and so for the yes to deliver
    if (gate) tx.run("UPDATE integration SET evidence = json_set(evidence, '$.review.gate', ?) WHERE id = ?", gate, row.id);
    if (!type) {
      // Said as the landing finds it: a go or an answer may have come while the tests ran.
      const untried = untriedAt(tx, actor.session, head)?.tried_at === null;
      const change = untried ? "json_set(evidence, '$.untried', json('true'))" : "json_remove(evidence, '$.untried')";
      tx.run(`UPDATE integration SET evidence = ${change} WHERE id = ?`, row.id);
      landTrial(tx, actor.session, head, merge);
    }
    land({ repo, trunk, commit: merge, expected });
  });
  if (warning) console.error(`warning: ${warning}`);
  return true;
}

// Ends the reservation of a call that stops, and the request with it: the next one is a new row. But the request stays open
// when the recorded commit may be on the trunk: only this row says it, and the next call will look. A merge that has lost its place
// among the heavy works records nothing: this throws `reservation-lost`.
function end(registry, row, session, { code, message }, place) {
  registry.write(TOOL, 'integration-refused', (tx, event) => {
    place?.check();
    [event.object, event.detail] = [session, { code, cpu: place?.cpu() }];
    if (code === 'reservation-lost' || !isMine(tx, 'integration', row)) return; // another call goes on with it
    finish(tx, 'integration', row);
    const sql = "UPDATE integration SET state = 'refused', evidence = ? WHERE id = ?";
    if (!['unknown', 'trunk-moved'].includes(code)) tx.run(sql, JSON.stringify({ code, reason: message }), row.id);
    const told = tx.get("SELECT 1 FROM notice WHERE kind = 'integration-blocked' AND instr(text, ?) = 1 AND handled = 0", message);
    const next = 'its session cannot settle this: read the trunk, or ask the human, then answer its blocked report';
    if (FOR_O.includes(code) && !told) notify(tx, 'S0', 'integration-blocked', session, message, next);
  });
}

// Returns the row of the merge that holds the head of the session: its range is `expected..merge`. The merge of a run or of a
// talk waits for its turn, at each round; a framing, which runs no test, waits for nobody.
export async function integrate(registry, actor, review) {
  // Only a talk may have nothing to review: of the others, the command is not whole without it.
  if (!review && ownWork(registry, actor).type !== 'talk') throw new UsageError('jorch integrate --review <file>');
  const last = (tx, where, ...values) =>
    tx.get(`SELECT * FROM integration WHERE session = ? AND ${where} ORDER BY id DESC`, actor.session, ...values);
  const open = (tx) => last(tx, "state IN ('requested', 'prepared')");
  const answered = (tx, head) => (open(tx) ? undefined : last(tx, "state = 'integrated' AND head = ?", head));
  // The trunk already holds what is asked, by git and the registry: nothing is left to land, so no instruction refuses the asking.
  // A landing is an act of its own, `integrated`, always checked in the transaction that moves the trunk.
  const landed = (tx, { repo, trunk, worktree: { base }, head }) => {
    const row = open(tx);
    if (!row) return Boolean(answered(tx, head));
    return Boolean(row.merge) && observeMerge({ repo, trunk, base, head: row.head, merge: row.merge }) === 'done';
  };
  const needsNone = () => {
    const work = ownWork(registry, actor);
    return Boolean((work.type && work.type !== 'talk') || answered(registry, headOf(work.worktree)));
  };
  const past = {}; // what `heavy.busy` said first holds for every round
  for (let round = 1; ; ) {
    // All is read once the turn has come: the head may have changed while waiting.
    const done = await inTurn(registry, 'integration', actor.session, needsNone, (turn) => {
      const run = ownWork(registry, actor);
      if (run.type === 'run') refuse('no-run', `${actor.session} has no live run: reopened, it lands nothing`);
      const now = { ...run, head: headOf(run.worktree) };
      const row = registry.write(actor, 'integrate', (tx, event) => {
        event.object = actor.session;
        // The run does what the answer to its acceptance asked, whatever becomes of the merge: its own output says the rest.
        tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND recipient = ?", actor.session);
        const answer = answered(tx, now.head);
        if (answer) return answer;
        if (run.type) goOn(tx, run);
        if (!run.type || run.type === 'talk') turn(tx, event);
        const sql = 'INSERT INTO integration (session, run, head) VALUES (?, ?, ?)';
        const id = open(tx)?.id ?? tx.run(sql, actor.session, run.id ?? null, now.head).lastInsertRowid;
        return take(tx, 'integration', id, INTEGRATION_DELAY);
      }, { landed: landed(registry, now) });
      return { now, row };
    }, async ({ now, row }, place) => {
      if (row.state === 'integrated') return row;
      try {
        if (await work(registry, actor, row, now, review, place)) return row;
      } catch (error) {
        if (error instanceof Refusal) end(registry, row, actor.session, error, place);
        const again = error.code === 'head-moved' || (error.code === 'trunk-moved' && round++ < ROUNDS);
        if (!again) throw error;
      }
      return null; // another round
    }, past);
    if (done) return done;
  }
}
