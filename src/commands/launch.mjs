// Launches a plan that has its go: by the orchestrator, or by the human. With `--gate`, what the go of a need allows.
import { launch, startSession } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch launch <plan> | launch --gate <n>';
export const options = { gate: { type: 'string' } };
export const valid = (words, { gate }) => (gate === undefined ? words.length === 1 : !words.length && /^[1-9]\d*$/.test(gate));
export async function run([plan], { gate }) {
  const [registry, actor] = [openRegistry(), caller()];
  const start = gate ? startSession(registry, actor, 'launch', { gate }) : launch(registry, actor, plan);
  const { session, look, plan: named, warnings = [] } = await start;
  const done = `${session.address} ${named ? `runs ${named}` : `is a ${session.type}`}. See it with: ${look}`;
  return [done, ...warnings.map((warning) => `warning: ${warning}`)].join('\n');
}
