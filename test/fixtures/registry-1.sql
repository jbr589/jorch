-- A registry written by the released increment 1 (schema 1), made by its own code: `git archive` of that release, driven with
-- its fake harness (a go gate that lapses, then one whole run from the go to the closure, the last notice of the go unhandled),
-- then dumped to SQL, with the temporary folder and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('9deaccbe', 1, '0.0.0');
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL) STRICT;
INSERT INTO repo ("path", "trunk") VALUES ('/tmp/jorch-fixture/repo', 'dev');
CREATE TABLE plan (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL REFERENCES repo, name TEXT NOT NULL, path TEXT NOT NULL,
  revision TEXT, -- the authorized one; kept as history without a go
  state TEXT NOT NULL DEFAULT 'no go' CHECK (state IN ('no go', 'queued', 'running', 'done', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 5, -- starts used since the go, and allowed by it
  UNIQUE (repo, name)
) STRICT;
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (1, '/tmp/jorch-fixture/repo', 'other', 'q.md', NULL, 'no go', 0, 5);
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (2, '/tmp/jorch-fixture/repo', 'hello', 'p.md', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'done', 1, 5);
CREATE TABLE session (
  address TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL REFERENCES repo,
  type TEXT NOT NULL CHECK (type IN ('framing', 'run', 'talk', 'orchestrator')),
  state TEXT NOT NULL DEFAULT 'launched' CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')),
  attempt INTEGER NOT NULL DEFAULT 0, holder TEXT, deadline INTEGER,
  process TEXT, -- of the harness, recorded by the claim of its window
  harness_id TEXT, permission_mode TEXT, interactive INTEGER NOT NULL DEFAULT 0 CHECK (interactive IN (0, 1)),
  turn INTEGER CHECK (turn IN (0, 1)), background TEXT -- NULL: the harness has not said, so unknown
) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 1, NULL, NULL, '{"pid":3451614,"starttime":59201340,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'f3c4d59b-e9bc-4990-8a2a-dd58e405e206', 'manual', 0, 1, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background") VALUES ('S2', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":3451811,"starttime":59201393,"boot_id":"00000000-0000-0000-0000-000000000000"}', '2912d95d-a72c-4b85-b97f-bd54a914ffb4', 'manual', 0, 0, '[]');
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 2, 'S2', 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', '0.0.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', 'f3c4d59b-e9bc-4990-8a2a-dd58e405e206', '/tmp/jorch-fixture/state/fake/f3c4d59b-e9bc-4990-8a2a-dd58e405e206.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', '2912d95d-a72c-4b85-b97f-bd54a914ffb4', '/tmp/jorch-fixture/state/fake/2912d95d-a72c-4b85-b97f-bd54a914ffb4.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '4e6f60c71ab0026092924fba5a3089398cc7b0a58ef81e7d2a4e45df0436e2dd');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', '53161aa7fd0d44f9b094c180a18c3fadc8d6f3aa8c58a5b0b3ba6070918d3dc8');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', '178926a6176c17d61ed07b97499506ffb20d006a', 'removed');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results") VALUES (1, 'done', NULL, NULL, 0, '178926a6176c17d61ed07b97499506ffb20d006a', 'c667c141138bfaa1b0fe903d6314e6c5e496e5ac', '{"c667c141138bfaa1b0fe903d6314e6c5e496e5ac":{"green":true}}');
CREATE TABLE gate (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, type TEXT NOT NULL
    CHECK (type IN ('go', 'arbitration', 'green-light', 'acceptance', 'publication', 'closure')),
  plan INTEGER NOT NULL REFERENCES plan, revision TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'decided', 'lapsed')),
  answer TEXT, decision TEXT, -- the label chosen, and the act it allows: NULL when it allows none
  executed INTEGER NOT NULL DEFAULT 0 CHECK (executed IN (0, 1)), tool_use TEXT, note TEXT, decided_at INTEGER
) STRICT;
INSERT INTO gate ("id", "session", "type", "plan", "revision", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at") VALUES (1, 'S1', 'go', 1, 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'Give the go to plan other (q.md, revision fffc0bcaffa8)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'lapsed', NULL, NULL, 0, NULL, NULL, NULL);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at") VALUES (2, 'S1', 'go', 2, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_28f6f939-6575-4fa4-9375-fdf067a59bdc', NULL, 1797943187110);
CREATE TABLE integration (
  id INTEGER PRIMARY KEY, run INTEGER NOT NULL REFERENCES run, state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT
) STRICT;
INSERT INTO integration ("id", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence") VALUES (1, 1, 'integrated', NULL, NULL, 'c667c141138bfaa1b0fe903d6314e6c5e496e5ac', '178926a6176c17d61ed07b97499506ffb20d006a', 'b3759311dd53e9b536bdc7d79b59834ea7580891', '{"review":{"file":"/tmp/jorch-fixture/state/out/S2/review.md","verdict":"Verdict: no finding, commit c667c141138bfaa1b0fe903d6314e6c5e496e5ac"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}');
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged") VALUES (1, 'S2', 1, 'done', '{"Verdict":"done","Integration":"178926a6176c17d61ed07b97499506ffb20d006a..b3759311dd53e9b536bdc7d79b59834ea7580891","SHA":"c667c141138bfaa1b0fe903d6314e6c5e496e5ac","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled") VALUES (1, 'S0', 'gate-lapsed', 'G1', NULL, 'G1 (go) has lapsed: q.md has changed on dev
Next: if the question still stands, ask it again with jorch gate ask', 1);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled") VALUES (2, 'S0', 'gate-decided', 'G2', NULL, 'G2 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled") VALUES (3, 'S0', 'report', 'S2', NULL, 'S2 reports done (report 1, OK)
Next: jorch close S2', 1);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1797943186649, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1797943186667, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1797943186707, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1797943186775, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1797943186819, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1797943186892, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1797943186946, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1797943186968, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","refused":["revision-changed","q.md has changed on dev"]}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1797943187054, 'S1', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1797943187094, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1797943187110, 'S1', 1, 'gate-answer', 'G2', '[{"gate":"G2","decided":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1797943187171, 'S1', 1, 'launch', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1797943187198, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1797943187246, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1797943187318, 'S2', 1, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1797943187364, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1797943187464, 'S1', 1, 'handled', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1797943187525, 'S2', 1, 'task-start', '178926a6176c17d61ed07b97499506ffb20d006a', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1797943187602, 'S2', 1, 'task-check', 'c667c141138bfaa1b0fe903d6314e6c5e496e5ac', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1797943187630, 'S2', 1, 'task-checked', 'c667c141138bfaa1b0fe903d6314e6c5e496e5ac', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1797943187683, 'S2', 1, 'integrate', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1797943187727, 'S2', 1, 'prepared', 'S2', '{"expected":"178926a6176c17d61ed07b97499506ffb20d006a","merge":"b3759311dd53e9b536bdc7d79b59834ea7580891"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1797943187830, 'S2', 1, 'prepared', 'S2', '{"expected":"178926a6176c17d61ed07b97499506ffb20d006a","merge":"b3759311dd53e9b536bdc7d79b59834ea7580891"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1797943187849, 'S2', 1, 'integrated', 'S2', '{"expected":"178926a6176c17d61ed07b97499506ffb20d006a","merge":"b3759311dd53e9b536bdc7d79b59834ea7580891"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1797943187986, 'S2', 1, 'report', 'S2', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1797943188031, 'S2', 1, 'Stop', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1797943188896, 'S1', 1, 'close', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1797943188931, 'T', NULL, 'removed', 'S2', NULL);
CREATE UNIQUE INDEX one_active_lease ON lease (state) WHERE state = 'active';
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, plan) WHERE state = 'asked';
CREATE UNIQUE INDEX one_open_integration ON integration (run) WHERE state IN ('requested', 'prepared');
CREATE TRIGGER session_closed AFTER UPDATE OF state ON session WHEN NEW.state = 'closed' BEGIN
  UPDATE run SET live = 0 WHERE session = NEW.address;
  UPDATE lease SET state = 'closed' WHERE session = NEW.address;
  UPDATE gate SET state = 'lapsed' WHERE session = NEW.address AND state = 'asked';
  UPDATE session SET holder = NULL, deadline = NULL WHERE address = NEW.address;
END;
