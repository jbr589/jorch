// The repositories that jorch leads: the name of each, and what tells that a folder is one of them. The path is the key of a row.
// `registry.mjs` reaches this module: nothing here waits for the adapters at its top level.
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { git, isTrusted, readProject, refuse, runGit, shellQuote, tryOr } from './config.mjs';
import { checkTrunkFree, commitOf, list, mainCheckout } from './git.mjs';

// A main checkout is in this very folder: neither a link to another place, nor a folder inside a checkout.
const stands = (path) => tryOr(() => mainCheckout(path), null) === path;

// The first commit of the trunk, by which a repository is known wherever it is. Null when it cannot be read.
export const rootOf = (path, trunk) => {
  const first = ['rev-list', '--first-parent', '--max-parents=0', `refs/heads/${trunk}`]; // one, whatever was merged since
  return stands(path) ? tryOr(() => git(path, first), null) : null;
};

// Whether a folder is the repository of this row. When no first commit is noted, only the folder of the row is.
const isRepo = (path, row) => stands(path) && (row.root ? Boolean(commitOf(path, row.root)) : path === row.path);

// The name of its folder, in the letters of a name, with a number when it is taken.
export function nameFor(path, taken) {
  const name = basename(path).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'repository';
  const free = (count) => (taken.includes(`${name}-${count}`) ? free(count + 1) : `${name}-${count}`);
  return taken.includes(name) ? free(2) : name;
}

// The name of a repository, in a text or before a plan: null as long as there is only one, which nothing has to tell from another.
export const labelOf = (tx, path) =>
  tx.get('SELECT label FROM repo WHERE path = ? AND (SELECT count(*) FROM repo) > 1', path)?.label ?? null;

// The full name of a plan, or of its file: the one that every text for a person or a session gives, and that every command reads.
export function refOf(tx, { repo, name }) {
  const label = labelOf(tx, repo);
  return label ? `${label}:${name}` : name;
}

const labels = (tx) => tx.all('SELECT label FROM repo ORDER BY label').map(({ label }) => label).join(', ') || 'none is known';

// What a word names: `repo`, the row of the repository whose name stands before a `:`, and `name`, the rest. Any other word is a name
// as it is, and `unknown` is then what a refusal that finds nothing adds.
export function split(tx, word) {
  const [, label, name] = /^([^:]*):([^]*)$/.exec(word) ?? [];
  const repo = label && tx.get('SELECT * FROM repo WHERE label = ?', label);
  if (repo) return { repo, name, unknown: '' };
  return { repo: null, name: word, unknown: label === undefined ? '' : `. No repository is named ${label}: ${labels(tx)}` };
}

// The repository of an act that names one, by its name or its folder, or that names none: then the one of the session at work that
// acts, else the only one, else for the human the one of the current folder. The folder of the orchestrator says nothing. `how`:
// what names one in this act.
export function repoFor(tx, { session }, named, how = '--repo <name>') {
  const all = tx.all('SELECT * FROM repo ORDER BY label');
  const at = (folder) => all.find(({ path }) => path === tryOr(() => mainCheckout(folder), null));
  if (named !== undefined) {
    const none = `no repository is named ${named}: ${labels(tx)}. The human adds one: jorch repo add <path>`;
    return all.find(({ label }) => label === named) ?? at(named) ?? refuse('unknown-repository', none);
  }
  const own = session && tx.get("SELECT repo FROM session WHERE address = ? AND type <> 'orchestrator'", session)?.repo;
  if (own) return all.find(({ path }) => path === own);
  const [first, other] = all;
  if (!other) return first ?? refuse('unknown-repository', 'none is known: jorch start, or jorch repo add <path>');
  return (session ? undefined : at(process.cwd())) ?? refuse('which-repository', `say which one, with ${how}: ${labels(tx)}`);
}

// Whether work is open there: a plan that has its go, a session, but of the type `except`, or the go of a need not used yet.
export const isOpen = (tx, path, except = '') => Boolean(tx.get(`SELECT 1 FROM session WHERE repo = ?1 AND state <> 'closed'
  AND type <> ?2 UNION ALL SELECT 1 FROM plan WHERE repo = ?1 AND state IN ('queued', 'running') UNION ALL
  SELECT 1 FROM gate WHERE repo = ?1 AND type = 'go' AND plan IS NULL AND decision = 'go' AND executed = 0`, path, except));

// Each holds a slot, whatever the state of its session.
export const liveRuns = (tx) =>
  tx.all('SELECT run.*, name, repo FROM run JOIN plan ON plan.id = plan WHERE live = 1 ORDER BY run.id');

const OWNED = "FROM worktree JOIN session ON address = session WHERE repo = ?1 AND worktree.state = 'owned'";
const keptIn = (tx, path) => tx.all(`SELECT worktree.path AS tree ${OWNED}`, path).map(({ tree }) => tree).filter(existsSync);

// What the human does of the folder of a repository when something else stands there. `first`: what comes before.
const instead = ({ path, label }, first = '') => `If another repository stands there now: jorch repo add ${shellQuote(path)} \
--name <its name>. Only if its history was made again there: ${first}jorch repo add ${shellQuote(path)} --name ${label}`;

// Refuses a repository that is gone from its folder. `type`, of a session that has to go on: the orchestrator only runs there,
// whatever the folder holds now.
export function checkFolder(row, type) {
  const { path, label } = row;
  if (isRepo(path, row) || type === 'orchestrator' && existsSync(path)) return;
  const or = existsSync(path) && !path.includes('//') ? `. ${instead(row)}` : ''; // one that is set aside has no folder at all
  refuse('moved', `${label} is no longer in ${path}: jorch repo move ${label} <its new path>${or}`);
}

// Refuses one where nothing can be read: gone, or without its trunk.
export function checkTrunk(row) {
  checkFolder(row);
  if (!commitOf(row.path, `refs/heads/${row.trunk}`)) refuse('no-trunk', `there is no branch ${row.trunk} in ${row.path}`);
}

// How a refusal names its jorch.json, read at the commit `at` or on the trunk; undefined to leave it as `readProject` says it.
export const projectOf = (tx, path, at) =>
  (labelOf(tx, path) ? `jorch.json of ${labelOf(tx, path)}${at ? ` at ${at}` : ''}` : undefined);
const approve = (path) => `is not approved in the harness: start the harness once in ${path}, and accept its trust question`;

// Refuses one where no plan can start, whichever it is.
export function checkReady(tx, row) {
  const { path, label, trunk } = row;
  checkTrunk(row);
  readProject(path, `refs/heads/${trunk}`, projectOf(tx, path));
  if (!isTrusted(path)) refuse('not-trusted', `${label} ${approve(path)}`);
}

// The row of the main checkout `path`, if it has one, and whether its repository is gone from there. Without a `name`, a folder that
// may be a repository gone from its place is refused: a second row, or another repository under the same one, would put its work out
// of reach. With its own name, so is a folder whose history was made again, as long as work begun on the former one is open.
export function checkNew(tx, path, name) {
  const known = tx.get('SELECT * FROM repo WHERE path = ?', path);
  const maybe = known ? [known] : tx.all('SELECT * FROM repo').filter(({ root }) => root && commitOf(path, root));
  const gone = maybe.find((row) => !isRepo(row.path, row));
  const kept = known ? keptIn(tx, path) : [];
  const work = kept.length > 0 || known && isOpen(tx, path, 'orchestrator');
  if (gone && (name === undefined || work && name === known.label)) {
    const by = kept.length ? `, then remove by hand ${kept.join(', ')}` : '';
    const first = work ? `end its work first (jorch gate withdraw, jorch abandon${by}), then ` : '';
    const here = shellQuote(path);
    const [to, or] = known ? ['<its new path>', instead(known, first)] : [here, `If it is another one: jorch repo add ${here} --name <name>`];
    refuse('moved', `${gone.label} is no longer in ${gone.path}: jorch repo move ${gone.label} ${to}. ${or}`);
  }
  return { known, gone };
}

// Every row of the repository in `from` says `to`.
function follow(tx, from, to) {
  tx.run('PRAGMA defer_foreign_keys = ON'); // up to the end of this transaction: the path is a key, and it has children
  tx.run('UPDATE repo SET path = ? WHERE path = ?', to, from);
  for (const table of ['plan', 'session', 'request', 'gate']) tx.run(`UPDATE ${table} SET repo = ? WHERE repo = ?`, to, from);
  // Where no foreign key shows it: the targets of an instruction, those of the gate that is to confirm it, and a notice.
  const [after, before] = [to, from].map((one) => JSON.stringify([one]));
  tx.run("UPDATE instruction SET targets = ? WHERE scope = 'repo' AND targets = ?", after, before);
  tx.run(`UPDATE gate SET subject = json_set(subject, '$.targets', ?)
    WHERE iif(type = 'instruction' AND subject <> '', subject ->> 'targets', NULL) = ?`, after, before);
  tx.run(`UPDATE notice SET object = substr(object, 1, instr(object, ' in ') + 3) || ?
    WHERE kind = 'go-withdrawn' AND substr(object, instr(object, ' in ') + 4) = ?`, to, from);
}

// Another repository stands in the folder of this one, which keeps its name and all that was done or asked there, and waits for its
// new path. The one written meanwhile is no folder: git never writes one with `//`, so that nothing put there passes for it. The
// orchestrator stays where it runs, with its questions that are about no plan.
function setAside(tx, { path, label }) {
  const aside = `${path}//(${label})`;
  follow(tx, path, aside);
  tx.run("UPDATE session SET repo = ? WHERE type = 'orchestrator' AND repo = ?", path, aside);
  tx.run(`UPDATE gate SET repo = ? WHERE repo = ? AND plan IS NULL AND type NOT IN ('go', 'instruction')
    AND session IN (SELECT address FROM session WHERE type = 'orchestrator')`, path, aside);
}

// The one writer of a new row, which it returns. What is not asked stays as it was, else is the name of the folder and `dev`.
export function record(tx, path, { name, trunk: asked }) {
  if (name !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    refuse('bad-name', `a name is made of small letters, digits and hyphens, not ${JSON.stringify(name)}`);
  }
  const { known: there, gone } = checkNew(tx, path, name);
  const other = there && gone && name !== there.label;
  if (other) setAside(tx, there);
  const known = other ? undefined : there;
  const trunk = asked ?? known?.trunk ?? 'dev';
  const root = rootOf(path, trunk) ?? refuse('no-trunk', `there is no branch ${trunk} in ${path}`);
  const live = () => liveRuns(tx).some(({ repo }) => repo === path);
  if (known && known.trunk !== trunk && live()) refuse('run-live', `the trunk stays ${known.trunk} during a run`);
  const taken = tx.all('SELECT label FROM repo WHERE path <> ?', path).map(({ label }) => label);
  if (taken.includes(name)) refuse('name-taken', `another repository is named ${name}, see jorch repo list: give another name`);
  // Made again there: a go still asked, or answered and not judged, was for the former history, as those that had to be ended.
  if (known && gone) tx.run("UPDATE gate SET state = 'lapsed' WHERE state = 'asked' AND type = 'go' AND repo = ?", path);
  tx.run(`INSERT INTO repo (path, trunk, label, root) VALUES (?, ?, ?, ?)
    ON CONFLICT (path) DO UPDATE SET trunk = excluded.trunk, label = excluded.label, root = excluded.root`,
  path, trunk, name ?? known?.label ?? nameFor(path, taken), root);
  return tx.get('SELECT * FROM repo WHERE path = ?', path);
}

export function add(registry, actor, folder, asked) {
  const path = mainCheckout(folder);
  return registry.write(actor, 'repo', (tx, event) => {
    const row = record(tx, path, asked);
    event.object = row.label;
    return row;
  });
}

// What a launch would miss there, one text each, once the adapters are loaded. `all` false: only what the status tells the human,
// one text at most.
export function lacks(row, all = true) {
  const { path, label, trunk } = row;
  if (!isRepo(path, row)) return [`it is no longer there: jorch repo move ${label} <its new path>`];
  const why = (check) => { try { check(); return []; } catch (error) { return [error.message]; } };
  const none = why(() => checkTrunk(row));
  const project = () => readProject(path, `refs/heads/${trunk}`);
  if (none.length) return none;
  const others = all ? [...why(() => checkTrunkFree(path, trunk)), ...why(project)] : [];
  return [...others, ...(isTrusted(path) ? [] : [`it ${approve(path)}`])];
}

// What the folder of the repository ?1 has to hold: what jorch has merged, the texts of the gos not done yet and, for each
// session whose work is kept, its base, what was checked, green or red, and what was to be merged.
const KNOWN = `WITH own AS (SELECT session ${OWNED})
  SELECT "merge" AS id, 'merged by ' || session AS what FROM integration JOIN session ON address = session
    WHERE repo = ?1 AND integration.state IN ('integrated', 'pushed', 'reverted')
  UNION ALL SELECT revision, 'the text of the plan ' || name FROM plan WHERE repo = ?1 AND state IN ('queued', 'running')
  UNION ALL SELECT base, 'the base of ' || session FROM worktree WHERE session IN own
  UNION ALL SELECT key, 'checked in ' || session FROM run JOIN task ON run = run.id, json_each(results) WHERE session IN own
  UNION ALL SELECT head, 'to be merged by ' || session FROM integration WHERE session IN own`;

// Before any row follows a folder that has moved, in this order: a copy, a clone or another repository would lose work.
function checkMoved(tx, row, path, without) {
  const { path: from, label, root } = row;
  const no = (reason) => refuse('other-repository', reason);
  if (from !== path && isRepo(from, row)) refuse('not-moved', `${from} still holds ${label}: move it, or put it elsewhere first`);
  const another = `or add this one under another name: jorch repo add ${shellQuote(path)} --name <name>`;
  if (!isRepo(path, row)) {
    no(root ? `${path} does not hold ${root}, the first commit of ${label}: give its folder, ${another}`
      : `the first commit of ${label} was never noted: put its folder back in ${from}, note it with jorch repo add \
${shellQuote(from)}, then move it and run this again, ${another}`);
  }
  if (from === path) return; // moved by a call that was killed before the repair
  const other = tx.get('SELECT label FROM repo WHERE path = ?', path);
  if (other) no(`${path} is known as ${other.label}, and two repositories are never joined. If it is ${label}, move it once more, then give its new path`);

  const entries = list(path, ['worktree', 'list', '--porcelain', '-z']);
  const strange = keptIn(tx, from).filter((tree) => !entries.includes(`worktree ${tree}`));
  if (strange.length) no(`${path} does not know the worktree ${strange.join(', ')}: a copy or a clone. Give the true folder`);

  const known = new Map(tx.all(KNOWN, from).map(({ id, what }) => [id, what]));
  const found = git(path, ['cat-file', '--batch-check'], [...known.keys()].join('\n')).split('\n');
  const missing = found.filter((line) => line.endsWith(' missing')).map((line) => line.replace(/ missing$/, ''));
  const unsaid = missing.filter((id) => !without.includes(id)).map((id) => `${id} (${known.get(id)})`);
  if (unsaid.length) {
    no(`${path} lacks ${unsaid.join(', ')}: a former copy would lose work. Only if this was undone there: jorch repo move \
${label} ${shellQuote(path)}${missing.map((id) => ` --without ${id}`).join('')}`);
  }
}

// Its folder has moved: every row follows, then every worktree. `without`: the commits that the human says were undone there.
export function move(registry, actor, label, folder, without = []) {
  const path = mainCheckout(folder);
  const moved = registry.write(actor, 'repo', (tx, event) => {
    const row = tx.get('SELECT * FROM repo WHERE label = ?', label)
      ?? refuse('unknown-repository', `no repository is named ${label}: ${labels(tx)}`);
    const { path: from } = row;
    Object.assign(event, { object: label, detail: { from, to: path, without } });
    checkMoved(tx, row, path, without);
    follow(tx, from, path);
    return { ...row, path };
  });
  const { stderr } = runGit(path, ['worktree', 'repair'], [0, 1]); // 1: one of them cannot be, and the others are
  const left = stderr.split('\n').filter((line) => line && !line.startsWith('repair: ')); // those are the ones it has repaired
  if (left.length) console.error(`warning: ${left.join('\n')}`);
  return moved;
}
