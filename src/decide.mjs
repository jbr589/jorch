// What the human has decided already: the log of the gates, what stops a question from being asked twice, and the decisions that
// they wrote freely in a session, which the session records and T can only show. And what they have said of the closure of a session.
import { loadAdapters, oneLine, refuse, shownLines } from './config.mjs';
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

// The addresses that the target of a closure holds, or its subject: those that its question keeps open.
export const addresses = (text) => text.split(' ').filter(Boolean);

const about = (counted) => (tx, address) => tx.all(`SELECT * FROM gate WHERE type = 'closure' AND target <> 'S0' AND ${counted}
  AND decided_at IS NOT NULL AND instr(' ' || target || ' ' || subject || ' ', ' ' || ? || ' ') ORDER BY decided_at DESC, id DESC`, address);

// The answers about the closure of a session, judged or not, whichever window they were given in: to its own question, or to one
// about several sessions, a choice or words of the human; the last one comes first. Words stay one once their question has lapsed.
export const closureAnswers = about("(state <> 'lapsed' OR note IS NOT NULL AND target <> session)");
export const closureSaid = (...of) => closureAnswers(...of)[0];
// The same among the choices, all of them or the last: words neither give a yes nor keep a session open, nor end a former choice to
// keep it.
export const closureChoices = about("state <> 'lapsed' AND answer IS NOT NULL");
export const closureChosen = (...of) => closureChoices(...of)[0];

// Whether that answer is a yes for the session, whose current report this is. A yes to a question about several is one as long as
// that question was asked after the report.
export function yesOf(said, address, report) {
  if (said?.state !== 'decided' || said.decision !== 'close') return false;
  if (said.session === address) return !said.executed;
  return addresses(said.target).includes(address) && said.asked_at >= report.at;
}

export const reportOf = (tx, address) => tx.get('SELECT * FROM report WHERE session = ? AND stale = 0', address);

// Why a report is an anomaly, on one line, to stand beside the mark: empty for one that is OK.
const CAUSES = 300;
export function causesOf({ anomalies }) {
  const line = JSON.parse(anomalies).map(oneLine).join('; ');
  return line.length > CAUSES ? `${line.slice(0, CAUSES)}... (the notice of the report has the rest)` : line;
}
// The same after a refusal that asks to read them.
export const causesShown = (report) => ` (ANOMALY: ${causesOf(report)})`;

// The answer by which the human has chosen to keep the session open since its report, or undefined.
export function keptOpen(tx, address) {
  const [said, report] = [closureChosen(tx, address), reportOf(tx, address)];
  if (said?.state !== 'decided' || said.session === address || !(said.decided_at >= report?.at)) return undefined;
  return !said.decision || addresses(said.subject).includes(address) ? said : undefined;
}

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

// A choice that a session has worded: an arbitration whose options have no act but `deliver`. One question of jorch looks the same,
// the one to OpenCode, which its subject tells: a session words its own subjects, so nothing shorter is tested.
export const isChoice = ({ type, subject, options }) => type === 'arbitration' && !/^delegate-[0-9a-f]{12}$/.test(subject)
  && JSON.parse(options).every(([, act]) => act === null || act === 'deliver');

// Ends the open choices of a session that are `counted`, but one whose answer waits to be judged. Not `lapse`, whose notice would
// have the question asked again. `decided_at` is the end of the wait, which the time still to go is counted from.
export function endChoices(tx, session, counted) {
  const open = tx.all("SELECT * FROM gate WHERE session = ? AND state = 'asked' AND tool_use IS NULL", session);
  for (const { id } of open.filter((gate) => isChoice(gate) && counted(gate))) {
    tx.run("UPDATE gate SET state = 'lapsed', decided_at = ? WHERE id = ?", Date.now(), id);
  }
}

// What tells what the human wrote in a session: the files of its conversation, and the prompts that jorch sent there.
export const heard = (tx, session) => [['path', 'transcript'], ['fingerprint', 'sent_prompt']].map(([column, table]) =>
  tx.all(`SELECT ${column} AS it FROM ${table} WHERE session = ?`, session).map(({ it }) => it));

// A decision written freely: the words must be in an entry of the human in this very session, which is kept whole. It allows
// no act: its decision stays null. It ends the choice that this session has open about the same thing. The one to deliver a commit
// has a subject that jorch gives: the session records under `review-<n>` the words that answer it.
export async function decide(registry, actor, { about, subject, words }) {
  if (!actor.session) refuse('no-session', 'a decision is recorded by the session in which the human wrote it');
  const { humanSaid } = await loadAdapters();
  return registry.write(actor, 'decide', (tx, event) => {
    const { target, plan, revision, repo = null } = targetOf(tx, about);
    const found = humanSaid(...heard(tx, actor.session), words);
    const why = 'no entry of the human in this session holds these words: quote what they typed themselves, or ask the gate';
    if (!found) refuse('not-said', why);
    screened(found.text, 'your entry'); // kept whole, so read whole
    const sql = `INSERT INTO gate (session, type, plan, revision, target, subject, source, entry, question, options, state,
      answer, decided_at, repo) VALUES (?1, 'arbitration', ?, ?, ?, ?, 'free', ?, '', '[]', 'decided', ?, ?,
      ifnull(?, (SELECT repo FROM session WHERE address = ?1)))`;
    const { lastInsertRowid } = tx.run(sql, actor.session, plan, revision, target, subject, found.text, words, found.at, repo);
    event.object = `G${lastInsertRowid}`;
    const under = (asked) => asked === subject || subject.startsWith('review-') && asked.startsWith('deliver ');
    endChoices(tx, actor.session, (gate) => gate.target === target && gate.plan === plan && under(gate.subject));
    return event.object;
  });
}

// Every text is quoted: whole, and unable to pass for a line of its own. A plan is given by its full name, and the go of a need with
// its repository.
export function described(tx, { id, type, state, source, session, target, subject, plan, revision, ...gate }) {
  const { question, answer, note, decision, executed, entry, decided_at: at } = gate;
  const need = type === 'go' && plan === null && state === 'decided';
  const use = need && (decision ? ['not used', 'used'][executed] : 'allows nothing');
  const keeps = type === 'closure' && target !== 'S0';
  const keyed = subject && ` ${keeps ? 'keeping' : 'on'} ${JSON.stringify(subject)}`;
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
  const rows = tx.all(`SELECT * FROM gate WHERE ?1 IS NULL OR (target = ?1 OR type = 'closure' AND target <> 'S0'
    AND instr(' ' || target || ' ' || subject || ' ', ' ' || ?1 || ' ')) AND ifnull(plan = ?2, 1) ORDER BY id`, name, id);
  return shownLines(rows.map((row) => described(tx, row)).join('\n') || 'no gate');
}
