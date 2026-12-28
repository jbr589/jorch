// What the sessions leave behind, here and in the temporary folder of the machine: read and listed, never removed, and no command
// is shown. Each thing is read alone: what cannot be read takes one line, and the rest is listed. The same looks tell the
// orchestrator, once a week, that there is something to show.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { HOLDS_LEASE, cleanEnv, runGit, shown, tryOr } from './config.mjs';
import { checkouts, commitOf, commonOf, ignoredIn, inFlight, isRoot, isWorktreeOf, list, mainCheckout, operationsIn, warnings,
  worktrees } from './git.mjs';
import { isAlive } from './hold.mjs';
import { TOOL, notify } from './registry.mjs';
import { machineTmp, tmpPathsOf } from './temporary.mjs';

const GB = 1e9;
const [NAMES, BRANCHES, FAMILIES] = [5, 10, 12]; // how many are named
const DU_LIMIT = 60_000; // no reading of a size, or of folders, keeps a `wait` longer

const day = (time) => new Date(time).toLocaleDateString('sv'); // year, month and day, on this machine

// The day of the last Friday, today included, by the calendar of this machine.
export function lastFriday(now) {
  const date = new Date(now);
  date.setDate(date.getDate() - ((date.getDay() + 2) % 7));
  return day(date);
}

// What is at a path: false when nothing is, null when that cannot be told, as below a folder that cannot be entered.
function statOf(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes(error.code) ? false : null;
  }
}
const isThere = (path) => statOf(path) !== false; // what cannot be told is never taken for absent
const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;
const some = (items, label = (item) => item) => [...items.slice(0, NAMES).map(label),
  ...(items.length > NAMES ? [`and ${items.length - NAMES} more`] : [])].join(', ');
const sized = (bytes) => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB`
  : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.round(bytes / 1e3)} kB`);

// ---- Sizes ----

// The size and the last change of each path, which `du` reads without following a link. One that goes away meanwhile is no error.
// The paths hold one character for each byte, so that no name is lost. `partial`: something else could not be read.
function measure(paths) {
  if (!paths.length) return { entries: [], partial: false };
  const args = ['-s', '-x', '-0', '-B1', '--time', '--time-style=+%s', '--files0-from=-'];
  const input = Buffer.from(paths.map((path) => `${path}\0`).join(''), 'latin1');
  const options = { env: cleanEnv({ LC_ALL: 'C' }), input, encoding: 'latin1', maxBuffer: 2 ** 28 };
  const done = spawnSync('du', args, { ...options, timeout: DU_LIMIT, killSignal: 'SIGKILL' });
  if (done.error || done.status === null) throw new Error('du has failed');
  const entries = done.stdout.split('\0').flatMap((line) => {
    const [, bytes, seconds, path] = /^(\d+)\t(\d+)\t([^]*)$/.exec(line) ?? [];
    return path ? [{ path, bytes: Number(bytes), time: seconds * 1000 }] : [];
  });
  const partial = done.stderr.split('\n').some((line) => line && !line.includes('No such file or directory'));
  return { entries, partial };
}

const latin = (path) => Buffer.from(path).toString('latin1');
const text = (bytes) => Buffer.from(bytes, 'latin1').toString();

function sizeOf(path) {
  const { entries: [found], partial } = tryOr(() => measure([latin(path)]), { entries: [] });
  return found ? `${partial ? 'at least ' : ''}${sized(found.bytes)}` : 'size unknown';
}

// Whether all that a look goes through can be read and entered, since git passes over the rest, at times without a word: every
// folder of `folder`, and every file of what a repository keeps, which `kept` says that this folder is. No link is followed.
function isOpen(folder, kept = false) {
  const closed = ['-type', 'd', '(', '!', '-readable', '-o', '!', '-executable', ')'];
  const file = kept ? ['-o', '!', '-type', 'l', '!', '-readable'] : [];
  const args = ['-H', folder, '-ignore_readdir_race', '(', ...closed, ...file, ')', '-print', '-quit'];
  const done = spawnSync('find', args, { env: cleanEnv({ LC_ALL: 'C' }), timeout: DU_LIMIT, killSignal: 'SIGKILL' });
  return done.status === 0 && !done.stdout.length;
}

// The entries of the temporary folder of the machine that are of this user, but the folder of the sessions of this registry.
function temporaryOf(registry) {
  const folder = machineTmp(registry);
  const paths = readdirSync(latin(folder), 'latin1').filter((name) => name !== `jorch-${registry.id}`)
    .map((name) => `${latin(folder)}/${name}`)
    .filter((path) => {
      const found = statOf(Buffer.from(path, 'latin1'));
      if (found === null) throw new Error(`${folder} cannot be entered`);
      return found && found.uid === process.getuid(); // one that has just gone away is no entry
    });
  return { folder, ...measure(paths) };
}

// The name without its last part, when that is a random end, as `mkdtemp` and `mktemp` make them.
function familyOf(name) {
  const [, stem, end] = /^(.*[-._])([A-Za-z0-9]{6,})$/s.exec(name) ?? [];
  return end && /\d|.[A-Z]/.test(end) ? `${stem}*` : name;
}

function temporaryLines(registry) {
  let found;
  try {
    found = temporaryOf(registry);
  } catch {
    return [`temporary folder ${machineTmp(registry)} cannot be read`];
  }
  const { folder, entries, partial } = found;
  const unread = partial ? [`part of ${folder} cannot be read: its sizes are short`] : [];
  if (!entries.length) return unread;
  const families = new Map();
  for (const { path, bytes, time } of entries) {
    const name = text(path.slice(path.lastIndexOf('/') + 1));
    const key = familyOf(name);
    const family = families.get(key) ?? { key, name, entries: 0, bytes: 0, time: 0 };
    families.set(key, family);
    Object.assign(family, { entries: family.entries + 1, bytes: family.bytes + bytes, time: Math.max(family.time, time) });
  }
  const sorted = [...families.values()].sort((one, other) => other.bytes - one.bytes);
  const total = (of) => sized(of.reduce((sum, { bytes }) => sum + bytes, 0));
  const named = sorted.slice(0, FAMILIES).map(({ key, name, entries: number, bytes, time }) =>
    `${sized(bytes)}  ${number > 1 ? `${key}, ${number} entries` : name}, changed on ${day(time)}`);
  const rest = sorted.slice(FAMILIES);
  const others = rest.length ? [`${total(rest)} in ${count(rest.length, 'other family', 'other families')}`] : [];
  return [`temporary folder ${folder}: ${total(sorted)} in ${count(entries.length, 'entry', 'entries')}`, ...named, ...others, ...unread];
}

// ---- The registry and the repositories ----

// What the registry knows: the repositories, the closed sessions, and the worktrees of all sessions.
function known(registry) {
  const sessions = registry.all(`SELECT address, session.repo, label, holder, worktree.path, branch, worktree.state AS tree
    FROM session JOIN repo ON repo.path = session.repo LEFT JOIN worktree ON worktree.session = address
    WHERE session.state = 'closed' ORDER BY CAST(substr(address, 2) AS INTEGER)`)
    .filter(({ tree, holder }) => !(tree === 'removing' && isAlive(holder))); // its removal is at work
  const own = registry.all('SELECT session.repo, worktree.path, branch FROM worktree JOIN session ON address = session');
  const checks = `${tryOr(() => realpathSync(registry.dir), registry.dir)}/checkouts/`;
  return { repos: registry.all('SELECT * FROM repo ORDER BY label'), sessions, own, checks };
}

// Why nothing can be read of a repository, or null. In words of jorch: an error of git would show a command.
function whyUnread({ path, trunk, root }) {
  try {
    statSync(path);
  } catch (error) {
    return `its folder ${path} ${error.code === 'ENOENT' ? 'is gone' : 'cannot be entered'}`;
  }
  if (tryOr(() => mainCheckout(path), null) !== path) {
    return statOf(join(path, '.git')) === false ? `there is no repository in ${path}` : `${path} cannot be read`;
  }
  const why = (root && !commitOf(path, root) && `another repository stands in ${path}`)
    || (!commitOf(path, `refs/heads/${trunk}`) && `there is no branch ${trunk} in ${path}`);
  // A ref or an object that cannot be read would pass for one that is not there.
  return why && !isOpen(commonOf(path), true) ? `${path} cannot be read` : why || null;
}

// The row of a repository, with its worktrees and its branches, the newest first, read once. `why`: it cannot be read.
// `part`: some of them may be missing.
function readRepo(row) {
  try {
    const why = whyUnread(row);
    if (why) return { ...row, why };
    const format = '--format=%(refname)%09%(committerdate:unix)';
    const before = warnings;
    const refs = list(row.path, ['for-each-ref', '--sort=-committerdate', format, 'refs/heads'], '\n');
    const heads = new Map(refs.map((line) => line.split('\t')).map(([ref, at]) => [ref.slice('refs/heads/'.length), at * 1000]));
    const trees = worktrees(row.path);
    return { ...row, trees, heads, part: !isOpen(commonOf(row.path), true) || warnings > before };
  } catch {
    return { ...row, why: `${row.path} cannot be read` };
  }
}

// The worktrees of a repository that no session of this registry and no check of jorch has made.
const othersOf = ({ trees }, { own, checks }) => trees.slice(1).filter(({ path, making }) => // the first one is the main checkout
  !making && !path.startsWith(checks) && !own.some((one) => one.path === path));

// The branches that nothing else speaks of, the newest first: `merged`, wholly on the trunk.
function branchesOf({ path, trunk, trees, heads }, { own }, repo) {
  const head = 'refs/remotes/origin/';
  const origin = tryOr(() => runGit(path, ['symbolic-ref', '-q', `${head}HEAD`], [0, 1]).stdout.trim().slice(head.length), '');
  const skipped = new Set([trunk, origin, 'main', 'master', ...trees.map(({ branch }) => branch),
    ...own.filter((one) => one.repo === repo).map(({ branch }) => branch)]);
  const merged = new Set(list(path, ['for-each-ref', `--merged=refs/heads/${trunk}`, '--format=%(refname)', 'refs/heads'], '\n'));
  return [...heads].filter(([name]) => !skipped.has(name))
    .map(([name, at]) => ({ name, at, merged: merged.has(`refs/heads/${name}`) }));
}

// The commits of a branch that neither the trunk nor a remote branch known here holds.
const onlyHere = ({ path, trunk }, name) =>
  Number(runGit(path, ['rev-list', '--count', `refs/heads/${name}`, '--not', `refs/heads/${trunk}`, '--remotes']).stdout);

function branchLines(repo, facts) {
  const { label, trunk } = repo;
  const branches = branchesOf(repo, facts, repo.path);
  const merged = branches.filter((branch) => branch.merged).length;
  const here = branches.filter((branch) => !branch.merged)
    .map((branch) => ({ ...branch, commits: onlyHere(repo, branch.name) })).filter(({ commits }) => commits);
  const pushed = branches.length - merged - here.length;
  const counts = [[merged, `wholly on ${trunk}`], [pushed, `pushed but not on ${trunk}`], [here.length, 'with commits that are only here']]
    .filter(([number]) => number)
    .map(([number, what], index) => `${index ? number : count(number, 'branch', 'branches')} ${what}`);
  if (!counts.length) return [];
  const named = here.slice(0, BRANCHES).map(({ name, at, commits }) =>
    `  only here: ${name}, ${count(commits, 'commit')}, last on ${day(at)}`);
  const rest = here.length > BRANCHES ? [`  and ${here.length - BRANCHES} more only here`] : [];
  return [`${label}: ${counts.join(', ')}`, ...named, ...rest];
}

// ---- What would be lost ----

// The commits of these names that the trunk lacks.
function ahead({ path, trunk }, names) {
  const tips = names.map((name) => name && commitOf(path, name)).filter(Boolean);
  return tips.length ? list(path, ['rev-list', `^refs/heads/${trunk}`, ...tips], '\n') : [];
}

// Each commit by its short name and its subject. One that `git cherry` marks `-` has its change on the trunk already.
function named({ path, trunk }, ids, tips) {
  const cherry = (tip) => tryOr(() => list(path, ['cherry', `refs/heads/${trunk}`, tip], '\n'), []);
  const same = new Set(tips.flatMap(cherry).filter((line) => line.startsWith('- ')).map((line) => line.slice(2)));
  return some(ids, (id) => `${title(path, id)}${same.has(id) ? ` (the same change is on ${trunk})` : ''}`);
}
const LOG = ['log', '--no-walk', '--no-show-signature', '--no-color', '--format=%h %s'];
const title = (dir, id, before = []) => tryOr(() => runGit(dir, [...before, ...LOG, id]).stdout.trim(), id.slice(0, 7));

// A commit of a submodule, `<id> in <its repository>`, as `inFlight` gives it.
function inSubmodule(tree, commit) {
  const [, id, dir] = /^(\w+) in ([^]*)$/.exec(commit);
  const name = dir.endsWith('/.git') ? relative(tree, dirname(dir)) : dir.split('/modules/').at(-1);
  return `${title(dir, id, ['--git-dir=.', '--work-tree=.'])}, in ${name}`;
}

// What the removal of a worktree, or of what is left of it, would take away, in one line. `session`: its branch goes with it, so
// its commits count; else they stay with the branch, and only those that no branch holds are lost.
function lossOf(repo, { path, branch, head, state }, session, trees) {
  const unread = [];
  const attempt = (what, act, otherwise) => tryOr(act) ?? (unread.push(what), otherwise);
  const before = warnings;
  const there = statOf(path) && true; // false, or null: that cannot be told
  const readable = there === false || Boolean(there && tryOr(() => isWorktreeOf(repo.path, path), false));
  if (!readable) {
    unread.push(there === null ? 'its folder cannot be entered' : tryOr(() => isRoot(path), false)
      ? 'another checkout stands in its folder' : 'what is left in its folder cannot be read');
  }
  if (there && readable && !isOpen(path)) unread.push('a folder or a file of it cannot be read');
  if (repo.part) unread.push('part of what its repository keeps cannot be read');
  const tips = () => [branch && `refs/heads/${branch}`, head].filter((name) => name && commitOf(repo.path, name));
  const whole = () => inFlight(repo.path, { path, branch, state }, repo.trunk);
  // Without its submodules, or its folder, what can still be told.
  const part = () => tryOr(() => inFlight(repo.path, { path, branch, state }, repo.trunk, false))
    ?? { files: [], commits: tryOr(() => ahead(repo, tips()), []) };
  let found = readable ? tryOr(whole) : { files: [], commits: attempt('its commits cannot be read', () => ahead(repo, tips()), []) };
  if (!found) {
    const broken = there && !tryOr(() => checkouts(path, true));
    unread.push(broken ? 'a submodule of it cannot be read' : 'its files and commits cannot be read');
    found = part();
  }
  const { files } = found;
  const subs = found.commits.filter((commit) => commit.includes(' in '));
  const detached = () => (head && commitOf(repo.path, head)
    ? list(repo.path, ['rev-list', head, '--not', '--branches', '--remotes', '--tags'], '\n') : []);
  const commits = session ? found.commits.filter((commit) => !subs.includes(commit))
    : attempt('its commits cannot be read', detached, []);
  const ignored = there && readable ? attempt('its ignored files cannot be read', () => ignoredIn(path), []) : [];
  const operations = attempt('what it is in the middle of cannot be read', () => operationsIn(repo.path, path), []);
  const below = trees.filter((one) => one.startsWith(`${path}/`) && isThere(one));
  if (warnings > before && !unread.length) unread.push('not all of it could be read');

  const lost = [
    files.length && `${count(files.length, 'file')} not committed: ${some(files)}`,
    commits.length && `${count(commits.length, 'commit')} ${session ? `missing from ${repo.trunk}`
      : 'on no branch, remote branch or tag'}: ${named(repo, commits, tips())}`,
    subs.length && `${count(subs.length, 'commit')} of submodules that no remote has: ${some(subs, (one) => inSubmodule(path, one))}`,
    ...operations.map((operation) => `${operation} is under way`),
    below.length && `another worktree is below it: ${some([...new Set(below)])}`,
  ].filter(Boolean);
  const hidden = ignored.length ? `ignored files: ${some(ignored)}` : null;
  const cannot = unread.length ? `what ${lost.length || hidden ? 'else ' : ''}would be lost cannot be told: ${unread.join(', ')}` : null;
  if (!lost.length && !cannot) return hidden ? `nothing would be lost but ${hidden}` : 'nothing would be lost';
  const parts = [...lost, hidden].filter(Boolean);
  return [parts.length ? `would be lost: ${parts.join('; ')}` : null, cannot].filter(Boolean).join('; ');
}

// The present folders of the processes of this user. One of another user, or that ends meanwhile, cannot be read.
const folders = () => tryOr(() => readdirSync('/proc'), []).filter((name) => /^\d+$/.test(name))
  .map((pid) => tryOr(() => readlinkSync(`/proc/${pid}/cwd`), ''));

// What is said of a worktree too, though it loses nothing.
function factsOf(path, entry, inUse) {
  const reason = entry?.locked;
  const used = inUse.some((folder) => folder === path || folder.startsWith(`${path}/`));
  return [...(reason === undefined ? [] : [`  locked${reason ? `: ${reason}` : ', without a reason'}`]),
    ...(used ? ['  a process of yours has its present folder there'] : [])];
}

// ---- The list ----

function sessionLines(registry, session, repo, trees, inUse) {
  const { address, label, path, branch, tree } = session;
  const entry = path && repo.trees?.find((one) => one.path === path);
  const there = Boolean(path) && statOf(path) && true;
  const kept = Boolean(path) && Boolean(repo.heads?.has(branch));
  const temporary = tmpPathsOf(registry, address).filter(isThere).map((folder) => (statOf(folder)
    ? `temporary folder ${folder}, ${sizeOf(folder)}: jorch removes it at the next closure or start, but for a link or a folder \
of another user, which stays` : `temporary folder ${folder} cannot be entered`));
  if (there !== null && !there && !entry && !kept) return temporary.map((line) => `${address} (${label}): ${line}`);
  const where = there ? `worktree ${path}, ${sizeOf(path)}` : there === null ? `worktree ${path}, cannot be entered`
    : entry ? `worktree ${path}, gone from the disk` : null;
  const removal = tree === 'removing' ? 'its removal is not over; ' : '';
  const loss = repo.why ? 'what would be lost cannot be told: its repository cannot be read'
    : lossOf(repo, { path, branch, head: entry?.head, state: tree }, true, trees);
  return [`${address} (${label}): ${[where, kept && `branch ${branch}`].filter(Boolean).join('; ')}`, `  ${removal}${loss}`,
    ...factsOf(path, entry, inUse), ...temporary.map((line) => `  ${line}`)];
}

function worktreeLines(repo, entry, trees, inUse) {
  const { path, branch, head } = entry;
  const found = statOf(path);
  const where = found ? sizeOf(path) : found === null ? 'cannot be entered' : 'gone from the disk';
  const at = `at ${String(head).slice(0, 7)}, ${branch ? `on branch ${branch}` : 'on no branch'}`;
  return [`${repo.label}: worktree ${path}, ${where}, ${at}`, `  ${lossOf(repo, { path, branch, head }, false, trees)}`,
    ...factsOf(path, entry, inUse)];
}

// Everything that is left, as the text to show: each line is free of what would reach a terminal as more than a character.
export function leftovers(registry) {
  const facts = known(registry);
  const repos = new Map(facts.repos.map((row) => [row.path, readRepo(row)]));
  // Every worktree that may be below another, the main checkouts included: of a repository that cannot be read otherwise too.
  const listed = facts.repos.flatMap(({ path }) => [path, ...tryOr(() => worktrees(path), []).map((one) => one.path)]);
  const trees = [...new Set([...listed, ...facts.own.map(({ path }) => path)])];
  const inUse = folders();
  const alone = (what, act) => tryOr(act) ?? [`${what} cannot be read`];
  const closed = facts.sessions.flatMap((session) => alone(`${session.address} (${session.label}): what it has left`,
    () => sessionLines(registry, session, repos.get(session.repo), trees, inUse)));
  const others = [...repos.values()].flatMap((repo) => (repo.why ? [`${repo.label}: not read, ${repo.why}`] : [
    ...(repo.part ? [`${repo.label}: not wholly read, part of what its repository keeps cannot be read: branches and worktrees may \
be missing here`] : []),
    ...othersOf(repo, facts).flatMap((entry) => alone(`${repo.label}: worktree ${entry.path}`,
      () => worktreeLines(repo, entry, trees, inUse))),
    ...alone(`${repo.label}: its branches`, () => branchLines(repo, facts)),
  ]));
  const parts = [
    closed.length ? ['left by closed sessions of jorch:', ...closed] : [],
    others.length ? ['other worktrees and branches:', ...others] : [],
    temporaryLines(registry),
  ].filter((part) => part.length);
  if (!parts.length) return 'nothing is left behind by the sessions';
  return [...parts, ['As it is now. jorch removes none of it.']].map((part) => part.map(shown).join('\n')).join('\n\n');
}

// ---- The notice of the week ----

// Whether there is something worth showing, stopping at the first thing found. Each repository fails alone, in silence. The
// temporary folder, never empty, is looked at last, and counts from 1 GB.
function worthIt(registry) {
  const facts = known(registry);
  const left = ({ address, path }) => tmpPathsOf(registry, address).some(isThere) || (path && isThere(path));
  if (facts.sessions.some(left)) return true;
  const inRepo = (row) => {
    const repo = readRepo(row);
    if (repo.why) return false;
    const recorded = ({ repo: of, path, branch }) => of === row.path && path
      && (repo.heads.has(branch) || repo.trees.some((one) => one.path === path));
    return facts.sessions.some(recorded) || othersOf(repo, facts).length > 0
      || branchesOf(repo, facts, row.path).some(({ name, merged }) => merged || onlyHere(repo, name) > 0);
  };
  if (facts.repos.some((row) => tryOr(() => inRepo(row), false))) return true;
  return temporaryOf(registry).entries.reduce((sum, { bytes }) => sum + bytes, 0) >= GB;
}

// For the `wait` of a session, which tells the orchestrator from each Friday on, once for the week, when it holds the role. The
// registry alone says whether the week is due: nothing else is read before. False: to be looked at again later. It never throws.
export function tellLeftovers(registry, { session }, now = Date.now()) {
  try {
    const friday = lastFriday(now);
    const due = (tx) => tx.get(`SELECT 1 FROM lease WHERE ${HOLDS_LEASE} AND session = ?`, session)
      && !tx.get("SELECT 1 FROM notice WHERE kind = 'leftovers' AND object >= ?", friday);
    if (!due(registry)) return true;
    if (!worthIt(registry)) return false;
    registry.write(TOOL, 'observed', (tx) => {
      if (!due(tx)) return; // told meanwhile
      tx.run("UPDATE notice SET handled = 1 WHERE kind = 'leftovers' AND handled = 0");
      notify(tx, 'S0', 'leftovers', friday, 'what the sessions leave behind is to be shown to the human, as each week',
        'jorch leftovers, then give its text to the human, unchanged. Ask nothing, remove nothing');
    });
    return true;
  } catch {
    return false;
  }
}
