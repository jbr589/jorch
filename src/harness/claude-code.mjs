// Claude Code: how to start it, and how to read who wrote in its conversations.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  closeSync, cpSync, fstatSync, globSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv, git, refuse, shellQuote, tryOr } from '../config.mjs';

const MODES = ['acceptEdits', 'auto', 'manual', 'plan'];
const PLUGIN = fileURLToPath(new URL('../../.claude', import.meta.url));
const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const WAIT_TIMEOUT = 86_400; // seconds: the harness then ends the hook in silence, so `wait` ends before
export const TESTED = '2.1.358'; // the last version of Claude Code tested, which README.md and docs/getting-started.md give too

// The modes that decide in place of the human (bypassPermissions, dontAsk) are not in the list.
export function checkMode(mode) {
  if (!MODES.includes(mode)) refuse('permission-mode', `${mode} is not one of ${MODES.join(', ')}`);
}

// The temporary folder of a session: what it runs takes TMPDIR, and Claude Code puts its own files under the other one.
export const temporaryEnv = (folder) => ({ TMPDIR: folder, CLAUDE_CODE_TMPDIR: folder });

// Claude Code runs this before each Bash command, in the shell of the command: what it starts is then chosen by the system before
// the harness, when memory lacks. `>|`, since `noclobber` would refuse `>`. It never prints nor changes the result.
const RAISE = '{ echo 500 >| /proc/self/oom_score_adj; } 2>/dev/null || :\n';

// A copy for each session, in its folder `dir`, without the right of writing: a command that appends to `$CLAUDE_ENV_FILE` would
// otherwise write into what every session runs.
export function shellEnv(dir) {
  const file = join(dir, 'shell-env.sh');
  rmSync(file, { recursive: true, force: true });
  writeFileSync(file, RAISE, { mode: 0o400, flag: 'wx' });
  return { CLAUDE_ENV_FILE: file };
}

// The setting by which the harness gets a key: it runs the command itself, so the key is in no environment.
export const keySettings = (file) => ({ apiKeyHelper: `cat ${shellQuote(file)}` });

// Refuses a key file that cannot pay, before anything is reserved, else returns a warning, or nothing. The content is read to know
// that there is one, and goes nowhere. Looked at before it is read: a FIFO would hang, and the pipe of `<(command)` is read once.
export function checkKey(file) {
  if (!file) return;
  const no = (what) => refuse('no-key', `the key file ${file} ${what}: it must hold the API key that pays for this session`);
  const read = (act) => {
    try {
      return act();
    } catch (error) {
      return no(error.code === 'ENOENT' ? 'is missing' : `cannot be read (${error.code})`);
    }
  };
  const stat = read(() => statSync(file));
  if (!stat.isFile()) no('is not a regular file');
  if (!read(() => readFileSync(file, 'utf8')).trim()) no('is empty');
  if (stat.mode & 0o044) return `others can read ${file}: chmod 600 it`;
}

// What the `env` of a settings file may set that wins over the key of jorch, or sends it elsewhere: it has only its own setting.
const PROVIDERS = 'BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS|ANTHROPIC_GOOGLE_CLOUD';
const RIVALS = new RegExp(`^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_(${PROVIDERS}))$`);

// One warning for each settings file that sets some, never with a value. A file that cannot be read as expected says nothing.
export function keyRivals(repo) {
  const own = ['settings.json', 'settings.local.json'].map((name) => join(repo, '.claude', name));
  return [join(homedir(), '.claude', 'settings.json'), ...own].flatMap((file) => {
    const env = tryOr(() => Object(JSON.parse(readFileSync(file, 'utf8')).env), {});
    const off = (name) => name.startsWith('CLAUDE_CODE_USE_') && /^(0|false|no|off)$/i.test(env[name]);
    const names = Object.keys(env).filter((name) => RIVALS.test(name) && String(env[name] ?? '') && !off(name)).join(', ');
    const risk = 'another account may pay, or your key may be sent elsewhere';
    const act = 'If you do not want that, take it out of env, then run jorch start again with --replace';
    return names ? [`${file} sets ${names} under env: ${risk}. ${act}`] : [];
  });
}

// A sentence when the Claude Code installed is newer than the one tested; nothing when it is not, or cannot be told.
export function newerVersion() {
  const read = { env: cleanEnv(), encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' };
  const { status, stdout } = spawnSync('claude', ['--version'], read);
  const [, found = ''] = (status === 0 && /^(\d+\.\d+\.\d+) \(Claude Code\)/.exec(stdout)) || [];
  const newer = `Claude Code ${found} is newer than ${TESTED}, the last version tested`;
  if (found.localeCompare(TESTED, 'en', { numeric: true }) > 0) return newer;
}

// The setting that wins over the effort of a definition and of an option, in what a session of this repository reads: a sentence.
export function effortRival(repo, trunk) {
  const name = 'CLAUDE_CODE_EFFORT_LEVEL';
  const files = {
    [`.claude/settings.json on ${trunk}`]: () => git(repo, ['cat-file', 'blob', `refs/heads/${trunk}:.claude/settings.json`]),
    '~/.claude/settings.json': () => readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'),
  };
  for (const [file, read] of Object.entries(files)) {
    const value = tryOr(() => JSON.parse(read()).env[name], null);
    if (value) return `${name}, in ${file}, wins over this effort: ${JSON.stringify(value)}.`;
  }
}

// Above it, the question tool shows nothing: of a question, and of the label or the description of an option, as `length` counts them.
export const QUESTION_LIMIT = 1990;

// The files that every session reads as its rules, at any depth: a framing never lands them. Whatever the letter case, since a
// file system that ignores it would give the harness the same file.
export const isRules = (path) => /(^|\/)(claude(\.local)?\.md|agents\.md|\.claude)(\/|$)/i.test(path);

// Trust is recorded for the main checkout, and its linked worktrees inherit it. A trusted parent folder is not enough.
export const isTrusted = (repo) =>
  tryOr(() => {
    const { projects } = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8'));
    return projects[realpathSync(repo)].hasTrustDialogAccepted === true;
  }, false);

// The plugin folder, or a copy of it in `dir` whose definition of a role has the level asked: nothing else differs. The one of a
// former start goes in any case.
function pluginFor(dir, { role, ...level }) {
  const copy = join(dir, 'plugin');
  rmSync(copy, { recursive: true, force: true });
  if (!role) return PLUGIN;
  cpSync(PLUGIN, copy, { recursive: true });
  const file = join(copy, 'agents', `${role}.md`);
  let text = readFileSync(file, 'utf8');
  for (const [key, value] of Object.entries(level).filter(([, asked]) => asked)) {
    // In the place of its line in the header, else at the end of it.
    text = text.replace(new RegExp(`^(---\\n(?:(?!---\\n|${key}:).*\\n)*)(?:${key}:.*\\n)?`), `$1${key}: ${value}\n`);
  }
  writeFileSync(file, text);
  return copy;
}

// The command of a start, or of a resume when the session already has a conversation. The hooks travel in a settings file written
// in `dir`: nothing is installed in the target repository. `level`: the one of a role, or, without any, of the session itself.
export function launchArgs(session, dir, prompt, level) {
  checkMode(session.permission_mode);
  const settings = join(dir, 'settings.json');
  const jorch = `${shellQuote(process.execPath)} ${shellQuote(CLI)}`;
  const hooks = [{ type: 'command', command: `${jorch} hook` }];
  // In the background, and its exit code 2 wakes the session with what it says. Only one stays alive.
  const wait = { type: 'command', command: `${jorch} wait --hook ${WAIT_TIMEOUT}`, asyncRewake: true, timeout: WAIT_TIMEOUT };
  const [armed, told] = [[{ hooks: [...hooks, wait] }], [{ hooks }]];
  const events = { SessionStart: armed, UserPromptSubmit: armed, Stop: armed, StopFailure: told, Interrupt: told };
  [events.PermissionRequest, events.PostToolUse] = [told, [{ matcher: 'AskUserQuestion', hooks }]];
  const key = session.key_file && keySettings(session.key_file);
  writeFileSync(settings, JSON.stringify({ hooks: events, ...key }), { mode: 0o600 });
  const own = level && !level.role ? level : {};
  return [
    ...['claude', '--name', `${session.address} ${session.name}`, '--permission-mode', session.permission_mode],
    ...['--settings', settings, '--plugin-dir', pluginFor(dir, level ?? {})],
    session.chrome ? '--chrome' : '--no-chrome', // always one: the setting of the human never decides
    ...(own.model ? ['--model', own.model] : []), ...(own.effort ? ['--effort', own.effort] : []),
    ...(session.harness_id ? ['--resume', session.harness_id] : []),
    ...['--', prompt], // after `--`, a prompt that looks like an option stays a prompt
  ];
}

// How a prompt sent by jorch is recognized later: the harness records it as typed by the human.
export const fingerprint = (prompt) => createHash('sha256').update(prompt.trim()).digest('hex');

// The rows of a conversation, null for each that cannot be read and undefined for an empty line; when its file cannot be read,
// what `failed` makes of the error.
const rowsOf = (path, failed = () => undefined) => {
  try {
    const row = (line) => (line.trim() ? tryOr(() => JSON.parse(line), null) : undefined);
    return readFileSync(path, 'utf8').split('\n').map(row);
  } catch (error) {
    return failed(error);
  }
};
const folderOf = (path) => path.replace(/\.jsonl$/, '');

// A row of the results of tools alone, without a word of the human: neither beside them, nor in them.
const toolsAlone = (row) => tryOr(() => row.message.content.every((block) => block.type === 'tool_result')
  && whoWroteRow(row, [], [], []) === 'machine');

// The first prompt of a conversation, when jorch sent it: not of one that the human opened with `/resume`, or began with `/clear`,
// nor of one whose beginning cannot be read. It is its first row of type `user`, the notices of the harness passed, with the
// results of the tools of their turns. A notice is told by its `origin`: its text, anybody can type.
function promptOfJorch(rows, sentPrompts) {
  let noticed = false;
  const first = rows?.find((row) => {
    if (!row) return true;
    if (row.type !== 'user') return false;
    if (row.origin?.kind !== 'task-notification') return !(noticed && toolsAlone(row));
    noticed = true;
    return false;
  });
  const text = tryOr(() => [first.message.content].flat().map((block) => block.text ?? block).join('\n'));
  return text && sentPrompts.includes(fingerprint(text)) ? text : undefined;
}

// The mark that takes a conversation out of the lists of Claude Code, which takes it off itself at the next prompt; not
// documented. Only a conversation that jorch began: any other one is left alone. `still` is asked just before the rename.
export function archive(path, sentPrompts, still) {
  if (!promptOfJorch(rowsOf(path), sentPrompts)) return;
  const folder = folderOf(path);
  mkdirSync(folder, { recursive: true });
  const [file, draft] = [join(folder, 'archived.json'), join(folder, `archived.${process.pid}`)];
  try {
    writeFileSync(draft, JSON.stringify({ archived: true, at: new Date().toISOString(), by: 'sdk' }));
    if (still()) renameSync(draft, file);
  } finally {
    rmSync(draft, { force: true });
  }
}

const numberIn = (it, ...names) => names.reduce((sum, name) => sum + (Number(Object(it)[name]) || 0), 0);

// Counts an answer in `answers`, [read, written] in tokens, once whatever its rows. Returns what it wrote that was not counted yet.
function countAnswer({ uuid, message }, answers) {
  const { id = uuid, usage } = Object(message);
  const [read, written] = answers.get(id) ?? [0, 0];
  const now = Math.max(written, numberIn(usage, 'output_tokens'));
  const given = numberIn(usage, 'input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens');
  answers.set(id, [Math.max(read, given), now]);
  return now - written;
}

// The last amount of a conversation, a total that goes on after a resume, and whether nothing is missing in it. The harness writes one,
// without a time, when its process ends, and none when it is killed: what no amount follows before the next start is lost.
function lastAmount(rows, starts, answers) {
  let [amount, whole, open, before, wrote, counted] = [null, true, false, -Infinity, 0, 0];
  for (const row of rows.filter(Boolean)) {
    const at = Date.parse(row.timestamp);
    if (open && starts.some((start) => before < start && start <= at)) whole = false;
    if (['user', 'assistant'].includes(row.type)) [open, before] = [true, at || before];
    if (row.type === 'assistant') wrote += countAnswer(row, answers);
    if (row.type !== 'cost-state' || !Number.isFinite(row.totalCostUSD)) continue;
    const total = Object.values(Object(row.modelUsage)).reduce((sum, used) => sum + numberIn(used, 'outputTokens'), 0);
    // A start that jorch does not know shows by its tokens: the conversation wrote more than was newly counted.
    const fresh = total - counted;
    if (wrote > (fresh && fresh + 50)) whole = false;
    [amount, open, wrote, counted] = [row, false, 0, total];
  }
  return { amount, whole: whole && !open && !amount?.hasUnknownModelCost };
}

// What a session has cost, as the harness wrote it: { usd, models, whole }, `models` being the dollars of each. When a part is missing,
// `whole` is false, with the tokens of its answers and of its agents, `read` and `written`; `usd` is null without any amount. Null:
// nothing can be read. `conversations`: { path, cleared }, the last true for one that `/clear` began in its window. `starts`: when
// jorch started it, in ms. Not documented either: what is not recognized is missing, never an error.
export function costOf(conversations, sentPrompts, starts) {
  const [cost, answers, begun] = [{ usd: null, models: {}, whole: true }, new Map(), new Map()];
  for (const { path, cleared } of conversations) {
    const rows = rowsOf(path);
    const first = rows && (cleared ? path : promptOfJorch(rows, sentPrompts));
    // One of elsewhere holds what others have spent; a branch, which begins as its origin, maybe what its origin has.
    const own = first && !begun.has(first);
    if (own) begun.set(first, folderOf(path));
    const { amount, whole } = own ? lastAmount(rows, starts, answers) : { whole: false };
    cost.whole &&= whole;
    if (amount) cost.usd += amount.totalCostUSD;
    for (const [model, used] of Object.entries(Object(amount?.modelUsage))) {
      cost.models[model] = (cost.models[model] ?? 0) + numberIn(used, 'costUSD');
    }
  }
  if (!begun.size) return null;
  if (cost.whole && cost.usd !== null) return cost;
  const agents = [...begun.values()].flatMap((cwd) => globSync('subagents/**/*.jsonl', { cwd }).map((file) => join(cwd, file)));
  for (const row of agents.flatMap((path) => rowsOf(path) ?? [])) if (row?.type === 'assistant') countAnswer(row, answers);
  const [read, written] = [0, 1].map((nth) => [...answers.values()].reduce((sum, tokens) => sum + tokens[nth], 0));
  return { ...cost, whole: false, read, written };
}

const MACHINE = ['peer', 'task-notification', 'auto-continuation'];
const MACHINE_TEXT = /^<(?:task-notification|agent-message|cross-session-message)\b/;

const textOfRow = (content) => (Array.isArray(content) ? content.filter((block) => block?.type === 'text').map((block) => block.text)
  .join('\n') : content);

// Whether this row, which the harness signs as the machine's, accounts for a line queued without its text at `at`: not one whose text
// was queued, since that line accounts for it already.
function signedThen(other, rows, at) {
  const queued = other.type === 'attachment' && other.attachment?.type === 'queued_command';
  if (other.type !== 'user' && !queued) return false;
  if (!MACHINE.includes((queued ? other.attachment : other).origin?.kind)) return false;
  if (!(Math.abs((queued ? Date.parse(other.timestamp) : other.sentAtMs) - at) < 100)) return false;
  const text = textOfRow(queued ? other.attachment.prompt : other.message?.content);
  return !rows.some((line) => line.type === 'queue-operation' && line.operation === 'enqueue' && line.content && line.content === text);
}

// Undefined for a row that does not count. `sent` loses the fingerprint it recognizes: the same text typed again is the human.
function whoWroteRow(row, rows, sent, gateAnswers) {
  const { type, attachment, message } = row;
  // Nobody signs the queue: its text is judged. The fingerprint stays in `sent`, for the row that the prompt leaves once given.
  if (type === 'queue-operation' && row.operation === 'enqueue') {
    const ours = (text) => sent.includes(fingerprint(String(text)));
    // At a resume, the prompt may be queued without its text: the row that it leaves says when it was sent, to the millisecond or so.
    const sentThen = (other) => Math.abs(other.sentAtMs - Date.parse(row.timestamp)) < 100 && ours(other.message?.content);
    const machine = row.content ? MACHINE_TEXT.test(row.content) || ours(row.content)
      : rows.some((other) => sentThen(other) || signedThen(other, rows, Date.parse(row.timestamp)));
    return machine ? 'machine' : 'unknown';
  }
  const queued = type === 'attachment' && attachment.type === 'queued_command';
  if (type !== 'user' && !queued) return undefined;
  const { origin, isMeta, content } = queued ? { ...attachment, content: attachment.prompt } : { ...row, content: message.content };
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content) }];
  const text = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n');
  const result = blocks.find((block) => block.type === 'tool_result');
  if (result) {
    const { questions, answers, annotations } = Object(row.toolUseResult);
    const answered = questions && Object.keys({ ...answers, ...annotations }).length; // it may close without anybody
    const hook = row.permissionDecision?.source === 'hook'; // a hook has answered in the place of the human
    if (answered) return hook || gateAnswers.includes(result.tool_use_id) ? 'machine' : 'human';
    // Words added to a refusal are in a field of their own; those added to an approval are a text beside the result.
    if (row.userFeedback || (text && /^user/.test(row.permissionDecision?.source))) return 'human';
    return text || (result.is_error && /the user said:/.test(JSON.stringify(result.content))) ? 'unknown' : 'machine';
  }
  if (origin?.kind === 'human') {
    const known = sent.indexOf(fingerprint(text));
    if (known < 0) return 'human';
    sent.splice(known, 1);
    return 'machine';
  }
  if (origin ? MACHINE.includes(origin.kind) : isMeta || row.isCompactSummary) return 'machine';
  // "[Request interrupted: ..." without "by user" is the harness speaking of itself.
  return !origin && /^(?:\[Request interrupted by user|<bash-input>)/.test(text) ? 'human' : 'unknown';
}

// Who wrote in a session since a time in ms: `human`, `machine-only` or `unknown`. `transcripts`: all its files; `sentPrompts`:
// fingerprints; `gateAnswers`: tool-use ids of the answers that decided a gate. The format is not documented: what is not
// recognized is unknown, never the machine, and what has no readable time counts. A conversation without any input, of whatever
// time or origin, proves nothing: it may have been emptied.
export function whoWrote(transcripts, sentPrompts, gateAnswers, since = 0) {
  const sent = [...sentPrompts];
  const seen = new Set(transcripts.length ? [] : ['unknown']);
  const lines = (path) => tryOr(() => readFileSync(path, 'utf8').split('\n').filter(Boolean), ['?']);
  const read = (line) => tryOr(() => Object(JSON.parse(line)), { type: 'user' }); // without a message: unknown
  const files = transcripts.map((path) => lines(path).map(read));
  const rows = files.flat();
  for (const file of files) {
    const all = file.map((row) => [row, tryOr(() => whoWroteRow(row, rows, sent, gateAnswers), 'unknown')]);
    for (const [row, who] of all) if (!(Date.parse(row.timestamp) < since)) seen.add(who);
    if (!all.some(([, who]) => who)) seen.add('unknown');
  }
  return seen.has('human') ? 'human' : seen.has('unknown') ? 'unknown' : 'machine-only';
}

// What the conversation says of a call of the question tool, once its row is written, which is after the `PostToolUse` hooks have
// ended; undefined until then, or when it cannot be read. `source` says who answered.
export function answeredBy(transcripts, call) {
  for (const line of transcripts.flatMap((path) => tryOr(() => readFileSync(path, 'utf8').split('\n'), []))) {
    const row = line.includes(call) ? tryOr(() => Object(JSON.parse(line)), {}) : {};
    if (!tryOr(() => row.message.content.some((block) => block.type === 'tool_result' && block.tool_use_id === call))) continue;
    const noted = Object.values(Object(row.toolUseResult?.annotations)).some((annotation) => annotation?.notes);
    return { source: row.permissionDecision?.source, questions: row.toolUseResult?.questions?.length, noted };
  }
}

// The dialog shown at `since` still waits: none of the last lines is more than 2 s after it, queued inputs apart. Unread: waits.
export function dialogWaits(path, since) {
  const read = { env: cleanEnv(), encoding: 'utf8', maxBuffer: 2 ** 28 };
  const { stdout } = spawnSync('tail', ['-n', '100', '--', path ?? '/dev/null'], read);
  const rows = (stdout ?? '').split('\n').map((line) => tryOr(() => Object(JSON.parse(line)), {}));
  return !rows.some((row) => row.type !== 'queue-operation' && Date.parse(row.timestamp) > since + 2000);
}

// The tokens of the context, as the harness counts them: what the model was given for its last answer. Only the end of the file is
// read, and a row cut there is skipped. Null when it cannot be told, as from a compaction to the next answer.
export function contextSize(path) {
  const lines = tryOr(() => {
    const file = openSync(path, 'r');
    try {
      const { size } = fstatSync(file);
      const part = Buffer.alloc(Math.min(size, 512 * 1024));
      readSync(file, part, 0, part.length, size - part.length);
      return part.toString().split('\n').reverse();
    } finally {
      closeSync(file);
    }
  }, []);
  for (const line of lines) {
    const { type, subtype, message } = tryOr(() => Object(JSON.parse(line)), {});
    if (subtype === 'compact_boundary') return null;
    const { input_tokens: fresh = 0, cache_read_input_tokens: read = 0, cache_creation_input_tokens: written = 0 } =
      Object(type === 'assistant' && message?.usage);
    if (fresh + read + written > 0) return fresh + read + written; // zero: a row that the harness itself wrote
  }
  return null;
}

// The id that the harness gives to the commands it starts: its conversation.
export const callerConversation = () => process.env.CLAUDE_CODE_SESSION_ID ?? null;

// Whether the prompt that the harness gives to its hook was typed by the human: neither a text of the harness nor one that jorch
// has sent.
export const typedByHuman = (prompt, sentPrompts) =>
  typeof prompt === 'string' && !MACHINE_TEXT.test(prompt) && !sentPrompts.includes(fingerprint(prompt));

// The words that a row holds as typed or chosen by the human; `sent` as for `whoWroteRow`.
function humanTexts(row, sent) {
  const queued = row.type === 'attachment' && row.attachment.type === 'queued_command';
  if (row.type !== 'user' && !queued) return [];
  const { origin, content } = queued ? { ...row.attachment, content: row.attachment.prompt } : { ...row, ...row.message };
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content) }];
  if (blocks.some((block) => block.type === 'tool_result')) {
    // Only what was answered, and by the human: a hook of the repository may answer in their place.
    const answers = row.toolUseResult?.questions && /^user/.test(row.permissionDecision?.source) && row.toolUseResult.answers;
    return Object.values(Object(answers)).filter((value) => typeof value === 'string');
  }
  if (origin?.kind !== 'human' || row.isCompactSummary) return [];
  const text = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n');
  const known = sent.indexOf(fingerprint(text));
  return known < 0 ? [text] : void sent.splice(known, 1) ?? [];
}

// What the human pastes or quotes in a typed message: a pasted block, which only the closing tag of its id ends, else it goes to
// the end; a comment, and a line that begins with `>`, as a reply from another screen. The blocks go first, in a pass of their
// own: a comment or a `>` line that opens before one would else take its opening tag, and leave the rest as typed. Each leaves a
// mark, so that what stands on both sides is never read as words written together. In a line that holds ` -> `, the text that they
// answer comes first: it goes up to the last arrow, or to the first one for a refusal.
const PASTED = /<pasted_content id="([^"]*)">[\s\S]*?(?:<\/pasted_content id="\1">|(?![\s\S]))/g;
const QUOTED = /<!--[\s\S]*?-->|^>.*/gm;
const UP_TO_LAST_ARROW = /^.*(?= -> )/gm;
const UP_TO_FIRST_ARROW = /^.*?(?= -> )/gm;
const theirs = (text, answered = UP_TO_LAST_ARROW) => text.replace(PASTED, '\0').replace(QUOTED, '\0').replace(answered, '');

// The whole latest entry of the human that holds `words`, as { text, at }, or null. Strict where `whoWrote` is careful, since
// here "human" gives a right: what is not recognized is not theirs.
export function humanSaid(transcripts, sentPrompts, words) {
  let [sent, latest] = [[...sentPrompts], null];
  for (const line of transcripts.flatMap((path) => tryOr(() => readFileSync(path, 'utf8').split('\n'), []))) {
    const row = tryOr(() => Object(JSON.parse(line)), {});
    const at = Date.parse(row.timestamp);
    for (const text of tryOr(() => humanTexts(row, sent), [])) {
      const own = row.toolUseResult ? text : theirs(text); // what they chose in a dialog is theirs as it is
      if (words && own.includes(words) && at >= (latest?.at ?? 0)) latest = { text, at };
    }
  }
  return latest;
}

// Whole words, in capitals or not, spaces and line ends as one: `G1` is not in `G12`. A hyphen or a colon beside a letter or a
// digit is part of a name: neither `web:schema` nor `schema-6` is in `web:schema-6`. A tablet's curly or unbreakable is plain.
const flat = (it) => it.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”«»]/g, '"').replace(/[‐‑]/g, '-')
  .replace(/\s+/g, ' ').trim();
const whole = (pattern) => `(?<![\\p{L}\\p{N}][-:]?)${pattern}(?![-:]?[\\p{L}\\p{N}])`;
const exact = (words) => whole(flat(words).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
export const hasWords = (text, words) => flat(words) !== '' && new RegExp(exact(words), 'iu').test(flat(text));

// The words of refusal, in French and in English: `dont` is none, a common word in French. Read whole, but not as `hasWords`
// does: a colon ends one, as in `G1:no`, and so does the pronoun of `annule-le`; any other hyphen makes a longer name.
const NO = `(?:no|not|nope|never|cannot|\\p{L}*n't|stop|wait|hold|cancel|later|pause|non|pas|ne|jamais|rien|aucune?\
|attends?|attendre|arrêtes?|annules?|plus tard)`;
const PRONOUN = '(?:-(?:le|la|les|moi|toi|nous|vous|lui|leur|y|en|tout))';
const REFUSAL = new RegExp(`(?<![\\p{L}\\p{N}]-?)(?:n'(?=\\p{L})|${NO}(?=${PRONOUN}*(?!-?[\\p{L}\\p{N}])))`, 'iu');

// The first word of refusal in what is theirs of a typed message, or undefined.
export const refusalIn = (message) => REFUSAL.exec(flat(theirs(message, UP_TO_FIRST_ARROW)))?.[0];

// The text is cut at each number of a gate, those inside a plan or a need hidden. The first piece that holds the plan or the need,
// and with `each` the first that holds any of the texts, begins with the number of this gate, and holds all the rest.
function announces(text, [number, ...texts], each) {
  const hidden = (it) => it.replace(/G(?=\d)/gi, '#');
  const shown = texts.reduce((all, it) => all.replace(new RegExp(exact(it), 'giu'), hidden), flat(text));
  const gate = whole('G\\d+');
  const pieces = shown.split(new RegExp(`(?=${gate})`, 'iu')).filter((it) => new RegExp(`^${gate}`, 'iu').test(it));
  return (each ? texts : texts.slice(0, 1)).every((head) => {
    const first = pieces.find((it) => hasWords(it, hidden(head)));
    return Boolean(first) && new RegExp(`^${exact(number)}`, 'iu').test(first) && texts.every((it) => hasWords(first, hidden(it)));
  });
}

// The latest message typed by the human that holds `words`, as { text, at, shown }, or null; never what they chose in a dialog.
// `at`: when it was typed, the earlier of its two times. `shown`: it came after a text of the session, itself since `since`, that
// announces `asked`, a number of a gate and its texts: the human could have read what they say yes to.
export function typedSince(transcripts, sentPrompts, words, asked = [], since = 0, each = false) {
  let [sent, first, latest] = [[...sentPrompts], asked.length ? Infinity : 0, null];
  for (const line of transcripts.flatMap((path) => tryOr(() => readFileSync(path, 'utf8').split('\n'), []))) {
    const row = tryOr(() => Object(JSON.parse(line)), {});
    const at = Math.min(row.sentAtMs ?? Infinity, Date.parse(row.timestamp));
    if (row.type === 'assistant' && !row.isSidechain && at >= since) {
      const said = tryOr(() => row.message.content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n'), '');
      if (asked.length && announces(said, asked, each)) first = Math.min(first, at);
    }
    for (const text of tryOr(() => (row.toolUseResult ? [] : humanTexts(row, sent)), [])) {
      if (hasWords(theirs(text), words) && at >= (latest?.at ?? 0)) latest = { text, at };
    }
  }
  return latest && { ...latest, shown: latest.at > first };
}

// The output of a command typed with `!` or of a `/` command, which the harness writes as an input.
const OUTPUT = /^<(?:bash|local-command)-std(?:out|err)>/;

// The text of a block: what is not one, as an image, is named.
const textOf = ({ type, text, tool_name: tool }) =>
  (type === 'text' ? text : type === 'tool_reference' ? `[tool: ${tool}]` : `[${type}]`);

// Throws on a content that cannot be read.
function blocksOf(content) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const readable = (it) => typeof it?.type === 'string' && (it.type !== 'text' || typeof it.text === 'string');
  if (!Array.isArray(blocks) || !blocks.every(readable)) throw new Error('unreadable content');
  return blocks;
}

// The first string of a value, at any depth.
const firstText = (value) =>
  (typeof value === 'string' ? value : Object.values(Object(value)).map(firstText).find(Boolean)) || '';

function callOf({ name, input }) {
  if (typeof name !== 'string') throw new Error('a call without a tool');
  const { description, summary, questions } = Object(input);
  const what = [description, summary].find((it) => typeof it === 'string' && it) ?? firstText(input);
  const asked = name === 'AskUserQuestion' && Array.isArray(questions) && questions.every((it) => typeof it?.question === 'string');
  const names = (options) => [options ?? []].flat().map((option) => String(option?.label ?? option));
  const given = asked ? questions.map(({ question, options }) => ({ question, options: names(options) })) : undefined;
  return { name, what, input, questions: given };
}

// What was answered in a dialog, numbered as the questions are when there are several, each answer with its note.
// Nothing when the dialog closed without anybody.
function answersOf({ toolUseResult }) {
  const { questions, answers, annotations } = Object(toolUseResult);
  if (!questions) return [];
  const asked = [questions].flat();
  return asked.flatMap((item, nth) => {
    const [answer, note] = [answers?.[item?.question], annotations?.[item?.question]?.notes];
    const number = asked.length > 1 ? `${nth + 1}. ` : '';
    const given = answer === undefined ? [] : [`${number}${[answer].flat().join(', ')}`];
    return note ? [...given, `${number}note: ${note}`] : given;
  });
}

// What one row gives to read: entries { who, at, parts }. `who` is null for what nobody says. A part is { text }, { call },
// { notice }, { summarized } or { output: { error, texts } }. `calls` holds those made before, by their id, and takes their results.
function entriesOfRow(row, sent, calls) {
  const at = Date.parse(row.timestamp);
  const entry = (who, ...parts) => (parts.length ? [{ who, at, parts }] : []);
  if (row.type === 'system') return row.subtype === 'compact_boundary' ? entry(null, { summarized: true }) : [];
  if (row.isSidechain) return []; // what an agent of the session said
  if (row.type === 'assistant') {
    return entry('Claude', ...blocksOf(row.message.content).flatMap((block) => {
      if (block.type.endsWith('thinking')) return [];
      if (block.type !== 'tool_use') return textOf(block).trim() ? [{ text: textOf(block) }] : [];
      const call = callOf(block);
      calls.set(block.id, call);
      return [{ call }];
    }));
  }
  const queued = row.type === 'attachment' && row.attachment?.type === 'queued_command';
  if (row.type !== 'user' && !queued) return [];
  const blocks = blocksOf(queued ? row.attachment.prompt : row.message.content);
  const before = sent.length;
  const who = whoWroteRow(row, [], sent, []); // no gate answer: the one of the human to a gate is theirs
  const results = blocks.filter(({ type }) => type === 'tool_result');
  if (!results.length) {
    const text = blocks.map(textOf).join('\n');
    if (who !== 'human' && OUTPUT.test(text)) return entry(null, { output: { texts: [text] } });
    if (who === 'machine' && sent.length === before) return entry(null, { notice: text });
    return entry({ human: 'you', machine: 'jorch' }[who] ?? 'unknown', { text });
  }
  const orphans = [];
  for (const { tool_use_id: id, content = [], is_error: error } of results) {
    const output = { error: Boolean(error), texts: blocksOf(content).map(textOf) };
    const call = calls.get(id);
    if (call && !call.result) call.result = output;
    else orphans.push({ output });
  }
  const answers = answersOf(row);
  const hook = answers.length > 0 && row.permissionDecision?.source === 'hook';
  const speaker = hook ? 'a hook' : { human: 'you', unknown: 'unknown' }[who];
  const beside = blocks.filter(({ type }) => type !== 'tool_result').map(textOf);
  const feedback = row.userFeedback ? [String(row.userFeedback)] : [];
  let words = [...(answers.length ? [answers.join('\n')] : []), ...feedback, ...beside];
  // A refusal whose words are only in the result, which whoever cannot tell is given whole.
  if (!words.length && who === 'unknown') words = results.flatMap(({ content = [] }) => blocksOf(content).map(textOf));
  return [...entry(null, ...orphans), ...(speaker ? entry(speaker, ...words.map((text) => ({ text }))) : [])];
}

// Each conversation of a session, in order, to be read: { path, entries, broken }, `broken` being the lines and rows that cannot
// be read, or { path, failed } with the code of why its file cannot. `sentPrompts`: fingerprints.
export function readConversations(paths, sentPrompts) {
  const sent = [...sentPrompts];
  return paths.map((path) => {
    let failed;
    const why = (error) => void (failed = error.code ?? error.message);
    // Looked at before it is read: a FIFO would hang.
    const rows = tryOr(() => statSync(path).isFile(), true) ? rowsOf(path, why) : why(new Error('not a regular file'));
    if (!rows) return { path, failed };
    const [entries, calls] = [[], new Map()];
    let broken = 0;
    for (const row of rows.filter((it) => it !== undefined)) {
      const made = row && tryOr(() => entriesOfRow(row, sent, calls), null);
      if (made) entries.push(...made);
      else broken += 1;
    }
    return { path, entries, broken };
  });
}
