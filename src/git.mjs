// Everything jorch does to a repository. This module knows nothing of the registry: callers pass the values of its rows.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv, git, refuse, runGit, tryOr } from './config.mjs';
import { identity, isAlive } from './hold.mjs';

// The commit that a name stands for, null when there is none.
export const commitOf = (target, name) =>
  runGit(target, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], [0, 1]).stdout.trim() || null;

export function isAncestor(repo, commit, name) {
  if (!commit || !commitOf(repo, commit)) return false; // a commit that git has cleaned up was on no branch
  return runGit(repo, ['merge-base', '--is-ancestor', commit, name], [0, 1]).status === 0;
}

const worktrees = (repo) =>
  git(repo, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const value = (key) => new RegExp(`(?:^|\0)${key} ([^\0]*)`).exec(entry)?.[1];
      const [path, branch] = [value('worktree'), value('branch')?.replace('refs/heads/', '')];
      return { path, head: value('HEAD'), branch, making: value('locked') === 'initializing' }; // a git still fills the folder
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

export const list = (target, args, end = '\0', input = '') => git(target, args, input).split(end).filter(Boolean);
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
function checkouts(path, whole) {
  const links = list(path, ['ls-files', '--stage', '-z']).filter((line) => line.startsWith('160000'));
  const folders = links.map((line) => join(path, line.slice(line.indexOf('\t') + 1)));
  const paths = folders.filter((one) => tryOr(() => readdirSync(one), []).length); // empty: not initialised
  const sound = paths.filter((one) => placeOf(one)[0] === one); // in another one, git would answer for the checkout around it
  if (whole && sound.length < paths.length) throw new Error(`git cannot read every submodule of ${path}`);
  return [path, ...sound.flatMap((one) => checkouts(one, whole))];
}

// The folders, one in fact, that git keeps for a worktree in its repository. They stay when the worktree is gone.
function keptFolders(repo, path) {
  const known = join(git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']), 'worktrees');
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
    return git(tree, status, '', copy).split('\0').filter(Boolean);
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

// Never rejects: a command that cannot start gives the code null and the reason in stderr. What it leaves in its process group is
// killed: a server would keep the output open for ever. So is the whole group after `limit` ms: a command without an end then
// gives its answer while the reservation of its caller holds. What left the group is not waited for, and ends with its session.
// `apart` false: it stays in the group of the caller, whose terminal it can then read, and nothing of the above is done to it.
export const execute = ([command, ...args], cwd, env, limit, started, input = 'ignore', apart = true) =>
  new Promise((resolve, reject) => {
    const out = { stdout: '', stderr: '' };
    const child = spawn(command, args, { cwd, env, stdio: [input, 'pipe', 'pipe'], detached: apart });
    // An output too long is cut, and a lone `<` says so: no reader of a JUnit result accepts it.
    const isLong = (text) => text.length > 2 ** 26;
    const add = (name) => (text) => isLong(out[name]) || (isLong((out[name] += text)) && (out[name] += '<'));
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', add(name));
    child.on('error', reject).on('close', (code, signal) => resolve({ code, signal, ...out }));
    if (child.pid) started(identity(child.pid)); // the leader of its group
    const kill = () => apart && tryOr(() => process.kill(-child.pid, 'SIGKILL'), null); // it fails when nothing is left
    // Not the `timeout` of `spawn`, which keeps jorch waiting when the command does not exist.
    const late = setTimeout(() => { out.signal = 'SIGKILL, out of time'; kill(); }, limit).unref();
    child.on('exit', () => {
      clearTimeout(late);
      kill();
      setTimeout(() => [child.stdout, child.stderr].forEach((stream) => stream.destroy()), 2000).unref();
    });
  }).catch((error) => ({ code: null, signal: null, stdout: '', stderr: error.message }));

// The owner file goes last. What cannot be removed now is left to a later call: it must not hide the result of a check.
function discard(repo, folder) {
  try {
    spawnSync('find', [folder, '-type', 'd', '!', '-perm', '-700', '-exec', 'chmod', '700', '{}', ';']); // else it stays
    rmSync(join(folder, 'tree'), { recursive: true, force: true });
    runGit(repo, ['worktree', 'remove', '--force', '--force', join(folder, 'tree')], [0, 128]);
    rmSync(folder, { recursive: true, force: true });
  } catch {}
}

async function endGroup(pid) {
  for (const end = Date.now() + 10_000; tryOr(() => process.kill(-pid, 'SIGKILL'), false); await pause(10)) {
    if (Date.now() > end) throw new Error(`the process group ${pid}, left by a killed call, does not end`);
  }
}

// The group of the command that a killed call was running is stopped, and seen gone. Its leader dead, its number is still nobody
// else's while it has a member: the system gives no new process the number of a group that exists. A group of a former boot, or
// a living leader that is not the recorded one, is somebody else's.
async function stopGroup(group) {
  const { pid, boot_id: boot } = JSON.parse(group);
  const leader = identity(pid);
  if (boot !== JSON.parse(identity()).boot_id || (leader && leader !== group)) return;
  await endGroup(pid);
}

// A call killed between the start of a command and its record leaves a group that its folder does not name. What the checkout `name`
// has started was given its state folder, which no other one has: all of it is found, what has left a former group on purpose too.
function unrecordedGroups(name) {
  const read = (pid, file) => tryOr(() => readFileSync(`/proc/${pid}/${file}`, 'utf8'), ''); // gone, or of another user
  const given = (one) => one.startsWith('JORCH_STATE_DIR=') && one.endsWith(`/checkouts/${name}/state`);
  const found = readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && read(pid, 'environ').split('\0').some(given));
  return new Set(found.map((pid) => Number(read(pid, 'stat').split(') ').at(-1).split(' ')[2])).filter(Boolean));
}

// What killed calls have left in the state folder `dir`, of any repository. Whoever takes the turn of heavy work does this first.
export async function discardLeftovers(dir) {
  const checkouts = join(dir, 'checkouts');
  for (const name of tryOr(() => readdirSync(checkouts), [])) {
    const folder = join(checkouts, name);
    const owner = tryOr(() => JSON.parse(readFileSync(join(folder, 'owner.json'), 'utf8')), null);
    // Without an owner, it is being created or removed right now, unless that was long ago: then nothing more comes.
    if (owner && !isAlive(owner.process)) {
      if (owner.group) await stopGroup(owner.group);
      else for (const pid of unrecordedGroups(name)) await endGroup(pid);
      discard(owner.repo, folder);
    } else if (!owner) tryOr(() => Date.now() - statSync(folder).mtimeMs > 3_600_000 && rmSync(folder, { recursive: true }), null);
  }
}

// Gives `fn` a temporary checkout of `commit`, prepared: { path, run }. `await run([command, ...args])` runs there and gives
// { code, signal, stdout, stderr }. `dir` is the state folder. The commands see neither the session nor the real registry.
export async function atCommit({ repo, dir, commit, prepare }, fn) {
  const checkouts = join(dir, 'checkouts');
  mkdirSync(checkouts, { recursive: true, mode: 0o700 });
  await discardLeftovers(dir);
  const folder = join(checkouts, randomBytes(6).toString('hex'));
  const [path, state] = [join(folder, 'tree'), join(folder, 'state')];
  mkdirSync(state, { recursive: true, mode: 0o700 });
  // With the group of the command that runs: whoever finds this call killed stops it. Renamed, so that it is never read half.
  const own = (group) => {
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
  try {
    git(repo, ['worktree', 'add', '--quiet', '--detach', path, commit]);
    const { code, signal, stdout, stderr } = await run(prepare, 10 * 60_000);
    const end = (stderr.trim() || stdout.trim()).slice(-500);
    if (code !== 0) refuse('prepare-failed', `${prepare.join(' ')} at ${commit} (${signal ?? code}): ${end}`);
    return await fn({ path, run });
  } finally {
    discard(repo, folder);
  }
}

// Creates the merge commit and returns it. No reference moves and no checkout is touched.
export function prepareMerge({ repo, expected, head, run, session, attempt }) {
  const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', expected, head];
  const { status, stdout } = runGit(repo, args, [0, 1]);
  const [tree, ...files] = stdout.split('\0').filter(Boolean);
  if (status === 1) refuse('merge-conflict', `${head} conflicts with the trunk in: ${files.join(', ')}`);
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

// A commit on top of `expected` that adds or replaces files, one or several, built in an index of its own: no checkout and no
// index is touched. `mode` of a file: the one of a plain file when it is left out.
export function addFile({ repo, expected, path, text, files = [{ path, text }], message }) {
  const folder = mkdtempSync(join(tmpdir(), 'jorch-index-'));
  try {
    const run = (args, input) => git(repo, args, input, { GIT_INDEX_FILE: join(folder, 'index') });
    run(['read-tree', expected]);
    for (const file of files) {
      const blob = run(['hash-object', '-w', '--stdin'], file.text);
      run(['update-index', '--add', '--cacheinfo', `${file.mode ?? '100644'},${blob},${file.path}`]);
    }
    return run(['commit-tree', run(['write-tree']), '-p', expected, '-F', '-'], message);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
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
