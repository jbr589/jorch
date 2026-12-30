// Everything jorch does to a repository. This module knows nothing of the registry: callers pass the values of its rows.
import { isUtf8 } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv, git, refuse, runGit, tryOr } from './config.mjs';
import { fieldsOf, identity, isAlive } from './hold.mjs';
import { hidden } from './secrets.mjs';

// The commit that a name stands for, null when there is none.
export const commitOf = (target, name) =>
  runGit(target, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], [0, 1]).stdout.trim() || null;

export function isAncestor(repo, commit, name) {
  if (!commit || !commitOf(repo, commit)) return false; // a commit that git has cleaned up was on no branch
  return runGit(repo, ['merge-base', '--is-ancestor', commit, name], [0, 1]).status === 0;
}

// `locked`: the reason, maybe empty, when it is locked.
export const worktrees = (repo) =>
  git(repo, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const value = (key) => new RegExp(`(?:^|\0)${key} ([^\0]*)`).exec(entry)?.[1];
      const [path, branch] = [value('worktree'), value('branch')?.replace('refs/heads/', '')];
      const [, locked] = /(?:^|\0)locked(?: |(?=\0|$))([^\0]*)/.exec(entry) ?? [];
      return { path, head: value('HEAD'), branch, locked, making: locked === 'initializing' }; // a git still fills the folder
    });
export const isMaking = (repo, path) => worktrees(repo).some((one) => one.path === path && one.making);

// `--force` where git still records a worktree whose folder the human has deleted: else it refuses to make it again.
export const createWorktree = (repo, { path, branch, base }, kept) =>
  git(repo, ['worktree', 'add', '--quiet', ...(worktrees(repo).some((one) => one.path === path) ? ['--force'] : []),
    ...(kept === 'branch' ? [path, branch] : ['-b', branch, path, base])]);

export function observeWorktree({ repo, path, branch }) {
  const entry = worktrees(repo).find((one) => one.path === path);
  if (entry?.branch === branch && existsSync(path)) return 'done';
  return entry || existsSync(path) || commitOf(repo, `refs/heads/${branch}`) ? 'conflict' : 'absent';
}

// The root of the checkout around a folder, its git folder, the one of its repository, and what HEAD names. Outside: no root.
function placeOf(path) {
  const args = ['--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--symbolic-full-name', 'HEAD'];
  return runGit(path, ['rev-parse', ...args], [0, 128]).stdout.split('\n');
}

// Whether this very folder is the root of a checkout. Without its `.git`, git would answer for a repository around it.
export const isRoot = (path) => placeOf(path)[0] === realpathSync(path);

// Whether this very folder is this worktree of the repository: a checkout whose git folder is the one that the repository keeps for
// this path. A repository made there, or a clone, has its own.
export function isWorktreeOf(repo, path) {
  const [top, own] = placeOf(path);
  const real = realpathSync(path);
  if (top !== real || dirname(own) !== join(realpathSync(commonOf(repo)), 'worktrees')) return false;
  return resolve(own, readFileSync(join(own, 'gitdir'), 'utf8').trim()) === join(real, '.git');
}

export const commonOf = (path) => git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);

export function mainCheckout(path) {
  const [top, own, common] = placeOf(path);
  return top && own === common ? top : refuse('not-main-checkout', `${path} is not the main checkout of a repository`);
}

// To be called before every managed mutation of a worktree, with its row. Reads the folder itself, where the mutation will run.
export function assertOwned({ path, branch, state } = {}) {
  if (state !== 'owned') refuse('not-owned', `${path ?? 'no worktree'} is not recorded as owned`);
  const [top, own, common, head] = placeOf(path);
  if (!top || top !== realpathSync(path)) refuse('not-owned', `${path} is not the root of a checkout`);
  if (own === common) refuse('not-owned', `${path} is a main checkout, shared by nature`);
  if (head !== `refs/heads/${branch}`) refuse('not-owned', `${path} is on ${head}, not on ${branch}`);
}

// The commit that a session is at, in a worktree that is still its own.
export function headOf(worktree) {
  assertOwned(worktree);
  return commitOf(worktree.path, 'HEAD');
}

// How many times git has said something beside an answer that it gave, as of a folder or a ref that it has passed over: whoever
// takes such an answer for all there is looks at whether this has grown. Its words are not read: they are translated.
export let warnings = 0;
export function list(target, args, end = '\0', input = '', env = {}) {
  const done = runGit(target, args, [0], input, env);
  if (done.stderr) warnings++;
  return done.stdout.replace(/\n$/, '').split(end).filter(Boolean);
}
const DIFF = ['diff-tree', '-r', '--no-renames', '--ignore-submodules=none']; // a setting could hide one
export const changedFiles = (repo, from, to) => list(repo, [...DIFF, '--name-only', '-z', from, to]);

// The files that any commit of a range changes, one that a later commit takes out again included. Of a merge, only what it brings itself:
// of three parents or more, which `--remerge-diff` cannot read, the files that are those of none of them. A file in the way of a folder
// has a name in the trial merge of git, `<file>~<commit> (<subject>)`, that no commit holds: its own one is given. The name of a file or a
// subject may hold `~<hex> (` too: each cut is tried, the longest name first.
export const touchedFiles = (repo, from, to) => {
  const plain = ['--format=', '--no-show-signature', '--no-color', '--root', '--no-renames', '--ignore-submodules=none'];
  const read = (...which) => list(repo, ['log', ...plain, ...which, '--name-only', '-z', `${from}..${to}`]);
  const held = new Set(read('--diff-merges=separate'));
  const cuts = (name) => [...name.matchAll(/~(?=[0-9a-f]+ \()/g)].reverse().map(({ index }) => name.slice(0, index));
  const own = (name) => (held.has(name) ? name : cuts(name).find((one) => held.has(one)) ?? name);
  const names = [...read('--remerge-diff', '--max-parents=2').map(own), ...read('-c', '--min-parents=3')];
  return [...new Set(names)].filter((name) => held.has(name));
};

// The lines that hold a letter or a digit, among those that a change adds (`+`), takes out (`-`) or leaves (a space) in `file`; in
// every file without one, but for the binary ones. Without what an indent, or one more line after them, changes. Throws above 32 MB.
export function linesOf(repo, from, to, signs, file) {
  const only = file ? ['--text', '-U1000000', from, to, '--', `:(literal)${file}`] : ['-U0', from, to];
  const args = [...DIFF, '-p', '--no-ext-diff', '--no-textconv', ...only];
  const lines = runGit(repo, args, [0], '', {}, 'utf8', 2 ** 25).stdout.split('\n').filter((line) => signs.includes(line[0]));
  return lines.map((line) => line.slice(1).trim().replace(/[,;]$/, '')).filter((line) => /[\p{L}\p{N}]/u.test(line));
}

// A checkout and those of its initialised submodules, nested ones included. `whole`: one that git cannot read is not left out.
export function checkouts(path, whole) {
  const links = list(path, ['ls-files', '--stage', '-z']).filter((line) => line.startsWith('160000'));
  const folders = links.map((line) => join(path, line.slice(line.indexOf('\t') + 1)));
  const paths = folders.filter((one) => tryOr(() => readdirSync(one), []).length); // empty: not initialised
  const sound = paths.filter((one) => placeOf(one)[0] === one); // in another one, git would answer for the checkout around it
  if (whole && sound.length < paths.length) throw new Error(`git cannot read every submodule of ${path}`);
  return [path, ...sound.flatMap((one) => checkouts(one, whole))];
}

// The folders, one in fact, that git keeps for a worktree in its repository. They stay when the worktree is gone.
function keptFolders(repo, path) {
  const known = join(commonOf(repo), 'worktrees');
  const files = (existsSync(known) ? readdirSync(known) : []).map((name) => join(known, name, 'gitdir')).filter(existsSync);
  return files.filter((file) => resolve(dirname(file), readFileSync(file, 'utf8').trim()) === join(path, '.git')).map(dirname);
}

// The repositories of submodules that go away with a worktree: inside its `trees`, or kept by git for it, even after a `deinit`.
function lostRepositories(repo, path, trees) {
  const kept = keptFolders(repo, path).map((dir) => join(dir, 'modules'));
  const places = [...kept, ...trees.slice(1).map((tree) => join(tree, '.git'))];
  const folders = places.filter((place) => existsSync(`${place}/.`)); // `.git` may be a file, which names one of the first kind
  const all = folders.flatMap((dir) => [dir, ...readdirSync(dir, { recursive: true }).map((name) => join(dir, name))]);
  return all.filter((dir) => existsSync(join(dir, 'HEAD')) && existsSync(join(dir, 'objects')));
}

// Each of these settings has been seen to hide a changed or a new file from `git status`: what a closure deletes, or a check leaves
// out, must not depend on them. With the last two, nor does the mark `skip-worktree` of a file that is there.
const SHOWN = ['core.untrackedCache=false', 'core.fsmonitor=false', 'core.trustctime=true', 'core.checkStat=default',
  'core.sparseCheckout=true', 'sparse.expectFilesOutsideOfPatterns=false'].flatMap((one) => ['-c', one]);
// `dirty`: each submodule is asked for its own files.
const STATUS = [...SHOWN, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=normal', '--ignore-submodules=dirty'];

// The lines of `git status` in one checkout. The mark `assume-unchanged`, which `core.ignoreStat` puts on every file, hides a change
// too: it is taken off in a copy of the index, with its time, by which git knows what to read again.
function statusOf(tree, status = STATUS) {
  const marked = list(tree, ['ls-files', '-v', '-z']).filter((line) => /^[a-z]/.test(line)).map((line) => line.slice(2));
  if (!marked.length) return list(tree, status);
  const folder = mkdtempSync(join(tmpdir(), 'jorch-index-'));
  try {
    const copy = { GIT_INDEX_FILE: join(folder, 'index') };
    spawnSync('cp', ['-p', git(tree, ['rev-parse', '--path-format=absolute', '--git-path', 'index']), copy.GIT_INDEX_FILE]);
    git(tree, ['update-index', '-z', '--no-assume-unchanged', '--stdin'], marked.join('\0'), copy);
    return list(tree, status, '\0', '', copy);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// The same, with what `core.ignoreCase` hides: a new file, or a folder of new files, that has the name of a tracked one in another
// case. Not the rest of what differs without it: the ignore patterns of the repository are read as the repository reads them.
function changesIn(tree) {
  const seen = statusOf(tree);
  if (git(tree, ['config', '--type=bool', '--default=false', 'core.ignoreCase']) === 'false') return seen;
  const tracked = list(tree, ['ls-files', '-z']).map((name) => name.toLowerCase());
  const isTwin = (name) => tracked.some((one) => one === name || (name.endsWith('/') && `${one}/`.startsWith(name))); // or a submodule
  const exact = statusOf(tree, ['-c', 'core.ignoreCase=false', ...STATUS]).filter((line) => !seen.includes(line));
  return [...seen, ...exact.filter((line) => line.startsWith('?? ') && isTwin(line.slice(3).toLowerCase()))];
}

// What git ignores there and in each submodule, a folder in one name: a removal takes it away without a word.
const IGNORED = [...SHOWN, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=normal', '--ignored',
  '--ignore-submodules=all'];
export const ignoredIn = (path) => checkouts(path, false).flatMap((tree) =>
  list(tree, IGNORED).filter((line) => line.startsWith('!! ')).map((line) => join(relative(path, tree), line.slice(3))));

// What a worktree is in the middle of, by the files of its git folder, which stays when its folder is gone.
const OPERATIONS = { 'rebase-merge': 'a rebase', 'rebase-apply': 'a rebase', MERGE_HEAD: 'a merge', MERGE_AUTOSTASH: 'a merge',
  CHERRY_PICK_HEAD: 'a cherry-pick', REVERT_HEAD: 'a revert', BISECT_LOG: 'a bisect' };
export function operationsIn(repo, path) {
  const found = (name) => keptFolders(repo, path).some((dir) => existsSync(join(dir, name)));
  return [...new Set(Object.keys(OPERATIONS).filter(found).map((name) => OPERATIONS[name]))];
}

// What this one worktree and branch would lose: { files, commits }. Either of the two may be gone already. A commit of a submodule
// is lost unless a remote has it, even when nothing but the reflog names it: the trunk only holds its number. Not `whole`: the
// worktree stays, so neither these commits nor a submodule that git cannot read matter.
export function inFlight(repo, { path, branch, state }, trunk, whole = true) {
  const trees = existsSync(path) ? checkouts(path, whole) : [];
  // What a removal that was stopped has already deleted is in a commit.
  const lines = (tree) => changesIn(tree).filter((line) => state !== 'removing' || !line.startsWith(' D '));
  // `git status` says nothing of a repository made in a tracked folder, which would go with its commits.
  const above = (name) => [...name.matchAll(/\//g)].map(({ index }) => `${name.slice(0, index)}/.git`);
  const made = (tree) => [...new Set(list(tree, ['ls-files', '-z']).flatMap(above))].filter((name) => existsSync(join(tree, name)));
  const names = (tree) => [...lines(tree).map((line) => line.slice(3)), ...made(tree)];
  const files = trees.flatMap((tree) => names(tree).map((name) => join(relative(path, tree), name)));
  const entry = worktrees(repo).find((one) => one.path === path);
  const tips = [`refs/heads/${branch}`, entry?.head].map((name) => name && commitOf(repo, name)).filter(Boolean);
  const commits = list(repo, ['rev-list', `^refs/heads/${trunk}`, ...tips], '\n');
  // Nor is one that came from the remote, on none of its branches here: under a tag, or all that a shallow copy names, which does not know
  // what these branches hold; if it is older than the worktree, since nothing that the session has made is.
  const alone = ['--git-dir=.', '--work-tree=.', 'rev-list'];
  const lost = whole && entry ? lostRepositories(repo, path, trees) : [];
  // Two marks of its creation: a file written once, which a copy of the repository dates again, and the first line of its log, which git
  // drops with age, down to an empty log: the file alone then. The earlier one. When one is gone, as after a stopped removal, nothing is
  // older than 0; -1 would be no limit.
  const madeAt = (kept) => {
    const [, logged = Infinity] = /^(?:[^\t\n]*> (\d+) |$)/.exec(readFileSync(join(kept, 'logs/HEAD'), 'utf8'));
    return Math.min(statSync(join(kept, 'commondir')).mtimeMs / 1000, logged);
  };
  const old = `--min-age=${lost.length && tryOr(() => Math.floor(madeAt(keptFolders(repo, path)[0])) - 1, 0)}`;
  for (const dir of lost) {
    const names = existsSync(join(dir, 'shallow')) ? ['--all', '--reflog'] : ['--tags'];
    const known = list(dir, [...alone, '--no-walk', ...names, old], '\n').map((id) => `^${id}\n`).join('');
    const own = list(dir, [...alone, '--all', '--reflog', '--not', '--remotes', '--stdin'], '\n', known);
    commits.push(...own.map((id) => `${id} in ${dir}`));
  }
  return { files, commits };
}

// `keepBranch`: its commits stay with it, and only those of a submodule would be lost.
export function nothingInFlight(repo, row, trunk, keepBranch) {
  const { files, commits: all } = inFlight(repo, row, trunk);
  const commits = keepBranch ? all.filter((commit) => commit.includes(' in ')) : all;
  if (files.length) refuse('in-flight', `files not committed in ${row.path}: ${files.join(', ')}`);
  if (commits.length) refuse('in-flight', `commits of ${row.branch} missing from ${trunk}, or on no remote: ${commits.join(', ')}`);
}

// Worktree first, then branch. Called again after a crash, it does what is left. `--force` destroys the repositories of its
// submodules: git alone refuses any worktree that has one, and the check that allows it is the one made here.
export function removeWorktree(repo, { path, branch, state }, trunk, keepBranch) {
  if (state !== 'owned' && state !== 'removing') refuse('not-owned', `${path} is not recorded as owned`);
  // Git may have been stopped once it had deleted its own file there: put back, it lets git tell what else is left.
  const [link, [kept]] = [join(path, '.git'), keptFolders(repo, path)];
  if (state === 'removing' && kept && existsSync(path) && !existsSync(link)) writeFileSync(link, `gitdir: ${kept}\n`);
  if (existsSync(path)) assertOwned({ path, branch, state: 'owned' });
  // Without a `.gitignore` that git had already deleted, what it hides would pass for new files. One that fails leaves that refusal.
  for (const tree of state === 'removing' && existsSync(path) ? checkouts(path) : []) {
    const gone = git(tree, ['ls-files', '--deleted', '-z', '--', ':(glob)**/.gitignore']);
    tryOr(() => git(tree, ['checkout-index', '-z', '--stdin'], gone), null);
  }
  nothingInFlight(repo, { path, branch, state }, trunk, keepBranch);
  if (worktrees(repo).some((one) => one.path === path)) git(repo, ['worktree', 'remove', '--force', path]);
  if (!keepBranch && commitOf(repo, `refs/heads/${branch}`)) git(repo, ['branch', '--quiet', '-D', branch]);
}

const STREAMS = ['stdout', 'stderr'];
const MOST = 2 ** 26; // the characters that are kept of one stream

// Where the last word of a text begins: at its end when a white space ends it. Looked for from the end: `/\S+$/` takes a time that
// grows with the square of such a text.
function lastWord(text) {
  let at = text.length;
  while (at && !/\s/.test(text[at - 1])) at -= 1;
  return at;
}

// What may be quoted of an output of `execute`, before `hidden`: { stdout, stderr, notes }. Of each stream of `quoted` that was not
// read to its end, the last word is taken out: it may be the first part of a token. `notes` says so, and which stream was cut.
export function quotable(output, quoted = STREAMS) {
  const found = { stdout: output.stdout, stderr: output.stderr, notes: [] };
  for (const name of STREAMS) {
    if (output.cut?.includes(name)) found.notes.push(`${name} was cut at 64 million characters: what follows is not kept`);
    if (!quoted.includes(name) || !output.unread?.includes(name)) continue;
    const at = lastWord(found[name]);
    if (at === found[name].length) continue;
    found[name] = found[name].slice(0, at);
    found.notes.push(`${name} was not read to its end: its last word is taken out, as it may be the first part of a token`);
  }
  return found;
}

// The place that this process has among the heavy works, or null: `heavy.mjs` gives it. It is looked at around each command.
let place = null;
export const playIn = (given) => void (place = given);

// A command that cannot start gives the code null and the reason in stderr: it rejects only when the place of this process is lost. What
// the command leaves in its process group is killed, and seen gone: a server would keep the output open for ever. So is the whole group
// after `limit` ms: a command without an end then gives its answer while the reservation of its caller holds. What left the group is not
// waited for.
// `apart` false: it stays in the group of the caller, whose terminal it can then read, and nothing of the above is done to it.
// A stream longer than MOST is named in `cut`. One that was not read to its end, at the limit or 2 seconds after the exit, is named in
// `unread`, and stays as it came: it judges, and `quotable` gives what may be shown of it.
export async function execute([command, ...args], cwd, env, limit, started, input = 'ignore', apart = true) {
  place?.check();
  let group;
  const result = await new Promise((resolve, reject) => {
    const out = { stdout: '', stderr: '' };
    const child = spawn(command, args, { cwd, env, stdio: [input, 'pipe', 'pipe'], detached: apart });
    // An output too long is cut, and a lone `<` says so: no reader of a JUnit result accepts it. Its unfinished last line goes too, or
    // its last word when it has no line end: a secret that the cut splits has no form left to be known by.
    const [cut, unread] = [new Set(), new Set()];
    const add = (name) => (text) => {
      if (cut.has(name) || (out[name] += text).length <= MOST) return;
      cut.add(name);
      const line = Math.max(out[name].lastIndexOf('\n'), out[name].lastIndexOf('\r')) + 1;
      out[name] = `${out[name].slice(0, line || lastWord(out[name]))}<`;
    };
    for (const name of STREAMS) child[name].setEncoding('utf8').on('data', add(name));
    child.on('error', reject).on('close', (code, signal) => {
      const open = (out.signal ? STREAMS : [...unread]).filter((name) => !cut.has(name)); // `out.signal`: killed at the limit
      resolve({ code, signal, ...out, ...(cut.size && { cut: [...cut] }), ...(open.length && { unread: open }) });
    });
    if (child.pid) {
      group = groupOf(child.pid);
      started(group);
      place?.started(group);
    }
    const kill = () => apart && tryOr(() => process.kill(-child.pid, 'SIGKILL'), null); // it fails when nothing is left
    // Not the `timeout` of `spawn`, which keeps jorch waiting when the command does not exist.
    const late = setTimeout(() => { out.signal = 'SIGKILL, out of time'; kill(); }, limit).unref();
    child.on('exit', () => {
      clearTimeout(late);
      kill();
      setTimeout(() => STREAMS.forEach((name) => {
        if (!child[name].readableEnded) unread.add(name);
        child[name].destroy();
      }), 2000).unref();
    });
  }).catch((error) => ({ code: null, signal: null, stdout: '', stderr: error.message }));
  // Killed is not gone: a large process takes a while to free its memory. One that does not end stays in the row, and hides no result.
  const isOver = !apart || await stopGroup(group).then(() => true, () => false);
  if (isOver) place?.ended(group);
  place?.check(); // the end of a command that whoever took the turn has killed says nothing of it
  return result;
}

// Gives its owner back the rights on each folder: one that cannot be read would keep what it holds, or pass for empty.
export const ownFolders = (folder) => spawnSync('find', [folder, '-type', 'd', '!', '-perm', '-700', '-exec', 'chmod', '700', '{}', ';']);

// The owner file goes last. What cannot be removed now is left to a later call: it must not hide the result of a check.
function discard(repo, folder) {
  try {
    ownFolders(folder); // else it stays
    rmSync(join(folder, 'tree'), { recursive: true, force: true });
    runGit(repo, ['worktree', 'remove', '--force', '--force', join(folder, 'tree')], [0, 128]);
    rmSync(folder, { recursive: true, force: true });
  } catch {}
}

// The other processes of the machine that are not dead: { pid, group, start }.
const others = () => readdirSync('/proc').flatMap((name) => {
  const isOther = /^\d+$/.test(name) && Number(name) !== process.pid;
  const fields = isOther && fieldsOf(tryOr(() => readFileSync(`/proc/${name}/stat`, 'utf8'), ''));
  return fields ? [{ pid: Number(name), group: Number(fields[2]), start: fields[19] }] : [];
});
const ownGroup = () => Number(readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1).split(' ')[2]);
const kill = (pid) => tryOr(() => process.kill(pid, 'SIGKILL'), false);

// Kills all that `find` gives until it is seen gone. Read twice without a find: a process may have left a child while it was read.
async function endAll(what, find) {
  const end = performance.now() + 10_000;
  for (let gone = 0; gone < 2; ) {
    const found = find();
    found.forEach(({ pid }) => kill(pid));
    gone = found.length ? 0 : gone + 1;
    if (found.length && performance.now() > end) throw new Error(`${what} does not end, though it was killed`);
    if (found.length) await pause(10);
  }
}

// A process, as the registry keeps it.
export const stopProcess = (known) =>
  endAll(`the process ${JSON.parse(known).pid}`, () => (isAlive(known) ? [JSON.parse(known)] : []));

// The process group of a leader, as the registry keeps a process, a text. The leader may be dead already, and leave its group.
export const groupOf = (pid) => identity(pid) ?? JSON.stringify({ ...JSON.parse(identity()), pid, starttime: null });

// A group is stopped, and seen gone, but for this process if it is in it. Its leader dead, its number is still nobody else's while it
// has a member: the system gives no new process the number of a group that exists. A group of a former boot, or a living leader that
// is not the recorded one, is somebody else's.
export async function stopGroup(group) {
  const { pid, boot_id: boot } = JSON.parse(group);
  const leader = identity(pid);
  if (boot !== JSON.parse(identity()).boot_id || (leader && leader !== group)) return;
  // All at once, which no child escapes, but in the group of this process. It fails when nothing is left there that can be killed.
  const own = pid === ownGroup();
  await endAll(`the process group ${pid}`, () => (own || kill(-pid) ? others().filter((one) => one.group === pid) : []));
}

// The same for every process whose environment has a variable that `given` accepts, wherever it went, and for the group that one of
// them leads. Not for the group of somebody else that one of them is in: this process, or whoever runs it, may be there too.
export async function stopGiven(what, given) {
  const read = (pid) => tryOr(() => readFileSync(`/proc/${pid}/environ`, 'utf8'), '').split('\0'); // gone, dying, or of another user
  // Each one found, with its start, until its number is somebody else's: a process has no environment any more as soon as it dies, long
  // before it is gone, and its group outlives it.
  const marked = new Map();
  await endAll(what, () => {
    const all = others();
    for (const { pid, start } of all) {
      if (read(pid).some(given)) marked.set(pid, start);
      else if (marked.get(pid) !== start) marked.delete(pid);
    }
    return all.filter(({ pid, group }) => marked.has(pid) || marked.has(group));
  });
}

// What the checkout `name` has started was given its state folder, which no other one has: all of it is found, recorded or not, what
// has left a group on purpose too.
const stopCheckout = (name) => stopGiven(`a process of the checkout ${name}`,
  (one) => one.startsWith('JORCH_STATE_DIR=') && one.endsWith(`/checkouts/${name}/state`));

// What killed calls have left in the state folder `dir`, of any repository. Whoever takes the turn of heavy work does this first. Another
// one may do it at the same time. `held`: what the call of this living process runs is stopped too, and its checkout left to it.
export async function discardLeftovers(dir, held = null) {
  const checkouts = join(dir, 'checkouts');
  for (const name of tryOr(() => readdirSync(checkouts), [])) {
    const folder = join(checkouts, name);
    const owner = tryOr(() => JSON.parse(readFileSync(join(folder, 'owner.json'), 'utf8')), null);
    // Without an owner, it is being created or removed right now, unless that was long ago: then nothing more comes.
    if (owner && (owner.process === held || !isAlive(owner.process))) {
      if (owner.group) await stopGroup(owner.group);
      await stopCheckout(name);
      if (owner.process !== held) discard(owner.repo, folder);
    } else if (!owner) tryOr(() => Date.now() - statSync(folder).mtimeMs > 3_600_000 && rmSync(folder, { recursive: true }), null);
  }
}

// Gives `fn` a temporary checkout of `commit`, prepared unless there is no `prepare`: { path, state, pictures, run }. `pictures` is an empty
// folder beside the files, which goes with them: /pictures in the box of OpenCode. `state` is the empty state folder of what runs there: a command that `fn` starts by itself, on a terminal and without a limit of time, is given it too.
// `await run([command, ...args])` runs there and gives { code, signal, stdout, stderr }. `dir` is the state folder. The commands see
// neither the session nor the real registry.
// `interruptible`, for a checkout that the human waits for on their terminal: Ctrl+C while it is prepared stops `prepare`, whose
// group the terminal does not reach, then refuses with `interrupted`, and the checkout is removed.
export async function atCommit({ repo, dir, commit, prepare, interruptible }, fn) {
  const checkouts = join(dir, 'checkouts');
  mkdirSync(checkouts, { recursive: true, mode: 0o700 });
  await discardLeftovers(dir);
  const folder = join(checkouts, randomBytes(6).toString('hex'));
  const [path, state, pictures] = ['tree', 'state', 'pictures'].map((name) => join(folder, name));
  for (const one of [state, pictures]) mkdirSync(one, { recursive: true, mode: 0o700 });
  // With the group of the command that runs: whoever finds this call killed stops it. Renamed, so that it is never read half.
  let running;
  const own = (group) => {
    running = group;
    const file = join(folder, 'owner.json');
    writeFileSync(`${file}.new`, JSON.stringify({ process: identity(), repo, group }));
    renameSync(`${file}.new`, file);
  };
  own();
  // A limit each, so that a slow preparation takes nothing from what judges the work: 10 and 15 minutes.
  const run = (command, limit = 15 * 60_000) => {
    own(); // the former group is over: were this call killed before it records the next one, nobody would look for that one
    return execute(command, path, cleanEnv({ JORCH_STATE_DIR: state }), limit, own);
  };
  let cut = false;
  const stop = () => {
    cut = true;
    if (running) stopGroup(running).catch(() => {}); // what is left is looked for again at the end
  };
  if (interruptible) process.on('SIGINT', stop);
  try {
    git(repo, ['worktree', 'add', '--quiet', '--detach', path, commit]);
    if (prepare) {
      const output = await run(prepare, 10 * 60_000);
      const { code, signal } = output;
      const end = () => {
        const { stdout, stderr, notes } = quotable(output);
        return [(hidden(stderr).trim() || hidden(stdout).trim()).slice(-500), ...notes].join('\n');
      };
      if (code !== 0 && !cut) refuse('prepare-failed', `${prepare.join(' ')} at ${commit} (${signal ?? code}): ${end()}`);
    }
    if (cut) refuse('interrupted', 'stopped by Ctrl+C before the command started: nothing is recorded, and the checkout is removed');
    return await fn({ path, state, pictures, run });
  } finally {
    // What has left the group of its command too: a `jorch-heavy` that it has called, for instance. One that does not end keeps the checkout,
    // which a later call removes: it must not hide the result.
    if (await stopCheckout(basename(folder)).then(() => true, () => false)) discard(repo, folder);
    process.off('SIGINT', stop); // last: a second Ctrl+C must not cut the removal short
  }
}

// The lines of a text, each with its end.
const lines = (text) => text.split(/(?<=\n)/);
const ENTRY = /^[-*+] /;
// A line of a new entry: its first one, one that goes on with it, or a blank one. Two spaces at least: with one, `## x` is a heading.
const OF_ENTRY = /^(?:(?:[-*+] |  |\t)[^\n]*|[ \t\r]*)\n$/;
const BLANK = /^[ \t\r]*\n$/;

// The text of a changelog when all that `head` has done to `base` is to add entries at the top of one section, which `trunk` has
// too: `trunk` with these entries there. Null otherwise. No tool compares the lines: an entry could go under another one without a word.
// Refused too, on purpose: a new blank line between the heading and the entry, a paragraph between the heading and the first entry,
// a new line of an entry that is not indented.
function withEntries(base, trunk, head) {
  let before = '';
  let under = false; // the last line that is not blank is a heading
  for (const line of [...lines(base), '']) {
    const after = base.slice(before.length);
    // The top of a section, and all that `head` has more than `base` is there.
    if (under && !BLANK.test(line) && head.startsWith(before) && head.endsWith(after)) {
      const added = head.slice(before.length, head.length - after.length);
      const held = new Set(lines(trunk).map((one) => one.replace(/\r?\n$/, '')));
      const fits = ENTRY.test(added) && lines(added).every((one) => OF_ENTRY.test(one))
        // The section is the same: nothing has changed above, and it still has an entry. Its heading alone would not tell it apart.
        && trunk.startsWith(before) && ENTRY.test(trunk.slice(before.length))
        && !lines(added).some((one) => ENTRY.test(one) && held.has(one.replace(/\r?\n$/, '')));
      return fits ? before + added + trunk.slice(before.length) : null;
    }
    if (!BLANK.test(line)) under = line.startsWith('#');
    before += line;
  }
  return null;
}

// By path, one character for each byte, the blob of each file of a commit.
function blobsAt(repo, commit) {
  const { stdout } = runGit(repo, ['ls-tree', '-r', '-z', '--full-tree', commit], [0], '', {}, 'latin1');
  return new Map(stdout.split('\0').filter(Boolean).map((entry) => {
    const tab = entry.indexOf('\t');
    return [entry.slice(tab + 1), entry.slice(0, tab).split(' ')[2]];
  }));
}

// The tree of a merge with conflicts that jorch solves: each one in a `CHANGELOG.md`, for new entries alone. Null for any other.
// `tree`: the one of git. `info`: a field for each stage of each file in conflict; `messages`: what git says of the merge.
function solved({ repo, expected, head: tip }, tree, info, messages) {
  const files = new Map(); // by path, the mode and the blob of each stage: 1 the base, 2 the trunk, 3 the head
  for (const field of info) {
    const [, mode, id, stage, path] = /^(\d+) (\w+) (\d)\t([^]*)$/.exec(field);
    files.set(path, Object.assign(files.get(path) ?? {}, { [stage]: { mode, id } }));
  }
  const types = []; // of each message: the number of its paths, the paths, its type, its text
  for (let at = 0; at < messages.length - 1; at += Number(messages[at]) + 3) types.push(messages[at + Number(messages[at]) + 1]);
  const usable = ([path, { 1: base, 2: trunk, 3: head }]) => path.split('/').at(-1) === 'CHANGELOG.md'
    && isUtf8(Buffer.from(path, 'latin1')) // else it would be written elsewhere
    && base && trunk && head && base.mode === trunk.mode && base.mode === head.mode;
  // A conflict may name no file: the list is then empty, or another one stands beside the changelog, which only its type tells.
  const known = types.every((type) => type === 'Auto-merging' || type === 'CONFLICT (contents)');
  if (!files.size || !known || ![...files].every(usable)) return null;
  // By its detection of renames, git may list under a path the stages of another one, and say no more: each stage must be what its
  // own commit has at that very path, the first one in every merge base.
  const bases = git(repo, ['merge-base', '--all', expected, tip]).split('\n');
  const sides = [bases, [expected], [tip]].map((commits) => commits.map((commit) => blobsAt(repo, commit)));
  const inPlace = ([path, stages]) => sides.every((held, side) => held.every((blobOf) => blobOf.get(path) === stages[side + 1].id));
  if (![...files].every(inPlace)) return null;
  const texts = blobs(repo, [...files.values()].flatMap((stages) => [stages[1].id, stages[2].id, stages[3].id]));
  const merged = [...files].map(([path, stages], index) => {
    const text = withEntries(...texts.slice(3 * index, 3 * index + 3));
    return text && { path: Buffer.from(path, 'latin1').toString(), mode: stages[1].mode, text: Buffer.from(text, 'latin1') };
  });
  return merged.every(Boolean) ? treeWith(repo, tree, merged) : null;
}

// Creates the merge commit and returns it. No reference moves and no checkout is touched.
export function prepareMerge({ repo, expected, head, run, session, attempt }) {
  const args = ['merge-tree', '--write-tree', '-z', expected, head];
  // One character for each byte: a path that is not UTF-8 is told apart.
  const { status, stdout } = runGit(repo, args, [0, 1], '', {}, 'latin1');
  let [tree, ...fields] = stdout.split('\0');
  if (status === 1) {
    const end = fields.indexOf(''); // after the files, the messages
    const info = fields.slice(0, end);
    tree = solved({ repo, expected, head }, tree, info, fields.slice(end + 1));
    const files = [...new Set(info.map((field) => Buffer.from(field.slice(field.indexOf('\t') + 1), 'latin1').toString()))];
    if (!tree) refuse('merge-conflict', `${head} conflicts with the trunk in: ${files.join(', ')}`);
  }
  // True of a head without work, already merged, or whose changes came by another commit: git would make an empty merge.
  if (tree === git(repo, ['rev-parse', `${expected}^{tree}`])) refuse('nothing-to-merge', `${head} brings nothing to the trunk`);
  const [of, id] = run ? ['Run', run] : ['Session', session]; // a framing has no run
  const message = `Merge ${of.toLowerCase()} ${id}\n\nJorch-${of}: ${id}\nJorch-Attempt: ${attempt}\n`;
  return git(repo, ['commit-tree', tree, '-p', expected, '-p', head, '-F', '-'], message);
}

// The content of each blob, by one call of git, one character for each byte: none is lost on the way back.
export function blobs(repo, ids) {
  const input = ids.map((id) => `${id}\n`).join('');
  const { stdout } = runGit(repo, ['cat-file', '--batch'], [0], input, {}, 'latin1');
  let at = 0;
  return ids.map(() => {
    const start = stdout.indexOf('\n', at) + 1;
    at = start + Number(stdout.slice(at, start).split(' ')[2]) + 1; // `<id> blob <size>`, then the content and a line feed
    return stdout.slice(start, at - 1);
  });
}

// The tree of `from` with files added or replaced, one or several, built in an index of its own: no checkout and no index is
// touched. `mode` of a file: the one of a plain file when it is left out. `text`: a string, or the bytes as they are.
function treeWith(repo, from, files) {
  const folder = mkdtempSync(join(tmpdir(), 'jorch-index-'));
  try {
    const run = (args, input) => git(repo, args, input, { GIT_INDEX_FILE: join(folder, 'index') });
    run(['read-tree', from]);
    for (const file of files) {
      const blob = run(['hash-object', '-w', '--stdin'], file.text);
      run(['update-index', '--add', '--cacheinfo', `${file.mode ?? '100644'},${blob},${file.path}`]);
    }
    return run(['write-tree']);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// A commit on top of `expected` that adds or replaces files.
export function addFile({ repo, expected, path, text, files = [{ path, text }], message }) {
  return git(repo, ['commit-tree', treeWith(repo, expected, files), '-p', expected, '-F', '-'], message);
}

export function checkTrunkFree(repo, trunk) {
  const holder = worktrees(repo).find((one) => one.branch === trunk);
  if (holder) refuse('trunk-checked-out', `${trunk} is checked out in ${holder.path}, which would go stale`);
}

// Moves the trunk to the prepared commit, or refuses. Synchronous: it runs inside the transaction that checks the rights.
export function land({ repo, trunk, commit, expected }) {
  checkTrunkFree(repo, trunk);
  try {
    git(repo, ['update-ref', '-m', 'jorch: integrate', `refs/heads/${trunk}`, commit, expected]);
  } catch (error) {
    if (commitOf(repo, `refs/heads/${trunk}`) !== expected) refuse('trunk-moved', `${trunk} is no longer at ${expected}`);
    throw error;
  }
}

// `merge`: the commit recorded before landing, or null. A head still at the base of its worktree has no work to find.
// `unknown`: git cannot say, which is none of the others.
export const observeMerge = ({ repo, trunk, base, head, merge }) =>
  tryOr(() => {
    if (isAncestor(repo, merge, `refs/heads/${trunk}`)) return 'done';
    return head !== base && isAncestor(repo, head, `refs/heads/${trunk}`) ? 'conflict' : 'absent';
  }, 'unknown');
