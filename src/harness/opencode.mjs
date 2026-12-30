// OpenCode in two boxes of `bwrap`. The first one has OpenCode, its login and the network, and no file of the repository. Each command that it
// runs comes out by a socket, and is played in a second one, which has a copy of the repository and neither the login nor the network.
import { spawn, spawnSync } from 'node:child_process';
import {
  accessSync, constants, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { oneLine, refuse, shown, stateDir, tryOr } from '../config.mjs';
import { execute } from '../git.mjs';

export const TESTED = '2.5.1';
const LIMIT = 30 * 60_000;
const LONGEST = 2 ** 20; // of what comes by the socket, in characters
export const isModel = (text) => typeof text === 'string' && /^\w[\w.-]*\/[^\s#]+(#[\w.-]+)?$/.test(text);
// Whether the key `opencode` of config.json has the form of what it must say.
export function isSetting(opencode) {
  const { model, repos } = Object(opencode);
  return isModel(model) && Array.isArray(repos) && repos.every((name) => typeof name === 'string');
}

// The last rule that matches wins, and these come after those of OpenCode. The tools are the shell and `look` of jorch: another one would act
// in the first box. `external_directory` would only refuse a command that names a folder such as /tmp.
const SETTINGS = {
  shell: '/run/jorch/sh', mcp: { jorch: { type: 'local', command: [process.execPath, '/run/jorch/look.mjs'] } },
  permission: { '*': 'deny', bash: 'allow', jorch_look: 'allow', external_directory: 'allow' }, share: 'disabled',
};
const ALLOWED = ['shell', 'jorch_look', 'external_directory'];

// What each preface says of `look`.
export const LOOKS = ' Your tool jorch_look shows you a picture (PNG, JPEG, WebP or GIF, 5 MiB at most), by its path. Write in /pictures \
those that are only to be looked at, since /tmp is emptied at each command.';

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
const needed = (name) => find(name) ?? refuse('no-opencode', `${name} is not in PATH: install it`);

export const dataHome = () => (isAbsolute(process.env.XDG_DATA_HOME ?? '') ? process.env.XDG_DATA_HOME : join(homedir(), '.local/share'));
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

// ---- The programs of the setting ----

// The devices of an NVIDIA card among the names that /dev holds, or null when there is no card to use.
export function cardDevices(names) {
  const found = names.filter((name) => /^(nvidia\d+|nvidiactl|nvidia-modeset|nvidia-uvm)$/.test(name));
  return found.includes('nvidiactl') && found.some((name) => /^nvidia\d+$/.test(name)) ? found.map((name) => `/dev/${name}`) : null;
}

const characterDevices = () => tryOr(() => readdirSync('/dev', { withFileTypes: true }).filter((one) => one.isCharacterDevice())
  .map(({ name }) => name), []);

// The `snap` command starts no program in the box, which has not what it needs.
const SNAP = ['/usr/bin/snap', '/usr/lib/snapd/snapd'];
function leadsToSnap(path) {
  let at = path;
  for (let follows = 40; follows && !SNAP.includes(at); follows--) {
    const target = tryOr(() => readlinkSync(at), null);
    if (target === null) break;
    at = resolve(dirname(at), target);
  }
  return SNAP.includes(at) || SNAP.includes(tryOr(() => realpathSync(path), path));
}

// Why `folder` cannot be in the box, or null. `state`: the state folder of jorch.
function unfit(folder, state) {
  const real = (path) => tryOr(() => realpathSync(path), path);
  const both = (path) => [path, real(path)];
  const [home, data] = [both(homedir()), both(join(dataHome(), 'opencode'))];
  for (const path of both(folder)) {
    if (path === '/') return 'it is /';
    if (home.some((one) => isIn(one, path))) return 'it is the home folder, or above it';
    const kept = [['the data folder of OpenCode', data], ['the state folder of jorch', both(state)]];
    const held = kept.find(([, paths]) => paths.some((one) => isIn(one, path) || isIn(path, one)));
    if (held) return `it is in or above ${held[0]}`;
    const root = ['/proc', '/dev', '/tmp', '/run', '/etc', '/review', '/pictures'].find((one) => isIn(path, one));
    if (root) return `it is, or is in, ${root}`;
  }
  return null;
}

// The program `name` of the setting as this machine has it, { name, run, folder, devices }, or a refusal. `entry`: its values, of the
// right form. `state`: the state folder of jorch.
export function programOf(name, { run, folder = dirname(run), graphics = false }, state) {
  const wrong = (why, code = 'bad-config') => refuse(code, `opencode.programs.${name} of config.json: ${why}`);
  if (leadsToSnap(run)) wrong(`${run} leads to snap itself, which does not start in the box: give /snap/<name>/current/<program>`);
  const why = unfit(folder, state);
  if (why) wrong(`the folder ${folder} cannot be in the box: ${why}`);
  try {
    accessSync(run, constants.X_OK);
    if (!statSync(run).isFile()) wrong(`${run} is no file`);
  } catch (error) {
    if (error.code === 'bad-config') throw error;
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) wrong(`${run} is not on this machine`, 'no-program');
    wrong(`${run} cannot be run: ${error.message}`);
  }
  const devices = graphics ? cardDevices(characterDevices()) : [];
  if (!devices) wrong('it has "graphics": true, and /dev holds no NVIDIA card, with nvidia<number> and nvidiactl', 'no-program');
  return { name, run, folder, devices };
}

// The line that the human reads of them, or undefined without any.
export const programLine = (programs) => (programs.length ? `Programs in the box: ${programs.map(({ name, folder, devices }) =>
  `${name} (${folder}, read only${devices.length ? ', with the NVIDIA card' : ''})`).join('; ')}` : undefined);

// What a preface says of their commands, or nothing.
export const commandsOf = (programs) => (programs.length
  ? ` Beside the system and Node, your shell also has: ${[...new Set(programs.map(({ run }) => basename(run)))].join(', ')}.` : '');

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

// `programs`: those of the repository, each at the path that the setting writes, and the devices of the card for those that draw. `pictures`:
// the folder of the checkout that is /pictures there, which the try of the box does without.
function secondBox(bwrap, copy, programs, pictures) {
  const unique = (values) => [...new Set(values)];
  const path = [dirname(process.execPath), ...unique(programs.map(({ run }) => dirname(run))), '/usr/local/bin', '/usr/bin', '/bin'];
  // A folder that holds another comes after it: bwrap cannot mount on a link with an absolute target that an earlier mount has brought.
  const depth = (folder) => folder.split('/').filter(Boolean).length;
  const folders = unique(programs.map(({ folder }) => folder)).sort((a, b) => depth(b) - depth(a));
  return box(bwrap, ...same('--ro-bind-try', '/etc/alternatives'), ...nodeMount(), ...same('--ro-bind', ...folders),
    ...same('--dev-bind', ...unique(programs.flatMap(({ devices }) => devices))), '--bind', copy, '/review', '--chdir', '/review',
    ...(pictures ? ['--bind', pictures, '/pictures'] : []), ...env({ HOME: '/tmp', PATH: path.join(':'), LANG: 'C.UTF-8' }), '/bin/bash');
}

const TRY_LIMIT = 10_000; // for one start of the box, in ms
// Of each `run` given to it, prints what is wrong with it in the box, ended by a NUL: nothing when all is well. It starts none.
const EACH = 'for file; do if [ -f "$file" ] && [ -x "$file" ]; then [ "$(command -v -- "${file##*/}")" -ef "$file" ] || '
  + 'printf "hidden %s\\0" "$file"; else printf "lost %s\\0" "$file"; fi; done';
// A text of bwrap, or of its box, on one line of a reason.
const onLine = (text) => shown(oneLine(stripVTControlCharacters(text ?? '').replace(/[\u2028\u2029]/g, ' '))).slice(0, 500);

// Starts the second box once, with these programs, as `programOf` gives them, on an empty copy, and asks it for each `run`: a refusal
// when the box does not start with them, or does not have one of them.
export function tryPrograms(programs) {
  const bwrap = needed('bwrap');
  const copy = mkdtempSync('/tmp/jorch-');
  const start = (list) => {
    const [command, ...args] = secondBox(bwrap, copy, list);
    return spawnSync(command, [...args, '-c', EACH, '-', ...list.map(({ run }) => run)],
      { cwd: '/', env: {}, encoding: 'utf8', timeout: TRY_LIMIT, killSignal: 'SIGKILL' });
  };
  const failed = ({ error, signal, status, stderr }) => {
    const late = error?.code === 'ETIMEDOUT' && `it was not over after ${TRY_LIMIT / 1000} seconds`;
    return [late, onLine(stderr)].filter(Boolean).join(': ') || error?.message || `it ended with ${signal ?? status}`;
  };
  const wrong = (why) => refuse('bad-config', `opencode.programs of config.json: ${why}`);
  const named = (list) => list.map(({ name, run }) => `${name} (${run})`).join(', ');
  try {
    const tried = start(programs);
    if (tried.status !== 0) {
      const without = start([]);
      if (without.status !== 0) refuse('no-opencode', `bwrap cannot start a box on this machine: ${failed(without)}`);
      wrong(`the box does not start with ${named(programs)}: ${failed(tried)}`);
    }
    if (!tried.stdout) return;
    const said = tried.stdout.split('\0');
    const of = (what) => programs.filter(({ run }) => said.some((one) => one.endsWith(`${what} ${run}`)));
    const [lost, hidden] = [of('lost'), of('hidden')];
    const whys = [
      lost.length && `the box does not find, or may not run, ${named(lost)}, though this machine has it: a link on its way leads out of \
what the box has, or the folder of another program hides it`,
      hidden.length && `in the box, the name of the file of ${named(hidden)} starts something else: Node, the folder of another program or \
the shell has that name first`,
    ];
    wrong(whys.filter(Boolean).join('; ') || `the try of the box with ${named(programs)} prints this: ${onLine(tried.stdout)}`);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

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

// Gives `fn` what asks OpenCode and what opens its interface, once it is seen to start in its box, with no more rights than its two tools.
// `ask({ run, path, pictures }, model, title, prompt, id, answered, limit)` gives its answer, `run`, `path` and `pictures` being those of
// `atCommit`; `id` names the conversation, which `open({ path, pictures }, id)` then shows in the terminal until the human quits, and
// `answered` is called once something has come out of OpenCode. `limit`: how long it may take, in ms, 30 minutes by default. When either returns, nothing works in the copy
// any more. `say(...args)` runs `opencode <args>` in the first box, in a minute at most, and gives what `execute` gives.
// `programs`: what the second box has beside the system and Node, as `programOf` gives it.
export async function withOpencode(fn, programs = []) {
  const [bwrap, found] = ['bwrap', 'opencode'].map(needed);
  const folder = mkdtempSync('/tmp/jorch-'); // short: the path of a socket holds 107 bytes
  try {
    const shell = readFileSync(new URL('./opencode-shell.mjs', import.meta.url), 'utf8');
    writeFileSync(join(folder, 'sh'), `#!${process.execPath}\n${shell}`, { mode: 0o700 });
    writeFileSync(join(folder, 'look.mjs'), readFileSync(new URL('./opencode-look.mjs', import.meta.url)));
    const first = firstBox(bwrap, realpathSync(found), folder);
    const say = (...args) => execute([...first, ...args], '/', {}, 60_000, () => {});

    const { code, signal, stdout, stderr } = await say('--version');
    if (code !== 0) refuse('no-opencode', `opencode does not start in its box (${signal ?? code ?? 'no start'}): ${lastOf(stderr)}`);
    const [version] = /\d+\.\d+\.\d+\S*/.exec(stdout) ?? ['unknown'];
    if (version !== TESTED) console.error(`warning: opencode ${version} is not the version tested, ${TESTED}`);
    const agents = await say('debug', 'agents', '--standalone');
    const free = agents.code === 0 ? tooFree(agents.stdout) : [`its agents cannot be read: ${lastOf(agents.stderr)}`];
    const more = 'would have more than the shell and jorch_look, so nothing is sent';
    if (free.length) refuse('opencode-rights', `opencode ${version} ${more}: ${free.join(', ')}`);

    // Plays the commands of the two tools of OpenCode in the copy `path` as long as `act` lasts.
    const served = async ({ path, pictures }, act) => {
      const live = new Set();
      const [command, ...args] = secondBox(bwrap, path, programs, pictures);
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
    const ask = (checkout, model, title, prompt, id, answered, limit = LIMIT) => served(checkout, async () => {
      const { run } = checkout;
      const asked = ['run', '--standalone', '--agent', 'build', ...(id ? ['-s', id] : []), '--archived', '-m', model, '--title', title, prompt];
      const done = await run([...first, ...asked], limit);
      if (done.stdout.trim()) answered?.(); // a run that fails after that has answered too
      return answerOf(done, limit);
    });
    const open = (checkout, id) => served(checkout, () => new Promise((resolve, reject) => {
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
