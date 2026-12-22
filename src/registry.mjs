// The registry: one SQLite file, written only through `write`. State tables hold what is true now; `event` holds how it came
// to be, in the same transaction, and nobody reads it to decide.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Refusal, VERSION, refuse, stateDir } from './config.mjs';

// One entry per schema version, applied in order. A released entry is never edited: the next version is a new entry.
// Reservation: `holder` is a process as written by hold.mjs, `deadline` a time in milliseconds. `*_at` and `at` likewise.
const SCHEMAS = [
  `
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL) STRICT;
CREATE TABLE plan (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL REFERENCES repo, name TEXT NOT NULL, path TEXT NOT NULL,
  revision TEXT, -- the authorized one; kept as history without a go
  state TEXT NOT NULL DEFAULT 'no go' CHECK (state IN ('no go', 'queued', 'running', 'done', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 5, -- starts used since the go, and allowed by it
  UNIQUE (repo, name)
) STRICT;
CREATE TABLE session (
  address TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL REFERENCES repo,
  type TEXT NOT NULL CHECK (type IN ('framing', 'run', 'talk', 'orchestrator')),
  state TEXT NOT NULL DEFAULT 'launched' CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')),
  attempt INTEGER NOT NULL DEFAULT 0, holder TEXT, deadline INTEGER,
  process TEXT, -- of the harness, recorded by the claim of its window
  harness_id TEXT, permission_mode TEXT, interactive INTEGER NOT NULL DEFAULT 0 CHECK (interactive IN (0, 1)),
  turn INTEGER CHECK (turn IN (0, 1)), background TEXT -- NULL: the harness has not said, so unknown
) STRICT;
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
CREATE UNIQUE INDEX one_active_lease ON lease (state) WHERE state = 'active';
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
) STRICT;
CREATE TABLE gate (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, type TEXT NOT NULL
    CHECK (type IN ('go', 'arbitration', 'green-light', 'acceptance', 'publication', 'closure')),
  plan INTEGER NOT NULL REFERENCES plan, revision TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'decided', 'lapsed')),
  answer TEXT, decision TEXT, -- the label chosen, and the act it allows: NULL when it allows none
  executed INTEGER NOT NULL DEFAULT 0 CHECK (executed IN (0, 1)), tool_use TEXT, note TEXT, decided_at INTEGER
) STRICT;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, plan) WHERE state = 'asked';
CREATE TABLE integration (
  id INTEGER PRIMARY KEY, run INTEGER NOT NULL REFERENCES run, state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT
) STRICT;
CREATE UNIQUE INDEX one_open_integration ON integration (run) WHERE state IN ('requested', 'prepared');
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), UNIQUE (session, version)
) STRICT;
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
) STRICT;
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
-- Whoever closes a session ends what lives with it: no caller can forget one of them.
CREATE TRIGGER session_closed AFTER UPDATE OF state ON session WHEN NEW.state = 'closed' BEGIN
  UPDATE run SET live = 0 WHERE session = NEW.address;
  UPDATE lease SET state = 'closed' WHERE session = NEW.address;
  UPDATE gate SET state = 'lapsed' WHERE session = NEW.address AND state = 'asked';
  UPDATE session SET holder = NULL, deadline = NULL WHERE address = NEW.address;
END;
`,
];

// Who acts: a session, with the attempt number its harness was given; else the human. TOOL is for what a rule decides alone.
export const TOOL = { name: 'T' };
export const caller = (env = process.env) =>
  env.JORCH_SESSION ? { session: env.JORCH_SESSION, attempt: Number(env.JORCH_ATTEMPT) } : { name: 'H' };

// Only the human does these. A session may execute one of them when a decided gate says so.
const HUMAN_ACTS = ['start', 'withdraw', 'abandon'];

// `timeout`: how long to wait for another process that writes, in milliseconds.
export function openRegistry({ dir = stateDir(), readOnly = false, timeout = 5000 } = {}) {
  const file = join(dir, 'registry.db');
  if (readOnly && !existsSync(file)) refuse('no-registry', `there is no registry in ${dir}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).mode & 0o077) refuse('open-folder', `others can enter ${dir}: chmod 700 it`);
  closeSync(openSync(file, 'a', 0o600));
  const db = new DatabaseSync(file, { timeout });
  const all = (sql, ...values) => db.prepare(sql).all(...values);
  const get = (sql, ...values) => db.prepare(sql).get(...values);
  const run = (sql, ...values) => db.prepare(sql).run(...values);

  // BEGIN stays outside the try: a transaction opened inside another one fails without ending the outer one.
  function transaction(begin, fn) {
    db.exec(begin);
    try {
      const result = fn();
      if (typeof result?.then === 'function') throw new Error('a transaction cannot wait: its function must not be async');
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  function schema() {
    if (!get("SELECT 1 FROM sqlite_schema WHERE name = 'meta'")) return { version: 0, live: false };
    const { schema: version, tool } = get('SELECT schema, tool FROM meta');
    if (version > SCHEMAS.length) refuse('newer-registry', `written by jorch ${tool}, newer than ${VERSION}`);
    const live = all('SELECT id, version FROM run WHERE live = 1');
    const late = live.find((row) => row.version.localeCompare(VERSION, 'en', { numeric: true }) > 0); // a newer one
    if (late) refuse('newer-run', `run ${late.id} was started by jorch ${late.version}, newer than ${VERSION}`);
    return { version, live: live.length > 0 };
  }

  function upgrade() {
    const { version, live } = schema();
    if (version === SCHEMAS.length) return; // another process has just done it
    if (live) refuse('live-run', 'the registry must be upgraded, and that waits for the end of the live run');
    for (const step of SCHEMAS.slice(version)) db.exec(step);
    if (version === 0) run('INSERT INTO meta VALUES (?, 0, ?)', randomBytes(4).toString('hex'), VERSION);
    run('UPDATE meta SET schema = ?, tool = ?', SCHEMAS.length, VERSION);
  }

  // The rights of a session, and what its act says by itself: its harness has started. The claim comes before the harness.
  function checkSession({ session, attempt }, act) {
    const row = get('SELECT state, attempt FROM session WHERE address = ?', session);
    if (row?.attempt !== attempt) refuse('old-attempt', `${session} no longer acts under attempt ${attempt}`);
    if (row.state === 'closed') refuse('session-closed', `${session} is closed`);
    if (act === 'claim') return;
    const started = "holder = NULL, deadline = NULL, state = iif(state = 'launched', 'active', state)";
    run(`UPDATE session SET ${started} WHERE address = ?`, session);
  }

  function checkHuman(actor, act, gate) {
    if (!HUMAN_ACTS.includes(act) || !(actor.session || process.env.JORCH_SESSION)) return;
    const allowed = get("SELECT 1 FROM gate WHERE id = ? AND state = 'decided' AND decision = ? AND executed = 0", gate, act);
    if (!allowed) refuse('human-only', `${act} is an act of the human, or of a gate they decided`);
  }

  // `fn(tx, event)` reads and writes through `tx`, and may fill `event.object` and `event.detail`. A refusal thrown by it, like
  // any error, leaves nothing. `gate`: the decided gate that this act executes.
  function write(actor, act, fn, { gate = null } = {}) {
    db.exec('PRAGMA query_only = OFF');
    try {
      return transaction('BEGIN IMMEDIATE', () => {
        schema();
        checkHuman(actor, act, gate);
        if (actor.session) checkSession(actor, act);
        const event = { object: null, detail: null };
        const result = fn({ get, all, run }, event);
        const [who, detail] = [actor.session ?? actor.name, event.detail && JSON.stringify(event.detail)];
        const sql = 'INSERT INTO event (at, actor, attempt, act, object, detail) VALUES (?, ?, ?, ?, ?, ?)';
        run(sql, Date.now(), who, actor.attempt ?? null, act, event.object, detail);
        return result;
      });
    } catch (error) {
      if (error.errcode !== 2067 && error.errcode !== 1555) throw error;
      throw new Refusal('taken', `another one already holds this ${error.message.split(': ')[1]}`);
    } finally {
      db.exec('PRAGMA query_only = ON');
    }
  }

  // Every row of every table, as of one moment, in the order of their creation.
  function dump() {
    return transaction('BEGIN', () => {
      const tables = all("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name");
      return tables.flatMap(({ name }) => all(`SELECT * FROM "${name}" ORDER BY rowid`).map((row) => ({ table: name, ...row })));
    });
  }

  if (schema().version < SCHEMAS.length && !readOnly) transaction('BEGIN IMMEDIATE', upgrade);
  // From here on, a write outside `write` fails.
  db.exec('PRAGMA query_only = ON');
  return { id: get('SELECT id FROM meta')?.id, dir, get, all, write, dump, close: () => db.close() };
}

// `S1`, `S2`... never reused: a session is never deleted. `S0` is not a row, it names the holder of the lease.
export const newAddress = (tx) => `S${tx.get('SELECT count(*) + 1 AS n FROM session').n}`;

// `recipient`: an address, or `S0` for the orchestrator, whoever it is. `next`: what its reader has to do.
export function notify(tx, recipient, kind, object, what, next, attempt = null) {
  const sql = 'INSERT INTO notice (recipient, kind, object, text, attempt) VALUES (?, ?, ?, ?, ?)';
  tx.run(sql, recipient, kind, object, `${what}\nNext: ${next}`, attempt);
}

// For the acts of the orchestrator, which the human may do too. `write` refuses the human where they may not.
export function checkOrchestrator(tx, { session, attempt }) {
  const holder = `SELECT 1 FROM lease JOIN session ON address = session
    WHERE lease.state = 'active' AND address = ? AND attempt = ?`;
  if (session && !tx.get(holder, session, attempt)) refuse('not-orchestrator', `${session} does not hold the lease`);
}

// The live run of the session that acts: its row, with the name and the `file` of its plan, its repository, trunk and worktree.
export function ownRun(tx, { session }) {
  if (!session) refuse('no-session', 'only the session of a run does this');
  const sql = `SELECT run.*, name, plan.path AS file, repo, trunk FROM run JOIN plan ON plan.id = plan
    JOIN repo ON repo.path = repo WHERE session = ? AND live = 1`;
  const run = tx.get(sql, session) ?? refuse('no-run', `${session} has no live run`);
  return { ...run, worktree: tx.get('SELECT * FROM worktree WHERE session = ?', session) };
}
