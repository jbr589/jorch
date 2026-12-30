// Taking back: a go or a yes that is withdrawn, and a gate that lapses.
import { correctionIn, dayKey, isCorrection, isUsage } from './ceiling.mjs';
import { refuse } from './config.mjs';
import { dayIn, lastAhead, liveRun, unanswered } from './gates.mjs';
import { endsQuestion } from './gates-texts.mjs';
import { askGo, findPlan, plansNamed } from './plan.mjs';
import { notify } from './registry.mjs';
import { refOf } from './repo.mjs';

// A question that nobody has answered is void once its day is over.
export const voided = (tx, now) => unanswered(tx, (gate) => (isUsage(gate) || isCorrection(gate)) && dayIn(gate) < dayKey(now))
  .map((gate) => (own) => lapse(own, gate, `its day, ${dayIn(gate)}, is over`));

// A go answered and not judged yet, or announced, must not give afterwards what is taken back now: its gate lapses, for those
// answered or announced up to `until`, the time of what takes it back. Returns how many there were.
function drop(tx, column, value, why, until = Number.MAX_SAFE_INTEGER) {
  const sql = `SELECT * FROM gate WHERE type = 'go' AND state = 'asked'
    AND (tool_use IS NOT NULL AND decided_at <= ?1 OR asks = 0 AND asked_at <= ?1) AND ${column} = ?2`;
  return tx.all(sql, until, value).map((gate) => lapse(tx, gate, why)).length;
}

// What `gate` asks for undoes a go. One given after it and not judged yet has to be read first: it may forbid it.
export function checkNewerGo(tx, plan, { decided_at: at }) {
  const sql = "SELECT id FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL AND plan = ? AND decided_at > ?";
  const newer = tx.get(sql, plan.id, at);
  if (newer) refuse('answered', `G${newer.id} is a go given since, and not judged yet: try later`);
}

// The go of a need, or a yes to a closure, that is taken back: the answer stays in the log and allows nothing more.
export function takeBack(tx, id) {
  tx.run('UPDATE gate SET decision = NULL WHERE id = ?', id);
  tx.run("UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object = ?", `G${id}`);
}

// Withdraws the go of a plan, if there is one. The attempt number stays: the session may still report, and be closed.
export function withdrawGo(tx, plan, why = `the human has withdrawn the go of plan ${refOf(tx, plan)}`, until) {
  const { id, repo, name, state } = plan;
  const dropped = drop(tx, 'plan', id, why, until);
  if (!['queued', 'running'].includes(state)) return dropped > 0;
  tx.run("UPDATE plan SET state = 'no go' WHERE id = ?", id);
  tx.run("UPDATE gate SET state = 'lapsed' WHERE type = 'acceptance' AND state = 'asked' AND plan = ?", id);
  const answers = "SELECT 'G' || id FROM gate WHERE type = 'acceptance' AND plan = ?"; // a yes ends with the go
  tx.run(`UPDATE notice SET handled = 1 WHERE kind = 'gate-decided' AND object IN (${answers})`, id);
  const wait = `nothing starts before a new go (${askGo(tx, plan)}); only the human abandons its live run`;
  const [run, object] = [liveRun(tx, id), `${name} in ${repo}`]; // two repositories may have a plan of this name
  // Landed or not: the call that was to say it may have been killed.
  const merged = "SELECT max(id), \"merge\" AS it FROM integration WHERE run = ? AND state IN ('prepared', 'integrated')";
  const { it: merge } = tx.get(merged, run?.id ?? null);
  notify(tx, 'S0', 'go-withdrawn', object, merge ? `${why}. Its merge ${merge} stays on the trunk if it is there` : why, wait);
  const stop = 'start and integrate nothing more; commit what you have, and report blocked if you have not reported';
  if (run) notify(tx, run.session, 'go-withdrawn', object, why, stop);
  return true;
}

export function lapse(tx, gate, reason) {
  const id = `G${gate.id}`;
  tx.run("UPDATE gate SET state = 'lapsed' WHERE id = ?", gate.id);
  const [usage, correction] = [isUsage(gate), isCorrection(gate)]; // questions of the role, not of the session that asked them
  const [to, what] = [gate.type === 'go' || usage || correction ? 'S0' : gate.session, `${id} (${gate.type}) has lapsed: ${reason}`];
  const same = gate.type === 'instruction' ? 'jorch instruct' : 'jorch gate ask';
  let next = `if the question still stands, ask it again with ${same}`;
  if (usage) next = 'look at the queue again (jorch status), and ask only if a plan is still held: jorch gate ask usage';
  if (correction) {
    const { day, to: share } = correctionIn(gate.target);
    next = day < dayKey(Date.now()) ? 'that day is over: ask again only if the human speaks of another day'
      : `if the human still wants it, ask again: jorch gate ask usage --day ${day} --to ${share}`;
  }
  notify(tx, to, 'gate-lapsed', id, what, next);
}

// Takes back the go of a plan, and with it what the human wrote before for any plan of this name that has none, asked about or not.
// The registry comes first: a search of the trunks that fails holds nothing back. Returns the refusal, if any.
function withdrawPlan(tx, event, name) {
  const plan = findPlan(tx, name, () => findPlan(tx, name, (unknown) => ({ unknown }), 'COLLATE NOCASE')); // or in other capitals
  let [found, lost] = [[], ''];
  const row = ({ path, id }) => tx.get('SELECT * FROM plan WHERE repo = ? AND name = ?', path, id) ?? { repo: path, name: id };
  try {
    found = plansNamed(tx, plan.path && name.endsWith(plan.path) ? refOf(tx, plan) : name).map(row);
  } catch (error) {
    lost = `: ${error.message}`;
  }
  const withdrawn = plan.id && withdrawGo(tx, plan);
  const free = [plan, ...found.filter((one) => one.repo !== plan.repo || one.name !== plan.name)]
    .filter((one) => one.name && (one.state ?? 'no go') === 'no go');
  for (const one of free) {
    const what = `the human has withdrawn the go of plan ${refOf(tx, one)}, not given yet`;
    drop(tx, 'plan', one.id ?? null, what);
    notify(tx, 'S0', 'go-withdrawn', `${one.name} in ${one.repo}`, what, 'give it no go on what they wrote before');
  }
  if (withdrawn) return void (event.object = refOf(tx, plan));
  if (lost || !free.length) lost = `. ${free.length ? 'No other plan of this name was looked for' : 'Nothing is recorded'}${lost}`;
  if (!plan.id) return { refused: ['unknown-plan', `no go was ever asked for ${name}${plan.unknown}${lost}`] };
  return { refused: ['no-go', `plan ${refOf(tx, plan)} has no go: it is ${plan.state}${lost}`] };
}

// Refuses the number of a question that this command never withdraws, and says what ends it.
function checkWithdrawable(registry, name) {
  const gate = registry.get('SELECT * FROM gate WHERE id = ?', Number(name.slice(1)));
  if (!gate || gate.type === 'go' && gate.plan === null || gate.type === 'closure' && gate.target === 'S0') return;
  refuse('not-withdrawable', `${name} is not withdrawn by its number: ${endsQuestion(registry, gate)}`);
}

// The act of the human outside any gate: takes back the go of a plan, by its name, or by the number of its gate the go of a need
// or the yes given ahead to close, whose question may still be open. `as`, `plan` or `gate`: which of the two, for a plan
// that is named like the number of a gate.
export function withdraw(registry, actor, name, as) {
  const isGate = /^G[1-9]\d*$/.test(name) && as !== 'plan';
  const sharesName = (tx) => !as && tx.get('SELECT 1 FROM plan WHERE ?1 IN (name, path)', name);
  // Before the transaction, which refuses a session as if the human could do it.
  if (isGate && !sharesName(registry)) checkWithdrawable(registry, name);
  const done = registry.write(actor, 'withdraw', (tx, event) => {
    if (isGate && sharesName(tx)) {
      const act = `jorch gate withdraw ${name}`;
      refuse('ambiguous-name', `${name} is a plan too: ${act} --plan for the go of that plan, ${act} --gate for the question`);
    }
    if (!isGate) return withdrawPlan(tx, event, name);
    const sql = "SELECT * FROM gate WHERE id = ? AND (type = 'go' AND plan IS NULL OR type = 'closure' AND target = 'S0')";
    const gate = tx.get(sql, Number(name.slice(1))) ?? refuse('unknown-gate', `${name} is not the go of a need: jorch gate list`);
    const { id: last } = gate.type === 'closure' ? lastAhead(tx) : gate;
    if (last !== gate.id) refuse('no-go', `${name} allows nothing: G${last} was asked since`); // it may be in force
    const why = 'the human has withdrawn it';
    if (gate.type === 'closure' && gate.state === 'asked') lapse(tx, gate, why);
    else if (!drop(tx, 'id', gate.id, why) && !gate.decision) refuse('no-go', `${name} allows nothing`);
    takeBack(tx, gate.id);
    // Nothing else keeps the time of it, and a message typed before must not give the yes ahead again.
    if (gate.type === 'closure' && gate.state !== 'asked') {
      notify(tx, 'S0', 'gate-lapsed', name, `${name} (closure) is withdrawn`, 'nothing to do', null, 1);
    }
    event.object = name;
    // Once its session is reserved, a start that goes on is not stopped.
    const open = "SELECT address FROM session WHERE need = ? AND state <> 'closed'";
    const started = gate.executed ? tx.all(open, gate.target) : [];
    const running = started.map(({ address }) => `. ${address} runs on it and is not stopped: jorch abandon ${address}`);
    return `${name} is withdrawn${running.join('')}`;
  });
  if (done?.refused) refuse(...done.refused); // once what it records is written
  return done;
}
