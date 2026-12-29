// Who writes the work of a run next: OpenCode, with the model of the last go, or an agent of Claude.
import { lastGo } from './plan.mjs';

// What the registry keeps of the writer of a task: {} when OpenCode has never been called for it.
export const storedOf = (tx, run) => JSON.parse(tx.get('SELECT writer FROM task WHERE run = ?', run.id).writer ?? '{}');

// `writer`: the model, or null for Claude, also once the human has had Claude finish under this very go; `go`: the number of that
// gate; `former`: what a text that names a fresh agent adds for a plan whose go has ever named a writer.
export function writerOf(tx, run) {
  const { gate: go, writer } = lastGo(tx, run.plan, run.revision) ?? {};
  if (writer && storedOf(tx, run).over !== go) return { go, writer, former: '' };
  const had = tx.get("SELECT 1 FROM gate WHERE type = 'go' AND writer IS NOT NULL AND plan = ?", run.plan);
  return { go, writer: null, former: had ? ' A fresh agent writes from now on: not jorch task write.' : '' };
}

export function whoWrites(tx, run) {
  const { writer } = writerOf(tx, run);
  return writer ? `who writes next: OpenCode, with ${writer}: jorch task write` : 'who writes next: a fresh agent';
}
