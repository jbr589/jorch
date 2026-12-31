#!/usr/bin/env node
// `jorch-mutate <list> [--jobs <n>] [--where <folder>] [--timeout <seconds>]`: plays the mutations of the list several at once, each
// in a copy of the working tree. It takes its turn as one heavy work, as `jorch-heavy` does; inside one, it takes no second place.
import { realpathSync, statSync } from 'node:fs';
import os, { constants } from 'node:os';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { HEAVY_DELAY, Refusal, oneLine, shellQuote, stateDir, tryOr } from './config.mjs';
import { MARK, takePlace, yieldSelf } from './heavy.mjs';
import { BadList, makeTop, mutations, readList, remove, repositoryOf, sweep, treeOf } from './mutate.mjs';
import { screened } from './secrets.mjs';

const USAGE = 'usage: jorch-mutate <list> [--jobs <n>] [--where <folder>] [--timeout <seconds>]';
const JOBS = 4;
const words = process.argv.slice(2);

// Whoever read it is gone: the mutations go on, and the copies are removed.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
const say = (text) => process.stdout.write(`${text}\n`);
const warn = (text) => process.stderr.write(`jorch-mutate: ${text}\n`);

function options() {
  const known = { jobs: { type: 'string' }, where: { type: 'string' }, timeout: { type: 'string' } };
  const { values, positionals } = parseArgs({ args: words, options: known, allowPositionals: true });
  if (positionals.length !== 1) throw new BadList('one list is needed');
  const jobs = Number(values.jobs ?? JOBS);
  if (!Number.isInteger(jobs) || jobs < 1) throw new BadList('--jobs takes a whole number, 1 at least');
  const timeout = Number(values.timeout ?? 900);
  if (!(timeout > 0 && timeout <= 2_000_000)) throw new BadList('--timeout takes a number of seconds, above 0 and up to 2000000');
  const where = values.where === undefined ? os.tmpdir() : values.where;
  if (!tryOr(() => statSync(where).isDirectory(), false)) throw new BadList(`${oneLine(where)} is not a folder`);
  // A copy has no `.git`: below a repository, git in it would act on that one, the tree of the caller maybe.
  const repository = repositoryOf(realpathSync(resolve(where)));
  if (repository !== null) {
    throw new BadList(`${oneLine(resolve(where))}, the folder of the copies, is in the git repository ${oneLine(repository)}: \
git in a copy could change it. Name a folder outside any repository with --where`);
  }
  const half = Math.max(1, Math.floor(os.availableParallelism() / 2));
  return { file: positionals[0], jobs: Math.min(jobs, half), timeout, where: resolve(where) };
}

async function main() {
  for (const word of words) screened(word, 'an argument'); // recorded as the command of a heavy work
  const { file, jobs, timeout, where } = options();
  const list = readList(file);
  const cwd = process.cwd();
  const tree = treeOf(cwd);

  let stopped;
  let halt = () => {};
  const stop = (code, why) => {
    stopped ??= { code, why };
    halt();
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => stop(128 + constants.signals[signal], `stopped by ${signal}`));
  }

  sweep([where, os.tmpdir()], warn);
  const session = /^S\d+$/.test(process.env.JORCH_SESSION) ? process.env.JORCH_SESSION : null;
  const command = ['jorch-mutate', ...words].map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word))).join(' ');
  const place = await takePlace(stateDir(), { kind: 'command', session, command, over: () => stopped !== undefined });
  let top;
  try {
    if (stopped) return stopped.code; // while it waited, or just as its turn came
    yieldSelf();
    // With a place of its own, the limit of `jorch-heavy`: past it, the next heavy work would kill this one, copies and all.
    if (place.mark[MARK]) {
      setTimeout(() => stop(124, `killed after 60 minutes: ${command}`), HEAVY_DELAY).unref();
    }
    top = await makeTop(where);
    const played = mutations({ list, tree, inside: relative(tree, cwd), top, jobs, timeout, place, say, warn });
    halt = played.halt;
    if (stopped) halt();
    const code = await played.run();
    if (stopped) warn(`${stopped.why}: the mutations without a verdict above are not played`);
    return stopped?.code ?? code;
  } finally {
    if (top) remove(top, warn); // before the place is given back
    await place?.leave();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof Refusal) {
    console.error(`refused: ${error.code}: ${error.message}`);
    process.exitCode = 3;
  } else if (error instanceof BadList || error.code?.startsWith('ERR_PARSE_ARGS')) {
    warn(oneLine(error.message));
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    warn(oneLine(error.message));
    process.exitCode = 1;
  }
}
