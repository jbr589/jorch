// The gates: closed questions that only the human decides, in the session that asked them. Here, what the registry says of them. Their
// texts are in `gates-texts`, what each one is about in `gates-about`, how it is asked in `gates-ask`, what an answer does in
// `gates-answer`, and how it is taken back in `gates-withdraw`.
import { correctionIn } from './ceiling.mjs';
import { addresses, closureAnswers, closureSaid } from './decide.mjs';
import { LINE } from './registry.mjs';
import { refOf } from './repo.mjs';

export const isSecret = ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'secret' && JSON.parse(options).some(([, act]) => act === 'free');
// The findings that the human has said to be none in a repository. The last answer about each counts.
export function freedIn(tx, repo) {
  const sql = `SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'secret' AND state = 'decided' AND repo = ?
    ORDER BY decided_at, id`;
  const last = new Map(tx.all(sql, repo).filter(isSecret).flatMap((gate) => gate.target.split('\n').map((one) => [one, gate.decision])));
  return [...last.keys()].filter((one) => last.get(one) === 'free');
}

export const isUpdate = ({ type, subject, options }) =>
  type === 'arbitration' && subject === 'update' && JSON.parse(options).some(([, act]) => act === 'update');
// Every one of them, the last one asked first: it alone counts, whoever asked it.
export const updatesIn = (tx) =>
  tx.all("SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'update' ORDER BY id DESC").filter(isUpdate);

// Those of jorch about the ceiling that are open and not answered, `kind` telling which.
export const unanswered = (tx, kind) => tx.all(`SELECT * FROM gate WHERE type = 'arbitration' AND subject = 'usage' AND state = 'asked'
  AND tool_use IS NULL ORDER BY id`).filter(kind);
export const dayIn = ({ target }) => correctionIn(target).day;

export const liveRun = (tx, plan) => tx.get('SELECT * FROM run WHERE plan = ? AND live = 1', plan);
export const shown = (gate) => JSON.parse(gate.options).map(([label, , description]) => ({ label, description }));
// A plan with the trunk of its repository, and its full name, `ref`.
export function planOf(tx, id) {
  const row = tx.get('SELECT plan.*, repo.trunk FROM plan JOIN repo ON repo.path = plan.repo WHERE id = ?', id);
  return { ...row, ref: refOf(tx, row) };
}

// The last question counts, whatever came of it: asked again, it has ended the former yes. It is about the role, so whatever the
// repository of who asked it.
export const lastAhead = (tx) => tx.get("SELECT * FROM gate WHERE type = 'closure' AND target = 'S0' ORDER BY id DESC");
// The yes given ahead that is in force at `now`, or undefined.
export function aheadOf(tx, now = Date.now()) {
  const last = lastAhead(tx);
  return last?.decision === 'ahead' && !(Date.parse(last.subject) <= now) ? last : undefined;
}

// The last answer of the human about a session, when it is no yes for it: it keeps it out of the yes ahead. So do their words
// about a former orchestrator, which a row written before this version holds without a time. A run keeps what was said of those
// that held it before a handover.
export function keptFromAhead(tx, address) {
  const run = tx.get("SELECT 1 FROM session WHERE address = ? AND type = 'run'", address);
  const line = run ? tx.all(LINE, address).map(({ it }) => it) : [address];
  const [last] = line.map((of) => ({ of, said: closureSaid(tx, of) })).filter(({ said }) => said)
    .sort((one, other) => other.said.decided_at - one.said.decided_at || other.said.id - one.said.id);
  if (last && !(last.said.decision === 'close' && !addresses(last.said.subject).includes(last.of))) return last.said;
  return tx.get(`SELECT id FROM gate WHERE type = 'closure' AND target = ?1 AND session <> ?1 AND note IS NOT NULL
    AND decided_at IS NULL`, address);
}

export const aheadFor = (tx, address, now) => (keptFromAhead(tx, address) ? undefined : aheadOf(tx, now));

// The sessions of an announcement that the human has answered about since its text, or with an answer recorded after it: also one
// that a later answer to an older announcement hides, as a yes that the words recorded here have taken back.
export const answeredSince = (tx, { id, asked_at: asked, target }) => addresses(target)
  .map((address) => [address, closureAnswers(tx, address).find((said) => said.decided_at >= asked || said.id > id)])
  .filter(([, said]) => said);
export const unclosed = (tx, address) => tx.get("SELECT type FROM session WHERE address = ? AND state <> 'closed'", address);

export const talks = (tx) => tx.all("SELECT * FROM session WHERE type IN ('talk', 'framing') AND state <> 'closed' ORDER BY rowid");
// Whether a gate asks about talks and framings. Their target never holds a former orchestrator, nor the session that asks.
export const aboutTalks = (tx, { type, session, target }) => type === 'closure' && target !== session && (target.includes(' ')
  || Boolean(tx.get("SELECT 1 FROM session WHERE address = ? AND type IN ('talk', 'framing')", target)));
export const given = (text = '') => [...new Set(text.split(',').map((one) => one.trim()).filter(Boolean))];

// The decision of the human on a run that failed twice, as long as it is to be carried out.
export const pendingArbitration = (tx, session) =>
  tx.get(`SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0
    AND decision IN ('withdraw', 'abandon')`, session); // neither a choice of design nor an update is about it
