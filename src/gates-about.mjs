// What a gate is about: its target and its subject, found and checked before it is asked, and whether the human has said yes to it.
import { matchesGlob, normalize } from 'node:path';
import { ceilingOf, dayKey, dayName, figures, isCorrection, isUsage } from './ceiling.mjs';
import { loadAdapters, oneLine, orRefuse, readProject, refuse, shown as cleaned, tryOr } from './config.mjs';
import { addresses, closureSaid, heard, keptOpen, reportOf, targetOf, yesOf } from './decide.mjs';
import { closable, covered, goOn, nextAct, ownYes } from './finished.mjs';
import { foresee, guarded, selectTests } from './foresee.mjs';
import { aboutTalks, dayIn, given, keptFromAhead, liveRun, talks, unanswered, updatesIn } from './gates.mjs';
import { LATER, UPDATE, USAGE } from './gates-texts.mjs';
import { takeBack } from './gates-withdraw.mjs';
import { changedFiles, checkTrunkFree, commitOf, headOf, inFlight, isAncestor, prepareMerge, touchedFiles } from './git.mjs';
import { isBrief, locate, momentOf, planAt, planFiles, readPlan, revisionOf } from './plan.mjs';
import { midnight } from './quota.mjs';
import { whereItGoes } from './push.mjs';
import { checkOrchestrator, ownRun, ownWork } from './registry.mjs';
import { labelOf, projectOf, refOf, repoFor } from './repo.mjs';
import { GRADES, readReview, serious } from './review.mjs';
import { strayFiles } from './scan.mjs';
import { jsonIn } from './secrets.mjs';
import { clock, goneSince, heldBy, lastQuestion, trialAt, tryCommand } from './trials.mjs';

const { typedSince } = await loadAdapters();

// What the question about `findings` is about, whoever asks it: no plan, or the end of one would lapse it.
function secretOf(tx, actor, findings, named) {
  const { path: repo } = repoFor(tx, actor, named);
  const isFinding = (one) => /^[0-9a-f]{40,64}:[^\p{Cc}]+:[^\p{Cc}:]+:\d+$/u.test(one) && commitOf(repo, one.split(':')[0]);
  const wrong = findings.find((one) => !isFinding(one));
  if (wrong !== undefined) refuse('bad-finding', `${wrong} is not <commit>:<file>:<rule>:<line>, of a commit of ${repo}`);
  return { target: [...new Set(findings)].sort().join('\n'), subject: 'secret', repo };
}

// The gate that lets a session install this very commit, once; null for the human, who needs none.
export function yesToUpdate(tx, actor, commit) {
  if (!actor.session) return null;
  checkOrchestrator(tx, actor);
  const [last] = updatesIn(tx);
  if (last?.decision === 'update' && last.target === commit && !last.executed) return last.id;
  if (last?.state === 'asked' && last.answer) refuse('answered', `the answer to G${last.id} is not judged yet: run this again`);
  return refuse('human-only', `update is an act of the human, or of their yes to this very commit, used once: jorch gate ask update ${commit}`);
}
// Installed, by a session or by the human: a yes to it is used, and its notice has nothing more to ask.
export function useUpdate(tx, commit) {
  const [last] = updatesIn(tx);
  if (last?.decision !== 'update' || last.target !== commit) return;
  tx.run('UPDATE gate SET executed = 1 WHERE id = ?', last.id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object = ?", `G${last.id}`);
}

// What the question about the ceiling is about. Refused while nothing is held.
function usageOf(tx, actor) {
  checkOrchestrator(tx, actor);
  const now = Date.now();
  const { quota, off, set, yes, unknown, held } = ceilingOf(tx, tx.dir, now);
  const known = quota.why ? unknown : figures(quota);
  const given = yes ? `, and G${yes.id} lets every plan start until midnight`
    : set?.to === 100 && `, and G${set.id} takes the ceiling out today`;
  if (!held) refuse('nothing-held', `nothing is held: ${off ?? unknown ?? `${known}${given || ''}`}`);
  // One of the same day too: its row, used again, would keep the time of the former question.
  for (const { id } of unanswered(tx, isUsage)) tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", id);
  const worded = `The ceiling of the day holds the queue: ${known}. May the plans start until midnight?`;
  return { target: dayKey(now), subject: 'usage', worded, options: USAGE };
}

// The question about the ceiling of one day, `day`, which the human has said to be `to` percent. Refused before it is asked for a
// day that is past or more than 7 days ahead, and for what is no share.
function correctionOf(tx, actor, day, to) {
  checkOrchestrator(tx, actor);
  const now = Date.now();
  const [today, last] = [dayKey(now), dayKey(midnight(now, 7))];
  // A day that does not exist, such as 30 February, is read as another one.
  if (dayKey(Date.parse(`${day}T12:00`)) !== day || day < today || day > last) {
    refuse('bad-day', `--day takes a date from ${today} to ${last}, written as these are, not ${JSON.stringify(day)}`);
  }
  if (!/^\d+(\.\d+)?$/.test(to) || Number(to) > 100) refuse('bad-percent', `--to takes a number from 0 to 100, not ${JSON.stringify(to)}`);
  for (const gate of unanswered(tx, (one) => isCorrection(one) && dayIn(one) === day)) {
    tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
  }
  const share = Number(to);
  const { off, wrong } = ceilingOf(tx, tx.dir, now);
  const idle = off ?? wrong;
  const note = idle ? `\nNo ceiling is applied now: ${idle.replace(/\s*\n\s*/g, ' ')}.` : '';
  const named = day === today ? `today (${dayName(day)})` : dayName(day);
  const worded = `Set the ceiling of ${named} to ${share}% of the week used, in place of the computed one?${note}`;
  let effect = `Plans start on that day as long as less than ${share}% of the week is used.`;
  if (share === 0) effect = 'The orchestrator launches no plan on that day without another yes of yours, while the share used is known.';
  if (share === 100) effect = 'There is no ceiling on that day, even with the whole week used.';
  const options = [
    ['Set it (Recommended)', 'set', effect],
    ['Keep the computed one', 'keep', 'A former correction of that day is taken back. A yes or a no of that day still holds.'],
  ];
  return { target: `${day} ${share}`, subject: 'usage', worded, options };
}

// A choice of design or scope, which the session words itself. It allows no act: the answer is only recorded. But with a review, the
// one option that holds `deliver` has the act of that name, and the question is about the session that asks.
export function choice(file, session, delivering) {
  const { about, subject, question, options } = jsonIn('bad-question', file);
  const list = Array.isArray(options) ? options.map(Object) : [];
  const texts = [about, subject, question, ...list.flatMap(({ label, description }) => [label, description])];
  const worded = texts.every((text) => typeof text === 'string' && text.trim()) && list.length >= 2 && list.length <= 4;
  // T marks the first one, whatever the session wrote.
  const labels = worded ? list.map(({ label }) => label.replace(/ \(Recommended\)$/, '')) : [];
  if (new Set(labels).size < Math.max(list.length, 2)) {
    refuse('bad-question', `${file} gives about, subject, question, two to four options: a label of its own, a description`);
  }
  const delivers = list.map(({ deliver }) => deliver === true);
  const marks = delivers.filter(Boolean).length;
  if (!delivering && marks) refuse('bad-question', `${file} marks an option to deliver, which counts only with --review <file>`);
  if (delivering && (marks !== 1 || about.trim() !== session)) {
    refuse('bad-question', `${file} gives, with --review, ${session} as about, and "deliver": true in one option only`);
  }
  const marked = labels.map((label, rank) =>
    [`${label}${rank ? '' : ' (Recommended)'}`, delivers[rank] ? 'deliver' : null, list[rank].description]);
  return { about: about.trim(), subject: subject.trim(), question, options: marked };
}

// The question to deliver a commit with its findings. jorch gives its subject, so that another commit or another finding is another
// question, and adds what the option lets through.
export function delivery(tx, actor, own, file) {
  const head = headOf(ownWork(tx, actor).worktree);
  const { review, subject } = readReview(file, head);
  if (!subject) refuse('nothing-to-deliver', `${file} holds no critical or major finding on ${head}: nothing is to be delivered`);
  const [label] = own.options.find(([, act]) => act === 'deliver');
  const counts = GRADES.map((grade) => `${review[grade]} ${grade}`).join(', ');
  const line = `"${label.replace(/ \(Recommended\)$/, '')}" lets commit ${head.slice(0, 12)} be merged with its findings: ${counts}. \
Review: ${review.file}`;
  return { ...own, subject, question: `${own.question}\n\n${line}` };
}

// The lines of the question of an acceptance on the files that would leave with the merge and that the plan did not foresee, five
// of each kind at most: Claude Code shows no long question.
function strayLines(repo, trunk, head, scope) {
  const found = tryOr(() => strayFiles(touchedFiles(repo, `refs/heads/${trunk}`, head), scope), null);
  if (!found) return '\nFiles changed in the commits of the branch: unknown.';
  const titles = { 'outside the scope': 'Outside the scope of the plan', 'what the scanner excuses': 'Changes what the scanner excuses' };
  return Object.entries(found).filter(([, files]) => files.length).map(([what, files]) => {
    const more = files.length > 5 ? `, and ${files.length - 5} more` : '';
    return `\n${titles[what]}, in the commits of the branch: ${files.slice(0, 5).join(', ')}${more}.`;
  }).join('');
}

// The commit that the run would merge now, refused when the merge or the yes of the human to it would be: by the trial of a run and
// by the question of its acceptance alike.
export function mergeable(tx, actor) {
  const run = ownRun(tx, actor);
  const { id, plan, name, revision, repo, trunk, worktree } = run;
  const none = `plan ${refOf(tx, { repo, name })} asks for none: once reviewed, jorch integrate`;
  const text = planAt(repo, revision);
  const [moment, { scope }] = [momentOf(tx, { id: plan, revision }, text), text];
  if (moment === 'none') refuse('no-acceptance', none);
  const head = headOf(worktree);
  const merged = tx.get("SELECT 1 FROM integration WHERE run = ? AND head = ? AND state = 'integrated'", id, head);
  if (merged) refuse('already-merged', `${head} is on ${trunk} already: go on to the report; what is missing is a new plan`);
  const checked = tx.get("SELECT checked_commit AS at FROM task WHERE run = ? AND state = 'done'", id)?.at;
  if (checked !== head) refuse('not-checked', `the task is not checked green at ${head}: jorch task check`);
  const { files } = inFlight(repo, worktree, trunk, false);
  if (files.length) refuse('not-checked', `files not committed: take them out, or commit and check them: ${files.join(', ')}`);
  const no = foresee(tx, run, head, actor.attempt);
  if (no) throw no; // the yes would be lost: corrected, then checked and asked again
  return { run, head, scope, moment };
}

// An unanswered question about another commit is over, unless the human is reading it. So is what the run was told of the former
// answers: it has acted on them.
export function lapseFormer(tx, actor, head) {
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND tool_use IS NULL
    AND subject <> ? AND (SELECT dialog ->> 'tool' FROM session WHERE address = gate.session) IS NOT 'AskUserQuestion'`,
  actor.session, head);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND recipient = ?", actor.session);
}

// The last message that the human has typed in the window of the run since the trial was shown, which holds `words`.
function typedOn(tx, session, words, trial) {
  const said = typedSince(...heard(tx, session), words);
  if (!said || said.at < trial.at) {
    refuse('not-tried', `no message that the human has typed in this window since the trial was shown holds these words: \
quote what they typed themselves, not what they pasted or quoted, nor an answer to a question`);
  }
  return said;
}

// How the human has tried the commit, as the question says it. `words`: those of the human that say so, kept when they have typed
// them in the window of the run since the trial was shown.
function triedLine(tx, session, head, words) {
  let trial = trialAt(tx, session, head);
  const ask = 'jorch trial --file <json>';
  if (words !== undefined) {
    if (!trial) refuse('not-tried', `commit ${head.slice(0, 12)} was not shown to the human: ${ask}`);
    if (trial.state === 'open') {
      const said = typedOn(tx, session, words, trial);
      trial = { ...trial, tried_at: said.at, tried: JSON.stringify({ words }) };
      tx.run('UPDATE trial SET tried_at = ?, tried = ? WHERE id = ?', trial.tried_at, trial.tried, trial.id);
    }
  }
  if (!trial || trial.tried_at === null) {
    const by = 'the human runs jorch try, or says in this window that they have tried: jorch gate ask acceptance --words "<words>"';
    refuse('not-tried', `commit ${head.slice(0, 12)} has not been tried: show it (${ask}), then ${by}`);
  }
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
  const how = JSON.parse(trial.tried);
  const at = clock(trial.tried_at);
  if (how.words !== undefined) return `Tried: you wrote "${cleaned(oneLine(how.words))}" at ${at}.`;
  const end = how.signal ? `ended by ${how.signal}` : `exit code ${how.code}`;
  return `Tried: ${tryCommand(session)}, over since ${at}, ${end}.`;
}

// The words of the human that put the trial off do so at once, as their reason: an answer that never comes leaves the work waiting.
function putOff(tx, session, head, words) {
  const trial = trialAt(tx, session, head);
  if (!trial) refuse('not-tried', `commit ${head.slice(0, 12)} was not shown to the human: jorch trial --file <json>`);
  if (trial.tried_at !== null) refuse('already-tried', `commit ${head.slice(0, 12)} has been tried: jorch gate ask acceptance`);
  typedOn(tx, session, words, trial);
  tx.run('UPDATE trial SET later_at = ifnull(later_at, ?), later = ? WHERE id = ?', Date.now(), words, trial.id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
}

// The question of a run about the merge of its head, once the human has tried it, or once they have put its trial off.
function trialOf(tx, actor, words, later) {
  const { run, head, scope, moment } = mergeable(tx, actor);
  const { plan, name, revision, repo, trunk } = run;
  const ref = refOf(tx, { repo, name });
  if (moment === 'after') {
    refuse('no-acceptance', `plan ${ref} has its trial after the merge: once reviewed, jorch trial, then jorch integrate`);
  }
  lapseFormer(tx, actor, head);
  const found = { plan, revision, target: name, subject: head };
  if (later) {
    putOff(tx, actor.session, head, words);
    const asked = `The trial of plan ${ref} is put off: "${cleaned(oneLine(words))}". What of commit ${head.slice(0, 12)} of \
${actor.session}? Nobody has tried it.${strayLines(repo, trunk, head, scope)}`;
    return { ...found, worded: asked, options: LATER };
  }
  const tried = () => triedLine(tx, actor.session, head, words);
  return { ...found, stray: strayLines(repo, trunk, head, scope), tried };
}

// The tests that the subject of the question of a talk names, under its commit.
export const namedIn = (subject) => subject?.split('\n').slice(1) ?? [];

// What a merge of a talk must hold, on the files that it would change on the trunk: before its question, so that no yes is lost, and
// again when it lands. `named`: the tests of its question; `reviewed`: its review as `readReview` gives it, null without one.
export function checkTalk(tx, { repo, session, head }, { expected, merge }, named, reviewed) {
  if (tx.get('SELECT state FROM session WHERE address = ?', session).state === 'reported') {
    const why = 'an answer to a question is not writing here';
    refuse('reported', `${session} has reported, and the human has not written since: ${why}. Nothing more is merged before they do`);
  }
  const project = readProject(repo, expected, projectOf(tx, repo, expected));
  const files = changedFiles(repo, expected, merge);
  const check = guarded(tx, repo, 'a talk');
  const plans = new Set([expected, merge].flatMap((commit) => planFiles(repo, commit)));
  for (const file of files) {
    check(file);
    const way = 'a plan comes from a framing, a brief from the orchestrator';
    if (isBrief(file) || plans.has(file)) refuse('plan-in-talk', `${file} is a plan or a brief, which a talk never lands: ${way}`);
  }
  const { own } = selectTests(repo, { expected, merge }, project, null, [], { named });
  // A test is code too: it is reviewed like the rest.
  const code = files.filter((file) => !project.notCode.some((glob) => matchesGlob(file, glob)));
  if (code.length && !reviewed) {
    refuse('not-reviewed', `code changes, ${code.join(', ')}: give --review <file>, the answer of a reviewer on ${head}`);
  }
  const gate = reviewed?.subject && checkDelivered(tx, { head, type: 'talk' }, reviewed.review, reviewed.subject);
  return { project, files, code, own, gate };
}

// The last question of a talk about this commit, whatever came of it: its yes is the go. A reopening ends a former one, by `executed`.
export function checkTalkAccepted(tx, { session, head }) {
  const about = "type = 'acceptance' AND session = ? AND substr(subject, 1, ?) = ?";
  const last = tx.get(`SELECT * FROM gate WHERE ${about} ORDER BY id DESC`, session, head.length, head);
  if (last?.decision === 'accept' && !last.executed) return { gate: `G${last.id}`, subject: last.subject, tests: namedIn(last.subject) };
  const again = 'run this again, and if nothing changes, end your turn: jorch tells you what it gives';
  if (last?.state === 'asked' && last.answer) refuse('not-accepted', `the answer to G${last.id} is not judged yet: ${again}`);
  const found = last ? ` (last question: G${last.id}, ${last.answer ?? last.state})` : '';
  const ask = 'jorch gate ask acceptance --file <text> [--review <file>] [--test <file>]...';
  return refuse('not-accepted', `the human has not said yes to merge commit ${head.slice(0, 12)} of ${session}${found}: ${ask}`);
}

const TALK_MERGE = [
  ['Merge it (Recommended)', 'accept', 'This commit, and no other, is merged into the trunk once green there.'],
  ['Not as it is', null, 'Nothing is merged. Say in this window what is missing.'],
];
const SHOWN = 10; // names of each list in the question, at most

// The `count` first of these names, and how many are not named.
function some(names, count) {
  const [shown, more] = [names.slice(0, count).map(oneLine).join(', '), names.length - Math.min(count, names.length)];
  if (!more) return shown;
  return shown ? `${shown}, and ${more} more` : `${more} not named`;
}

function reviewLine({ code, gate }, review) {
  if (!review) return 'Review: none, since no code changes.';
  const { critical, major, minor } = review;
  if (!critical && !major) return `Review: ${minor ? `no critical or major finding, ${minor} minor` : 'no finding'}.`;
  return `Review: ${serious(review)}${minor ? `, ${minor} minor` : ''}, delivered on ${gate}.`;
}

// The tests that the work changes, then those that the talk names.
function testsLines({ code, own, project }, named, session, count) {
  const tests = [...own.filter((file) => !named.includes(file)), ...named];
  const shown = tests.slice(0, count);
  const [changed, given] = [false, true].map((of) => shown.filter((file) => named.includes(file) === of).map(oneLine).join(', '));
  const parts = [changed, given && `${given}, named by ${session}`].filter(Boolean).join(', and ');
  const more = tests.length - shown.length;
  const rest = !more ? '' : parts ? `, and ${more} more` : `${more} not named`;
  const none = code.length ? 'none, since no test is changed or named' : 'none, since no code changes';
  const suite = project.suite ? `\nThe whole suite is played too: ${oneLine(project.suite.join(' '))}.` : '';
  return `Tests: ${tests.length ? `${parts}${rest}` : none}.${suite}`;
}

// The question to merge the work of a talk. What jorch knows by itself comes first; too long, it names fewer files and tests, down to
// their counts alone.
function talkQuestion({ session, trunk, head, checked, named, review, stray, leaves, trial, limit }) {
  const { files, code } = checked;
  const others = files.filter((file) => !code.includes(file));
  for (let count = SHOWN; ; count--) {
    const of = [code.length && `of which code: ${some(code, count)}`, others.length && `${code.length ? 'others' : 'no code'}: ${some(others, count)}`];
    const text = `Merge the work of ${session} into ${trunk}? Commit ${head.slice(0, 12)}. Nothing is merged yet.
Files: ${files.length}, ${of.filter(Boolean).join('; ')}.${stray}
${reviewLine(checked, review)}
${testsLines(checked, named, session, count)}
${leaves}

${trial}`;
    if (text.length <= limit || !count) return text;
  }
}

// The question of a talk about the merge of its head: refused before the human sees it for all that would lose their yes.
function talkTrial(tx, actor, work, { trial, review, tests = [], limit }) {
  const { session, repo, trunk, worktree } = work;
  goOn(tx, work); // their words since its report send it back to work
  const head = headOf(worktree);
  const { files: dirty } = inFlight(repo, worktree, trunk, false);
  if (dirty.length) refuse('dirty-worktree', `files not committed: ${dirty.join(', ')}`);
  if (isAncestor(repo, head, `refs/heads/${trunk}`)) {
    if (head === worktree.base) refuse('nothing-to-merge', `${head} holds no commit of ${session}`);
    refuse('already-merged', `${head} is on ${trunk} already`);
  }
  checkTrunkFree(repo, trunk);
  const expected = commitOf(repo, `refs/heads/${trunk}`);
  const merge = prepareMerge({ repo, expected, head, session, attempt: actor.attempt });
  const named = [...new Set(tests.map((name) => normalize(name)))].sort();
  const odd = named.find((name) => /\p{Cc}/u.test(name));
  if (odd !== undefined) refuse('no-tests', `${oneLine(odd)}: no test file has a control character in its name here`);
  const reviewed = review === undefined ? null : readReview(review, head);
  const checked = checkTalk(tx, { repo, session, head }, { expected, merge }, named, reviewed);
  const subject = [head, ...named].join('\n');
  // The former question of this talk is replaced, answered or not.
  tx.run("UPDATE gate SET state = 'lapsed' WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND subject <> ?", session, subject);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND recipient = ?", session);
  const stray = strayLines(repo, trunk, head);
  const leaves = whereItGoes(tx, tx.dir, tx.get('SELECT * FROM repo WHERE path = ?', repo));
  const worded = talkQuestion({ session, trunk, head, checked, named, review: reviewed?.review, stray, leaves, trial, limit });
  return { target: session, subject, worded, options: TALK_MERGE };
}

// The gate by which the human accepts this very commit, when its plan has it tried before the merge: with a yes to the tried work,
// or to merge it without a trial. The last question about it counts, whatever came of it: open, or answered and not judged yet, it
// already takes a former yes back. So does a go given since. A plan tried after the merge asks for the trial of the commit alone.
// Under another moment, only an answer of theirs holds it back: see `heldBy`.
export function checkAccepted(tx, { session, plan, name, repo, revision, head }) {
  const moment = momentOf(tx, { id: plan, revision }, planAt(repo, revision));
  const held = heldBy(tx, { plan }, head, moment);
  if (held) refuse('not-accepted', `${held.why} about this very commit, ${head.slice(0, 12)}: ${held.next}`);
  if (moment === 'none') return undefined;
  if (moment === 'after') {
    if (trialAt(tx, session, head)) return undefined;
    const ref = refOf(tx, { repo, name });
    const why = `plan ${ref} has its trial after the merge, and none is written for ${head.slice(0, 12)}`;
    refuse('no-trial', `${why}: jorch trial --file <json>, then jorch integrate`);
  }
  const last = lastQuestion(tx, { plan, revision }, head);
  if (['accept', 'merge-untried'].includes(last?.decision) && last.decided_at > goneSince(tx, plan)) return `G${last.id}`;
  const again = 'run this again, and if nothing changes, end your turn: jorch tells you what it gives';
  if (last?.state === 'asked' && last.answer) refuse('not-accepted', `the answer to G${last.id} is not judged yet: ${again}`);
  const off = trialAt(tx, session, head)?.later_at ? '. The human has put its trial off since: end your turn' : '';
  const found = last ? ` (last question: G${last.id}, ${last.answer ?? last.state}${off})` : '';
  const ref = refOf(tx, { repo, name });
  const needs = `plan ${ref} needs the yes of the human to this very commit, ${head.slice(0, 12)}, since its last go`;
  return refuse('not-accepted', `${needs}${found}: jorch trial --file <json>, and once tried jorch gate ask acceptance`);
}

// The gate by which the human has this very commit delivered with these serious findings, both held by `subject`. The last question
// on it counts, as for an acceptance. A decision recorded in writing is no question.
export function checkDelivered(tx, { head, type }, review, subject) {
  const last = tx.get("SELECT * FROM gate WHERE subject = ? AND source = 'question' ORDER BY id DESC", subject);
  if (last?.decision === 'deliver') return `G${last.id}`;
  const again = 'run this again, and if nothing changes, end your turn: jorch tells you what it gives';
  if (last?.state === 'asked' && last.answer) refuse('serious-findings', `the answer to G${last.id} is not judged yet: ${again}`);
  const { file } = review;
  const fix = `have them corrected, then ${type ? '' : 'checked and '}reviewed again`;
  const ask = `jorch gate ask arbitration --file <question> --review ${file}`;
  return refuse('serious-findings', `${file} holds ${serious(review)} on ${head}: ${fix}, or ask the human: ${ask}`);
}

export const heldLines = (tx) => tx.all(`SELECT address FROM session WHERE state <> 'closed' AND (type IN ('talk', 'framing', 'run')
  OR state = 'relieved') ORDER BY rowid`).map(({ address }) => [address, keptFromAhead(tx, address)]).filter(([, by]) => by)
  .map(([address, by]) => `${address} is left out: the last answer about it, G${by.id}, is no yes.`);

// Why `--all` leaves out a session that is finished, or undefined. Under a yes ahead, with the act that goes with the reason.
function leftOut(tx, address) {
  const why = closable(tx, address);
  // Their yes to its own question answers what they wrote before it. Only what still holds `jorch close` back comes first.
  const own = !['turn-running', 'in-flight'].includes(why?.[0]) && ownYes(tx, address);
  const act = nextAct(tx, address);
  if (why && !own) return act?.code ? act.text : why[1];
  const said = own || closureSaid(tx, address);
  if (own || yesOf(said, address, reportOf(tx, address))) return `the yes of G${said.id} is to be carried out: jorch close ${address}`;
  const cover = covered(tx, address);
  if (cover && !cover.why) return `G${cover.id}, the yes given ahead, closes it: jorch close ${address}`;
  if (act?.code === 'pending') return act.text;
  const kept = keptOpen(tx, address);
  const way = `on their words, jorch gate ask closure --session ${address} --announce`;
  return kept && (act?.text ?? `the human keeps it open (G${kept.id}): ${way}`);
}

// What the yes ahead leaves to a question because it is not on the trunk, as the question names it: a yes to it keeps the worktree.
function offTrunk(tx, address) {
  const [code, reason] = covered(tx, address)?.why ?? [];
  if (code !== 'in-flight') return '';
  const named = oneLine(reason);
  return `, not on the trunk: ${named.length > 200 ? `${named.slice(0, 200)}...` : named}`;
}

// One question about several talks and framings: those of `of`, or with `all` each that is finished and can be closed, but those
// of `keep`. `left` receives why each other finished one is not asked about.
function several(tx, actor, { all, of, keep, left = [], byName }) {
  checkOrchestrator(tx, actor);
  const open = talks(tx);
  const [named, kept] = [given(of), given(keep)];
  const unknown = kept.find((address) => !open.some((row) => row.address === address));
  if (unknown) refuse('unknown-session', `${unknown} is no open talk or framing`);
  for (const address of named) {
    const why = closable(tx, address);
    if (why) refuse(...why);
  }
  const finished = ({ address }) => !kept.includes(address) && reportOf(tx, address)?.verdict === 'done';
  const chosen = (all ? open.filter(finished) : open.filter(({ address }) => named.includes(address))).filter(({ address }) => {
    const why = all && leftOut(tx, address);
    if (why) left.push(`${address} is left out: ${why}`);
    return !why;
  });
  if (!chosen.length) refuse('nothing-to-close', ['no session can be closed', ...left].join('. '));
  const target = chosen.map(({ address }) => address).join(' ');
  const subject = open.map(({ address }) => address).filter((address) => kept.includes(address)).join(' ');
  // A new report, or another list, makes another question: the yes to the former one would not count.
  const since = Math.max(...chosen.map(({ address }) => reportOf(tx, address).at));
  // A yes by name ends no other question.
  if (!byName) tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND session = ?1 AND state = 'asked' AND tool_use IS NULL
    AND target NOT IN ('S0', ?1) AND target NOT IN (SELECT address FROM session WHERE type = 'orchestrator')
    AND (target <> ?2 OR subject <> ?3 OR asked_at < ?4)`, actor.session, target, subject, since);
  const lines = chosen.map(({ address, name, type, repo }) => {
    const label = labelOf(tx, repo);
    return `${address} ${name}, ${type}${label ? `, in ${label}` : ''}${offTrunk(tx, address)}`;
  });
  const stays = subject && `\n${addresses(subject).join(', ')} ${kept.length > 1 ? 'stay' : 'stays'} open.`;
  const what = chosen.length > 1 ? 'these finished sessions' : 'this finished session';
  return { target, subject, worded: `Close ${what}?\n${lines.join('\n')}${stays}` };
}

export const refuseUnjudged = (gate) =>
  gate && refuse('answered', `G${gate.id} has an answer not judged yet: end your turn, jorch tells what it gives`);

// What a new gate is about: a session asks about itself or words a choice, the orchestrator asks the go of a plan or of a need,
// whatever its repository.
export function about(tx, actor, type, { file, need, kind, repo: named, own, findings, update, usage, day, to, proposal, of, until, trial, words, later, review, tests, limit, ...list }) {
  if (type === 'instruction') {
    if (!proposal) refuse('gate-type', 'an instruction is asked by jorch instruct');
    return { target: proposal.target, subject: proposal.subject };
  }
  if (own) return { ...targetOf(tx, own.about), subject: own.subject };
  if (type === 'acceptance') {
    const work = ownWork(tx, actor);
    if (work.type === 'talk') {
      if (words !== undefined) refuse('not-a-run', '--words is for a run: a talk asks with --file');
      if (file === undefined) refuse('no-text', 'a talk asks with --file <text>: what the human accepts');
      return talkTrial(tx, actor, work, { trial, review, tests, limit });
    }
    const { tried, ...run } = trialOf(tx, actor, words, later);
    if (file !== undefined || review !== undefined || tests?.length) {
      refuse('not-a-talk', '--file, --review and --test are for a talk: a run shows its work with jorch trial --file <json>');
    }
    return later ? run : { ...run, tried: tried() };
  }
  if (findings) return secretOf(tx, actor, findings, named);
  if (update) {
    checkOrchestrator(tx, actor);
    for (const { id, state, target, tool_use: call, executed } of updatesIn(tx)) {
      if (state === 'decided' && !executed) takeBack(tx, id);
      if (state === 'asked' && !call && target !== update.commit) tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", id);
    }
    return { target: update.commit, subject: 'update', worded: update.question, options: UPDATE };
  }
  if (usage) return day === undefined ? usageOf(tx, actor) : correctionOf(tx, actor, day, to);
  if (type === 'arbitration') {
    const { plan, revision } = ownRun(tx, actor);
    return { plan, revision, target: actor.session };
  }
  if (type === 'closure' && until !== undefined) {
    checkOrchestrator(tx, actor);
    const subject = until && orRefuse('bad-end', `${until} is not a date`, () => new Date(until).toISOString());
    tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND target = 'S0' AND state = 'asked' AND tool_use IS NULL
      AND subject <> ?`, subject);
    return { target: 'S0', subject, held: heldLines(tx).map((line) => `\n${line}`).join('') };
  }
  // A list, or one that is a talk or a framing; any other single address is taken for a former orchestrator.
  const listed = of && (of.includes(',') || aboutTalks(tx, { type, session: actor.session, target: of }));
  if (type === 'closure' && (list.all || listed)) return several(tx, actor, { of, ...list });
  if (type === 'closure' && of) {
    checkOrchestrator(tx, actor);
    if (of === 'S0') refuse('not-relieved', `${of} is not a relieved orchestrator`); // the target of the one ahead
    return { target: of };
  }
  if (type === 'closure') {
    const cover = covered(tx, actor.session, { inside: true });
    const nothing = `covers ${actor.session}: ask nothing, end your turn`;
    if (cover && !cover.why) refuse('nothing-to-ask', `G${cover.id}, the yes given ahead, ${nothing}`);
    const run = tx.get('SELECT plan, revision FROM run WHERE session = ? AND live = 1', actor.session);
    return { ...run, target: actor.session };
  }
  checkOrchestrator(tx, actor);
  if (need !== undefined) {
    const { path } = repoFor(tx, actor, named);
    // Asked under another name or type, it ends what was open about it. One answered elsewhere is left: its session may be gone.
    const others = "type = 'go' AND plan IS NULL AND state = 'asked' AND repo = ? AND target = ? AND subject <> ?";
    const sql = `SELECT id FROM gate WHERE ${others} AND tool_use IS NOT NULL AND session = ?`;
    refuseUnjudged(tx.get(sql, path, need, kind, actor.session));
    tx.run(`UPDATE gate SET state = 'lapsed' WHERE ${others} AND tool_use IS NULL`, path, need, kind);
    return { target: need, subject: kind, repo: path };
  }
  const { path: repo, trunk, file: asked } = locate(tx, file);
  const { id: name, path, revision } = readPlan(repo, trunk, asked, (it) => refOf(tx, { repo, name: it }));
  tx.run('INSERT INTO plan (repo, name, path) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', repo, name, path);
  const plan = tx.get('SELECT * FROM plan WHERE repo = ? AND name = ?', repo, name);
  if (plan.path !== path) {
    const moved = !revisionOf(repo, trunk, plan.path) && !liveRun(tx, plan.id);
    if (!moved) refuse('plan-id-taken', `the id ${refOf(tx, plan)} belongs to ${plan.path}`);
    tx.run('UPDATE plan SET path = ? WHERE id = ?', path, plan.id);
  }
  return { plan: plan.id, revision, target: name };
}
