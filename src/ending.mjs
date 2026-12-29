// How a session ends, and a handover that is given up: what they leave is told, taken back or removed.
import { loadAdapters } from './config.mjs';
import { heard } from './decide.mjs';
import { pendingArbitration } from './gates.mjs';
import { withdrawGo } from './gates-withdraw.mjs';
import { isAlive, seen, takeRights } from './hold.mjs';
import { observedState } from './observed.mjs';
import { TOOL, notify } from './registry.mjs';
import { refOf } from './repo.mjs';
import { voidRequests } from './request.mjs';
import { removeTmps } from './temporary.mjs';

const { stop } = await loadAdapters();

export const sessionOf = (tx, address) => tx.get('SELECT * FROM session WHERE address = ?', address);

// Marks as archived the conversations that jorch began for a closed session, then removes its temporary folder. Called once the
// closure is recorded and its processes are stopped, outside of any transaction; it never throws, since the closure stands.
export async function archiveClosed(registry, address) {
  try {
    const { archive } = await loadAdapters();
    const closed = () => sessionOf(registry, address).state === 'closed';
    const [paths, sent] = closed() ? heard(registry, address) : [[]];
    for (const path of paths) archive(path, sent, closed);
  } catch (error) {
    console.error(`warning: ${address} is closed, but its conversation is not marked as archived: ${error.message}`);
  }
  await removeTmps(registry, address);
}

// The last transaction of a release and of an abandon, once the groups are gone. `attempt` is what `takeRights` returned to the
// caller. False, with nothing changed: somebody else has taken the session since. The go stays as the human has set it meanwhile.
export function endSession(tx, address, attempt) {
  const session = sessionOf(tx, address);
  if (session.attempt !== attempt || session.state === 'closed') return false;
  // A live run only, asked before the closure ends it: the plan of an ended one may be carried by another session.
  const live = "SELECT plan.* FROM plan JOIN run ON plan.id = plan WHERE session = ? AND live = 1 AND state = 'running'";
  const plan = tx.get(live, address);
  voidRequests(tx, address); // before the closure closes what was sent to it
  tx.run("UPDATE session SET state = 'closed' WHERE address = ?", address);
  // What T said of the open session is over, and what was left to do on its gates too, but for a go, which belongs to the role. A
  // closure goes with its target, whoever asked it, and one about several with the last of them. The other gates of a relieved
  // session are the role's too, maybe not read yet.
  const over = `'interrupted', 'failed-start', 'report', 'turn-failed', 'late', 'silent', 'deaf', 'integration-blocked',
    'handover-failed'`;
  const last = (nth) => `instr(' ' || target || ' ', ' ' || ?${nth} || ' ') AND NOT EXISTS (SELECT 1 FROM session AS other
    WHERE other.state <> 'closed' AND instr(' ' || target || ' ', ' ' || other.address || ' '))`;
  tx.run(`UPDATE gate SET state = 'lapsed' WHERE type = 'closure' AND state = 'asked' AND ${last(1)}`, address);
  const gates = `kind = 'gate-decided' AND object IN (SELECT 'G' || id FROM gate WHERE type <> 'go'
    AND iif(type = 'closure', ${last(3)}, iif(?2, NULL, session) = ?3))`;
  const relieved = Number(session.state === 'relieved');
  tx.run(`UPDATE notice SET handled = 1 WHERE kind IN (${over}) AND object = ?1 OR ${gates}`, address, relieved, address);
  if (!plan) return true;
  if (plan.attempts < plan.ceiling) tx.run("UPDATE plan SET state = 'queued' WHERE id = ?", plan.id);
  else withdrawGo(tx, plan, `plan ${refOf(tx, plan)} has used its ${plan.ceiling} attempts`, 0); // no act of the human
  return true;
}

// Why a run stays with its session, or null: [code, reason, what is left to do]. What the human has decided of a run that failed
// twice is carried out on the session that asked. Without its go, a session that lives commits and reports; for a dead one, the
// next one does.
export function kept(tx, address) {
  const { answer: said } = pendingArbitration(tx, address) ?? {};
  if (said) return ['already-decided', `the human has decided "${said}": JORCH carries it out on ${address}`, 'report blocked'];
  const sql = `SELECT plan.name, plan.repo, plan.state, process FROM plan JOIN run ON plan.id = plan JOIN session ON address = session
    WHERE address = ? AND live = 1 AND plan.state <> 'running'`;
  const plan = tx.get(sql, address);
  if (!plan || !isAlive(plan.process)) return null;
  const ref = refOf(tx, plan);
  if (plan.state === 'done') return ['plan-done', `plan ${ref} is done`, 'only the report is left: correct it, then jorch report'];
  return ['no-go', `plan ${ref} has no go any more`, 'commit, and report blocked'];
}

// Why an open handover cannot be made any more, or null. That the outgoing session is dead is no reason: it is at rest. Once its
// stop has begun, a go withdrawn is told to the next one; a decision on its two failures would be lost there.
export function lost(tx, { outgoing, outgoing_attempt: attempt, incoming, deadline, stopping }) {
  const [former, next] = [sessionOf(tx, outgoing), sessionOf(tx, incoming)];
  const gone = next.state === 'closed' || ['interrupted', 'failed-start'].includes(observedState(tx, next));
  if (gone) return `${incoming} has not started, or no longer runs`;
  if (former.state !== 'active' || former.attempt !== attempt) return `${outgoing} has been resumed, replaced or ended meanwhile`;
  const [code, why] = kept(tx, outgoing) ?? [];
  if (code && !(stopping && code === 'no-go')) return why;
  return Date.now() >= deadline ? `${incoming} has not taken over in time` : null;
}

// Unless another call has just given it up or made the transfer. The outgoing session keeps the job, and is told.
function giveUp(tx, id) {
  const row = tx.get("SELECT * FROM handover WHERE id = ? AND state = 'open'", id);
  const reason = row && lost(tx, row);
  if (!reason) return;
  const { outgoing, incoming } = row;
  takeRights(tx, incoming);
  tx.run("UPDATE handover SET state = 'given-up', reason = ? WHERE id = ?", reason, id);
  tx.run("UPDATE lease SET state = 'active' WHERE session = ? AND state = 'handing-over'", outgoing);
  const { state, alive, turn, background } = seen(sessionOf(tx, outgoing));
  if (state !== 'active') return; // over, or it has reported: it has no job to go on with
  const at = ['over', 'running'][turn] ?? 'unknown';
  const runs = alive ? `turn ${at}, background ${background ?? 'unknown'}` : 'nothing, it is gone';
  const what = `${incoming} does not relieve ${outgoing}, which keeps its job: ${reason}. What runs in ${outgoing}: ${runs}`;
  const tell = (to, text, next) => notify(tx, to, 'handover-failed', outgoing, text, next);
  const [, , then = 'go on with the job. To be relieved all the same: jorch handover again'] = kept(tx, outgoing) ?? [];
  tell(outgoing, what, then);
  // A session that is relieved hands over no more: those that it gave up follow each other.
  const { times } = tx.get("SELECT count(*) AS times FROM handover WHERE outgoing = ? AND state = 'given-up'", outgoing);
  if (times > 1) tell('H', `${what}. Given up ${times} times in a row`, `jorch show ${outgoing}`);
}

// Ends each handover that can no longer be made: gives it up, then stops the incoming session, then closes it. Killed at any
// point, by its own stop when that session calls, the next call goes on from there. Returns what could not be ended, and why.
export async function settle(registry) {
  const open = registry.all("SELECT * FROM handover WHERE state = 'open'");
  for (const { id, outgoing } of open.filter((row) => lost(registry, row))) {
    registry.write(TOOL, 'give-up', (tx, event) => { event.object = outgoing; giveUp(tx, id); });
  }
  const problems = [];
  const left = `SELECT address, attempt FROM handover JOIN session ON address = incoming
    WHERE handover.state = 'given-up' AND session.state <> 'closed'`;
  for (const { address, attempt } of registry.all(left)) {
    try {
      await stop(registry, { address, attempt });
      registry.write(TOOL, 'given-up', (tx, event) => endSession(tx, (event.object = address), attempt));
      await archiveClosed(registry, address);
    } catch (error) {
      problems.push(`${address}, which relieves nobody any more, cannot be ended: ${error.message}`);
    }
  }
  return problems;
}
