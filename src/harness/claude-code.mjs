// Claude Code: how to start it, and how to read who wrote in its conversations.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refuse, tryOr } from '../config.mjs';

const MODES = ['acceptEdits', 'auto', 'manual', 'plan'];
const PLUGIN = fileURLToPath(new URL('../../.claude', import.meta.url));
const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

// The modes that decide in place of the human (bypassPermissions, dontAsk) are not in the list.
export function checkMode(mode) {
  if (!MODES.includes(mode)) refuse('permission-mode', `${mode} is not one of ${MODES.join(', ')}`);
}

// Trust is recorded for the main checkout, and its linked worktrees inherit it. A trusted parent folder is not enough.
export const isTrusted = (repo) =>
  tryOr(() => {
    const { projects } = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8'));
    return projects[realpathSync(repo)].hasTrustDialogAccepted === true;
  }, false);

// The command of a start, or of a resume when the session already has a conversation. The hooks travel in a settings file written
// in `dir`: nothing is installed in the target repository.
export function launchArgs(session, dir, prompt) {
  checkMode(session.permission_mode);
  const settings = join(dir, 'settings.json');
  const hooks = [{ type: 'command', command: `${quote(process.execPath)} ${quote(CLI)} hook` }];
  const events = { SessionStart: [{ hooks }], UserPromptSubmit: [{ hooks }], Stop: [{ hooks }], StopFailure: [{ hooks }] };
  events.PostToolUse = [{ matcher: 'AskUserQuestion', hooks }];
  writeFileSync(settings, JSON.stringify({ hooks: events }), { mode: 0o600 });
  return [
    ...['claude', '--name', `${session.address} ${session.name}`, '--permission-mode', session.permission_mode],
    ...['--settings', settings, '--plugin-dir', PLUGIN],
    ...(session.harness_id ? ['--resume', session.harness_id] : []),
    ...['--', prompt], // after `--`, a prompt that looks like an option stays a prompt
  ];
}

// How a prompt sent by jorch is recognized later: the harness records it as typed by the human.
export const fingerprint = (prompt) => createHash('sha256').update(prompt.trim()).digest('hex');

const MACHINE = ['peer', 'task-notification', 'auto-continuation'];
const MACHINE_TEXT = /^<(?:task-notification|agent-message|cross-session-message)\b/;

// Undefined for a row that does not count. `sent` loses the fingerprint it recognizes: the same text typed again is the human.
function whoWroteRow(row, rows, sent, gateAnswers) {
  const { type, attachment, message } = row;
  // Nobody signs the queue: its text is judged. The fingerprint stays in `sent`, for the row that the prompt leaves once given.
  if (type === 'queue-operation' && row.operation === 'enqueue') {
    const ours = (text) => sent.includes(fingerprint(String(text)));
    // At a resume, the prompt may be queued without its text: the row that it leaves says when it was sent, to the millisecond or so.
    const sentThen = (other) => Math.abs(other.sentAtMs - Date.parse(row.timestamp)) < 100 && ours(other.message?.content);
    const machine = row.content ? MACHINE_TEXT.test(row.content) || ours(row.content) : rows.some(sentThen);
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
    if (answered) return gateAnswers.includes(result.tool_use_id) ? 'machine' : 'human';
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
// recognized is unknown, never the machine, and what has no readable time counts.
export function whoWrote(transcripts, sentPrompts, gateAnswers, since = 0) {
  const sent = [...sentPrompts];
  const seen = new Set(transcripts.length ? [] : ['unknown']);
  const lines = transcripts.flatMap((path) => tryOr(() => readFileSync(path, 'utf8').split('\n').filter(Boolean), ['?']));
  const rows = lines.map((line) => tryOr(() => Object(JSON.parse(line)), { type: 'user' })); // without a message: unknown
  for (const row of rows) {
    const who = tryOr(() => whoWroteRow(row, rows, sent, gateAnswers), 'unknown');
    if (!(Date.parse(row.timestamp) < since)) seen.add(who);
  }
  return seen.has('human') ? 'human' : seen.has('unknown') ? 'unknown' : 'machine-only';
}
