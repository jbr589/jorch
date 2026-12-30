// The report of a session: checked against the registry before anybody reads it, then accepted or sent back by the orchestrator.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { refuse, tryOr } from './config.mjs';
import { endQuestions, isChoice } from './decide.mjs';
import { covered, holdBack, leftToAsk, nextAct, tellClosure, wrote } from './finished.mjs';
import { changedFiles, headOf, inFlight, touchedFiles } from './git.mjs';
import { planAt, readPlan } from './plan.mjs';
import { LINE, checkOrchestrator, notify, ownWork } from './registry.mjs';
import { refOf, split } from './repo.mjs';
import { openQuestions, pendingFor } from './request.mjs';
import { serious } from './review.mjs';
import { strays } from './scan.mjs';
import { screened } from './secrets.mjs';
import { lastQuestion, tryCommand } from './trials.mjs';

const LABELS = ['Verdict', 'Integration', 'SHA', 'Open points', 'Detail', 'Frictions', 'Review', 'Tests'];
export const isNone = (text) => /^(none|n\/a)\.?$/i.test(text);
const bad = (reason) => refuse('bad-report', reason);

// `Label: text`, up to the next label. What is under no label would reach nobody.
function sections(text, labels) {
  const [before, ...parts] = text.split(new RegExp(`^(?:- )?(${labels.join('|')}):`, 'm'));
  const found = {};
  for (let i = 0; i < parts.length; i += 2) found[parts[i]] = parts[i + 1].trim();
  const missing = labels.filter((label) => !found[label]).join(', ') || 'none';
  const wrong = missing !== 'none' || before.trim() || parts.length > 2 * labels.length;
  if (wrong) bad(`write each once, nothing before, n/a where a done needs no proof: ${labels.join(', ')}. Missing: ${missing}`);
  return found;
}

const said = (facts) => Object.entries(facts).filter(([, text]) => !isNone(text)).map(([name, text]) => `${name}: ${text}`);
// What a session declares itself, as lines. Shown when it reports and again at its closure, it holds nothing back.
export const declared = (row, { Deviations: deviations = 'none', 'Open points': open = 'none' } = JSON.parse(row.fields)) =>
  said({ deviations, 'open points': open });

// The one that counts: undefined when there is none, or once it is sent back.
export const currentReport = (tx, address) => tx.get('SELECT * FROM report WHERE session = ? AND stale = 0', address);

// What jorch says by itself of a merge that nobody has tried, chosen by the human: no anomaly.
function untriedLines(tx, session) {
  const sql = `SELECT trial.head, run.plan, run.revision FROM trial JOIN run ON run.session = trial.session AND run.plan = trial.plan
    WHERE trial.session = ? AND trial.state = 'open' AND trial.merge IS NOT NULL AND tried_at IS NULL`;
  return tx.all(sql, session).map((row) => {
    const last = lastQuestion(tx, row, row.head);
    const how = last?.decision === 'merge-untried' ? `on "try it later" (G${last.id})` : 'its trial comes after the merge';
    return `trial: nobody has tried commit ${row.head.slice(0, 12)}, merged, ${how}: ${tryCommand(session)}`;
  });
}

// Whether a talk that is done leaves this question about a merge behind: the human has answered it in words, or its commit is no more
// the head. Nobody would ask it again, and it would hold the closure back for ever. Not one about the head that nobody has answered,
// since the human has not decided, nor where git cannot tell the head.
function leftBehind({ type, subject, note }, worktree) {
  if (type !== 'acceptance') return false;
  const [commit] = subject.split('\n');
  return note !== null || tryOr(() => headOf(worktree), commit) !== commit;
}

// Returns the row of the report. The same one filed again changes nothing, unless it is the done of a talk or a framing and the
// human, or nobody can tell who, has written since: it is a new one, about which they are asked.
export function report(registry, actor, file) {
  const { session, type, worktree, ...run } = ownWork(registry, actor); // `type`: of a session without a live run only
  const misplaced = !existsSync(file) || realpathSync(file).startsWith(`${worktree.path}/`);
  if (misplaced) bad(`${file} must be a file of the folder JORCH_OUT`);
  const text = screened(readFileSync(file, 'utf8'), file).trim();
  const { Detail: detail, ...fields } = sections(text, type === 'framing' ? [...LABELS, 'Plan'] : LABELS);
  const { Verdict: verdict, 'Open points': open, Review, Tests } = fields;
  const done = verdict === 'done';
  if (!['done', 'blocked', 'question'].includes(verdict)) bad('Verdict is done, blocked or question');
  if (!done && isNone(open)) bad(`Open points must say why it is ${verdict}, and what is expected next`);
  const { dod, scope } = type ? {} : planAt(run.repo, run.revision);
  const proven = done && !type; // the done of a run, with the evidence of its plan
  const { Deviations, ...items } = proven ? sections(detail, [...dod.map(({ id }) => id), 'Deviations']) : {};
  if (proven) fields.Deviations = Deviations; // as it was read here, for `declared`
  const evidence = proven ? { ...items, Review, Tests } : {};
  for (const [id, it] of Object.entries(evidence)) if (isNone(it)) bad(`give the evidence of ${id}`);
  const head = proven && headOf(worktree);
  const { files, commits } = done && (!type || type === 'framing') ? inFlight(run.repo, worktree, run.trunk, false) : {};
  // A talk or a framing that is finished, which can then be closed. A run that was reopened is neither: its `type` is `run`.
  const finished = done && ['talk', 'framing'].includes(type);

  return registry.write(actor, 'report', (tx, event) => {
    // The human has answered these in words, and nothing is left to talk about. Before the plan is done, which would lapse those
    // about it without the time of their end.
    if (done) endQuestions(tx, session, (gate) => isChoice(gate) && gate.note !== null);
    if (done && type === 'talk') endQuestions(tx, session, (gate) => leftBehind(gate, worktree));
    // Of the session, whatever the attempt: an earlier one may have merged before a crash.
    const merges = tx.all("SELECT * FROM integration WHERE session = ? AND state = 'integrated' ORDER BY id", session);
    const changed = merges.flatMap(({ expected, merge }) => changedFiles(run.repo, expected, merge));
    if (done && type === 'framing') {
      const { repo: named, name: file } = split(tx, fields.Plan);
      const full = (name) => refOf(tx, { repo: run.repo, name });
      if (named && named.path !== run.repo) refuse('plan-not-landed', `${fields.Plan} is not of the repository of ${session}`);
      const { path } = readPlan(run.repo, run.trunk, file, full);
      if (commits.length) refuse('not-integrated', `${commits.join(', ')} not landed: jorch integrate`);
      if (!changed.includes(path)) refuse('plan-not-landed', `nothing that ${session} has landed touches ${full(path)}`);
    }
    if (proven) {
      const states = 'SELECT plan.state AS plan, task.state AS task FROM plan, task WHERE plan.id = ? AND run = ?';
      const { plan, task } = tx.get(states, run.plan, run.id);
      if (!['running', 'done'].includes(plan)) refuse('no-go', `the plan is "${plan}" and cannot become done: report blocked`);
      if (task !== 'done') refuse('task-not-done', `the task is "${task}"`);
      if (files.length) refuse('dirty-worktree', `files not committed: ${files.join(', ')}`);
      const last = merges.at(-1);
      const drop = last ? `, or git reset --hard ${last.head} to drop what came after` : '';
      if (last?.head !== head) refuse('not-integrated', `${commits.join(', ') || head}: jorch integrate${drop}`);
      // The same proof as its closure: `git revert` keeps these commits, and is not seen.
      const back = `${run.trunk} was moved back and no longer holds the merge ${last.merge}`;
      if (commits.length) refuse('not-integrated', `${back}: report blocked, and the human puts it back or abandons the run`);
      const range = `${last.expected}..${last.merge}`;
      if (!fields.Integration.includes(range) || !fields.SHA.includes(head)) bad(`Integration must give ${range}, and SHA ${head}`);
      tx.run("UPDATE plan SET state = 'done' WHERE id = ?", run.plan);
    }
    const former = currentReport(tx, session);
    const same = former?.fields === JSON.stringify(fields) && former.detail === detail;
    const row = () => tx.get('SELECT * FROM session WHERE address = ?', session);
    if (same && !(finished && wrote(tx, row(), former.at) !== 'machine-only')) return former;
    const held = done ? [...pendingFor(tx, session), ...openQuestions(tx, session)] : [];
    if (held.length) refuse('pending', `before a done report: ${held.join('; ')}`);
    // Those of each commit too: what a later one takes out again leaves with the merge all the same.
    const touched = [...changed, ...merges.flatMap(({ expected, merge }) => touchedFiles(run.repo, expected, merge))];
    // A merge made on a yes to deliver names it, and what it let through.
    // A merge of a talk that changed no code needed no review: its evidence says null.
    const needed = merges.filter((row) => JSON.parse(row.evidence)?.review !== null);
    const reviews = needed.map((row) => {
      const { verdict = 'not recorded', gate, ...counts } = JSON.parse(row.evidence)?.review ?? {};
      return { ...counts, gate, line: gate ? `${verdict} (delivered on ${gate} with ${serious(counts)})` : verdict };
    }).filter(({ line }) => !/^Verdict: no finding, commit \w+$/.test(line));
    // Without the counts of each grade, as in the evidence of an older version, any finding has to be read.
    const light = ({ gate, critical, major, minor }) => !gate && critical === 0 && major === 0 && Number.isInteger(minor);
    const lines = (kept) => reviews.filter(kept).map(({ line }) => line).join('; ') || 'none';
    const review = lines((one) => !light(one));
    const slight = { 'minor findings': lines((one) => light(one) && one.minor) }; // shown, and no cause
    const undone = [...new Set(merges.flatMap((row) => JSON.parse(row.evidence)?.undone ?? []))].join(', ') || 'none';
    // What this session owes its rights to, or has asked, it or one that it has relieved: an answer counted without proof of who
    // gave it is read with the report.
    const doubted = `SELECT object FROM notice JOIN gate ON object = 'G' || gate.id WHERE kind = 'gate-unproven'
      AND (session IN (${LINE}) OR gate.id = (SELECT gate FROM session WHERE address = ?1)
      OR gate.id = (SELECT id FROM gate WHERE type = 'go' AND state = 'decided' -- the last go of its plan, not the former ones
        AND plan = (SELECT plan FROM run WHERE session = ?1 AND live = 1) ORDER BY decided_at DESC, id DESC))`;
    const unproven = tx.all(doubted, session).map(({ object }) => object).join(', ') || 'none';
    const seen = strays(touched, type ? undefined : scope);
    const found = { review, ...seen, 'work of others taken out': undone, 'answers without proof': unproven };
    const anomalies = said({ verdict: done ? 'none' : verdict, ...found });
    const precheck = anomalies.length ? 'ANOMALY' : 'OK'; // the tool acknowledges what is OK
    tx.run('UPDATE report SET stale = 1 WHERE session = ?', session);
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'report' AND object = ?", session); // only the new one is to be read
    // The human agrees to close on what they have read: neither a former answer nor a question still open counts now.
    const over = "executed = (state = 'decided'), state = iif(state = 'asked', 'lapsed', state)";
    tx.run(`UPDATE gate SET ${over} WHERE type = 'closure' AND session = ?`, session);
    // Nor has a finished talk or framing anything left to ask: it is not woken for what was told before.
    if (finished) tx.run("UPDATE notice SET handled = 1 WHERE kind = 'closure-needed' AND object = ?", session);
    const { version } = tx.get('SELECT count(*) + 1 AS version FROM report WHERE session = ?', session);
    const texts = [verdict, JSON.stringify(fields), detail, precheck, JSON.stringify(anomalies)];
    const columns = 'session, version, verdict, fields, detail, precheck, anomalies, acknowledged';
    const sql = `INSERT INTO report (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    tx.run(sql, session, version, ...texts, Number(!anomalies.length));
    tx.run("UPDATE session SET state = 'reported' WHERE address = ?", session);
    Object.assign(event, { object: session, detail: { version, verdict, precheck } });
    const title = `${session} reports ${verdict} (report ${version}, ${precheck})`;
    const cover = covered(tx, session, { inside: true });
    const covers = cover && !cover.why;
    const act = nextAct(tx, session, { inside: true });
    // Without an act, only a report that is not done leaves it out.
    const left = !act && cover?.why ? `. G${cover.id}, the yes given ahead, leaves it out: ${cover.why[1]}` : '';
    const ask = `jorch gate ask closure --all --announce, then say it, whatever runs`;
    const after = act?.text ?? (finished ? ask : undefined);
    const then = after ? `. Once acknowledged: ${after}` : left;
    const read = `read it, then jorch ack ${session}, or jorch ack ${session} --send-back <reason or answer>${then}\n\n${text}`;
    const told = `nothing: the session asks the human for its closure`;
    const ok = after ?? (type ? `${told}${left}` : `jorch close ${session}`);
    const filed = currentReport(tx, session);
    const shown = [title, ...anomalies, ...said(slight), ...declared(filed), ...untriedLines(tx, session)];
    notify(tx, 'S0', 'report', session, shown.join('\n'), anomalies.length ? read : ok);
    if (act?.held !== undefined) holdBack(tx, session, act.held);
    const asks = leftToAsk(tx, session);
    if (asks) tellClosure(tx, session, asks);
    // Nor is a session that the yes covers woken for what was told before.
    if (covers) tx.run("UPDATE notice SET handled = 1 WHERE kind = 'closure-needed' AND object = ?", session);
    return filed;
  });
}

// The last line of an acknowledgement. `live`: a done report of a run with a plan, which closes on criteria; else only a yes closes it.
function afterAck(tx, address, live) {
  const asks = leftToAsk(tx, address);
  if (asks) tellClosure(tx, address, asks);
  const act = nextAct(tx, address, { inside: true });
  if (act?.held !== undefined) holdBack(tx, address, act.held);
  if (act) return `Next: ${act.text}`;
  const cover = covered(tx, address, { inside: true });
  const moves = 'Only a send-back, or the human, moves the session on';
  if (cover?.why) return `${moves}. G${cover.id}, the yes given ahead, leaves it out: ${cover.why[1]}`;
  return live ? `Next: jorch close ${address}` : moves;
}

// By the orchestrator, or the human. With a reason, the report goes back to its session. Returns what to print.
export function ack(registry, actor, address, reason) {
  return registry.write(actor, 'ack', (tx, event) => {
    Object.assign(event, { object: address, detail: { reason } });
    checkOrchestrator(tx, actor);
    const sql = `SELECT report.*, type, plan.state AS plan FROM report JOIN session ON address = report.session
      LEFT JOIN run ON run.session = address AND live = 1 LEFT JOIN plan ON plan.id = run.plan
      WHERE address = ? AND stale = 0 AND session.state <> 'closed'`;
    const { id, version, verdict, anomalies, type, plan } =
      tx.get(sql, address) ?? refuse('no-report', `${address} has no current report: not filed, sent back, or closed`);
    if (!reason) {
      tx.run('UPDATE report SET acknowledged = 1 WHERE id = ?', id);
      const next = afterAck(tx, address, verdict === 'done' && type === 'run' && plan);
      return [`report ${version} of ${address} is acknowledged: ${verdict}`, ...JSON.parse(anomalies), next].join('\n');
    }
    tx.run('UPDATE report SET stale = 1 WHERE id = ?', id);
    const over = 'the plan is done, so correct the report only (a change of code is a new plan)';
    const next = `${plan === 'done' ? over : 'go on with the work'}, then jorch report <file>`;
    notify(tx, address, 'sent-back', address, `the orchestrator sends back report ${version}: ${reason}`, next);
    // After the notice, whose delay starts now even if the end of the last turn was lost.
    tx.run("UPDATE session SET state = 'active', turn_at = ? WHERE address = ?", Date.now(), address);
    return `report ${version} is sent back. ${address} is told: ${next}`;
  });
}
