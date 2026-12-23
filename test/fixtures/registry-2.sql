-- A registry written by the released increment 5 (schema 2), made by its own code with its fake harness: one whole run from the
-- go to the closure, then a talk still alive with an arbitration decided, dumped to SQL, the temporary folder and the boot id
-- replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('5425f5fd', 2, '0.0.0');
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
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 1, NULL, NULL, '{"pid":1708624,"starttime":66719670,"boot_id":"00000000-0000-0000-0000-000000000000"}', '95696756-a7e3-4243-acd0-6001d1e7fc4f', 'manual', 0, 0, '[]', NULL, NULL, 'H', 2, NULL, NULL, 1798023392641, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept") VALUES ('S2', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":1708791,"starttime":66719726,"boot_id":"00000000-0000-0000-0000-000000000000"}', '88c4c1a6-75ff-45a5-abf8-ee3581ada513', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 2, NULL, NULL, 1798023391809, NULL, 1798023391917, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept") VALUES ('S3', 'CHAT', '/tmp/jorch-fixture/repo', 'talk', 'active', 1, NULL, NULL, '{"pid":1709242,"starttime":66719860,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'b67591ff-7aa2-421a-bbac-4d725c45b9ce', 'manual', 0, 0, '[]', NULL, NULL, 'H', 2, NULL, NULL, 1798023392580, NULL, NULL, NULL);
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 1, 'S2', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.0.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', '95696756-a7e3-4243-acd0-6001d1e7fc4f', '/tmp/jorch-fixture/state/fake/95696756-a7e3-4243-acd0-6001d1e7fc4f.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', '88c4c1a6-75ff-45a5-abf8-ee3581ada513', '/tmp/jorch-fixture/state/fake/88c4c1a6-75ff-45a5-abf8-ee3581ada513.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', 'b67591ff-7aa2-421a-bbac-4d725c45b9ce', '/tmp/jorch-fixture/state/fake/b67591ff-7aa2-421a-bbac-4d725c45b9ce.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', 'cbf6c4ed0497b9262f284064582a2f75b1ed504df3a941ef57f7c2ec03454036');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', 'e9e1236bed7c7ea485ee78fedec756ab3d0028a94de52b0e261c39a1c4d9ee60');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', '2a7caaf1e2acaf3611b7c127d6bd9ca98c5141bd26d6fef199a4f9f81d520eba');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', '2a8f4e825e02fadb50b3ecf95b8564759caec2e9', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', '0c9696f4e6d439570632dbc59297d381c4977291', 'owned');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, '2a8f4e825e02fadb50b3ecf95b8564759caec2e9', '97fe4cec03abc7184e014bad6ca8ecd0c05b0110', '{"97fe4cec03abc7184e014bad6ca8ecd0c05b0110":{"green":true}}', 1798023391123, 1798023391269);
CREATE TABLE "gate" (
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
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (1, 'S1', 'go', 1, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_170e908e-af76-466f-b692-a8ba4c558bd5', NULL, 1798023390561, 1, 1798023390469);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (2, 'S3', 'arbitration', NULL, NULL, 'S3', 'port', 'question', NULL, 'Which port?', '[["80 (Recommended)",null,"a"],["8080",null,"b"]]', 'decided', '80 (Recommended)', NULL, 0, 'toolu_1425c7f5-f73e-4e7f-aed0-6945f25106bb', NULL, 1798023392462, 1, 1798023392390);
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S2', 1, 'integrated', NULL, NULL, '97fe4cec03abc7184e014bad6ca8ecd0c05b0110', '2a8f4e825e02fadb50b3ecf95b8564759caec2e9', '0c9696f4e6d439570632dbc59297d381c4977291', '{"review":{"file":"/tmp/jorch-fixture/state/out/S2/review.md","verdict":"Verdict: no finding, commit 97fe4cec03abc7184e014bad6ca8ecd0c05b0110"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798023391349);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S2', 1, 'done', '{"Verdict":"done","Integration":"2a8f4e825e02fadb50b3ecf95b8564759caec2e9..0c9696f4e6d439570632dbc59297d381c4977291","SHA":"97fe4cec03abc7184e014bad6ca8ecd0c05b0110","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798023391744);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798023390628, 1, 1798023390986, 1, 1798023392642, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S0', 'report', 'S2', NULL, 'S2 reports done (report 1, OK)
Next: jorch close S2', 1, 1798023391744, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'gate-decided', 'G2', NULL, 'G2 (arbitration, S3): "80 (Recommended)"
Next: nothing to do', 0, 1798023392520, 0, NULL, NULL, 1798023392642, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798023390200, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798023390220, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798023390261, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798023390344, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798023390389, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798023390404, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798023390470, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798023390532, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798023390561, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798023390628, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798023390718, 'S1', 1, 'launch', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798023390768, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798023390830, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798023390931, 'S2', 1, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798023390968, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798023390987, 'S1', 1, 'deliver', 'S1', '[1]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798023391031, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798023391123, 'S2', 1, 'task-start', '2a8f4e825e02fadb50b3ecf95b8564759caec2e9', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798023391231, 'S2', 1, 'task-check', '97fe4cec03abc7184e014bad6ca8ecd0c05b0110', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798023391269, 'S2', 1, 'task-checked', '97fe4cec03abc7184e014bad6ca8ecd0c05b0110', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798023391350, 'S2', 1, 'integrate', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798023391399, 'S2', 1, 'prepared', 'S2', '{"expected":"2a8f4e825e02fadb50b3ecf95b8564759caec2e9","merge":"0c9696f4e6d439570632dbc59297d381c4977291"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798023391530, 'S2', 1, 'prepared', 'S2', '{"expected":"2a8f4e825e02fadb50b3ecf95b8564759caec2e9","merge":"0c9696f4e6d439570632dbc59297d381c4977291"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798023391568, 'S2', 1, 'integrated', 'S2', '{"expected":"2a8f4e825e02fadb50b3ecf95b8564759caec2e9","merge":"0c9696f4e6d439570632dbc59297d381c4977291"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798023391744, 'S2', 1, 'report', 'S2', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798023391809, 'S2', 1, 'Stop', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798023391917, 'S1', 1, 'close', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798023391941, 'T', NULL, 'removing', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798023391992, 'T', NULL, 'removed', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798023392062, 'H', NULL, 'talk', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798023392104, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798023392160, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798023392246, 'S3', 1, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798023392288, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798023392324, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798023392390, 'S3', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798023392448, 'S3', 1, 'PostToolUse', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798023392462, 'S3', 1, 'gate-answer', 'G2', '[{"gate":"G2","answered":"80 (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798023392520, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798023392580, 'S3', 1, 'Stop', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798023392642, 'S1', 1, 'Stop', 'S1', NULL);
CREATE UNIQUE INDEX one_active_lease ON lease (state) WHERE state = 'active';
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
CREATE UNIQUE INDEX one_open_integration ON integration (session) WHERE state IN ('requested', 'prepared');
CREATE TRIGGER gate_asked AFTER INSERT ON gate WHEN NEW.asked_at IS NULL AND true BEGIN
  UPDATE gate SET asked_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER integration_at AFTER INSERT ON integration WHEN NEW.at IS NULL AND true BEGIN
  UPDATE integration SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER notice_at AFTER INSERT ON notice WHEN NEW.at IS NULL AND true BEGIN
  UPDATE notice SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER plan_over AFTER UPDATE OF state ON plan WHEN NEW.state IN ('done', 'abandoned') BEGIN
  UPDATE gate SET state = 'lapsed' WHERE plan = NEW.id AND type <> 'closure' AND state = 'asked'; END;
CREATE TRIGGER report_at AFTER INSERT ON report WHEN NEW.at IS NULL AND true BEGIN
  UPDATE report SET at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE rowid = NEW.rowid;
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
