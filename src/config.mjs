// What every other module needs before it can work: refusals, constants, folders, environment, project file.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The rules said no: exit code 3. Anything else thrown is a usage error (2) or a defect (1).
export class Refusal extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
  }
}
export class UsageError extends Error {}
export const refuse = (code, reason) => { throw new Refusal(code, reason); };

// The result of `act`; its failure is a refusal, which gives the reason.
export function orRefuse(code, what, act) {
  try {
    return act();
  } catch (error) {
    return refuse(code, `${what}: ${error.message}`);
  }
}

// On one line, for a text of another program that goes in one of jorch.
export const oneLine = (text) => text.trim().replace(/\s*\p{Cc}+\s*/gu, ' ');

// What an agent or the human wrote is data: marked as quoted, so that no line of it passes for one of jorch.
export const quoted = (text) => text.split(/\r\n|\r|\n/).map((line) => `  > ${line}`).join('\n');

// For a text that a session may have written: no control character of it reaches a terminal, nor one that reverses a line.
const UNSHOWN = /[\p{Cc}\p{Bidi_Control}]/gu;
export const shown = (text) => text.replace(UNSHOWN, '\uFFFD');
// The same for a whole output, whose line feeds stay.
export const shownLines = (text) => text.split('\n').map(shown).join('\n');
// The same for JSON on one line, which stays the same data: `JSON.stringify` leaves raw what is above U+001F.
export const shownJson = (value) => JSON.stringify(value)
  .replace(UNSHOWN, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`);

// One word for a shell, whatever it holds.
export const shellQuote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

// The command that starts the orchestrator again as `row`, a session, was: without its key file, the payer would change.
export const restartCommand = ({ repo, permission_mode: mode, key_file: key }) =>
  `jorch start ${shellQuote(repo)} --permission-mode ${mode}${key ? ` --api-key-file ${shellQuote(key)}` : ''} --replace`;
// For one that holds the role and no longer runs: the resume keeps its conversation, which a new one loses.
export const resumeCommand = (row) => `jorch resume ${row.address}, or if that fails: ${restartCommand(row)}`;
// What makes a session whose hooks are too old act again.
export const wayBack = (row) => (row.type === 'orchestrator' ? `the human closes its window, then runs: ${resumeCommand(row)}`
  : `close its window, then jorch resume ${row.address}`);

// The same, where the reason does not matter.
export function tryOr(act, otherwise) {
  try {
    return act();
  } catch {
    return otherwise;
  }
}

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// How long a reservation holds when its process lives but gives no result, in milliseconds.
export const START_DELAY = 2 * 60_000;
export const MISSING_DELAY = 10_000; // for a harness whose command is missing, as during its update
export const CHECK_DELAY = 55 * 60_000; // two tries, each a preparation then the criterion, at their longest
export const WRITE_DELAY = 150 * 60_000; // a preparation, then a call of OpenCode of 2 hours at most
export const INTEGRATION_DELAY = 60 * 60_000; // a preparation and three commands of a merge at most, at their longest
export const HEAVY_DELAY = 60 * 60_000; // for a command of `jorch-heavy`
export const UPDATE_DELAY = 60 * 60_000; // for an update that waits for what is under way

// The most bytes of notes that a start prompt holds. It is one argument of the harness command, and Linux refuses one of 128 KB
// or more: the rest of the prompt keeps the other half. A note is never edited: above this, its plan could never start again.
export const PROMPT_NOTES = 64 * 1024;

// The delays of what waits for somebody, compared with times of the registry.
export const REQUEST_DEADLINE = 60 * 60_000;
export const DELIVERY_DELAY = 10 * 60_000;
export const OWN_DELAY = 5_000; // after the turn in which the human answered, for what its session is then doing about it
export const SILENCE_DELAY = 2 * 60 * 60_000;

// The size of its context, in tokens, at which a session is told to be relieved, and what separates each reminder from the next.
export const CONTEXT_THRESHOLD = 200_000;
export const CONTEXT_STEP = 50_000;

// From the command of a handover to its transfer: past it, the outgoing session keeps the job.
export const HANDOVER_DELAY = 10 * 60_000;

// The words by which a handover note would give a state: the stored and observed ones of the model, and what is said for them.
export const STATES = `no go, draft, ready, open, framed, abandoned, queued, running, todo, done, failed, launched, active, reported,
  relieved, closed, waiting, interrupted, handing-over, asked, decided, lapsed, answered, withdrawn, lifted, expired, requested,
  refused, prepared, integrated, pushed, reverted, merged, pending`.split(/,\s+/);

// Who is the orchestrator: a session keeps the role, with every right, as long as its handover is open.
export const HOLDS_LEASE = "lease.state IN ('active', 'handing-over')";

// The number of the hooks that a start gives to its harness. Raised only for a version with which a session started before could not
// work, never for a step of the schema alone: a session that was given an older one can no longer act, until it is resumed.
export const HOOKS = 7;

export function stateDir(env = process.env) {
  const base = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return resolve(env.JORCH_STATE_DIR || join(base, 'jorch'));
}

// The settings of the human, `slots`, `push`, `heavy` and `memory`, in the state folder `dir`: read at each call, so that they hold at
// once. Each key is judged by whoever needs it: a wrong one holds back nothing of the others.
export function settingsOf(dir) {
  const file = join(dir, 'config.json');
  const settings = orRefuse('bad-config', `${file} cannot be read`, () => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  });
  return isObject(settings) ? settings : refuse('bad-config', `${file} must hold a JSON object`);
}
const isObject = (value) => Object.prototype.toString.call(value) === '[object Object]';

// How many heavy works may be played at once, the command that says whether another program works here, and the bytes of memory that
// must be free for one to go beside another, null for none: { places, busy, free, wrong }. Nothing waits for a repair: `wrong` says in
// one line what cannot be used, and counts as left out; null when all is right. `machine`: the memory of this one.
export function heavyOf(dir, machine = totalmem()) {
  const found = { places: 1, busy: null, free: null, wrong: null };
  try {
    const { heavy = {} } = settingsOf(dir);
    if (!isObject(heavy)) refuse('bad-config', `it must be { "places", "busy", "free" }, not ${JSON.stringify(heavy)}`);
    const { places = 1, busy = null, free = 'none', ...rest } = heavy;
    const wrong = Object.keys(rest).map((key) => `heavy.${key} is not a setting`);
    if (Number.isInteger(places) && places > 0) found.places = places;
    else wrong.push(`heavy.places must be a whole number above 0, not ${JSON.stringify(places)}`);
    if (isList(busy)) found.busy = busy;
    else if ('busy' in heavy) wrong.push(`heavy.busy must be a command, a list of words, not ${JSON.stringify(busy)}`);
    const bytes = sizeOf(free, machine);
    if (bytes === undefined) wrong.push(`heavy.free must be ${SIZE_FORM}, not ${JSON.stringify(free)}`);
    else found.free = bytes;
    if (wrong.length) found.wrong = `${join(dir, 'config.json')}: ${wrong.join('; ')}: left out`;
  } catch (error) {
    found.wrong = `heavy is left out: ${oneLine(error.message)}`;
  }
  return found;
}

const GB = 1024 ** 3;
const SHARES = { session: 40, total: 60 }; // percent of the memory of the machine, without a setting

// The bytes of a percentage or a size, or null when it is neither.
function bytesOf(value, machine) {
  const [, count, unit] = /^(\d+)([%GM])$/.exec(typeof value === 'string' ? value : '') ?? [];
  if (!unit || (unit === '%' && Number(count) > 100)) return null;
  const bytes = unit === '%' ? Math.floor((machine * count) / 100) : count * (unit === 'G' ? GB : GB / 1024);
  return Number.isSafeInteger(bytes) ? bytes : null;
}

const SIZE_FORM = 'a percentage from "1%" to "100%", a size in "G" or "M", or "none", that gives 1 GB at least';
// What a setting of memory asks, in bytes, null for "none"; undefined when it is of another form, or below 1 GB.
function sizeOf(value, machine) {
  if (value === 'none') return null;
  const bytes = bytesOf(value, machine);
  return bytes >= GB ? bytes : undefined;
}

// The limits of memory of each session and of all of them together, in bytes, null for none: { session, total, wrong }, `wrong` as
// for `heavyOf`. `machine`: the memory of this one.
export function memoryOf(dir, machine = totalmem()) {
  const share = (percent) => Math.max(GB, Math.floor((machine * percent) / 100));
  const found = { session: share(SHARES.session), total: share(SHARES.total), wrong: null };
  try {
    const { memory = {} } = settingsOf(dir);
    if (!isObject(memory)) refuse('bad-config', `it must be { "session", "total" }, not ${JSON.stringify(memory)}`);
    const wrong = Object.keys(memory).filter((key) => !(key in SHARES)).map((key) => `memory.${key} is not a setting`);
    for (const key of Object.keys(SHARES).filter((key) => key in memory)) {
      const value = memory[key];
      const bytes = sizeOf(value, machine);
      if (bytes === undefined) wrong.push(`memory.${key} must be ${SIZE_FORM}, not ${JSON.stringify(value)}`);
      else found[key] = bytes;
    }
    if (wrong.length) found.wrong = `${join(dir, 'config.json')}: ${wrong.join('; ')}: left out`;
  } catch (error) {
    found.wrong = `memory is left out: ${oneLine(error.message)}`;
  }
  return found;
}

// Where jorch pushes the trunk of the repository `name`: { remote, address, forge }, or undefined without the setting.
export function pushOf(dir, name) {
  const { push = {} } = settingsOf(dir);
  const { remote, address, forge } = Object(Object(push)[name]);
  const given = [remote, address].every((text) => typeof text === 'string' && text.trim());
  if (isObject(push) && !Object.hasOwn(push, name)) return undefined;
  if (given && ['gitlab', 'github', 'none'].includes(forge)) return { remote, address, forge };
  const form = `{ "${name}": { "remote", "address", "forge" } }, the forge being "gitlab", "github" or "none"`;
  return refuse('bad-config', `push in ${join(dir, 'config.json')} must give ${form}`);
}

// What the remote of the repository `name` was last seen to hold: `commit`, with the `folder`, the `trunk` and the `address` that it is
// about. One that cannot be read counts as missing.
export const heldOf = (dir, name) => tryOr(() => Object(JSON.parse(readFileSync(join(dir, 'push', `${name}.json`), 'utf8'))), {});

const KEPT = new Set(['PATH', 'HOME', 'USER', 'SHELL', 'LANG', 'TERM', 'TMPDIR', 'XDG_RUNTIME_DIR']);

// The whole environment of a harness, a criterion or a test run: what the caller has beyond this list never leaks into it.
export function cleanEnv(extra = {}) {
  const kept = Object.entries(process.env).filter(([name]) => KEPT.has(name) || name.startsWith('LC_'));
  return { ...Object.fromEntries(kept), ...extra };
}

// The only call to git, with a clean environment: a GIT_DIR of the caller would silently send it elsewhere. Any other status than
// the `expected` ones throws. GIT_OPTIONAL_LOCKS: looking at a worktree must not make a commit of its session fail.
export function runGit(target, args, expected = [0], input = '', extra = {}, encoding = 'utf8', maxBuffer = 2 ** 28) {
  const env = cleanEnv({ GIT_OPTIONAL_LOCKS: '0', LANGUAGE: 'en', ...extra }); // what git writes is read: not translated
  // The removal of a worktree or a branch stops with this process: left alone, it would go on in what a reopening makes there.
  const [command, ...before] = args[1] === 'remove' || args.includes('-D') ? ['setpriv', '--pdeathsig', 'TERM', 'git'] : ['git'];
  const done = spawnSync(command, [...before, '-C', target, ...args], { env, encoding, input, maxBuffer });
  if (expected.includes(done.status) && done.error?.code !== 'ENOBUFS') return done; // cut short, even where git ended well
  throw new Error(`git ${args.join(' ')} failed in ${target}: ${done.error?.message ?? done.stderr.trim()}`);
}

// The output of a command that must succeed, without its last line feed. `target` is an absolute path.
export const git = (target, args, input, env) => runGit(target, args, [0], input, env).stdout.replace(/\n$/, '');

// The harness, the window and the process group. Imported on demand: most verbs need none of them.
export async function loadAdapters() {
  const file = process.env.JORCH_ADAPTERS;
  const adapters = await import(file ? pathToFileURL(resolve(file)).href : new URL('./adapters.mjs', import.meta.url).href);
  approved = adapters.isTrusted;
  return adapters;
}
// Whether the harness may start in a folder without a question. Known once a command has loaded the adapters, and asked only by those
// that have: the modules that the registry reaches cannot wait for them, nor can a transaction.
let approved = () => true;
export const isTrusted = (path) => approved(path);

const isWords = (value) => Array.isArray(value) && value.every((word) => typeof word === 'string' && word !== '');
export const isList = (value) => isWords(value) && value.length > 0;
const PROJECT = { prepare: isList, 'test.command': isList, 'test.match': isList, notCode: isWords, documents: isWords, texts: isList, suite: isList };

// Read at a commit, never in a worktree: a run must not be able to change what judges it. `where`: how a refusal names the file.
export function readProject(repo, commit, where = `jorch.json at ${commit}`) {
  const read = () => git(repo, ['cat-file', 'blob', `${commit}:jorch.json`]);
  const text = orRefuse('no-project-file', `cannot read ${where}`, read);
  const project = orRefuse('bad-project-file', `${where} is not JSON`, () => JSON.parse(text));
  const { test, ...flat } = Object(project);
  for (const [key, value] of Object.entries(Object(test))) flat[`test.${key}`] = value;
  const unknown = Object.keys(flat).find((key) => !Object.hasOwn(PROJECT, key) || (key in project && key.includes('.')));
  if (unknown !== undefined) refuse('bad-project-file', `${where}: unknown key ${unknown}`);
  // What may be left out: `documents`, what a framing may land, `texts`, the command played on a text before it lands, and `suite`,
  // the whole suite, played on the merge of a run.
  const mayLack = (key) => ['documents', 'texts', 'suite'].includes(key) && !(key in flat);
  const wrong = Object.keys(PROJECT).find((key) => !PROJECT[key](flat[key]) && !mayLack(key));
  if (wrong) refuse('bad-project-file', `${where}: ${wrong} must be a list of non-empty strings`);
  // Accepted elsewhere, by a `.gitignore` for instance, these forms match nothing here: what they protect would not be protected.
  const globs = ['test.match', 'notCode', 'documents'].flatMap((key) => flat[key] ?? []);
  const dead = globs.find((glob) => /^(!(?!\()|\.{0,2}\/)|\/$/.test(glob));
  const way = 'write it from the root, without ./ or / before it nor / after it; a ! excludes only as in !(name)/**';
  if (dead) refuse('bad-project-file', `${where}: the pattern ${dead} matches no file: ${way}`);
  return project;
}
