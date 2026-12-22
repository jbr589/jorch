// The gates seen from the command line. The answer does not come this way: only the hook of the question tool records it.
import { list } from '../decide.mjs';
import { ask, withdraw } from '../gates.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = `jorch gate ask go <plan file> | gate ask go --type <talk|framing> --need <text> | gate ask closure
  | gate ask arbitration [--file <json> [--again <reason>]] | gate withdraw <plan|G<n>> | gate list [--about <target>]`;
export const options = Object.fromEntries(['type', 'need', 'file', 'again', 'about'].map((name) => [name, { type: 'string' }]));
export function valid([act, what, ...rest], values) {
  const given = Object.keys(values);
  const only = (...names) => given.every((name) => names.includes(name));
  if (act === 'list') return !what && only('about');
  if (!what || (act === 'withdraw' && (rest.length || given.length))) return false;
  if (act !== 'ask') return act === 'withdraw';
  const { type, need, file, again } = values;
  if (what === 'go' && (type ?? need) !== undefined) {
    return !rest.length && only('type', 'need') && ['talk', 'framing'].includes(type) && Boolean(need?.trim());
  }
  const reasoned = again === undefined || Boolean(file && again.trim());
  if (what === 'arbitration') return !rest.length && only('file', 'again') && reasoned;
  return !given.length && rest.length === (what === 'go' ? 1 : 0);
}
export function run([act, what, plan], { type, need, file, again, about }) {
  if (act === 'list') return list(openRegistry(), about);
  if (act === 'withdraw') return withdraw(openRegistry(), caller(), what);
  const gate = ask(openRegistry(), caller(), what, plan ?? file, { kind: type, need: need?.trim(), again: again?.trim() });
  return JSON.stringify(gate, null, 2);
}
