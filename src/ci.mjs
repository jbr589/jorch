// The CI of the commits that the remote of a repository was seen to hold, on its trunk. What is known of them is the key `ci` of the push
// file: docs/registry.md says each key. The call to the forge is the one of the push (push.mjs); what it answers is judged here, and
// a red is told once. Commits are placed by the history of the trunk, never by dates.
import { oneLine, pushOf, tryOr } from './config.mjs';
import { isAncestor, list } from './git.mjs';
import { TOOL, notify } from './registry.mjs';
import { refOf } from './repo.mjs';

const MINUTE = 60_000;
const [SOON, LATER, SHOWN, STARTED, ENDS] = [MINUTE, 10 * MINUTE, MINUTE, 5 * MINUTE, 180 * MINUTE];
const PAGE = 100;
const GOING = ['created', 'waiting_for_resource', 'preparing', 'waiting_for_callback', 'pending', 'running', 'scheduled', 'canceling'];
const RED = ['failure', 'timed_out', 'startup_failure'];
const PASSED = ['success', 'neutral', 'skipped'];
const ENDLESS = 'no end after 3 hours';

const short = (commit) => commit.slice(0, 8);
const at = (time) => tryOr(() => new Date(time).toISOString(), 'an unknown time');

// What a file holds is data: an entry without a commit and the date when it was seen is none.
export const entriesOf = (ci) => (Array.isArray(ci?.commits) ? ci.commits : [])
  .filter((one) => typeof one?.commit === 'string' && typeof one.seen === 'number');

// `ci` with `commit` followed, seen at `now` when it is new there.
export function follow(ci, commit, now) {
  const commits = entriesOf(ci);
  return { ...ci, commits: commits.some((one) => one.commit === commit) ? commits : [...commits, { commit, seen: now }] };
}

// Whether there is a result to read of `commit`, the newest one seen on the remote. A date that is not one counts as old.
export function ciDue(ci, commit, now) {
  const commits = entriesOf(ci);
  const top = commits.find((one) => one.commit === commit);
  if (!top) return true;
  const after = (delay) => !(Math.abs(now - ci.read) < delay);
  if (ci.read < top.seen) return true; // just sent: read at once, whatever came of the last reading
  if (ci.no) return after(LATER);
  if (!top.state || top.state === 'running') return after(SOON);
  if (top.state === 'green') return commits.at(-1) !== top; // the reading takes out what the remote no longer holds
  // The delay alone never ends the reading: an answer read after it does.
  if (!commits.some((one) => one.state === 'red') && ci.answered - top.seen >= ENDS) return false;
  return after(LATER);
}

// ---- The answer of the forge ----

const isRun = (one) => typeof one?.id === 'number';
export const FORGES = {
  gitlab: {
    place: (path, trunk) =>
      `projects/${path.replaceAll('/', '%2F')}/pipelines?ref=${encodeURIComponent(trunk)}&source=push&per_page=${PAGE}`,
    isAnswer: (answer) => Array.isArray(answer) && answer.every(isRun),
    runs: (answer) => answer,
    shaOf: (run) => run.sha,
    isOf: (run, trunk) => run.ref === trunk && run.source === 'push',
    // The newest pipeline of the commit is the one that counts.
    judge(runs) {
      const run = runs.reduce((one, other) => (other.id > one.id ? other : one));
      const page = run.web_url;
      if (run.status === 'success') return { state: 'green', page };
      if (run.status === 'failed') return { state: 'red', page };
      if (GOING.includes(run.status)) return { state: 'running', page };
      return { state: 'unknown', word: run.status, page };
    },
  },
  github: {
    place: (path, trunk) => `repos/${path}/actions/runs?branch=${encodeURIComponent(trunk)}&event=push&per_page=${PAGE}`,
    isAnswer: (answer) => Array.isArray(answer?.workflow_runs) && answer.workflow_runs.every(isRun),
    runs: (answer) => answer.workflow_runs,
    shaOf: (run) => run.head_sha,
    isOf: (run, trunk) => run.head_branch === trunk && run.event === 'push',
    // The newest run of each workflow counts.
    judge(all) {
      const newest = new Map([...all].sort((one, other) => one.id - other.id).map((run) => [run.workflow_id, run]));
      const runs = [...newest.values()];
      const found = (state, run, word) => ({ state, word, page: run.html_url });
      const red = runs.find((run) => RED.includes(run.conclusion));
      if (red) return found('red', red);
      const going = runs.find((run) => run.status !== 'completed' && run.status !== 'waiting');
      if (going) return found('running', going);
      const odd = runs.find((run) => run.status !== 'completed' || !PASSED.includes(run.conclusion));
      if (odd) return found('unknown', odd, odd.status === 'completed' ? odd.conclusion : odd.status);
      const green = runs.find((run) => run.conclusion === 'success');
      return green ? found('green', green) : found('unknown', runs[0], runs[0].conclusion);
    },
  },
};

// What an entry becomes at `now`, with these runs of its commit.
function judged(forge, entry, runs, now) {
  const found = runs.length ? forge.judge(runs) : { state: 'none' };
  const age = now - entry.seen;
  let { state, word } = found;
  if (state === 'none' && age < STARTED) state = 'running';
  if (state === 'green' && age < SHOWN) state = 'running'; // the forge may not list all its workflows yet
  if (state === 'running' && age >= ENDS) [state, word] = ['unknown', ENDLESS];
  // A red commit stays red until it turns green itself.
  if (entry.state === 'red' && state !== 'green' && state !== 'red') return entry;
  const page = typeof found.page === 'string' && /^https:\/\/\S+$/.test(found.page) ? found.page : entry.page;
  return {
    commit: entry.commit, seen: entry.seen, state, since: entry.state === state ? entry.since : now,
    ...(state === 'unknown' && { word: oneLine(String(word)).slice(0, 60) }), ...(page && { page }),
  };
}

// The entries, oldest first, after this answer. The first one is the last green, or else the first commit followed.
export function advance(kind, answer, entries, trunk, now) {
  const forge = FORGES[kind];
  const runs = forge.runs(answer);
  const full = runs.length >= PAGE;
  // A full page may cut the runs of its oldest commit in two.
  const cut = full ? forge.shaOf(runs.reduce((one, other) => (other.id < one.id ? other : one))) : undefined;
  let next = entries.map((entry, index) => {
    if (entry.state === 'green') return entry;
    const own = runs.filter((run) => forge.shaOf(run) === entry.commit && forge.isOf(run, trunk));
    const newest = index === entries.length - 1;
    // Its page tells that a run of the newest one was seen.
    if (entry.commit !== cut && !(full && !own.length && !(newest && !entry.page))) return judged(forge, entry, own, now);
    const endless = entry.state === 'running' && now - entry.seen >= ENDS;
    return endless ? { ...entry, state: 'unknown', since: now, word: ENDLESS } : entry;
  });
  const green = next.findLastIndex((one) => one.state === 'green');
  if (green > 0) next = next.slice(green);
  const red = next.findIndex((one) => one.state === 'red');
  return next.filter((one, index) =>
    index === 0 || index === next.length - 1 || (red >= 0 && index >= red) || now - one.seen < ENDS);
}

// The entries that are in the history of `top`, oldest first. When the first one is not, the trunk was rewritten: `top` alone is left.
function history(repo, entries, top) {
  const order = new Map(list(repo, ['rev-list', '--topo-order', top], '\n').map((commit, index) => [commit, index]));
  const own = entries.filter((one) => order.has(one.commit));
  if (entries.length && !order.has(entries[0].commit)) return own.filter((one) => one.commit === top);
  return own.sort((one, other) => order.get(other.commit) - order.get(one.commit));
}

const presentRed = (entries) => entries.findLast((one) => one.state === 'red');
const lastGreen = (entries) => (entries[0]?.state === 'green' ? entries[0].commit : undefined);

// ---- The red, told once ----

const nameOf = (object) => object.slice(0, object.lastIndexOf(':'));
const redNotices = (tx, label) => tx.all("SELECT id, object, handled FROM notice WHERE kind = 'trunk-red' ORDER BY id")
  .filter(({ object }) => nameOf(object) === label)
  .map(({ id, object, handled }) => ({ id, handled, commit: object.slice(label.length + 1) }));
const close = (tx, id) => tx.run('UPDATE notice SET handled = 1 WHERE id = ?', id);

// The merges of the range that ends at `red`, newest first, by their plan, or their session for a framing, and how many commits of the
// range are in no merge.
function mergedIn(registry, repo, green, red, merges, others) {
  const range = list(repo, ['rev-list', '--topo-order', green ? `${green}..${red}` : red], '\n');
  const recorded = new Map(merges.map((one) => [one.merge, one]));
  const found = range.filter((commit) => recorded.has(commit)).map((commit) => recorded.get(commit));
  const named = found.slice(0, 20).map(({ merge, plan, session }) => {
    const row = plan && registry.get('SELECT repo, name FROM plan WHERE id = ?', plan);
    return `${row ? refOf(registry, row) : session} (${short(merge)})`;
  });
  const more = found.length > 20 ? ` and ${found.length - 20} more` : '';
  const listed = `${named.join(', ') || 'none that jorch has recorded'}${more}`;
  if (!others) return listed;
  const covered = new Set(found.flatMap(({ merge }) => list(repo, ['rev-list', `${merge}^..${merge}`], '\n')));
  const rest = range.filter((commit) => !covered.has(commit)).length;
  if (!rest) return listed;
  return `${listed}; ${rest === 1 ? '1 more commit is' : `${rest} more commits are`} in no merge`;
}

// Closes what is over and tells the present red, both from the entries and the registry: a reader killed anywhere tells nothing twice.
function tell(registry, { label, trunk, path }, top, entries, merges) {
  const green = lastGreen(entries);
  const red = presentRed(entries);
  const all = redNotices(registry, label);
  const onTrunk = (commit) => isAncestor(path, commit, top);
  const over = all.filter(({ handled, commit }) =>
    !handled && (!onTrunk(commit) || (green && isAncestor(path, commit, green))));
  const isAfter = (commit) => (green ? commit !== green && isAncestor(path, green, commit) : isAncestor(path, entries[0].commit, commit));
  const told = all.some(({ commit }) => onTrunk(commit) && isAfter(commit));
  if (!over.length && (!red || told)) return;
  const names = red && !told && mergedIn(registry, path, green, red.commit, merges, true);
  registry.write(TOOL, 'observed', (tx, event) => {
    event.object = label;
    over.forEach(({ id }) => close(tx, id));
    if (!names) return;
    const since = green ? 'Merges since the last green, none of them blamed'
      : 'No green has been seen yet, and the red may be older than all of these merges, none of them blamed';
    notify(tx, 'S0', 'trunk-red', `${label}:${red.commit}`,
      `${trunk} of ${label} is red at ${red.commit}${red.page ? `: ${red.page}` : ''}. ${since}: ${names}`,
      `tell the human, give ${red.page ? 'the page' : 'the commit'}, and propose a plan that repairs it; nothing is held back`);
  });
}

// An open `trunk-red` of a repository that is no longer read under its name: renamed, taken out of the setting, or given the forge
// `none`. No call is needed to see it.
export function closeUnread(registry, settings, rows) {
  const { push = {} } = settings;
  if (Object.prototype.toString.call(push) !== '[object Object]') return; // a wrong setting takes nothing out
  const isRead = (name) => Object.hasOwn(push, name) && rows.some(({ label }) => label === name)
    && tryOr(() => pushOf(registry.dir, name).forge !== 'none', true);
  const stale = registry.all("SELECT id, object FROM notice WHERE kind = 'trunk-red' AND handled = 0")
    .filter(({ object }) => !isRead(nameOf(object)));
  if (stale.length) registry.write(TOOL, 'observed', (tx) => stale.forEach(({ id }) => close(tx, id)));
}

// ---- One reading ----

// Reads the CI of `commit`, the newest one seen on the remote, and of those before it. `prior`: what the file holds. `ask` makes the one
// call, and refuses what is no answer; `save` writes the file. Nothing that goes wrong is thrown: the file says it.
export async function readCi(registry, row, { kind, commit, path, prior, ask, save, merges, why }) {
  const began = Date.now();
  const ci = { ...follow(prior, commit, began), read: began };
  save(ci); // the date is written before the call
  try {
    const forge = FORGES[kind];
    const answer = await ask(forge.place(path, row.trunk), forge.isAnswer);
    const now = Date.now();
    const commits = advance(kind, answer, history(row.path, ci.commits, commit), row.trunk, now);
    tell(registry, row, commit, commits, merges()); // the notice first, then the file
    save({ ...ci, commits, answered: now, no: undefined });
  } catch (error) {
    save({ ...ci, no: { since: ci.no?.since ?? Date.now(), why: why(error) } });
  }
}

// ---- What the status says, from the file and from git alone ----

// `red`: the words of a red that goes on, which come first on the line. `rest`: what else there is to say.
export function ciWords(registry, row, ci, commit, merges) {
  const all = entriesOf(ci);
  const known = tryOr(() => history(row.path, follow(ci, commit, 0).commits, commit), null);
  const unread = ci?.no ? `the CI could not be read since ${at(ci.no.since)}: ${ci.no.why}` : '';
  const and = unread && `, ${unread}`;
  if (!known) return { rest: `CI not shown: git cannot read ${short(commit)} here${and}` };
  const entries = known.filter((one) => one.state);
  if (!all.some((one) => one.state) || !entries.length) return { rest: `CI not read yet${and}`, never: true };
  const top = entries.at(-1);
  const on = (one) => `${one.state} on ${short(one.commit)} since ${at(one.since)}${one.word ? `: ${one.word}` : ''}`;
  const newer = top.commit === commit ? on(top) : `not read yet on ${short(commit)}`;
  const red = presentRed(entries);
  if (!red) {
    const before = top.commit === commit ? '' : `, after ${on(top)}`;
    return { rest: `CI ${newer}${before}${unread && `, ${unread}`}` };
  }
  const green = lastGreen(entries);
  const names = tryOr(() => mergedIn(registry, row.path, green, red.commit, merges, false), 'unknown');
  const since = green ? 'merges since the last green' : 'no green seen yet, merges that it holds';
  const beside = red.commit === commit ? '' : `; newer: ${newer}`;
  const page = red.page ? `: ${red.page}` : '';
  return { red: `CI ${on(red)}${page}, ${since}: ${names}${beside}${unread && `; ${unread}`}` };
}
