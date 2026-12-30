// The relief of a session by a new one. The outgoing session keeps the job, with every right, until one act of the incoming one,
// the transfer: at each instant, one of the two holds it. The note that it leaves is shown, and never read to decide.
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { HANDOVER_DELAY, STATES, git, loadAdapters, quoted, refuse, tryOr, shellQuote } from './config.mjs';
import { described, isChoice } from './decide.mjs';
import { correctionIn, isCorrection, isUsage } from './ceiling.mjs';
import { archiveClosed, endSession, kept, lost, sessionOf, settle } from './ending.mjs';
import { wrote } from './finished.mjs';
import { planOf } from './gates.mjs';
import { inFlight } from './git.mjs';
import { MINE, asks, holds } from './hold.mjs';
import { leads, newSession, startOrRelease } from './launch.mjs';
import { looked } from './observed.mjs';
import { prove } from './pending.mjs';
import { askGo, isBrief } from './plan.mjs';
import { LINE, checkOrchestrator, ownRun } from './registry.mjs';
import { checkFolder, refOf } from './repo.mjs';
import { forget } from './reserve.mjs';
import { textIn } from './secrets.mjs';
import { removeTmps } from './temporary.mjs';
import { openTrial } from './trials.mjs';
import { whoWrites } from './writer-of.mjs';

const { dialogWaits, preflight, stop, takeFailure } = await loadAdapters();
const TAKEOVER_WAIT = 90_000; // the harness gives two minutes to a command
const STOP_DELAY = 60_000; // from the beginning of the stop of the former session of a run to the transfer, at least

// A word that names an object of the registry. A branch has the address of its session.
const KNOWN = `SELECT 1 FROM (SELECT address AS it FROM session UNION ALL SELECT name FROM plan UNION ALL SELECT 'G' || id FROM gate
  UNION ALL SELECT 'Q' || id FROM request UNION ALL SELECT 'I' || id FROM instruction) WHERE it = ?1 COLLATE NOCASE
  UNION ALL SELECT 1 FROM integration WHERE length(?1) > 6
  AND instr(' ' || head || ' ' || ifnull(expected, '') || ' ' || ifnull("merge", ''), ' ' || lower(?1))`;
const STATED = new RegExp(`(?<![\\w-])(?:${STATES.join('|')})(?![\\w-])`, 'i');

// What to say of a note, to whoever writes it and to whoever reads it. Nothing is lost by it, so it is never refused.
function doubts(tx, note) {
  const [lines, length] = [note.split(/\r\n|\r|\n/), [...note].length];
  const stated = lines.filter((line) => STATED.test(line) && line.match(/[\w-]+/g).some((word) => tx.get(KNOWN, word)));
  const long = `warning: the note has ${lines.length} lines and ${length} characters: above 40 or 4,000, leave out what jorch shows`;
  const states = 'warning: these lines of the note give a state. The one that jorch takeover shows above the note counts:';
  return [
    ...(lines.length > 40 || length > 4000 ? [long] : []), ...(stated.length ? [`${states}\n${quoted(stated.join('\n'))}`] : []),
  ];
}

// The live run of a session that hands its job over, or that has just taken one; null for the one that holds the role.
function jobOf(tx, actor) {
  const run = tryOr(() => ownRun(tx, actor), null);
  if (!run) checkOrchestrator(tx, actor);
  return run;
}

// Whether a check, a writing by OpenCode or a merge of its run is under way, which the stop of the session would cut.
const works = (tx, address) => tx.all(`SELECT task.holder, task.deadline FROM task JOIN run ON run.id = run WHERE session = ?1
  UNION ALL SELECT holder, deadline FROM integration WHERE session = ?1`, address).some(holds);

// By the session that is to be relieved: it starts the other one, and holds the job until this one takes it over.
export async function handover(registry, { session, attempt }, file) {
  if (!session) refuse('no-session', 'a session hands its own job over: tell it so in its window');
  const run = jobOf(registry, { session, attempt }); // once is enough: relieved or replaced after this, `write` refuses it
  const note = textIn(file);
  const { repo, name, type, permission_mode: mode, key_file: keyFile } = sessionOf(registry, session);
  checkFolder(registry.get('SELECT * FROM repo WHERE path = ?', repo), type);
  preflight(repo, mode, keyFile);
  await settle(registry); // a former one that failed does not hold this one back
  const starting = startOrRelease(registry, { session, attempt }, 'handover', (tx) => {
    const open = tx.get("SELECT incoming FROM handover WHERE outgoing = ? AND state = 'open'", session);
    if (open) refuse('handing-over', `${open.incoming} is there to relieve ${session} already: end your turn`);
    if (sessionOf(tx, session).state !== 'active') refuse('reported', `${session} has reported: it has no job to hand over`);
    const [code, why, then] = kept(tx, session) ?? [];
    if (code) refuse(code, `${why}: ${then}`);
    if (works(tx, session)) refuse('in-progress', `a check, a writing by OpenCode or a merge of ${session} is under way: wait for its end`);
    // The job keeps its attempt number, which this start raises, and its payer. The lease, or the run, stays where it is.
    const { address } = newSession(tx, { repo, name: run ? name : 'JORCH', type, mode, attempt, keyFile });
    const sql = 'INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, deadline) VALUES (?, ?, ?, ?, ?)';
    tx.run(sql, session, attempt, address, note, Date.now() + HANDOVER_DELAY);
    tx.run("UPDATE lease SET state = 'handing-over' WHERE session = ? AND state = 'active'", session);
    // It has done what these ask.
    tx.run("UPDATE notice SET handled = 1 WHERE kind IN ('context', 'handover-failed') AND recipient = ?", session);
    const place = tx.get('SELECT * FROM repo WHERE path = ?', repo);
    const [who, how] = run ? [`${address} of jorch. You relieve ${session}, which runs the plan ${refOf(tx, run)} (${run.file}, \
revision ${run.revision}).`, `jorch:run with the Skill tool, and go on with that plan.
The authorized text is what this prints, and nothing else: git cat-file blob ${run.revision}
Your worktree is ${run.worktree.path}, on the branch ${run.worktree.branch}, made from the trunk ${run.trunk}: write nowhere else.`]
      : [`${address} of jorch, named JORCH. You relieve ${session}, ${leads(place)}`,
        'jorch:orchestrate with the Skill tool, and follow it. You only read this checkout, you never write in it.'];
    const prompt = `You are session ${who}
Run jorch takeover, again as long as it answers outgoing-busy, and do nothing else before it has succeeded: until then ${session} \
holds the job.
Then load the session sheet ${how}`;
    return { address, prompt };
  });
  const started = await starting.catch(async (error) => {
    await settle(registry); // it has not started: the job is no longer handed over
    if (error.code !== 'reservation-lost') throw error;
    // Another call, a live `wait` for instance, has seen that first: what it wrote, and what the window has said, is why.
    const { incoming, reason } = registry.get('SELECT * FROM handover WHERE outgoing = ? ORDER BY id DESC', session);
    refuse('start-failed', [reason, takeFailure(registry, { address: incoming })].filter(Boolean).join(': '));
  });
  return { ...started, warnings: doubts(registry, note) };
}

// The handover of an incoming session, once it is made or as soon as it can be. Only `outgoing-busy` ends by itself.
function ready(tx, session) {
  const row = tx.get('SELECT * FROM handover WHERE incoming = ?', session) ?? refuse('no-handover', `${session} relieves nobody`);
  if (row.state === 'transferred') return row;
  const { outgoing } = row;
  const former = looked(tx, sessionOf(tx, outgoing), dialogWaits);
  // Once the stop has begun, only a giving up looks at the deadline: a transfer that can still be made is.
  const over = row.state !== 'open' || lost(tx, row.stopping ? { ...row, deadline: Infinity } : row);
  if (over) refuse('given-up', `${outgoing} is not to be relieved any more: do nothing, and end your turn`);
  // Not `turnRuns`: a turn whose end is not known is not over. And what its `wait` has just given to it is about to start one.
  const woken = `SELECT 1 FROM notice WHERE mark_attempt = ? AND marked_at > ? AND ${MINE}`;
  const busy = former.turn !== 0 || asks(former) || tx.get(woken, former.attempt, former.turn_at, outgoing, outgoing);
  if (former.alive && busy) refuse('outgoing-busy', `${outgoing} is in a turn, or shows a question: run the same command again`);
  // What works in the worktree of a run is not cut. After an error, its harness says nothing of it: the stop settles that.
  const tasks = former.type === 'run' && former.alive && JSON.parse(former.background ?? '[]').length;
  if (tasks || works(tx, outgoing)) {
    refuse('outgoing-busy', `${outgoing} still has a check, a merge or a background task under way: run the same command again`);
  }
  return row;
}

// The job, and what waits for its holder, in one act. The rows of a run move before the closure, which would end them.
function transfer(tx, { id, outgoing, incoming }) {
  const former = sessionOf(tx, outgoing);
  const open = tx.all("SELECT id FROM gate WHERE session = ? AND state = 'asked' ORDER BY id", outgoing);
  // With them, what the outgoing session was itself told to ask again: it may have waited for the human ever since.
  const inherited = JSON.parse(tx.get('SELECT lapsed FROM handover WHERE incoming = ?', outgoing)?.lapsed ?? '[]');
  tx.run("UPDATE gate SET state = 'lapsed' WHERE session = ? AND state = 'asked'", outgoing);
  // What was for the outgoing session alone is over. The rest is given anew, whatever was already given.
  const own = "'context', 'gate-unanswered', 'closure-needed', 'instruction', 'instruction-again'";
  tx.run(`UPDATE notice SET handled = 1 WHERE kind IN (${own}) AND ${MINE}
    OR kind IN ('turn-failed', 'handover-failed') AND object = ?`, outgoing, outgoing, outgoing);
  tx.run('UPDATE notice SET recipient = ? WHERE recipient = ? AND handled = 0', incoming, outgoing);
  tx.run("UPDATE notice SET object = ? WHERE kind = 'integration-blocked' AND object = ? AND handled = 0", incoming, outgoing);
  const held = ['run.session', 'worktree.session', 'integration.session', 'trial.session', 'request.sender', 'request.addressee'];
  for (const [table, column] of held.map((name) => name.split('.'))) {
    tx.run(`UPDATE ${table} SET ${column} = ?1 WHERE ${column} = ?2`, incoming, outgoing);
  }
  tx.run("UPDATE session SET state = 'relieved' WHERE address = ?", outgoing);
  if (former.type === 'run') {
    // Where nobody can tell who wrote there, the human may have: only they close the run then.
    if (wrote(tx, former) !== 'machine-only') tx.run('UPDATE session SET interactive = 1 WHERE address = ?', incoming);
    endSession(tx, outgoing, former.attempt);
  } else {
    tx.run("UPDATE lease SET state = 'relieved' WHERE session = ?", outgoing);
    tx.run('INSERT INTO lease (session) VALUES (?)', incoming);
  }
  forget(tx, incoming);
  const lapsed = JSON.stringify([...inherited, ...open.map((gate) => gate.id)]);
  tx.run("UPDATE handover SET state = 'transferred', lapsed = ? WHERE id = ?", lapsed, id);
}

// By the incoming session: waits for the outgoing one to be at rest, then takes its job. The one of a run is stopped just before,
// once nothing can refuse any more. Run again, it goes on from there, or only returns the handover.
export async function takeover(registry, actor) {
  const session = actor.session ?? refuse('no-session', 'only the session that relieves another one does this');
  const end = Date.now() + TAKEOVER_WAIT;
  await settle(registry);
  let relieved; // by this very call: run again, it leaves the mark as the human has it
  const handOn = (tx, row) => {
    transfer(tx, row);
    relieved = row.outgoing;
  };
  const act = (name, write) => registry.write(actor, name, (tx, event) => {
    const row = ready(tx, session);
    event.object = row.outgoing;
    if (row.state !== 'open') return; // another call has just done it
    // What the human has answered counts: it does not lapse with the rest because nobody could judge it yet.
    const answered = "SELECT id FROM gate WHERE session = ? AND state = 'asked' AND tool_use IS NOT NULL";
    const { id } = tx.get(answered, row.outgoing) ?? {};
    const until = 'run the same command again. If its repository is gone, the human brings it back, or takes this go back, first';
    if (id) refuse('outgoing-busy', `the answer to G${id} is not judged yet: ${until}`);
    write(tx, row);
  });
  const stopping = 'UPDATE handover SET stopping = ?1, deadline = max(deadline, ?1 + ?2) WHERE id = ?3';
  for (;; await pause(200)) {
    try {
      const row = ready(registry, session);
      if (row.state === 'transferred') break;
      prove(registry, row.outgoing);
      if (sessionOf(registry, session).type === 'run') {
        // Also when its stop had begun: a session that was not stopped then may have been given an answer since.
        act('stopping', (tx, { id, stopping: begun }) => begun ?? tx.run(stopping, Date.now(), STOP_DELAY, id));
        await stop(registry, { address: row.outgoing, attempt: row.outgoing_attempt });
      }
      act('takeover', handOn);
    } catch (error) {
      if (error.code !== 'outgoing-busy' || Date.now() >= end) throw error;
    }
  }
  if (relieved) await archiveClosed(registry, relieved); // a run is closed by its transfer, an orchestrator is not
  else await removeTmps(registry); // the call that made the transfer may have been killed before it removed the folder
  jobOf(registry, actor); // it may have been relieved since
  return ready(registry, session);
}

// Whether the question `?2` was asked again, or its words recorded as `jorch decide` links them, about the same repository; a go of a need whatever its name or type. About the session
// that asked it, it is then about the next one that has the job. The one that closes ahead is, whatever its new end or repository:
// asked once more, the former one would end the yes in force.
const later = () => `SELECT 1 FROM gate JOIN gate AS former ON former.id = ?2 WHERE gate.id > ?2 AND gate.type = former.type
  AND ((gate.subject = former.subject
    OR gate.source = 'free' AND gate.subject GLOB 'review-*' AND former.subject GLOB 'deliver *' OR gate.type = 'go' AND (gate.plan IS NULL) = (former.plan IS NULL))
    AND ifnull(gate.repo, former.repo) IS former.repo OR gate.type = 'closure' AND gate.target = 'S0')
  AND (gate.target = former.target OR gate.target = gate.session AND former.target = former.session AND gate.session IN (${LINE}))`;

// A question to ask again, with what the human could choose.
function question(tx, gate) {
  const options = JSON.parse(gate.options).map(([label, , text]) => `  option: ${JSON.stringify(label)}: ${JSON.stringify(text)}`);
  const words = '  the human writes these words again in this window, before jorch instruct: it looks for them here';
  const how = gate.type === 'instruction' && (gate.subject ? words : `  ask it as it is: jorch instruct --lift ${gate.target}`);
  const plan = gate.type === 'go' && gate.plan && planOf(tx, gate.plan);
  const level = ['tier', 'effort', 'writer', 'trial'].map((key) => (gate[key] ? ` --${key} ${key === 'writer' ? shellQuote(gate[key]) : gate[key]}` : '')).join('');
  let usage = isUsage(gate) && '  ask it again only if a plan is still held: jorch gate ask usage';
  if (isCorrection(gate)) {
    const { day, to } = correctionIn(gate.target);
    usage = `  ask it again only if the human still wants it: jorch gate ask usage --day ${day} --to ${to}`;
  }
  const again = isBrief(plan?.path) ? `  ask it only once the human has written in this window, since a question on screen holds back \
the reports: ${askGo(tx, plan)}${level}` : gate.type === 'go' && `  announce it again at once: jorch gate ask go, as before, with --announce${level}`;
  return [described(tx, gate), ...options, ...(how || again || usage ? [how || again || usage] : [])].join('\n');
}

// Where the task of a run stands, and what its worktree holds.
function work(tx, run) {
  const { id, repo, trunk, worktree } = run;
  const { state, failures, results } = tx.get('SELECT * FROM task WHERE run = ?', id);
  const red = Object.entries(JSON.parse(results)).filter(([, { green }]) => !green);
  const { files } = tryOr(() => inFlight(repo, worktree, trunk, false), {}); // git may not know
  const log = ['log', '--first-parent', '--format=%h %s', `${worktree.base}..HEAD`];
  const commits = tryOr(() => git(worktree.path, log), 'unknown');
  return [
    `task: ${state}, ${failures} of 2 tries failed`, whoWrites(tx, run), ...red.map(([commit, { why }]) => `red at ${commit}:\n${quoted(why)}`),
    `files not committed: ${files ? files.join(', ') || 'none' : 'unknown'}`,
    `commits since the base ${worktree.base.slice(0, 12)}:${commits ? `\n${quoted(commits)}` : ' none'}`,
  ].join('\n');
}

// What the new holder has to know and that the status does not show, in the order in which it reads it: the note comes last.
export function told(registry, { outgoing, incoming, note, at, lapsed }) {
  const run = tryOr(() => ownRun(registry, { session: incoming }), null);
  // For a run, what every session before was told; for the role, whose list would never end, the last one only.
  const from = run ? registry.all(LINE, outgoing).map(({ it }) => it).reverse() : [outgoing];
  // A choice allows no act, but the yes to deliver, which the new holder has to know of. The go of a need belongs to the role,
  // whoever asked it, and may still be used.
  const decided = registry.all(`SELECT * FROM gate WHERE state = 'decided'
    AND (session IN (SELECT value FROM json_each(?)) AND type = 'arbitration' AND (decision IS NULL OR decision = 'deliver')
      OR ? AND type = 'go' AND plan IS NULL AND decision = 'go' AND executed = 0) ORDER BY decided_at, id`,
  JSON.stringify(from), Number(!run));
  const marked = (gate) => `${described(registry, gate)}${gate.decided_at > at ? '\n  given after the note' : ''}`;
  // Not one about a former orchestrator, which another session asked: `formers` says what to do of each that is still open.
  const again = JSON.parse(lapsed).map((id) => registry.get('SELECT * FROM gate WHERE id = ?', id))
    .filter(({ id, type, session, target }) => (type !== 'closure' || [session, 'S0'].includes(target))
      && !registry.get(later(), incoming, id));
  // A choice that the human has answered in words is talked about, not asked again.
  const talked = again.filter((gate) => isChoice(gate) && gate.note !== null);
  const asked = again.filter((gate) => !talked.includes(gate));
  const listed = (heading, gates) => gates.length && [heading, ...gates.map((gate) => question(registry, gate))].join('\n');
  const who = wrote(registry, sessionOf(registry, outgoing), at);
  const written = `written at ${new Date(at).toISOString()}, ${Math.round((Date.now() - at) / 60_000)} minutes ago`;
  const when = run ? 'at once if the work cannot go on without it' : 'if it still matters, once the human writes in this window';
  const trial = openTrial(registry, incoming);
  return [
    run && work(registry, run),
    trial && `a trial is open: commit ${trial.head.slice(0, 12)}, ${trial.tried_at === null ? 'not tried yet' : 'tried'}\
${trial.later_at === null ? '' : ', put off'}. The message \
that the human has gives the address of ${outgoing}: show it again under yours, with jorch trial --file <json>, and say it. It holds:
${quoted(trial.what)}`,
    [`decided by the human in ${from.join(', ')}, beside the state above:`,
      ...(decided.length ? decided.map(marked) : ['nothing']), 'every gate, those of the earlier holders included: jorch gate list'].join('\n'),
    listed(`lapsed at the transfer, to be asked again ${when}:`, asked),
    listed('answered by the human in their own words, then lapsed at the transfer: go on with the talk, and do not ask them \
again, unless its yes opens an act (a commit to deliver, a merge on a forge):', talked),
    `files of ${outgoing}: ${join(registry.dir, 'out', outgoing)}`,
    who !== 'machine-only' && `the human ${who === 'human' ? 'wrote' : 'may have written'} in ${outgoing} after its note`,
    ...doubts(registry, note),
    `note of ${outgoing}, ${written}:\n${quoted(note)}`,
  ].filter(Boolean).join('\n\n');
}
