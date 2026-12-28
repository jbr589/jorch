#!/usr/bin/env node
// One verb, one file under commands/, found by name. A command exports `run(words, options)`, which returns the text to print, or
// `{ text, show }` with the session whose window the human is then taken to, and what the command line must be: `usage`, `options`
// as parseArgs wants them, and `valid(words, options)`, by default one word.
import { existsSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Refusal, UsageError, loadAdapters, refuse, restartCommand, resumeCommand, stateDir, tryOr } from './config.mjs';
import { screened } from './secrets.mjs';

const folder = new URL('./commands/', import.meta.url);
const [verb = '', ...args] = process.argv.slice(2);
// What is due waits for another command. `eta` and `usage`, run by a hook, hand over no notice: nobody would read them there.
// `version` opens no registry at all: it has to answer when none can be opened. `update` opens it in its own way: any other opening
// upgrades it, and a refused update would leave a new registry to the former code. `lessons`, `leftovers` and `read` only read. A
// refusal of one of these is not recorded.
const APART = ['hook', 'export', 'wait', 'version', 'update', 'eta', 'usage', 'lessons', 'leftovers', 'read'];

// What a conversation that jorch has not started may run, by verb, with the condition of those that are only open in part: the
// human reads, records an idea and brings the orchestrator back. `delegate` refuses there by itself what sends or forgets. Any
// other command, one added later included, is refused. `hook` and `version` are not looked at.
const OUTSIDE = {
  status: true, read: true, show: true, export: true, eta: true, cost: true, lessons: true, leftovers: true, delegate: true,
  gate: ([act]) => act === 'list',
  repo: ([act]) => act === 'list',
  request: (words, { list }) => list,
  brief: (words, { check }) => check,
  idea: (words, { drop }) => !drop,
  resume: ([address]) => address === undefined || address === 'S0',
};

const registryIsThere = () => existsSync(`${stateDir()}/registry.db`);

// Without JORCH_SESSION the caller would be taken for the human: T looks at the conversation that the harness names. One of a
// session that was resumed by hand shows no rights, and one that jorch has not started is open to `OUTSIDE` alone.
async function checkConversation(words, values) {
  if (process.env.JORCH_SESSION) return;
  const id = (await loadAdapters()).callerConversation();
  if (!id) return;
  const sql = 'SELECT session.* FROM transcript JOIN session ON address = session WHERE transcript.harness_id = ?';
  const registry = registryIsThere() && (await import('./registry.mjs')).openRegistry({ readOnly: true });
  const found = registry && registry.get(sql, id);
  if (!found) {
    const open = OUTSIDE[verb];
    if (open === true || open?.(words, values)) return;
    const way = verb === 'resume' ? '. From here, jorch resume without an address brings the orchestrator back' : '';
    refuse('human-only', `CLAUDE_CODE_SESSION_ID names a conversation of Claude Code that jorch has not started: the human types this in a terminal, outside Claude Code${way}`);
  }
  const { address, type, state } = found;
  // A new start would close whoever holds the job now, and a relieved session never comes back. A registry not upgraded yet
  // knows no run that was handed over.
  const { heirOf } = await import('./lifecycle.mjs');
  const heir = tryOr(() => heirOf(registry, address), address);
  if (![address, 'nobody'].includes(heir)) refuse('resumed-by-hand', `${address} does not hold the job: look at ${heir}, and leave this one`);
  const main = heir === address ? resumeCommand : restartCommand;
  const act = type === 'orchestrator' ? main(found) : `jorch ${state === 'closed' ? 'reopen' : 'resume'} ${address}`;
  refuse('resumed-by-hand', `this conversation is one of ${address}: leave it, and run from a terminal: ${act}`);
}

let opens;
try {
  const file = new URL(`${verb}.mjs`, folder);
  if (!/^[a-z]+$/.test(verb) || !existsSync(file)) {
    const verbs = readdirSync(folder).map((name) => name.replace(/\.mjs$/, ''));
    throw new UsageError(`jorch <${verbs.join('|')}>`);
  }
  const { run, usage, options = {}, valid = (words) => words.length === 1 } = await import(file);
  const { positionals, values } = parseArgs({ args, options, allowPositionals: true });
  if (!valid(positionals, values)) throw new UsageError(usage);
  // What an argument says may be recorded (a reason, a need, a title, words): each one is read, before any command sees it.
  for (const word of positionals) screened(word, 'an argument');
  for (const [name, value] of Object.entries(values)) screened(value, `--${name}`);
  if (!['hook', 'version'].includes(verb)) await checkConversation(positionals, values);
  if (!APART.includes(verb)) (await import('./pending.mjs')).prove();
  const done = await run(positionals, values);
  opens = done?.show;
  const text = opens ? done.text : done;
  if (text !== undefined) console.log(text);
} catch (error) {
  // parseArgs reports a wrong option with these codes.
  const usage = error instanceof UsageError || String(error?.code).startsWith('ERR_PARSE_ARGS_');
  const refused = error instanceof Refusal;
  // One line, whatever the reason quotes: callers read it by line. Its other spaces stay: a path may hold several.
  const line = refused && error.message.replace(/\s*[\r\n]+\s*/g, ' ');
  if (refused) console.error(`refused: ${error.code}: ${line}`);
  else console.error(usage ? `usage: ${error.message}` : error);
  process.exitCode = refused ? 3 : usage ? 2 : 1;
  // Not for `jorch push --due`, which jorch starts by itself and tries again every 10 minutes: it would bury all the others.
  if (refused && !APART.includes(verb) && !(verb === 'push' && args.includes('--due'))) {
    // Whatever fails there, the refusal stays as it was said.
    await import('./lessons.mjs').then(({ recordRefusal }) => recordRefusal(verb, error.code, line)).catch(() => {});
  }
}
// Whatever the command, done or refused, what is due is looked at, and its session is told. Nothing here undoes what it did. Before
// the first start nothing is, and no registry is made to look.
if ([undefined, 3].includes(process.exitCode) && !APART.includes(verb) && registryIsThere()) {
  await (await import('./pending.mjs')).handOver();
}
// The window comes last, since attaching lasts until the human leaves it, and only takes a terminal of theirs: no session has one.
if (opens && !process.env.JORCH_SESSION && process.stdin.isTTY && process.stdout.isTTY) {
  try {
    (await import('./lifecycle.mjs')).show([opens]);
  } catch {
    console.error(`warning: tmux has failed to show the window of ${opens}: jorch show ${opens}`);
  }
}
