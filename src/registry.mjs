// The registry: one SQLite file, written only through `write`. State tables hold what is true now; `event` holds how it came
// to be, in the same transaction, and nobody reads it to decide.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HOLDS_LEASE, HOOKS, Refusal, VERSION, cleanEnv, refuse, stateDir, wayBack } from './config.mjs';
import { seen, turnRuns } from './hold.mjs';
import { guard, refused } from './instruction.mjs';
import { nameFor, rootOf } from './repo.mjs';

// The time of the database, in milliseconds: the triggers give it, so that no caller can forget a time.
const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const stamp = (name, table, on, column, when = 'true') => `
CREATE TRIGGER ${name} AFTER ${on} ON ${table} WHEN NEW.${column} IS NULL AND ${when} BEGIN
  UPDATE ${table} SET ${column} = ${NOW} WHERE rowid = NEW.rowid;
END;`;

// Schema 3. `gate` takes the type `instruction`: built again, as before, but the triggers that name it are read where they are, and
// made again as they were.
function third(db) {
  const triggers = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND instr(sql, 'gate')").all();
  for (const { name } of triggers) db.exec(`DROP TRIGGER ${name}`);
  db.exec(`
CREATE TABLE gate_next (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, type TEXT NOT NULL
    CHECK (type IN ('go', 'arbitration', 'green-light', 'acceptance', 'publication', 'closure', 'instruction')),
  plan INTEGER REFERENCES plan, revision TEXT, -- null when it is not about a plan
  target TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', -- never null: two nulls are distinct in a unique index
  source TEXT NOT NULL DEFAULT 'question' CHECK (source IN ('question', 'free')), entry TEXT,
  question TEXT NOT NULL, options TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'decided', 'lapsed')), answer TEXT, decision TEXT,
  executed INTEGER NOT NULL DEFAULT 0 CHECK (executed IN (0, 1)), tool_use TEXT, note TEXT, decided_at INTEGER,
  asks INTEGER NOT NULL DEFAULT 1, asked_at INTEGER
) STRICT;
INSERT INTO gate_next SELECT * FROM gate;
DROP TABLE gate;
ALTER TABLE gate_next RENAME TO gate;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
-- From one agent to another: \`sender\` and \`addressee\` are \`S0\`, the role MAIN, or the address of a session.
CREATE TABLE request (
  id INTEGER PRIMARY KEY, sender TEXT NOT NULL, addressee TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('question', 'act')), text TEXT NOT NULL,
  repo TEXT NOT NULL REFERENCES repo, object TEXT, revision TEXT, -- the revision, when the answer holds for it alone
  seen TEXT, -- the trunk commit at which that revision was last found
  follows INTEGER REFERENCES request, deadline INTEGER NOT NULL, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'withdrawn', 'lapsed')),
  answer TEXT, reason TEXT, at INTEGER, ended_at INTEGER -- the reason of a lapse
) STRICT;
CREATE TABLE note (id INTEGER PRIMARY KEY, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER) STRICT;
CREATE TABLE note_plan (
  note INTEGER NOT NULL REFERENCES note, plan INTEGER NOT NULL REFERENCES plan, PRIMARY KEY (note, plan)
) STRICT;
ALTER TABLE session ADD noted INTEGER; -- the last note given to its attempt and conversation
-- What the human has decided for several sessions. A row is one that was confirmed.
CREATE TABLE instruction (
  id INTEGER PRIMARY KEY, words TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'repo', 'plans')),
  targets TEXT NOT NULL DEFAULT '[]', -- JSON: the path of the repository, or the numbers of the plans
  blocks TEXT NOT NULL CHECK (blocks IN ('launch', 'integration', 'push', 'all', 'none')),
  ends INTEGER, -- null: until lifted
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'lifted', 'expired')),
  gate INTEGER NOT NULL REFERENCES gate, session TEXT NOT NULL REFERENCES session, at INTEGER
) STRICT;
-- One per instruction and session: it has acknowledged it, was refused by it, or both.
CREATE TABLE acknowledgement (
  instruction INTEGER NOT NULL REFERENCES instruction, session TEXT NOT NULL REFERENCES session,
  acknowledged_at INTEGER, refused_at INTEGER, PRIMARY KEY (instruction, session)
) STRICT;
${['request', 'note', 'instruction'].map((table) => stamp(`${table}_at`, table, 'INSERT', 'at')).join('')}
`);
  for (const { sql } of triggers) db.exec(sql);
}

// Schema 6. Several repositories: each has a name, and a gate says which one it is about. And the level of who writes the work. The
// repositories already known are named here, and their first commit is noted when their folder can be read.
function sixth(db) {
  db.exec(`
ALTER TABLE repo ADD label TEXT; -- its name: \`name\` would be the one of a plan in every join
ALTER TABLE repo ADD root TEXT; -- the first commit of its trunk; null: never read
CREATE UNIQUE INDEX one_label ON repo (label);
ALTER TABLE gate ADD repo TEXT REFERENCES repo;
UPDATE gate SET repo = ifnull((SELECT repo FROM plan WHERE id = gate.plan), (SELECT repo FROM session WHERE address = gate.session));
DROP INDEX one_open_gate;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, ifnull(repo, ''), target, subject) WHERE state = 'asked';
${['gate', 'session'].map((table) => `
ALTER TABLE ${table} ADD tier TEXT; -- null, as for the effort: the one of the plan, or none was asked
ALTER TABLE ${table} ADD effort TEXT CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max'));`).join('')}
`);
  const names = [];
  for (const { path, trunk } of db.prepare('SELECT path, trunk FROM repo ORDER BY rowid').all()) {
    names.push(nameFor(path, names));
    db.prepare('UPDATE repo SET label = ?, root = ? WHERE path = ?').run(names.at(-1), rootOf(path, trunk), path);
  }
}

// One entry per schema version, applied in order. A released entry is never edited: the next version is a new entry, a script, or a
// function for what a script cannot say. `jorch update` plays it beside live runs, whose sessions go on: it must leave them able to.
// What that command does before the steps, from `prove` to what is under way, reads the tables of the former schema.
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
  // SQLite cannot change a constraint: `gate` and `integration` are built again, with the same ids. The rename fails while a
  // trigger names the table. Old rows get no time: the triggers that give them come last.
  `
DROP TRIGGER session_closed;
CREATE TABLE gate_next (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, type TEXT NOT NULL
    CHECK (type IN ('go', 'arbitration', 'green-light', 'acceptance', 'publication', 'closure')),
  plan INTEGER REFERENCES plan, revision TEXT, -- null when it is not about a plan
  target TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', -- never null: two nulls are distinct in a unique index
  source TEXT NOT NULL DEFAULT 'question' CHECK (source IN ('question', 'free')), entry TEXT,
  question TEXT NOT NULL, options TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'decided', 'lapsed')), answer TEXT, decision TEXT,
  executed INTEGER NOT NULL DEFAULT 0 CHECK (executed IN (0, 1)), tool_use TEXT, note TEXT, decided_at INTEGER,
  asks INTEGER NOT NULL DEFAULT 1, asked_at INTEGER
) STRICT;
INSERT INTO gate_next (id, session, type, plan, revision, target, question, options, state, answer, decision, executed,
    tool_use, note, decided_at)
  SELECT gate.id, session, type, plan, gate.revision, iif(type = 'go', name, session), question, options, gate.state, answer,
    decision, executed, tool_use, note, decided_at FROM gate JOIN plan ON plan.id = plan;
DROP TABLE gate;
ALTER TABLE gate_next RENAME TO gate;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
CREATE TABLE integration_next (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration_next (id, session, run, state, holder, deadline, head, expected, "merge", evidence)
  SELECT integration.id, session, run, state, holder, deadline, head, expected, "merge", evidence
  FROM integration JOIN run ON run.id = run;
DROP TABLE integration;
ALTER TABLE integration_next RENAME TO integration;
CREATE UNIQUE INDEX one_open_integration ON integration (session) WHERE state IN ('requested', 'prepared');
ALTER TABLE session ADD need TEXT;
ALTER TABLE session ADD gate INTEGER; -- the go of a need that its start has used
ALTER TABLE session ADD started_by TEXT; -- H, or an address
ALTER TABLE session ADD hooks INTEGER; -- see HOOKS
ALTER TABLE session ADD listener TEXT; -- the process of its wait
ALTER TABLE session ADD deaf_since INTEGER; -- when it was first seen idle without one
ALTER TABLE session ADD turn_at INTEGER; -- its last sign of life
ALTER TABLE session ADD dialog TEXT; -- JSON { tool, since }
ALTER TABLE session ADD closed_at INTEGER;
ALTER TABLE session ADD kept TEXT; -- what its reopening found of its worktree, which a failure leaves: all, or the branch
ALTER TABLE task ADD started_at INTEGER;
ALTER TABLE task ADD ended_at INTEGER;
ALTER TABLE report ADD at INTEGER;
ALTER TABLE notice ADD at INTEGER;
ALTER TABLE notice ADD marks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notice ADD marked_at INTEGER;
ALTER TABLE notice ADD mark_attempt INTEGER;
ALTER TABLE notice ADD since INTEGER; -- start of its delays
ALTER TABLE notice ADD signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1));
-- Whoever closes a session ends what lives with it: no caller can forget one of them. Nobody will read what was sent to it.
CREATE TRIGGER session_closed AFTER UPDATE OF state ON session WHEN NEW.state = 'closed' BEGIN
  UPDATE run SET live = 0 WHERE session = NEW.address;
  UPDATE lease SET state = 'closed' WHERE session = NEW.address;
  UPDATE gate SET state = 'lapsed' WHERE state = 'asked'
    AND (session = NEW.address OR type = 'arbitration' AND target = NEW.address);
  UPDATE notice SET handled = 1 WHERE recipient = NEW.address;
  UPDATE session SET holder = NULL, deadline = NULL, closed_at = ifnull(closed_at, ${NOW}) WHERE address = NEW.address;
END;
CREATE TRIGGER plan_over AFTER UPDATE OF state ON plan WHEN NEW.state IN ('done', 'abandoned') BEGIN
  UPDATE gate SET state = 'lapsed' WHERE plan = NEW.id AND type <> 'closure' AND state = 'asked'; END;
${[
    stamp('gate_asked', 'gate', 'INSERT', 'asked_at'),
    stamp('task_started', 'task', 'UPDATE OF state', 'started_at', "NEW.state = 'running'"),
    // A first failure is not the end: there is one more try.
    stamp('task_ended', 'task', 'UPDATE OF state', 'ended_at', "(NEW.state = 'done' OR NEW.failures > 1)"),
    stamp('integration_at', 'integration', 'INSERT', 'at'),
    stamp('report_at', 'report', 'INSERT', 'at'),
    stamp('notice_at', 'notice', 'INSERT', 'at'),
  ].join('')}
`,
  third,
  // Schema 4. Who pays the session, set at its start: the path of the file of an API key, never the key; null, as Claude Code is
  // set up.
  'ALTER TABLE session ADD key_file TEXT;',
  // Schema 5. The handover of a session: `outgoing` keeps the job until it is `transferred`. Nothing reads `note` to decide.
  `
CREATE TABLE handover (
  id INTEGER PRIMARY KEY, outgoing TEXT NOT NULL REFERENCES session, outgoing_attempt INTEGER NOT NULL,
  incoming TEXT NOT NULL UNIQUE REFERENCES session, note TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'transferred', 'given-up')), reason TEXT, -- why it is given up
  at INTEGER, deadline INTEGER NOT NULL, stopping INTEGER, -- when the stop of the former session of a run began
  ended_at INTEGER, lapsed TEXT NOT NULL DEFAULT '[]' -- JSON: the gates that its transfer has lapsed, which keep no time of it
) STRICT;
CREATE UNIQUE INDEX one_open_handover ON handover (outgoing) WHERE state = 'open';
${stamp('handover_at', 'handover', 'INSERT', 'at')}
${stamp('handover_ended', 'handover', 'UPDATE OF state', 'ended_at', "NEW.state <> 'open'")}
-- On a constant: on the state, a lease that is being handed over would stand beside an active one.
DROP INDEX one_active_lease;
CREATE UNIQUE INDEX one_active_lease ON lease ((1)) WHERE state IN ('active', 'handing-over');
-- As before, and the question of closing it, which another session may have asked, has no object any more.
DROP TRIGGER session_closed;
CREATE TRIGGER session_closed AFTER UPDATE OF state ON session WHEN NEW.state = 'closed' BEGIN
  UPDATE run SET live = 0 WHERE session = NEW.address;
  UPDATE lease SET state = 'closed' WHERE session = NEW.address;
  UPDATE gate SET state = 'lapsed' WHERE state = 'asked'
    AND (session = NEW.address OR type IN ('arbitration', 'closure') AND target = NEW.address);
  UPDATE notice SET handled = 1 WHERE recipient = NEW.address;
  UPDATE session SET holder = NULL, deadline = NULL, closed_at = ifnull(closed_at, ${NOW}) WHERE address = NEW.address;
END;
`,
  sixth,
  // Schema 7. What a session has cost, read once it is closed: the JSON of `costOf`, `{}` when nothing could be read; null: not read yet.
  'ALTER TABLE session ADD cost TEXT;',
  // Schema 8. Claude in Chrome, asked for a talk or a framing: of the session, and of the go of the need that starts one.
  ['gate', 'session'].map((table) => `ALTER TABLE ${table} ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1));`).join(''),
];
export const SCHEMA = SCHEMAS.length; // the one that this version writes

// Who acts: a session, with the attempt number its harness was given; else the human. TOOL is for what a rule decides alone.
export const TOOL = { name: 'T' };
export const caller = (env = process.env) =>
  env.JORCH_SESSION ? { session: env.JORCH_SESSION, attempt: Number(env.JORCH_ATTEMPT) } : { name: 'H' };

// Only the human does these. A session may execute one of them when a decided gate says so.
const HUMAN_ACTS = ['start', 'talk', 'frame', 'withdraw', 'abandon', 'reopen', 'repo', 'idea-drop', 'update'];

// Every act that `write` knows, by the `blocks` of an instruction that refuses it: `launch`, `integration` (the landing is an act
// of its own), `push`, `all`, or never, which also owes no acknowledgement. Every kind of notice follows. Both lists are published in
// docs/registry.md: any other name is a defect.
const CLASSES = {
  launch: 'talk frame reopen launch resume claim handover',
  integration: 'integrate integrated idea idea-drop brief',
  push: 'push',
  all: 'task-start',
  never: `start withdraw abandon opening release released close removing removed abandoned ceiling SessionStart UserPromptSubmit
    Stop StopFailure PostToolUse gate-ask gate-answer task-check task-checked task-failed sign prepared merge-found
    integration-refused report ack decide handled observed interactive closure-needed Interrupt PermissionRequest listen deliver
    request answer request-withdraw request-lapse note stopping takeover give-up given-up repo pushed push-failed cost
    heavy heavy-ended update refused`,
};
export const BLOCKS = Object.fromEntries(
  Object.entries(CLASSES).flatMap(([kind, acts]) => acts.split(/\s+/).map((act) => [act, kind])));
export const ACTS = Object.keys(BLOCKS);
export const KINDS = [
  'report', 'sent-back', 'gate-decided', 'gate-lapsed', 'go-withdrawn', 'closure-needed', 'integration-blocked', 'worktree-kept',
  'turn-failed', 'interrupted', 'failed-start', 'late', 'gate-unanswered', 'gate-waiting', 'silent', 'deaf', 'gate-unproven',
  'slot-free', 'request', 'answer', 'request-lapsed', 'request-overdue', 'instruction', 'instruction-again', 'instruction-over',
  'context', 'handover-failed', 'push-blocked', 'trunk-red', 'updated', 'leftovers',
];

const newerThanThis = (way) => `, newer than ${VERSION}: if jorch was updated meanwhile, run the same command again. To go back to an older version, ${way}`;
// The refusals of a process whose code is older than what it reads: the folder of jorch has the code that can go on.
export const isNewer = ({ code }) => ['newer-registry', 'newer-run'].includes(code);

// `timeout`: how long to wait for another process that writes, in milliseconds. `upgrades`: false for `jorch update` alone, which
// upgrades in its own transaction or not at all.
export function openRegistry({ dir = stateDir(), readOnly = false, timeout = 5000, upgrades = true } = {}) {
  const file = join(dir, 'registry.db');
  if (readOnly && !existsSync(file)) refuse('no-registry', `there is no registry in ${dir}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).mode & 0o077) refuse('open-folder', `others can enter ${dir}: chmod 700 it`);
  closeSync(openSync(file, 'a', 0o600));
  const db = new DatabaseSync(file, { timeout });
  const all = (sql, ...values) => db.prepare(sql).all(...values);
  const get = (sql, ...values) => db.prepare(sql).get(...values);
  const run = (sql, ...values) => db.prepare(sql).run(...values);

  let copy = null; // of the registry, by the upgrade that the present transaction makes
  // BEGIN stays outside the try: a transaction opened inside another one fails without ending the outer one. `undo` never throws.
  function transaction(begin, fn, undo) {
    copy = null;
    db.exec(begin);
    try {
      const result = fn();
      if (typeof result?.then === 'function') throw new Error('a transaction cannot wait: its function must not be async');
      db.exec('COMMIT');
      return result;
    } catch (error) {
      undo?.(); // still under the lock
      if (db.isTransaction) db.exec('ROLLBACK');
      if (copy) rmSync(copy, { force: true });
      throw error;
    }
  }

  function schema() {
    if (!get("SELECT 1 FROM sqlite_schema WHERE name = 'meta'")) return { version: 0, live: false };
    const { schema: version, tool } = get('SELECT schema, tool FROM meta');
    if (version > SCHEMAS.length) refuse('newer-registry', `written by jorch ${tool}${newerThanThis('see "Update jorch" in docs/getting-started.md')}`);
    const live = all('SELECT id, version FROM run WHERE live = 1');
    const late = live.find((row) => row.version.localeCompare(VERSION, 'en', { numeric: true }) > 0); // a newer one
    if (late) refuse('newer-run', `run ${late.id} was started by jorch ${late.version}${newerThanThis('the live runs that the newer one started have to end first')}`);
    return { version, live: live.length > 0 };
  }

  // Under the write lock and before the first write, when the file alone is whole. By another process: this one would lose its locks
  // on the registry as soon as it closed any descriptor of it.
  function backUp(version) {
    copy = join(dir, `registry-${version}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    const args = ['-c', 'umask 077 && exec cp -- "$0" "$1"', file, copy];
    const { status, stderr, error } = spawnSync('sh', args, { env: cleanEnv(), encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' });
    if (status !== 0) refuse('no-copy', `the registry is not upgraded, since it cannot be copied to ${copy}: ${error?.message ?? stderr.trim()}`);
  }

  // `beside`: the live runs, for `jorch update` alone. Were a command to do it by itself, what their hooks and their waits do meanwhile
  // would be lost.
  function upgrade(beside = false) {
    const { version, live } = schema();
    if (version === SCHEMAS.length) return { from: version, copy }; // another process has just done it
    const way = 'the human upgrades it at once, and ends none, with: jorch update HEAD';
    if (live && !beside) refuse('live-run', `the registry must be upgraded, and that waits for the end of the live run; ${way}`);
    if (version > 0) backUp(version);
    for (const step of SCHEMAS.slice(version)) typeof step === 'function' ? step(db) : db.exec(step);
    if (version === 0) run('INSERT INTO meta VALUES (?, 0, ?)', randomBytes(4).toString('hex'), VERSION);
    run('UPDATE meta SET schema = ?, tool = ?', SCHEMAS.length, VERSION);
    return { from: version, copy };
  }

  // The rights of a session, and what its act says by itself: its harness has started. The claim comes before the harness.
  function checkSession({ session, attempt }, act) {
    const row = get('SELECT * FROM session WHERE address = ?', session);
    if (row?.attempt !== attempt) refuse('old-attempt', `${session} no longer acts under attempt ${attempt}`);
    if (row.state === 'closed') refuse('session-closed', `${session} is closed`);
    checkHandover({ get }, session, act);
    // Whoever installs new hooks was started with older ones. Nor does it write here: its registry is still to be copied.
    if (act === 'update') return;
    if (!(row.hooks >= HOOKS)) refuse('old-hooks', `${session} was started with hooks older than this version of jorch: ${wayBack(row)}`);
    // What a waiting command does by itself is no sign of life: a turn whose end was lost would run again.
    if (!['listen', 'deliver'].includes(act)) run('UPDATE session SET turn_at = ? WHERE address = ?', Date.now(), session);
    if (act === 'claim') return;
    const started = "holder = NULL, deadline = NULL, closed_at = NULL, state = iif(state = 'launched', 'active', state)";
    run(`UPDATE session SET ${started} WHERE address = ?`, session);
  }

  function checkHuman(actor, act, gate) {
    if (!HUMAN_ACTS.includes(act) || !(actor.session || process.env.JORCH_SESSION)) return;
    const allowed = get("SELECT 1 FROM gate WHERE id = ? AND state = 'decided' AND decision = ? AND executed = 0", gate, act);
    if (!allowed) refuse('human-only', `${act} is an act of the human, or of a gate they decided`);
  }

  // `fn(tx, event)` reads and writes through `tx`, and may fill `event.object` and `event.detail`. A refusal thrown by it, like
  // any error, leaves nothing. `gate`: the decided gate that this act executes. `target`: what it starts or touches, for the
  // instructions, when that is not the actor itself. `landed`: what the act asks is on the trunk already, none refuses it. For `update`:
  // nobody reads meanwhile, `yes(tx)` finds the gate, `last` runs just before the COMMIT, and `undo` after any failure.
  function write(actor, act, fn, { gate = null, target = null, landed = false, yes, last, undo } = {}) {
    if (!ACTS.includes(act)) throw new Error(`write knows no act ${act}`);
    db.exec('PRAGMA query_only = OFF');
    try {
      let reminder;
      const done = transaction(last ? 'BEGIN EXCLUSIVE' : 'BEGIN IMMEDIATE', () => {
        schema();
        checkHuman(actor, act, yes ? yes({ get, all }) : gate);
        if (actor.session) checkSession(actor, act);
        reminder = landed ? null : guard({ get, all }, actor, act, target);
        const event = { object: null, detail: null };
        const result = fn({ get, all, run, dir, upgrade: () => upgrade(true) }, event);
        const [who, detail] = [actor.session ?? actor.name, event.detail && JSON.stringify(event.detail)];
        const sql = 'INSERT INTO event (at, actor, attempt, act, object, detail) VALUES (?, ?, ?, ?, ?, ?)';
        run(sql, Date.now(), who, actor.attempt ?? null, act, event.object, detail);
        last?.();
        return result;
      }, undo);
      if (reminder) console.error(reminder);
      return done;
    } catch (error) {
      if (error.instruction) write(TOOL, 'observed', (tx) => void refused(tx, error.instruction, actor.session));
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

  try {
    if (schema().version < SCHEMAS.length && !readOnly && upgrades) transaction('BEGIN IMMEDIATE', () => upgrade());
    // From here on, a write outside `write` fails.
    db.exec('PRAGMA query_only = ON');
    const id = upgrades ? get('SELECT id FROM meta')?.id : undefined;
    return { id, dir, get, all, write, dump, check: () => void schema(), close: () => db.close() };
  } catch (error) {
    db.close(); // a `wait` tries again for hours
    throw error;
  }
}

// `S1`, `S2`... never reused: a session is never deleted. `S0` is not a row, it names the holder of the lease.
export const newAddress = (tx) => `S${tx.get('SELECT count(*) + 1 AS n FROM session').n}`;

// `recipient`: an address, or `S0` for the orchestrator, whoever it is. `next`: what its reader has to do.
// The present orchestrator and all the former ones.
export const HOLDERS = 'FROM lease JOIN session ON address = session';
// Who pays for a new session: as for the last orchestrator of any repository, since a key pays for every session. A start that
// failed changes nothing, unless there was no other; one in progress counts already.
export const PAYER = `SELECT key_file ${HOLDERS} ORDER BY harness_id IS NULL AND lease.state = 'closed', id DESC`;

export function notify(tx, recipient, kind, object, what, next, attempt = null, handled = 0) {
  if (!KINDS.includes(kind)) throw new Error(`there is no kind of notice ${kind}`);
  const holder = `SELECT session.* FROM lease JOIN session ON address = session WHERE ${HOLDS_LEASE}`;
  const to = recipient === 'S0' ? tx.get(holder) : tx.get('SELECT * FROM session WHERE address = ?', recipient);
  const since = to && turnRuns(seen(to), Date.now()) ? null : Date.now(); // while a turn runs, its delays start at its end
  const sql = 'INSERT INTO notice (recipient, kind, object, text, attempt, since, handled) VALUES (?, ?, ?, ?, ?, ?, ?)';
  tx.run(sql, recipient, kind, object, `${what}\nNext: ${next}`, attempt, since, handled);
}

// `?1`, and the sessions that it has relieved, one after the other.
export const LINE = `WITH RECURSIVE line (it) AS (SELECT ?1 UNION SELECT outgoing FROM handover JOIN line ON incoming = it)
  SELECT it FROM line`;

// What a handover takes from its two sessions: the incoming one only starts, listens and takes over until its transfer, and the
// outgoing one does nothing after it. The events of a harness, which have a capital, are recorded all the same, and give no right.
function checkHandover(tx, address, act = '') {
  if (/^[A-Z]/.test(act)) return;
  const sql = `SELECT state, (SELECT session FROM lease WHERE ${HOLDS_LEASE}) AS holder,
    (SELECT outgoing FROM handover WHERE incoming = address AND state <> 'transferred') AS former FROM session WHERE address = ?`;
  const { state, holder, former } = tx.get(sql, address) ?? {};
  const next = 'say it to the human, and end your turn';
  if (state === 'relieved') refuse('relieved', `${address} has been relieved, and ${holder ?? 'nobody'} holds the job now: ${next}`);
  const allowed = ['claim', 'sign', 'listen', 'stopping', 'takeover'].includes(act);
  if (former && !allowed) refuse('not-yet', `${former} holds the job until you have taken it over: jorch takeover`);
}

// For the acts of the orchestrator, which the human may do too. `write` refuses the human where they may not.
export function checkOrchestrator(tx, { session, attempt }) {
  const holder = `SELECT 1 FROM lease JOIN session ON address = session
    WHERE ${HOLDS_LEASE} AND address = ? AND attempt = ?`;
  if (!session || tx.get(holder, session, attempt)) return;
  checkHandover(tx, session);
  refuse('not-orchestrator', `${session} does not hold the lease`);
}

// What the session that acts works on: its live run; else what it owns without one, which has a `type` here, `run` if reopened.
export function ownWork(tx, actor) {
  const sql = `SELECT address AS session, type, repo, trunk FROM session JOIN repo ON repo.path = repo
    JOIN worktree ON worktree.session = address
    WHERE address = ? AND NOT EXISTS (SELECT 1 FROM run WHERE session = address AND live = 1)`;
  const own = tx.get(sql, actor.session ?? null);
  return own ? { ...own, worktree: worktreeOf(tx, actor) } : ownRun(tx, actor);
}

const worktreeOf = (tx, { session }) => tx.get('SELECT * FROM worktree WHERE session = ?', session);

// The live run of the session that acts: its row, with the name and the `file` of its plan, its repository, trunk and worktree.
export function ownRun(tx, { session }) {
  if (!session) refuse('no-session', 'only the session of a run does this');
  const sql = `SELECT run.*, name, plan.path AS file, repo, trunk FROM run JOIN plan ON plan.id = plan
    JOIN repo ON repo.path = repo WHERE session = ? AND live = 1`;
  const run = tx.get(sql, session) ?? checkHandover(tx, session) ?? refuse('no-run', `${session} has no live run`);
  return { ...run, worktree: worktreeOf(tx, { session }) };
}
