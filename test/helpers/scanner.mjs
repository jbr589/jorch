// The scanner of the tests: `gitleaks` for whoever has it, a false one in CI. The false one makes the same call of git, in the folder that
// it is given, and reads what git writes there: what blinds the real one blinds it too. It knows one rule of its own, and of a file of
// rules what the tests write. Run as a command, this file is the false scanner.
import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeAtEnd } from './cleanup.mjs';

const PREFIX = ['gl', 'pat'].join('');
// A made-up token, another one each time, that both scanners take for one of GitLab, by the rule RULE. No file holds one.
export const planted = () => `${PREFIX}-${randomBytes(15).toString('base64url')}`;
export const RULE = 'gitlab-pat';

// A `gitleaks` first in PATH: `env` for a command, `calls()` what each call was given. `lines`, of a shell, come before the scanner.
export function falseScanner(t, lines = '') {
  const bin = mkdtempSync(join(tmpdir(), 'jorch-scanner-'));
  removeAtEnd(t, bin);
  const calls = join(bin, 'calls');
  const script = `#!/bin/sh\necho "$*" >> '${calls}'\n${lines}\nexec '${process.execPath}' '${fileURLToPath(import.meta.url)}' "$@"\n`;
  writeFileSync(join(bin, 'gitleaks'), script, { mode: 0o700 });
  const read = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);
  return { env: { PATH: `${bin}:${process.env.PATH}` }, calls: read };
}

// The rules of the scanner itself, as a repository names them; then with an exception on paths; then one that excuses the file `name`.
export const OWN = '[extend]\nuseDefault = true\n';
export const without = (path) => `${OWN}\n[[allowlists]]\npaths = ['''${path}''']\n`;
export const excusing = (name) => without(`^${name.replaceAll('.', '\\.')}$`);

// How a file that the real one takes for a binary one begins, some of them after so many characters.
export const BINARY = [
  ...['MZ', '%PDF', '%!PS', '{\\rtf', 'BZh', 'PK\x03\x04', 'SQLi', 'NES\x1a', 'Cr24', 'MSCF', '!<arch>', 'LZIP'].map((text) => [0, text]),
  [128, 'DICM'], [257, 'ustar'], [32769, 'CD001'],
];

// As the real one, each line begins with a time of day: another one for each call here.
const time = `${(process.pid % 12) + 1}:${String(process.pid % 60).padStart(2, '0')}PM`;
const say = (level, text) => process.stderr.write(`${time} ${level} ${text}\n`);
function fatal(text) {
  say('FTL', text);
  process.exit(1);
}

// What a file of rules gives: the rules, each [name, form, path of the files that it reads], and the paths that it leaves out. `extend.path` is read from the current folder.
function rulesOf(file) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : fatal(`open ${file}: no such file or directory`);
  const strange = text.split('\n').find((line) => !/^\s*(#.*|\[\[?[\w.]+\]\]?|[\w.]+\s*=.*)?$/.test(line));
  if (strange !== undefined) fatal('unable to load gitleaks config, err: While parsing config: toml');
  const other = /^path = "(.*)"$/m.exec(text)?.[1];
  const more = other ? rulesOf(other) : { rules: [], paths: [] };
  const paths = [...text.matchAll(/^paths = \['''(.*)'''\]$/gm)].map(([, path]) => new RegExp(path));
  const rules = [...text.matchAll(/^id = "(.*)"\nregex = '''(.*)'''(?:\npath = '''(.*)''')?$/gm)].map(([, ...rule]) => rule);
  if (/^useDefault = true$/m.test(text)) rules.push([RULE, `${PREFIX}-[\\w-]{20}`]);
  return { rules: [...more.rules, ...rules], paths: [...more.paths, ...paths] };
}

// Bytes as the real one reads them: a U+FFFD for each byte that is no part of a UTF-8 character, where Node writes one for a cut sequence.
function asGo(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; ) {
    const size = [1, 2, 3, 4].find((size) => at + size <= bytes.length && isUtf8(bytes.subarray(at, at + size)));
    text += size ? bytes.toString('utf8', at, at + size) : '\ufffd';
    at += size ?? 1;
  }
  return text;
}

// The name of a file as it is, where git writes its bytes, or a tab, after a backslash.
const unquoted = (name) => name.replaceAll('\\t', '\t')
  .replace(/(?:\\\d{3})+/g, (bytes) => asGo(Buffer.from(bytes.match(/\d+/g).map((one) => parseInt(one, 8)))));

// The added lines of a patch, a fragment for each run of them: { commit, file, line, text }, as `git log -p -U0` writes them. A line that
// the real one does not know, as for a conflict, ends the header of git: `b/` is then taken for a part of the name.
function addedIn(patch) {
  const added = [];
  let [commit, file, line, left, prefix, last] = ['', '', 0, 0, '', ''];
  for (const text of patch.split('\n')) {
    const previous = last;
    last = text;
    const [, hash] = /^commit ([0-9a-f]+)/.exec(text) ?? [];
    const [, name] = /^\+\+\+ "?(.*?)"?\t?$/.exec(text) ?? [];
    const [, start, count = 1] = /^@@+ .*\+(\d+)(?:,(\d+))? @@/.exec(text) ?? [];
    if (left > 0 && text.startsWith('+')) {
      if (line) added.push({ commit, file, line, text: '' });
      [line, left] = [0, left - 1];
      added.at(-1).text += `${text.slice(1)}\n`;
    } else if (text.startsWith('\\') && previous.startsWith('+')) added.at(-1).text = added.at(-1).text.slice(0, -1); // no final line feed
    else if (hash) commit = hash;
    else if (text.startsWith('diff --git ')) prefix = 'b/';
    else if (text.startsWith('remerge ')) prefix = '';
    else if (name) file = unquoted(name).replace(new RegExp(`^${prefix}`), '');
    else if (start) [line, left] = [Number(start), Number(count)];
  }
  return added;
}

// The pieces of what comes by the input, which has no name: each of 100,000 bytes, then up to the next blank line, 25,000 more at most.
// Nothing at all when the first one is the one of a binary file.
function piecesOf(text) {
  const pieces = [];
  for (let [from, line] = [0, 1]; from < text.length; ) {
    let to = Math.min(from + 100_000, text.length);
    if (line === 1 && BINARY.some(([at, magic]) => text.slice(from, to).startsWith(magic, at))) break;
    for (const most = to + 25_000; to < Math.min(most, text.length) && !/\n[ \t\r]*\n$/.test(text.slice(from, to).slice(-100)); ) to += 1;
    pieces.push({ commit: '', file: '', line, text: text.slice(from, to) });
    line += pieces.at(-1).text.split('\n').length - 1;
    from = to;
  }
  return pieces;
}

function main([kind, ...args]) {
  const after = (name) => args[args.indexOf(name) + 1];
  const { rules, paths } = rulesOf(after('-c'));
  let fragments = [];
  if (kind === 'git') {
    const options = args.find((word) => word.startsWith('--log-opts=')).slice('--log-opts='.length).split(' ');
    const { stdout, stderr } = spawnSync('git', ['-C', args[1], 'log', '-p', '-U0', ...options], { encoding: 'utf8', maxBuffer: 2 ** 28 });
    if (stderr) for (const text of [...stderr.trim().split('\n').map((line) => `[git] ${line}`), 'error="stderr is not empty"']) say('ERR', text);
    fragments = addedIn(stdout);
    say('INF', `${new Set(fragments.map(({ commit }) => commit)).size} commits scanned.`);
  } else if (kind === 'stdin') fragments = piecesOf(readFileSync(0, 'latin1'));
  else fatal(`unknown command "${kind}"`);
  say('INF', `scanned ~${fragments.reduce((sum, { text }) => sum + text.length, 0)} bytes (some) in 1ms`);
  const ignored = readFileSync(after('-i'), 'utf8').split('\n').map((line) => line.trim());
  const allowed = (line) => !args.includes('--ignore-gitleaks-allow') && line.includes(['gitleaks', 'allow'].join(':'));
  const found = fragments.flatMap(({ commit, file, line: first, text }) => rules.flatMap(([rule, form, only]) => {
    if (file && paths.some((path) => path.test(file)) || only && !new RegExp(only).test(file)) return [];
    return [...text.matchAll(new RegExp(form, 'g'))].flatMap(({ 0: secret, index }) => {
      const before = text.slice(0, index).split('\n').length - 1;
      const line = first + before;
      const print = `${file}:${rule}:${line}`;
      if (allowed(text.split('\n')[before]) || [print, `${commit}:${print}`].some((one) => ignored.includes(one))) return [];
      const hidden = args.includes('--redact') ? 'REDACTED' : secret;
      // As the real one, which leaves out the line feeds that end a match: of a match of several lines that ends on a last line without
      // one, it does not find the end.
      const body = secret.replace(/\n+$/, '');
      const end = index + body.length;
      const lost = body.includes('\n') && !text.includes('\n', end);
      const EndLine = lost ? line : line + body.split('\n').length - 1;
      const EndColumn = lost ? 0 : end - Math.max(0, text.lastIndexOf('\n', end - 1));
      return [{ RuleID: rule, StartLine: line, EndLine, EndColumn, Match: hidden, Secret: hidden, File: file, Commit: commit }];
    });
  }));
  say(found.length ? 'WRN' : 'INF', found.length ? `leaks found: ${found.length}` : 'no leaks found');
  process.stdout.write(`${JSON.stringify(found, null, 1)}\n`);
}
if (import.meta.main) main(process.argv.slice(2));
