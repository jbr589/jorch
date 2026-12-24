-- A registry of schema 3 (increment 2b), made by its own code with its fake harness: one whole run from the go to the closure,
-- with a note on its plan and a request with its answer, then an instruction acknowledged and a talk still alive, dumped to SQL,
-- the temporary folder and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('2fe671e0', 3, '0.0.0');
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
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT, noted INTEGER) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 1, NULL, NULL, '{"pid":3948628,"starttime":69735443,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'bf7901fa-7ba3-456b-8ea0-af850c22df53', 'manual', 0, 0, '[]', NULL, NULL, 'H', 3, NULL, 1798054620994, 1798054620855, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted") VALUES ('S2', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":3950777,"starttime":69735536,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'b2bc633d-131b-4f08-98ec-14b69d3ab2dc', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 3, NULL, NULL, 1798054618956, NULL, 1798054619158, NULL, 1);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted") VALUES ('S3', 'CHAT', '/tmp/jorch-fixture/repo', 'talk', 'active', 1, NULL, NULL, '{"pid":3957724,"starttime":69735825,"boot_id":"00000000-0000-0000-0000-000000000000"}', '6da92119-4107-4e57-af64-539bee8c7290', 'manual', 0, 0, '[]', NULL, NULL, 'H', 3, NULL, 1798054620695, 1798054620540, NULL, NULL, NULL, NULL);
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
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', 'bf7901fa-7ba3-456b-8ea0-af850c22df53', '/tmp/jorch-fixture/state/fake/bf7901fa-7ba3-456b-8ea0-af850c22df53.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', 'b2bc633d-131b-4f08-98ec-14b69d3ab2dc', '/tmp/jorch-fixture/state/fake/b2bc633d-131b-4f08-98ec-14b69d3ab2dc.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', '6da92119-4107-4e57-af64-539bee8c7290', '/tmp/jorch-fixture/state/fake/6da92119-4107-4e57-af64-539bee8c7290.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '07df9a934b794eff2a9d09596b6ef279e29cc0d94c35f6529721a0abd75449dd');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', 'fce5260dcefcac326461e88e42938f5099d5ad7ca8113b06390da092f49123a9');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', 'f229126448c5d7191c8525ba2c854dd79c5a15a486506a451b99273f3a68fce4');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', 'c96b64c9f1efe0b734d7cc6477e0a16545801bb7', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', '7783bcd126d59b415a087d0180bccced2ddc8420', 'owned');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, 'c96b64c9f1efe0b734d7cc6477e0a16545801bb7', '681c97892f601fa3304d749982ef1fccbafd6a53', '{"681c97892f601fa3304d749982ef1fccbafd6a53":{"green":true}}', 1798054617925, 1798054618147);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S2', 1, 'done', '{"Verdict":"done","Integration":"c96b64c9f1efe0b734d7cc6477e0a16545801bb7..7783bcd126d59b415a087d0180bccced2ddc8420","SHA":"681c97892f601fa3304d749982ef1fccbafd6a53","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798054618831);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798054616909, 1, 1798054617404, 1, 1798054620856, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S2', 'request', 'Q1', NULL, 'Q1, a question from MAIN:
  > where are you?
Next: answer before 2026-12-23T20:36:57.652Z: jorch answer 1 --file <text>', 1, 1798054617652, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'answer', 'Q1', NULL, 'hello (S2) answers Q1, the question that MAIN asked:
  > almost done
Next: take it into account; if a choice is left to the human, ask its gate', 0, 1798054617764, 1, 1798054619340, 1, 1798054620856, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (4, 'S0', 'report', 'S2', NULL, 'S2 reports done (report 1, OK)
Next: jorch close S2', 1, 1798054618832, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (5, 'S1', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > say nothing more than what is asked
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 1, 1798054619779, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (6, 'S0', 'gate-decided', 'G2', NULL, 'G2 (instruction, S1): "Confirm it (Recommended)"
Next: I1 is in force', 0, 1798054619779, 1, 1798054620744, 1, 1798054620856, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (7, 'S3', 'instruction', 'I1', NULL, 'the human has restricted the work, instruction I1:
  > say nothing more than what is asked
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.
Next: keep to it, then jorch ack I1: until then jorch refuses your new work', 0, 1798054619904, 0, NULL, NULL, 1798054619904, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798054616111, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798054616169, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798054616255, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798054616378, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798054616445, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798054616505, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798054616630, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798054616751, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798054616797, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798054616909, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798054617040, 'S1', 1, 'launch', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798054617108, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798054617194, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798054617315, 'S2', 1, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798054617359, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798054617405, 'S1', 1, 'deliver', 'S1', '[1]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798054617490, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798054617542, 'H', NULL, 'note', '1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798054617652, 'S1', 1, 'request', 'Q1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798054617764, 'S2', 1, 'answer', 'Q1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798054617823, 'S2', 1, 'deliver', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798054617925, 'S2', 1, 'task-start', 'c96b64c9f1efe0b734d7cc6477e0a16545801bb7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798054618077, 'S2', 1, 'task-check', '681c97892f601fa3304d749982ef1fccbafd6a53', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798054618147, 'S2', 1, 'task-checked', '681c97892f601fa3304d749982ef1fccbafd6a53', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798054618276, 'S2', 1, 'integrate', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798054618366, 'S2', 1, 'prepared', 'S2', '{"expected":"c96b64c9f1efe0b734d7cc6477e0a16545801bb7","merge":"7783bcd126d59b415a087d0180bccced2ddc8420"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798054618532, 'S2', 1, 'prepared', 'S2', '{"expected":"c96b64c9f1efe0b734d7cc6477e0a16545801bb7","merge":"7783bcd126d59b415a087d0180bccced2ddc8420"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798054618588, 'S2', 1, 'integrated', 'S2', '{"expected":"c96b64c9f1efe0b734d7cc6477e0a16545801bb7","merge":"7783bcd126d59b415a087d0180bccced2ddc8420"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798054618832, 'S2', 1, 'report', 'S2', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798054618956, 'S2', 1, 'Stop', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798054619158, 'S1', 1, 'close', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798054619203, 'T', NULL, 'removing', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798054619295, 'T', NULL, 'removed', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798054619341, 'S1', 1, 'deliver', 'S1', '[3]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798054619429, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798054619517, 'S1', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798054619619, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798054619659, 'S1', 1, 'gate-answer', 'G2', '[{"gate":"G2","answered":"Confirm it (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798054619779, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798054619905, 'H', NULL, 'talk', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798054619989, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (42, 1798054620095, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (43, 1798054620300, 'S3', 1, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (44, 1798054620355, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (45, 1798054620412, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (46, 1798054620541, 'S3', 1, 'Stop', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (47, 1798054620651, 'S1', 1, 'handled', 'I1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (48, 1798054620703, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (49, 1798054620745, 'S1', 1, 'deliver', 'S1', '[6]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (50, 1798054620856, 'S1', 1, 'Stop', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (51, 1798054621001, 'T', NULL, 'observed', NULL, NULL);
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S2', 1, 'integrated', NULL, NULL, '681c97892f601fa3304d749982ef1fccbafd6a53', 'c96b64c9f1efe0b734d7cc6477e0a16545801bb7', '7783bcd126d59b415a087d0180bccced2ddc8420', '{"review":{"file":"/tmp/jorch-fixture/state/out/S2/review.md","verdict":"Verdict: no finding, commit 681c97892f601fa3304d749982ef1fccbafd6a53"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798054618276);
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
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (1, 'S1', 'go', 1, 'af0aa5ce20b78f92716ceb8ca96cd4df957903e9', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision af0aa5ce20b7)?', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_393458e7-da7f-42ae-89ce-2b2c8baaacd0', NULL, 1798054616797, 1, 1798054616629);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at") VALUES (2, 'S1', 'instruction', NULL, NULL, 'say nothing more than what is asked', '{"scope":"all","targets":"[]","blocks":"none","ends":null}', 'question', NULL, 'Confirm this instruction?
  > say nothing more than what is asked
Applies to every session, MAIN included. Blocks nothing: it is to be read and acknowledged. Ends when the human lifts it.', '[["Confirm it (Recommended)","activate","jorch refuses what it blocks, until it ends or you lift it."],["Not now",null,"Nothing is restricted."]]', 'decided', 'Confirm it (Recommended)', 'activate', 0, 'toolu_b3c47401-47e1-4ef9-b900-d2ec46996ec9', NULL, 1798054619659, 1, 1798054619517);
CREATE TABLE request (
  id INTEGER PRIMARY KEY, sender TEXT NOT NULL, addressee TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('question', 'act')), text TEXT NOT NULL,
  repo TEXT NOT NULL REFERENCES repo, object TEXT, revision TEXT, -- the revision, when the answer holds for it alone
  seen TEXT, -- the trunk commit at which that revision was last found
  follows INTEGER REFERENCES request, deadline INTEGER NOT NULL, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1)),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'answered', 'withdrawn', 'lapsed')),
  answer TEXT, reason TEXT, at INTEGER, ended_at INTEGER -- the reason of a lapse
) STRICT;
INSERT INTO request ("id", "sender", "addressee", "type", "text", "repo", "object", "revision", "seen", "follows", "deadline", "signalled", "state", "answer", "reason", "at", "ended_at") VALUES (1, 'S0', 'S2', 'question', 'where are you?', '/tmp/jorch-fixture/repo', NULL, NULL, NULL, NULL, 1798058217652, 0, 'answered', 'almost done', NULL, 1798054617652, 1798054617764);
CREATE TABLE note (id INTEGER PRIMARY KEY, author TEXT NOT NULL, text TEXT NOT NULL, at INTEGER) STRICT;
INSERT INTO note ("id", "author", "text", "at") VALUES (1, 'H', 'the greeting is in one word', 1798054617542);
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
INSERT INTO instruction ("id", "words", "scope", "targets", "blocks", "ends", "state", "gate", "session", "at") VALUES (1, 'say nothing more than what is asked', 'all', '[]', 'none', NULL, 'active', 2, 'S1', 1798054619778);
CREATE TABLE acknowledgement (
  instruction INTEGER NOT NULL REFERENCES instruction, session TEXT NOT NULL REFERENCES session,
  acknowledged_at INTEGER, refused_at INTEGER, PRIMARY KEY (instruction, session)
) STRICT;
INSERT INTO acknowledgement ("instruction", "session", "acknowledged_at", "refused_at") VALUES (1, 'S1', 1798054620651, NULL);
CREATE UNIQUE INDEX one_active_lease ON lease (state) WHERE state = 'active';
CREATE UNIQUE INDEX one_live_run ON run (plan) WHERE live = 1;
CREATE UNIQUE INDEX one_owner ON worktree (path) WHERE state <> 'removed';
CREATE UNIQUE INDEX one_open_integration ON integration (session) WHERE state IN ('requested', 'prepared');
CREATE UNIQUE INDEX one_open_gate ON gate (session, type, target, subject) WHERE state = 'asked';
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
