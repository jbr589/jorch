// OpenCode in two boxes of `bwrap`. The first one has OpenCode, its login and the network, and no file of the repository. Each command that it
// runs comes out by a socket, and is played in a second one, which has a copy of the repository and neither the login nor the network.
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { refuse, stateDir, tryOr } from '../config.mjs';
import { execute } from '../git.mjs';

export const TESTED = '2.5.1';
const LIMIT = 30 * 60_000;
const LONGEST = 2 ** 20; // of what comes by the socket, in characters
export const isModel = (text) => typeof text === 'string' && /^\w[\w.-]*\/[^\s#]+(#[\w.-]+)?$/.test(text);

// The last rule that matches wins, and these come after those of OpenCode. The shell is the only tool: another one would act in the first
// box. `external_directory` would only refuse a command that names a folder such as /tmp.
const SETTINGS = {
  shell: '/run/jorch/sh', permission: { '*': 'deny', bash: 'allow', external_directory: 'allow' }, share: 'disabled',
};
const ALLOWED = ['shell', 'external_directory'];

// What an agent may do beyond that, as `<agent>: <action>`. What cannot be read counts as allowed, and so does what no rule denies.
export function tooFree(text) {
  const agents = tryOr(() => JSON.parse(text), null);
  if (!Array.isArray(agents) || !agents.length) return ['no agent can be read'];
  return agents.flatMap((agent) => {
    const { id, permissions } = Object(agent);
    const rules = [{ action: '*' }, ...(Array.isArray(permissions) ? permissions : [{}]).map(Object)];
    const isOver = (action, later) => later.some((rule) => rule.resource === '*' && ['*', action].includes(rule.action));
    const free = rules.filter(({ action, effect }, at) => effect !== 'deny' && !ALLOWED.includes(action) && !isOver(action, rules.slice(at + 1)));
    return free.map(({ action }) => `${id}: ${action}`);
  });
}

// The program in PATH, or undefined.
const find = (name) => (process.env.PATH ?? '').split(':').filter(isAbsolute).map((folder) => join(folder, name))
  .find((file) => tryOr(() => (accessSync(file, constants.X_OK), statSync(file).isFile()), false));

const dataHome = () => (isAbsolute(process.env.XDG_DATA_HOME ?? '') ? process.env.XDG_DATA_HOME : join(homedir(), '.local/share'));
const isIn = (path, folder) => !relative(folder, path).startsWith('..');

// The installation of Node, the parent of its `bin`: `npm` is a link to a folder beside. It is there already under /usr. Node alone where
// that parent holds the logins or the work of jorch too, as ~/.local would.
function nodeMount() {
  const [node, root] = [process.execPath, dirname(dirname(process.execPath))];
  if (isIn(node, '/usr')) return [];
  const kept = [dataHome(), join(homedir(), '.local/share'), stateDir()].map((path) => tryOr(() => realpathSync(path), path));
  const mount = kept.some((path) => isIn(path, root)) ? node : root;
  return ['--ro-bind', mount, mount];
}

const same = (option, ...paths) => paths.flatMap((path) => [option, path, path]);
const env = (values) => Object.entries(values).flatMap(([name, value]) => ['--setenv', name, value]);
// `bwrap` keeps the environment that it is started with in sight of its box, whatever `--clearenv` says: it starts with none.
const box = (bwrap, ...more) => ['/usr/bin/env', '-i', bwrap, '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
  ...same('--ro-bind', '/usr', '/etc/passwd'), ...['bin', 'lib', 'lib64'].flatMap((name) => ['--symlink', `usr/${name}`, `/${name}`]),
  '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', ...more];

// `more`: what an option of the box adds, before the program.
function firstBox(bwrap, program, folder, ...more) {
  const data = join(dataHome(), 'opencode');
  const known = ['bash', 'sh', 'dash', 'rbash', 'zsh'].map((name) => tryOr(() => realpathSync(`/usr/bin/${name}`), ''));
  const shells = [...new Set(known)].filter((path) => path && isIn(path, '/usr'));
  return box(bwrap, '--share-net', ...same('--ro-bind', '/etc/ssl', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf'),
    ...same('--ro-bind-try', '/etc/ca-certificates'), '--tmpfs', homedir(), ...nodeMount(), ...same('--ro-bind', program),
    ...same('--bind', data), '--tmpfs', '/review', '--chdir', '/review', '--ro-bind', folder, '/run/jorch',
    ...shells.flatMap((path) => ['--ro-bind', join(folder, 'sh'), path]), // last: no other mount may put a true shell back
    ...env({ HOME: homedir(), XDG_DATA_HOME: dataHome(), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, LANG: 'C.UTF-8',
      OPENCODE_CONFIG_CONTENT: JSON.stringify(SETTINGS), OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_DISABLE_AUTOUPDATE: '1' }), ...more, program);
}

// The interface draws itself again at a change of the size of its window only in the session of its terminal, without `--new-session`. That
// option keeps a program of the box from pushing keys into the terminal, which the system does by itself where this setting holds 0.
const keysHeld = () => tryOr(() => readFileSync('/proc/sys/dev/tty/legacy_tiocsti', 'utf8').trim() === '0', false);

const secondBox = (bwrap, copy) => box(bwrap, ...same('--ro-bind-try', '/etc/alternatives'), ...nodeMount(), '--bind', copy, '/review',
  '--chdir', '/review', ...env({ HOME: '/tmp', PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, LANG: 'C.UTF-8' }), '/bin/bash');

// The arguments of a shell that a line of the socket holds, or null.
function argsIn(line) {
  const { args, ...rest } = Object(tryOr(() => JSON.parse(line), null));
  const isList = Array.isArray(args) && args.every((one) => typeof one === 'string' && !one.includes('\0'));
  return isList && !Object.keys(rest).length ? args : null;
}

// Plays what one connection asks. `start(args)` gives its process, null once OpenCode has ended.
function serve(socket, start) {
  let [asked, child, over] = ['', null, false];
  const say = (to, what) => socket.write(`${JSON.stringify([to, what])}\n`);
  const end = (code, why) => {
    over = true;
    if (why) say(2, Buffer.from(`jorch: ${why}\n`).toString('base64'));
    say(0, code);
    socket.end();
  };
  const play = (args) => {
    if (!args) return end(126, 'this is no list of arguments: nothing was run');
    try {
      child = start(args);
    } catch (error) { // too long for the system, for instance
      return end(126, error.message);
    }
    if (!child) return socket.destroy();
    for (const [to, stream] of [[1, child.stdout], [2, child.stderr]]) {
      stream.on('data', (part) => say(to, part.toString('base64')) || socket.destroyed || stream.pause());
      socket.on('drain', () => stream.resume());
    }
    return child.on('error', () => {}).on('close', (code) => end(code === null || code < 0 ? 126 : code));
  };
  socket.on('error', () => {}).on('close', () => {
    child?.kill('SIGKILL');
    for (const stream of [child?.stdout, child?.stderr]) stream?.resume(); // no `drain` comes any more: held back, it would never close
  });
  socket.setEncoding('utf8').on('data', (text) => {
    if (child || over) return;
    asked += text;
    if (asked.includes('\n')) play(argsIn(asked.slice(0, asked.indexOf('\n'))));
    else if (asked.length > LONGEST) play(null);
  });
}

// The last lines of what a program has written on its error stream.
const lastOf = (stderr) => stripVTControlCharacters(stderr).trim().split('\n').slice(-10).join('\n') || 'it says nothing';

// The answer of OpenCode, or a refusal.
export function answerOf({ code, signal, stdout, stderr }, limit = LIMIT) {
  const end = signal?.includes('out of time') ? `${limit / 60_000} minutes are gone` : `it ended with ${signal ?? code}`;
  const why = code !== 0 ? end : stdout.trim() ? '' : 'its answer is empty';
  return why ? refuse('opencode-failed', `${why}: ${lastOf(stderr)}`) : stdout;
}

// Gives `fn` what asks OpenCode and what opens its interface, once it is seen to start in its box, with no more rights than the shell.
// `ask({ run, path }, model, title, prompt, id, answered, limit)` gives its answer, `run` and `path` being those of `atCommit`; `id` names
// the conversation, which `open({ path }, id)` then shows in the terminal until the human quits, and `answered` is called once something
// has come out of OpenCode. `limit`: how long it may take, in ms, 30 minutes by default. When either returns, nothing works in the copy
// any more. `say(...args)` runs `opencode <args>` in the first box, in a minute at most, and gives what `execute` gives.
export async function withOpencode(fn) {
  const [bwrap, found] = ['bwrap', 'opencode'].map((name) => find(name) ?? refuse('no-opencode', `${name} is not in PATH: install it`));
  const folder = mkdtempSync('/tmp/jorch-'); // short: the path of a socket holds 107 bytes
  try {
    const shell = readFileSync(new URL('./opencode-shell.mjs', import.meta.url), 'utf8');
    writeFileSync(join(folder, 'sh'), `#!${process.execPath}\n${shell}`, { mode: 0o700 });
    const first = firstBox(bwrap, realpathSync(found), folder);
    const say = (...args) => execute([...first, ...args], '/', {}, 60_000, () => {});

    const { code, signal, stdout, stderr } = await say('--version');
    if (code !== 0) refuse('no-opencode', `opencode does not start in its box (${signal ?? code ?? 'no start'}): ${lastOf(stderr)}`);
    const [version] = /\d+\.\d+\.\d+\S*/.exec(stdout) ?? ['unknown'];
    if (version !== TESTED) console.error(`warning: opencode ${version} is not the version tested, ${TESTED}`);
    const agents = await say('debug', 'agents', '--standalone');
    const free = agents.code === 0 ? tooFree(agents.stdout) : [`its agents cannot be read: ${lastOf(agents.stderr)}`];
    if (free.length) refuse('opencode-rights', `opencode ${version} would have more than the shell, so nothing is sent: ${free.join(', ')}`);

    // Plays the commands of the shell of OpenCode in the copy `path` as long as `act` lasts.
    const served = async (path, act) => {
      const live = new Set();
      const [command, ...args] = secondBox(bwrap, path);
      let over = false;
      const start = (words) => {
        if (over) return null;
        const child = spawn(command, [...args, ...words], { cwd: '/', env: {}, stdio: ['ignore', 'pipe', 'pipe'] });
        live.add(child);
        return child.on('close', () => live.delete(child));
      };
      const server = createServer((socket) => serve(socket, start));
      await new Promise((resolve, reject) => server.on('error', reject).listen(join(folder, 'sock'), resolve));
      try {
        return await act();
      } finally {
        over = true;
        server.close();
        await Promise.all([...live].map((child) => new Promise((resolve) => child.on('close', resolve).kill('SIGKILL'))));
      }
    };
    const ask = ({ run, path }, model, title, prompt, id, answered, limit = LIMIT) => served(path, async () => {
      const asked = ['run', '--standalone', '--agent', 'build', ...(id ? ['-s', id] : []), '--archived', '-m', model, '--title', title, prompt];
      const done = await run([...first, ...asked], limit);
      if (done.stdout.trim()) answered?.(); // a run that fails after that has answered too
      return answerOf(done, limit);
    });
    const open = ({ path }, id) => served(path, () => new Promise((resolve, reject) => {
      const shown = firstBox(bwrap, realpathSync(found), folder, '--setenv', 'TERM', process.env.TERM || 'xterm-256color');
      const [command, ...args] = keysHeld() ? shown.filter((word) => word !== '--new-session') : shown;
      const child = spawn(command, [...args, '--standalone', '-s', id], { cwd: '/', env: {}, stdio: 'inherit' });
      child.on('error', reject).on('close', (code, signal) => (code === 0 ? resolve()
        : reject(new Error(`the interface of OpenCode ended with ${signal ?? code}`))));
    }));
    return await fn(ask, open, say);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
