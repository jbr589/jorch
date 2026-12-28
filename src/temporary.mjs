// The temporary folder that each session has of its own, `jorch-<registry id>/<address>` in the one of the machine: in memory on
// many of them, it goes at the closure.
import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { cleanEnv, loadAdapters, oneLine, tryOr } from './config.mjs';

const parentOf = (registry) => join(machineTmp(registry), `jorch-${registry.id}`);

// The temporary folder of the machine, whoever asks: in a session, TMPDIR is the folder of that session. Only that very folder, of a
// session of this registry, is taken for one: anything below it, or of another registry, is as good a temporary folder as any.
export function machineTmp({ id }) {
  const own = resolve(tmpdir());
  const isSession = basename(dirname(own)) === `jorch-${id}` && /^S\d+$/.test(basename(own));
  return isSession ? dirname(dirname(own)) : own;
}

// What to add to the environment of what jorch starts and may outlive the session that asks for it.
export const outsideTmp = (registry) => ({ TMPDIR: machineTmp(registry) });

const exists = (path) => tryOr(() => lstatSync(path), null) !== null;

// Whether it is there. Throws for what is neither used nor removed: a link, a file, a folder of another user.
function isThere(path) {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found && !(found.isDirectory() && found.uid === process.getuid())) throw new Error(`${path} is not a folder of yours`);
  return Boolean(found);
}

function makeOwn(path) {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  isThere(path);
  chmodSync(path, 0o700);
}

// The folder of a session, made, or found again with what it holds. Null, with one warning, when it cannot be.
export function makeTmp(registry, address) {
  const parent = parentOf(registry);
  const folder = join(parent, address);
  const make = () => {
    makeOwn(parent);
    makeOwn(folder);
    return folder;
  };
  try {
    try {
      return make();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return make(); // the removal of the last folder may have just taken their parent
    }
  } catch (error) {
    console.error(`warning: ${address} has no temporary folder of its own: ${oneLine(error.message)}`);
    return null;
  }
}

// A command may sweep more than once, but says a same line once: it opens the registry once, and the next command says it again.
const told = new WeakMap();
function warn(registry, line) {
  const lines = told.get(registry) ?? new Set();
  told.set(registry, lines);
  if (!lines.has(line)) console.error(`warning: ${line}`);
  lines.add(line);
}

function discard(path) {
  if (!isThere(path)) return;
  const remove = () => rmSync(path, { recursive: true, force: true });
  try {
    remove();
  } catch {
    // Some package caches leave folders without their rights of writing.
    const args = [path, '-type', 'd', '!', '-perm', '-700', '-exec', 'chmod', '700', '{}', ';'];
    spawnSync('find', args, { env: cleanEnv(), stdio: 'ignore', timeout: 60_000, killSignal: 'SIGKILL' });
    remove();
  }
}

// A removal may take seconds, and a reopening makes the folder again: it is renamed aside, and only then is `closed` asked for good.
// A command killed meanwhile leaves the aside name, which the next call removes once the session is closed.
function removeOne(folder, aside, closed) {
  if (!closed()) return;
  discard(aside);
  if (!isThere(folder)) return;
  renameSync(folder, aside);
  if (closed()) return discard(aside);
  // Reopened meanwhile. When its new folder holds something already, what was renamed stays aside until the next closure.
  renameSync(aside, folder);
}

// Where the folder of a session is, and where a removal that was cut may have left it.
export const tmpPathsOf = (registry, address) => [address, `${address}.gone`].map((name) => join(parentOf(registry), name));

// Removes the folders of the closed sessions of this registry, once nothing runs there: the one of a closure, `closing`, and those
// that a killed command has left. Each path is built from the registry and an address. It never throws: a closure stands.
export async function removeTmps(registry, closing) {
  const parent = parentOf(registry);
  const isClosed = (address) => Boolean(registry.get("SELECT 1 FROM session WHERE address = ? AND state = 'closed'", address));
  try {
    if (!exists(parent)) return;
    try {
      isThere(parent);
    } catch (error) {
      // Said at a closure only: a start says it once, when it cannot make its folder.
      if (closing && isClosed(closing)) warn(registry, `the temporary folder of ${closing} is not removed: ${error.message}`);
      return;
    }
    const pathsOf = (address) => tmpPathsOf(registry, address);
    const left = registry.all("SELECT address FROM session WHERE state = 'closed'")
      .map(({ address }) => address).filter((address) => pathsOf(address).some(exists));
    const running = left.length ? (await loadAdapters()).living(registry) : [];
    for (const address of left) {
      if (running?.includes(address)) continue; // not seen gone: the next closure or start looks again
      try {
        if (!running) throw new Error('cannot see its processes gone');
        removeOne(...pathsOf(address), () => isClosed(address));
      } catch (error) {
        const there = pathsOf(address).filter(exists).join(' and ');
        if (there) warn(registry, `the temporary folder of ${address} is not removed, ${there}: ${oneLine(error.message)}`);
      }
    }
    tryOr(() => rmdirSync(parent)); // with its last folder
  } catch (error) {
    warn(registry, `the temporary folders of closed sessions are left in ${parent}: ${oneLine(error.message)}`);
  }
}
