// What `gitleaks` finds in the commits of a branch. It reads them from an empty repository that borrows the objects of the true one: no
// setting, attribute or replacement of git is there to hide a text from it. No text that it finds is kept.
import { spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { cleanEnv, git, oneLine, shellQuote, tryOr } from './config.mjs';
import { execute } from './git.mjs';

const [RULES, IGNORED] = ['.gitleaks.toml', '.gitleaksignore'];
const DEFAULT = '[extend]\nuseDefault = true\n';
const MESSAGE = '(message)'; // stands for the file of a finding in the message of a commit
// The end of a signature block in the tag that a merge copies: what is armored, after the header lines, holds no text.
const SIGNATURE = /(^-----BEGIN (PGP SIGNATURE|PGP MESSAGE|SSH SIGNATURE|SIGNED MESSAGE)-----\n(?:[A-Za-z][\w-]*: .*\n)*)[A-Za-z0-9+/=\n]*(?=-----END \2-----\n*(?![^]))/m;
const LATE = 'SIGKILL, out of time';
// Blank lines before a text, as many bytes as the scanner reads of its input at once. It takes the kind of a file from what it reads
// first, and skips a binary one: it sees these alone, then the text alone, so that no rule matches across the two.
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

// What a person can write in a commit object, each as [name, text]: the message, then each header, but `tree` and `parent`, which name
// objects, and the signatures of the commit. A header is named by its kind and rank, never by what it holds.
function textsOf(object) {
  const end = object.indexOf('\n\n');
  const [head, message] = end < 0 ? [object, ''] : [object.slice(0, end), object.slice(end + 2)];
  const [texts, ranks] = [[[MESSAGE, message]], {}];
  for (const header of head.split(/\n(?! )/)) {
    if (!header || /^(?:(?:tree|parent) [0-9a-f]+$|gpgsig(?:-sha256)? )/.test(header)) continue;
    const [, known] = /^(author|committer|mergetag) /.exec(header) ?? [];
    const kind = known ?? 'header';
    ranks[kind] = (ranks[kind] ?? 0) + 1;
    let text = (known ? header.slice(known.length + 1) : header).replaceAll('\n ', '\n');
    // Without its date, an identity is one text for all its commits.
    if (known === 'author' || known === 'committer') text = text.replace(/ \d+ [+-]\d+$/, '');
    if (known === 'mergetag') text = text.replace(SIGNATURE, '$1');
    texts.push([ranks[kind] > 1 ? `(${kind} ${ranks[kind]})` : `(${kind})`, text]);
  }
  return texts;
}

// A failure is told once for each reason: what differs from one try to the next is taken out of the words of the scanner and of git.
const steady = (words) => words
  .replace(/^\S+ (?:TRC|DBG|INF|WRN) .*\n?/gm, '') // with their counts and durations
  .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)? /gm, '')
  .replace(/0x[0-9a-f]+/g, '0x?').replace(/goroutine \d+/g, 'goroutine ?');
const unnamed = (words) => words.replace(/[^\s'"]*jorch-scan-\w{6}/g, 'jorch-scan').replace(/message-\d/g, 'message');

// The findings in the commits of `to` that `from` lacks, both commit identifiers, and in their other texts: { findings, said }, each
// finding `<commit>:<file>:<rule>:<line>`, where the file of a text is its name in `textsOf`, and the line is the one in that text.
// What the commit `rules` excuses is left out, and so are the findings `freed`. `said`: why the rules of
// that commit are not used, or may not all count, if so. It throws when the scan fails, or takes more than `limit` ms, and when nothing is
// found where the names of the files cannot be trusted.
export async function scan(repo, from, to, rules, freed = [], limit = 2 * 60_000, trees) {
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
    if (signal === LATE) throw new Error(`the scan did not end within its limit: ${LATE}`);
    const why = /^\S+ ((?:ERR|FTL) .*)/m.exec(stderr)?.[1] ?? (code !== 0 && `(${signal ?? code}) ${steady(stderr)}`);
    if (why) throw new Error(`${command[0]} failed: ${oneLine(unnamed(why)).slice(0, 300)}`);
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
  const logged = async (revisions, ...options) => {
    const shown = ['--root', '--text', ...options, revisions];
    const { stdout: counted } = await run(['git', 'log', '--numstat', '--format=', ...shown]); // its failure is a failed scan
    const { found, stderr } = await look(['git', `--log-opts=${shown.join(' ')}`, '.']);
    const read = / [1-9]\d* commits scanned/.test(stderr);
    if (!read && /^[1-9]/m.test(counted)) throw new Error('gitleaks has read nothing, where git counts added lines');
    return found;
  };
  const commits = async (...options) =>
    (await logged(range, ...options)).map((one) => `${one.Commit}:${one.File}:${one.RuleID}:${one.StartLine}`);
  // As `scanLeaving` says. The scanner reads the lines that a commit adds: of a commit without parent, all those of its tree.
  const ofTrees = async ({ commit, base }) => {
    const gitSays = async (...args) => {
      const { stdout } = await run(['git', ...args]);
      // `execute` ends with `<` what it cuts: names and lines would be missed. git ends a whole answer of these with a line feed or a NUL.
      if (stdout.endsWith('<')) throw new Error('git says more than can be read');
      return stdout;
    };
    const whole = async (of) => {
      const who = ['-c', 'user.name=jorch', '-c', 'user.email=jorch'];
      const alone = await gitSays(...who, 'commit-tree', `${of}^{tree}`, '-m', 'tree');
      // Of a match of several lines that ends on a last line without a line feed, gitleaks gives the first line as the end, and 0 as the
      // end column: it goes on to the last line of the file.
      return (await logged(alone.trim())).map(({ File, RuleID, StartLine, EndLine, EndColumn }) =>
        ({ file: File, rule: RuleID, line: StartLine, end: EndColumn === 0 ? Infinity : EndLine ?? StartLine }));
    };
    const ids = new Map((await gitSays('ls-tree', '-r', '-z', commit)).split('\0').filter(Boolean)
      .map((entry) => [entry.slice(entry.indexOf('\t') + 1), entry.slice(0, entry.indexOf('\t')).split(' ')[2]]));
    // A name that cannot be found again counts as a new content at each commit.
    const head = (await whole(commit)).map(({ file, rule, line }) => ({ file, rule, line, blob: ids.get(file) ?? commit, ofBase: false }));
    if (!base) return head;

    const changed = new Map(); // of each file of the base that the diff is about, by its name there
    const raw = (await gitSays('diff-tree', '-r', '-z', '-M', `${base}^{tree}`, `${commit}^{tree}`)).split('\0');
    for (let at = 0; at < raw.length - 1; ) {
      const [, , was, is, status] = raw[at++].split(' ');
      const file = raw[at++];
      const to = status.startsWith('R') ? raw[at++] : file;
      changed.set(file, { was, is, status, to });
    }
    // The lines of the old content that the diff takes out, and those that it only shows, each with its place in the new one.
    const hunks = async ({ was, is }) => {
      const [out, shown] = [new Set(), new Map()];
      let [old, now] = [0, 0];
      for (const text of (await gitSays('diff', '--text', '-U3', was, is)).split('\n')) {
        const [, a, b] = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text) ?? [];
        if (a) [old, now] = [Number(a), Number(b)];
        else if (text.startsWith('-')) out.add(old++); // what comes before the first `@@` counts for nothing
        else if (text.startsWith('+')) now++;
        else if (text.startsWith(' ')) shown.set(old++, now++);
      }
      return { out, shown };
    };
    const removed = [];
    const names = new Set((await gitSays('ls-tree', '-r', '-z', '--name-only', base)).split('\0'));
    for (const { file, rule, line, end } of await whole(base)) {
      const change = changed.get(file);
      if (!change) {
        // The diff does not touch it. A name that the base does not hold either cannot be matched with git's: it counts.
        if (!names.has(file)) removed.push({ file, rule, line, blob: base, ofBase: true });
        continue;
      }
      const within = (one) => one >= line && one <= end;
      // Deleted, or of another type: the diff takes out all of it.
      const { out, shown } = /^[DT]/.test(change.status) ? { out: new Set([line]), shown: new Map() } : await hunks(change);
      // Shown and left in place, it is found in the new content, once. With nothing taken out, the lines before the first one shown are
      // unchanged: its place there is that of this one, less their distance.
      const first = [...shown.keys()].find(within);
      const isThere = () => head.some((one) => one.file === change.to && one.rule === rule && one.line === shown.get(first) - (first - line));
      if ([...out].some(within) || (first !== undefined && !isThere())) {
        removed.push({ file, rule, line, blob: change.was, ofBase: true });
      }
    }
    return [...head, ...removed];
  };
  // The commit objects as they are: `log` would rewrite a message by the encoding that its commit declares. A character is a byte.
  const commitObjects = async () => {
    const { stdout: listed } = await run(['git', 'rev-list', range]);
    const options = { cwd: empty, env: cleanEnv(alone), input: listed, maxBuffer: 2 ** 26, killSignal: 'SIGKILL' };
    const done = spawnSync('git', ['cat-file', '--batch'], { ...options, timeout: Math.max(1, end - Date.now()) });
    if (done.error?.code === 'ENOBUFS') throw new Error('the messages of the commits are too long to be read');
    if (done.error?.code === 'ETIMEDOUT') throw new Error(`the scan did not end within its limit: ${LATE}`);
    if (done.status !== 0) throw new Error(`git failed: ${oneLine(unnamed(String(done.error?.message ?? done.stderr))).slice(0, 300)}`);
    const output = done.stdout.toString('latin1');
    let at = 0;
    return listed.split('\n').filter(Boolean).map((commit) => {
      const line = output.indexOf('\n', at);
      const [, size] = new RegExp(`^${commit} commit (\\d+)$`).exec(output.slice(at, line)) ?? [];
      at = line + 2 + Number(size);
      if (output[at - 1] !== '\n') throw new Error(`git has not given the commit ${commit} whole`);
      return [commit, output.slice(line + 1, at - 1)];
    });
  };
  // By its input, the scanner gives a text no name: an exception on a path excuses none. Returns each `<rule>:<line>`.
  const read = async (file, text, [commit, name]) => {
    writeFileSync(file, `${BLANK}${text}`, 'latin1');
    const { found, stderr } = await look(['stdin'], file);
    if (Number(/ scanned ~(\d+) bytes/.exec(stderr)?.[1]) !== BLANK.length + text.length) {
      throw new Error(`gitleaks has not read the whole ${name === MESSAGE ? 'message' : name} of ${commit}`);
    }
    const own = found.filter((one) => one.StartLine > BLANK.length); // a rule may match blank lines
    return own.map((one) => `${one.RuleID}:${one.StartLine - BLANK.length}`);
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
    if (trees) return { findings: await ofTrees(trees), unusable: Boolean(wrong) };

    const findings = await commits('--remerge-diff');
    // `--remerge-diff` says nothing of a merge of three parents or more, and `-m`, on the others, would find again what they bring.
    const { stdout: many } = await run(['git', 'rev-list', '--min-parents=3', range]);
    if (many) findings.push(...await commits('-m', '--min-parents=3'));
    const texts = new Map(); // a text that several commits hold is read once: the identities of a long branch are few
    for (const [commit, object] of await commitObjects()) {
      for (const [name, text] of textsOf(object)) {
        if (!texts.has(text)) texts.set(text, []);
        texts.get(text).push([commit, name]);
      }
    }
    // One start of the scanner for each text: a long branch would take too long one after the other. Of several failures, the one of the
    // first text is given, the same at each try.
    const [left, failures] = [[...texts], []];
    let next = 0;
    const reader = async (_, rank) => {
      while (!failures.length && next < left.length) {
        const index = next++;
        const [text, places] = left[index];
        try {
          const found = await read(join(folder, `message-${rank}`), text, places[0]);
          findings.push(...places.flatMap(([commit, name]) => found.map((one) => `${commit}:${name}:${one}`)));
        } catch (error) {
          failures[index] = error;
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, reader));
    const failure = failures.find(Boolean);
    if (failure) throw failure;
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
  } catch (error) {
    error.message = unnamed(error.message); // of a file of the folder that could not be written
    throw error;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// What `gitleaks` finds in what leaves for another provider, by the rules of the commit `rules`: in each file of the tree of `commit`
// and, with `base`, in what the diff from it holds of the files of `base`. It reads them as git has recorded them: what a checkout of the
// true repository writes can differ, by a filter of git or by `git replace`. Returns { findings, unusable }: each finding
// { file, rule, line, blob, ofBase }, once and in one order, which the scanner does not have, `blob` being the git id of the content of the
// file; `unusable`, whether the rules of that commit cannot be used, so that those of the scanner itself are. It throws as `scan` does.
export async function scanLeaving(repo, commit, base, rules, limit) {
  let done;
  try {
    done = await scan(repo, null, null, rules, [], limit, { commit, base });
  } catch (error) {
    error.message = unnamed(error.message); // of the temporary folder that cannot be made
    throw error;
  }
  const order = (one) => JSON.stringify([one.file, one.ofBase, String(one.line).padStart(12, '0'), one.rule]);
  const once = new Map(done.findings.map((one) => [order(one), one]));
  return { findings: [...once.keys()].sort().map((key) => once.get(key)), unusable: done.unusable };
}

// What a branch changes that has to be looked at: what no pattern of the `scope` matches, when there is one, and what changes what the
// scanner excuses.
export function strayFiles(files, scope) {
  const named = (kept) => [...new Set(files)].filter(kept).map(oneLine);
  const outside = named((file) => scope && !scope.some((glob) => matchesGlob(file, glob)));
  return { 'outside the scope': outside, 'what the scanner excuses': named((file) => [RULES, IGNORED].includes(file)) };
}

// The same, each on one line, with all its files.
export const strays = (files, scope) =>
  Object.fromEntries(Object.entries(strayFiles(files, scope)).map(([what, found]) => [what, found.join(', ') || 'none']));
