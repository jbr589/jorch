// The slots of the live runs, the queue of the plans that have their go, and why one of them cannot start. All of it is read in
// what is there: no list is kept.
import { join, matchesGlob } from 'node:path';
import { ceilingOf } from './ceiling.mjs';
import { HOLDS_LEASE, Refusal, refuse, settingsOf, tryOr } from './config.mjs';
import { list } from './git.mjs';
import { holding, said } from './guard.mjs';
import { holds, seen as looked } from './hold.mjs';
import { askGo, levelOf, planAt, revisionOf } from './plan.mjs';
import { modelOf } from './policy.mjs';
import { notify } from './registry.mjs';
import { checkReady, liveRuns, refOf } from './repo.mjs';
import { putOffTrial } from './trials.mjs';

// How many runs may live at once, by the setting of the human in the state folder `dir`.
export function slotsOf(dir) {
  const { slots = 3 } = settingsOf(dir);
  if (Number.isInteger(slots) && slots > 0) return slots;
  return refuse('bad-config', `slots in ${join(dir, 'config.json')} must be a whole number above 0, not ${JSON.stringify(slots)}`);
}

// The order is the one of the last go of each plan.
export const queued = (tx) =>
  tx.all(`SELECT plan.*, trunk FROM plan JOIN repo ON repo.path = plan.repo
    LEFT JOIN gate ON gate.plan = plan.id AND type = 'go' AND decision = 'go' WHERE plan.state = 'queued'
    GROUP BY plan.id ORDER BY max(decided_at), plan.id`);

// Whether nothing works in the run of a session while its trial is put off: its harness is gone, or its turn is over with nothing
// left in the background.
function rests(tx, { session }) {
  const row = looked(tx.get('SELECT * FROM session WHERE address = ?', session));
  const gone = row.holder ? !holds(row) : !row.alive;
  const idle = gone || row.turn === 0 && !JSON.parse(row.background ?? '[]').length;
  return idle && Boolean(putOffTrial(tx, session));
}
// The live runs that hold a slot. There may be more of them than slots, once one that rested works again.
export const slotRuns = (tx) => liveRuns(tx).filter((run) => !rests(tx, run));

export const holders = (tx, live) => live.map((run) => `${run.session} (${refOf(tx, run)})`).join(', ');

// Asked before any plan is read from git. A setting that cannot be read fills nothing: each plan then says why it waits.
export const full = (tx, dir) => tryOr(() => slotRuns(tx).length >= slotsOf(dir), false);

// What a go, given for a plan without a run or for a need, tells the orchestrator to do.
const WAIT = 'nothing to launch yet: ';
export const goNext = (name, reason, human) => {
  if (!reason) return `run jorch launch ${name}`;
  const why = reason.replace(/\s*\n\s*/g, ' ');
  return human ? `tell the human what waits for them: ${why}` : `${WAIT}${why}. jorch tells when that changes`;
};

const failure = (check) => { try { return void check(); } catch (error) { return error; } };

// The prerequisites of a plan of `repo`, by their names, that are not done.
export function missingOf(tx, repo, requires) {
  const done = "SELECT 1 FROM plan WHERE repo = ? AND name = ? AND state = 'done'";
  return requires.filter((id) => !tx.get(done, repo, id));
}

// Null, or why the plan cannot start: { code, reason }. It throws nothing: what cannot be read is one more reason to wait, for
// this plan, or for all those of its repository, and for no other; but the quota, which then holds nothing. The slot, then the
// ceiling of the day, come last: a caller who goes over them has passed everything else. `instructed` false: the launch itself,
// whose instructions `write` has judged. `seen`: for one look at several plans, what each repository already read has said, and
// under `quota` the ceiling. `declined`: the gate by which the human has said to wait.
export function waits(tx, { id: plan, repo, trunk, path, revision }, dir, instructed = true, seen = new Map(), now = Date.now()) {
  try {
    if (!seen.has(repo)) seen.set(repo, failure(() => checkReady(tx, tx.get('SELECT * FROM repo WHERE path = ?', repo))));
    if (seen.get(repo)) throw seen.get(repo);
    const named = (name) => refOf(tx, { repo, name });
    if (revisionOf(repo, trunk, path) !== revision) {
      return { code: 'revision-changed', reason: `${named(path)} is no longer on ${trunk} as authorized: it needs a new go` };
    }
    const text = planAt(repo, revision);
    modelOf(levelOf(tx, { id: plan, revision }, text));
    const missing = missingOf(tx, repo, text.requires);
    if (missing.length) return { code: 'prerequisite', reason: `not done yet: ${missing.map(named).join(', ')}` };
    const held = instructed && holding(tx, { repo, id: plan });
    if (held) return { code: 'instructed', reason: said(held) };
    const [slots, live] = [slotsOf(dir), slotRuns(tx)];
    if (live.length >= slots) {
      return { code: 'no-slot', reason: `no slot is free, ${live.length} taken of ${slots}, by ${holders(tx, live)}` };
    }
    if (!seen.has('quota')) seen.set('quota', ceilingOf(tx, dir, now));
    const { held: over, no } = seen.get('quota');
    return over ? { code: 'over-quota', reason: over, ...(no && { declined: no.id }) } : null;
  } catch (error) {
    return { code: error instanceof Refusal ? error.code : 'unreadable', reason: error.message };
  }
}

// The other live runs that may change the same files: [{ session, plan, files, more }], with five files or patterns at most. Only
// a warning, so it is silent about what it cannot read.
export const shares = (tx, { id, repo, trunk, revision }) =>
  tryOr(() => {
    const within = (scope) => (file) => scope.some((glob) => matchesGlob(file, glob));
    const mine = planAt(repo, revision).scope;
    const tracked = list(repo, ['ls-tree', '-r', '--name-only', '--full-tree', '-z', `refs/heads/${trunk}`]).filter(within(mine));
    return liveRuns(tx).filter((run) => run.repo === repo && run.plan !== id).flatMap((run) => {
      const theirs = planAt(repo, run.revision).scope;
      // A file that neither has made yet shows only in the patterns.
      const both = [...tracked.filter(within(theirs)), ...mine.filter(within(theirs)), ...theirs.filter(within(mine))];
      const files = [...new Set(both)];
      const more = Math.max(files.length - 5, 0);
      return files.length ? [{ session: run.session, plan: refOf(tx, run), files: files.slice(0, 5), more }] : [];
    });
  }, []);

// The part of a wait that only an act of the human ends: neither a slot, nor a prerequisite that is on its way. `all`: also a
// prerequisite without a go, for which the queue does not name a plan.
export function needs(tx, { repo, revision }, { code, reason, declined }, all = false) {
  // An instruction tells of its own end. After their no, the plan waits for tomorrow, and asks for nothing.
  if (['no-slot', 'instructed'].includes(code) || declined) return null;
  if (code !== 'prerequisite') return { code, reason };
  const state = 'SELECT state FROM plan WHERE repo = ? AND name = ?';
  const idle = (id) => ['abandoned', all && 'no go'].includes(tx.get(state, repo, id)?.state ?? 'no go'); // unknown: no go
  const lost = tryOr(() => planAt(repo, revision).requires.filter(idle), []);
  const what = all ? 'abandoned or without a go' : 'abandoned';
  return lost.length ? { code, reason: `${what}: ${lost.map((name) => refOf(tx, { repo, name })).join(', ')}` } : null;
}

const lineOf = (tx, plan) => `plan ${refOf(tx, plan)} (${plan.repo}) `;

// The text of `slot-free`, from [{ token, plan, line }] in the order of the queue.
function news(tx, entries) {
  const can = entries.filter(({ token }) => !token.includes(':')).map(({ plan }) => `jorch launch ${refOf(tx, plan)}`);
  const held = entries.filter(({ token }) => token.includes(':'));
  const over = ({ token }) => token.endsWith(':over-quota');
  const asks = new Set(held.filter((entry) => !over(entry)).map(({ plan }) => askGo(tx, plan)));
  const human = `tell the human what waits for them; a changed plan needs a new go: ${[...asks].join(', or ')}`;
  const usage = 'tell the human that the ceiling of the day is passed, and ask them once they write: jorch gate ask usage';
  const launch = can.length > 1 ? `${can.join(', then ')}, until no-slot` : can[0];
  const next = [launch, asks.size && human, held.some(over) && usage].filter(Boolean).join('; ');
  return [['the queue, in order:', ...entries.map(({ line }) => line)].join('\n'), next];
}

const TOLD = `\nNext: ${goNext('')}`;
const GO = `SELECT id, text FROM notice WHERE kind = 'gate-decided' AND handled = 0
  AND object IN (SELECT 'G' || id FROM gate WHERE type = 'go' AND plan = ?)`;
const STARTING = `SELECT plan.* FROM run JOIN session ON address = session JOIN plan ON plan.id = plan
  WHERE live = 1 AND session.state = 'launched'`;

// What T has to write for the gos of needs, which no queue holds: each has its own item, about what keeps the orchestrator from
// launching it. One not acknowledged yet says what is true now; a new one gives the command once nothing holds it any more. One that
// is closed says that it was launched: it is left as it is, unless a session was made of that go, whose start failed and gave it back.
export function followNeeds(tx) {
  const sql = `SELECT gate.id AS gate, repo, max(notice.id) AS id, text,
    handled AND NOT EXISTS (SELECT 1 FROM session WHERE session.gate = gate.id) AS over FROM gate JOIN notice ON kind = 'gate-decided'
    AND object = 'G' || gate.id WHERE type = 'go' AND plan IS NULL AND decision = 'go' AND executed = 0
    AND EXISTS (SELECT 1 FROM lease WHERE ${HOLDS_LEASE}) GROUP BY gate.id`;
  return tx.all(sql).flatMap(({ gate, repo, id, text, over }) => {
    const held = holding(tx, { repo });
    const [what, former = ''] = text.split('\nNext: ');
    const next = goNext(`--gate ${gate}`, held && said(held));
    const reword = 'UPDATE notice SET text = ?, handled = 1 WHERE id = ?'; // a reason to wait asks for nothing
    if (held) return over || former === next ? [] : [(own) => own.run(reword, `${what}\nNext: ${next}`, id)];
    if (!former.startsWith(WAIT)) return [];
    // Replaced, not rewritten: the acknowledgement that the former one asks for must not close this one.
    return [(own) => {
      own.run('UPDATE notice SET handled = 1 WHERE id = ?', id);
      notify(own, 'S0', 'gate-decided', `G${gate}`, what, next);
    }];
  });
}

// What T has to write for the queue: nothing when nothing has changed. The object of the last `slot-free`, open or closed, keeps
// the plans that it named and that still can start, as `<id>`, or still wait for the human, as `<id>:<code>`: what is told is a
// new plan there, or a new reason.
export function wakeUp(tx, time) {
  const last = tx.get("SELECT * FROM notice WHERE kind = 'slot-free' ORDER BY id DESC");
  const plans = queued(tx);
  if (!plans.length && !last?.object) return [];
  const taken = full(tx, tx.dir);
  const before = last?.object.split(' ').filter(Boolean) ?? [];
  const was = (id) => before.find((token) => parseInt(token) === id);
  const [writes, seen] = [[], new Map()];
  const now = plans.flatMap((plan) => {
    // While the slots are full, only the plans held for the human are read: a new go, or a repair, may have ended their wait.
    const unread = taken && !was(plan.id)?.includes(':');
    const wait = unread ? { code: 'no-slot', reason: 'no slot is free' } : waits(tx, plan, tx.dir, true, seen, time);
    // A go that says to launch names its plan, as long as it can: then it says what the plan waits for. Whatever the name that it
    // gives: a repository may have been added, or named otherwise, since.
    const open = tx.all(GO, plan.id).filter(({ text }) => text.includes(TOLD));
    if (wait) {
      const human = !taken && Boolean(needs(tx, plan, wait)); // only that stays open: it asks for an act
      for (const { id, text } of open) {
        const said = `${text.slice(0, text.indexOf(TOLD))}\nNext: ${goNext('', wait.reason, human)}`;
        writes.push((own) => own.run('UPDATE notice SET text = ?, handled = ? WHERE id = ?', said, Number(!human), id));
      }
    }
    const entry = (token, line) => [{ token, plan, line, told: !wait && open.length > 0 }];
    if (!wait) return entry(String(plan.id), `${lineOf(tx, plan)}can start`);
    const act = needs(tx, plan, wait);
    const why = act?.reason.replace(/\s*\n\s*/g, ' ');
    return act ? entry(`${plan.id}:${act.code}`, `${lineOf(tx, plan)}waits for the human: ${why}`) : [];
  });
  // One whose start is under way stays, or each failed start would name it again. So does its line, until it is acknowledged: a
  // start that fails makes it true again, and the human may be the one who made it.
  const lineIn = (plan) => last.text.split('\n').find((line) => line.startsWith(lineOf(tx, plan)));
  const starting = tx.all(STARTING).filter(({ id }) => was(id)).map((plan) => ({ token: was(plan.id), plan, line: lineIn(plan) }));
  const object = (entries) => [...entries, ...starting].map(({ token }) => token).join(' ');
  const lines = (entries) => (last?.handled ? entries : [...entries, ...starting.filter(({ line }) => line)]);
  if (now.some(({ token, told }) => !told && !before.includes(token))) {
    // Replaced, not rewritten: the acknowledgement of the former one, already given out, must not close what is new.
    return [...writes, (own) => {
      own.run("UPDATE notice SET handled = 1 WHERE kind = 'slot-free' AND handled = 0");
      notify(own, 'S0', 'slot-free', object(now), ...news(own, lines(now)));
    }];
  }
  if (!last) return writes;
  const kept = now.filter(({ token }) => before.includes(token));
  const [left, handled] = [object(kept), lines(kept).length ? last.handled : 1];
  const text = handled ? last.text : news(tx, lines(kept)).join('\nNext: ');
  if (left === last.object && text === last.text && handled === last.handled) return writes;
  const sql = 'UPDATE notice SET object = ?, text = ?, handled = ? WHERE id = ?';
  return [...writes, (own) => own.run(sql, left, text, handled, last.id)];
}
