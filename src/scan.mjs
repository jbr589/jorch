// What `gitleaks` finds in the commits of a branch. It reads them from an empty repository that borrows the objects of the true one: no
// setting, attribute or replacement of git is there to hide a text from it. No text that it finds is kept.
import { accessSync, closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { cleanEnv, git, oneLine, shellQuote, tryOr } from './config.mjs';
import { execute } from './git.mjs';

const [RULES, IGNORED] = ['.gitleaks.toml', '.gitleaksignore'];
const DEFAULT = '[extend]\nuseDefault = true\n';
const MESSAGE = '(message)'; // stands for the file of a finding in the message of a commit
// Blank lines before a message, as many bytes as the scanner reads of its input at once. It takes the kind of a file from what it reads
// first, and skips a binary one: it sees these alone, then the message alone, so that no rule matches across the two.
const BLANK = '\n'.repeat(100_000);
const NO_WRAPPER = 'the temporary folder runs no script: after a conflict, a file may be named b/<file>, and an exception on it not count';
const UNPROVED = 'the temporary folder runs no script, and after a conflict a rule or an exception on a path would judge b/<file> instead of \
the file: finding nothing proves nothing. Set TMPDIR to a folder that runs scripts';

// Whether these rules take others from a file: `extend.path`, in any form of TOML, whose keys the scanner reads in any case. The key
// `path` of a rule is something else.
function namesAnother(rules) {
  const text = rules.replace(/'''[^]*?'''|"""[^]*?"""/g, "''");
  const [extend, path] = ['extend', 'path'].map((key) => `["']?${key}["']?\\s*`);
  const forms = [`^\\s*\\[\\s*${extend}\\](?:(?!^\\s*\\[)[^])*?^\\s*${path}=`, `^\\s*${extend}\\.\\s*${path}=`, `^\\s*${extend}=\\s*\\{[^}]*\\b${path}=`];
  return forms.some((form) => new RegExp(form, 'im').test(text));
}

// The findings in the commits of `to` that `from` lacks, both commit identifiers, and in their messages: { findings, said }, each finding
// `<commit>:<file>:<rule>:<line>`. What the commit `rules` excuses is left out, and so are the findings `freed`. `said`: why the rules of
// that commit are not used, or may not all count, if so. It throws when the scan fails, or takes more than `limit` ms, and when nothing is
// found where the names of the files cannot be trusted.
export async function scan(repo, from, to, rules, freed = [], limit = 2 * 60_000) {
  const end = Date.now() + limit;
  const folder = mkdtempSync(join(tmpdir(), 'jorch-scan-'));
  const [empty, config, ignored, wrapper] = ['empty', 'rules.toml', 'ignored', 'git'].map((name) => join(folder, name));
  // Without a setting, git still reads the attributes of the home folder.
  const alone = { HOME: folder, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', LANGUAGE: 'en' };
  const { PATH } = process.env;
  const run = async (command, input = '/dev/null') => {
    const env = cleanEnv(command[0] === 'gitleaks' ? { ...alone, PATH: `${folder}:${PATH}` } : alone);
    const from = openSync(input);
    const ended = execute(command, empty, env, end - Date.now(), () => {}, from).finally(() => closeSync(from));
    const { code, signal, stdout, stderr } = await ended;
    if (code === null && stderr.endsWith('ENOENT')) throw new Error(`${command[0]} is not on this machine: install it`);
    const why = /^\S+ (?:ERR|FTL) .*/m.exec(stderr)?.[0] ?? (code !== 0 && `(${signal ?? code}) ${stderr}`);
    if (why) throw new Error(`${command[0]} failed: ${oneLine(why).slice(0, 300)}`);
    return { stdout, stderr };
  };
  const look = async (what, input) => {
    const always = ['--redact', '--ignore-gitleaks-allow', '-c', config, '-i', ignored, '--no-banner', '--no-color'];
    const { stdout, stderr } = await run(['gitleaks', ...what, ...always, '-f', 'json', '-r', '-', '--exit-code', '0'], input);
    const found = tryOr(() => JSON.parse(stdout), null); // the error of the parser would quote it
    if (!Array.isArray(found)) throw new Error('gitleaks gave a result that cannot be read');
    return { found, stderr };
  };
  const range = `${from}..${to}`;
  const commits = async (...options) => {
    const shown = ['--root', '--text', ...options, range];
    const { stdout: counted } = await run(['git', 'log', '--numstat', '--format=', ...shown]); // its failure is a failed scan
    const { found, stderr } = await look(['git', `--log-opts=${shown.join(' ')}`, '.']);
    const read = / [1-9]\d* commits scanned/.test(stderr);
    if (!read && /^[1-9]/m.test(counted)) throw new Error('gitleaks has read nothing, where git counts added lines');
    return found.map((one) => `${one.Commit}:${one.File}:${one.RuleID}:${one.StartLine}`);
  };
  // By its input, the scanner gives a message no name: an exception on a path excuses none.
  const message = async (file, commit, text) => {
    writeFileSync(file, `${BLANK}${text}`);
    const { found, stderr } = await look(['stdin'], file);
    const read = Number(/ scanned ~(\d+) bytes/.exec(stderr)?.[1]);
    if (read !== BLANK.length + Buffer.byteLength(text)) throw new Error(`gitleaks has not read the whole message of ${commit}`);
    const own = found.filter((one) => one.StartLine > BLANK.length); // a rule may match blank lines
    return own.map((one) => `${commit}:${MESSAGE}:${one.RuleID}:${one.StartLine - BLANK.length}`);
  };
  try {
    mkdirSync(empty);
    // Of a conflict, git adds a line before the name of the file: the scanner would then take the `b/` before that name for a part of it.
    writeFileSync(wrapper, `#!/bin/sh\nPATH=${shellQuote(PATH)}\ngit "$@" | LC_ALL=C sed '/^remerge /d'\n`, { mode: 0o700 });
    const unfit = tryOr(() => accessSync(wrapper, constants.X_OK), NO_WRAPPER); // the scanner then starts the true git
    const format = git(repo, ['rev-parse', '--show-object-format']);
    await run(['git', 'init', '--quiet', '--bare', '--template=', `--object-format=${format}`, '.']);
    mkdirSync(join(empty, 'objects/info'), { recursive: true });
    const objects = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
    writeFileSync(join(empty, 'objects/info/alternates'), `${objects}\n`);

    const held = (name) => run(['git', 'cat-file', 'blob', `${rules}:${name}`]).then(({ stdout }) => stdout, () => '');
    const use = (own, list) => [[config, own || DEFAULT], [ignored, list]].forEach(([file, text]) => writeFileSync(file, text));
    const own = await held(RULES);
    let [excused, said] = [await held(IGNORED), own ? undefined : `no rules in ${RULES} of ${rules}: those of the scanner itself are used`];
    use(own, excused);
    const wrong = own && (namesAnother(own) ? 'they name another file' : await look(['stdin']).then(() => '', (error) => error.message));
    if (wrong) {
      said = `${RULES} of ${rules} cannot be used, ${wrong}: the rules of the scanner itself are, without any exception`;
      use('', (excused = ''));
    }

    const findings = await commits('--remerge-diff');
    // `--remerge-diff` says nothing of a merge of three parents or more, and `-m`, on the others, would find again what they bring.
    const { stdout: many } = await run(['git', 'rev-list', '--min-parents=3', range]);
    if (many) findings.push(...await commits('-m', '--min-parents=3'));
    const { stdout: written } = await run(['git', 'log', '-z', '--format=%H%n%B', range]);
    if (written && !written.endsWith('\0')) throw new Error('the messages of the commits are too long to be read');
    const left = [...written.matchAll(/([0-9a-f]+)\n([^\0]*)/g)];
    const reader = async (_, rank) => {
      for (let one; (one = left.shift()); ) findings.push(...await message(join(folder, `message-${rank}`), one[1], one[2]));
    };
    await Promise.all(Array.from({ length: 8 }, reader)); // one start of the scanner for each: a long branch would take too long
    const free = new Set([...freed, ...excused.split('\n').map((line) => line.trim())]);
    const kept = [...new Set(findings)].filter((one) => !free.has(one));
    // Without the wrapper, the file of a merge that had a conflict is read as `b/<file>`, and a secret on it can be missed. git writes a
    // `remerge` line for each conflict. What has been found is still given: a failed scan would let a branch land with it.
    if (unfit && !kept.length) {
      const which = ['--remerge-diff', '--diff-filter=U', '--min-parents=2', '--max-parents=2', '--format='];
      const { stdout: conflicts } = await run(['git', 'log', ...which, range]);
      if (/^remerge /m.test(conflicts)) throw new Error(UNPROVED);
    }
    return { findings: kept, said: [said, unfit].filter(Boolean).join('; ') || undefined };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// What a branch changes that has to be looked at: what no pattern of the `scope` matches, when there is one, and what changes what the
// scanner excuses.
export function strays(files, scope) {
  const named = (kept) => [...new Set(files)].filter(kept).map(oneLine).join(', ') || 'none';
  const outside = named((file) => scope && !scope.some((glob) => matchesGlob(file, glob)));
  return { 'outside the scope': outside, 'what the scanner excuses': named((file) => [RULES, IGNORED].includes(file)) };
}
