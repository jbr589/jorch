// A false `fetch` for the processes of a test, given by `NODE_OPTIONS=--import`: no address is called. FALSE_OPENAI names a file
// { log, logins, status, body, hang }: each call adds a line to `log`, with what it was given and the pid of the process. Each look for
// the database of the login of OpenCode adds its path to `logins`: jorch looks for it before it opens it.
import fs, { appendFileSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const stat = fs.statSync;
fs.statSync = (path, ...more) => {
  if (String(path).endsWith('opencode.db')) appendFileSync(JSON.parse(readFileSync(process.env.FALSE_OPENAI, 'utf8')).logins, `${path}\n`);
  return stat(path, ...more);
};
syncBuiltinESMExports();

globalThis.fetch = async (address, { headers, redirect } = {}) => {
  const { log, status = 200, body = '', hang } = JSON.parse(readFileSync(process.env.FALSE_OPENAI, 'utf8'));
  appendFileSync(log, `${JSON.stringify({ address, headers, redirect, pid: process.pid, args: process.argv.slice(1) })}\n`);
  if (hang) {
    // As a name of host that is being looked up: no signal ends it but the one that kills.
    process.on('SIGTERM', () => {});
    setTimeout(() => {}, 60_000);
    await new Promise(() => {});
  }
  return { status, text: async () => body };
};
