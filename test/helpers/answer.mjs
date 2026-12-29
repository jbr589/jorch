// An answer from end to end: the hook of the question tool receives it, the harness then writes the row that says who gave it, and
// jorch reads that row before it acts again. The row has the shape of the one of the harness, and none of its text.
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { answer as receive } from '../../src/gates-answer.mjs';
import { prove } from '../../src/pending.mjs';
import { seed } from './repo.mjs';

// Writes a conversation of `session`: the row of the result of the call, alone. `source`: who answered, as the harness says it, or
// null when it does not. Returns what takes this conversation away.
export function writeRow(registry, session, payload, source = 'user_temporary') {
  const { tool_use_id: id, tool_input: { questions }, tool_response: response } = payload;
  const path = join(registry.dir, `answer-${session}.jsonl`);
  const row = {
    type: 'user',
    timestamp: new Date().toISOString(),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'answered' }] },
    toolUseResult: { questions, ...response },
    ...(source && { permissionDecision: { decision: 'accept', source } }),
  };
  writeFileSync(path, `${JSON.stringify(row)}\n`);
  const sql = "INSERT INTO transcript VALUES (?, 'answer', ?) ON CONFLICT DO NOTHING";
  seed(registry, (tx) => void tx.run(sql, session, path));
  return () => {
    rmSync(path);
    seed(registry, (tx) => void tx.run("DELETE FROM transcript WHERE session = ? AND harness_id = 'answer'", session));
  };
}

// What the hook returns, or throws: the row is written and read whatever it says.
export function answer(registry, actor, payload, source) {
  const call = { ...payload, tool_use_id: payload.tool_use_id ?? `toolu_${randomUUID()}` };
  try {
    return receive(registry, actor, call);
  } finally {
    const remove = writeRow(registry, actor.session, call, source);
    prove(registry);
    remove(); // the test has no conversation of its own to find there
  }
}
