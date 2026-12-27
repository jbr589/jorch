-- A registry of schema 7 (the cost of a closed session), made by its own code with its fake harness: a talk with a level, abandoned; a
-- framing started on the go of its need, still alive; the go of another need, not used; a third one announced, not answered; a whole run
-- from the go to the closure. Dumped to SQL, the temporary folder and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('43028a6d', 7, '0.2.0');
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL, label TEXT, root TEXT) STRICT;
INSERT INTO repo ("path", "trunk", "label", "root") VALUES ('/tmp/jorch-fixture/repo', 'dev', 'repo', 'e3f4c510d6cfd6ec1f535104c9999696f36d888c');
CREATE TABLE plan (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL REFERENCES repo, name TEXT NOT NULL, path TEXT NOT NULL,
  revision TEXT, -- the authorized one; kept as history without a go
  state TEXT NOT NULL DEFAULT 'no go' CHECK (state IN ('no go', 'queued', 'running', 'done', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 5, -- starts used since the go, and allowed by it
  UNIQUE (repo, name)
) STRICT;
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (1, '/tmp/jorch-fixture/repo', 'hello', 'p.md', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'done', 1, 5);
CREATE TABLE session (
  address TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL REFERENCES repo,
  type TEXT NOT NULL CHECK (type IN ('framing', 'run', 'talk', 'orchestrator')),
  state TEXT NOT NULL DEFAULT 'launched' CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')),
  attempt INTEGER NOT NULL DEFAULT 0, holder TEXT, deadline INTEGER,
  process TEXT, -- of the harness, recorded by the claim of its window
  harness_id TEXT, permission_mode TEXT, interactive INTEGER NOT NULL DEFAULT 0 CHECK (interactive IN (0, 1)),
  turn INTEGER CHECK (turn IN (0, 1)), background TEXT -- NULL: the harness has not said, so unknown
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT, noted INTEGER, key_file TEXT, tier TEXT, effort TEXT CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max')), cost TEXT) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort", "cost") VALUES ('S1', 'JORCH', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 1, NULL, NULL, '{"pid":3291341,"starttime":16577769,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'eaf05880-17d8-4d48-a72c-1a4a18ec5b48', 'manual', 0, 1, NULL, NULL, NULL, 'H', 7, NULL, NULL, 1798402813555, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort", "cost") VALUES ('S2', 'CHAT', '/tmp/jorch-fixture/repo', 'talk', 'closed', 2, NULL, NULL, NULL, '44eb939b-75a1-425a-bfbb-0f204c6e38ce', 'manual', 1, 1, NULL, NULL, NULL, 'H', 7, NULL, NULL, 1798402811663, NULL, 1798402813753, NULL, NULL, NULL, 'deep', 'high', '{"usd":null,"models":{},"whole":false,"read":0,"written":0}');
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort", "cost") VALUES ('S3', 'IDEA', '/tmp/jorch-fixture/repo', 'framing', 'active', 1, NULL, NULL, '{"pid":3292710,"starttime":16577832,"boot_id":"00000000-0000-0000-0000-000000000000"}', '2b6a9c8d-6942-4aeb-b572-e8568bd8655a', 'manual', 0, 1, NULL, 'Tidy the docs.', 1, 'S1', 7, NULL, NULL, 1798402812057, NULL, NULL, NULL, NULL, NULL, NULL, 'low', NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort", "cost") VALUES ('S4', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":3294069,"starttime":16577897,"boot_id":"00000000-0000-0000-0000-000000000000"}', '78ded01c-d325-46b2-95cf-c9efe710f069', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 7, NULL, NULL, 1798402813407, NULL, 1798402813570, NULL, NULL, NULL, NULL, NULL, '{"usd":null,"models":{},"whole":false,"read":0,"written":0}');
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 1, 'S4', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.2.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', 'eaf05880-17d8-4d48-a72c-1a4a18ec5b48', '/tmp/jorch-fixture/state/fake/eaf05880-17d8-4d48-a72c-1a4a18ec5b48.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', '44eb939b-75a1-425a-bfbb-0f204c6e38ce', '/tmp/jorch-fixture/state/fake/44eb939b-75a1-425a-bfbb-0f204c6e38ce.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', '2b6a9c8d-6942-4aeb-b572-e8568bd8655a', '/tmp/jorch-fixture/state/fake/2b6a9c8d-6942-4aeb-b572-e8568bd8655a.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S4', '78ded01c-d325-46b2-95cf-c9efe710f069', '/tmp/jorch-fixture/state/fake/78ded01c-d325-46b2-95cf-c9efe710f069.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '81139ebc6941d75544eaa55a3b1008cb364441e4366e3e7da48e635645dbc4e7');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', '2bdaf1dc4f73c2ad0a6a0ef7a0c31004f0407d90ba3a27607f4a88f9b33ca164');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', '69d0927d92433472217c68820541828a0442f6d17e95789661a2f7cbd47a31f5');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (4, 'S4', '2cb85a56b98c77198588a3e4f0629ec9aec429dc6bb60fbf4df467ebf6c0d2bc');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', 'owned');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', 'owned');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S4', '/tmp/jorch-fixture/state/worktrees/S4', 'S4', '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', 'removed');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', '610dfeab2d16fcccb9803c47a7c0745b5dec62ea', '{"610dfeab2d16fcccb9803c47a7c0745b5dec62ea":{"green":true}}', 1798402812821, 1798402812941);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S4', 1, 'done', '{"Verdict":"done","Integration":"478f887107284e3e2e6ccc62c9dfe8eb02994bf7..18d8e563d910d3f0cbdc2ecab659bd775d9bc103","SHA":"610dfeab2d16fcccb9803c47a7c0745b5dec62ea","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798402813349);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S1): "Give the go (Recommended)"
Next: run jorch launch --gate 1', 1, 1798402811823, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S0', 'gate-decided', 'G2', NULL, 'G2 (go, S1): "Give the go (Recommended)"
Next: run jorch launch --gate 2', 0, 1798402812209, 1, 1798402812269, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'gate-decided', 'G4', NULL, 'G4 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 1, 1798402812458, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (4, 'S0', 'report', 'S4', NULL, 'S4 reports done (report 1, OK)
Next: jorch close S4', 1, 1798402813349, 1, 1798402813463, 1, NULL, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798402811270, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798402811277, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798402811314, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798402811385, 'S1', 1, 'SessionStart', 'S1', '{"source":"startup","conversation":"eaf05880-17d8-4d48-a72c-1a4a18ec5b48"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798402811432, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798402811434, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798402811493, 'H', NULL, 'talk', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798402811509, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798402811545, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798402811617, 'S2', 1, 'SessionStart', 'S2', '{"source":"startup","conversation":"44eb939b-75a1-425a-bfbb-0f204c6e38ce"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798402811664, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798402811720, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798402811772, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798402811773, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798402811823, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798402811892, 'S1', 1, 'launch', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798402811907, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798402811943, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798402812011, 'S3', 1, 'SessionStart', 'S3', '{"source":"startup","conversation":"2b6a9c8d-6942-4aeb-b572-e8568bd8655a"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798402812057, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798402812112, 'S1', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798402812162, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798402812163, 'S1', 1, 'gate-answer', 'G2', '[{"gate":"G2","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798402812209, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798402812265, 'S1', 1, 'gate-ask', 'G3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798402812270, 'S1', 1, 'deliver', 'S1', '[2]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798402812334, 'S1', 1, 'gate-ask', 'G4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798402812387, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798402812393, 'S1', 1, 'gate-answer', 'G4', '[{"gate":"G4","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798402812458, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798402812544, 'S1', 1, 'launch', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798402812562, 'T', NULL, 'opening', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798402812606, 'S4', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798402812682, 'S4', 1, 'SessionStart', 'S4', '{"source":"startup","conversation":"78ded01c-d325-46b2-95cf-c9efe710f069"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798402812719, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798402812736, 'S4', 1, 'UserPromptSubmit', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798402812821, 'S4', 1, 'task-start', '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798402812911, 'S4', 1, 'task-check', '610dfeab2d16fcccb9803c47a7c0745b5dec62ea', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798402812941, 'S4', 1, 'task-checked', '610dfeab2d16fcccb9803c47a7c0745b5dec62ea', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798402813025, 'S4', 1, 'integrate', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798402813055, 'S4', 1, 'prepared', 'S4', '{"expected":"478f887107284e3e2e6ccc62c9dfe8eb02994bf7","merge":"18d8e563d910d3f0cbdc2ecab659bd775d9bc103"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (42, 1798402813168, 'S4', 1, 'prepared', 'S4', '{"expected":"478f887107284e3e2e6ccc62c9dfe8eb02994bf7","merge":"18d8e563d910d3f0cbdc2ecab659bd775d9bc103"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (43, 1798402813174, 'S4', 1, 'integrated', 'S4', '{"expected":"478f887107284e3e2e6ccc62c9dfe8eb02994bf7","merge":"18d8e563d910d3f0cbdc2ecab659bd775d9bc103"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (44, 1798402813349, 'S4', 1, 'report', 'S4', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (45, 1798402813408, 'S4', 1, 'Stop', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (46, 1798402813460, 'S1', 1, 'ack', 'S4', '{}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (47, 1798402813463, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (48, 1798402813464, 'S1', 1, 'deliver', 'S1', '[4]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (49, 1798402813570, 'S1', 1, 'close', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (50, 1798402813572, 'T', NULL, 'removing', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (51, 1798402813598, 'T', NULL, 'removed', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (52, 1798402813606, 'T', NULL, 'cost', 'S4', '{"kept":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (53, 1798402813614, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (54, 1798402813747, 'H', NULL, 'abandon', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (55, 1798402813753, 'T', NULL, 'abandoned', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (56, 1798402813761, 'T', NULL, 'cost', 'S2', '{"kept":true}');
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S4', 1, 'integrated', NULL, NULL, '610dfeab2d16fcccb9803c47a7c0745b5dec62ea', '478f887107284e3e2e6ccc62c9dfe8eb02994bf7', '18d8e563d910d3f0cbdc2ecab659bd775d9bc103', '{"review":{"file":"/tmp/jorch-fixture/state/out/S4/review.md","verdict":"Verdict: no finding, commit 610dfeab2d16fcccb9803c47a7c0745b5dec62ea"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798402813025);
CREATE TABLE "gate" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, type TEXT NOT NULL
    CHECK (type IN ('go', 'arbitration', 'green-light', 'acceptance', 'publication', 'closure', 'instruction')),
  plan INTEGER REFERENCES plan, revision TEXT, -- null when it is not about a plan
  target TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', -- never null: two nulls are distinct in a unique index
  source TEXT NOT NULL DEFAULT 'question' CHECK (source IN ('question', 'free')), entry TEXT,
  question TEXT NOT NULL, options TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'decided', 'lapsed')), answer TEXT, decision TEXT,
  executed INTEGER NOT NULL DEFAULT 0 CHECK (executed IN (0, 1)), tool_use TEXT, note TEXT, decided_at INTEGER,
  asks INTEGER NOT NULL DEFAULT 1, asked_at INTEGER
, repo TEXT REFERENCES repo, tier TEXT, effort TEXT CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max'))) STRICT;
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (1, 'S1', 'go', NULL, NULL, 'Tidy the docs.', 'framing IDEA', 'question', NULL, 'Give the go to start a framing named IDEA for this need?
The session: usual model, effort low.
Tidy the docs.', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'decided', 'Give the go (Recommended)', 'go', 1, 'toolu_33cb44e1-c334-41a2-81d2-0f236f9d9e33', NULL, 1798402811773, 1, 1798402811720, '/tmp/jorch-fixture/repo', NULL, 'low');
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (2, 'S1', 'go', NULL, NULL, 'Read the logs.', 'talk READ-CI', 'question', NULL, 'Give the go to start a talk named READ-CI for this need?
The session: tier fast (haiku today), usual effort.
Read the logs.', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_41214b49-0476-4f48-a744-68fa2cbde17c', NULL, 1798402812163, 1, 1798402812112, '/tmp/jorch-fixture/repo', 'fast', NULL);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (3, 'S1', 'go', NULL, NULL, 'Sweep the floor.', 'talk SWEEP', 'question', NULL, 'Give the go to start a talk named SWEEP for this need?
Sweep the floor.', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'asked', NULL, NULL, 0, NULL, NULL, NULL, 0, 1798402812265, '/tmp/jorch-fixture/repo', NULL, NULL);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (4, 'S1', 'go', 1, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?
Writes the work: implement, tier standard (sonnet today), usual effort.
Estimate: none given.', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_b94086cb-6d23-4311-81f6-453575794e54', NULL, 1798402812393, 1, 1798402812334, '/tmp/jorch-fixture/repo', NULL, NULL);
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
CREATE TABLE instruction (
  id INTEGER PRIMARY KEY, words TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'repo', 'plans')),
  targets TEXT NOT NULL DEFAULT '[]', -- JSON: the path of the repository, or the numbers of the plans
  blocks TEXT NOT NULL CHECK (blocks IN ('launch', 'integration', 'push', 'all', 'none')),
  ends INTEGER, -- null: until lifted
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'lifted', 'expired')),
  gate INTEGER NOT NULL REFERENCES gate, session TEXT NOT NULL REFERENCES session, at INTEGER
) STRICT;
CREATE TABLE acknowledgement (
  instruction INTEGER NOT NULL REFERENCES instruction, session TEXT NOT NULL REFERENCES session,
  acknowledged_at INTEGER, refused_at INTEGER, PRIMARY KEY (instruction, session)
) STRICT;
CREATE TABLE handover (
  id INTEGER PRIMARY KEY, outgoing TEXT NOT NULL REFERENCES session, outgoing_attempt INTEGER NOT NULL,
  incoming TEXT NOT NULL UNIQUE REFERENCES session, note TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'transferred', 'given-up')), reason TEXT, -- why it is given up
  at INTEGER, deadline INTEGER NOT NULL, stopping INTEGER, -- when the stop of the former session of a run began
  ended_at INTEGER, lapsed TEXT NOT NULL DEFAULT '[]' -- JSON: the gates that its transfer has lapsed, which keep no time of it
) STRICT;
CREATE UNIQUE INDEX one_active_lease ON lease ((1)) WHERE state IN ('active', 'handing-over');
CREATE UNIQUE INDEX one_label ON repo (label);
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, ifnull(repo, ''), target, subject) WHERE state = 'asked';
CREATE UNIQUE INDEX one_open_handover ON handover (outgoing) WHERE state = 'open';
CREATE UNIQUE INDEX one_open_integration ON integration (session) WHERE state IN ('requested', 'prepared');
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE TRIGGER gate_asked AFTER INSERT ON gate WHEN NEW.asked_at IS NULL AND true BEGIN
  UPDATE gate SET asked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER handover_at AFTER INSERT ON handover WHEN NEW.at IS NULL AND true BEGIN
  UPDATE handover SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER handover_ended AFTER UPDATE OF state ON handover WHEN NEW.ended_at IS NULL AND NEW.state <> 'open' BEGIN
  UPDATE handover SET ended_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER instruction_at AFTER INSERT ON instruction WHEN NEW.at IS NULL AND true BEGIN
  UPDATE instruction SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER integration_at AFTER INSERT ON integration WHEN NEW.at IS NULL AND true BEGIN
  UPDATE integration SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER note_at AFTER INSERT ON note WHEN NEW.at IS NULL AND true BEGIN
  UPDATE note SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER notice_at AFTER INSERT ON notice WHEN NEW.at IS NULL AND true BEGIN
  UPDATE notice SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER plan_over AFTER UPDATE OF state ON plan WHEN NEW.state IN ('done', 'abandoned') BEGIN
  UPDATE gate SET state = 'lapsed' WHERE plan = NEW.id AND type <> 'closure' AND state = 'asked'; END;
CREATE TRIGGER report_at AFTER INSERT ON report WHEN NEW.at IS NULL AND true BEGIN
  UPDATE report SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER request_at AFTER INSERT ON request WHEN NEW.at IS NULL AND true BEGIN
  UPDATE request SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER session_closed AFTER UPDATE OF state ON session WHEN NEW.state = 'closed' BEGIN
  UPDATE run SET live = 0 WHERE session = NEW.address;
  UPDATE lease SET state = 'closed' WHERE session = NEW.address;
  UPDATE gate SET state = 'lapsed' WHERE state = 'asked'
    AND (session = NEW.address OR type IN ('arbitration', 'closure') AND target = NEW.address);
  UPDATE notice SET handled = 1 WHERE recipient = NEW.address;
  UPDATE session SET holder = NULL, deadline = NULL, closed_at = ifnull(closed_at, CAST(unixepoch('subsec') * 1000 AS INTEGER)) WHERE address = NEW.address;
END;
CREATE TRIGGER task_ended AFTER UPDATE OF state ON task WHEN NEW.ended_at IS NULL AND (NEW.state = 'done' OR NEW.failures > 1) BEGIN
  UPDATE task SET ended_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER task_started AFTER UPDATE OF state ON task WHEN NEW.started_at IS NULL AND NEW.state = 'running' BEGIN
  UPDATE task SET started_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
