// The trials: what a run shows to the human, outside any question, before its work is merged. Here, what the registry says of them.
// `trial` records and runs them. A trial counts only while its run is live, its plan is `running` and its commit is the head of the
// branch: that is worked out when it is read, so that nothing has to write the end of a trial where a run or a go ends.
import { shellQuote, tryOr } from './config.mjs';
import { headOf } from './git.mjs';

const LIVE = `SELECT trial.*, name, repo FROM trial
  JOIN run ON run.session = trial.session AND run.plan = trial.plan AND live = 1
  JOIN plan ON plan.id = trial.plan AND plan.state = 'running'`;

// Whether the commit of a row is still the head of its branch. A worktree that cannot be read has no head.
const atHead = (tx, { session, head }) =>
  tryOr(() => headOf(tx.get('SELECT * FROM worktree WHERE session = ?', session))) === head;

// The open trials that count, the one shown first before the others.
export const openTrials = (tx) =>
  tx.all(`${LIVE} WHERE trial.state = 'open' ORDER BY trial.at, trial.id`).filter((row) => atHead(tx, row));
// The open trial of a session, if it counts; then, if it has not been tried: its run waits for the human.
export const openTrial = (tx, session) =>
  tx.all(`${LIVE} WHERE trial.state = 'open' AND trial.session = ?`, session).find((row) => atHead(tx, row));
export function waitingTrial(tx, session) {
  const trial = openTrial(tx, session);
  return trial && trial.tried_at === null ? trial : undefined;
}

// The last trial of this commit that was not replaced, open or judged: what the question of the acceptance is about.
export const trialAt = (tx, session, head) =>
  tx.get("SELECT * FROM trial WHERE session = ? AND head = ? AND state <> 'dropped' ORDER BY id DESC", session, head);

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
