-- A registry of schema 5 (the handover), made by its own code with its fake harness, from two repositories whose folders have the
-- same name: in each, a whole run from the go to the closure and a go that is not used; in the first, an instruction on that
-- repository, a need whose go was used by a talk, abandoned with its worktree kept, and a need whose go was not; that same need asked
-- in the second, whose orchestrator has replaced the first. Dumped to SQL, the temporary folders and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('71f90a69', 5, '0.1.0');
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL) STRICT;
INSERT INTO repo ("path", "trunk") VALUES ('/tmp/jorch-fixture/first/repo', 'dev');
INSERT INTO repo ("path", "trunk") VALUES ('/tmp/jorch-fixture/second/repo', 'dev');
CREATE TABLE plan (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL REFERENCES repo, name TEXT NOT NULL, path TEXT NOT NULL,
  revision TEXT, -- the authorized one; kept as history without a go
  state TEXT NOT NULL DEFAULT 'no go' CHECK (state IN ('no go', 'queued', 'running', 'done', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 5, -- starts used since the go, and allowed by it
  UNIQUE (repo, name)
) STRICT;
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (1, '/tmp/jorch-fixture/first/repo', 'hello', 'p.md', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'done', 1, 5);
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (2, '/tmp/jorch-fixture/first/repo', 'other', 'q.md', 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'queued', 0, 5);
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (3, '/tmp/jorch-fixture/second/repo', 'hello', 'p.md', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'done', 1, 5);
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (4, '/tmp/jorch-fixture/second/repo', 'other', 'q.md', 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'queued', 0, 5);
CREATE TABLE session (
  address TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL REFERENCES repo,
  type TEXT NOT NULL CHECK (type IN ('framing', 'run', 'talk', 'orchestrator')),
  state TEXT NOT NULL DEFAULT 'launched' CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')),
  attempt INTEGER NOT NULL DEFAULT 0, holder TEXT, deadline INTEGER,
  process TEXT, -- of the harness, recorded by the claim of its window
  harness_id TEXT, permission_mode TEXT, interactive INTEGER NOT NULL DEFAULT 0 CHECK (interactive IN (0, 1)),
  turn INTEGER CHECK (turn IN (0, 1)), background TEXT -- NULL: the harness has not said, so unknown
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT, noted INTEGER, key_file TEXT) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/first/repo', 'orchestrator', 'closed', 2, NULL, NULL, NULL, '94a7c783-b58f-4750-be67-684ddc82bad3', 'manual', 1, 1, NULL, NULL, NULL, 'H', 5, NULL, NULL, 1798094299672, NULL, 1798094299871, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S2', 'HELLO', '/tmp/jorch-fixture/first/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":1846295,"starttime":73380754,"boot_id":"00000000-0000-0000-0000-000000000000"}', '5ebdded7-1643-446d-8ec8-9c4c2a0730af', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 5, NULL, NULL, 1798094296933, NULL, 1798094297295, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S3', 'TALK-G4', '/tmp/jorch-fixture/first/repo', 'talk', 'closed', 2, NULL, NULL, NULL, 'c066b623-c679-4d1b-ab9a-1354a3a85b95', 'manual', 1, 1, NULL, 'hear them', 4, 'S1', 5, NULL, NULL, 1798094299294, NULL, 1798094299425, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S4', 'MAIN', '/tmp/jorch-fixture/second/repo', 'orchestrator', 'active', 3, NULL, NULL, '{"pid":1856646,"starttime":73381209,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'b167645a-4f5a-4528-b9bc-f3f83babdfe3', 'manual', 0, 1, NULL, NULL, NULL, 'H', 5, NULL, NULL, 1798094303249, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S5', 'HELLO', '/tmp/jorch-fixture/second/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":1858653,"starttime":73381304,"boot_id":"00000000-0000-0000-0000-000000000000"}', '58bed214-4bb3-4726-9698-bdb3ba555960', 'manual', 0, 0, '[]', NULL, NULL, 'S4', 5, NULL, NULL, 1798094302317, NULL, 1798094302648, NULL, NULL, NULL);
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'closed');
INSERT INTO lease ("id", "session", "state") VALUES (2, 'S4', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 1, 'S2', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.1.0', 0);
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (2, 3, 'S5', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.1.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', '94a7c783-b58f-4750-be67-684ddc82bad3', '/tmp/jorch-fixture/state/fake/94a7c783-b58f-4750-be67-684ddc82bad3.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', '5ebdded7-1643-446d-8ec8-9c4c2a0730af', '/tmp/jorch-fixture/state/fake/5ebdded7-1643-446d-8ec8-9c4c2a0730af.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', 'c066b623-c679-4d1b-ab9a-1354a3a85b95', '/tmp/jorch-fixture/state/fake/c066b623-c679-4d1b-ab9a-1354a3a85b95.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S4', 'b167645a-4f5a-4528-b9bc-f3f83babdfe3', '/tmp/jorch-fixture/state/fake/b167645a-4f5a-4528-b9bc-f3f83babdfe3.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S5', '58bed214-4bb3-4726-9698-bdb3ba555960', '/tmp/jorch-fixture/state/fake/58bed214-4bb3-4726-9698-bdb3ba555960.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '8d88dcec718420e156f47fa9fa8832316dea5b58a4031be85a6639ecf6f98e7f');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', '70df5dead5d1a8c9faa286c8acd12a5767775e8517f920a78a8e524249711456');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', '79e3f5759bfaaa9fa7ef10550e222e97837576794e8058da564b1145f54c3452');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (4, 'S4', '8fa3ad4f396d15b877734eaa4de265c555e9efd08677548ccaad9ec4e3421bfc');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (5, 'S5', '7a6750c4e8aedc54d29406f4979fac7675d8d38af51d50abc20e0a1f4f347b45');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', '6814a7f77b1b511f34debece971449aef318499f', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', 'e2c045c0d4a5d65c77063fb7dd502a99a02a77a7', 'owned');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S5', '/tmp/jorch-fixture/state/worktrees/S5', 'S5', '6814a7f77b1b511f34debece971449aef318499f', 'removed');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, '6814a7f77b1b511f34debece971449aef318499f', '442beb5edacdb2dbb2b7d3c857fdc12fecace1a9', '{"442beb5edacdb2dbb2b7d3c857fdc12fecace1a9":{"green":true}}', 1798094295919, 1798094296156);
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (2, 'done', NULL, NULL, 0, '6814a7f77b1b511f34debece971449aef318499f', 'c41aaa35c6369492ca9877e7299b945b70e2ca91', '{"c41aaa35c6369492ca9877e7299b945b70e2ca91":{"green":true}}', 1798094301385, 1798094301592);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S2', 1, 'done', '{"Verdict":"done","Integration":"6814a7f77b1b511f34debece971449aef318499f..e2c045c0d4a5d65c77063fb7dd502a99a02a77a7","SHA":"442beb5edacdb2dbb2b7d3c857fdc12fecace1a9","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798094296824);
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (2, 'S5', 1, 'done', '{"Verdict":"done","Integration":"6814a7f77b1b511f34debece971449aef318499f..35f014637cae63c830a14b0363e29bfc4ce3677e","SHA":"c41aaa35c6369492ca9877e7299b945b70e2ca91","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798094302222);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798094295175, 1, 1798094300450, 3, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S0', 'report', 'S2', NULL, 'S2 reports done (report 1, OK)
Next: jorch close S2', 1, 1798094296825, 1, 1798094297121, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'gate-decided', 'G2', NULL, 'G2 (go, S1): "Give the go (Recommended)"
Next: run jorch launch other', 0, 1798094297832, 1, 1798094300450, 3, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (4, 'S1', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > no push tonight
Applies to every session of /tmp/jorch-fixture/first/repo. Blocks every push. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 1, 1798094298274, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (5, 'S0', 'gate-decided', 'G3', NULL, 'G3 (instruction, S1): "Confirm it (Recommended)"
Next: I1 is in force', 1, 1798094298274, 1, 1798094298435, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (6, 'S0', 'gate-decided', 'G4', NULL, 'G4 (go, S1): "Give the go (Recommended)"
Next: run jorch launch --gate 4', 1, 1798094298742, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (7, 'S3', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > no push tonight
Applies to every session of /tmp/jorch-fixture/first/repo. Blocks every push. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 1, 1798094298915, 0, NULL, NULL, 1798094298915, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (8, 'S0', 'gate-decided', 'G5', NULL, 'G5 (go, S1): "Give the go (Recommended)"
Next: run jorch launch --gate 5', 0, 1798094299762, 1, 1798094300450, 3, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (9, 'S0', 'gate-decided', 'G6', NULL, 'G6 (go, S4): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798094300703, 1, 1798094301220, 3, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (10, 'S0', 'report', 'S5', NULL, 'S5 reports done (report 1, OK)
Next: jorch close S5', 1, 1798094302222, 1, 1798094302493, 3, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (11, 'S0', 'gate-decided', 'G7', NULL, 'G7 (go, S4): "Give the go (Recommended)"
Next: run jorch launch other', 0, 1798094303148, 1, 1798094303312, 3, NULL, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798094294408, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798094294449, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798094294532, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798094294653, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798094294716, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798094294783, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798094294917, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798094295012, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798094295062, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798094295175, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798094295324, 'S1', 1, 'launch', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798094295414, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798094295501, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798094295632, 'S2', 1, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798094295683, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798094295730, 'S1', 1, 'deliver', 'S1', '[1]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798094295802, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798094295919, 'S2', 1, 'task-start', '6814a7f77b1b511f34debece971449aef318499f', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798094296089, 'S2', 1, 'task-check', '442beb5edacdb2dbb2b7d3c857fdc12fecace1a9', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798094296156, 'S2', 1, 'task-checked', '442beb5edacdb2dbb2b7d3c857fdc12fecace1a9', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798094296261, 'S2', 1, 'integrate', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798094296352, 'S2', 1, 'prepared', 'S2', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"e2c045c0d4a5d65c77063fb7dd502a99a02a77a7"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798094296532, 'S2', 1, 'prepared', 'S2', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"e2c045c0d4a5d65c77063fb7dd502a99a02a77a7"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798094296573, 'S2', 1, 'integrated', 'S2', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"e2c045c0d4a5d65c77063fb7dd502a99a02a77a7"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798094296825, 'S2', 1, 'report', 'S2', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798094296933, 'S2', 1, 'Stop', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798094297026, 'S1', 1, 'ack', 'S2', '{}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798094297080, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798094297122, 'S1', 1, 'deliver', 'S1', '[2]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798094297295, 'S1', 1, 'close', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798094297343, 'T', NULL, 'removing', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798094297418, 'T', NULL, 'removed', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798094297465, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798094297586, 'S1', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798094297688, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798094297731, 'S1', 1, 'gate-answer', 'G2', '[{"gate":"G2","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798094297832, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798094297923, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798094298013, 'S1', 1, 'gate-ask', 'G3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798094298070, 'S1', 1, 'deliver', 'S1', '[3]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798094298157, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (42, 1798094298194, 'S1', 1, 'gate-answer', 'G3', '[{"gate":"G3","answered":"Confirm it (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (43, 1798094298274, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (44, 1798094298382, 'S1', 1, 'handled', 'I1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (45, 1798094298436, 'S1', 1, 'deliver', 'S1', '[5]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (46, 1798094298524, 'S1', 1, 'gate-ask', 'G4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (47, 1798094298623, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (48, 1798094298655, 'S1', 1, 'gate-answer', 'G4', '[{"gate":"G4","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (49, 1798094298742, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (50, 1798094298916, 'S1', 1, 'launch', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (51, 1798094298962, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (52, 1798094299034, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (53, 1798094299155, 'S3', 1, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (54, 1798094299229, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (55, 1798094299294, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (56, 1798094299347, 'H', NULL, 'abandon', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (57, 1798094299425, 'T', NULL, 'abandoned', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (58, 1798094299541, 'S1', 1, 'gate-ask', 'G5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (59, 1798094299640, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (60, 1798094299673, 'S1', 1, 'gate-answer', 'G5', '[{"gate":"G5","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (61, 1798094299762, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (62, 1798094299876, 'H', NULL, 'start', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (63, 1798094299952, 'T', NULL, 'opening', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (64, 1798094300034, 'S4', 3, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (65, 1798094300147, 'S4', 3, 'SessionStart', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (66, 1798094300232, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (67, 1798094300282, 'S4', 3, 'UserPromptSubmit', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (68, 1798094300397, 'S4', 3, 'gate-ask', 'G6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (69, 1798094300451, 'S4', 3, 'deliver', 'S4', '[1,3,8]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (70, 1798094300555, 'S4', 3, 'PostToolUse', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (71, 1798094300603, 'S4', 3, 'gate-answer', 'G6', '[{"gate":"G6","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (72, 1798094300703, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (73, 1798094300839, 'S4', 3, 'launch', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (74, 1798094300899, 'T', NULL, 'opening', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (75, 1798094300988, 'S5', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (76, 1798094301113, 'S5', 1, 'SessionStart', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (77, 1798094301181, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (78, 1798094301221, 'S4', 3, 'deliver', 'S4', '[9]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (79, 1798094301278, 'S5', 1, 'UserPromptSubmit', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (80, 1798094301385, 'S5', 1, 'task-start', '6814a7f77b1b511f34debece971449aef318499f', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (81, 1798094301520, 'S5', 1, 'task-check', 'c41aaa35c6369492ca9877e7299b945b70e2ca91', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (82, 1798094301592, 'S5', 1, 'task-checked', 'c41aaa35c6369492ca9877e7299b945b70e2ca91', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (83, 1798094301710, 'S5', 1, 'integrate', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (84, 1798094301785, 'S5', 1, 'prepared', 'S5', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"35f014637cae63c830a14b0363e29bfc4ce3677e"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (85, 1798094301950, 'S5', 1, 'prepared', 'S5', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"35f014637cae63c830a14b0363e29bfc4ce3677e"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (86, 1798094302006, 'S5', 1, 'integrated', 'S5', '{"expected":"6814a7f77b1b511f34debece971449aef318499f","merge":"35f014637cae63c830a14b0363e29bfc4ce3677e"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (87, 1798094302222, 'S5', 1, 'report', 'S5', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (88, 1798094302317, 'S5', 1, 'Stop', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (89, 1798094302410, 'S4', 3, 'ack', 'S5', '{}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (90, 1798094302460, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (91, 1798094302494, 'S4', 3, 'deliver', 'S4', '[10]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (92, 1798094302648, 'S4', 3, 'close', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (93, 1798094302688, 'T', NULL, 'removing', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (94, 1798094302762, 'T', NULL, 'removed', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (95, 1798094302809, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (96, 1798094302909, 'S4', 3, 'gate-ask', 'G7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (97, 1798094303002, 'S4', 3, 'PostToolUse', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (98, 1798094303046, 'S4', 3, 'gate-answer', 'G7', '[{"gate":"G7","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (99, 1798094303148, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (100, 1798094303250, 'S4', 3, 'gate-ask', 'G8', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (101, 1798094303313, 'S4', 3, 'deliver', 'S4', '[11]');
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S2', 1, 'integrated', NULL, NULL, '442beb5edacdb2dbb2b7d3c857fdc12fecace1a9', '6814a7f77b1b511f34debece971449aef318499f', 'e2c045c0d4a5d65c77063fb7dd502a99a02a77a7', '{"review":{"file":"/tmp/jorch-fixture/state/out/S2/review.md","verdict":"Verdict: no finding, commit 442beb5edacdb2dbb2b7d3c857fdc12fecace1a9"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798094296261);
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (2, 'S5', 2, 'integrated', NULL, NULL, 'c41aaa35c6369492ca9877e7299b945b70e2ca91', '6814a7f77b1b511f34debece971449aef318499f', '35f014637cae63c830a14b0363e29bfc4ce3677e', '{"review":{"file":"/tmp/jorch-fixture/state/out/S5/review.md","verdict":"Verdict: no finding, commit c41aaa35c6369492ca9877e7299b945b70e2ca91"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798094301710);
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
) STRICT;
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (1, 'S1', 'go', 1, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_d2c4d443-f6fa-4cf8-843c-582f0537b42d', NULL, 1798094295062, 1, 1798094294917);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (2, 'S1', 'go', 2, 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'other', '', 'question', NULL, 'Give the go to plan other (q.md, revision fffc0bcaffa8)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_8aedca0b-f124-4960-8133-9c28c2571792', NULL, 1798094297731, 1, 1798094297586);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (3, 'S1', 'instruction', NULL, NULL, 'no push tonight', '{"scope":"repo","targets":"[\"/tmp/jorch-fixture/first/repo\"]","blocks":"push","ends":null}', 'question', NULL, 'Confirm this instruction?
  > no push tonight
Applies to every session of /tmp/jorch-fixture/first/repo. Blocks every push. Ends when the human lifts it.
Push is not enforced by this version of jorch.', '[["Confirm it (Recommended)","activate","jorch refuses what it blocks, until it ends or you lift it."],["Not now",null,"Nothing is restricted."]]', 'decided', 'Confirm it (Recommended)', 'activate', 0, 'toolu_0e20316a-090f-4930-924b-d9e96895ad9d', NULL, 1798094298194, 1, 1798094298013);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (4, 'S1', 'go', NULL, NULL, 'hear them', 'talk', 'question', NULL, 'Give the go to start a talk for this need?
hear them', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'decided', 'Give the go (Recommended)', 'go', 1, 'toolu_1be5078b-a931-4e43-b4bc-aad4a735ed78', NULL, 1798094298655, 1, 1798094298524);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (5, 'S1', 'go', NULL, NULL, 'read the logs', 'talk', 'question', NULL, 'Give the go to start a talk for this need?
read the logs', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_d6ce1bd7-5f93-467e-aacb-b71934582600', NULL, 1798094299673, 1, 1798094299541);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (6, 'S4', 'go', 3, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_828f7696-c086-4a85-bc45-69cfd4e945bb', NULL, 1798094300603, 1, 1798094300397);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (7, 'S4', 'go', 4, 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'other', '', 'question', NULL, 'Give the go to plan other (q.md, revision fffc0bcaffa8)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_7d460f2d-a2f9-405b-8483-570eb61b591d', NULL, 1798094303046, 1, 1798094302909);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (8, 'S4', 'go', NULL, NULL, 'read the logs', 'talk', 'question', NULL, 'Give the go to start a talk for this need?
read the logs', '[["Give the go (Recommended)","go","One session may be started for this need."],["Not now",null,"Nothing starts, and a go already given for this need allows nothing."]]', 'asked', NULL, NULL, 0, NULL, NULL, NULL, 1, 1798094303250);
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
INSERT INTO instruction ("id", "words", "scope", "targets", "blocks", "ends", "state", "gate", "session", "at") VALUES (1, 'no push tonight', 'repo', '["/tmp/jorch-fixture/first/repo"]', 'push', NULL, 'active', 3, 'S1', 1798094298273);
CREATE TABLE acknowledgement (
  instruction INTEGER NOT NULL REFERENCES instruction, session TEXT NOT NULL REFERENCES session,
  acknowledged_at INTEGER, refused_at INTEGER, PRIMARY KEY (instruction, session)
) STRICT;
INSERT INTO acknowledgement ("instruction", "session", "acknowledged_at", "refused_at") VALUES (1, 'S1', 1798094298382, NULL);
CREATE TABLE handover (
  id INTEGER PRIMARY KEY, outgoing TEXT NOT NULL REFERENCES session, outgoing_attempt INTEGER NOT NULL,
  incoming TEXT NOT NULL UNIQUE REFERENCES session, note TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'transferred', 'given-up')), reason TEXT, -- why it is given up
  at INTEGER, deadline INTEGER NOT NULL, stopping INTEGER, -- when the stop of the former session of a run began
  ended_at INTEGER, lapsed TEXT NOT NULL DEFAULT '[]' -- JSON: the gates that its transfer has lapsed, which keep no time of it
) STRICT;
CREATE UNIQUE INDEX one_active_lease ON lease ((1)) WHERE state IN ('active', 'handing-over');
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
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
