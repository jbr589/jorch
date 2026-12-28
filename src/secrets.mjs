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

const formOf = (line) => FORMS.find(([, pattern]) => pattern.test(line))?.[0];
const KEY_MARKS = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

// For what is read, not recorded: hides instead of refusing. Returns what one entry goes through, text by text: each line that has a
// form is replaced by its name, and all that follows the first line of a private key, up to its end line.
export function hider() {
  let inKey = false;
  return (text) => String(text).split(/\r\n|\r|\n/).map((line) => {
    const form = inKey ? FORMS[0][0] : formOf(line);
    const mark = [...line.matchAll(KEY_MARKS)].at(-1)?.[1];
    if (mark) inKey = mark === 'BEGIN';
    return form ? `<hidden: looks like ${form}>` : line;
  }).join('\n');
}

// Returns the text, or refuses it by the form and the line: never by what it holds, not even a part of it.
export function screened(text, where) {
  // SQLite would keep what precedes it alone, without a word: a file in UTF-16, for example.
  if (String(text).includes('\0')) refuse('no-text', `${where} holds a NUL character: write it as plain text, in UTF-8`);
  for (const [index, line] of String(text).split(/\r\n|\r|\n/).entries()) {
    const form = formOf(line);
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
