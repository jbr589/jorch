// Guard 2: no secret in a text that jorch records. A short list of known forms, few and precise, so that prose, a commit or a
// revision is never taken for one. It stops a mistake, not malice: an unknown or a disguised secret passes.
import { readFileSync } from 'node:fs';
import { orRefuse, refuse } from './config.mjs';

const FORMS = [
  ['a private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{36})/],
  ['a GitLab token', /\bglpat-[\w-]{20}/],
  ['an AI provider key', /\bsk-(?:(?:ant|proj|svcacct)-[\w-]{24}|[A-Za-z0-9]{32})/],
  ['a Stripe live key', /\b[rs]k_live_[A-Za-z0-9]{16}/],
  ['a Slack token', /\bxox[abeoprs]-\d+-[\w-]{10}/],
  ['an AWS access key id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['a Google API key', /\bAIza[\w-]{35}/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}/],
  // Not what stands for one: `${VAR}`, `<password>`, `***`, `xxx`, `...`, or the word itself.
  ['a password in a URL',
    /:\/\/[^\s/?#@:'"`]*:(?!(?:\$\{?\w+\}?|<[^\s<>]*>|\{+\w*\}+|\*+|x+|\.{3}|password|token)@)[^\s/?#@'"`]+@/i],
];

// A terminal sequence: a string one (OSC, DCS, SOS, PM, APC) with its text, a CSI, another escape, or an 8-bit control alone. No
// class holds an introducer, so that one without its end costs nothing.
const SEQUENCE =
  /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])([^\x07\x1b\x80-\x9f]*)(?:\x07|\x1b\\|\x9c)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]|[\x80-\x9f]/g;

// The last letter of a sequence takes the word boundary before a token, and a sequence may cut one: a line is read as it is, with a
// space for each sequence, which keeps the text of a string one, and without them. In the last reading, `cuts` are the places where
// one stood.
function readings(line) {
  const cuts = new Set();
  let taken = 0;
  const bare = line.replace(SEQUENCE, (sequence, _, at) => {
    cuts.add(at - taken);
    taken += sequence.length;
    return '';
  });
  return { seen: [...new Set([line, line.replace(SEQUENCE, ' $1 '), bare])], bare, cuts };
}

// One sequence may glue a token to the word before it while another cuts it: without them, such a place bounds a word too, at each
// end where the form asks `\b`. Every start is tried, so that a match without its bounds hides no other.
function boundedByCut({ source, flags }, { bare, cuts }) {
  const bounds = (asked, at, beside) => !asked || cuts.has(at) || !/\w/.test(bare.charAt(beside));
  const everywhere = new RegExp(`(?=(${source.replace(/^\\b|\\b$/g, '')}))`, `${flags}g`);
  for (const { index, 1: found } of bare.matchAll(everywhere)) {
    const end = index + found.length;
    if (bounds(source.startsWith('\\b'), index, index - 1) && bounds(source.endsWith('\\b'), end, end)) return true;
  }
  return false;
}

const formOf = (read) =>
  FORMS.find(([, pattern]) => read.seen.some((one) => pattern.test(one)) || boundedByCut(pattern, read))?.[0];
const KEY_MARKS = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

// For what is read, not recorded: hides instead of refusing. Returns what one entry goes through, text by text: each line that has a
// form is replaced by its name, and all that follows the first line of a private key, up to its end line.
export function hider() {
  let inKey = false;
  return (text) => String(text).split(/\r\n|\r|\n/).map((line) => {
    const read = readings(line);
    const form = inKey ? FORMS[0][0] : formOf(read);
    // Of the reading that shows the most marks, the last one decides.
    const marks = read.seen.map((one) => [...one.matchAll(KEY_MARKS)]).reduce((most, more) => (more.length > most.length ? more : most));
    const mark = marks.at(-1)?.[1];
    if (mark) inKey = mark === 'BEGIN';
    return form ? `<hidden: looks like ${form}>` : line;
  }).join('\n');
}

// Returns the text, or refuses it by the form and the line: never by what it holds, not even a part of it.
export function screened(text, where) {
  // SQLite would keep what precedes it alone, without a word: a file in UTF-16, for example.
  if (String(text).includes('\0')) refuse('no-text', `${where} holds a NUL character: write it as plain text, in UTF-8`);
  for (const [index, line] of String(text).split(/\r\n|\r|\n/).entries()) {
    const form = formOf(readings(line));
    if (form) refuse('secret', `line ${index + 1} of ${where} looks like ${form}: jorch records no secret, take it out`);
  }
  return text;
}

// The text that a command records, from its file: whole, never truncated.
export function textIn(file) {
  const text = orRefuse('no-text', `cannot read ${file}`, () => readFileSync(file, 'utf8'));
  return screened(text, file).trim() || refuse('no-text', `${file} is empty`);
}

const strings = (value) => (typeof value === 'string' ? [value] : Object.values(Object(value)).flatMap(strings));

// The same for a JSON file. Read raw first, since the error of the parser quotes it; then each string, which may be escaped.
export function jsonIn(code, file) {
  const what = `cannot read ${file}`;
  const text = screened(orRefuse(code, what, () => readFileSync(file, 'utf8')), file);
  const value = Object(orRefuse(code, what, () => JSON.parse(text)));
  strings(value).forEach((one) => screened(one, `a text of ${file}`));
  return value;
}
