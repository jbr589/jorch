-- A registry of schema 4 (the payer), made by its own code with its fake harness: an orchestrator replaced by one that a key pays,
-- a whole run from the go to the closure, with a note on its plan and a request with its answer, an instruction acknowledged, and a
-- talk still alive that has asked its closure, dumped to SQL, the temporary folder and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('a6a5b611', 4, '0.0.0');
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL) STRICT;
INSERT INTO repo ("path", "trunk") VALUES ('/tmp/jorch-fixture/repo', 'dev');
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
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT, noted INTEGER, key_file TEXT) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'closed', 2, NULL, NULL, NULL, '3924b43c-9e5c-4b17-afda-59313b027ea8', 'manual', 1, 1, NULL, NULL, NULL, 'H', 4, NULL, NULL, 1798059712448, NULL, 1798059712488, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S2', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 3, NULL, NULL, '{"pid":3858428,"starttime":70211363,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'c781031b-be47-432a-bd90-d7fb3026d753', 'manual', 0, 0, '[]', NULL, NULL, 'H', 4, NULL, NULL, 1798059718560, NULL, NULL, NULL, NULL, '/tmp/jorch-fixture/key');
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S3', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":3858749,"starttime":70211439,"boot_id":"00000000-0000-0000-0000-000000000000"}', '056405de-396d-40eb-9125-132db03efe60', 'manual', 0, 0, '[]', NULL, NULL, 'S2', 4, NULL, NULL, 1798059717160, NULL, 1798059717286, NULL, 1, '/tmp/jorch-fixture/key');
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file") VALUES ('S4', 'CHAT', '/tmp/jorch-fixture/repo', 'talk', 'reported', 1, NULL, NULL, '{"pid":3859492,"starttime":70211660,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'ac5756f0-4c32-481b-b026-550117853ce7', 'manual', 0, 0, '[]', NULL, NULL, 'H', 4, NULL, NULL, 1798059718488, NULL, NULL, NULL, NULL, '/tmp/jorch-fixture/key');
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'closed');
INSERT INTO lease ("id", "session", "state") VALUES (2, 'S2', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 1, 'S3', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.0.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', '3924b43c-9e5c-4b17-afda-59313b027ea8', '/tmp/jorch-fixture/state/fake/3924b43c-9e5c-4b17-afda-59313b027ea8.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', 'c781031b-be47-432a-bd90-d7fb3026d753', '/tmp/jorch-fixture/state/fake/c781031b-be47-432a-bd90-d7fb3026d753.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', '056405de-396d-40eb-9125-132db03efe60', '/tmp/jorch-fixture/state/fake/056405de-396d-40eb-9125-132db03efe60.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S4', 'ac5756f0-4c32-481b-b026-550117853ce7', '/tmp/jorch-fixture/state/fake/ac5756f0-4c32-481b-b026-550117853ce7.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '2a8c87cb0bf27d28afca449986513f72bd180159563dde34bb02bc08111d52a2');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', 'ef03863b868035a2eece911cd5db057ff2b51cd74c6c02bda1061c83d75b4feb');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', 'd5f2df52bd9d4c2c35197bcbcd5eeaaae8af0e9e2afe0e51a70c4b8ff0beac07');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (4, 'S4', '2b6f7264575254b8f1867c8477b980c3a1dbe890d674dccd2b486ad470863edb');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', 'a98d4d6de48f9e226fb9bff890ef934f260c7cc3', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S4', '/tmp/jorch-fixture/state/worktrees/S4', 'S4', '91e978cf9d1c44081f976f76054ad6c3ab631453', 'owned');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, 'a98d4d6de48f9e226fb9bff890ef934f260c7cc3', '16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93', '{"16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93":{"green":true}}', 1798059716406, 1798059716585);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S3', 1, 'done', '{"Verdict":"done","Integration":"a98d4d6de48f9e226fb9bff890ef934f260c7cc3..91e978cf9d1c44081f976f76054ad6c3ab631453","SHA":"16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798059717081);
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (2, 'S4', 1, 'done', '{"Verdict":"done","Integration":"n/a","SHA":"n/a","Open points":"none","Frictions":"none","Review":"n/a","Tests":"n/a"}', 'talked', 0, 'OK', '[]', 1, 1798059718347);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S2): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798059713112, 1, 1798059716019, 3, 1798059718560, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S3', 'request', 'Q1', NULL, 'Q1, a question from MAIN:
  > which port?
Next: answer before 2026-12-23T22:01:56.207Z: jorch answer 1 --file <text>', 1, 1798059716208, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'answer', 'Q1', NULL, 'hello (S3) answers Q1, the question that MAIN asked:
  > 8080
Next: take it into account; if a choice is left to the human, ask its gate', 0, 1798059716284, 1, 1798059717404, 3, 1798059718560, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (4, 'S0', 'report', 'S3', NULL, 'S3 reports done (report 1, OK)
Next: jorch close S3', 1, 1798059717081, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (5, 'S2', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > no work on the parser tonight
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 1, 1798059717708, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (6, 'S0', 'gate-decided', 'G2', NULL, 'G2 (instruction, S2): "Confirm it (Recommended)"
Next: I1 is in force', 0, 1798059717708, 1, 1798059717800, 3, 1798059718560, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (7, 'S4', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > no work on the parser tonight
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 1, 1798059717884, 0, NULL, NULL, 1798059717884, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (8, 'S0', 'report', 'S4', NULL, 'S4 reports done (report 1, OK)
Next: nothing: the session asks the human for its closure', 0, 1798059718347, 0, NULL, NULL, 1798059718560, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (9, 'S4', 'gate-unanswered', 'G3', NULL, 'G3 (closure) has no answer
Next: ask G3 again, once: the same jorch gate ask, then pass what it prints to the question tool, unchanged', 0, 1798059718489, 0, NULL, NULL, 1798059718489, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798059712156, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798059712194, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798059712260, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798059712361, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798059712403, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798059712448, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798059712491, 'H', NULL, 'start', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798059712540, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798059712606, 'S2', 3, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798059712709, 'S2', 3, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798059712747, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798059712792, 'S2', 3, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798059712898, 'S2', 3, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798059712982, 'S2', 3, 'PostToolUse', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798059713032, 'S2', 3, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798059713112, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798059713231, 'S2', 3, 'launch', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798059713280, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798059713372, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798059715915, 'S3', 1, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798059715977, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798059716020, 'S2', 3, 'deliver', 'S2', '[1]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798059716088, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798059716124, 'H', NULL, 'note', '1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798059716208, 'S2', 3, 'request', 'Q1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798059716284, 'S3', 1, 'answer', 'Q1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798059716318, 'S3', 1, 'deliver', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798059716406, 'S3', 1, 'task-start', 'a98d4d6de48f9e226fb9bff890ef934f260c7cc3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798059716522, 'S3', 1, 'task-check', '16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798059716585, 'S3', 1, 'task-checked', '16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798059716682, 'S3', 1, 'integrate', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798059716743, 'S3', 1, 'prepared', 'S3', '{"expected":"a98d4d6de48f9e226fb9bff890ef934f260c7cc3","merge":"91e978cf9d1c44081f976f76054ad6c3ab631453"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798059716868, 'S3', 1, 'prepared', 'S3', '{"expected":"a98d4d6de48f9e226fb9bff890ef934f260c7cc3","merge":"91e978cf9d1c44081f976f76054ad6c3ab631453"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798059716896, 'S3', 1, 'integrated', 'S3', '{"expected":"a98d4d6de48f9e226fb9bff890ef934f260c7cc3","merge":"91e978cf9d1c44081f976f76054ad6c3ab631453"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798059717081, 'S3', 1, 'report', 'S3', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798059717160, 'S3', 1, 'Stop', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798059717286, 'S2', 3, 'close', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798059717310, 'T', NULL, 'removing', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798059717371, 'T', NULL, 'removed', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798059717404, 'S2', 3, 'deliver', 'S2', '[3]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798059717466, 'S2', 3, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (42, 1798059717536, 'S2', 3, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (43, 1798059717605, 'S2', 3, 'PostToolUse', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (44, 1798059717629, 'S2', 3, 'gate-answer', 'G2', '[{"gate":"G2","answered":"Confirm it (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (45, 1798059717708, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (46, 1798059717776, 'S2', 3, 'handled', 'I1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (47, 1798059717800, 'S2', 3, 'deliver', 'S2', '[6]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (48, 1798059717884, 'H', NULL, 'talk', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (49, 1798059717931, 'T', NULL, 'opening', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (50, 1798059718000, 'S4', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (51, 1798059718116, 'S4', 1, 'SessionStart', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (52, 1798059718156, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (53, 1798059718196, 'S4', 1, 'UserPromptSubmit', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (54, 1798059718273, 'S4', 1, 'handled', 'I1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (55, 1798059718347, 'S4', 1, 'report', 'S4', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (56, 1798059718416, 'S4', 1, 'gate-ask', 'G3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (57, 1798059718489, 'S4', 1, 'Stop', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (58, 1798059718560, 'S2', 3, 'Stop', 'S2', NULL);
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S3', 1, 'integrated', NULL, NULL, '16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93', 'a98d4d6de48f9e226fb9bff890ef934f260c7cc3', '91e978cf9d1c44081f976f76054ad6c3ab631453', '{"review":{"file":"/tmp/jorch-fixture/state/out/S3/review.md","verdict":"Verdict: no finding, commit 16c7b7d1a857d2ca2a13eeab73de9f59a1f62b93"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798059716682);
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
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (1, 'S2', 'go', 1, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_4afaeb5c-999c-4531-a25a-a67e68bcc26c', NULL, 1798059713032, 1, 1798059712898);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (2, 'S2', 'instruction', NULL, NULL, 'no work on the parser tonight', '{"scope":"all","targets":"[]","blocks":"none","ends":null}', 'question', NULL, 'Confirm this instruction?
  > no work on the parser tonight
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.', '[["Confirm it (Recommended)","activate","jorch refuses what it blocks, until it ends or you lift it."],["Not now",null,"Nothing is restricted."]]', 'decided', 'Confirm it (Recommended)', 'activate', 0, 'toolu_a4ff9369-bc55-4849-b570-79fcd0c47321', NULL, 1798059717629, 1, 1798059717536);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (3, 'S4', 'closure', NULL, NULL, 'S4', '', 'question', NULL, 'Close session S4?', '[["Close it (Recommended)","close","Its worktree goes, ignored files too; with work that is not merged, all is kept."],["Keep it open",null,"The session goes on, and its report will have to be filed again."]]', 'asked', NULL, NULL, 0, NULL, NULL, NULL, 1, 1798059718415);
CREATE TABLE request (
  id INTEGER PRIMARY KEY, sender TEXT NOT NULL, addressee TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('question', 'act')), text TEXT NOT NULL,
  repo TEXT NOT NULL REFERENCES repo, object TEXT, revision TEXT, -- the revision, when the answer holds for it alone
  seen TEXT, -- the trunk commit at which that revision was last found
  follows INTEGER REFERENCES request, deadline INTEGER NOT NULL, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'withdrawn', 'lapsed')),
  answer TEXT, reason TEXT, at INTEGER, ended_at INTEGER -- the reason of a lapse
) STRICT;
INSERT INTO request ("id", "sender", "addressee", "type", "text", "repo", "object", "revision", "seen", "follows", "deadline", "signalled", "state", "answer", "reason", "at", "ended_at") VALUES (1, 'S0', 'S3', 'question', 'which port?', '/tmp/jorch-fixture/repo', NULL, NULL, NULL, NULL, 1798063316207, 0, 'answered', '8080', NULL, 1798059716207, 1798059716284);
CREATE TABLE note (id INTEGER PRIMARY KEY, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER) STRICT;
INSERT INTO note ("id", "author", "text", "at") VALUES (1, 'H', 'the port is taken', 1798059716124);
CREATE TABLE note_plan (
  note INTEGER NOT NULL REFERENCES note, plan INTEGER NOT NULL REFERENCES plan, PRIMARY KEY (note, plan)
) STRICT;
INSERT INTO note_plan ("note", "plan") VALUES (1, 1);
CREATE TABLE instruction (
  id INTEGER PRIMARY KEY, words TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'repo', 'plans')),
  targets TEXT NOT NULL DEFAULT '[]', -- JSON: the path of the repository, or the numbers of the plans
  blocks TEXT NOT NULL CHECK (blocks IN ('launch', 'integration', 'push', 'all', 'none')),
  ends INTEGER, -- null: until lifted
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'lifted', 'expired')),
  gate INTEGER NOT NULL REFERENCES gate, session TEXT NOT NULL REFERENCES session, at INTEGER
) STRICT;
INSERT INTO instruction ("id", "words", "scope", "targets", "blocks", "ends", "state", "gate", "session", "at") VALUES (1, 'no work on the parser tonight', 'all', '[]', 'none', NULL, 'active', 2, 'S2', 1798059717707);
CREATE TABLE acknowledgement (
  instruction INTEGER NOT NULL REFERENCES instruction, session TEXT NOT NULL REFERENCES session,
  acknowledged_at INTEGER, refused_at INTEGER, PRIMARY KEY (instruction, session)
) STRICT;
INSERT INTO acknowledgement ("instruction", "session", "acknowledged_at", "refused_at") VALUES (1, 'S2', 1798059717776, NULL);
INSERT INTO acknowledgement ("instruction", "session", "acknowledged_at", "refused_at") VALUES (1, 'S4', 1798059718273, NULL);
CREATE UNIQUE INDEX one_active_lease ON lease (state) WHERE state = 'active';
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
CREATE UNIQUE INDEX one_open_integration ON integration (session) WHERE state IN ('requested', 'prepared');
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE TRIGGER gate_asked AFTER INSERT ON gate WHEN NEW.asked_at IS NULL AND true BEGIN
  UPDATE gate SET asked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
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
    AND (session = NEW.address OR type = 'arbitration' AND target = NEW.address);
  UPDATE notice SET handled = 1 WHERE recipient = NEW.address;
  UPDATE session SET holder = NULL, deadline = NULL, closed_at = ifnull(closed_at, CAST(unixepoch('subsec') * 1000 AS INTEGER)) WHERE address = NEW.address;
END;
CREATE TRIGGER task_ended AFTER UPDATE OF state ON task WHEN NEW.ended_at IS NULL AND (NEW.state = 'done' OR NEW.failures > 1) BEGIN
  UPDATE task SET ended_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER task_started AFTER UPDATE OF state ON task WHEN NEW.started_at IS NULL AND NEW.state = 'running' BEGIN
  UPDATE task SET started_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
