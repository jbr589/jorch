// What the human has decided already: the log of the gates, what stops a question from being asked twice, and the decisions that
// they wrote freely in a session, which the session records and T can only show.
import { loadAdapters, refuse } from './config.mjs';
import { findPlan, revisionOf } from './plan.mjs';
import { labelOf, refOf } from './repo.mjs';
import { screened } from './secrets.mjs';

// What an arbitration is about: a session, or a known plan, with its repository, at the revision that the trunk has now.
export function targetOf(tx, name) {
  if (tx.get('SELECT 1 FROM session WHERE address = ?', name)) return { target: name, plan: null, revision: null };
  const none = (unknown) => refuse('unknown-target', `${name} is neither a session nor a plan that had a go asked${unknown}`);
  const { id, repo, name: target, path } = findPlan(tx, name, none);
  const { trunk } = tx.get('SELECT trunk FROM repo WHERE path = ?', repo);
  return { target, plan: id, revision: revisionOf(repo, trunk, path), repo };
}

const when = (at) => new Date(at).toISOString();
const recorded = ({ answer, entry, decided_at: at }) => `[${when(at)}] "${entry}" (quoted: "${answer}")`;

// A question that the human has answered is not asked again without a reason. What a session has only recorded is shown with it:
// T cannot tell what those words were about. Returns what to add to the question. `open`: the same gate, if it still waits.
export function consult(tx, { target, subject, plan, revision }, open, again) {
  const sql = `SELECT * FROM gate WHERE type = 'arbitration' AND state = 'decided' AND target = ? AND subject = ?
    AND plan IS ? AND revision IS ? ORDER BY decided_at, id`;
  const known = tx.all(sql, target, subject, plan, revision);
  const answered = known.filter(({ source }) => source === 'question').at(-1);
  const free = known.filter(({ source }) => source === 'free');
  // Asked after that answer, the open gate was asked with its reason.
  if (answered && !again && !(open?.asked_at >= answered.decided_at)) {
    const since = free.filter(({ asked_at: at }) => at >= answered.decided_at).map(recorded).join('; ') || 'nothing';
    const reason = `G${answered.id} answered "${answered.answer}". Recorded since: ${since}. To ask anyway: --again <reason>`;
    refuse('already-decided', reason);
  }
  return free.length ? `\n\nRecorded from what you have written, to confirm or correct:\n${free.map(recorded).join('\n')}` : '';
}

// What tells what the human wrote in a session: the files of its conversation, and the prompts that jorch sent there.
export const heard = (tx, session) => [['path', 'transcript'], ['fingerprint', 'sent_prompt']].map(([column, table]) =>
  tx.all(`SELECT ${column} AS it FROM ${table} WHERE session = ?`, session).map(({ it }) => it));

// A decision written freely: the words must be in an entry of the human in this very session, which is kept whole. It allows
// no act: its decision stays null.
export async function decide(registry, actor, { about, subject, words }) {
  if (!actor.session) refuse('no-session', 'a decision is recorded by the session in which the human wrote it');
  const { humanSaid } = await loadAdapters();
  return registry.write(actor, 'decide', (tx, event) => {
    const { target, plan, revision, repo = null } = targetOf(tx, about);
    const found = humanSaid(...heard(tx, actor.session), words);
    if (!found) refuse('not-said', 'no entry of the human in this session holds these words: ask the gate instead');
    screened(found.text, 'your entry'); // kept whole, so read whole
    const sql = `INSERT INTO gate (session, type, plan, revision, target, subject, source, entry, question, options, state,
      answer, decided_at, repo) VALUES (?1, 'arbitration', ?, ?, ?, ?, 'free', ?, '', '[]', 'decided', ?, ?,
      ifnull(?, (SELECT repo FROM session WHERE address = ?1)))`;
    const { lastInsertRowid } = tx.run(sql, actor.session, plan, revision, target, subject, found.text, words, found.at, repo);
    event.object = `G${lastInsertRowid}`;
    return event.object;
  });
}

// Every text is quoted: whole, and unable to pass for a line of its own. A plan is given by its full name, and the go of a need with
// its repository.
export function described(tx, { id, type, state, source, session, target, subject, plan, revision, ...gate }) {
  const { question, answer, note, decision, executed, entry, decided_at: at } = gate;
  const need = type === 'go' && plan === null && state === 'decided';
  const use = need && (decision ? ['not used', 'used'][executed] : 'allows nothing');
  const keyed = subject && ` on ${JSON.stringify(subject)}`;
  const found = tx.get('SELECT name, repo FROM plan WHERE id = ? AND name = ?', plan, target);
  const place = type === 'go' && plan === null && labelOf(tx, gate.repo);
  const named = `${JSON.stringify(found ? refOf(tx, found) : target)}${place ? ` in ${place}` : ''}`;
  const on = `${named}${keyed}${revision ? ` at ${revision.slice(0, 12)}` : ''}`;
  const announced = state === 'asked' && gate.asks === 0;
  return [
    `G${id} ${type} ${announced ? 'announced' : state}, source ${source}, ${session}, about ${on}${use ? `: ${use}` : ''}`,
    question && `  question: ${JSON.stringify(question)}`,
    answer && `  answer: ${JSON.stringify(answer)}, ${when(at)}${state === 'asked' ? ', not counted yet' : ''}`,
    note && `  written in the place of an answer: ${JSON.stringify(note)}`,
    entry && `  entry: ${JSON.stringify(entry)}`,
  ].filter(Boolean).join('\n');
}

// `about`: a plan, or else the target as it is, a text that may hold a colon.
export function list(tx, about = null) {
  const { id = null, name = about } = (about && findPlan(tx, about, () => null)) ?? {};
  const rows = tx.all('SELECT * FROM gate WHERE ?1 IS NULL OR target = ?1 AND ifnull(plan = ?2, 1) ORDER BY id', name, id);
  return rows.map((row) => described(tx, row)).join('\n') || 'no gate';
}
