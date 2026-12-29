// The trunk of a repository goes to the one remote that the human has named by its address, never by force. What that remote was seen to
// hold, what came of the last try, and what is known of the CI there (ci.mjs), are in `push/<name>.json` of the state folder:
// docs/registry.md says each key.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ciDue, ciWords, closeUnread, follow, readCi } from './ci.mjs';
import { Refusal, cleanEnv, git, heldOf, oneLine, pushOf, refuse, runGit, settingsOf, shellQuote, tryOr } from './config.mjs';
import { freedIn } from './gates.mjs';
import { commitOf, execute, isAncestor, list, touchedFiles } from './git.mjs';
import { guard, holding, obstructed, refused, said } from './guard.mjs';
import { TOOL, checkOrchestrator, notify } from './registry.mjs';
import { checkTrunk } from './repo.mjs';
import { scan } from './scan.mjs';
import { screened } from './secrets.mjs';

export const CLI = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const MINUTE = 60_000;
const [LOOK, ANSWER, RETRY, PATIENCE] = [MINUTE / 6, MINUTE / 2, 10 * MINUTE, 30 * MINUTE];
const SILENT = 'no-answer'; // of the remote or of the forge: told only once it has lasted
// What only the human can settle: `status` shows it in what waits for them.
const FOR_H = ['first-push', 'no-branch', 'taken-off', 'rewritten', 'other-address', 'same-address', 'not-private', 'signed-out',
  'no-scanner', 'no-command', 'no-access', 'bad-config'];
const ASKS_FORGE = ['not-private', 'signed-out', 'no-command']; // what only the call of a forge gives
const cliOf = (forge) => (forge === 'gitlab' ? 'glab' : 'gh');
const isInstalled = (command) => (process.env.PATH ?? '').split(':').some((dir) => existsSync(join(dir || '.', command)));

// One address without the credential that git may keep there, to be compared: nothing goes but what stands before the host, or another
// server could pass for this one. The user of ssh is no credential.
const bare = (address) =>
  address.replace(/^(https?:\/\/)[^/?#\\]*@/i, '$1').replace(/^(\w[\w+.-]*:\/\/[^/?#\\:@]*):[^/?#\\]*@/, '$1@');
// A text to be shown, whoever wrote it, without the credential of any address: when in doubt, more goes. The time is linear, however long it is.
const afterAt = (text) => text.slice(text.lastIndexOf('@') + 1);
export const hide = (text) => text
  .replace(/(https?:\/\/)((?:[^\s/:@]*:[^/]*)?\S*)/gi, (_, scheme, rest) => scheme + afterAt(rest))
  .replace(/(\w:\/\/[^\s/:@]*)(:[^/]*\S*)/g, (all, user, rest) => (rest.includes('@') ? `${user}@${afterAt(rest)}` : all));

// What an address names, by any way that leads there: the path has neither `.git` nor a last `/`.
function projectOf(address) {
  const url = /^(\w[\w+.-]*):\/\/(?:[^/?#\\]*@)?([^/?#\\:]*)(?::(\d+))?\/(.*)$/.exec(address);
  const short = /^(?:[^/@]*@)?([^/:]+):(?!\/\/)(.*)$/.exec(address); // git@host:path
  const [scheme, host, port, path] = url?.slice(1) ?? (short ? ['ssh', short[1], undefined, short[2]] : ['file', '', undefined, address]);
  return { scheme: scheme.toLowerCase(), host: host.toLowerCase(), port, path: path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '') };
}
const placeOf = ({ host, path }) => `${host}/${path}`.toLowerCase();
// A forge is asked at the host of the address: by another way it could be another server.
const misfit = ({ address, forge }) => {
  const { scheme, port = '443' } = projectOf(address);
  return forge !== 'none' && scheme !== 'ssh' && !(scheme === 'https' && port === '443');
};

function checkFit(label, setting) {
  const { address, forge } = setting;
  if (misfit(setting)) {
    refuse('bad-config', `${hide(address)}, for ${label} in config.json, is neither ssh nor https on port 443: ${forge} could be another server`);
  }
}

// The project that a reason is about, with its forge where the reason comes from one. It is another one once any of these has changed.
const aboutOf = ({ path: folder, trunk }, { address, forge }, code) =>
  ({ folder, trunk, address: bare(address), ...(ASKS_FORGE.includes(code) && { forge }) });
const isAnother = (about, row, setting) => {
  const now = aboutOf(row, setting, ASKS_FORGE[0]);
  return Object.entries(about ?? {}).some(([key, value]) => value && value !== now[key]);
};

const within = (repo, commit, name) => Boolean(commit && name && commitOf(repo, name)) && isAncestor(repo, commit, name);
const headOf = ({ path, trunk }) => tryOr(() => commitOf(path, `refs/heads/${trunk}`), null);

// The commits that the remote was seen to hold, and that `held`, what it holds now, lacks. Of one that git has pruned, its name alone.
function takenOff(repo, { commit, taken }, held) {
  const seen = [taken ?? []].flat();
  if (commit) seen.push(...(commitOf(repo, commit) ? list(repo, ['rev-list', `${held}..${commit}`], '\n') : [commit]));
  if (!seen.length) return [];
  const back = new Set(list(repo, ['rev-list', held], '\n'));
  return [...new Set(seen)].filter((one) => !back.has(one));
}
// The newest of `commits` that `head` has.
function newestOf(repo, commits, head) {
  const named = new Set(commits);
  return named.size ? list(repo, ['rev-list', '--topo-order', head], '\n').find((one) => named.has(one)) : undefined;
}

// Whether this file is about the folder, the trunk and the address of now: else the first push is to be made again.
export const isKnown = ({ path, trunk }, { address }, { commit, ...kept }) =>
  Boolean(commit) && kept.folder === path && kept.trunk === trunk && kept.address === bare(address);

// The page of the file, while the file is about the project of now and a forge says so.
const pageOf = (row, setting, kept) => (isKnown(row, setting, kept) && setting.forge !== 'none' ? kept.page : undefined);

// Beside, then renamed: never read half.
function keep(dir, name, value) {
  const file = join(dir, 'push', `${name}.json`);
  mkdirSync(join(dir, 'push'), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(value), { mode: 0o600 });
  renameSync(`${file}.${process.pid}`, file);
}

// The merges that T has recorded before it landed them, whether or not it could write that they have landed.
const mergesOf = (tx, repo) => tx.all(`SELECT integration.id, "merge", integration.state, plan, integration.session FROM integration
  JOIN session ON address = integration.session LEFT JOIN run ON run.id = run
  WHERE repo = ? AND "merge" IS NOT NULL AND integration.state IN ('prepared', 'integrated')`, repo);

// Of these merges: the newest in the trunk, which T sends, whether the remote was seen to hold it, and those that have landed since the
// last push and that the trunk has lost.
function sorted(repo, merges, { commit, last = 0 }, head) {
  const landed = new Set(merges.map(({ merge }) => merge));
  const newest = list(repo, ['rev-list', '--topo-order', head], '\n').find((one) => landed.has(one));
  const sent = !newest || within(repo, newest, commit);
  const lost = merges.filter(({ id, state, merge }) => state === 'integrated' && id > last && !within(repo, merge, head));
  return { newest, sent, lost };
}

// Whether the trunk of this repository leaves this machine once something lands on it, in one line for the human.
export function whereItGoes(tx, dir, row) {
  const { path: repo, trunk, label } = row;
  let setting;
  try {
    setting = pushOf(dir, label);
    if (setting) checkFit(label, setting);
  } catch (error) {
    return `Whether ${trunk} then leaves this machine cannot be said: ${hide(oneLine(error.message))}`;
  }
  if (!setting) {
    const way = 'docs/getting-started.md, "The push of the trunk"';
    return `Then ${trunk} stays on this machine: jorch does not push this repository. To have it do so: ${way}`;
  }
  const [to, kept] = [hide(setting.address), heldOf(dir, label)];
  if (!isKnown(row, setting, kept)) {
    const way = `jorch push ${label}, then jorch push ${label} --first`;
    return `Then ${trunk} stays on this machine: its first push to ${to} has not been made. You make it: ${way}.`;
  }
  const held = holding(tx, { repo }, 'push');
  if (held) return `Then ${trunk} stays on this machine for now, ${said(held)}. It is to go to ${to}.`;
  const failed = kept.why?.code;
  if (failed) return `Then ${trunk} is to leave for ${to}, where the last try failed (${failed}): jorch status says more.`;
  return `Then ${trunk} leaves for ${to}.`;
}

// ---- When: a live `wait` starts what is due, and awaits nothing ----

// `began` is there from the beginning of a try to its end: past its limit, that try was killed.
export const isUnderWay = ({ began, ends }, now) => began <= now && now < ends;
const isDue = (kept, head, now) => (kept.began ? !isUnderWay(kept, now)
  : Boolean(head) && (head !== kept.head || Math.abs(now - kept.failed) >= RETRY));

// Whether this repository has a CI to be read, on the commit of the file.
const isRead = (row, setting, kept) => Boolean(setting) && setting.forge !== 'none' && isKnown(row, setting, kept);

// What there is to start for a repository: a push, which reads too, a reading alone, or nothing.
function dueOf(dir, row, now) {
  const kept = heldOf(dir, row.label);
  if (isDue(kept, headOf(row), now)) return ['--due'];
  if (kept.began) return null; // a try is under way
  const setting = tryOr(() => pushOf(dir, row.label), null); // a wrong one stops no other look
  return isRead(row, setting, kept) && ciDue(kept.ci, kept.commit, now) ? ['--due', '--read'] : null;
}

// One look every 10 seconds for the whole machine: whoever looks dates the folder. It throws nothing, and returns what it has started.
export const startDue = (registry, now = Date.now()) => tryOr(() => {
  const folder = join(registry.dir, 'push');
  const { mtimeMs = 0 } = statSync(folder, { throwIfNoEntry: false }) ?? {};
  if (Math.abs(now - mtimeMs) < LOOK) return []; // a date to come counts as old
  const settings = settingsOf(registry.dir);
  const named = Object.keys(Object(settings.push));
  const known = registry.all('SELECT * FROM repo ORDER BY rowid');
  tryOr(() => closeUnread(registry, settings, known)); // before the return: the last repository may be the one taken out
  const rows = known.filter(({ label }) => named.includes(label));
  if (!rows.length) return [];
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  utimesSync(folder, now / 1000, now / 1000);
  const adapters = process.env.JORCH_ADAPTERS && resolve(process.env.JORCH_ADAPTERS);
  const env = cleanEnv({ JORCH_STATE_DIR: registry.dir, JORCH_ADAPTERS: adapters }); // no session: it acts as T
  const due = rows.map((row) => [row.label, tryOr(() => dueOf(registry.dir, row, now), null)]).filter(([, flags]) => flags);
  const options = { cwd: '/', env, detached: true, stdio: 'ignore' };
  for (const [label, flags] of due) spawn(process.execPath, [CLI, 'push', label, ...flags], options).on('error', () => {}).unref();
  return due.map(([label]) => label);
}, []);

// ---- What came of a try ----

const OPEN = "FROM notice WHERE kind = 'push-blocked' AND object = ? AND handled = 0";
const close = (tx, label) => tx.run("UPDATE notice SET handled = 1 WHERE kind = 'push-blocked' AND object = ?", label);

// Writes why nothing has left, and tells the orchestrator, once for each text: at once, or when a silence has lasted. A silence ends no
// other reason: `told` stays the last one told, with its notice, and `silent` says that the silence is told too. `settled` holds the codes
// that the try has seen to be over, by what only a try can ask, before it met a silence. Returns the refusal.
export function failed(registry, row, kept, { code = 'push-failed', message }, head = headOf(row), settled = new Set()) {
  const { dir } = registry;
  const { label, trunk } = row;
  const [now, text, silent, former] = [Date.now(), hide(oneLine(message)), code === SILENT, kept.why ?? {}];
  const since = former.code === code ? former.since : now;
  const news = silent ? !former.silent && now >= since + PATIENCE : former.told !== text;
  if (news) {
    registry.write(TOOL, 'push-failed', (tx, event) => {
      Object.assign(event, { object: label, detail: { code } });
      if (!silent) close(tx, label);
      const next = FOR_H.includes(code) ? 'tell the human, who alone can settle it' : 'settle it, or tell the human';
      const again = `jorch tries again at the next merge, and every 10 minutes; at once: jorch push ${label}`;
      notify(tx, 'S0', 'push-blocked', label, `${trunk} of ${label} does not leave, ${code}: ${text}`, `${next}. ${again}`);
    });
  } else if (former.silent && !silent) {
    registry.write(TOOL, 'observed', (tx, event) => { // the silence, told last, is over
      event.object = label;
      tx.run("UPDATE notice SET handled = 1 WHERE id = (SELECT max(id) FROM notice WHERE kind = 'push-blocked' AND object = ?)", label);
    });
  }
  // A silence leaves the last told reason in `told`: for `status`, its code stays beside it, with the project that it is about, until a
  // try sees there that it is over.
  const setting = tryOr(() => pushOf(dir, label), null);
  const cause = former.code === SILENT ? former.toldCode : former.code;
  const file = { folder: kept.folder, trunk: kept.trunk, address: kept.address };
  const toldFor = silent ? former.toldFor ?? file : tryOr(() => aboutOf(row, setting, code), undefined);
  const over = settled.has(cause) && !tryOr(() => isAnother(toldFor, row, setting), false);
  const toldCode = !silent ? code : over ? undefined : cause;
  const why = { code, text, since, told: silent ? former.told : text, toldCode, toldFor, silent: silent && (news || former.silent) };
  keep(dir, label, { ...kept, began: undefined, ends: undefined, head, failed: now, why });
  return new Refusal(code, text);
}

// The remote is seen to hold `commit`: only this says that a merge is pushed.
function succeeded(registry, row, setting, kept, { commit, page = pageOf(row, setting, kept) }, { head, last }) {
  const { path: folder, label, trunk } = row;
  if (commit !== kept.commit || registry.get(`SELECT 1 ${OPEN}`, label)) {
    registry.write(TOOL, 'pushed', (tx, event) => {
      Object.assign(event, { object: label, detail: { from: kept.commit ?? null, to: commit } });
      close(tx, label);
    });
  }
  const taken = isKnown(row, setting, kept) ? takenOff(folder, kept, commit) : [];
  const more = taken.length ? { taken } : {};
  // What is known of the CI is about the same project, or about none. With the forge `none`, no commit is added to it.
  // A file from before the CI was read names the commit that the reading starts at.
  const prior = isKnown(row, setting, kept) ? kept.ci ?? { commits: [{ commit: kept.commit, seen: Date.now() }] } : undefined;
  const ci = setting.forge === 'none' ? kept.ci && prior : follow(prior, commit, Date.now());
  keep(registry.dir, label, { folder, trunk, address: bare(setting.address), commit, head, last, page, ...more, ...(ci && { ci }) });
}

// ---- Each check ----

// Where git really pushes, every setting applied: the one address of the setting, that a reading leaves as it is too. Returns it as git
// has it, with its credential if there is one.
function checkAddress({ path, label }, { remote, address }) {
  const found = runGit(path, ['remote', 'get-url', '--push', '--all', remote], [0, 2, 128]).stdout.split('\n').filter(Boolean);
  const [one] = found;
  const to = found.map(hide).join(' and to ') || 'nowhere';
  const way = 'nothing leaves until both agree: the human corrects the one that is wrong';
  if (found.length !== 1 || bare(one) !== bare(address)) {
    refuse('other-address', `git pushes ${remote} of ${label} to ${to}, and config.json names ${hide(address)}: ${way}`);
  }
  const read = git(path, ['ls-remote', '--get-url', one]);
  if (read !== one) refuse('other-address', `a setting of git (insteadOf) makes ${hide(read)} of ${hide(address)}, the address of ${label}: ${way}`);
  return one;
}

// Two repositories on one trunk would block each other in turn: the one that jorch has known for longer keeps it.
function checkAlone(registry, { path, label, trunk }, address) {
  const older = registry.all('SELECT label FROM repo WHERE trunk = ? AND rowid < (SELECT rowid FROM repo WHERE path = ?)', trunk, path);
  const same = (one) => placeOf(projectOf(pushOf(registry.dir, one.label).address)) === placeOf(projectOf(address));
  const twin = older.find((one) => tryOr(() => same(one), false));
  const way = 'only one of the two can push, so the human corrects config.json';
  if (twin) refuse('same-address', `${label} names the project and the trunk that ${twin.label} pushes to already: ${way}`);
}

// The address of the files of Git LFS, given to git at each push: whatever a `.lfsconfig` or a setting says, they go where the trunk goes.
const lfsOf = (address) =>
  (/^https?:/i.test(address) ? `${address.replace(/\/+$/, '').replace(/(\.git)?$/, '.git')}/info/lfs` : address);

// Whether git-lfs could send a file: it has objects here, or can make them again from the checkout, where the commit gives it files or
// the hook that git runs starts it.
function usesLfs(repo, commit) {
  const inGit = (name) => git(repo, ['rev-parse', '--path-format=absolute', '--git-path', name]);
  const setting = (name) => runGit(repo, ['config', '--type=path', '--get', name], [0, 1]).stdout.trim();
  if (tryOr(() => readdirSync(resolve(inGit('.'), setting('lfs.storage') || 'lfs', 'objects')).length, 0)) return true;
  const search = ['grep', '-q', '-F', '--no-recurse-submodules', 'filter=lfs', commit, '--', ':(top,glob)**/.gitattributes'];
  if (runGit(repo, search, [0, 1]).status === 0) return true;
  const own = setting('core.attributesFile') || join(homedir(), '.config/git/attributes');
  const files = [inGit('info/attributes'), own, join(inGit('hooks'), 'pre-push')];
  return files.some((file) => /filter=lfs|git[- ]lfs/.test(tryOr(() => readFileSync(file, 'utf8'), '')));
}

// git-lfs rewrites the address that it is given once more, and nothing shows it.
function checkLfs({ path, label }, address, commit) {
  const all = runGit(path, ['config', '-z', '--get-regexp', '^url\\..*\\.(push)?insteadof$'], [0, 1]).stdout.split('\0').filter(Boolean);
  const rule = all.find((one) => [address, bare(address)].some((to) => lfsOf(to).startsWith(one.slice(one.indexOf('\n') + 1))));
  if (!rule || !usesLfs(path, commit)) return;
  const what = `${hide(rule.split('\n')[0])} would send the files of Git LFS of ${label} elsewhere than ${hide(address)}`;
  refuse('other-address', `a setting of git, ${what}: the human takes it out, for this repository at least`);
}

// What another program has written is data: a few lines, quoted, without a credential, nor one that looks like a secret.
function quote(lines) {
  const shown = lines.map((line) => oneLine(hide(line))).filter((line) => line && line !== 'remote:');
  const safe = shown.map((line) => tryOr(() => screened(line, ''), '(a line that looks like a secret)'));
  return JSON.stringify([...new Set(safe)].join(' | ').slice(0, 1500));
}
const linesOf = (text) => text.split(/[\r\n]+/);

// Why a push was refused: the reason that git gives with `--porcelain`, the words of the server, then the last ones of a hook or of git.
function wordsOf({ code, signal, stdout, stderr }) {
  const [out, err] = [linesOf(stdout), linesOf(stderr)];
  const reasons = out.filter((line) => line.startsWith('!\t')).map((line) => line.split('\t').at(-1));
  const own = out.filter((line) => !/^(?:To .*|[ +*=!-]\t.*|Done)$/.test(line));
  const [server, rest] = [true, false].map((of) => err.filter((line) => line.startsWith('remote:') === of));
  const last = (lines) => lines.filter((line) => line.trim()).slice(-5);
  return `(${signal ?? code}) ${quote([...reasons, ...server.slice(0, 20), ...last(own), ...last(rest)])}`;
}

// Everything that this call asks of another server. In the terminal of the human, git may ask there; elsewhere nothing waits for a
// prompt, and what is late is stopped with all that it has started.
function serverOf({ path, label }, address, terminal) {
  const asking = terminal ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : { GIT_ASKPASS: 'true', GIT_TERMINAL_PROMPT: '0' };
  const env = cleanEnv({ LANGUAGE: 'en', ...asking });
  const call = (args, limit = ANSWER) =>
    execute(['git', '-C', path, ...args], path, env, terminal ? 2 ** 31 - 1 : limit, () => {}, 'ignore', !terminal);
  // A server that refuses has answered.
  const refused = /denied|Authentication failed|could not read (?:Username|Password)|verification failed|error: 4\d\d|not found|^(?:remote|ERROR):/im;
  const unread = (ended) => {
    const words = quote(ended.signal ? [ended.signal, ended.stderr] : linesOf(ended.stderr).slice(0, 5));
    const way = `the human signs in, or runs in a terminal, where git can ask: jorch push ${label}`;
    if (!ended.signal && refused.test(ended.stderr)) refuse('no-access', `the remote of ${label} does not let this machine in, ${words}: ${way}`);
    refuse(SILENT, `the remote of ${label} does not answer: ${words}`);
  };
  return {
    push: (args) => call(['-c', `lfs.url=${lfsOf(address)}`, '-c', `lfs.pushurl=${lfsOf(address)}`, 'push', ...args], 2 ** 31 - 1),
    // Its branches, each with its commit, and which one is the main one.
    async look() {
      const ended = await call(['ls-remote', '--symref', address, 'HEAD', 'refs/heads/*']);
      if (ended.code !== 0) unread(ended);
      const found = ended.stdout.matchAll(/^([0-9a-f]+)\trefs\/heads\/(.*)$/gm);
      return { branches: new Map([...found].map(([, id, name]) => [name, id])), main: /^ref: refs\/heads\/(.*)\tHEAD$/m.exec(ended.stdout)?.[1] };
    },
    // Brings the commit of a branch, and moves no reference.
    async bring(branch, commit) {
      if (commitOf(path, commit)) return;
      const how = ['--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance'];
      const ended = await call(['fetch', ...how, address, `refs/heads/${branch}`], RETRY / 2);
      if (ended.code !== 0) unread(ended);
      if (!commitOf(path, commit)) refuse(SILENT, `${branch} moves on the remote of ${label}: ${commit} is no longer there`);
    },
  };
}

// Asks the forge, at the host of the address, for one of its pages. Its content alone says what an answer is. `unsaid` ends the words
// of a silence.
async function askForge(dir, forge, { host, path }, place, isAnswer, unsaid) {
  const command = cliOf(forge);
  const ended = await execute([command, 'api', '--hostname', host, place], dir, cleanEnv(), ANSWER, () => {});
  const { code, signal, stdout, stderr } = ended;
  if (code === null && stderr.endsWith('ENOENT')) refuse('no-command', `${command} is not on this machine, and ${forge} is asked by it: install it`);
  const answer = Object(tryOr(() => JSON.parse(stdout), null));
  if (isAnswer(answer)) return answer;
  const denied = forge === 'github' && code === 4 || [answer.status, answer.message, answer.error].some((one) => /^40[14]\b/.test(one));
  const causes = 'signed out, or its token is refused, or the project is not shown to this account';
  if (denied) refuse('signed-out', `${host} does not show ${path}: ${causes}. The human signs in: ${command} auth login --hostname ${host}`);
  return refuse(SILENT, `${host} does not say ${unsaid}: ${quote([signal ?? '', ...linesOf(stderr || stdout).slice(0, 5)])}`);
}

// Whether the project is private, for a push. Returns its page.
async function checkPrivate(dir, forge, project) {
  const { host, path } = project;
  const place = forge === 'gitlab' ? `projects/${path.replaceAll('/', '%2F')}` : `repos/${path}`;
  const isProject = (one) => typeof one.visibility === 'string';
  const answer = await askForge(dir, forge, project, place, isProject, `whether ${path} is private`);
  const page = answer.web_url ?? answer.html_url;
  const url = tryOr(() => new URL(page), { hostname: '', pathname: '' });
  const same = placeOf({ host: url.hostname, path: url.pathname.slice(1) }) === placeOf(project);
  if (!same) refuse('not-private', `${host} was asked about ${path}, and answers about ${quote([String(page)])}: nothing leaves`);
  const act = 'jorch pushes to a private project only, a push towards any other one is an act of the human';
  if (answer.visibility !== 'private') refuse('not-private', `${page} is ${oneLine(answer.visibility)}: ${act}`);
  return page;
}

// ---- The push ----

// One commit that holds all that `commits` hold, and nothing else: a range that leaves them out begins there. No reference names it.
function joined(repo, commits) {
  if (commits.length === 1) return commits[0];
  const empty = git(repo, ['hash-object', '-w', '-t', 'tree', '/dev/null']);
  const by = ['-c', 'user.name=jorch', '-c', 'user.email=jorch'];
  return git(repo, [...by, 'commit-tree', empty, ...commits.flatMap((one) => ['-p', one]), '-m', 'jorch']);
}

const many = (count, what) => `${count} ${what}${count === 1 ? '' : 's'}`;
const some = (all, most) => `${all.slice(0, most).join(', ')}${all.length > most ? ` and ${all.length - most} more` : ''}`;

// What the human reads before the first push, which cannot be taken back.
function preview({ path, label, trunk }, setting, { from, to, there, page }) {
  const isHere = (id) => commitOf(path, id) && git(path, ['for-each-ref', '--count=1', '--contains', id]);
  const branches = [...there.branches].map(([name, id]) => `${oneLine(name)} (last commit ${isHere(id) ? 'known' : 'not known'} here)`);
  const commits = list(path, ['rev-list', `${from}..${to}`], '\n');
  return `project: ${page ?? `${hide(setting.address)}, which no forge was asked about`}
its branches: ${some(branches, 20) || 'none'}
would leave, to ${trunk}${there.branches.has(trunk) ? '' : ', which would be made'}: ${many(commits.length, 'commit')}, up to ${to}
files: ${some(touchedFiles(path, from, to).map(oneLine), 100) || 'none'}
Nothing was sent. If this is the right project, and all of it may leave: jorch push ${label} --first`;
}

// Every check in its order, each a refusal, then the sending. Returns { commit, page }, what the remote is seen to hold, { text }, what a
// first push would send, or nothing: T has nothing to send, and has looked nowhere.
async function send(registry, actor, row, setting, kept, { first, due, limit, terminal }, { head, merges, settled }) {
  const { path: repo, label, trunk } = row;
  const [human, known] = [!due && !actor.session, isKnown(row, setting, kept)];
  const has = (commit, name) => within(repo, commit, name);
  // T asks by itself: no instruction refuses what it writes. The human is reminded.
  const checkHeld = (tx, plans = []) => {
    const held = [undefined, ...plans].map((id) => holding(tx, { repo, id }, 'push')).find(Boolean);
    if (held && !human) refuse('instructed', said(held));
    if (held?.scope === 'plans') console.error(`reminder: ${said(held)}`);
  };
  checkHeld(registry);
  checkTrunk(row);
  const address = checkAddress(row, setting);
  const project = projectOf(address);
  checkFit(label, { ...setting, address });
  checkAlone(registry, row, address);
  const way = `jorch push ${label} shows what would leave, then jorch push ${label} --first sends it`;
  if (!known && !human) refuse('first-push', `the first push of ${label} to ${hide(address)} is for the human: ${way}`);

  const { newest, sent, lost } = sorted(repo, merges, kept, head);
  if (!human && sent && lost.length) {
    refuse('rewritten', `${trunk} of ${label} no longer has ${some(lost.map(({ merge }) => merge), 5)}, landed since the last push: \
the human reads it, then sends it with jorch push ${label}`);
  }
  // For `failed`, should a silence come: what only a try can tell to be over. `status` sees the rest by itself, in `isOver`.
  if (isInstalled('gitleaks')) settled.add('no-scanner');
  if (setting.forge !== 'none' && isInstalled(cliOf(setting.forge))) settled.add('no-command');
  if (due && sent && !kept.why) return {}; // after a failure, only the remote says whether it is over

  const server = serverOf(row, address, terminal);
  const there = await server.look();
  const at = there.branches.get(trunk);
  if (at) settled.add('no-branch');
  let to = human ? head : newest;
  if (at) {
    await server.bring(trunk, at);
    // Kept in the file, whatever comes of this try and of the next successes: what was taken off must not come back.
    const taken = known ? takenOff(repo, kept, at) : [];
    if (known) kept.taken = taken.length ? taken : undefined;
    const again = newestOf(repo, taken, head);
    if (known && !again) settled.add('taken-off');
    if (!has(at, head)) {
      const more = list(repo, ['rev-list', `${head}..${at}`], '\n');
      refuse('remote-moved', `${trunk} of ${label} lacks ${many(more.length, 'commit')} of its remote, ${some(more, 5)}: to be merged into it by \
hand or by a plan, never overwritten`);
    }
    if (!human && again) {
      refuse('taken-off', `the remote of ${label} no longer holds ${again}, which ${trunk} still has: the human takes it off here too, or \
gives it again with jorch push ${label}`);
    }
    if (to && !has(to, at) && !has(at, to)) to = head;
  } else if (known && !(human && first)) {
    refuse('no-branch', `${trunk} is not on the remote of ${label}: the human makes it with jorch push ${label} --first`);
  }
  const trial = !known && !first;
  if (!trial && at && (!to || has(to, at))) return { commit: at };

  const main = there.branches.get(there.main);
  if (!at && main) await server.bring(there.main, main);
  settled.add('no-access');
  const bases = at ? [at] : [...new Set([known && kept.commit, main])].filter((one) => one && commitOf(repo, one));
  const from = joined(repo, bases);
  const going = new Set(list(repo, ['rev-list', `${from}..${to}`], '\n'));
  const plans = merges.filter(({ merge, plan }) => plan && going.has(merge)).map(({ plan }) => plan);
  checkHeld(registry, plans);
  checkLfs(row, address, to);
  const missing = ({ message }) => refuse(/^gitleaks is not on this machine/.test(message) ? 'no-scanner' : 'scan-failed', message);
  const { findings, said: rules } = await scan(repo, from, to, bases[0] ?? from, freedIn(registry, repo), limit / 2).catch(missing);
  if (rules) console.error(`warning: ${bases.length ? rules : rules.replace(from, 'the remote, which holds nothing')}`);
  if (findings.length) {
    refuse('secret', `the scanner finds, as <commit>:<file>:<rule>:<line>, ${findings.map(oneLine).join(', ')}: the human takes it out of ${trunk}. \
If it is none: jorch gate ask secret ${findings.map((one) => shellQuote(oneLine(one))).join(' ')} --repo ${label}`);
  }
  const page = setting.forge === 'none' ? undefined : await checkPrivate(registry.dir, setting.forge, project);
  settled.add('signed-out').add('not-private');
  if (trial) return { text: preview(row, setting, { from, to, there, page }) };

  checkAddress(row, setting); // all this took time
  try {
    registry.write(actor, 'push', (tx, event) => {
      checkOrchestrator(tx, actor);
      checkHeld(tx, human ? [] : plans);
      Object.assign(event, { object: label, detail: { from: at ?? null, to } });
    }, { target: { repo } });
  } catch (error) { // but for an instruction that holds the push, what refuses a session here is about that session
    throw Object.assign(error, { personal: actor.session && error instanceof Refusal && error.code !== 'instructed' });
  }
  const ended = await server.push(['--porcelain', '--no-follow-tags', '--recurse-submodules=no', setting.remote, `${to}:refs/heads/${trunk}`]);
  // The exit code of git proves nothing: the remote is looked at.
  const now = (await server.look()).branches.get(trunk);
  if (now) await server.bring(trunk, now);
  if (!has(to, now)) refuse('push-refused', `the push of ${label} was refused, by its remote or by a hook of this machine: ${wordsOf(ended)}`);
  return { commit: now, page, count: going.size };
}

// What is about the caller alone is for them: it holds back neither the push of T nor the one of anybody else.
export function checkCaller(registry, actor, { path: repo }) {
  checkOrchestrator(registry, actor);
  const [code, owed] = obstructed(registry, actor, 'push', { repo }) ?? [];
  if (code !== 'unacknowledged') return;
  registry.write(TOOL, 'observed', (tx) => void refused(tx, owed.id, actor.session)); // as `write` does
  guard(registry, actor, 'push', { repo });
}

// ---- The reading of the CI, by the same process, under the same lock ----

// From the file as it is now: a push of this call may have just written it. `always`: whatever the date of the last one.
async function reading(registry, row, always) {
  const { dir } = registry;
  const { label } = row;
  const setting = tryOr(() => pushOf(dir, label), null);
  const kept = heldOf(dir, label);
  if (!isRead(row, setting, kept) || (!always && !ciDue(kept.ci, kept.commit, Date.now()))) return;
  const project = projectOf(setting.address);
  const ask = (place, isAnswer) => {
    checkFit(label, setting);
    return askForge(dir, setting.forge, project, place, isAnswer, `what the CI of ${project.path} says`);
  };
  const save = (ci) => keep(dir, label, { ...heldOf(dir, label), ci });
  const why = ({ code, message }) => `${code ? `${code}: ` : ''}${hide(oneLine(message))}`;
  const merges = () => mergesOf(registry, row.path);
  const { commit, ci: prior } = kept;
  await readCi(registry, row, { kind: setting.forge, commit, path: project.path, prior, ask, save, merges, why });
}

// A reading that could not start is kept as one without an answer: there was nothing to push.
export function unread(registry, label, message) {
  const kept = heldOf(registry.dir, label);
  const [now, since] = [Date.now(), kept.ci?.no?.since];
  keep(registry.dir, label, { ...kept, ci: { ...follow(kept.ci, kept.commit, now), read: now, no: { since: since ?? now, why: hide(message) } } });
}

// What `wait` starts, `due`, pushes and then reads when a result is to be read, its push refused or not; `read`: it has nothing to push.
// The call of the human or of the orchestrator reads whatever the date, but not one that is refused.
export async function push(registry, actor, row, options) {
  if (options.read) return reading(registry, row, false);
  // A reading that fails ends neither what was pushed nor the words of a refusal.
  const read = () => reading(registry, row, !options.due).catch((error) => console.error(`warning: the CI of ${row.label}: ${error.message}`));
  let done;
  try {
    done = await sendTrunk(registry, actor, row, options);
  } catch (error) {
    if (options.due) await read();
    throw error;
  }
  if (!options.due) console.log(done); // before the reading, which may be stopped
  await read();
  return options.due ? done : undefined;
}

// The work of a push, in the process apart that holds the lock. Whatever comes of it is in the file, but for what only shows.
async function sendTrunk(registry, actor, row, options) {
  const { dir } = registry;
  const { label } = row;
  const setting = tryOr(() => pushOf(dir, label), null);
  const kept = heldOf(dir, label);
  // Both as of one moment. One that lands between the two would be said lost, or, read the other way round, never be sent.
  let [head, merges] = [];
  do [head, merges] = [headOf(row), mergesOf(registry, row.path)]; while (headOf(row) !== head);
  const last = Math.max(0, ...merges.filter(({ state }) => state === 'integrated').map(({ id }) => id));
  const trial = !options.first && !options.due && !actor.session && !(setting && isKnown(row, setting, kept));
  // Whoever has the lock and finds a beginning knows that this try was killed.
  if (options.due && kept.began) {
    const message = `the last push of ${label} was stopped before its end, at its limit or by somebody: a hook or a server may never end`;
    throw failed(registry, row, kept, { code: 'stopped', message }, head);
  }
  const now = Date.now();
  keep(dir, label, { ...kept, began: now, ends: now + options.limit });
  const settled = new Set();
  try {
    const done = await send(registry, actor, row, setting ?? pushOf(dir, label), kept, options, { head, merges, settled });
    if (done.text) return keep(dir, label, kept) ?? done.text;
    if (!done.commit) return keep(dir, label, { ...kept, head, last }) ?? `${label}: nothing to send`;
    succeeded(registry, row, setting, kept, done, { head, last });
    return `${label}: the remote holds ${done.commit}${done.count ? `, ${many(done.count, 'commit')} ${done.count === 1 ? 'was' : 'were'} sent` : ', nothing was left to send'}`;
  } catch (error) {
    const why = error instanceof Refusal ? error : { message: error.message };
    if (!trial && !error.personal) throw failed(registry, row, kept, why, head, settled);
    keep(dir, label, kept);
    // A refusal for any error: the outer half of the command records nothing of it.
    throw new Refusal(error instanceof Refusal ? error.code : 'push-failed', hide(error.message));
  }
}

// ---- What the status says, from the files and from git alone ----

// Whether this machine sees, without the network, that the cause of `code` is over in the project that it is about. What it cannot
// see, or cannot read, stays.
function isOver(registry, row, setting, kept, code) {
  const head = headOf(row);
  const merges = () => sorted(row.path, mergesOf(registry, row.path), kept, head);
  const unasked = () => setting.forge === 'none';
  const checks = {
    'bad-config': () => !misfit(setting),
    'same-address': () => checkAlone(registry, row, setting.address) ?? true,
    'first-push': () => isKnown(row, setting, kept),
    // Without `taken`, the file is from before it, or from before the try that would have written it.
    'taken-off': () => head && !newestOf(row.path, [kept.taken?.length ? kept.taken : kept.commit].flat(), head),
    rewritten: () => {
      const { sent, lost } = merges();
      return !(sent && lost.length);
    },
    'other-address': () => {
      const address = checkAddress(row, setting);
      [head, merges().newest].filter(Boolean).forEach((commit) => checkLfs(row, address, commit));
      return true;
    },
    ...Object.fromEntries(ASKS_FORGE.map((one) => [one, unasked])),
  };
  return tryOr(() => Boolean(checks[code]?.()), false);
}

// What the line of a repository says of its CI. A forge `none` has its own words, which are not those of a CI that shows no run.
function ciLine(registry, row, setting, kept) {
  if (setting.forge === 'none') return { rest: 'CI never read: config.json gives the forge "none"' };
  if (!isKnown(row, setting, kept)) return { rest: 'CI not read before the first push' };
  const words = ciWords(registry, row, kept.ci, kept.commit, mergesOf(registry, row.path));
  const page = words.never && pageOf(row, setting, kept);
  return page ? { rest: `${words.rest}: ${page}` } : words;
}

export function standing(registry) {
  const { dir } = registry;
  const { push = {} } = tryOr(() => settingsOf(dir), {}); // one that cannot be read at all is said with the slots
  const rows = new Map(registry.all('SELECT * FROM repo').map((row) => [row.label, row]));
  const [human, lines] = [[], []];
  const wait = (about, text, since = null) => human.push({ kind: 'push', about, text, since, closes: null });
  const isObject = Object.prototype.toString.call(push) === '[object Object]';
  for (const name of isObject ? Object.keys(push) : ['<repository>']) {
    const [row, kept] = [rows.get(name), heldOf(dir, name)];
    let setting;
    try {
      setting = pushOf(dir, name);
    } catch (error) {
      wait(isObject ? name : 'config.json', `nothing is pushed: ${error.message}`);
      continue;
    }
    if (!row) {
      wait(name, 'push in config.json names it, and no repository has this name: jorch repo list');
      continue;
    }
    const known = isKnown(row, setting, kept);
    const range = [`refs/heads/${row.trunk}`, ...(known ? [`^${kept.commit}`] : [])];
    const left = tryOr(() => list(row.path, ['rev-list', ...range], '\n'), null);
    const merges = new Set(mergesOf(registry, row.path).map(({ merge }) => merge));
    const landed = left?.filter((one) => merges.has(one)).length;
    const { code, text, since, told, toldCode, toldFor } = kept.why ?? {};
    // A silence ends no other reason: what only the human can settle waits for them until its cause is over, or the project is another.
    const over = code === SILENT && (isAnother(toldFor, row, setting) || isOver(registry, row, setting, kept, toldCode));
    const [cause, words, from] = code === SILENT ? [over ? undefined : toldCode, told, null] : [code, text, since];
    if (FOR_H.includes(cause)) wait(name, `${cause}: ${words}`, from);
    else if (!known) wait(name, `first-push: jorch push ${name} shows what would leave, then jorch push ${name} --first sends it`);
    const idle = landed ? 'the next live session sends them, or jorch push' : 'they leave with the next merge, or with jorch push';
    const reason = code && `${code}: ${text}, since ${new Date(since).toISOString()}`;
    const why = [isUnderWay(kept, Date.now()) && 'a push is under way', reason].filter(Boolean).join(', after ')
      || (known ? idle : 'the first push is not made');
    const state = left?.length === 0 ? (reason ? `nothing new to send, ${why}` : 'pushed, nothing is left here only')
      : `${many(left?.length ?? 'unknown', 'commit')} ${left?.length === 1 ? 'has' : 'have'} not left, with ${many(landed ?? 'unknown', 'merge')}: ${why}`;
    const { red, rest } = ciLine(registry, row, setting, kept);
    lines.push(`push ${name}: ${red ? `${red}; ${state}` : `${state}; ${rest}`}`);
  }
  return { human, lines };
}
