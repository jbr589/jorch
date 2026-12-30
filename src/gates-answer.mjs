// The answers: what the human chose in the dialog, which the hook of the harness gives to `answer`, or wrote in the conversation,
// and what it does.
import { isDeepStrictEqual } from 'node:util';
import { ceilingOf, dayKey, isCorrection, isUsage } from './ceiling.mjs';
import { loadAdapters, refuse, runGit, tryOr } from './config.mjs';
import { addresses, closureChoices, closureSaid, heard, reportOf } from './decide.mjs';
import { mayClose, onCriteria } from './finished.mjs';
import { aboutTalks, aheadOf, answeredSince, dayIn, given, isSecret, isUpdate, liveRun, planOf, shown, talks, unclosed, updatesIn } from './gates.mjs';
import { heldLines } from './gates-about.mjs';
import { checkRead, momentShown, mustHold, obstacle, record } from './gates-ask.mjs';
import { listed, order } from './gates-texts.mjs';
import { lapse, takeBack, withdrawGo } from './gates-withdraw.mjs';
import { headOf } from './git.mjs';
import { holding, said } from './guard.mjs';
import { decided } from './instruction.mjs';
import { momentOf, namedPlan, planAt, plansNamed, revisionOf } from './plan.mjs';
import { checkOrchestrator, notify } from './registry.mjs';
import { refOf } from './repo.mjs';
import { screened } from './secrets.mjs';
import { CORRECT, actOf, goneSince, heldBy, momentFor, trialAt, tryCommand } from './trials.mjs';
import { goNext, needs, waits } from './slots.mjs';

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
  // Under a yes ahead, the command says it, whether it passes or not: a refusal gives the next act.
  const how = aheadOf(tx) ? `jorch close ${session}` : `${session} has reported done and may now be closed: jorch status says how`;
  const then = freed ? how : next;
  notify(tx, reader, 'gate-decided', `G${id}`, `G${id} (${type}, ${session}): "${chosen}"`, then, null, Number(over && !freed));
  // What tells the orchestrator to close a session leaves nothing for its `may-close` to say. An answer told to the session alone
  // never does: none of them leaves nothing to carry out, nor orders a closure.
  const closing = freed ? [session] : next.startsWith('run jorch close') ? addresses(gate.target) : [];
  const answered = "UPDATE notice SET handled = 1 WHERE kind = 'may-close' AND object = ? AND handled = 0";
  for (const address of closing) tx.run(answered, address);
  // The closure line of jorch status may now say `nothing now`: the conversations are read here, which no `jorch wait` does.
  if (decision === 'ahead') for (const write of mayClose(tx, Date.now(), onCriteria)) write(tx);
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
    OR coalesce(tier, effort, writer, trial) IS NOT NULL AND (state = 'asked' OR decision = 'go' AND now IN ('queued', 'running'))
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
  const row = record(tx, actor, 'go', `${label}:${file}`, { announce: true, rival });
  // Named alone, it shows nothing to the human: thrown, this takes the row back.
  const moment = momentShown(tx, row);
  if (moment) refuse('not-last', `its trial would come ${moment === 'none' ? 'no more' : `${moment} the merge`}, not as before: ask the question`);
  return row;
}

// The closure of a session that the human names by themselves, in a message of this time: a row of its own, since the time of an
// open one would count for the reports.
function closureByName(tx, actor, { address, type }, at) {
  const plan = tx.get('SELECT 1 FROM plan WHERE name = ?', address) || tryOr(() => plansNamed(tx, address).length, 0);
  if (plan) refuse('ambiguous-name', `${address} is a plan too: ask the question`);
  if (type === 'run') refuse('not-a-talk', `${address} runs or has run a plan: jorch close ${address} says what closes it`);
  const last = closureSaid(tx, address);
  if (last?.decided_at >= at) refuse('not-last', `G${last.id} was answered about ${address} at that message or since`);
  if (reportOf(tx, address)?.at >= at) refuse('not-last', `${address} has filed a report since that message`);
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND session = ? AND target = ? AND state = 'asked'
    AND tool_use IS NULL`, actor.session, address);
  return record(tx, actor, 'closure', undefined, { announce: true, of: address, byName: true });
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
  const covers = 'It covers finished talks, framings and runs whose work is all on the trunk, and former orchestrators.';
  const done = ahead ? [`${id}: yes given ahead, ${end}: jorch gate withdraw ${id} takes it back.`, covers, ...heldLines(tx)]
    : [`${id}: closure given for ${rest.join(', ')}.`, ...out];
  return [...done, `Next: ${next}`].join('\n');
}

const NOT_SAID = 'no message that the human has typed in this session holds these words, whole: quote what they typed \
themselves, not what they pasted or quoted';

// The yes that the human has written: to a go or a closure announced, by its number; for a plan or a session that they name; or
// ahead, `until` its end, empty when it has none. The model says what the words mean; jorch checks who typed them, when, what
// could be read then, and that their message holds no word of refusal, unless `keep` names what stays open. A refusal leaves
// everything as it was.
export async function yes(registry, actor, name, words, { rival, until, keep } = {}) {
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
      : session ? closureByName(tx, actor, session, at) : byName(tx, actor, name, at, rival);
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
    const other = named.find((address) => !unclosed(tx, address));
    if (other || !named.length) refuse('unknown-session', `${other ?? name}: no open session to keep`);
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
  if (decision === 'deliver' && tx.get('SELECT type FROM session WHERE address = ?', session).type === 'talk') {
    return 'ask the acceptance, the yes to the merge: jorch gate ask acceptance --file <text> --review <file>';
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
  if (type === 'acceptance') return acceptance(tx, gate, decision);
  if (decision === 'ahead') {
    return 'nothing to wait for: do what the closure line of jorch status says of each session that has reported, '
      + 'then what the reports say. For a run whose line says that it asks its own closure gate, run its jorch close once: the refusal '
      + 'tells it';
  }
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
    retrial(tx, run, given, gate);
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

// A go to a run at work that changes the moment of its trial: it ends the putting off, or the trial itself, and the run is told.
const MOVED = {
  before: ['before the merge', 'show the trial (jorch trial --file <json>), or say its message again: the merge waits for it'],
  after: ['after the merge', 'run jorch integrate: it waits for nobody. Refused no-trial, first write the trial: jorch trial --file <json>'],
  none: ['not at all', 'run jorch integrate: it waits for no trial'],
};
function retrial(tx, { session }, { id: plan, repo, ref }, { id, revision }) {
  const text = planAt(repo, revision);
  const sql = `SELECT trial FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ? AND revision = ? AND id <> ?
    ORDER BY decided_at DESC, id DESC`;
  const was = momentOf(tx, { id: plan, revision }, text, tx.get(sql, plan, revision, id) ?? {});
  const now = momentOf(tx, { id: plan, revision }, text);
  const head = tryOr(() => headOf(tx.get('SELECT * FROM worktree WHERE session = ?', session)));
  // A wait that this go ends: the run was told to integrate nothing, and only this go can say otherwise.
  const former = "SELECT max(decided_at) AS at FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ? AND id <> ?";
  const ended = head && heldBy(tx, { plan }, head, now, tx.get(former, plan, id).at) && !heldBy(tx, { plan }, head, now);
  if (was === now && !ended) return;
  // A question not answered yet is over: its answers would promise what the new moment does not hold. `executed` says that
  // this is what ended it: an answer that gives no yes still counts (see `settle`).
  const asked = "session = ? AND type = 'acceptance' AND state = 'asked' AND answer IS NULL";
  tx.run(`UPDATE gate SET state = 'lapsed', executed = 1 WHERE ${asked}`, session);
  const open = "WHERE session = ? AND state = 'open' AND merge IS NULL";
  const change = now === 'none' ? "state = 'dropped'" : 'later_at = NULL, later = NULL';
  tx.run(`UPDATE trial SET ${change} ${open}`, session);
  const what = was === now ? `G${id} gives the go of plan ${ref} again: what the human had answered holds its merge back no more`
    : `G${id} changes the trial of plan ${ref}: ${MOVED[now][0]}, no longer ${MOVED[was][0]}`;
  const held = head && heldBy(tx, { plan }, head, now);
  const next = held ? `${held.why} about this commit: do not integrate it, ${held.next}` : MOVED[now][1];
  notify(tx, session, 'trial-moment', `G${id}`, what, next);
}

// The answer about a commit, tried or not, and what it does to its trial. A talk has none.
function acceptance(tx, gate, decision) {
  const { session, subject, options, decided_at: at } = gate;
  const moment = gate.plan ? momentFor(tx, gate) : 'before'; // a talk has none
  const trial = trialAt(tx, session, subject);
  const change = (columns, ...values) => trial && tx.run(`UPDATE trial SET ${columns} WHERE id = ?`, ...values, trial.id);
  // What a try made while the question showed has said is answered too.
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'tried' AND recipient = ?", session);
  // Given after the last go, it is the last word: what that go has told the run to do is over.
  if (at > goneSince(tx, gate.plan)) {
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'trial-moment' AND recipient = ?", session);
  }
  if (decision === 'not-yet') {
    // It is put off, and waits again from the time of this answer. Kept waiting, it keeps the reason it was put off for.
    const kept = JSON.parse(options).some(([, act]) => act === 'merge-untried');
    const later = kept ? 'later_at = ifnull(later_at, ?)' : 'later_at = ?, later = NULL';
    change("state = 'open', at = ?, tried_at = NULL, tried = NULL, ended_at = NULL", at);
    // Under another moment: held back when answered after the go, else answered before a go that has moved the trial.
    const held = heldBy(tx, gate, subject, moment);
    if (held) return `do not integrate this commit: ${held.next}`;
    if (moment !== 'before') return 'nothing to do: a go given since has changed when this work is tried';
    change(later, at);
    const rest = 'end your turn with nothing left in the background';
    if (kept) return `nothing is merged, and the trial stays put off: ${rest}. ${tryCommand(session)} of the human ends that`;
    const again = `say the message of the trial again in one line, with ${tryCommand(session)}, and ${rest}`;
    return `nothing is merged, and the trial is put off: ${again}: no question about the work comes before it is tried`;
  }
  if (decision === 'merge-untried') {
    change('later_at = NULL');
    return 'run jorch integrate: nobody has tried this commit';
  }
  change('state = ?, later_at = NULL, later = NULL', decision === 'accept' ? 'good' : 'bad');
  if (decision === 'accept') return 'run jorch integrate';
  return trial || moment !== 'before' ? CORRECT[moment] : 'have it corrected, then ask again';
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
  // Of an acceptance, `executed` marks only the question that a change of moment had ended and that `settle` has opened again.
  const revived = gate.type === 'acceptance' && gate.executed;
  if (source === 'hook') {
    const worded = gate.note !== null && ofAnother(gate); // those words stay the last answer
    set('answer = NULL, tool_use = NULL, decided_at = ?, executed = 0', worded ? gate.decided_at : null);
    let next = `tell the human to remove the hook that answers AskUserQuestion, and end your turn: ${id} is asked again after that`;
    if (revived) { // ended by a change of moment: it is not asked again
      set("state = 'lapsed'");
      next = 'tell the human to remove the hook that answers AskUserQuestion';
    }
    return notify(tx, to, 'gate-unanswered', id, `${given} comes from a hook, not from the human: it is not counted`, next);
  }
  const why = obstacle(tx, gate);
  if (why) return lapse(tx, gate, why[1]);
  const [, decision] = JSON.parse(gate.options).find(([label]) => label === gate.answer);
  // The id of the call tells the reader of the transcript that the human only answered gates: not so with a text or a note.
  // Without a row nothing tells it, and the answer is counted as it is.
  const alone = !said || !noted && tx.get('SELECT count(*) AS n FROM gate WHERE tool_use = ?', gate.tool_use).n === questions;
  const executed = revived ? 0 : gate.executed;
  set("state = 'decided', decision = ?, tool_use = ?, executed = ?", decision, alone ? gate.tool_use : null, executed);
  conclude(tx, { ...gate, executed }, decision);
  if (source === 'user_temporary') return;
  const doubt = `${given} is counted, but nothing proves that you gave it (source: ${source ?? 'not read'})`;
  const taken = decision === 'ahead' ? `; jorch gate withdraw ${id} takes it back` : '';
  const back = gate.type === 'go' ? '; jorch gate withdraw takes the go back, as long as its plan is not done' : taken;
  notify(tx, 'H', 'gate-unproven', id, doubt, `if it was not you, remove the hook that answers AskUserQuestion${back}`);
}

// Whether an answer to a question that a change of moment has ended still counts: one that gives no yes, to the last question
// of this run about the merge. It is the last word of the human on this commit, and takes no right away from the go.
function outlasts(tx, gate, text) {
  if (gate.type !== 'acceptance' || !gate.executed) return false;
  const newer = "SELECT 1 FROM gate WHERE session = ? AND type = 'acceptance' AND id > ?";
  return [null, 'not-yet'].includes(actOf({ ...gate, answer: text })) && !tx.get(newer, gate.session, gate.id);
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
  const kept = outlasts(tx, gate, given);
  let why = ['gate-over', 'what it was about ended before the answer'];
  try {
    if (gate.state !== 'lapsed' || kept) why = obstacle(tx, gate);
  } catch (error) {
    if (error.code === 'moved') return refused(error.code, error.message); // still open, and the others answered with it count
    throw error;
  }
  if (why) {
    lapse(tx, gate, why[1]);
    return refused(...why);
  }
  if (kept) tx.run("UPDATE gate SET state = 'asked' WHERE id = ?", gate.id); // to be judged as any answer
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
