// What the tests of the instructions share: one that is confirmed, and a registry with a session of each kind.
import { answer } from './answer.mjs';
import { ok, planText } from './e2e.mjs';
import { makeRepo, seed } from './repo.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION } from '../../src/config.mjs';
import { identity } from '../../src/hold.mjs';

export const WORDS = 'nothing starts tonight';

// A confirmed one, without the dialog of its gate. Returns its id.
export const confirm = (registry, { words = WORDS, scope = 'all', targets = [], blocks = 'all', ends = null } = {}) =>
  seed(registry, (tx) => {
    const gate = tx.run(`INSERT INTO gate (session, type, target, question, options, state)
      VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`).lastInsertRowid;
    const sql = 'INSERT INTO instruction (words, scope, targets, blocks, ends, gate, session) VALUES (?, ?, ?, ?, ?, ?, ?)';
    return Number(tx.run(sql, words, scope, JSON.stringify(targets), blocks, ends, gate, 'S1').lastInsertRowid);
  });

// `S1` is the orchestrator, `S2` runs the plan `hello`, `S3` the plan `other`, `S4` is a talk, `S5` a closed one. The process of
// the test stands for their harnesses.
export function setUp(t) {
  const made = makeRepo(t, { 'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('idle') });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode,
    started_by) VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?, 'manual', 'S1')`;
  const rows = [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'run'], ['S4', 'talk'], ['S5', 'talk', 'closed']];
  for (const [address, type, state = 'active'] of rows) {
    fixture(session, address, address, made.repo, type, state, identity(), Date.now());
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  for (const [name, path] of [['hello', 'p.md'], ['other', 'q.md'], ['idle', 'r.md']]) {
    fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, 'running')", made.repo, name, path);
  }
  for (const [plan, address] of [[1, 'S2'], [2, 'S3']]) {
    fixture("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, 'r', ?)", plan, address, VERSION);
  }
  const transcript = join(made.root, 'S1.jsonl');
  fixture("INSERT INTO transcript VALUES ('S1', 'a', ?)", transcript);
  const says = (text) => writeFileSync(transcript,
    JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { content: text } }));
  let files = 0;
  const file = (text) => {
    const path = join(made.root, `text-${++files}`);
    writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text));
    return path;
  };
  const as = (address) => (...args) => {
    const env = address ? { JORCH_SESSION: address, JORCH_ATTEMPT: '1' } : {};
    return made.jorch(args, { env });
  };
  const O = as('S1');
  // The gate asked by `jorch instruct` in the window of JORCH, answered there.
  const decide = async (option, ...args) => {
    const { questions } = JSON.parse(ok(await O('instruct', ...args)).stdout);
    const answers = { [questions[0].question]: option };
    const payload = { tool_input: { questions }, tool_response: { questions, answers, annotations: {} } };
    answer(registry, { session: 'S1', attempt: 1 }, payload);
    return questions[0].question;
  };
  return {
    ...{ ...made, registry, fixture, file, says, decide, O, S: as('S2'), U: as('S3'), K: as('S4'), H: as(null) },
    items: (recipient, kind) =>
      registry.all('SELECT * FROM notice WHERE recipient = ? AND kind = ? AND handled = 0 ORDER BY id', recipient, kind),
    signed: (address) => registry.get('SELECT * FROM acknowledgement WHERE session = ?', address),
    rows: () => registry.all('SELECT * FROM instruction ORDER BY id'),
  };
}
