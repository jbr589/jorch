// The trials: what a run shows to the human, outside any question, to be tried before its work is merged, or after. Here, what the
// registry says of them. `trial` records and runs them. Until its merge, a trial counts only while its run is live, its plan is
// `running` and its commit is the head of the branch: that is worked out when it is read, so that nothing has to write the end of a
// trial where a run or a go ends. Once merged, it counts until the human ends it.
import { oneLine, shellQuote, shown, tryOr } from './config.mjs';
import { headOf } from './git.mjs';
import { momentOf, planAt } from './plan.mjs';
import { refOf } from './repo.mjs';

const LIVE = `SELECT trial.*, name, repo, run.revision FROM trial
  JOIN run ON run.session = trial.session AND run.plan = trial.plan AND live = 1
  JOIN plan ON plan.id = trial.plan AND plan.state = 'running'`;

// Whether the commit of a row is still the head of its branch. A worktree that cannot be read has no head.
const atHead = (tx, { session, head }) =>
  tryOr(() => headOf(tx.get('SELECT * FROM worktree WHERE session = ?', session))) === head;

// The open trials of the branches, not merged, the one shown first before the others.
export const openTrials = (tx) =>
  tx.all(`${LIVE} WHERE trial.state = 'open' AND merge IS NULL ORDER BY trial.at, trial.id`).filter((row) => atHead(tx, row));
export const openTrial = (tx, session) =>
  tx.all(`${LIVE} WHERE trial.state = 'open' AND merge IS NULL AND trial.session = ?`, session).find((row) => atHead(tx, row));

const MERGED = `SELECT trial.*, name, repo FROM trial JOIN plan ON plan.id = trial.plan
  WHERE trial.state = 'open' AND merge IS NOT NULL`;
export const mergedTrials = (tx) => tx.all(`${MERGED} ORDER BY trial.at, trial.id`);
export const mergedTrial = (tx, session) => tx.get(`${MERGED} AND trial.session = ?`, session);

// The moment of the trial of an open row. A plan that cannot be read says `before`: its merge then waits.
export const momentFor = (tx, { plan, repo, revision }) =>
  tryOr(() => momentOf(tx, { id: plan, revision }, planAt(repo, revision)), 'before');

// The last question of the acceptance of this commit, whatever came of it.
export const lastQuestion = (tx, { plan, revision }, head) => tx.get(`SELECT * FROM gate WHERE type = 'acceptance' AND plan = ?
  AND revision = ? AND subject = ? ORDER BY id DESC`, plan, revision, head);
// When the last go of a plan was given: a yes given before it is over.
export const goneSince = (tx, plan) =>
  tx.get("SELECT max(decided_at) AS at FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ?", plan).at;
// The act of the option that answers a question, null for one that allows nothing, such as "Not as it is".
export const actOf = (gate) => JSON.parse(gate.options).find(([label]) => label === gate.answer)?.[1];
// What the run does with a refused commit, by the moment of the trial.
export const CORRECT = {
  before: 'have it corrected, then show it again with jorch trial and ask again',
  after: 'have it corrected, checked and reviewed, then jorch trial and jorch integrate',
  none: 'have it corrected, checked and reviewed, then jorch integrate',
};
// The one rule of what holds back the merge of a commit whose trial comes after it, or not at all, which waits for no yes: the
// last answer of the human about it by an option, when it gives none. "Not as it is" holds until a later answer about the commit,
// "Keep it waiting" or "Not tried yet" until a go given after it: `since`, the time of the last one.
export function heldBy(tx, { plan }, head, moment, since = goneSince(tx, plan)) {
  if (moment === 'before') return undefined;
  const sql = "SELECT * FROM gate WHERE type = 'acceptance' AND plan = ? AND subject = ? AND answer IS NOT NULL ORDER BY id DESC";
  const last = tx.get(sql, plan, head);
  const act = last && actOf(last);
  const waits = act === 'not-yet' && last.decided_at > since;
  if (act !== null && !waits) return undefined;
  const why = `the human has answered "${last.answer}" to G${last.id}`;
  if (!waits) return { waits, why, next: CORRECT[moment] };
  const go = `a new go of plan ${refOf(tx, { repo: last.repo, name: last.target })}`;
  return { waits, why, next: `tell the human that nothing is merged and that ${go} has it merged, then end your turn` };
}
// Whether the human has said to merge this commit without a trial, and that yes still holds.
function untriedYes(tx, row) {
  const last = lastQuestion(tx, row, row.head);
  return last?.decision === 'merge-untried' && last.decided_at > goneSince(tx, row.plan);
}

// Whether a turn runs that words of the human, typed since `at`, may have started: the run then works on them.
const answering = (tx, session, at) => tx.get(`SELECT 1 FROM session WHERE address = ?1 AND turn = 1 AND EXISTS (SELECT 1 FROM event
  WHERE actor = ?1 AND act = 'UserPromptSubmit' AND event.at > ?2 AND detail ->> 'typed')`, session, at);

// The open trial of a session that waits for the human: before the merge, neither tried, put off, nor to be merged without one.
export function waitingTrial(tx, session) {
  const trial = openTrial(tx, session);
  const waits = trial && trial.tried_at === null && trial.later_at === null && momentFor(tx, trial) === 'before';
  return waits && !untriedYes(tx, trial) && !answering(tx, session, trial.at) ? trial : undefined;
}
// The open trial of a session that is put off, and not merged. Once a go has moved it, its work waits for nobody.
export function putOffTrial(tx, session) {
  const trial = openTrial(tx, session);
  return trial && trial.later_at !== null && momentFor(tx, trial) === 'before' ? trial : undefined;
}

// The trials that press nobody: put off before their merge, then those left after it.
export const idleTrials = (tx) =>
  [...openTrials(tx).filter((row) => row.later_at !== null && momentFor(tx, row) === 'before'), ...mergedTrials(tx)];
export function idleLine(tx, row) {
  const day = (at) => new Date(at).toISOString();
  const state = row.merge ? `merged on ${day(JSON.parse(row.merge).at)}, ${row.tried_at === null ? 'not tried' : 'tried'}`
    : `not merged, put off on ${day(row.later_at)}`;
  const why = row.later ? `: "${shown(oneLine(row.later))}"` : '';
  return `to try when you want: ${tryCommand(row.session)} (${refOf(tx, row)}), ${state}${why}`;
}

// The last trial of this commit that was not replaced, open or judged: what the question of the acceptance is about.
export const trialAt = (tx, session, head) =>
  tx.get("SELECT * FROM trial WHERE session = ? AND head = ? AND state <> 'dropped' ORDER BY id DESC", session, head);
// The trial of a commit that goes to the trunk without the yes of the human to a tried work: it stays in the list.
export function untriedAt(tx, session, head) {
  const trial = trialAt(tx, session, head);
  if (trial?.state !== 'open') return undefined;
  const sql = "SELECT decision FROM gate WHERE type = 'acceptance' AND plan = ? AND subject = ? ORDER BY id DESC";
  return tx.get(sql, trial.plan, head)?.decision === 'accept' ? undefined : trial;
}
// Written by the landing of `merge`, in its transaction: from then on the trial counts whatever becomes of the run. It takes the
// place of the one of a former merge of this run.
export function landTrial(tx, session, head, merge) {
  const trial = untriedAt(tx, session, head);
  if (!trial || trial.merge) return;
  tx.run("UPDATE trial SET state = 'dropped' WHERE session = ? AND state = 'open' AND merge IS NOT NULL", session);
  tx.run('UPDATE trial SET merge = ? WHERE id = ?', JSON.stringify({ commit: merge, at: Date.now() }), trial.id);
}

export const tryCommand = (session) => `jorch try ${session}`;
// The command of a trial as the human reads it: what a shell would split or change is quoted.
export const commandLine = (words) =>
  words.map((word) => (/^[\w%+=:,./@-]+$/.test(word) ? word : shellQuote(word))).join(' ');

// The time of day, with its date on another day.
export function clock(at, now = Date.now()) {
  const [then, today] = [new Date(at), new Date(now)];
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  const day = `${then.getFullYear()}-${pad(then.getMonth() + 1)}-${pad(then.getDate())}`;
  return then.toDateString() === today.toDateString() ? time : `${day} ${time}`;
}
