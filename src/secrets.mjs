// Guard 2: no secret in a text that jorch records. A short list of known forms, few and precise, so that prose, a commit or a
// revision is never taken for one. It stops a mistake, not malice: an unknown or a disguised secret passes.
import { readFileSync } from 'node:fs';
import { orRefuse, refuse } from './config.mjs';

const FORMS = [
  ['a private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{36})/],
  // Each prefix that https://docs.gitlab.com/security/tokens/ lists.
  ['a GitLab token',
    /\b(?:gl(?:pat|oas|dt|rt|rtr|cbt|jsrt|ptt|ft|imt|agent|wt|soat|ffct|hcat)-[\w-]{20}|_gitlab_session=(?:cell-\d+-)?[0-9a-z]{32})/],
  ['an AI provider key', /\bsk-(?:(?:ant|proj|svcacct)-[\w-]{24}|or-v1-[0-9a-f]{32}|[A-Za-z0-9]{32})/],
  ['a Hugging Face token', /\bhf_(?:oauth_[\w-]{20}|[A-Za-z0-9]{34})/],
  ['a Stripe live key', /\b[rs]k_live_[A-Za-z0-9]{16}/],
  ['a Slack token', /\bxox[abeoprs]-\d+-[\w-]{10}/],
  ['an AWS access key id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['a Google API key', /\bAIza[\w-]{35}/],
  ['a Google OAuth client secret', /\bGOCSPX-[\w-]{28}/],
  // The characters of RFC 6750. A true one is long and somewhere random: 8 letters and digits in a row that mix both, unlike
  // `$TOKEN`, `<token>`, a published prefix or a name in words such as `YOUR_API_KEY_123456`. One that is cut or masked (`...`,
  // `…`, `***`, `xxxx`, `.<`) stands for a token, even when what precedes looks random.
  ['a bearer token',
    /\bAuthorization["']?\s*[:=]\s*["']?Bearer\s+(?![\w.~+/-]*?(?:\.{3}|\.<|…|\*{3}|x{4}))(?=(?:[\w.~+/-]*?[._~+/-])?(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{8})[\w.~+/-]{16}/i],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}/],
  // Not what stands for one: `${VAR}`, `<password>`, `***`, `xxx`, `...`, or the word itself.
  ['a password in a URL',
    /:\/\/[^\s/?#@:'"`]*:(?!(?:\$\{?\w+\}?|<[^\s<>]*>|\{+\w*\}+|\*+|x+|\.{3}|password|token)@)[^\s/?#@'"`]+@/i],
];

// A terminal sequence: a string one (OSC, DCS, SOS, PM, APC) with its text, a CSI, another escape, or an 8-bit control alone. No
// class holds an introducer, so that one without its end costs nothing. SO or SI just after a sequence goes with it: the reset of
// tmux, screen and the Linux console is `ESC[m` SI.
const SEQUENCE =
  /(?:(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])([^\x07\x1b\x80-\x9f]*)(?:\x07|\x1b\\|\x9c)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]|[\x80-\x9f])[\x0e\x0f]?/g;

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

// Without a cut, a match that `boundedByCut` would find is one that `pattern` finds too.
const formOf = (read) =>
  FORMS.find(([, pattern]) => read.seen.some((one) => pattern.test(one)) || (read.cuts.size && boundedByCut(pattern, read)))?.[0];
const KEY_MARKS = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

// Every form without its bounds, in one: a line where it is in no reading has no form and opens no key. It is looked for in the
// whole text at once: an output may hold 64 million characters, and only its lines that have it, or a terminal sequence, are read.
// Each keeps its own flags: without the `i` of the bearer form, neither a header in lowercase nor a token in capitals is let through.
const MAYBE = new RegExp(FORMS.map(([, { source, flags }]) => `(?${flags}:${source.replaceAll('\\b', '')})`).join('|'));
const INTRODUCER = /[\x1b\x80-\x9f]/;
const SUSPECT = new RegExp(`${MAYBE.source}|${INTRODUCER.source}`, 'g');
const STOP = /[\r\n]/g;
// The names put in the place of lines may not exceed this: past it, a hidden line goes, with its end. Else millions of short lines
// after a key without its end would give a text too long for a string, or for the memory.
const NAMED = 2 ** 24;
// A line with terminal sequences is read in pieces no longer than this, each going over the end of the one before it: all of one
// that holds millions of sequences, read at once, takes more memory than the process has.
const [PIECE, OVER] = [2 ** 20, 2 ** 12];

// Returns what one stream or one entry goes through, text by text: each line that has a form is replaced by its name, and all that
// follows the first line of a private key, up to its end line. Line ends stay, and a text with nothing to hide is returned itself.
// `asked`: a map whose keys are where some lines start; each one that is hidden is given the name of what it looks like.
function lineHider() {
  let inKey = false;
  let named = 0;
  const formOfPiece = (line) => {
    const seen = INTRODUCER.test(line) ? [line, line.replace(SEQUENCE, ' $1 '), line.replace(SEQUENCE, '')] : [line];
    const key = inKey && FORMS[0][0];
    if (!seen.some((one) => MAYBE.test(one) || (inKey && one.includes('-----')))) return key;
    const read = readings(line);
    const form = key || formOf(read);
    // Of the reading that shows the most marks, the last one decides.
    const marks = read.seen.map((one) => [...one.matchAll(KEY_MARKS)]).reduce((most, more) => (more.length > most.length ? more : most));
    const mark = marks.at(-1)?.[1];
    if (mark) inKey = mark === 'BEGIN';
    return form;
  };
  const formIn = (line) => {
    if (line.length <= PIECE || !INTRODUCER.test(line)) return formOfPiece(line);
    let found = false;
    for (let at = 0; at + OVER < line.length; at += PIECE - OVER) {
      const form = formOfPiece(line.slice(at, at + PIECE));
      found ||= form;
    }
    return found;
  };
  return (text, asked) => {
    let [out, from, at] = ['', 0, 0];
    while (at < text.length) {
      let start = at;
      if (!inKey) {
        SUSPECT.lastIndex = at;
        start = SUSPECT.exec(text)?.index;
        if (start === undefined) break;
        while (start > at && text[start - 1] !== '\n' && text[start - 1] !== '\r') start -= 1;
      }
      STOP.lastIndex = start;
      const end = STOP.exec(text)?.index ?? text.length;
      at = end + (text.startsWith('\r\n', end) ? 2 : 1);
      const form = formIn(text.slice(start, end));
      if (form) {
        const found = `<hidden: looks like ${form}>`;
        if (asked?.has(start)) asked.set(start, found);
        const name = named < NAMED ? found : '';
        named += name.length;
        out += text.slice(from, start) + name;
        from = name ? end : at;
      }
    }
    return out || from ? out + text.slice(from) : text;
  };
}

// For what is read, not recorded: hides instead of refusing. One for each entry. Every line end it gives is `\n`.
export function hider() {
  const hide = lineHider();
  return (text) => hide(String(text)).replace(/\r\n?/g, '\n');
}

// The same for one stream of a command, or one name in it, which is kept or shown: the line ends stay as they were. It judges
// nothing, and a failure of its own must not change what does: then nothing of the text is given, nor of the lines of `asked`.
export function hidden(text, asked) {
  try {
    return lineHider()(text, asked);
  } catch (error) {
    const failed = `<hidden: not read for secrets, ${error.message}>`;
    for (const at of asked?.keys() ?? []) asked.set(at, failed);
    return failed;
  }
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
