// Installs a commit of jorch in the folder that the commands run from, while its sessions work. The code installed looks, and takes the
// files of the commit apart; the code of that commit does the rest, since it alone knows its schema and its hooks.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  HOOKS, Refusal, UPDATE_DELAY, UsageError, VERSION, cleanEnv, git, heldOf, oneLine, quoted, refuse, runGit, shellQuote, stateDir, tryOr,
  wayBack,
} from './config.mjs';
import { useUpdate, yesToUpdate } from './gates-about.mjs';
import { changedFiles, commitOf, isAncestor, list } from './git.mjs';
import { holds, identity, isAlive } from './hold.mjs';
import { prove } from './pending.mjs';
import { isUnderWay } from './push.mjs';
import { SCHEMA, caller, checkOrchestrator, notify, openRegistry } from './registry.mjs';

const ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const ENDS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const short = (commit) => commit.slice(0, 12);
const OPEN = "state NOT IN ('relieved', 'closed')";

const lockOf = (folder) => resolve(folder, git(folder, ['rev-parse', '--git-path', 'index.lock']));

// The commit that `name` gives in the folder, and the one that is there: { commit, from }.
function look(folder, name) {
  const at = shellQuote(folder);
  const top = tryOr(() => git(folder, ['rev-parse', '--show-toplevel']), null);
  if (top !== folder) refuse('no-checkout', `${folder} is not the folder of a git clone of jorch: take it as the guide says`);
  const changed = list(folder, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', 'HEAD']);
  const lock = lockOf(folder);
  const locked = existsSync(lock);
  if (changed.length || locked) {
    const said = [changed.length && `files changed in ${folder}: ${changed.join(', ')}`, locked && `git is at work there, or was killed: ${lock}`];
    const ways = [locked && `if no git runs there, rm ${shellQuote(lock)}`, `to lose what was changed, git -C ${at} restore --staged --worktree .`];
    refuse('changed-files', `${said.filter(Boolean).join('; ')}. Then ${ways.filter(Boolean).join('; ')}`);
  }
  const commit = tryOr(() => commitOf(folder, name), null);
  if (!commit) {
    // In a clone that is whole, a depth would cut its history, and the one of every worktree on it.
    const depth = git(folder, ['rev-parse', '--is-shallow-repository']) === 'true' ? '--depth 1 ' : '';
    const other = `For a branch or a commit: git -C ${at} fetch origin <the branch>, then give FETCH_HEAD, or that commit`;
    refuse('unknown-commit', `git does not know ${name} in ${folder}. For a tag: git -C ${at} fetch ${depth}origin tag ${shellQuote(name)}. ${other}`);
  }
  return { commit, from: git(folder, ['rev-parse', 'HEAD']) };
}

// `act(dir)` with the files of a commit in a folder of their own, which goes at the end. One that was killed has left its own.
async function apart(folder, commit, act) {
  const [state, mine] = [stateDir(), `update-${process.pid}`];
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const remove = (name) => rmSync(join(state, name), { recursive: true, force: true });
  const left = readdirSync(state).filter((name) => /^update-\d+$/.test(name) && !(name !== mine && identity(Number(name.slice(7)))));
  left.forEach(remove);
  const dir = join(state, mine);
  mkdirSync(dir, { mode: 0o700 });
  try {
    const { stdout: input } = runGit(folder, ['archive', '--format=tar', commit], [0], '', {}, 'buffer');
    const { status, stderr, error } = spawnSync('tar', ['-x', '-C', dir], { input, env: cleanEnv(), encoding: 'utf8' });
    if (status !== 0) refuse('no-files', `the files of ${short(commit)} cannot be written in ${dir}: ${error?.message ?? oneLine(stderr)}`);
    const none = `${short(commit)} has no jorch update: "Update jorch" in docs/getting-started.md says how to go back`;
    if (!existsSync(join(dir, 'src/commands/update.mjs'))) refuse('older-version', none);
    return await act(join(dir, 'src/cli.mjs'));
  } finally {
    remove(mine);
  }
}

// ---- The question ----

// What `jorch gate ask update` asks: { commit, question }.
export async function proposal(registry, actor, name) {
  checkOrchestrator(registry, actor);
  const { commit, from } = look(ROOT, name);
  const line = await apart(ROOT, commit, (cli) =>
    spawnSync(process.execPath, [cli, 'version'], { cwd: '/', env: cleanEnv(), encoding: 'utf8', timeout: 30_000 }));
  const [, version, ...numbers] = /^jorch (\S+), schema (\d+) of the registry, hooks (\d+)\n$/.exec(line.stdout) ?? [];
  if (!version) refuse('bad-version', `jorch version does not answer in ${short(commit)}: ${oneLine(line.error?.message ?? line.stderr).slice(-500)}`);
  const [schema, hooks] = numbers.map(Number);
  if (schema < SCHEMA) refuse('older-version', `${short(commit)} knows schema ${schema}, and the registry is at ${SCHEMA}: it cannot read it`);
  const count = (range) => Number(git(ROOT, ['rev-list', '--count', range]));
  const log = (...args) => git(ROOT, ['log', '--format=%s', ...args]).split('\n').map((title) => oneLine(title).slice(0, 100)).join('\n');
  // In a shallow clone, whose history is cut, nothing tells how far the two commits are from each other.
  const linked = isAncestor(ROOT, from, commit) || runGit(ROOT, ['merge-base', from, commit], [0, 1]).status === 0;
  const [added, lost] = linked ? [`${from}..${commit}`, `${commit}..${from}`].map(count) : [];
  const brings = !linked ? `The commit installed is ${short(from)}. The history here is cut, and does not say what is between the two.`
    : from === commit ? 'This commit is in the folder already.'
      : `Commits since the one installed, ${short(from)}: ${added}${added ? `. The newest:\n${quoted(log('--first-parent', '-10', `${from}..${commit}`))}` : ''}`;
  const open = registry.all(`SELECT * FROM session WHERE ${OPEN} ORDER BY rowid`);
  const old = open.filter((row) => !(row.hooks >= hooks)).map(({ address }) => address);
  const question = [
    `Update jorch to ${short(commit)}, version ${version}?\n${quoted(log('-1', commit))}`, brings,
    lost && `Commits installed now that it does not have: ${lost}.`,
    `Open sessions, none of which is stopped: ${open.length}.`,
    schema > SCHEMA && `The registry goes from schema ${SCHEMA} to ${schema}: update first what reads it, such as the console.`,
    old.length && `Its hooks are new. To act again, each of these needs its window closed, then a resume: ${old.join(', ')}.`,
  ].filter(Boolean).join('\n');
  return { commit, question };
}

// ---- The code installed ----

// Opens nothing that would upgrade the registry, even when the folder has the code of the commit already, after a crash.
export async function update(name) {
  const [{ commit }, actor] = [look(ROOT, name), caller()];
  if (actor.session) {
    const registry = openRegistry({ upgrades: false });
    prove(registry);
    yesToUpdate(registry, actor, commit);
    registry.close();
  }
  await apart(ROOT, commit, async (cli) => {
    // A contract between versions: every later one must take this call, with these words, and answer by its exit code.
    const child = spawn(process.execPath, [cli, 'update', commit, '--into', ROOT], { stdio: 'inherit' });
    for (const signal of Object.keys(ENDS)) process.on(signal, () => child.kill(signal)); // then the files go
    const [code, signal] = await once(child, 'exit');
    process.exitCode = code ?? ENDS[signal] ?? 1;
  });
}

// ---- The code of the commit ----

// What an update would cut or lose, in words. Read before the steps of the schema: a column that a later one adds is not there yet.
function underWay(tx, dir) {
  if (!tx.get("SELECT 1 FROM sqlite_schema WHERE name = 'session'")) return []; // jorch has never run
  const named = (sql, name) => tx.all(sql).filter(holds).map(name);
  const removed = tx.all('SELECT * FROM session WHERE holder IS NOT NULL AND deadline IS NULL').filter(({ holder }) => isAlive(holder));
  const pushes = tryOr(() => readdirSync(join(dir, 'push')), []).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5));
  return [
    ...named('SELECT * FROM session', ({ address }) => `the start of ${address}, or what clears a failed one`),
    ...named('SELECT task.*, session FROM task JOIN run ON run.id = run', ({ session }) => `a check of ${session}, or what OpenCode writes for it`),
    ...named('SELECT integration.*, run.session AS runner FROM integration LEFT JOIN run ON run.id = run',
      ({ session, runner }) => `a merge of ${session ?? runner}`),
    ...removed.map(({ address }) => `the removal of the worktree of ${address}`),
    ...pushes.filter((name) => isUnderWay(heldOf(dir, name), Date.now())).map((name) => `a push of ${name}`),
  ];
}

const SHEETS = { framing: 'frame', orchestrator: 'orchestrate' };
// Tells each session at work that its sheet has changed, once for each commit. Installed over itself, after a crash: nobody knows which have.
function tellSheets(tx, folder, from, commit) {
  const at = (id, file) => tryOr(() => git(folder, ['rev-parse', '--verify', '--quiet', `${id}:${file}`]), null);
  for (const { address, type } of tx.all("SELECT * FROM session WHERE state = 'active' ORDER BY rowid").filter((row) => isAlive(row.process))) {
    const file = `.claude/commands/${SHEETS[type] ?? type}.md`;
    const last = tx.get("SELECT object FROM notice WHERE kind = 'updated' AND recipient = ? ORDER BY id DESC", address)?.object;
    if (last === short(commit) || from !== commit && at(from, file) === at(commit, file)) continue;
    tx.run("UPDATE notice SET handled = 1 WHERE kind = 'updated' AND recipient = ?", address);
    const what = `jorch is updated to ${short(commit)}, and your session sheet ${from === commit ? 'may have' : 'has'} changed`;
    notify(tx, address, 'updated', short(commit), what, `read ${join(folder, file)} whole: it replaces the one that you loaded`);
  }
}

// Moves the folder, and puts it back. git ends well even where it could not write a file, and believes the dates and the marks of its index:
// after each move, every file is read, against a new index of the commit. Those are made before the first move, since a full disk would
// take none after it.
function mover(folder, commit) {
  const index = (id) => ({ GIT_INDEX_FILE: join(ROOT, `index-${id}`) });
  const there = (name) => tryOr(() => Boolean(lstatSync(join(folder, name))), false);
  const top = (name) => (name.includes('/') && !there(dirname(name)) ? top(dirname(name)) : name); // the first folder that is missing too
  // Not `--short`: where a tag has the name of the branch, it gives `heads/<name>`, which `git switch` refuses.
  const branchOf = () => runGit(folder, ['symbolic-ref', '--quiet', 'HEAD'], [0, 1]).stdout.trim().replace(/^refs\/heads\//, '');
  const place = () => ({ branch: branchOf(), id: git(folder, ['rev-parse', 'HEAD']) });
  // What is not as it must be.
  const wrong = ({ branch, id }) => {
    const differing = (args, env) =>
      git(folder, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', ...args], '', env).split('\0').filter(Boolean);
    const now = place();
    const head = now.branch === branch && now.id === id ? [] : ['HEAD'];
    return [...new Set([...head, ...differing(['--cached', id]), ...differing([], index(id))])];
  };
  const move = (to, ...how) => {
    const args = ['-c', 'core.hooksPath=/dev/null', 'switch', '--quiet', ...how, ...(to.branch ? [to.branch] : ['--detach', to.id])];
    const said = runGit(folder, args).stderr.trim();
    const names = wrong(to);
    if (names.length) throw new Error(`git has not put the whole of ${short(to.id)} in ${folder}: ${names.join(', ')}${said && `: ${said}`}`);
  };

  const former = place();
  for (const id of [former.id, commit]) git(folder, ['read-tree', id], '', index(id));
  const hidden = wrong(former);
  const way = `To make git see them: git -C ${shellQuote(folder)} read-tree HEAD`;
  if (hidden.length) refuse('changed-files', `files changed in ${folder}, which git does not see: ${hidden.join(', ')}. ${way}`);
  const made = [...new Set(changedFiles(folder, former.id, commit).filter((name) => !there(name)).map(top))];
  return {
    go: () => move({ branch: '', id: commit }),
    // Returns nothing once all is as before, else why it is not, and the commands of git that do it: jorch itself may not load.
    back() {
      try {
        move(former, '--discard-changes');
        for (const name of made) rmSync(join(folder, name), { recursive: true, force: true }); // git forgets them when its move is cut
        return '';
      } catch (error) {
        const left = made.filter(there);
        if (!left.length && !tryOr(() => wrong(former), [error]).length) return ''; // git refuses, and nothing had moved
        const [at, lock] = [shellQuote(folder), tryOr(() => lockOf(folder), '')];
        const ways = [
          existsSync(lock) && `if no git runs there, rm ${shellQuote(lock)}`,
          `git -C ${at} switch --discard-changes ${former.branch ? shellQuote(former.branch) : `--detach ${former.id}`}`,
          left.length && `git --literal-pathspecs -C ${at} clean -fdx -- ${left.map(shellQuote).join(' ')}`,
        ];
        return `${error.message}. Once the cause is gone: ${ways.filter(Boolean).join('; then ')}`;
      }
    },
  };
}

// All in one transaction, the move of the folder last: the former code meets a newer registry only once its own is replaced.
function attempt(registry, actor, commit, folder) {
  let [moves, stuck] = [null, '']; // `moves`: once the folder is about to move
  const packed = (id) => tryOr(() => JSON.parse(git(folder, ['cat-file', 'blob', `${id}:package.json`])), {});
  try {
    return registry.write(actor, 'update', (tx, event) => {
      const waits = underWay(tx, registry.dir);
      if (waits.length) throw Object.assign(new Error('under way'), { waits });
      const { from } = look(folder, commit);
      const { from: schema, copy } = tx.upgrade();
      tellSheets(tx, folder, from, commit);
      useUpdate(tx, commit);
      Object.assign(event, { object: commit, detail: { from, to: commit, schemas: [schema, SCHEMA] } });
      const [was, is] = [packed(from), packed(commit)];
      const old = tx.all(`SELECT * FROM session WHERE ${OPEN} AND ifnull(hooks, 0) < ? ORDER BY rowid`, HOOKS);
      const link = from === commit ? 'If a command of this version is not found' : JSON.stringify(was.bin) !== JSON.stringify(is.bin)
        && 'The commands of this version are not the same';
      return [
        `jorch ${was.version} is updated to ${VERSION}, commit ${short(commit)}: the next command of each session runs it.`,
        copy ? `The registry goes from schema ${schema} to ${SCHEMA}. Its copy of before: ${copy}` : `The registry is at schema ${SCHEMA}.`,
        old.length > 0 && 'Its hooks are new, and these sessions can do nothing before they are resumed:',
        ...old.map((row) => `${row.address} ${row.name}: ${wayBack(row)}`),
        link && `${link}: npm link once more, in ${folder}`,
      ].filter(Boolean).join('\n');
    }, {
      yes: (tx) => yesToUpdate(tx, actor, commit),
      last: () => {
        moves = mover(folder, commit);
        moves.go();
      },
      undo: () => (stuck = moves?.back() ?? ''),
    });
  } catch (error) {
    if (error instanceof Refusal || error.waits || isBusy(error)) throw error;
    return refuse('update-failed', `${error.message}. ${stuck ? `The folder could not be put back, and nothing else is changed: ${stuck}` : 'Nothing is changed'}`);
  }
}
const isBusy = ({ errcode }) => (errcode & 255) === 5; // SQLITE_BUSY and its kin

export async function install(commit, folder) {
  if (folder === ROOT) throw new UsageError('--into is for the code of another commit: jorch update <commit>');
  // Asked to stop, it does so between two looks, never between the move of the folder and the end of the transaction.
  for (const [signal, code] of Object.entries(ENDS)) process.on(signal, () => process.exit(code));
  const [actor, said, end] = [caller(), new Set(), performance.now() + UPDATE_DELAY];
  let registry;
  for (;; await pause(1000)) { // no lock is held meanwhile: what is under way can end
    let waits;
    try {
      registry ??= openRegistry({ upgrades: false, timeout: 2000 });
      return attempt(registry, actor, commit, folder);
    } catch (error) {
      waits = error.waits ?? (isBusy(error) ? ['a process that reads the registry, or writes in it'] : null);
      if (!waits) throw error;
    }
    if (performance.now() >= end) refuse('in-progress', `still under way after 60 minutes: ${waits.join('; ')}. Nothing is changed: run it again later`);
    for (const one of waits.filter((it) => !said.has(it))) {
      said.add(one);
      console.error(`waits for ${one}`);
    }
  }
}
