// A false login of OpenCode, and the false answer of OpenAI, for the tests of the OpenAI quota. No true one is read nor called.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TOKEN = 'SECRET-login';
export const ACCOUNT = 'acct-SECRET-4567';
export const PRELOAD = `--import=${new URL('../fixtures/openai/fetch.mjs', import.meta.url).href}`;

export const value = (more = {}) => ({ type: 'oauth', access: TOKEN, refresh: 'ref-SECRET', metadata: { accountID: ACCOUNT }, ...more });

// The database of OpenCode in the data folder `home`, with these rows: { value, integration, updated }.
export function database(home, rows = [{ value: value() }]) {
  mkdirSync(join(home, 'opencode'), { recursive: true });
  const db = new DatabaseSync(join(home, 'opencode', 'opencode.db'));
  try {
    db.exec('DROP TABLE IF EXISTS credential; CREATE TABLE credential (integration_id TEXT, value TEXT, time_updated INTEGER)');
    const insert = db.prepare('INSERT INTO credential VALUES (?, ?, ?)');
    for (const [at, row] of rows.entries()) {
      const text = typeof row.value === 'string' || row.value === null ? row.value : JSON.stringify(row.value);
      insert.run(row.integration ?? 'openai', text, row.updated ?? at);
    }
  } finally {
    db.close();
  }
}

// The body of an answer: each window [used, reset in milliseconds, length in seconds].
export const body = (primary, secondary) => {
  const window = (one) => one && { used_percent: one[0], reset_at: one[1] / 1000, limit_window_seconds: one[2] };
  return JSON.stringify({ rate_limit: { primary_window: window(primary), secondary_window: window(secondary) } });
};

// The environment of a command of jorch that gets `answer` from the address, what it has asked and the logins that it has looked for.
export function falseOpenai(root, answer) {
  const [file, log, logins] = ['openai.json', 'openai.log', 'openai.logins'].map((name) => join(root, name));
  const set = (more) => writeFileSync(file, JSON.stringify({ log, logins, ...more }));
  set(answer);
  return {
    set,
    env: { NODE_OPTIONS: PRELOAD, FALSE_OPENAI: file },
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []),
    logins: () => (existsSync(logins) ? readFileSync(logins, 'utf8').trim().split('\n') : []),
  };
}
