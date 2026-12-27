// What one agent asks of another, which somebody must close. The state of a request lives in its row; what a session has to read
// of it is an item like any other. Its two ends are `S0`, the role JORCH, or the address of a session, shown by its plan.
import { HOLDS_LEASE, REQUEST_DEADLINE, quoted, refuse, tryOr } from './config.mjs';
import { commitOf } from './git.mjs';
import { owes } from './instruction.mjs';
import { findPlan, locate, revisionOf } from './plan.mjs';
import { checkOrchestrator, notify } from './registry.mjs';
import { checkFolder, refOf, split } from './repo.mjs';
import { textIn } from './secrets.mjs';

const iso = (at) => new Date(at).toISOString();
const ROW = 'SELECT request.*, trunk FROM request JOIN repo ON repo.path = repo';
const sessionOf = (tx, address) => tx.get('SELECT * FROM session WHERE address = ?', address);
// The plan of the run of a session, over or not.
const planRun = (tx, address) =>
  tx.get('SELECT name, repo, live FROM run JOIN plan ON plan.id = plan WHERE session = ? ORDER BY run.id DESC', address);
const holds = (tx, address) => Boolean(tx.get(`SELECT 1 FROM lease WHERE ${HOLDS_LEASE} AND session = ?`, address));
// The end that the caller speaks for.
const endOf = (tx, { session }) => (holds(tx, session) ? 'S0' : session);
const needSession = ({ session }) => session ?? refuse('no-session', 'only a session asks or answers: jorch request --list');

export function nameOf(tx, end) {
  if (end === 'S0' || sessionOf(tx, end)?.type === 'orchestrator') return 'JORCH';
  const run = planRun(tx, end);
  return run ? `${refOf(tx, run)} (${end})` : end;
}

// Who a word designates, among those that can be asked. Each refusal says where to write instead.
function addresseeOf(tx, word) {
  // A plan may be named like the role or a session: while it runs, that word alone does not say who is asked.
  const named = 'SELECT 1 FROM plan JOIN run ON run.plan = plan.id AND live = 1 WHERE name = ?';
  if (/^(JORCH|MAIN|S\d+)$/.test(word) && tx.get(named, word)) {
    const role = word.startsWith('S') ? 'JORCH' : 'S0';
    const { repo, path } = findPlan(tx, word);
    const file = refOf(tx, { repo, name: path });
    refuse('ambiguous-addressee', `${word} is a plan that runs: ask ${file} for its run, or ${role} for anything else`);
  }
  if (['JORCH', 'MAIN', 'S0'].includes(word)) return 'S0';
  let address = word;
  if (!/^S\d+$/.test(word)) {
    const plan = findPlan(tx, word, (unknown) => refuse('unknown-addressee',
      `${word} is no plan: ask JORCH, a plan, or the address of a session without a run${unknown}`));
    const run = tx.get('SELECT session FROM run WHERE plan = ? AND live = 1', plan.id);
    const ref = refOf(tx, plan);
    if (!run) refuse('no-live-run', `plan ${ref} has no live run: ask JORCH; a fact goes in jorch note ${ref} --file <text>`);
    address = run.session;
  }
  const session = sessionOf(tx, address) ?? refuse('unknown-addressee', `there is no session ${address}: ask JORCH`);
  if (session.state === 'closed') refuse('addressee-closed', `${address} is closed: ask JORCH`);
  if (session.type === 'orchestrator') refuse('by-role', `${address} is the orchestrator: address it as JORCH`);
  const run = planRun(tx, address);
  const ref = run && refOf(tx, run);
  if (run?.live && address === word) refuse('by-plan', `${address} is the run of plan ${ref}: address it as ${ref}`);
  if (session.state === 'reported') refuse('addressee-reported', `${nameOf(tx, address)} has reported: ask JORCH`);
  return address;
}

// Ends an open request, and closes what was to be read of it while it was open. False: it is not open any more.
function end(tx, id, state, column = null, text = null) {
  const set = column ? `, ${column} = ?` : '';
  const sql = `UPDATE request SET state = ?, ended_at = ?${set} WHERE id = ? AND state = 'open'`;
  const { changes } = tx.run(sql, state, Date.now(), ...(column ? [text] : []), id);
  if (changes) tx.run("UPDATE notice SET handled = 1 WHERE kind IN ('request', 'request-overdue') AND object = ?", `Q${id}`);
  return Boolean(changes);
}

// Whoever asked is told. An `act` outlives a sender that is closed or has reported done: JORCH reads what comes of it.
function tell(tx, { id, type, sender, addressee }, kind, what, text) {
  const over = `SELECT 1 FROM session WHERE address = ?1 AND (state = 'closed'
    OR EXISTS (SELECT 1 FROM report WHERE session = ?1 AND stale = 0 AND verdict = 'done'))`;
  const to = type === 'act' && sender !== 'S0' && tx.get(over, sender) ? 'S0' : sender;
  const title = `${nameOf(tx, addressee)} ${what} Q${id}, the ${type} that ${nameOf(tx, sender)} asked:\n${quoted(text)}`;
  notify(tx, to, kind, `Q${id}`, title, 'take it into account; if a choice is left to the human, ask its gate');
}

function lapse(tx, row, reason) {
  if (end(tx, row.id, 'lapsed', 'reason', reason)) tell(tx, row, 'request-lapsed', 'will not answer', reason);
}

// `repo` and `trunk` are those of the file. One that cannot be read now has not changed, whatever stands in the place of its repository.
const changed = (tx, { repo, trunk, object, revision }) => revision !== null && tryOr(() => {
  checkFolder(tx.get('SELECT * FROM repo WHERE path = ?', repo));
  return revisionOf(repo, trunk, object) !== revision;
}, false);
const gone = (tx, { repo, object, trunk }) => `${refOf(tx, { repo, name: object })} has changed on ${trunk}`;

// What the closure of a session makes void, called before its row says `closed`: its questions are withdrawn, what was addressed
// to it lapses, and the answers to its acts that it has not read go to JORCH. The role, `S0`, is never closed.
export function voidRequests(tx, address) {
  const mine = "SELECT id FROM request WHERE state = 'open' AND type = 'question' AND sender = ?";
  for (const { id } of tx.all(mine, address)) end(tx, id, 'withdrawn');
  for (const row of tx.all(`${ROW} WHERE state = 'open' AND addressee = ?`, address)) lapse(tx, row, `${address} is closed`);
  const unread = `UPDATE notice SET recipient = 'S0', marks = 0, marked_at = NULL, mark_attempt = NULL, signalled = 0, since = ?
    WHERE handled = 0 AND recipient = ? AND kind IN ('answer', 'request-lapsed')
    AND object IN (SELECT 'Q' || id FROM request WHERE type = 'act')`;
  tx.run(unread, Date.now(), address);
}

// For `evaluate`: a revision is looked at again only once the trunk has moved. What cannot be read now is left as it is.
export function moved(tx) {
  return tx.all(`${ROW} WHERE state = 'open' AND revision IS NOT NULL`).flatMap((row) => tryOr(() => {
    checkFolder(tx.get('SELECT * FROM repo WHERE path = ?', row.repo));
    const head = commitOf(row.repo, `refs/heads/${row.trunk}`);
    if (head === row.seen) return [];
    if (changed(tx, row)) return [(own) => lapse(own, row, gone(own, row))];
    return [(own) => own.run('UPDATE request SET seen = ? WHERE id = ?', head, row.id)];
  }, []));
}

// For `evaluate`: past its deadline a request stays open, and is signalled once.
export function overdue(tx, now) {
  const sql = "SELECT * FROM request WHERE state = 'open' AND signalled = 0 AND deadline <= ?";
  return tx.all(sql, now).map(({ id, type, sender, addressee }) => (own) => {
    own.run('UPDATE request SET signalled = 1 WHERE id = ?', id);
    const main = addressee === 'S0';
    const what = `Q${id}, a ${type} from ${nameOf(own, sender)} to ${nameOf(own, addressee)}, is past its deadline and stays open`;
    const next = main ? 'tell JORCH, in its window, to answer it: jorch request --list'
      : `see jorch status; to give it up: jorch request --lapse ${id} <reason>`;
    notify(own, main ? 'H' : 'S0', 'request-overdue', `Q${id}`, what, next);
  });
}

// `object` and `revision`: the answer holds for that revision alone, of a file of a trunk or of a plan. Without it, any text.
function at(tx, object, revision) {
  if (!revision) return { object: object ?? null, revision: null, seen: null };
  const plan = findPlan(tx, object, () => null);
  const byName = plan && split(tx, object).name !== plan.path;
  const { path: repo, trunk, file } = locate(tx, byName ? refOf(tx, { repo: plan.repo, name: plan.path }) : object);
  const seen = commitOf(repo, `refs/heads/${trunk}`);
  const found = tryOr(() => revisionOf(repo, trunk, file), null);
  if (revision.length < 7 || !found?.startsWith(revision)) {
    const ref = refOf(tx, { repo, name: file });
    refuse('revision-changed', `${ref} on ${trunk} is ${found ?? 'not there'}, not ${revision}: ask about what is there`);
  }
  return { repo, object: file, revision: found, seen };
}

export function send(registry, actor, { to, type, file, object, revision, follows = null }) {
  const [session, text] = [needSession(actor), textIn(file)];
  return registry.write(actor, 'request', (tx, event) => {
    const addressee = addresseeOf(tx, to);
    if (follows !== null) rowOf(tx, follows);
    const about = { repo: sessionOf(tx, session).repo, ...at(tx, object, revision) };
    const [sender, deadline] = [endOf(tx, actor), Date.now() + REQUEST_DEADLINE];
    const sql = `INSERT INTO request (sender, addressee, type, text, repo, object, revision, seen, follows, deadline)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const values = [sender, addressee, type, text, about.repo, about.object, about.revision, about.seen, follows, deadline];
    const id = Number(tx.run(sql, ...values).lastInsertRowid);
    const on = subject(tx, { ...about, follows });
    const what = `Q${id}, ${type === 'act' ? 'an act' : 'a question'} from ${nameOf(tx, sender)}${on}`;
    const next = `answer before ${iso(deadline)}: jorch answer ${id} --file <text>`;
    notify(tx, addressee, 'request', `Q${id}`, `${what}:\n${quoted(text)}`, next);
    event.object = `Q${id}`;
    return `Q${id} is sent to ${nameOf(tx, addressee)}. Its answer will be handed to you`;
  });
}

function subject(tx, { repo, object, revision, follows }) {
  const about = revision ? refOf(tx, { repo, name: object }) : object;
  return `${about ? `, about ${JSON.stringify(about)}` : ''}${revision ? ` at ${revision.slice(0, 12)}` : ''}\
${follows ? `, after Q${follows}` : ''}`;
}

function rowOf(tx, id) {
  return tx.get(`${ROW} WHERE id = ?`, id) ?? refuse('unknown-request', `there is no request Q${id}: jorch request --list`);
}

function openRow(tx, id) {
  const row = rowOf(tx, id);
  const why = row.reason ? `: ${row.reason}` : '';
  if (row.state !== 'open') refuse('request-closed', `Q${id} is ${row.state}${why}: ask anew, with --follows ${id}`);
  return row;
}

export function answer(registry, actor, id, file) {
  needSession(actor);
  const text = textIn(file);
  return registry.write(actor, 'answer', (tx, event) => {
    const row = openRow(tx, id);
    const who = nameOf(tx, row.addressee);
    if (endOf(tx, actor) !== row.addressee) refuse('not-addressee', `Q${id} is for ${who}: tell it with jorch request`);
    // The look that precedes the command has lapsed it, unless the trunk has moved since.
    if (changed(tx, row)) refuse('revision-changed', `${gone(tx, row)}: Q${id} lapses, nothing is to answer`);
    end(tx, id, 'answered', 'answer', text);
    tell(tx, row, 'answer', 'answers', text);
    event.object = `Q${id}`;
    return `Q${id} is answered`;
  });
}

export function withdraw(registry, actor, id) {
  needSession(actor);
  return registry.write(actor, 'request-withdraw', (tx, event) => {
    const row = openRow(tx, id);
    if (endOf(tx, actor) !== row.sender) refuse('not-sender', `only ${nameOf(tx, row.sender)} withdraws Q${id}`);
    end(tx, id, 'withdrawn');
    event.object = `Q${id}`;
    return `Q${id} is withdrawn`;
  });
}

// By the orchestrator, on an overdue request only.
export function giveUp(registry, actor, id, reason) {
  return registry.write(actor, 'request-lapse', (tx, event) => {
    checkOrchestrator(tx, actor);
    const row = openRow(tx, id);
    const early = `Q${id} is not overdue before ${iso(row.deadline)}: wait, or its sender withdraws it`;
    if (Date.now() < row.deadline) refuse('not-overdue', early);
    Object.assign(event, { object: `Q${id}`, detail: { reason } });
    lapse(tx, row, reason);
    return `Q${id} has lapsed, and ${nameOf(tx, row.sender)} is told`;
  });
}

const late = ({ state, deadline }) => state === 'open' && Date.now() >= deadline;

export function list(tx) {
  return tx.all('SELECT * FROM request ORDER BY id').map((row) => [
    `Q${row.id} ${row.type} ${row.state}, from ${nameOf(tx, row.sender)} to ${nameOf(tx, row.addressee)}${subject(tx, row)}, \
deadline ${iso(row.deadline)}${late(row) ? ', overdue' : ''}`,
    quoted(row.text),
    row.answer !== null && ` answer:\n${quoted(row.answer)}`,
    row.reason !== null && ` lapsed:\n${quoted(row.reason)}`,
  ].filter(Boolean).join('\n')).join('\n') || 'no request';
}

// For the status: those between two runs too, which wake nobody else.
export const openRequests = (tx) =>
  tx.all("SELECT * FROM request WHERE state = 'open' ORDER BY id").map((row) => ({
    id: row.id, type: row.type, from: nameOf(tx, row.sender), to: nameOf(tx, row.addressee), at: row.at, deadline: row.deadline,
    overdue: late(row),
  }));

// What is pending for a session without a run of JORCH, each with what closes it. Signals are for JORCH, which files no report.
export function pendingFor(tx, address) {
  const items = tx.all(`SELECT id, kind FROM notice WHERE handled = 0 AND recipient = ?
    AND kind IN ('sent-back', 'answer', 'request-lapsed', 'instruction-over', 'updated') ORDER BY id`, address);
  const asked = tx.all("SELECT id FROM request WHERE state = 'open' AND addressee = ? ORDER BY id", address);
  return [
    ...items.map(({ id, kind }) => `notice ${id} (${kind}): jorch ack ${id}`),
    ...asked.map(({ id }) => `Q${id} waits for your answer: jorch answer ${id} --file <text>`),
    ...owes(tx, address).map(({ id }) => `instruction I${id} waits for your acknowledgement: jorch ack I${id}`),
  ];
}

// The questions of a session that nobody has answered. An `act` it asked stays open without it.
export const openQuestions = (tx, address) =>
  tx.all("SELECT id FROM request WHERE state = 'open' AND type = 'question' AND sender = ? ORDER BY id", address)
    .map(({ id }) => `your question Q${id} is open: wait for its answer, or jorch request --withdraw ${id}`);
