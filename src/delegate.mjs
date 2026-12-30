// A brief about a repository, handed to OpenCode, which works in a throwaway copy: what would leave, the yes of the human to it, and the
// answer, a text that gives no right. The gate of that yes is the only trace of it in the registry. A conversation that has a name is a file
// of the state folder, and what passes between a command and the tab of the conversation too.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import {
  cleanEnv, git, loadAdapters, oneLine, orRefuse, quoted, readProject, refuse, runGit, settingsOf, shellQuote, shown, tryOr,
} from './config.mjs';
import { consult } from './decide.mjs';
import { atCommit, changedFiles, commitOf, list } from './git.mjs';
import { LOOKS, commandsOf, isSetting, programLine, programOf, tryPrograms, withOpencode } from './harness/opencode.mjs';
import { identity, isAlive } from './hold.mjs';
import { LONGEST_LINE, isOpenai, isOpenaiLine, openaiLine, openaiUsage, readsQuota } from './openai-quota.mjs';
import { checkTrunk, projectOf, repoFor } from './repo.mjs';
import { wrap } from './runner/scope.mjs';
import { openWindow, paneOf } from './runner/tmux.mjs';
import { scanLeaving } from './scan.mjs';
import { hider, textIn } from './secrets.mjs';
import { outsideTmp } from './temporary.mjs';

const ASKS = 'Send this to OpenCode?';
// Of a brief that no question shows, in characters. One that is asked has the limit of the harness, on the whole question.
const LONGEST = 3000;
export const FOLLOW_UPS = 5; // in one conversation, for one yes
const CLAIM = 30_000; // for the process of a tab to say that it has started
// As `jorch gate ask` records them, with the mark that it gives to the first one.
const OPTIONS = [
  ['Send it (Recommended)', null, 'The brief leaves, and what OpenCode reads of this commit, for the provider of the model.'],
  ['Do not send it', null, 'Nothing leaves, and a yes given before to this very question is over.'],
];

// The model by default, for a repository that the human lets leave.
export function modelFor(dir, label) {
  const { opencode } = settingsOf(dir);
  const { model, repos, quota = false } = Object(opencode);
  const form = '{ "model": "<provider/model#variant>", "repos": ["<name>"] }';
  const file = join(dir, 'config.json');
  if (opencode !== undefined && !isSetting(opencode)) refuse('bad-config', `opencode in ${file} must be ${form}`);
  if (typeof quota !== 'boolean') refuse('bad-config', `opencode.quota in ${file} must be true or false`);
  return repos?.includes(label) ? model : refuse('not-listed', `config.json does not list ${label} under "opencode": nothing of it leaves`);
}

const isObject = (value) => Object.prototype.toString.call(value) === '[object Object]';
// Written as it will be mounted and read: absolute, with no `.`, `..` nor double slash. PATH is joined with `:`, and the line of the
// question stays one line.
const isPath = (path) => typeof path === 'string' && resolve(path) === path && !/[:\p{Cc}\p{Zl}\p{Zp}]/u.test(path);
const PATHS = 'an absolute path, with no ".", "..", ":" nor control character';

// What is wrong in the form of one program, or nothing. `listed`: the repositories of the setting.
function formOf(name, entry, listed) {
  if (!/^[\w.-]+$/.test(name)) return 'its name may hold letters, digits, "_", "." and "-" alone';
  if (!isObject(entry)) return 'it must be { "run", "folder", "graphics", "repos" }';
  const { run, folder, graphics = false, repos, ...rest } = entry;
  if (Object.keys(rest).length) return `${Object.keys(rest).map((key) => JSON.stringify(key)).join(', ')} is not a setting of a program`;
  if (!isPath(run)) return `"run" must be ${PATHS}`;
  if (folder !== undefined && !isPath(folder)) return `"folder" must be ${PATHS}`;
  if (folder !== undefined && !run.startsWith(folder === '/' ? folder : `${folder}/`)) return `"folder" ${folder} does not hold "run" ${run}`;
  if (typeof graphics !== 'boolean') return '"graphics" must be true or false';
  const known = Array.isArray(repos) && repos.every((one) => listed.includes(one));
  return known ? null : '"repos" must list names that opencode.repos has too';
}

// The programs that the second box of this repository has, in the order of the setting, which is read again at each call; after
// `modelFor`, which judges the rest of the key. The form is judged for all, the machine for those of this repository alone, and the box
// is then tried with them.
export function programsFor(dir, label) {
  const { programs, repos } = Object(settingsOf(dir).opencode);
  if (programs === undefined) return [];
  const file = join(dir, 'config.json');
  if (!isObject(programs)) refuse('bad-config', `opencode.programs in ${file} must be { "<name>": { "run", "repos" } }`);
  const all = Object.entries(programs);
  for (const [name, entry] of all) {
    const why = formOf(name, entry, repos);
    if (why) refuse('bad-config', `opencode.programs.${/^[\w.-]+$/.test(name) ? name : JSON.stringify(name)} in ${file}: ${why}`);
  }
  const found = all.filter(([, entry]) => entry.repos.includes(label)).map(([name, entry]) => programOf(name, entry, dir));
  if (found.length) tryPrograms(found);
  return found;
}

// A name of a file, or the reason of a failed scan, on one line and short, without what looks like a secret.
const tame = (text, most) => {
  const line = shown(hider()(oneLine(text).replace(/[\u2028\u2029]/g, ' ')));
  return line.length > most ? `...${line.slice(-most)}` : line;
};
const places = (found) => found.slice(0, 3).map(({ file, rule, line, ofBase }) =>
  `${tame(file, 80)} line ${line}${ofBase ? ' of the base' : ''} (${rule})`).join('; ');
const counted = (found) => `${found.length}${found.length > 3 ? ', the first 3' : ''}: ${places(found)}`;

// What the look for secrets in what leaves gives: the `line` of the question, the same for the same commits and result; `record`, what a
// conversation keeps of it, never a text that was found; and `found` or `why`. It refuses nothing.
async function secretsIn(repo, commit, base, rules) {
  try {
    const { findings: found, unusable } = await scanLeaving(repo, commit, base, rules);
    const said = found.length ? `Secrets: gitleaks found ${counted(found)}`
      : 'Secrets: gitleaks found nothing. It skips some files by their name, such as a package-lock.json or a .svg';
    const line = unusable ? `${said}. The .gitleaks.toml of the trunk cannot be used: only the rules of gitleaks itself have read` : said;
    const findings = found.map(({ file, rule, line, blob }) => JSON.stringify([file, rule, line, blob]));
    return { line, found, record: { findings, ...(unusable && { unusable: true }) } };
  } catch (error) {
    const why = tame(error.message, 200);
    return { line: `Secrets: nothing was scanned: ${why}`, why, record: { unscanned: true } };
  }
}

// A follow-up has no question: it is refused when it would show more than the first turn did, or be read by less. `first`: the record of
// that turn. Without one, as in a conversation of an older version, the turn counts as scanned, with nothing found, and by the rules of
// the trunk.
function refuseNew(name, first, { found, why, record }) {
  const { findings, unscanned, unusable } = Object(first);
  const another = 'open another conversation, under another name, whose question';
  if (why !== undefined) {
    if (unscanned !== true) refuse('not-scanned', `what would leave cannot be scanned, and the first turn of ${name} was: ${why}. ${another} says so`);
    return;
  }
  const known = new Set(Array.isArray(findings) ? findings : []);
  const added = found.filter((_, at) => !known.has(record.findings[at]));
  if (added.length) refuse('secret', `what would leave has what the first turn of ${name} did not have, ${counted(added)}: ${another} shows it`);
  if (record.unusable && !unusable && !unscanned) {
    refuse('not-scanned', `the .gitleaks.toml of the trunk cannot be used, so only the rules of gitleaks itself have read what would \
leave, and the first turn of ${name} counts as one whose rules could be used: ${another} shows it`);
  }
}

// All that would leave, read once, with the question about it. `base`: where the diff starts, if one is asked. `held`: the conversation
// that this follows up, which gives the repository, the model and the commit by default.
async function leaving(registry, actor, { commit: name, file, since, model: asked, repo: named, name: called, to, send }, held) {
  const row = repoFor(registry, actor, held?.label ?? named);
  const { path: repo, trunk, label } = row;
  const model = modelFor(registry.dir, label);
  const programs = programsFor(registry.dir, label);
  checkTrunk(row);
  const brief = textIn(file);
  const { length } = [...brief];
  // A session asks the human about a first turn, never about a follow-up.
  const isAsked = Boolean(actor.session) && to === undefined;
  if (!isAsked && length > LONGEST) refuse('brief-too-long', `${file} holds ${length} characters, ${LONGEST} at most`);
  // One full id and nothing else: for a range or `^a`, git gives several, or one to leave out.
  const known = (one) => commitOf(repo, one)?.match(/^[0-9a-f]{40,64}$/)?.[0] ?? refuse('unknown-commit', `${one} is no commit of ${label}`);
  const commit = known(name ?? held?.commit ?? `refs/heads/${trunk}`);
  const from = since && known(since);
  const base = from && (runGit(repo, ['merge-base', from, commit], [0, 1]).stdout.trim()
    || refuse('no-merge-base', `${since} and ${commit} have no common commit`));

  const what = { label, commit, base, model: held?.model ?? asked ?? model, brief, ...(called && { name: called }) };
  const files = list(repo, ['ls-tree', '-r', '-z', '--name-only', commit]);
  const range = base && `Range: ${base}..${commit}, as a diff; files changed: ${changedFiles(repo, base, commit).length}`;
  const secrets = await secretsIn(repo, commit, base, known(`refs/heads/${trunk}`));
  const conversation = called ? `Conversation: ${called}. This yes is for it whole: up to ${FOLLOW_UPS} follow-ups, each with its own \
brief and commit, in the same repository, with the same model, without another question.`
    : held && `Conversation: ${to}, follow-up ${held.sent + 1} of ${FOLLOW_UPS}`;
  const text = [`Repository: ${label}`, conversation, `Commit: ${commit}; files: ${files.length}`, range, `Model: ${what.model}`,
    programLine(programs), secrets.line,
    `The brief, which follows a preface of jorch on the copy and its limits:\n${quoted(brief)}`].filter(Boolean).join('\n');
  const digest = createHash('sha256').update(JSON.stringify(Object.values(what))).digest('hex');
  const subject = `delegate-${digest.slice(0, 12)}`;
  const question = `${ASKS}\n${text}`;
  const hasQuota = readsQuota(settingsOf(registry.dir).opencode, what.model);
  // With `--send`, the question has been asked already: a brief that was accepted before must still leave.
  if (isAsked) await checkAsked(registry, actor, file, subject, question, !send && hasQuota);
  return { ...what, programs, repo, trunk, files, secrets, text, subject, question, hasQuota };
}

// Refused here, not by `jorch gate ask` once the brief is accepted: the question as it would show it, measured as it measures it.
async function checkAsked(registry, { session }, file, subject, question, hasQuota) {
  const { QUESTION_LIMIT: limit } = await loadAdapters();
  // The line of the OpenAI quota counts its longest length whatever it says: the room left does not change from one minute to the next.
  const line = hasQuota ? LONGEST_LINE + 1 : 0;
  const length = (question + recorded(registry, session, subject)).length + line;
  const over = length - limit;
  if (over > 0) {
    refuse('brief-too-long', `the question about ${file} holds ${length} characters, brief included\
${line ? ` and ${line} for the line of the OpenAI quota` : ''}, ${limit} at most: take \
${over} character${over > 1 ? 's' : ''} off the brief`);
  }
}

// What the question about this very thing ends with: what the human has written about it.
const recorded = (tx, session, subject) => consult(tx, { target: session, subject, plan: null, revision: null }, null, true);

// The question of a gate without the line of the OpenAI quota, whose figures move in a few minutes: only of a model of `openai/`, only
// the second line, and only when the whole of it is a line that jorch writes. Anything else is left, and then the yes does not hold.
function withoutQuota(asked, model) {
  const [first, second, ...rest] = asked.split('\n');
  return isOpenai(model) && second !== undefined && isOpenaiLine(second) ? [first, ...rest].join('\n') : asked;
}

// The latest gate about this very thing counts, whatever came of it. Its question is made again, with what `consult` would add now.
function checkYes(tx, { session }, { subject, question, model }, way) {
  const sql = "SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND subject = ? ORDER BY id DESC";
  const gate = tx.get(sql, session, subject);
  const isYes = gate?.state === 'decided' && gate.source === 'question' && gate.answer === OPTIONS[0][0] && gate.target === session
    && gate.options === JSON.stringify(OPTIONS) && withoutQuota(gate.question, model) === question + recorded(tx, session, subject)
    && !tx.get("SELECT 1 FROM notice WHERE kind = 'gate-unproven' AND object = ?", `G${gate.id}`);
  if (!isYes) refuse('no-yes', `the last word of the human in ${session} is no yes to this very question${gate ? ` (G${gate.id})` : ''}: ${way}`);
  return gate.id;
}

// The checkout becomes a repository of its own, of one commit, which says nothing of the true one, whatever git is told on this machine.
// Returns the name of the file that holds the diff, one that nothing has at the root.
export function makeCopy(path, { repo, commit, base, files }) {
  // Its link to the true one, without which git would work there, and those of submodules that the preparation has filled.
  const { status, stderr } = spawnSync('find', [path, '-name', '.git', '-type', 'f', '-delete'], { encoding: 'utf8' });
  if (status !== 0 || existsSync(join(path, '.git'))) refuse('no-copy', `the checkout keeps its link to ${repo}: ${stderr}`);
  const own = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_LITERAL_PATHSPECS: '1' };
  for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(own, { [`GIT_${who}_NAME`]: 'jorch', [`GIT_${who}_EMAIL`]: 'jorch' });
  const isThere = (file) => tryOr(() => lstatSync(join(path, file)), null); // the preparation may take one away
  const roots = new Set([...readdirSync(path), ...files.map((file) => file.split('/')[0])]);
  git(path, ['init', '-q', '-b', 'copy', '--template='], '', own);
  git(path, ['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], files.filter(isThere).join('\0'), own);
  // No upkeep in the background: it would still work there with the commands of OpenCode.
  git(path, ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'commit', '-q', '--allow-empty', '-m', 'A copy made by jorch'], '', own);
  if (!base) return null;

  let name = 'jorch.diff';
  while (roots.has(name)) name = `_${name}`;
  const args = ['diff-tree', '-r', '-p', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', base, commit];
  writeFileSync(join(path, name), runGit(repo, args, [0], '', {}, 'latin1').stdout, { encoding: 'latin1', flag: 'wx' }); // byte for byte
  mkdirSync(join(path, '.git/info'), { recursive: true });
  writeFileSync(join(path, '.git/info/exclude'), `/${name}\n`);
  return name;
}

const preface = ({ label, commit, base, isFollowUp, programs }, diff) => `${isFollowUp ? 'This follows what you were asked before, on a fresh \
copy: nothing that you changed is in it. ' : ''}You are given a throwaway copy of the repository ${label} at the commit ${commit}. \
Only your shell and your tool jorch_look see it.${LOOKS} Each command starts at its root, without network: to work in a folder below, \
use cd in the command, not a parameter of the tool.${commandsOf(programs)} You may change the copy; nothing comes back from it but your answer.${diff ? ` The file ${diff}, at the root, holds the diff to read, \
from ${base}.` : ''} Give your whole answer in your last message, in the language of the brief, and say what you did not check.`;

// No line of it may pass for the verdict that `jorch integrate` reads in a review: with `m`, a line starts after U+2028 too.
export const harmless = (answer) => stripVTControlCharacters(answer).replace(/\r\n?/g, '\n').trim().replace(/^(?=`?Verdict:)/gm, '> ');

// The answer to the brief `what`, in a copy of its own. `run`: how to run OpenCode, in the place of the usual. Of a conversation, the turn
// is counted as soon as OpenCode has answered. The caller frees the conversation, with `release`.
export async function play(dir, what, run) {
  const { repo, commit, prepare, label, model, name, id, programs } = what;
  return withOpencode((ask) => atCommit({ repo, dir, commit, prepare }, (checkout) => {
    const diff = makeCopy(checkout.path, what);
    const title = `jorch ${label} ${name ?? commit.slice(0, 12)}`;
    const prompt = `${preface(what, diff)}\n\n${what.brief}`;
    return ask(run ? { ...checkout, run: run(checkout.path) } : checkout, model, title, prompt, id, name && (() => answered(dir, name, commit)));
  }), programs);
}

// The interface of OpenCode on the conversation `id`, in the copy of its last turn `what`.
export const show = async (dir, what) => withOpencode((ask, open) => atCommit({ ...what, dir }, (checkout) => {
  makeCopy(checkout.path, what);
  return open(checkout, what.id);
}), programsFor(dir, what.label));

// ---- The files of a conversation ----

const folder = (dir) => join(dir, 'delegate');
// `json`: the conversation; `tab`: the process of its tab; `turn`: what the tab is to play; `done`: what has come of it.
const fileOf = (dir, name, kind) => join(folder(dir), `${name}.${kind}`);
const used = (dir, gate) => join(folder(dir), `G${gate}`); // a gate that has opened its conversation, forgotten or not

export function put(dir, name, kind, value) {
  const file = fileOf(dir, name, kind);
  writeFileSync(`${file}.new`, JSON.stringify(value), { mode: 0o600 });
  renameSync(`${file}.new`, file); // none is read half
}
// What a file of the exchange holds, null when it is not there or cannot be read.
export const get = (dir, name, kind) => tryOr(() => JSON.parse(readFileSync(fileOf(dir, name, kind), 'utf8')), null);
export const drop = (dir, name, kind) => rmSync(fileOf(dir, name, kind), { force: true });
const alive = (known) => tryOr(() => isAlive(known ?? null), false);

// `act()`, while no other call of jorch changes these files: the lock of SQLite, which a process that dies lets go.
export function locked(dir, act) {
  mkdirSync(folder(dir), { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(folder(dir), 'lock.db'), { timeout: 10_000 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    return act();
  } finally {
    lock.close();
  }
}

// The conversation of this name, or null.
export function conversationOf(dir, name) {
  const file = fileOf(dir, name, 'json');
  if (!existsSync(file)) return null;
  const found = get(dir, name, 'json');
  return found?.id && found.label && found.model && found.commit ? found
    : refuse('bad-conversation', `${file} cannot be read: the human removes it, with jorch delegate --forget ${name}`);
}

// A first turn that OpenCode never answered, and that no process plays any more, names nothing.
const inUse = (held) => Boolean(held) && (held.answered || alive(held.holder));

// Under the lock, once OpenCode has answered.
const answered = (dir, name, commit) => locked(dir, () => {
  const held = conversationOf(dir, name);
  if (!held) return;
  if (!held.answered && held.gate) writeFileSync(used(dir, held.gate), '', { mode: 0o600 });
  put(dir, name, 'json', { ...held, commit, answered: true, sent: held.answered ? held.sent + 1 : 0 });
});

// The turn is over, of this process or of its tab `tab`. What another one has taken since is left to it. `done`: what a tab gives to the
// command that waits, put before the conversation is free: no other turn is claimed while it is owed.
export const release = (dir, name, tab, done) => locked(dir, () => {
  if (done) put(dir, name, 'done', done);
  const held = conversationOf(dir, name);
  if (alive(held?.holder) && ![identity(), tab].includes(held.holder)) return;
  if (held?.answered) put(dir, name, 'json', { ...held, holder: null });
  else if (held) drop(dir, name, 'json');
});

// What a tab that is gone, and a command that is gone, have left of their exchange.
const sweep = (dir) => existsSync(folder(dir)) && locked(dir, () => {
  for (const file of readdirSync(folder(dir))) {
    const [, name, kind] = /^(.+)\.(tab|turn|done)$/.exec(file) ?? [];
    if (!name) continue;
    const isOpen = alive(get(dir, name, 'tab')?.process);
    const isWaited = alive(get(dir, name, kind)?.waiter);
    if (kind === 'tab' ? !isOpen : !isWaited && (kind === 'done' || !isOpen)) drop(dir, name, kind);
  }
});

// Who is not a session of jorch is the human, but for a conversation of the harness.
async function checkHuman(what) {
  if ((await loadAdapters()).callerConversation()) refuse('no-session', what);
}

// Under the lock: the conversation is for this turn, or a refusal. With a tab, what it is to play is written too: returns its process.
function claim(dir, actor, name, what, { gate, isFirst, viaTab, order }) {
  return locked(dir, () => {
    let held = conversationOf(dir, name);
    const tab = get(dir, name, 'tab');
    const open = alive(tab?.process) ? tab : null;
    if (isFirst) {
      if (inUse(held)) refuse('name-taken', `a conversation is named ${name} already: go on with --to ${name}, or give another name`);
      if (open) refuse('name-taken', `the tab OC ${name} is still open: q in it closes it`);
      if (gate && existsSync(used(dir, gate))) {
        refuse('no-yes', `G${gate} has opened its conversation: only a new yes opens another one, asked with --again <reason>`);
      }
      const { label, commit, model, subject, question, secrets } = what;
      held = { id: order.id, label, model, commit, session: actor.session ?? null, gate, sent: 0, answered: false, subject, question,
        scan: secrets.record };
    } else {
      if (!inUse(held)) refuse('no-conversation', `no conversation is named ${name}`);
      refuseNew(name, held.scan, what.secrets);
      if (open?.writes) refuse('human-writes', `the human writes in the tab OC ${name}: wait until they have quit`);
      // A turn whose answer its command has not taken yet is not over: the next one would take its place.
      const isOwed = alive(get(dir, name, 'done')?.waiter);
      if (isOwed || alive(held.holder)) refuse('busy', `a turn of ${name} is being played: run this again once it is over`);
      if (held.sent >= FOLLOW_UPS) {
        refuse('follow-ups-spent', `${name} has had its ${FOLLOW_UPS} follow-ups: another conversation, with another name, asks a new yes`);
      }
    }
    put(dir, name, 'json', { ...held, holder: open?.process ?? identity() });
    drop(dir, name, 'done');
    if (open || viaTab) put(dir, name, 'turn', { ...order, id: held.id, waiter: identity() });
    return open?.process ?? null;
  });
}

// Has the tab of the conversation play the turn that `claim` has written, a new tab without `process`, and waits for what comes of it.
// A tab that is closed, or that never starts, is refused at once. Killed, this leaves the tab at work.
async function inTab(registry, name, open) {
  const { dir } = registry;
  let tab = open;
  const end = (why) => {
    drop(dir, name, 'turn');
    release(dir, name, tab);
    refuse('opencode-failed', why);
  };
  if (!tab) {
    const session = { address: 'OC', name };
    const runner = fileURLToPath(new URL('./runner/delegate.mjs', import.meta.url));
    try {
      const group = `jorch-${registry.id}-OC-${name}-${Date.now()}`;
      const look = openWindow(registry, session, wrap(registry, group, [process.execPath, runner, dir, name]));
      console.error(`The tab OC ${name}: ${look}`);
    } catch (error) {
      drop(dir, name, 'turn');
      release(dir, name);
      throw error;
    }
    const pane = paneOf(registry, session);
    tab = pane && identity(pane);
    if (tab) {
      locked(dir, () => {
        const held = conversationOf(dir, name);
        if (held?.holder === identity()) put(dir, name, 'json', { ...held, holder: tab }); // the turn is the tab's from here
      });
    }
  }
  for (const late = Date.now() + CLAIM; ; await pause(100)) {
    // The process first: what it has written before it ended is there.
    const isLost = !alive(tab) || (!get(dir, name, 'tab') && Date.now() > late);
    const done = get(dir, name, 'done');
    if (done?.waiter === identity()) { // that of another command is left to it
      drop(dir, name, 'done');
      return done.code ? refuse(done.code, done.message) : done.answer;
    }
    if (isLost) end(`the tab OC ${name} was closed, or never started, before it gave an answer`);
  }
}

// The name is free again. What stays is that its gate has opened it.
async function forget(registry, actor, name) {
  const { dir } = registry;
  if (!actor.session) await checkHuman('the human forgets it from a terminal, or the session that opened it');
  locked(dir, () => {
    let held;
    try {
      held = conversationOf(dir, name);
    } catch (error) {
      if (actor.session) throw error; // nobody can tell who opened it: the human does
    }
    if (held === null) refuse('no-conversation', `no conversation is named ${name}`);
    if (actor.session && held.session !== actor.session) refuse('human-only', `only the session that opened ${name}, or the human, forgets it`);
    if (alive(held?.holder)) refuse('busy', `a turn of ${name} is being played`);
    if (alive(get(dir, name, 'tab')?.process)) refuse('busy', `the tab OC ${name} is open: q in it closes it`);
    drop(dir, name, 'json');
  });
  return `The conversation ${name} is forgotten`;
}

export async function delegate(registry, actor, asked) {
  const { dir } = registry;
  sweep(dir);
  if (asked.forget !== undefined) return forget(registry, actor, asked.forget);
  const { to, name: called, window } = asked;
  const held = to === undefined ? undefined : conversationOf(dir, to);
  if (to !== undefined && !inUse(held)) refuse('no-conversation', `no conversation is named ${to}`);
  if (held?.sent >= FOLLOW_UPS) refuse('follow-ups-spent', `${to} has had its ${FOLLOW_UPS} follow-ups: a new yes opens another one`);
  if (called !== undefined && inUse(conversationOf(dir, called))) {
    refuse('name-taken', `a conversation is named ${called} already: go on with --to ${called}, or give another name`);
  }
  const what = await leaving(registry, actor, asked, held);
  const { label, commit, base, model, repo, trunk, text, subject, question, hasQuota } = what;
  const words = ['jorch delegate', commit, ...(to === undefined ? [] : ['--to', to]), '--file', shellQuote(resolve(asked.file)),
    ...(base ? ['--since', base] : []), ...(to === undefined ? ['--model', shellQuote(model), '--repo', label] : []),
    ...(called === undefined ? [] : ['--name', called])];
  if (!asked.send) {
    const quota = hasQuota ? `${openaiLine(await openaiUsage(dir), Date.now())}\n` : '';
    const shown = `Nothing is sent. This would leave:\n${quota}${text}\n\n`;
    if (!actor.session || to !== undefined) return `${shown}To send it: ${words.join(' ')} --send`;
    const file = join(process.env.JORCH_OUT ?? refuse('no-folder', 'JORCH_OUT is not set: the question has no place'), `${subject}.json`);
    const options = OPTIONS.map(([marked, , description]) => ({ label: marked.replace(' (Recommended)', ''), description }));
    const choice = JSON.stringify({ about: actor.session, subject, question: `${ASKS}\n${quota}${text}`, options }, null, 2);
    orRefuse('no-folder', `cannot write ${file}`, () => writeFileSync(file, choice, { mode: 0o600 }));
    return `${shown}Ask the human: jorch gate ask arbitration --file ${shellQuote(file)}
Once they have chosen to send it: ${words.join(' ')} --send`;
  }

  let gate = null;
  if (!actor.session) await checkHuman('the human sends it from a terminal, or a session that jorch has started on their yes');
  else if (to === undefined) gate = checkYes(registry, actor, what, `${words.join(' ')} gives the question`);
  else {
    if (held.session !== actor.session) refuse('no-yes', `the yes to ${to} was given in ${held.session ?? 'no session'}: ${actor.session} has none`);
    checkYes(registry, actor, held, `without it, ${to} has no follow-up`);
  }
  const { prepare } = readProject(repo, `refs/heads/${trunk}`, projectOf(registry, repo));
  const name = to ?? called;
  const order = { ...what, prepare, name, ...(to === undefined && name && { id: `ses_${randomBytes(12).toString('hex')}` }), isFollowUp: to !== undefined };
  // What the tab needs of this caller: it has the environment of the tmux server.
  const env = cleanEnv({ ...outsideTmp(registry), ...(process.env.XDG_DATA_HOME && { XDG_DATA_HOME: process.env.XDG_DATA_HOME }) });
  delete env.TERM;
  const tab = name && claim(dir, actor, name, what, { gate, isFirst: to === undefined, viaTab: window, order: { ...order, env } });
  const answer = window || tab ? await inTab(registry, name, tab)
    : await play(dir, { ...order, id: order.id ?? held?.id }).finally(() => name && release(dir, name));
  return `Answer of ${model} on ${label} at ${commit}:\n${harmless(answer)}`;
}
