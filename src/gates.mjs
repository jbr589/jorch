// The gates: closed questions that only the human decides, in the session that asked them. The harness asks the question that
// `ask` returns, and its hook gives what the human chose to `answer`.
import { isDeepStrictEqual } from 'node:util';
import { ceilingOf, correctionIn, dayKey, dayName, figures, isCorrection, isUsage, quotaAt } from './ceiling.mjs';
import { git, loadAdapters, orRefuse, quoted, refuse, runGit, tryOr } from './config.mjs';
import { addresses, closureAnswers, closureChoices, closureSaid, consult, heard, keptOpen, reportOf, targetOf, yesOf } from './decide.mjs';
import { foresee } from './foresee.mjs';
import { commitOf, headOf, inFlight, touchedFiles } from './git.mjs';
import { holding, said } from './guard.mjs';
import { decided, outdated } from './instruction.mjs';
import { LARGE, askGo, estimateText, findPlan, isBrief, levelOf, locate, namedPlan, planAt, plansNamed, readPlan, revisionOf } from './plan.mjs';
import { levelText, modelOf } from './policy.mjs';
import { midnight } from './quota.mjs';
import { checkOrchestrator, notify, ownRun, ownWork } from './registry.mjs';
import { checkFolder, labelOf, refOf, repoFor } from './repo.mjs';
import { GRADES, readReview, serious } from './review.mjs';
import { strayFiles } from './scan.mjs';
import { jsonIn, screened, textIn } from './secrets.mjs';
import { goNext, needs, waits } from './slots.mjs';

// The question, then the options: label, act that it allows, description. The recommended one comes first, with the mark that
// the question tool wants in its label: were the agent to add it, the answer would no longer match.
const TYPES = {
  go: [
    ({ revision, level }, plan) => `Give the go to plan ${plan.ref} (${plan.path}, revision ${revision.slice(0, 12)})?${level}`,
    ['Give the go (Recommended)', 'go', 'It may be launched, then merged into the trunk once green, at this revision only.'],
    ['Not now', null, 'Nothing starts, and a go already given is withdrawn: nothing more is merged.'],
  ],
  arbitration: [
    ({ session }, plan) => `The task of plan ${plan.ref} failed twice in ${session}. What now?`,
    ['Rewrite the plan (Recommended)', 'withdraw', 'The go is withdrawn and the session closed; its branch is kept.'],
    ['Abandon the plan', 'abandon', 'The plan is given up for good and the session closed; its branch is kept.'],
  ],
  acceptance: [
    ({ session, subject, stray }, plan, trial) => `Accept the work of plan ${plan.ref}, commit ${subject.slice(0, 12)} of ${session}? \
Nothing is merged yet.${stray}\n\n${trial}`,
    ['Accept it (Recommended)', 'accept', 'This commit, and no other, may be merged into the trunk once green there.'],
    ['Not as it is', null, 'Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again.'],
  ],
  closure: [
    ({ session }, plan) => `Close session ${session} (plan ${plan.ref})?`,
    ['Close it (Recommended)', 'close', 'Its merged work is removed. If the plan is not done, all is kept and the go withdrawn.'],
    ['Keep it open', null, 'The session goes on, and its report will have to be filed again.'],
  ],
};
// The go of a need: of no plan, so its target is the need and its subject `<type> <NAME>`, of the session to start.
const NEED = [
  ({ target, subject, label, level }) =>
    `Give the go to start a ${subject.replace(' ', ' named ')}${label ? ` in ${label}` : ''} for this need?${level}\n${target}`,
  ['Give the go (Recommended)', 'go', 'One session may be started for this need.'],
  ['Not now', null, 'Nothing starts, and a go already given for this need allows nothing.'],
];
// The restriction of several sessions, which `jorch instruct` words, or its end.
const CONFIRM = [
  ['Confirm it (Recommended)', 'activate', 'jorch refuses what it blocks, until it ends or you lift it.'],
  ['Not now', null, 'Nothing is restricted.'],
];
const LIFT = [
  ['Lift it (Recommended)', 'lift', 'Its refusals go; nothing else comes back.'],
  ['Keep it', null, 'It stays in force.'],
];
// Whether what the scanner has found is a secret: its target is the findings, one for each line, its subject `secret`. A session may
// give that subject to a choice of its own: only this one has the act `free`.
const SECRET = [
  ({ target, label }) => `Is this a secret${label ? `, in ${label}` : ''}? The scanner names it by its commit, file, rule and line:\n${quoted(target)}`,
  ['It is a secret (Recommended)', null, 'Nothing is freed: it has to be taken out of the commits before they go further.'],
  ['It is none', 'free', 'These findings, and no other, are let through in this repository from now on.'],
];
const isSecret = ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'secret' && JSON.parse(options).some(([, act]) => act === 'free');
// The findings that the human has said to be none in a repository. The last answer about each counts.
export function freedIn(tx, repo) {
  const sql = `SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'secret' AND state = 'decided' AND repo = ?
    ORDER BY decided_at, id`;
  const last = new Map(tx.all(sql, repo).filter(isSecret).flatMap((gate) => gate.target.split('\n').map((one) => [one, gate.decision])));
  return [...last.keys()].filter((one) => last.get(one) === 'free');
}
// What the question about `findings` is about, whoever asks it: no plan, or the end of one would lapse it.
function secretOf(tx, actor, findings, named) {
  const { path: repo } = repoFor(tx, actor, named);
  const isFinding = (one) => /^[0-9a-f]{40,64}:[^\p{Cc}]+:[^\p{Cc}:]+:\d+$/u.test(one) && commitOf(repo, one.split(':')[0]);
  const wrong = findings.find((one) => !isFinding(one));
  if (wrong !== undefined) refuse('bad-finding', `${wrong} is not <commit>:<file>:<rule>:<line>, of a commit of ${repo}`);
  return { target: [...new Set(findings)].sort().join('\n'), subject: 'secret', repo };
}

// The update of jorch, asked by the orchestrator, which jorch words too: its target is the full id of a commit, its subject `update`.
const UPDATE = [
  ['Update it (Recommended)', 'update', 'The registry is copied, then this commit is installed, and no other. No session is stopped.'],
  ['Not now', null, 'Nothing changes, and a yes given before to an update is over.'],
];
const isUpdate = ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'update' && JSON.parse(options).some(([, act]) => act === 'update');
// Every one of them, the last one asked first: it alone counts, whoever asked it.
const updatesIn = (tx) =>
  tx.all("SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'update' ORDER BY id DESC").filter(isUpdate);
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

// Whether the launches may go on above the ceiling of the day, asked by the orchestrator, which jorch words too: its target is the
// day, its subject `usage`.
const USAGE = [
  ['Launch until midnight (Recommended)', 'over', 'Every plan with its go may start until midnight.'],
  ['Wait until tomorrow', 'wait', 'Nothing starts, and what runs goes on.'],
];
// Those of jorch about the ceiling that are open and not answered, `kind` telling which.
const unanswered = (tx, kind) => tx.all(`SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'usage' AND state = 'asked'
  AND tool_use IS NULL ORDER BY id`).filter(kind);
const dayIn = ({ target }) => correctionIn(target).day;
// A question that nobody has answered is void once its day is over.
export const voided = (tx, now) => unanswered(tx, (gate) => (isUsage(gate) || isCorrection(gate)) && dayIn(gate) < dayKey(now))
  .map((gate) => (own) => lapse(own, gate, `its day, ${dayIn(gate)}, is over`));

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

// An answer about the ceiling that comes too late: after the day of its target, or after a reset of the week since the question.
// For a correction, only a reset during its day: one before it changes nothing.
function tooLate(tx, gate) {
  const { asked_at: asked, decided_at: decided } = gate;
  const [day, at] = [dayIn(gate), decided ?? Date.now()];
  if (dayKey(at) > day) return ['too-late', `its day, ${day}, was over when it was answered`];
  const { reset } = quotaAt(tx, tx.dir, at);
  const since = isCorrection(gate) ? Math.max(asked, midnight(Date.parse(`${day}T12:00`))) : asked;
  return reset > since && reset <= at ? ['too-late', 'the week was reset between the question and its answer'] : null;
}

// The closure of a session without a run.
const END = [
  ({ session }) => `Close session ${session}?`,
  ['Close it (Recommended)', 'close', 'Its worktree goes, ignored files too; with work that is not merged, all is kept.'],
  TYPES.closure[2],
];

// The closure of finished talks and framings, one or several, asked by the orchestrator: its target is their addresses.
const SEVERAL = [
  ['Close them (Recommended)', 'close', 'The worktree of each goes, ignored files too; all is kept where work is not merged.'],
  ['Keep them open', null, 'Nothing is closed, and you are not asked about them again before a new report.'],
];
// The closure of the former orchestrator, asked by the one who holds its job: its target is not the session that asks.
const FORMER = [
  ({ target }) => `Close ${target}, the former orchestrator? Its conversation is kept. \
Look at its window first: jorch show ${target}`,
  ['Close it (Recommended)', 'close', 'Its harness, and what it left running, are stopped. Nothing is deleted.'],
  ['Keep it open', null, 'It stays relieved: it has no right left.'],
];
// The same, given ahead for each finished session: its target is the role, its subject its end, or nothing.
const AHEAD = [
  ({ subject, held }) => `From now on, close each finished talk or framing, and each orchestrator that has handed its job over, \
without asking you? It holds until ${subject ? new Date(subject) : 'you take it back'}.${held}`,
  ['Close them (Recommended)', 'ahead', 'Their conversations are kept, unmerged work too, and you are told of each. \
None is closed this way if you wrote there after its report or its note.'],
  ['Ask me each time', null, 'Nothing is closed without a question, and a yes given ahead before is over.'],
];

// Claude Code shows no question, label or description above `limit` characters, and the human would wait for nothing. `options`: as
// they are recorded. `way`: what shortens them.
function checkShown(question, options, limit, way) {
  const parts = [['the question', question], ...options.flatMap(([label, , description], rank) =>
    [[`the label of option ${rank + 1}`, label], [`the description of option ${rank + 1}`, description]])];
  const over = parts.filter(([, text]) => text.length > limit)
    .map(([what, { length }]) => `${length - limit} character${length - limit > 1 ? 's' : ''} off ${what}`);
  if (over.length) refuse('question-too-long', `Claude Code shows ${limit} characters at most: take ${over.join(', and ')}. ${way}`);
}
// What jorch words itself cannot be rewritten by who asks: the way out is to ask about less.
const shorter = ({ findings, all, of }) => (findings ? 'Ask about the findings in several questions'
  : all ? 'Leave sessions out with --keep' : of ? 'Name fewer sessions' : 'Shorten the text, then ask again');

const liveRun = (tx, plan) => tx.get('SELECT * FROM run WHERE plan = ? AND live = 1', plan);
const shown = (gate) => JSON.parse(gate.options).map(([label, , description]) => ({ label, description }));
// A plan with the trunk of its repository, and its full name, `ref`.
export function planOf(tx, id) {
  const row = tx.get('SELECT plan.*, repo.trunk FROM plan JOIN repo ON repo.path = plan.repo WHERE id = ?', id);
  return { ...row, ref: refOf(tx, row) };
}

// A choice of design or scope, which the session words itself. It allows no act: the answer is only recorded. But with a review, the
// one option that holds `deliver` has the act of that name, and the question is about the session that asks.
function choice(file, session, delivering) {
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
function delivery(tx, actor, own, file) {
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

// The work that the human is to try: the commit that the run would merge now. An unanswered question about another one is over,
// unless the human is reading it. So is what the run was told of the former answers: it has acted on them.
function trialOf(tx, actor) {
  const run = ownRun(tx, actor);
  const { id, plan, name, revision, repo, trunk, worktree } = run;
  const none = `plan ${refOf(tx, { repo, name })} asks for none: once reviewed, jorch integrate`;
  const { acceptance, scope } = planAt(repo, revision);
  if (!acceptance) refuse('no-acceptance', none);
  const head = headOf(worktree);
  const merged = tx.get("SELECT 1 FROM integration WHERE run = ? AND head = ? AND state = 'integrated'", id, head);
  if (merged) refuse('already-merged', `${head} is on ${trunk} already: go on to the report; what is missing is a new plan`);
  const checked = tx.get("SELECT checked_commit AS at FROM task WHERE run = ? AND state = 'done'", id)?.at;
  if (checked !== head) refuse('not-checked', `the task is not checked green at ${head}: jorch task check`);
  const { files } = inFlight(repo, worktree, trunk, false);
  if (files.length) refuse('not-checked', `files not committed: take them out, or commit and check them: ${files.join(', ')}`);
  const no = foresee(tx, run, head, actor.attempt);
  if (no) throw no; // the yes would be lost: corrected, then checked and asked again
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE session = ? AND type = 'acceptance' AND state = 'asked' AND tool_use IS NULL
    AND subject <> ? AND (SELECT dialog ->> 'tool' FROM session WHERE address = gate.session) IS NOT 'AskUserQuestion'`,
  actor.session, head);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND recipient = ?", actor.session);
  return { plan, revision, target: name, subject: head, stray: strayLines(repo, trunk, head, scope) };
}

// The gate by which the human accepts this very commit, when its plan asks for it. The last question about it counts, whatever
// came of it: open, or answered and not judged yet, it already takes a former yes back. So does a go given since.
export function checkAccepted(tx, { plan, name, repo, revision, head }) {
  if (!planAt(repo, revision).acceptance) return undefined;
  const about = "type = 'acceptance' AND plan = ? AND revision = ? AND subject = ?";
  const last = tx.get(`SELECT * FROM gate WHERE ${about} ORDER BY id DESC`, plan, revision, head);
  const { at } = tx.get("SELECT max(decided_at) AS at FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ?", plan);
  if (last?.decision === 'accept' && last.decided_at > at) return `G${last.id}`;
  const again = 'run this again, and if nothing changes, end your turn: jorch tells you what it gives';
  if (last?.state === 'asked' && last.answer) refuse('not-accepted', `the answer to G${last.id} is not judged yet: ${again}`);
  const found = last ? ` (last question: G${last.id}, ${last.answer ?? last.state})` : '';
  const ref = refOf(tx, { repo, name });
  const needs = `plan ${ref} needs the yes of the human to this very commit, ${head.slice(0, 12)}, since its last go`;
  return refuse('not-accepted', `${needs}${found}: jorch gate ask acceptance --file <what to try>`);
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

// The last question counts, whatever came of it: asked again, it has ended the former yes. It is about the role, so whatever the
// repository of who asked it.
const lastAhead = (tx) => tx.get("SELECT * FROM gate WHERE type = 'closure' AND target = 'S0' ORDER BY id DESC");
// The yes given ahead that is in force at `now`, or undefined.
export function aheadOf(tx, now = Date.now()) {
  const last = lastAhead(tx);
  return last?.decision === 'ahead' && !(Date.parse(last.subject) <= now) ? last : undefined;
}

// The last answer of the human about a session, when it is no yes for it: it keeps it out of the yes ahead. So do their words
// about a former orchestrator, which a row written before this version holds without a time.
function keptFromAhead(tx, address) {
  const said = closureSaid(tx, address);
  if (said && !(said.decision === 'close' && !addresses(said.subject).includes(address))) return said;
  return tx.get(`SELECT id FROM gate WHERE type = 'closure' AND target = ?1 AND session <> ?1 AND note IS NOT NULL
    AND decided_at IS NULL`, address);
}
export const aheadFor = (tx, address, now) => (keptFromAhead(tx, address) ? undefined : aheadOf(tx, now));
const heldLines = (tx) => tx.all(`SELECT address FROM session WHERE state <> 'closed' AND (type IN ('talk', 'framing')
  OR state = 'relieved') ORDER BY rowid`).map(({ address }) => [address, keptFromAhead(tx, address)]).filter(([, by]) => by)
  .map(([address, by]) => `${address} is left out: the last answer about it, G${by.id}, is no yes.`);
// The sessions of an announcement that the human has answered about since its text, or with an answer recorded after it: also one
// that a later answer to an older announcement hides, as a yes that the words recorded here have taken back.
const answeredSince = (tx, { id, asked_at: asked, target }) => addresses(target)
  .map((address) => [address, closureAnswers(tx, address).find((said) => said.decided_at >= asked || said.id > id)])
  .filter(([, said]) => said);
const unclosed = (tx, address) => tx.get("SELECT type FROM session WHERE address = ? AND state <> 'closed'", address);

const talks = (tx) => tx.all("SELECT * FROM session WHERE type IN ('talk', 'framing') AND state <> 'closed' ORDER BY rowid");
// Whether a gate asks about talks and framings. Their target never holds a former orchestrator, nor the session that asks.
const aboutTalks = (tx, { type, session, target }) => type === 'closure' && target !== session && (target.includes(' ')
  || Boolean(tx.get("SELECT 1 FROM session WHERE address = ? AND type IN ('talk', 'framing')", target)));
const given = (text = '') => [...new Set(text.split(',').map((one) => one.trim()).filter(Boolean))];

// Why `--all` leaves out a session that is finished, or undefined.
function leftOut(tx, address, closable, ownYes) {
  const why = closable(tx, address);
  // Their yes to its own question answers what they wrote before it. Only what still holds `jorch close` back comes first.
  const own = !['turn-running', 'in-flight'].includes(why?.[0]) && ownYes(tx, address);
  if (why && !own) return why[1];
  const said = own || closureSaid(tx, address);
  if (own || yesOf(said, address, reportOf(tx, address))) return `the yes of G${said.id} is to be carried out: jorch close ${address}`;
  const ahead = aheadFor(tx, address);
  if (ahead) return `G${ahead.id}, the yes given ahead, closes it: jorch close ${address}`;
  const kept = keptOpen(tx, address);
  const way = `on their words, jorch gate ask closure --session ${address} --announce`;
  return kept && `the human keeps it open (G${kept.id}): ${way}`;
}

// One question about several talks and framings: those of `of`, or with `all` each that is finished and can be closed, but those
// of `keep`. `left` receives why each other finished one is not asked about. `closable(tx, address)` says why one cannot be closed,
// and `ownYes(tx, address)` gives their yes to its own question.
function several(tx, actor, { all, of, keep, left = [], closable, ownYes, byName }) {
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
    const why = all && leftOut(tx, address, closable, ownYes);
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
    return `${address} ${name}, ${type}${label ? `, in ${label}` : ''}`;
  });
  const stays = subject && `\n${addresses(subject).join(', ')} ${kept.length > 1 ? 'stay' : 'stays'} open.`;
  const what = chosen.length > 1 ? 'these finished sessions' : 'this finished session';
  return { target, subject, worded: `Close ${what}?\n${lines.join('\n')}${stays}` };
}

const refuseUnjudged = (gate) =>
  gate && refuse('answered', `G${gate.id} has an answer not judged yet: end your turn, jorch tells what it gives`);

// What a new gate is about: a session asks about itself or words a choice, the orchestrator asks the go of a plan or of a need,
// whatever its repository.
function about(tx, actor, type, { file, need, kind, repo: named, own, findings, update, usage, day, to, proposal, of, until, ...list }) {
  if (type === 'instruction') {
    if (!proposal) refuse('gate-type', 'an instruction is asked by jorch instruct');
    return { target: proposal.target, subject: proposal.subject };
  }
  if (own) return { ...targetOf(tx, own.about), subject: own.subject };
  if (type === 'acceptance') return trialOf(tx, actor);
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

// The decision of the human on a run that failed twice, as long as it is to be carried out.
export const pendingArbitration = (tx, session) =>
  tx.get(`SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0
    AND decision IN ('withdraw', 'abandon')`, session); // neither a choice of design nor an update is about it

// Why this gate cannot be asked, or can no longer be decided: [code, reason]. Checked again when the answer comes.
function obstacle(tx, gate) {
  const { type, session, plan: id, revision, target, subject } = gate;
  // Not before it is asked: it has no time yet.
  if (gate.asked_at && (isUsage(gate) || isCorrection(gate))) return tooLate(tx, gate);
  if (type === 'instruction') return outdated(tx, { target, subject });
  if (type === 'closure' && target === 'S0') {
    return Date.parse(subject) <= Date.now() ? ['bad-end', `its end, ${subject}, has passed`] : null;
  }
  // One that can no longer be closed holds back neither the question nor the closure of the others.
  if (aboutTalks(tx, { type, session, target })) {
    const open = talks(tx).some((row) => addresses(target).includes(row.address));
    return open ? null : ['target-closed', `${target.replaceAll(' ', ', ')}: closed already`];
  }
  if (type === 'closure' && target !== session) {
    const relieved = "SELECT 1 FROM session WHERE address = ? AND type = 'orchestrator' AND state = 'relieved'";
    return tx.get(relieved, target) ? null : ['not-relieved', `${target} is not a relieved orchestrator`];
  }
  if (type === 'closure') {
    const reported = tx.get("SELECT 1 FROM session WHERE address = ? AND state = 'reported'", session);
    return reported ? null : ['not-reported', `${session} has no current report`];
  }
  if (type === 'arbitration' && !subject) {
    const { answer: decided } = pendingArbitration(tx, session) ?? {};
    if (decided) return ['already-decided', `the human has decided "${decided}", and the orchestrator carries it out`];
    const failed = "SELECT 1 FROM task JOIN run ON id = run WHERE session = ? AND state = 'failed' AND failures > 1";
    return tx.get(failed, session) ? null : ['not-failed-twice', `the task of ${session} has not failed twice`];
  }
  if (!id) {
    const closed = type === 'arbitration' && tx.get("SELECT 1 FROM session WHERE address = ? AND state = 'closed'", target);
    return closed ? ['target-closed', `${target} is closed`] : null;
  }
  const { repo, trunk, path, ref, state } = planOf(tx, id);
  if (['done', 'abandoned'].includes(state)) return ['plan-over', `plan ${ref} is ${state}`];
  checkFolder(tx.get('SELECT * FROM repo WHERE path = ?', repo)); // thrown: once it is back, the gate can be decided
  const changed = revisionOf(repo, trunk, path) !== revision;
  if (changed) return ['revision-changed', `${refOf(tx, { repo, name: path })} has changed on ${trunk}`];
  if (type === 'acceptance' && state !== 'running') return ['no-go', `plan ${ref} has no go: it is ${state}`];
  const run = liveRun(tx, id);
  if (type !== 'go' || !run || run.revision === revision) return null;
  return ['other-revision-live', `${run.session} runs another revision of plan ${ref}: abandon ${run.session} first`];
}

// What the question of a go says of the level: who writes the work of a plan, and what this replaces; for a need, what is asked.
function levelLine(tx, { plan: id, revision, repo }, asked) {
  const text = revision ? planAt(repo, revision) : {}; // a need has no text
  const next = levelOf(tx, { id, revision }, text, asked);
  for (const level of [next, text]) modelOf(level); // refused before the human is asked, the text even when another one is given
  if (!revision) return next.tier ?? next.effort ? `\nThe session: ${levelText(next)}.` : '';
  const [what, was] = [next, levelOf(tx, { id, revision }, text)].map(levelText);
  const run = what !== was && liveRun(tx, id);
  const changed = `${what === was ? '' : `, instead of ${was}`}.${run ? ` ${run.session} has it from its next resume.` : ''}`;
  return `\nWrites the work: ${text.role}, ${what}${changed}`;
}

// What it says under the level: the estimate, that the plan is large when it is, then for a brief the whole file, which nobody else
// has shown to the human.
function textLines({ repo, path }, revision) {
  const file = isBrief(path) ? `\n\n${git(repo, ['cat-file', 'blob', revision]).replace(/[\r\n]+$/, '')}` : '';
  const { estimate, dod } = planAt(repo, revision);
  const large = dod.length >= LARGE ? `\nLarge plan: ${dod.length} points in its definition of done. From ${LARGE} on, \
it may be better cut into several plans.` : '';
  return `\nEstimate: ${estimateText(estimate)}.${large}${file}`;
}

// What the question of a go holds under its first line: the level, what wins over its effort, Chrome, and what the text of a plan says.
function goLines(tx, gate, plan, { tier, effort, chrome, rival }) {
  const line = levelLine(tx, gate, { tier, effort });
  const wins = line && rival?.(gate.repo, tx.get('SELECT trunk FROM repo WHERE path = ?', gate.repo).trunk);
  const browser = chrome && '\nWith Claude in Chrome: this session can act in your browser, with the accounts signed in there.';
  return [line, wins && `\n${wins}`, browser, plan && textLines(plan, gate.revision)].filter(Boolean).join('');
}

// A brief whose go could not be shown is refused before it lands: by the whole question of this go, at the level of its text.
// `revision`: its blob, which the trunk need not have yet.
export function checkBrief(tx, { repo, path, name, revision }, { limit, rival }) {
  const plan = { repo, path, ref: refOf(tx, { repo, name }) };
  const [question, ...options] = TYPES.go;
  const level = goLines(tx, { repo, plan: null, revision }, plan, { rival });
  checkShown(question({ revision, level }, plan), options, limit, 'Shorten the brief, which it holds whole, and give it again');
}

// A go in writing would count for a text that the human has not read.
const checkRead = (tx, plan) => isBrief(plan?.path)
  && refuse('brief-question', `a brief has its go by its question only, which shows the whole file: ${askGo(tx, plan)}`);

// What the text of an announcement holds for a yes to count: its number, the plan or the need and its name, the level and Chrome if
// asked.
function mustHold(tx, { id, type, plan, revision, target, subject, tier, effort, chrome }) {
  if (type === 'closure') return [`G${id}`, ...addresses(target), ...addresses(subject)];
  const { repo, ref = target } = plan ? planOf(tx, plan) : {};
  const level = plan ? levelOf(tx, { id: plan, revision }, planAt(repo, revision), { tier, effort }) : { tier, effort };
  return [`G${id}`, ref, subject.split(' ')[1], level.tier, level.effort, chrome && 'Claude in Chrome'].filter(Boolean);
}
const listed = (texts) => texts.map((text) => JSON.stringify(text)).join(', ');
const order = ({ type }) => `the number first, then the rest, before the number of another gate, and no \
${type === 'closure' ? 'session' : 'plan or need'} named earlier under another number`;

// Records the gate and returns the input of the question tool, to be passed on as it is; `announce`, for a go or a closure,
// returns a text to say instead, and nothing is shown.
export function ask(registry, actor, type, file, { announce, limit, review, ...more } = {}) {
  if (!Number.isInteger(limit)) throw new Error('ask: the caller gives the limit of the harness on what it shows');
  const known = type === 'instruction' || Object.hasOwn(TYPES, type);
  if (!known) refuse('gate-type', `this version asks ${Object.keys(TYPES).join(', ')}, not ${type}`);
  if (!actor.session) refuse('no-session', 'a gate is asked by a session, where the human answers it');
  const own = type === 'arbitration' && file ? choice(file, actor.session, review !== undefined) : null;
  const trial = type === 'acceptance' ? textIn(file) : '';
  return registry.write(actor, 'gate-ask', (tx, event) => {
    const asked = review === undefined ? own : delivery(tx, actor, own, review);
    const row = record(tx, actor, type, file, { own: asked, trial, announce, ...more });
    if (!announce) checkShown(row.question, JSON.parse(row.options), limit, shorter(more)); // thrown, it takes all of this back
    event.object = `G${row.id}`;
    if (more.again) event.detail = { again: more.again };
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-unanswered' AND object = ?", event.object);
    if (type === 'closure') tx.run("UPDATE notice SET handled = 1 WHERE kind = 'closure-needed' AND object = ?", row.session);
    if (!announce) return { questions: [{ question: row.question, header: event.object, options: shown(row), multiSelect: false }] };
    const act = type === 'closure' ? 'closes' : 'starts';
    return `${event.object} is announced: no question shows, and nothing ${act} by itself.\n${row.question}
Say it to the human as text, which holds ${listed(mustHold(tx, row))}: ${order(row)}. Once they say yes:
jorch gate yes ${event.object} --words "<their exact words>"`;
  });
}

// The row of a gate asked or announced. An open one is asked again unchanged, but for its level and Chrome. `rival`, of the adapter,
// says when a setting of the harness wins over the effort. `chrome`: of the go of a need, whose session is to have Claude in Chrome;
// `checkPayer` then refuses one that could not. It comes from the command: to import the launch here would close a loop of modules.
function record(tx, actor, type, file, { need, own, trial, again, proposal, tier, effort, chrome, checkPayer, rival, announce, ...more }) {
  if (chrome) checkPayer(tx);
  const what = about(tx, actor, type, { file, need, own, proposal, ...more });
  const asked = { plan: null, revision: null, subject: '', ...what };
  const plan = asked.plan && planOf(tx, asked.plan);
  if (announce) checkRead(tx, plan);
  const repo = asked.repo ?? plan?.repo ?? tx.get('SELECT repo FROM session WHERE address = ?', actor.session).repo;
  const gate = { type, session: actor.session, ...asked, repo };
  const why = obstacle(tx, gate);
  if (why) refuse(...why);
  const { session, revision, target, subject } = gate;
  const open = "session = ? AND type = ? AND repo = ? AND target = ? AND subject = ? AND state = 'asked'";
  const key = [session, type, repo, target, subject];
  // An announcement and a question never share a number, nor do two announced that differ in level or in Chrome; an answer not judged
  // yet keeps its own.
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE ${open} AND (revision IS NOT ? OR tool_use IS NULL
    AND ((asks = 0) <> ? OR asks = 0 AND (tier IS NOT ? OR effort IS NOT ? OR chrome <> ?)))`,
  ...key, revision, announce ? 1 : 0, tier ?? null, effort ?? null, Number(Boolean(chrome)));
  // Answered about one of its sessions since, the same list is announced under a new number.
  const before = announce && type === 'closure' && tx.get(`SELECT * FROM gate WHERE ${open} AND asks = 0`, ...key);
  if (before && answeredSince(tx, before).length) tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", before.id);
  const given = tx.get(`SELECT id FROM gate WHERE ${open} AND tool_use IS NOT NULL`, ...key);
  refuseUnjudged(given);
  const added = own ? consult(tx, gate, tx.get(`SELECT asked_at FROM gate WHERE ${open}`, ...key), again) : '';
  const end = target === session ? END : target === 'S0' ? AHEAD : FORMER;
  const fixed = more.findings ? SECRET : need !== undefined && type === 'go' ? NEED : type === 'closure' && !plan ? end : TYPES[type];
  const stated = proposal && [() => proposal.question, ...(proposal.lift ? LIFT : CONFIRM)];
  const worded = what.worded && [() => what.worded, ...(what.options ?? SEVERAL)];
  const [question, ...options] = own ? [() => own.question + added, ...own.options] : stated ?? worded ?? fixed;
  const level = type === 'go' ? goLines(tx, gate, plan, { tier, effort, chrome, rival }) : '';
  const text = question({ ...gate, label: labelOf(tx, repo), level }, plan, trial);
  const sql = `INSERT INTO gate (session, type, repo, target, subject, plan, revision, question, options, tier, effort, chrome, asks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET asks = asks + excluded.asks,
    question = excluded.question, options = excluded.options, tier = excluded.tier, effort = excluded.effort,
    chrome = excluded.chrome`;
  const levels = [tier ?? null, effort ?? null, Number(Boolean(chrome))];
  tx.run(sql, ...key, asked.plan, revision, text, JSON.stringify(options), ...levels, announce ? 0 : 1);
  return tx.get(`SELECT * FROM gate WHERE ${open}`, ...key);
}

// Applies a decision, and tells who has to carry it out. Returns what is left to do.
function conclude(tx, gate, decision) {
  const { id, type, session, answer: chosen } = gate;
  // Of an acceptance, a secret or a yes to deliver, the session is told: its merge may have been refused until now, and its turn be
  // over.
  const told = type === 'acceptance' || isSecret(gate) || decision === 'deliver';
  const [reader, next] = [told ? session : 'S0', apply(tx, gate, decision)];
  // Kept, and told to nobody, when nothing is left to carry out: unless the closure of a session that has reported waited for it.
  const over = type === 'instruction' || next.startsWith('nothing to ');
  const freed = over && reportOf(tx, session)?.verdict === 'done';
  const then = freed ? `${session} has reported done and may now be closed: jorch status says how` : next;
  notify(tx, reader, 'gate-decided', `G${id}`, `G${id} (${type}, ${session}): "${chosen}"`, then, null, Number(over && !freed));
  return next;
}

// Whether the message of this time is not the last word on the go of a plan: asked, answered, withdrawn or lapsed at that time or
// since. A question asked twice, or answered with free words, keeps no time of that: it counts for this session and this version
// until a later go is decided. So does a go open or in force with a level of its own, that no message gives.
const saidSince = (tx, repo, name, at, session, revision) => tx.get(`WITH own AS (SELECT gate.*, plan.state AS now FROM gate
    JOIN plan ON plan.id = plan WHERE type = 'go' AND gate.repo = ?1 AND target = ?2)
  SELECT 1 FROM own WHERE decided_at >= ?3
    OR asks > 0 AND (asked_at >= ?3 OR session = ?4 AND revision = ?5 AND (asks > 1 OR note IS NOT NULL)
      AND id > ifnull((SELECT max(id) FROM own WHERE state = 'decided'), 0))
    OR ifnull(tier, effort) IS NOT NULL AND (state = 'asked' OR decision = 'go' AND now IN ('queued', 'running'))
  UNION ALL SELECT 1 FROM notice WHERE at >= ?3 AND (kind = 'go-withdrawn' AND object = ?2 || ' in ' || ?1
    OR kind = 'gate-lapsed' AND object IN (SELECT 'G' || id FROM own))`, repo, name, at, session, revision);

// The go of a plan that the human names by themselves, in a message of this time: a row at the level of its text, to be given.
function byName(tx, actor, name, at, rival) {
  const { label, file, path: repo, trunk, id } = namedPlan(tx, name);
  checkRead(tx, { repo, path: file });
  // The blob that the trunk had a second before, by the log that git keeps: a warning says that this log begins later.
  const before = `refs/heads/${trunk}@{${Math.floor(at / 1000) - 1}}:${file}`;
  const { stderr, stdout } = runGit(repo, ['rev-parse', '--verify', before], [0, 128]);
  const now = revisionOf(repo, trunk, file);
  if (stderr || stdout.trim() !== now) {
    const when = new Date(at).toISOString();
    refuse('revision-changed', `${trunk} did not have this version of ${file} at ${when}, when it was named, or git cannot tell`);
  }
  const done = tx.get(`SELECT gate.id, gate.repo, target AS name FROM gate JOIN plan ON plan.id = plan WHERE type = 'go'
    AND decision = 'go' AND gate.repo = ? AND target = ? AND decided_at = ? AND plan.state IN ('queued', 'running')`, repo, id, at);
  if (done) refuse('gate-over', `G${done.id} is already decided: the go is given, jorch launch ${refOf(tx, done)} unless it runs`);
  const why = 'this go was asked, answered or withdrawn since that message, or has a level of its own';
  if (saidSince(tx, repo, id, at, actor.session, now)) refuse('not-last', `${why}: ask the question`);
  // The text of an open announcement may not have been read: another row.
  tx.run("UPDATE gate SET state = 'lapsed' WHERE type = 'go' AND asks = 0 AND state = 'asked' AND repo = ? AND target = ?", repo, id);
  return record(tx, actor, 'go', `${label}:${file}`, { announce: true, rival });
}

// The closure of a session that the human names by themselves, in a message of this time: a row of its own, since the time of an
// open one would count for the reports.
function closureByName(tx, actor, { address, type }, at, closable) {
  const plan = tx.get('SELECT 1 FROM plan WHERE name = ?', address) || tryOr(() => plansNamed(tx, address).length, 0);
  if (plan) refuse('ambiguous-name', `${address} is a plan too: ask the question`);
  if (type === 'run') refuse('not-a-talk', `${address} runs or has run a plan: jorch close ${address} says what closes it`);
  const last = closureSaid(tx, address);
  if (last?.decided_at >= at) refuse('not-last', `G${last.id} was answered about ${address} at that message or since`);
  if (reportOf(tx, address)?.at >= at) refuse('not-last', `${address} has filed a report since that message`);
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND session = ? AND target = ? AND state = 'asked'
    AND tool_use IS NULL`, actor.session, address);
  return record(tx, actor, 'closure', undefined, { announce: true, of: address, closable, byName: true });
}

// The yes given ahead in writing: never twice by one message, nor once it was asked or taken back since. A question asked twice
// or answered in words, and not chosen, keeps no time of that.
function aheadGiven(tx, actor, at, until) {
  const ahead = "type = 'closure' AND target = 'S0'";
  const since = tx.get(`SELECT id FROM gate WHERE ${ahead} AND (asked_at >= ?1 OR decided_at >= ?1
      OR id = (SELECT max(id) FROM gate WHERE ${ahead}) AND state <> 'decided' AND (asks > 1 OR note IS NOT NULL))
    UNION ALL SELECT substr(object, 2) FROM notice WHERE kind = 'gate-lapsed' AND at >= ?1
    AND object IN (SELECT 'G' || id FROM gate WHERE ${ahead})`, at);
  const why = `G${since?.id} was asked, given or taken back since that message, or keeps no time of it`;
  if (since) refuse('not-last', `${why}: jorch gate ask closure --ahead`);
  return record(tx, actor, 'closure', undefined, { announce: true, until });
}

// Records their yes to a closure. `keep`, and what they have answered since the announcement, narrow its list.
function giveClosure(tx, event, gate, { text, words, at, keep, numbered }) {
  const [id, kept, ahead] = [`G${gate.id}`, given(keep), gate.target === 'S0'];
  const other = kept.find((address) => !addresses(gate.target).includes(address));
  if (other) refuse('unknown-session', `${id} does not close ${other}`);
  const answered = new Map(ahead ? [] : answeredSince(tx, gate));
  const out = [...answered].map(([address, said]) => `${address} is left out: the human has answered about it since (G${said.id}).`);
  const rest = ahead ? ['S0']
    : addresses(gate.target).filter((address) => !kept.includes(address) && !answered.has(address) && unclosed(tx, address));
  if (!rest.length) refuse(kept.length ? 'nothing-to-close' : 'not-last', `${id} leaves nothing to close. ${out.join(' ')}`);
  const [decision, target] = [ahead ? 'ahead' : 'close', rest.join(' ')];
  const subject = [...addresses(gate.subject), ...kept].join(' ');
  tx.run(`UPDATE gate SET state = 'decided', decision = ?, source = 'free', entry = ?, answer = ?, decided_at = ?, question = ?,
    target = ?, subject = ? WHERE id = ?`, decision, text, words, at, numbered ? gate.question : '', target, subject, gate.id);
  Object.assign(event, { object: id, detail: { words } });
  const next = conclude(tx, { ...gate, target, subject, answer: words, decided_at: at }, decision);
  const end = subject ? `until ${subject}` : 'until the human takes it back';
  const done = ahead ? [`${id}: yes given ahead, ${end}: jorch gate withdraw ${id} takes it back.`, ...heldLines(tx)]
    : [`${id}: closure given for ${rest.join(', ')}.`, ...out];
  return [...done, `Next: ${next}`].join('\n');
}

const NOT_SAID = 'no message that the human has typed in this session holds these words, whole: quote what they typed \
themselves, not what they pasted or quoted';

// The yes that the human has written: to a go or a closure announced, by its number; for a plan or a session that they name; or
// ahead, `until` its end, empty when it has none. The model says what the words mean; jorch checks who typed them, when, what
// could be read then, and that their message holds no word of refusal, unless `keep` names what stays open. A refusal leaves
// everything as it was.
export async function yes(registry, actor, name, words, { rival, until, keep, closable } = {}) {
  if (!actor.session) refuse('no-session', 'a yes is given by the orchestrator, in whose window the human wrote it');
  const { hasWords, refusalIn, typedSince } = await loadAdapters();
  return registry.write(actor, 'gate-answer', (tx, event) => {
    checkOrchestrator(tx, actor);
    const [numbered, ahead] = [/^G[1-9]\d*$/.test(name), until !== undefined];
    const session = !ahead && /^S[1-9]\d*$/.test(name) && tx.get('SELECT * FROM session WHERE address = ?', name);
    const announced = "SELECT * FROM gate WHERE id = ? AND type IN ('go', 'closure') AND asks = 0 AND session = ?";
    let gate = numbered && tx.get(announced, Number(name.slice(1)), actor.session);
    if (numbered && !gate) refuse('unknown-gate', `${name} is not a go or a closure that this session has announced`);
    // A closure that another one or another list has replaced still takes it: a report never costs a second yes.
    const over = numbered && (gate.state === 'decided' || gate.state === 'lapsed' && gate.type === 'go');
    if (over) refuse('gate-over', `${name} is already ${gate.state}`);
    if (keep !== undefined && gate.type === 'go') refuse('not-a-closure', `${name} is a go, and --keep is for a closure: give it without`);
    if (!numbered && !ahead && !hasWords(words, name)) refuse('not-named', `these words do not hold ${name}: quote those that do`);
    const held = numbered ? mustHold(tx, gate) : [];
    const message = typedSince(...heard(tx, actor.session), words, held, gate.asked_at, gate.type === 'closure');
    if (!message) refuse('not-said', NOT_SAID);
    const { text, at, shown: read } = message;
    if (!read) refuse('not-shown', `typed before your text with ${listed(held)} (${order(gate)}), so without having read it: ask the question`);
    screened(text, 'your message'); // kept whole, so read whole
    const refusal = !given(keep).length && refusalIn(text);
    if (refusal) refuse('maybe-no', `their message holds "${refusal}", which may be a refusal: show the question`);
    const why = numbered && obstacle(tx, gate);
    if (why) refuse(...why);
    gate ||= ahead ? aheadGiven(tx, actor, at, until)
      : session ? closureByName(tx, actor, session, at, closable) : byName(tx, actor, name, at, rival);
    if (gate.type === 'closure') return giveClosure(tx, event, gate, { text, words, at, keep, numbered });
    const sql = `UPDATE gate SET state = 'decided', decision = 'go', source = 'free', entry = ?, answer = ?, decided_at = ?,
      question = ? WHERE id = ?`;
    tx.run(sql, text, words, at, numbered ? gate.question : '', gate.id); // by name, none was read
    Object.assign(event, { object: `G${gate.id}`, detail: { words } });
    const next = conclude(tx, { ...gate, answer: words, decided_at: at }, 'go');
    const [, ...level] = gate.question.split('\n'); // and the need
    const to = gate.plan ? `plan ${planOf(tx, gate.plan).ref}` : 'this need';
    return [`G${gate.id}: go given to ${to}.`, ...level, `Next: ${next}`].join('\n');
  });
}

// The human keeps sessions open, in writing: those of an announcement, by its number, or those that they name. It gives no right,
// so the addresses are not looked for in their words.
export async function keep(registry, actor, name, words) {
  if (!actor.session) refuse('no-session', 'what the human keeps open is recorded by the orchestrator, in whose window they wrote it');
  const { typedSince } = await loadAdapters();
  return registry.write(actor, 'gate-answer', (tx, event) => {
    checkOrchestrator(tx, actor);
    const sql = "SELECT * FROM gate WHERE id = ? AND type = 'closure' AND asks = 0 AND session = ? AND target <> 'S0'";
    const gate = /^G[1-9]\d*$/.test(name) && (tx.get(sql, Number(name.slice(1)), actor.session)
      ?? refuse('unknown-gate', `${name} is not a closure that this session has announced`));
    const { text, at } = typedSince(...heard(tx, actor.session), words)
      ?? refuse('not-said', NOT_SAID);
    screened(text, 'your message');
    const isYes = (said, address) => said?.decision === 'close' && addresses(said.target).includes(address);
    const yesTo = (address) => [closureSaid(tx, address)].find((said) => isYes(said, address));
    // Once decided, its list is also what they kept apart, unless a yes closes it since, and what its text names and an answer took out.
    const apart = gate?.state === 'decided' ? addresses(gate.subject) : [];
    const gone = apart.filter((address) => !yesTo(address));
    const told = (gate?.question?.match(/^S\d+(?= .*, (talk|framing))/gm) ?? []).filter((address) => !apart.includes(address));
    const listed = gate && [...new Set([...addresses(gate.target), ...gone, ...told])].sort((a, b) => a.slice(1) - b.slice(1));
    const named = listed ? listed.filter((address) => unclosed(tx, address)) : given(name);
    const other = named.find((address) => (unclosed(tx, address)?.type ?? 'run') === 'run');
    if (other || !named.length) refuse('unknown-session', `${other ?? name}: no open session without a plan to keep`);
    // Their words win over the yes to any announcement, made before or after them, whichever is recorded first. A later yes by name,
    // which keeps no question, or to a question on screen, stays above them, and its session is left out: also under a yes to an
    // announcement given since, but not under a choice to keep the session. At their time, a yes ranks above the announcement that
    // they decide when its row is the newer one.
    const row = gate && gate.state !== 'decided' ? gate.id : Infinity;
    const wins = (said) => (said.asks || !said.question) && (said.decided_at > at || said.decided_at === at && said.id > row);
    const above = (address) => closureChoices(tx, address).find((said) => !isYes(said, address) || wins(said));
    const left = new Map(named.map((address) => [address, above(address)]).filter(([address, said]) => isYes(said, address)));
    const out = [...left].map(([address, said]) => `${address} is left out: G${said.id} is a yes about it, given with these words or later.`);
    const kept = named.filter((address) => !left.has(address));
    if (!kept.length) refuse('not-last', out.join(' '));
    const decided = "state = 'decided', source = 'free', entry = ?, answer = ?, decided_at = ?";
    const insert = `INSERT INTO gate (session, type, repo, target, question, options, asks, source, entry, answer, decided_at, state)
      VALUES (?1, 'closure', (SELECT repo FROM session WHERE address = ?1), ?, '', '[]', 0, 'free', ?, ?, ?, 'decided')`;
    // An announcement made since these words does not look at the row of an older one: its sessions have a row of their own.
    const since = `SELECT 1 FROM gate WHERE type = 'closure' AND asks = 0 AND id <> ? AND asked_at > ?
      AND instr(' ' || target || ' ', ' ' || ? || ' ')`;
    const own = kept.filter((address) => row === Infinity || tx.get(since, row, at, address));
    for (const address of own) tx.run(insert, actor.session, address, text, words, at);
    if (row !== Infinity) {
      const target = addresses(gate.target).filter((address) => !left.has(address)).join(' ');
      tx.run(`UPDATE gate SET ${decided}, target = ? WHERE id = ?`, text, words, at, target, row);
    }
    for (const address of kept) for (let said = yesTo(address); said; said = yesTo(address)) narrow(tx, said, kept, at);
    // A yes not carried out yet orders no closure of what is kept.
    const due = `SELECT gate.* FROM notice JOIN gate ON object = 'G' || gate.id
      WHERE kind = 'gate-decided' AND handled = 0 AND decision = 'close'`;
    for (const ordered of tx.all(due)) narrow(tx, ordered, kept, at);
    Object.assign(event, { object: gate ? name : kept.join(' '), detail: { words } });
    return [`Kept open on their words: ${kept.join(', ')}. No yes given before or ahead closes what is kept.`, ...out].join('\n');
  });
}

// Takes what the human keeps, by words typed at `at`, out of a yes to a closure and of its notice. With none left, the yes
// decides nothing. What they kept after it is in its subject, as after `--keep`; what they kept before it is not, so that a
// report filed between their words and the yes is one after their words.
function narrow(tx, gate, kept, at) {
  const list = addresses(gate.target);
  const rest = list.filter((address) => !kept.includes(address)).join(' ');
  if (!rest) return takeBack(tx, gate.id);
  const out = at < gate.decided_at ? [] : list.filter((address) => kept.includes(address));
  const subject = [...addresses(gate.subject), ...out].join(' ');
  tx.run('UPDATE gate SET target = ?, subject = ? WHERE id = ?', rest, subject, gate.id);
  const next = apply(tx, { ...gate, target: rest }, 'close');
  const [object, text] = [`G${gate.id}`, `G${gate.id} (closure, ${gate.session}): "${gate.answer}"\nNext: ${next}`];
  const sql = "UPDATE notice SET text = ?, handled = ? WHERE kind = 'gate-decided' AND object = ? AND handled = 0";
  tx.run(sql, text, Number(next.startsWith('nothing to ')), object);
}

// A go answered and not judged yet, or announced, must not give afterwards what is taken back now: its gate lapses, for those
// answered or announced up to `until`, the time of what takes it back. Returns how many there were.
function drop(tx, column, value, why, until = Number.MAX_SAFE_INTEGER) {
  const sql = `SELECT * FROM gate WHERE type = 'go' AND state = 'asked'
    AND (tool_use IS NOT NULL AND decided_at <= ?1 OR asks = 0 AND asked_at <= ?1) AND ${column} = ?2`;
  return tx.all(sql, until, value).map((gate) => lapse(tx, gate, why)).length;
}

// What `gate` asks for undoes a go. One given after it and not judged yet has to be read first: it may forbid it.
export function checkNewerGo(tx, plan, { decided_at: at }) {
  const sql = "SELECT id FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL AND plan = ? AND decided_at > ?";
  const newer = tx.get(sql, plan.id, at);
  if (newer) refuse('answered', `G${newer.id} is a go given since, and not judged yet: try later`);
}

// The go of a need, or a yes to a closure, that is taken back: the answer stays in the log and allows nothing more.
function takeBack(tx, id) {
  tx.run('UPDATE gate SET decision = NULL WHERE id = ?', id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object = ?", `G${id}`);
}

// Withdraws the go of a plan, if there is one. The attempt number stays: the session may still report, and be closed.
export function withdrawGo(tx, plan, why = `the human has withdrawn the go of plan ${refOf(tx, plan)}`, until) {
  const { id, repo, name, state } = plan;
  const dropped = drop(tx, 'plan', id, why, until);
  if (!['queued', 'running'].includes(state)) return dropped > 0;
  tx.run("UPDATE plan SET state = 'no go' WHERE id = ?", id);
  tx.run("UPDATE gate SET state = 'lapsed' WHERE type = 'acceptance' AND state = 'asked' AND plan = ?", id);
  const answers = "SELECT 'G' || id FROM gate WHERE type = 'acceptance' AND plan = ?"; // a yes ends with the go
  tx.run(`UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object IN (${answers})`, id);
  const wait = `nothing starts before a new go (${askGo(tx, plan)}); only the human abandons its live run`;
  const [run, object] = [liveRun(tx, id), `${name} in ${repo}`]; // two repositories may have a plan of this name
  // Landed or not: the call that was to say it may have been killed.
  const merged = "SELECT max(id), \"merge\" AS it FROM integration WHERE run = ? AND state IN ('prepared', 'integrated')";
  const { it: merge } = tx.get(merged, run?.id ?? null);
  notify(tx, 'S0', 'go-withdrawn', object, merge ? `${why}. Its merge ${merge} stays on the trunk if it is there` : why, wait);
  const stop = 'start and integrate nothing more; commit what you have, and report blocked if you have not reported';
  if (run) notify(tx, run.session, 'go-withdrawn', object, why, stop);
  return true;
}

// Applies a decision, and says what is left to do.
function apply(tx, gate, decision) {
  const { id, type, session, repo, plan, revision, target, decided_at: at, executed } = gate;
  if (type === 'instruction') return decided(tx, gate, decision);
  if (executed) return 'nothing to do: a go given since has taken it back'; // judged after that go
  if (isSecret(gate)) {
    // Nothing is left to carry out: it is no decision on a run that failed twice.
    tx.run('UPDATE gate SET executed = 1 WHERE id = ?', id);
    // An orchestrator asks it for a push, any other session for its merge.
    const sql = "SELECT label FROM repo WHERE path = ? AND (SELECT type FROM session WHERE address = ?) = 'orchestrator'";
    const name = tx.get(sql, repo, session)?.label;
    if (decision) return `these findings are let through: run again what they stopped (jorch ${name ? `push ${name}` : 'integrate'})`;
    return name ? 'nothing is let through: the human takes it off the trunk'
      : 'nothing is let through: rewrite the branch until no commit of it holds one, then have it checked and reviewed again';
  }
  if (isUpdate(gate)) {
    const stands = decision && updatesIn(tx)[0].id === id; // a later question ends it
    return stands ? `run jorch update ${target}, in the background: it may wait` : 'nothing to do';
  }
  if (isUsage(gate)) {
    return decision === 'over' ? 'launch what can start until midnight: jorch status gives the queue'
      : 'nothing starts before midnight: launch nothing, and ask again only if the human speaks of it';
  }
  if (isCorrection(gate)) {
    const [day, now] = [dayIn(gate), Date.now()];
    if (day !== dayKey(now)) return day > dayKey(now) ? 'nothing to do before that day' : 'nothing to do: that day is over';
    // What it frees starts at once; what it holds is told by `slot-free`.
    return ceilingOf(tx, tx.dir, now).held ? 'nothing to launch: the ceiling of the day holds the queue'
      : 'launch what can start: jorch status gives the queue';
  }
  if (decision === 'deliver') return 'run jorch integrate, after the acceptance if your plan asks for one';
  if (type === 'arbitration') return decision ? `run jorch abandon ${session}` : 'nothing to do';
  if (type === 'go' && !plan) {
    // Whatever the answer, it replaces the ones given before on the same need, there.
    const former = `SELECT id FROM gate WHERE type = 'go' AND plan IS NULL AND repo = ? AND target = ? AND decision IS NOT NULL
      AND id <> ?`;
    for (const row of tx.all(former, repo, target, id)) takeBack(tx, row.id);
    const held = holding(tx, { repo }); // then `followNeeds` keeps it true
    return decision ? goNext(`--gate ${id}`, held && said(held)) : 'nothing to do';
  }
  if (type === 'acceptance') return decision ? 'run jorch integrate' : 'have it corrected, then ask again';
  if (decision === 'ahead') return 'nothing to wait for: run each jorch close that jorch status gives, then those of the reports';
  if (decision === 'close' && aboutTalks(tx, gate)) {
    const open = talks(tx).filter((row) => addresses(target).includes(row.address));
    return open.length ? `run ${open.map((row) => `jorch close ${row.address}`).join(', then ')}` : 'nothing to do';
  }
  if (decision === 'close') return `run jorch close ${target}`;
  if (decision === 'go') {
    const run = liveRun(tx, plan);
    const next = run ? 'running' : 'queued';
    tx.run('UPDATE plan SET state = ?, revision = ?, attempts = 0 WHERE id = ?', next, revision, plan);
    // It takes back what was decided or told before it: the live run must be neither abandoned nor closed, nor stop by itself.
    const taken = "(type = 'closure' OR type = 'arbitration' AND subject = '')"; // not a choice of design
    // Answered before this go, judged or not yet: what the human has said after it stays, whenever it was judged.
    const before = "(state = 'decided' OR tool_use IS NOT NULL) AND ifnull(decided_at, 0) <= ?";
    tx.run(`UPDATE gate SET executed = 1 WHERE ${taken} AND ${before} AND plan = ?`, at, plan);
    const told = `SELECT 'G' || id FROM gate WHERE type <> 'go' AND (type <> 'arbitration' OR subject = '')
      AND ifnull(decided_at, 0) <= ? AND plan = ? UNION SELECT name || ' in ' || repo FROM plan WHERE id = ?`;
    tx.run(`UPDATE notice SET handled = 1 WHERE kind IN ('gate-decided', 'go-withdrawn') AND object IN (${told})`, at, plan, plan);
    const given = planOf(tx, plan);
    const wait = !run && waits(tx, given, tx.dir);
    const human = wait && needs(tx, given, wait, true);
    if (!run) return goNext(given.ref, (human || wait)?.reason, Boolean(human));
    const { state } = tx.get('SELECT state FROM session WHERE address = ?', run.session);
    const act = `run jorch ack ${run.session} --send-back "the go is given again", or it stays on its report. Then `;
    // Closed: an abandon had begun before this go, and leaves the plan in the queue.
    const later = "SELECT 1 FROM gate WHERE session = ? AND decision IN ('close', 'abandon') AND decided_at > ?";
    const first = state === 'reported' && !tx.get(later, run.session, at) ? act : '';
    return `${first}${run.session} may go on, resume it if interrupted; if closed, jorch launch ${given.ref}`;
  }
  if (type === 'go') withdrawGo(tx, planOf(tx, plan), undefined, at);
  if (type === 'closure' && target === session) {
    // Refused, it sends the session that asked back to work. Never a target: a former orchestrator would get its rights back, and
    // a talk or a framing that is kept open has nothing to do.
    tx.run("UPDATE session SET state = 'active' WHERE address = ?", session);
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
  }
  return 'nothing to do';
}

function lapse(tx, gate, reason) {
  const id = `G${gate.id}`;
  tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
  const [usage, correction] = [isUsage(gate), isCorrection(gate)]; // questions of the role, not of the session that asked them
  const [to, what] = [gate.type === 'go' || usage || correction ? 'S0' : gate.session, `${id} (${gate.type}) has lapsed: ${reason}`];
  const same = gate.type === 'instruction' ? 'jorch instruct' : 'jorch gate ask';
  let next = `if the question still stands, ask it again with ${same}`;
  if (usage) next = 'look at the queue again (jorch status), and ask only if a plan is still held: jorch gate ask usage';
  if (correction) {
    const { day, to: share } = correctionIn(gate.target);
    next = day < dayKey(Date.now()) ? 'that day is over: ask again only if the human speaks of another day'
      : `if the human still wants it, ask again: jorch gate ask usage --day ${day} --to ${share}`;
  }
  notify(tx, to, 'gate-lapsed', id, what, next);
}

const ofAnother = ({ type, session, target }) => type === 'closure' && target !== session && target !== 'S0';

// Decides an answer received, once the conversation is read: `said` is what it says of the call, undefined when no row of it can
// be found. A hook that has answered leaves `hook` as `source`, whatever it has written in the answer: refused. The human in the
// dialog, in a terminal or by Remote Control, leaves `user_temporary`. Anything else is counted, and the human is told that
// nothing proves it.
export function judge(tx, found, said) {
  const gate = tx.get("SELECT * FROM gate WHERE id = ? AND state = 'asked' AND tool_use = ?", found.id, found.tool_use);
  if (!gate) return; // judged, taken back or lapsed meanwhile
  const { source, questions, noted } = said ?? {};
  const [id, to] = [`G${gate.id}`, gate.type === 'go' ? 'S0' : gate.session];
  const set = (columns, ...values) => tx.run(`UPDATE gate SET ${columns} WHERE id = ?`, ...values, gate.id);
  const given = `the answer "${gate.answer}" to ${id} (${gate.type}, ${gate.session})`;
  if (source === 'hook') {
    const worded = gate.note !== null && ofAnother(gate); // those words stay the last answer
    set('answer = NULL, tool_use = NULL, decided_at = ?, executed = 0', worded ? gate.decided_at : null);
    const next = `tell the human to remove the hook that answers AskUserQuestion, and end your turn: ${id} is asked again after that`;
    return notify(tx, to, 'gate-unanswered', id, `${given} comes from a hook, not from the human: it is not counted`, next);
  }
  const why = obstacle(tx, gate);
  if (why) return lapse(tx, gate, why[1]);
  const [, decision] = JSON.parse(gate.options).find(([label]) => label === gate.answer);
  // The id of the call tells the reader of the transcript that the human only answered gates: not so with a text or a note.
  // Without a row nothing tells it, and the answer is counted as it is.
  const alone = !said || !noted && tx.get('SELECT count(*) AS n FROM gate WHERE tool_use = ?', gate.tool_use).n === questions;
  set("state = 'decided', decision = ?, tool_use = ?", decision, alone ? gate.tool_use : null);
  conclude(tx, gate, decision);
  if (source === 'user_temporary') return;
  const doubt = `${given} is counted, but nothing proves that you gave it (source: ${source ?? 'not read'})`;
  const taken = decision === 'ahead' ? `; jorch gate withdraw ${id} takes it back` : '';
  const back = gate.type === 'go' ? '; jorch gate withdraw takes the go back, as long as its plan is not done' : taken;
  notify(tx, 'H', 'gate-unproven', id, doubt, `if it was not you, remove the hook that answers AskUserQuestion${back}`);
}

function settle(tx, session, { header, question, options }, text, call) {
  const gate = tx.get('SELECT * FROM gate WHERE id = ? AND session = ?', Number(header.slice(1)), session);
  const refused = (...why) => ({ gate: header, refused: why });
  const same = gate?.question === question && isDeepStrictEqual(options, shown(gate));
  if (!same) return refused('unknown-gate', `${session} did not ask this question as ${header}`);
  const given = typeof text === 'string' && text;
  if (gate.state === 'decided' || gate.state === 'lapsed' && !given) return refused('gate-over', `${header} is already ${gate.state}`);
  if (!given) return { gate: header }; // closed without a choice
  // It may lapse with its target while the dialog is shown.
  let why = ['gate-over', 'what it was about ended before the answer'];
  try {
    if (gate.state !== 'lapsed') why = obstacle(tx, gate);
  } catch (error) {
    if (error.code === 'moved') return refused(error.code, error.message); // still open, and the others answered with it count
    throw error;
  }
  if (why) {
    lapse(tx, gate, why[1]);
    return refused(...why);
  }
  if (!JSON.parse(gate.options).some(([label]) => label === text)) {
    // Words about the closure of other sessions are the last answer about each, from now on.
    const at = ofAnother(gate) ? Date.now() : gate.decided_at;
    tx.run("UPDATE gate SET note = iif(note IS NULL, '', note || char(10)) || ?, decided_at = ? WHERE id = ?", text, at, gate.id);
    return { gate: header, note: text };
  }
  // Who chose is said by the conversation only, once this hook has ended: until `judge`, nothing is decided.
  tx.run('UPDATE gate SET answer = ?, tool_use = ?, decided_at = ? WHERE id = ?', text, call ?? '', Date.now(), gate.id);
  return { gate: header, answered: text };
}

// `payload` is what the harness gives to the hook after its question tool. Returns one outcome per gate found in it: `answered`,
// `note` (free text), or neither when there was no choice: the gate stays open. A refusal is thrown once all are recorded.
export function answer(registry, actor, payload) {
  const questions = payload.tool_input?.questions ?? [];
  const gates = questions.filter(({ header }) => /^G[1-9]\d*$/.test(header));
  if (!gates.length) return [];
  const outcomes = registry.write(actor, 'gate-answer', (tx, event) => {
    // Only what the tool returns is the answer: its input was written by the agent.
    const { answers } = Object(payload.tool_response);
    const found = gates.map((asked) => settle(tx, actor.session, asked, answers?.[asked.question], payload.tool_use_id));
    Object.assign(event, { object: found.map(({ gate }) => gate).join(' '), detail: found });
    return found;
  });
  const bad = outcomes.find(({ refused }) => refused);
  if (bad) refuse(...bad.refused);
  return outcomes;
}

// Takes back the go of a plan, and with it what the human wrote before for any plan of this name that has none, asked about or not.
// The registry comes first: a search of the trunks that fails holds nothing back. Returns the refusal, if any.
function withdrawPlan(tx, event, name) {
  const plan = findPlan(tx, name, () => findPlan(tx, name, (unknown) => ({ unknown }), 'COLLATE NOCASE')); // or in other capitals
  let [found, lost] = [[], ''];
  const row = ({ path, id }) => tx.get('SELECT * FROM plan WHERE repo = ? AND name = ?', path, id) ?? { repo: path, name: id };
  try {
    found = plansNamed(tx, plan.path && name.endsWith(plan.path) ? refOf(tx, plan) : name).map(row);
  } catch (error) {
    lost = `: ${error.message}`;
  }
  const withdrawn = plan.id && withdrawGo(tx, plan);
  const free = [plan, ...found.filter((one) => one.repo !== plan.repo || one.name !== plan.name)]
    .filter((one) => one.name && (one.state ?? 'no go') === 'no go');
  for (const one of free) {
    const what = `the human has withdrawn the go of plan ${refOf(tx, one)}, not given yet`;
    drop(tx, 'plan', one.id ?? null, what);
    notify(tx, 'S0', 'go-withdrawn', `${one.name} in ${one.repo}`, what, 'give it no go on what they wrote before');
  }
  if (withdrawn) return void (event.object = refOf(tx, plan));
  if (lost || !free.length) lost = `. ${free.length ? 'No other plan of this name was looked for' : 'Nothing is recorded'}${lost}`;
  if (!plan.id) return { refused: ['unknown-plan', `no go was ever asked for ${name}${plan.unknown}${lost}`] };
  return { refused: ['no-go', `plan ${refOf(tx, plan)} has no go: it is ${plan.state}${lost}`] };
}

// The act of the human outside any gate: takes back the go of a plan, by its name, or by the number of its gate the go of a need
// or the yes given ahead to close, whose question may still be open. `as`, `plan` or `gate`: which of the two, for a plan
// that is named like the number of a gate.
export function withdraw(registry, actor, name, as) {
  const done = registry.write(actor, 'withdraw', (tx, event) => {
    const isGate = /^G[1-9]\d*$/.test(name) && as !== 'plan';
    if (isGate && !as && tx.get('SELECT 1 FROM plan WHERE ?1 IN (name, path)', name)) {
      const act = `jorch gate withdraw ${name}`;
      refuse('ambiguous-name', `${name} is a plan too: ${act} --plan for the go of that plan, ${act} --gate for the question`);
    }
    if (!isGate) return withdrawPlan(tx, event, name);
    const sql = "SELECT * FROM gate WHERE id = ? AND (type = 'go' AND plan IS NULL OR type = 'closure' AND target = 'S0')";
    const gate = tx.get(sql, Number(name.slice(1))) ?? refuse('unknown-gate', `${name} is not the go of a need: jorch gate list`);
    const { id: last } = gate.type === 'closure' ? lastAhead(tx) : gate;
    if (last !== gate.id) refuse('no-go', `${name} allows nothing: G${last} was asked since`); // it may be in force
    const why = 'the human has withdrawn it';
    if (gate.type === 'closure' && gate.state === 'asked') lapse(tx, gate, why);
    else if (!drop(tx, 'id', gate.id, why) && !gate.decision) refuse('no-go', `${name} allows nothing`);
    takeBack(tx, gate.id);
    // Nothing else keeps the time of it, and a message typed before must not give the yes ahead again.
    if (gate.type === 'closure' && gate.state !== 'asked') {
      notify(tx, 'S0', 'gate-lapsed', name, `${name} (closure) is withdrawn`, 'nothing to do', null, 1);
    }
    event.object = name;
    // Once its session is reserved, a start that goes on is not stopped.
    const open = "SELECT address FROM session WHERE need = ? AND state <> 'closed'";
    const started = gate.executed ? tx.all(open, gate.target) : [];
    const running = started.map(({ address }) => `. ${address} runs on it and is not stopped: jorch abandon ${address}`);
    return `${name} is withdrawn${running.join('')}`;
  });
  if (done?.refused) refuse(...done.refused); // once what it records is written
  return done;
}
