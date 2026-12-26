-- A registry of schema 6 (several repositories and the level), made by its own code with its fake harness: a whole run from the go to
-- the closure, whose plan has an estimate; a talk abandoned, reopened, then abandoned again; a run handed over, then abandoned, and a
-- second run of its plan up to the closure; a talk whose start failed, without a conversation; a talk still alive. Dumped to SQL, the
-- temporary folder and the boot id replaced.
CREATE TABLE meta (id TEXT PRIMARY KEY, schema INTEGER NOT NULL, tool TEXT NOT NULL) STRICT;
INSERT INTO meta ("id", "schema", "tool") VALUES ('7610ea1e', 6, '0.1.0');
CREATE TABLE repo (path TEXT PRIMARY KEY, trunk TEXT NOT NULL, label TEXT, root TEXT) STRICT;
INSERT INTO repo ("path", "trunk", "label", "root") VALUES ('/tmp/jorch-fixture/repo', 'dev', 'repo', '9fdc522fd1234affb951071de984b071f58271db');
CREATE TABLE plan (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL REFERENCES repo, name TEXT NOT NULL, path TEXT NOT NULL,
  revision TEXT, -- the authorized one; kept as history without a go
  state TEXT NOT NULL DEFAULT 'no go' CHECK (state IN ('no go', 'queued', 'running', 'done', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 5, -- starts used since the go, and allowed by it
  UNIQUE (repo, name)
) STRICT;
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (1, '/tmp/jorch-fixture/repo', 'hello', 'p.md', '5b42c1e1938f53bcf11b9897862ea55936b918b0', 'done', 1, 5);
INSERT INTO plan ("id", "repo", "name", "path", "revision", "state", "attempts", "ceiling") VALUES (2, '/tmp/jorch-fixture/repo', 'other', 'q.md', 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'done', 1, 5);
CREATE TABLE session (
  address TEXT PRIMARY KEY, name TEXT NOT NULL, repo TEXT NOT NULL REFERENCES repo,
  type TEXT NOT NULL CHECK (type IN ('framing', 'run', 'talk', 'orchestrator')),
  state TEXT NOT NULL DEFAULT 'launched' CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')),
  attempt INTEGER NOT NULL DEFAULT 0, holder TEXT, deadline INTEGER,
  process TEXT, -- of the harness, recorded by the claim of its window
  harness_id TEXT, permission_mode TEXT, interactive INTEGER NOT NULL DEFAULT 0 CHECK (interactive IN (0, 1)),
  turn INTEGER CHECK (turn IN (0, 1)), background TEXT -- NULL: the harness has not said, so unknown
, need TEXT, gate INTEGER, started_by TEXT, hooks INTEGER, listener TEXT, deaf_since INTEGER, turn_at INTEGER, dialog TEXT, closed_at INTEGER, kept TEXT, noted INTEGER, key_file TEXT, tier TEXT, effort TEXT CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max'))) STRICT;
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S1', 'MAIN', '/tmp/jorch-fixture/repo', 'orchestrator', 'active', 1, NULL, NULL, '{"pid":2303980,"starttime":1511163,"boot_id":"00000000-0000-0000-0000-000000000000"}', '913aeac0-d83f-4e2f-9afc-c77200ea6481', 'manual', 0, 1, NULL, NULL, NULL, 'H', 6, NULL, NULL, 1798252150181, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S2', 'HELLO', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":2306212,"starttime":1511215,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'dc782673-5346-4567-9776-63e0eb8b3dc9', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 6, NULL, NULL, 1798252146609, NULL, 1798252146742, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S3', 'CHAT', '/tmp/jorch-fixture/repo', 'talk', 'closed', 4, NULL, NULL, NULL, '38f4a451-8aa2-4571-aac4-965cf612163c', 'manual', 1, 1, NULL, NULL, NULL, 'H', 6, NULL, NULL, 1798252147441, NULL, 1798252147555, 'all', NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S4', 'OTHER', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":2315127,"starttime":1511429,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'e18ecd1d-ddc4-4035-8bac-43517f841bc6', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 6, NULL, NULL, 1798252148389, NULL, 1798252148525, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S5', 'OTHER', '/tmp/jorch-fixture/repo', 'run', 'closed', 3, NULL, NULL, NULL, 'c1d50e5d-d6ca-4966-b021-0ec73e8e5a1c', 'manual', 1, 1, NULL, NULL, NULL, 'S4', 6, NULL, NULL, 1798252148523, NULL, 1798252148893, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S6', 'OTHER', '/tmp/jorch-fixture/repo', 'run', 'closed', 1, NULL, NULL, '{"pid":2321075,"starttime":1511563,"boot_id":"00000000-0000-0000-0000-000000000000"}', 'f76cd251-750b-44ae-a19c-f64bd0096908', 'manual', 0, 0, '[]', NULL, NULL, 'S1', 6, NULL, NULL, 1798252150079, NULL, 1798252150199, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S7', 'FAILED', '/tmp/jorch-fixture/repo', 'talk', 'closed', 2, NULL, NULL, NULL, NULL, 'manual', 1, 1, NULL, NULL, NULL, 'H', 6, NULL, NULL, 1798252150374, NULL, 1798252150486, NULL, NULL, NULL, NULL, NULL);
INSERT INTO session ("address", "name", "repo", "type", "state", "attempt", "holder", "deadline", "process", "harness_id", "permission_mode", "interactive", "turn", "background", "need", "gate", "started_by", "hooks", "listener", "deaf_since", "turn_at", "dialog", "closed_at", "kept", "noted", "key_file", "tier", "effort") VALUES ('S8', 'ALIVE', '/tmp/jorch-fixture/repo', 'talk', 'active', 1, NULL, NULL, '{"pid":2326770,"starttime":1511698,"boot_id":"00000000-0000-0000-0000-000000000000"}', '62fc8ed9-e297-427c-b220-8e831f958f56', 'manual', 0, 1, NULL, NULL, NULL, 'H', 6, NULL, NULL, 1798252150740, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
CREATE TABLE lease (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handing-over', 'relieved', 'closed'))
) STRICT;
INSERT INTO lease ("id", "session", "state") VALUES (1, 'S1', 'active');
CREATE TABLE run (
  id INTEGER PRIMARY KEY, plan INTEGER NOT NULL REFERENCES plan, session TEXT NOT NULL UNIQUE REFERENCES session,
  revision TEXT NOT NULL, version TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1 CHECK (live IN (0, 1))
) STRICT;
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (1, 1, 'S2', '5b42c1e1938f53bcf11b9897862ea55936b918b0', '0.1.0', 0);
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (2, 2, 'S5', 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', '0.1.0', 0);
INSERT INTO run ("id", "plan", "session", "revision", "version", "live") VALUES (3, 2, 'S6', 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', '0.1.0', 0);
CREATE TABLE transcript (
  session TEXT NOT NULL REFERENCES session, harness_id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (session, harness_id)
) STRICT;
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S1', '913aeac0-d83f-4e2f-9afc-c77200ea6481', '/tmp/jorch-fixture/state/fake/913aeac0-d83f-4e2f-9afc-c77200ea6481.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S2', 'dc782673-5346-4567-9776-63e0eb8b3dc9', '/tmp/jorch-fixture/state/fake/dc782673-5346-4567-9776-63e0eb8b3dc9.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S3', '38f4a451-8aa2-4571-aac4-965cf612163c', '/tmp/jorch-fixture/state/fake/38f4a451-8aa2-4571-aac4-965cf612163c.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S4', 'e18ecd1d-ddc4-4035-8bac-43517f841bc6', '/tmp/jorch-fixture/state/fake/e18ecd1d-ddc4-4035-8bac-43517f841bc6.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S5', 'c1d50e5d-d6ca-4966-b021-0ec73e8e5a1c', '/tmp/jorch-fixture/state/fake/c1d50e5d-d6ca-4966-b021-0ec73e8e5a1c.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S6', 'f76cd251-750b-44ae-a19c-f64bd0096908', '/tmp/jorch-fixture/state/fake/f76cd251-750b-44ae-a19c-f64bd0096908.jsonl');
INSERT INTO transcript ("session", "harness_id", "path") VALUES ('S8', '62fc8ed9-e297-427c-b220-8e831f958f56', '/tmp/jorch-fixture/state/fake/62fc8ed9-e297-427c-b220-8e831f958f56.jsonl');
CREATE TABLE sent_prompt (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, fingerprint TEXT NOT NULL) STRICT;
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (1, 'S1', '77fb319e0f290eab533bc9abf088b2df74befa3750c03c165f59e7f23e8b8e08');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (2, 'S2', '95dfa2059ca5575dfcfed8f0e97c97b3fb3e79baef707b29dab7c31ff2364925');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (3, 'S3', 'cfcd94f17f02130a82b683791784b23196890f18f03f8b2725dbe844e69fd1bf');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (4, 'S3', 'c6b0a1d79591e4d092e79906b4806cfe81b741d0a5c29a1ecb25446e88012f21');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (5, 'S4', 'a40d443de2ac4b373af2e31185a51ca840d2c41ad16f52388bacbc8813c4118b');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (6, 'S5', '3c4d135191a6ffc6feb7830cccdce9aea2200df42fc6b1959ef261f2e897b798');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (7, 'S6', '8e88e5e6c15c02028df30ae3bd8f5965e4d55e22560f73eebd839e2633b72dee');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (8, 'S7', '849a8a44954d138725935b4ee19f520131f4fc6e74c40689fecf89869aa6404f');
INSERT INTO sent_prompt ("id", "session", "fingerprint") VALUES (9, 'S8', '1ddbf18d2a216f5f5cf7d390580cb5dd0c781308e8f6eeccad8b918feacb535e');
CREATE TABLE worktree (
  session TEXT PRIMARY KEY REFERENCES session, path TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'wanted' CHECK (state IN ('wanted', 'owned', 'removing', 'removed'))
) STRICT;
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S2', '/tmp/jorch-fixture/state/worktrees/S2', 'S2', '87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S3', '/tmp/jorch-fixture/state/worktrees/S3', 'S3', '8ee95285246946acf97fe0aa6eff305d8044e1e0', 'owned');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S5', '/tmp/jorch-fixture/state/worktrees/S4', 'S4', '8ee95285246946acf97fe0aa6eff305d8044e1e0', 'owned');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S6', '/tmp/jorch-fixture/state/worktrees/S6', 'S6', '8ee95285246946acf97fe0aa6eff305d8044e1e0', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S7', '/tmp/jorch-fixture/state/worktrees/S7', 'S7', '96817a3dfefa7b9bb1932d0e2c07f80c26c830f1', 'removed');
INSERT INTO worktree ("session", "path", "branch", "base", "state") VALUES ('S8', '/tmp/jorch-fixture/state/worktrees/S8', 'S8', '96817a3dfefa7b9bb1932d0e2c07f80c26c830f1', 'owned');
CREATE TABLE task (
  run INTEGER PRIMARY KEY REFERENCES run,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'running', 'done', 'failed')),
  holder TEXT, deadline INTEGER, failures INTEGER NOT NULL DEFAULT 0, start_commit TEXT,
  checked_commit TEXT, results TEXT NOT NULL DEFAULT '{}' -- the evidence of done; every result by commit
, started_at INTEGER, ended_at INTEGER) STRICT;
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (1, 'done', NULL, NULL, 0, '87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567', '9710a4d76493c322a9ce307d7784262c21530c2a', '{"9710a4d76493c322a9ce307d7784262c21530c2a":{"green":true}}', 1798252145990, 1798252146110);
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (2, 'todo', NULL, NULL, 0, NULL, NULL, '{}', NULL, NULL);
INSERT INTO task ("run", "state", "holder", "deadline", "failures", "start_commit", "checked_commit", "results", "started_at", "ended_at") VALUES (3, 'done', NULL, NULL, 0, '8ee95285246946acf97fe0aa6eff305d8044e1e0', 'fb20ca394f2de387f1cd935a6d0e707df4ed2038', '{"fb20ca394f2de387f1cd935a6d0e707df4ed2038":{"green":true}}', 1798252149469, 1798252149605);
CREATE TABLE report (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, version INTEGER NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('done', 'blocked', 'question')), fields TEXT NOT NULL, detail TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0 CHECK (stale IN (0, 1)), precheck TEXT NOT NULL CHECK (precheck IN ('OK', 'ANOMALY')),
  anomalies TEXT, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)), at INTEGER, UNIQUE (session, version)
) STRICT;
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (1, 'S2', 1, 'done', '{"Verdict":"done","Integration":"87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567..8ee95285246946acf97fe0aa6eff305d8044e1e0","SHA":"9710a4d76493c322a9ce307d7784262c21530c2a","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798252146549);
INSERT INTO report ("id", "session", "version", "verdict", "fields", "detail", "stale", "precheck", "anomalies", "acknowledged", "at") VALUES (2, 'S6', 1, 'done', '{"Verdict":"done","Integration":"8ee95285246946acf97fe0aa6eff305d8044e1e0..96817a3dfefa7b9bb1932d0e2c07f80c26c830f1","SHA":"fb20ca394f2de387f1cd935a6d0e707df4ed2038","Open points":"none","Frictions":"none","Review":"no finding","Tests":"1 passed","Deviations":"none"}', '- D1: test/hello.test.mjs
- Deviations: none', 0, 'OK', '[]', 1, 1798252150029);
CREATE TABLE notice (
  id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL, object TEXT NOT NULL, attempt INTEGER,
  text TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0 CHECK (handled IN (0, 1))
, at INTEGER, marks INTEGER NOT NULL DEFAULT 0, marked_at INTEGER, mark_attempt INTEGER, since INTEGER, signalled INTEGER NOT NULL DEFAULT 0 CHECK (signalled IN (0, 1))) STRICT;
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (1, 'S0', 'gate-decided', 'G1', NULL, 'G1 (go, S1): "Give the go (Recommended)"
Next: run jorch launch hello', 0, 1798252145629, 1, 1798252145904, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (2, 'S0', 'report', 'S2', NULL, 'S2 reports done (report 1, OK)
Next: jorch close S2', 1, 1798252146549, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (3, 'S0', 'gate-decided', 'G2', NULL, 'G2 (go, S1): "Give the go (Recommended)"
Next: run jorch launch other', 0, 1798252147759, 1, 1798252148038, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (4, 'S0', 'go-withdrawn', 'other in /tmp/jorch-fixture/repo', NULL, 'S5, which runs plan other, is abandoned
Next: nothing starts before a new go (jorch gate ask go <plan file> --announce); only the human abandons its live run', 1, 1798252148862, 1, 1798252148975, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (5, 'S5', 'go-withdrawn', 'other in /tmp/jorch-fixture/repo', NULL, 'S5, which runs plan other, is abandoned
Next: start and integrate nothing more; commit what you have, and report blocked if you have not reported', 1, 1798252148862, 0, NULL, NULL, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (6, 'S0', 'gate-decided', 'G3', NULL, 'G3 (go, S1): "Give the go (Recommended)"
Next: run jorch launch other', 0, 1798252149105, 1, 1798252149387, 1, NULL, 0);
INSERT INTO notice ("id", "recipient", "kind", "object", "attempt", "text", "handled", "at", "marks", "marked_at", "mark_attempt", "since", "signalled") VALUES (7, 'S0', 'report', 'S6', NULL, 'S6 reports done (report 1, OK)
Next: jorch close S6', 1, 1798252150029, 0, NULL, NULL, NULL, 0);
CREATE TABLE event (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, attempt INTEGER, act TEXT NOT NULL,
  object TEXT, detail TEXT
) STRICT;
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (1, 1798252145214, 'H', NULL, 'start', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (2, 1798252145222, 'T', NULL, 'opening', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (3, 1798252145264, 'S1', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (4, 1798252145335, 'S1', 1, 'SessionStart', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (5, 1798252145378, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (6, 1798252145388, 'S1', 1, 'UserPromptSubmit', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (7, 1798252145499, 'S1', 1, 'gate-ask', 'G1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (8, 1798252145552, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (9, 1798252145561, 'S1', 1, 'gate-answer', 'G1', '[{"gate":"G1","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (10, 1798252145629, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (11, 1798252145723, 'S1', 1, 'launch', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (12, 1798252145743, 'T', NULL, 'opening', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (13, 1798252145788, 'S2', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (14, 1798252145862, 'S2', 1, 'SessionStart', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (15, 1798252145904, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (16, 1798252145905, 'S1', 1, 'deliver', 'S1', '[1]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (17, 1798252145923, 'S2', 1, 'UserPromptSubmit', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (18, 1798252145990, 'S2', 1, 'task-start', '87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (19, 1798252146094, 'S2', 1, 'task-check', '9710a4d76493c322a9ce307d7784262c21530c2a', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (20, 1798252146110, 'S2', 1, 'task-checked', '9710a4d76493c322a9ce307d7784262c21530c2a', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (21, 1798252146192, 'S2', 1, 'integrate', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (22, 1798252146237, 'S2', 1, 'prepared', 'S2', '{"expected":"87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567","merge":"8ee95285246946acf97fe0aa6eff305d8044e1e0"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (23, 1798252146348, 'S2', 1, 'prepared', 'S2', '{"expected":"87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567","merge":"8ee95285246946acf97fe0aa6eff305d8044e1e0"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (24, 1798252146355, 'S2', 1, 'integrated', 'S2', '{"expected":"87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567","merge":"8ee95285246946acf97fe0aa6eff305d8044e1e0"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (25, 1798252146549, 'S2', 1, 'report', 'S2', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (26, 1798252146609, 'S2', 1, 'Stop', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (27, 1798252146742, 'S1', 1, 'close', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (28, 1798252146743, 'T', NULL, 'removing', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (29, 1798252146780, 'T', NULL, 'removed', 'S2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (30, 1798252146848, 'H', NULL, 'talk', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (31, 1798252146867, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (32, 1798252146902, 'S3', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (33, 1798252146974, 'S3', 1, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (34, 1798252147027, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (35, 1798252147028, 'S3', 1, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (36, 1798252147121, 'S3', 1, 'Stop', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (37, 1798252147174, 'H', NULL, 'abandon', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (38, 1798252147206, 'T', NULL, 'abandoned', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (39, 1798252147261, 'H', NULL, 'reopen', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (40, 1798252147274, 'T', NULL, 'opening', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (41, 1798252147317, 'S3', 3, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (42, 1798252147393, 'S3', 3, 'SessionStart', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (43, 1798252147434, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (44, 1798252147441, 'S3', 3, 'UserPromptSubmit', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (45, 1798252147526, 'H', NULL, 'abandon', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (46, 1798252147555, 'T', NULL, 'abandoned', 'S3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (47, 1798252147627, 'S1', 1, 'gate-ask', 'G2', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (48, 1798252147677, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (49, 1798252147687, 'S1', 1, 'gate-answer', 'G2', '[{"gate":"G2","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (50, 1798252147759, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (51, 1798252147857, 'S1', 1, 'launch', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (52, 1798252147878, 'T', NULL, 'opening', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (53, 1798252147920, 'S4', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (54, 1798252148003, 'S4', 1, 'SessionStart', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (55, 1798252148038, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (56, 1798252148039, 'S1', 1, 'deliver', 'S1', '[3]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (57, 1798252148059, 'S4', 1, 'UserPromptSubmit', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (58, 1798252148153, 'S4', 1, 'handover', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (59, 1798252148162, 'T', NULL, 'opening', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (60, 1798252148206, 'S5', 2, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (61, 1798252148284, 'S5', 2, 'SessionStart', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (62, 1798252148324, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (63, 1798252148341, 'S5', 2, 'UserPromptSubmit', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (64, 1798252148390, 'S4', 1, 'Stop', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (65, 1798252148492, 'S5', 2, 'stopping', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (66, 1798252148525, 'S5', 2, 'takeover', 'S4', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (67, 1798252148863, 'H', NULL, 'abandon', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (68, 1798252148893, 'T', NULL, 'abandoned', 'S5', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (69, 1798252148972, 'S1', 1, 'gate-ask', 'G3', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (70, 1798252148976, 'S1', 1, 'deliver', 'S1', '[4]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (71, 1798252149026, 'S1', 1, 'PostToolUse', 'S1', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (72, 1798252149033, 'S1', 1, 'gate-answer', 'G3', '[{"gate":"G3","answered":"Give the go (Recommended)"}]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (73, 1798252149105, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (74, 1798252149206, 'S1', 1, 'launch', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (75, 1798252149225, 'T', NULL, 'opening', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (76, 1798252149265, 'S6', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (77, 1798252149347, 'S6', 1, 'SessionStart', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (78, 1798252149387, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (79, 1798252149387, 'S1', 1, 'deliver', 'S1', '[6]');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (80, 1798252149400, 'S6', 1, 'UserPromptSubmit', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (81, 1798252149469, 'S6', 1, 'task-start', '8ee95285246946acf97fe0aa6eff305d8044e1e0', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (82, 1798252149587, 'S6', 1, 'task-check', 'fb20ca394f2de387f1cd935a6d0e707df4ed2038', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (83, 1798252149605, 'S6', 1, 'task-checked', 'fb20ca394f2de387f1cd935a6d0e707df4ed2038', '{"green":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (84, 1798252149684, 'S6', 1, 'integrate', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (85, 1798252149724, 'S6', 1, 'prepared', 'S6', '{"expected":"8ee95285246946acf97fe0aa6eff305d8044e1e0","merge":"96817a3dfefa7b9bb1932d0e2c07f80c26c830f1"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (86, 1798252149830, 'S6', 1, 'prepared', 'S6', '{"expected":"8ee95285246946acf97fe0aa6eff305d8044e1e0","merge":"96817a3dfefa7b9bb1932d0e2c07f80c26c830f1"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (87, 1798252149842, 'S6', 1, 'integrated', 'S6', '{"expected":"8ee95285246946acf97fe0aa6eff305d8044e1e0","merge":"96817a3dfefa7b9bb1932d0e2c07f80c26c830f1"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (88, 1798252150029, 'S6', 1, 'report', 'S6', '{"version":1,"verdict":"done","precheck":"OK"}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (89, 1798252150079, 'S6', 1, 'Stop', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (90, 1798252150199, 'S1', 1, 'close', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (91, 1798252150200, 'T', NULL, 'removing', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (92, 1798252150236, 'T', NULL, 'removed', 'S6', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (93, 1798252150310, 'H', NULL, 'talk', 'S7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (94, 1798252150332, 'T', NULL, 'opening', 'S7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (95, 1798252150375, 'S7', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (96, 1798252150439, 'T', NULL, 'release', 'S7', '{"failed":true}');
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (97, 1798252150486, 'T', NULL, 'released', 'S7', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (98, 1798252150551, 'H', NULL, 'talk', 'S8', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (99, 1798252150569, 'T', NULL, 'opening', 'S8', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (100, 1798252150610, 'S8', 1, 'claim', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (101, 1798252150690, 'S8', 1, 'SessionStart', 'S8', NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (102, 1798252150730, 'T', NULL, 'observed', NULL, NULL);
INSERT INTO event ("id", "at", "actor", "attempt", "act", "object", "detail") VALUES (103, 1798252150740, 'S8', 1, 'UserPromptSubmit', 'S8', NULL);
CREATE TABLE "integration" (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES session, run INTEGER REFERENCES run,
  state TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'refused', 'prepared', 'integrated', 'pushed', 'reverted')),
  holder TEXT, deadline INTEGER, head TEXT NOT NULL, expected TEXT, "merge" TEXT, evidence TEXT, at INTEGER
) STRICT;
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (1, 'S2', 1, 'integrated', NULL, NULL, '9710a4d76493c322a9ce307d7784262c21530c2a', '87ce4f788a3976dc90fb4c6de7dcdd1e3b7fb567', '8ee95285246946acf97fe0aa6eff305d8044e1e0', '{"review":{"file":"/tmp/jorch-fixture/state/out/S2/review.md","verdict":"Verdict: no finding, commit 9710a4d76493c322a9ce307d7784262c21530c2a"},"tests":{"files":["test/hello.test.mjs"],"ran":1}}', 1798252146192);
INSERT INTO integration ("id", "session", "run", "state", "holder", "deadline", "head", "expected", "merge", "evidence", "at") VALUES (2, 'S6', 3, 'integrated', NULL, NULL, 'fb20ca394f2de387f1cd935a6d0e707df4ed2038', '8ee95285246946acf97fe0aa6eff305d8044e1e0', '96817a3dfefa7b9bb1932d0e2c07f80c26c830f1', '{"review":{"file":"/tmp/jorch-fixture/state/out/S6/review.md","verdict":"Verdict: no finding, commit fb20ca394f2de387f1cd935a6d0e707df4ed2038"},"tests":{"files":["test/S6.test.mjs"],"ran":1}}', 1798252149684);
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
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (1, 'S1', 'go', 1, '5b42c1e1938f53bcf11b9897862ea55936b918b0', 'hello', '', 'question', NULL, 'Give the go to plan hello (p.md, revision 5b42c1e1938f)?
Writes the work: implement, tier standard (sonnet today), usual effort.
Estimate: 40 min, 3 $.', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_e90fe974-3886-47ae-88c1-6056ce1e07c4', NULL, 1798252145561, 1, 1798252145499, '/tmp/jorch-fixture/repo', NULL, NULL);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (2, 'S1', 'go', 2, 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'other', '', 'question', NULL, 'Give the go to plan other (q.md, revision fffc0bcaffa8)?
Writes the work: implement, tier standard (sonnet today), usual effort.
Estimate: none given.', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_7714a747-ef65-429b-aada-5fd3f76d024d', NULL, 1798252147687, 1, 1798252147627, '/tmp/jorch-fixture/repo', NULL, NULL);
INSERT INTO gate ("id", "session", "type", "plan", "revision", "target", "subject", "source", "entry", "question", "options", "state", "answer", "decision", "executed", "tool_use", "note", "decided_at", "asks", "asked_at", "repo", "tier", "effort") VALUES (3, 'S1', 'go', 2, 'fffc0bcaffa83cb87268ae12423a55d8cffcd0ef', 'other', '', 'question', NULL, 'Give the go to plan other (q.md, revision fffc0bcaffa8)?
Writes the work: implement, tier standard (sonnet today), usual effort.
Estimate: none given.', '[["Give the go (Recommended)","go","It may be launched, then merged into the trunk once green, at this revision only."],["Not now",null,"Nothing starts, and a go already given is withdrawn: nothing more is merged."]]', 'decided', 'Give the go (Recommended)', 'go', 0, 'toolu_7e15082a-788a-4f38-979a-104928ed7143', NULL, 1798252149033, 1, 1798252148971, '/tmp/jorch-fixture/repo', NULL, NULL);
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
INSERT INTO handover ("id", "outgoing", "outgoing_attempt", "incoming", "note", "state", "reason", "at", "deadline", "stopping", "ended_at", "lapsed") VALUES (1, 'S4', 1, 'S5', 'Go on with the tests.', 'transferred', NULL, 1798252148149, 1798252748149, 1798252148492, 1798252148525, '[]');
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
