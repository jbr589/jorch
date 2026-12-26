// As if the temporary folder were mounted `noexec`: the wrapper of the scan is written without the right to run it. A test calls it in its
// own process, or preloads this file in a jorch command with `NOEXEC` set.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// Returns what puts things back.
export function noScripts() {
  const write = fs.writeFileSync;
  const put = (next) => {
    fs.writeFileSync = next;
    syncBuiltinESMExports();
  };
  put((file, text, options) => write(file, text, /jorch-scan-[^/]+\/git$/.test(file) ? { mode: 0o600 } : options));
  return () => put(write);
}

// The environment that preloads it.
export const NOEXEC = { NODE_OPTIONS: `--import=${import.meta.url}`, NOEXEC: '1' };
if (process.env.NOEXEC) noScripts();
