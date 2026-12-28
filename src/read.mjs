// The text of `jorch read`: the conversations of a session, as the harness gives their entries. All that comes from one is indented,
// so that none of its lines passes for a heading of jorch.
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { loadAdapters, oneLine, refuse, shown } from './config.mjs';
import { CONVERSATIONS } from './cost.mjs';
import { heard } from './decide.mjs';
import { openRegistry } from './registry.mjs';
import { hider } from './secrets.mjs';

const CUT = 150; // characters of the line of a call or of a notice

const cut = (text, most) => {
  const all = [...text];
  return all.length > most ? `${all.slice(0, most - 1).join('')}…` : text;
};
const TAG_ONLY = /^<\/?[a-zA-Z][\w-]*(\s[^<>]*)?\/?>$/;

// The line that stands for an input that nobody typed: its summary, else its first line that says more than a tag.
function firstLine(text) {
  const lines = (part) => part.split('\n').map((line) => line.trim()).filter(Boolean);
  const [summary] = lines(/<summary>([\s\S]*?)<\/summary>/.exec(text)?.[1] ?? '');
  return oneLine(summary ?? lines(text).find((line) => !TAG_ONLY.test(line)) ?? lines(text)[0] ?? '');
}

// Each text of an input under its key, whole. `hide` sees each one as it is, with its own line ends.
function inputLines(hide, value, key, add) {
  const nested = value !== null && typeof value === 'object' ? Object.entries(value) : [];
  if (nested.length) {
    const under = (name) => (Array.isArray(value) ? `${key}[${name}]` : key ? `${key}.${name}` : name);
    for (const [name, one] of nested) inputLines(hide, one, under(name), add);
    return;
  }
  if (key) add(6, `${oneLine(hide(key))}:`);
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  add(key ? 8 : 6, hide(text));
}

// What one part of an entry gives, by `add(indent, text)`.
function partLines({ text, call, notice, summarized, output }, hide, full, add) {
  const outputLines = ({ error, texts }, pad) => {
    add(pad, error ? 'result (error):' : 'result:');
    for (const one of texts) add(pad + 2, hide(one));
  };
  if (text !== undefined) add(2, hide(text));
  if (summarized) add(2, '(the conversation was summarized here)');
  if (notice !== undefined) add(2, `(${cut(firstLine(hide(notice)), CUT - 2)})`);
  if (output && full) outputLines(output, 2);
  if (!call) return;
  const name = oneLine(hider()(call.name));
  if (call.questions) {
    add(2, `- ${name}:`);
    call.questions.forEach(({ question, options }, nth) => {
      add(4, `${call.questions.length > 1 ? `${nth + 1}. ` : ''}${hide(question)}`);
      for (const option of options) add(6, `* ${hide(option)}`);
    });
  } else {
    const what = oneLine(hider()(call.what)); // its own: the input is given again
    add(2, cut(what ? `- ${name}: ${what}` : `- ${name}`, CUT));
  }
  if (!full) return;
  add(4, 'input:');
  inputLines(hide, call.input, '', add);
  if (call.result) outputLines(call.result, 4);
}

const pad2 = (number) => String(number).padStart(2, '0');
function heading(who, at) {
  if (!Number.isFinite(at)) return who;
  const date = new Date(at);
  const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return `${who}, ${day} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

// The lines of one conversation, by `add`. A heading stands when another one speaks: what follows from Claude stays under its own.
function conversationLines(entries, full, add) {
  let speaker, any = false;
  for (const { who, at, parts } of entries) {
    const made = [];
    const hide = hider(); // one for each entry: a private key without its end hides no further
    for (const part of parts) partLines(part, hide, full, (pad, text) => made.push([pad, text, part]));
    if (!made.length) continue;
    const headed = who && !(who === 'Claude' && speaker === 'Claude');
    // Nothing between a heading and its first line, nor between the calls that follow each other.
    if (headed) {
      add(0, '');
      add(0, heading(who, at));
    } else if (!made[0][2].call) add(made[0][0], '');
    let former;
    for (const [pad, text, part] of made) {
      if (former && former !== part && !part.call) add(pad, '');
      add(pad, text);
      former = part;
    }
    if (who) speaker = who;
    any = true;
  }
  if (!any) add(0, '\nthis conversation holds no entry');
}

// The columns that a character takes on a terminal: close enough for what a conversation holds.
const columnsOf = (char) => (/[\p{M}\u200B-\u200D]/u.test(char) ? 0
  : /[\p{Emoji_Presentation}\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\u{20000}-\u{3FFFD}]/u.test(char) ? 2 : 1);

// `text` in pieces of at most `width` columns, cut between words when it can be.
export function wrap(text, width) {
  const chars = [...text];
  const pieces = [];
  let start = 0;
  do {
    let [end, used] = [start, 0];
    while (end < chars.length && used + columnsOf(chars[end]) <= width) used += columnsOf(chars[end++]);
    end = Math.max(end, start + 1);
    let next = end;
    if (end < chars.length) {
      const space = chars.lastIndexOf(' ', end);
      // Not within the spaces that begin a line: the piece would be empty.
      if (space > start && chars.slice(start, space).some((char) => char !== ' ')) [end, next] = [space, space + 1];
    }
    pieces.push(chars.slice(start, end).join(''));
    start = next;
  } while (start < chars.length);
  return pieces;
}

// Only here does anything reach the reader: no control character, and each piece of a line with its indent.
function render(lines, columns) {
  const made = [];
  for (const [pad, text] of lines) {
    for (const line of text.split('\n')) { // `hider` has made every line end of a conversation this one
      const safe = shown(line.replaceAll('\t', '    '));
      const pieces = columns ? wrap(safe, Math.max(columns - pad, 2)) : [safe];
      for (const piece of pieces) made.push(' '.repeat(pad) + piece);
    }
  }
  return made.join('\n');
}

// Shows `text` in `less`, and tells whether it could.
function paged(text) {
  const wait = () => {}; // without it, Ctrl-C would end jorch and leave `less` alone on the terminal
  process.on('SIGINT', wait);
  try {
    // `LESSHISTFILE`: what is searched in a conversation is not saved.
    const env = { ...process.env, LESSHISTFILE: '-' };
    const options = { input: `${text}\n`, env, stdio: ['pipe', 'inherit', 'inherit'] };
    const { error, status, signal } = spawnSync('less', ['-F', '-S'], options);
    // `EPIPE` with status 0: the human has left before the end, which is no failure.
    const left = error?.code === 'EPIPE' && status === 0;
    const failed = (!left && error?.code) || (status !== 0 && (signal ?? `status ${status}`));
    if (failed && failed !== 'ENOENT') console.error(`warning: less has failed (${failed}), the text is printed`);
    return !failed;
  } finally {
    process.off('SIGINT', wait);
  }
}

// The lines of what `address` has said and been told, as [indent, text].
async function linesOf(address, full) {
  const registry = openRegistry({ readOnly: true });
  const session = registry.get('SELECT * FROM session WHERE address = ?', address)
    ?? refuse('unknown-session', `there is no session ${address}`);
  const paths = registry.all(CONVERSATIONS, address).map(({ path }) => path);
  if (!paths.length) refuse('no-conversation', `${address} has no conversation: its start may have failed`);
  const { readConversations } = await loadAdapters();
  const conversations = readConversations(paths, heard(registry, address)[1]);
  const missing = ({ path, failed }) => (failed === 'ENOENT' ? `the file of this conversation is gone: ${path}`
    : `the file of this conversation cannot be read (${failed}): ${path}`);
  if (conversations.every(({ failed }) => failed)) {
    const why = 'Claude Code deletes old conversations by itself after the days of its setting cleanupPeriodDays';
    const gone = conversations.some(({ failed }) => failed === 'ENOENT') ? `. ${why}` : '';
    refuse('no-conversation', shown(`${address}: ${conversations.map(missing).join('; ')}${gone}`));
  }
  const lines = [];
  const add = (pad, text) => lines.push([pad, text]);
  const { label } = registry.get('SELECT * FROM repo WHERE path = ?', session.repo);
  add(0, `${address} ${session.name}, ${session.type}, ${label ?? basename(session.repo)}: ${session.state}`);
  conversations.forEach((conversation, nth) => {
    if (conversations.length > 1) add(0, `\nconversation ${nth + 1} of ${conversations.length}`);
    if (conversation.failed) return add(0, `\n${missing(conversation)}`);
    const { entries, broken } = conversation;
    conversationLines(entries, full, add);
    if (broken) add(0, `\n${broken} ${broken > 1 ? 'lines' : 'line'} of this conversation could not be read`);
  });
  return lines;
}

// In a terminal of the human, the text opens in `less`; piped or run by a session, it is returned to be printed.
export async function run([address], { full = false } = {}) {
  const lines = await linesOf(address, full);
  const terminal = process.stdout.isTTY && !process.env.JORCH_SESSION;
  if (terminal && paged(render(lines, process.stdout.columns || 80))) return undefined;
  return render(lines);
}
