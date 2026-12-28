// The remote of a push, without a network: a bare repository on the disk, behind a false `ssh` or the true `git` told where an https
// address is, and false `gh` and `glab`, which give the answers that the real ones gave once (test/fixtures/forge, with invented names).
// Run as a command, this file is one of these two.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const recorded = (forge) => JSON.parse(readFileSync(new URL(`../fixtures/forge/${forge}.json`, import.meta.url), 'utf8'));
export const ANSWERS = { gitlab: recorded('gitlab'), github: recorded('github') };
export const REFUSALS = recorded('refusals');
export const HOSTS = { gitlab: 'gitlab.example.com', github: 'github.example.com' };

const isRuns = (call) => /\/pipelines\?|\/actions\/runs\?/.test(call);
const NO_RUN = { gitlab: 'gl-no-run', github: 'gh-no-run' };

// The false forge answers what was recorded for the very call that it is given. `case` names the answer when the same call had several;
// a call that nobody has recorded is a failure that no answer looks like.
function main([dir, command, ...args]) {
  appendFileSync(join(dir, 'forge-calls'), `${command} ${args.join(' ')}\n`);
  const kind = command === 'glab' ? 'gitlab' : 'github';
  // The runs of a branch have their own answer, the one of no run without it: a push makes this call after the one of the project.
  if (isRuns(args.join(' '))) {
    const file = join(dir, 'runs.json');
    const answer = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : ANSWERS[kind][NO_RUN[kind]];
    if (answer.hang) return void setTimeout(() => reply(answer), answer.hang);
    return reply(answer);
  }
  const answers = Object.entries(ANSWERS[kind]);
  const wanted = readFileSync(join(dir, 'case'), 'utf8');
  if (wanted === 'endless') return void setTimeout(() => {}, 60_000);
  const own = existsSync(join(dir, 'answer.json')) ? JSON.parse(readFileSync(join(dir, 'answer.json'), 'utf8')) : undefined;
  const same = answers.filter(([, { call }]) => `api ${call}` === args.join(' '));
  const { stdout, stderr, exit } = own ?? (same.find(([name]) => name === wanted) ?? same[0])?.[1]
    ?? { stdout: '', stderr: `never recorded: ${args.join(' ')}`, exit: 1 };
  reply({ stdout, stderr, exit });
}

// `kill`: the caller is killed instead of being answered.
function reply({ stdout = '', stderr = '', exit = 0, kill }) {
  if (kill) return void process.kill(process.ppid, 'SIGKILL');
  process.stdout.write(typeof stdout === 'string' ? stdout : JSON.stringify(stdout));
  process.stderr.write(stderr);
  process.exitCode = exit;
}

// `bin`, first in PATH, with what each false command was given. `on(name, lines)`: lines of a shell that the false `git` or `ssh` plays
// before the true work, whose parent `$PPID` is the caller.
export function falseForge(tempDir) {
  const root = mkdtempSync(join(tempDir ?? tmpdir(), 'forge-'));
  const bin = join(root, 'bin');
  const bare = join(root, 'remote.git');
  mkdirSync(bin);
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const command = (name, text) => {
    // One line for each call, which ends with a space. `tr` is started only where an argument holds a line feed: all the rest is the shell.
    const to = `>> '${root}/${name}-calls'`;
    const log = `case "$*" in *'\n'*) printf '%s\\n' "$*" | tr '\\n' ' ' ${to}; echo ${to};; *) printf '%s \\n' "$*" ${to};; esac`;
    writeFileSync(join(bin, name), `#!/bin/sh\n${log}\n[ -f '${root}/on-${name}' ] && . '${root}/on-${name}'\n${text}\n`, { mode: 0o700 });
  };
  // An https address leads to the same folder, for the calls that would leave this machine only: no setting shows it.
  command('git', `case " $* " in *' ls-remote --symref '*|*' fetch '*|*' push '*)
  if [ -f '${root}/https' ]; then exec '${real}' -c "url.${bare}.insteadOf=$(cat '${root}/https')" "$@"; fi;; esac
exec '${real}' "$@"`);
  // What the true one runs on the server, on the only project that is there, whatever its path.
  command('ssh', `for last; do :; done
exec "\${last%% *}" '${bare}'`);
  for (const name of ['gh', 'glab']) writeFileSync(join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${SELF}' '${root}' ${name} "$@"\n`, { mode: 0o700 });
  const lines = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8').split('\n').filter(Boolean) : []);
  writeFileSync(join(root, 'case'), 'private');
  execFileSync(real, ['init', '-q', '--bare', '-b', 'main', bare]);
  const inRemote = (...args) => execFileSync(real, ['-C', bare, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  return {
    root, bin, bare, real, inRemote,
    calls: (name) => lines(`${name}-calls`),
    forget: () => ['git', 'ssh', 'forge'].forEach((name) => writeFileSync(join(root, `${name}-calls`), '')),
    // Which recorded answer the forge gives, or `own`, one of the test.
    answers(name, own) {
      writeFileSync(join(root, 'case'), name);
      writeFileSync(join(root, 'answer.json'), JSON.stringify(own ?? null));
    },
    // What the call of the runs of a branch gives, until another one: an answer of the fixtures, or one of the test.
    runs: (answer) => writeFileSync(join(root, 'runs.json'), JSON.stringify(answer)),
    https: (address) => writeFileSync(join(root, 'https'), address),
    on: (name, text) => writeFileSync(join(root, `on-${name}`), `${text}\n`),
    tip: (branch = 'dev') => inRemote('for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`) || null,
    refs: () => inRemote('for-each-ref', '--format=%(refname)').split('\n').filter(Boolean),
    // The server refuses each push with these words.
    refuses(words) {
      const hook = join(bare, 'hooks/pre-receive');
      mkdirSync(dirname(hook), { recursive: true });
      writeFileSync(hook, words ? `#!/bin/sh\ncat <<'END' >&2\n${words.join('\n')}\nEND\nexit 1\n` : '#!/bin/sh\n');
      chmodSync(hook, 0o700);
    },
    // Out of reach, then back.
    away: () => renameSync(bare, `${bare}.away`),
    back: () => renameSync(`${bare}.away`, bare),
  };
}

// What a push has written of a repository, and the time that passes for it.
export function pushFile(state, name = 'repo') {
  const file = join(state, 'push', `${name}.json`);
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
  const write = (value) => writeFileSync(file, JSON.stringify(value));
  return {
    file, read, write,
    // All that is dated there is that much older, the last look included.
    later(ms) {
      const { began, ends, failed, why, ci, ...rest } = read() ?? {};
      const old = (time) => (time === undefined ? undefined : time - ms);
      const commits = ci?.commits?.map((one) => ({ ...one, seen: old(one.seen), since: old(one.since) }));
      const dated = ci && { ...ci, read: old(ci.read), answered: old(ci.answered), no: ci.no && { ...ci.no, since: old(ci.no.since) }, commits };
      if (read()) write({ ...rest, began: old(began), ends: old(ends), failed: old(failed), why: why && { ...why, since: old(why.since) }, ci: dated });
      if (existsSync(join(state, 'push'))) utimesSync(join(state, 'push'), 0, 0);
    },
  };
}

if (process.argv[1] === SELF) main(process.argv.slice(2));
