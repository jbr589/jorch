// The gates seen from the command line. The answer does not come this way: only the hook of the question tool records it.
import { ask, withdraw } from '../gates.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch gate ask go <plan file> | gate ask <arbitration|closure> | gate withdraw <plan>';
export const valid = ([act, what, ...rest]) =>
  Boolean(what) && ['ask', 'withdraw'].includes(act) && rest.length === (act === 'ask' && what === 'go' ? 1 : 0);
export function run([act, what, file]) {
  if (act === 'withdraw') return withdraw(openRegistry(), caller(), what);
  return JSON.stringify(ask(openRegistry(), caller(), what, file), null, 2);
}
