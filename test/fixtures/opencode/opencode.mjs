// A false `opencode`, for the tests, which plays the lines of its brief: in the false box, or in a true one. The test copies it as `opencode`
// in a folder of PATH and writes its case in the first line of code.
//   $ <command>       runs it by the shell of the setting; `bash$`, `sh$`... by this one, as a version that ignores the setting would
//   leave$ <command>  the same, and kills that shell once it has written something
//   left$ <command>   the same, and goes on without waiting for its end
//   stall <command>   asks for it on the socket, and reads nothing of what comes back
//   raw <text>        writes this line on the socket
//   long <count>      asks for a command of so many characters; endless <count> writes them without an end of line
//   see <path>        calls the tool `look` of the setting, and tells the picture that comes, its kind, size and sha256, or the error;
//                     `see` alone gives no path
//   folder            says what its working folder holds; look tells, as JSON, what it sees of the machine
//   say <text>, fail <code> <text>, die, noise <JSON string>, which it writes on its error stream
//   used <text>       what it exports of the conversation from now on; without it, the export fails
// `models` lists those of its case.
// Called for its interface, it says so, then plays each `$ <command>` and `see <path>` that is typed until `quit`, or ends at once with the code of its case.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';

const CASE = {}; // { version, agents, broken, quit, models }: what it answers in the place of the usual
const started = {}; // the MCP server of the setting, once it is called

const { shell, mcp, permission } = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const [verb] = process.argv.slice(2);
const rules = Object.entries(permission).map(([action, effect]) => ({ action: action === 'bash' ? 'shell' : action, resource: '*', effect }));
const usual = ['build', 'plan'].map((id) => ({ id, permissions: [{ action: '*', resource: '*', effect: 'allow' }, ...rules] }));
if (verb === '--version') console.log(CASE.version ?? 'opencode v2.5.1');
else if (verb === 'debug' && CASE.broken) {
  console.error(CASE.broken);
  process.exitCode = 1;
} else if (verb === 'models') {
  if (CASE.models?.fail) process.exit((console.error(CASE.models.fail), 1));
  console.log(CASE.models ?? 'acme/small\nacme/big\nother/x');
} else if (verb === 'session') {
  try {
    const text = readFileSync(exportOf(process.argv.at(-1)), 'utf8');
    if (text.startsWith('FAIL ')) process.exitCode = 1; // an export that fails after it has written
    process.stdout.write(text.replace(/^FAIL /, ''));
  } catch {
    process.exitCode = 1;
  }
} else if (verb === 'debug') console.log(typeof CASE.agents === 'string' ? CASE.agents : JSON.stringify(CASE.agents ?? usual));
else if (verb === '--standalone') await talk(process.argv.at(-1));
else await play(process.argv.at(-1).split('\n'));

// Where the false box puts a path; the path itself in a true one.
function placed(path) {
  if (!process.env.FALSE_MOUNTS) return path;
  const [from, to] = JSON.parse(process.env.FALSE_MOUNTS).find(([, at]) => path === at || path.startsWith(`${at}/`));
  return from + path.slice(to.length);
}

function exportOf(id) {
  return placed(join(process.env.XDG_DATA_HOME, 'opencode', `${id}.json`));
}

// The shell and the tool of jorch name the place of the socket in the box: a copy names the one that the false box has.
function program(path) {
  const file = placed(path);
  const text = readFileSync(file, 'latin1');
  if (!process.env.FALSE_MOUNTS || !text.includes("'/run/jorch/sock'")) return file;
  const copy = join(mkdtempSync(join(process.cwd(), 'shell-')), basename(path));
  writeFileSync(copy, text.replace("'/run/jorch/sock'", JSON.stringify(placed('/run/jorch/sock'))), { mode: 0o700, encoding: 'latin1' });
  return copy;
}

async function played(path, command, how) {
  const child = spawn(program(path), ['-c', command], { stdio: ['ignore', 'pipe', 'pipe'] });
  const [out, errors] = [[], []];
  child.stdout.on('data', (part) => (out.push(`${part}`), how === 'leave$' && child.kill('SIGKILL')));
  child.stderr.on('data', (part) => errors.push(`${part}`));
  if (how === 'left$') return once(child.stdout, 'data').then(() => out.join('').trim());
  const [code] = await once(child, 'close');
  return `${out.join('')}${errors.length ? `2>${errors.join('')}` : ''}[${code}]`; // apart: they come by two pipes, in no sure order
}

// The MCP server `jorch` of the setting is started once, as OpenCode does, and kept until the end.
async function seen(path) {
  if (!started.server) {
    const [node, file] = mcp.jorch.command;
    const child = spawn(node, [program(file)], { stdio: ['pipe', 'pipe', 'inherit'] });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const asked = async (method, params) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`);
      return JSON.parse((await lines.next()).value).result;
    };
    started.server = { asked, ready: asked('initialize', { protocolVersion: '2025-06-18' }) };
  }
  await started.server.ready;
  const { isError, content: [one] } = await started.server.asked('tools/call', { name: 'look', arguments: path === '' ? {} : { path } });
  if (isError) return `error: ${one.text}`;
  const bytes = Buffer.from(one.data, 'base64');
  return `${one.type} ${one.mimeType} ${bytes.length} ${createHash('sha256').update(bytes).digest('hex')}`;
}

// What jorch answers to a text on its socket.
async function sent(what) {
  const socket = connect(placed('/run/jorch/sock'), () => socket.write(what));
  let text = '';
  socket.setEncoding('utf8').on('data', (part) => (text += part));
  await once(socket, 'close');
  return text.trim().split('\n').map((line) => JSON.parse(line)).map(([to, one]) => (to ? Buffer.from(one, 'base64') : `[${one}]`)).join('');
}

function look() {
  const { HOME, OPENCODE_CONFIG_CONTENT, ...env } = process.env;
  const [folders, init] = [['/', '/etc', HOME, '/tmp', '/review'].map((path) => readdirSync(path).sort()), readFileSync('/proc/1/environ', 'utf8')];
  return { folders, env: Object.keys(env).sort(), init, processes: readdirSync('/proc').filter((name) => /^\d+$/.test(name)).length };
}

async function talk(id) {
  console.log(`interface of ${id}, in a folder of ${readdirSync('.').length} entries, on a ${process.env.TERM}`);
  if (CASE.quit !== undefined) process.exit(CASE.quit);
  for await (const line of createInterface({ input: process.stdin })) {
    if (line === 'quit') break;
    if (line.startsWith('$ ')) console.log(await played(shell, line.slice(2)));
    if (line.startsWith('see ')) console.log(await seen(line.slice(4)));
  }
  process.exit();
}

async function play(lines) {
  console.error('\u001b[2mworking\u001b[0m');
  const folder = readdirSync('.').length; // before a copy of the shell is there
  for (const line of lines) {
    const [, word, rest] = /^(\S+) ?([^]*)$/.exec(line) ?? [];
    if (word === 'see') console.log(await seen(rest));
    if (word === 'folder') console.log(`folder: ${folder} entries`);
    if (word === 'look') console.log(JSON.stringify(look()));
    if (['$', 'leave$', 'left$'].includes(word)) console.log(await played(shell, rest, word));
    else if (/^\w+\$$/.test(word)) console.log(await played(realpathSync(`/usr/bin/${word.slice(0, -1)}`), rest));
    if (word === 'stall') connect(placed('/run/jorch/sock'), function ask() { this.pause().write(`${JSON.stringify({ args: ['-c', rest] })}\n`); });
    if (word === 'raw') console.log(await sent(`${rest}\n`));
    if (word === 'long') console.log(await sent(`${JSON.stringify({ args: ['-c', 'x'.repeat(Number(rest))] })}\n`));
    if (word === 'endless') console.log(await sent('x'.repeat(Number(rest))));
    if (word === 'say') console.log(rest);
    if (word === 'used') writeFileSync(exportOf(process.argv[process.argv.indexOf('-s') + 1]), rest);
    if (word === 'noise') process.stderr.write(JSON.parse(rest));
    if (word === 'fail') {
      console.error(rest.slice(rest.indexOf(' ') + 1));
      process.exit(Number(rest.split(' ')[0]));
    }
    if (word === 'die') process.kill(process.pid, 'SIGKILL');
  }
  process.stdout.write('', () => process.exit()); // once all is written, whatever it has left at work
}
