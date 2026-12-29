// What a gate is about: its target and its subject, found and checked before it is asked, and whether the human has said yes to it.
import { ceilingOf, dayKey, dayName, figures, isCorrection, isUsage } from './ceiling.mjs';
import { orRefuse, refuse, tryOr } from './config.mjs';
import { addresses, closureSaid, keptOpen, reportOf, targetOf, yesOf } from './decide.mjs';
import { closable, ownYes } from './finished.mjs';
import { foresee } from './foresee.mjs';
import { aboutTalks, aheadFor, dayIn, given, keptFromAhead, liveRun, talks, unanswered, updatesIn } from './gates.mjs';
import { UPDATE, USAGE } from './gates-texts.mjs';
import { takeBack } from './gates-withdraw.mjs';
import { commitOf, headOf, inFlight, touchedFiles } from './git.mjs';
import { locate, planAt, readPlan, revisionOf } from './plan.mjs';
import { midnight } from './quota.mjs';
import { checkOrchestrator, ownRun, ownWork } from './registry.mjs';
import { labelOf, refOf, repoFor } from './repo.mjs';
import { GRADES, readReview, serious } from './review.mjs';
import { strayFiles } from './scan.mjs';
import { jsonIn } from './secrets.mjs';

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

export const heldLines = (tx) => tx.all(`SELECT address FROM session WHERE state <> 'closed' AND (type IN ('talk', 'framing')
  OR state = 'relieved') ORDER BY rowid`).map(({ address }) => [address, keptFromAhead(tx, address)]).filter(([, by]) => by)
  .map(([address, by]) => `${address} is left out: the last answer about it, G${by.id}, is no yes.`);

// Why `--all` leaves out a session that is finished, or undefined.
function leftOut(tx, address) {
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
    return `${address} ${name}, ${type}${label ? `, in ${label}` : ''}`;
  });
  const stays = subject && `\n${addresses(subject).join(', ')} ${kept.length > 1 ? 'stay' : 'stays'} open.`;
  const what = chosen.length > 1 ? 'these finished sessions' : 'this finished session';
  return { target, subject, worded: `Close ${what}?\n${lines.join('\n')}${stays}` };
}

export const refuseUnjudged = (gate) =>
  gate && refuse('answered', `G${gate.id} has an answer not judged yet: end your turn, jorch tells what it gives`);

// What a new gate is about: a session asks about itself or words a choice, the orchestrator asks the go of a plan or of a need,
// whatever its repository.
export function about(tx, actor, type, { file, need, kind, repo: named, own, findings, update, usage, day, to, proposal, of, until, ...list }) {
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
