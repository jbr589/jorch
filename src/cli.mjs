#!/usr/bin/env node
// One verb, one file under commands/, found by name. A command exports `run(words, options)`, which returns the text to print, and
// what the command line must be: `usage`, `options` as parseArgs wants them, and `valid(words, options)`, by default one word.
import { existsSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Refusal, UsageError } from './config.mjs';

const folder = new URL('./commands/', import.meta.url);
const [verb = '', ...args] = process.argv.slice(2);

try {
  const file = new URL(`${verb}.mjs`, folder);
  if (!/^[a-z]+$/.test(verb) || !existsSync(file)) {
    const verbs = readdirSync(folder).map((name) => name.replace(/\.mjs$/, ''));
    throw new UsageError(`jorch <${verbs.join('|')}>`);
  }
  const { run, usage, options = {}, valid = (words) => words.length === 1 } = await import(file);
  const { positionals, values } = parseArgs({ args, options, allowPositionals: true });
  if (!valid(positionals, values)) throw new UsageError(usage);
  const text = await run(positionals, values);
  if (text !== undefined) console.log(text);
} catch (error) {
  // parseArgs reports a wrong option with these codes.
  const usage = error instanceof UsageError || String(error?.code).startsWith('ERR_PARSE_ARGS_');
  const refused = error instanceof Refusal;
  // One line, whatever the reason quotes: callers read it by line.
  if (refused) console.error(`refused: ${error.code}: ${error.message.replace(/\s+/g, ' ')}`);
  else console.error(usage ? `usage: ${error.message}` : error);
  process.exitCode = refused ? 3 : usage ? 2 : 1;
}
