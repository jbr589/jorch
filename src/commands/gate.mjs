// The gates seen from the command line. The answer does not come this way: only the hook of the question tool records it.
import { list } from '../decide.mjs';
import { ask, withdraw } from '../gates.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = `jorch gate ask go <plan file> | gate ask go --type <talk|framing> --need <text>
  | gate ask acceptance --file <what to try>
  | gate ask closure [--session <relieved orchestrator> | --ahead [--until <date>]]
  | gate ask arbitration [--file <json> [--again <reason>]]
  | gate withdraw <plan|G<n>> | gate withdraw G<n> <--plan|--gate> | gate list [--about <target>]`;
export const options = { ahead: { type: 'boolean' }, gate: { type: 'boolean' }, plan: { type: 'boolean' }, ...Object.fromEntries(
  ['type', 'need', 'file', 'again', 'about', 'session', 'until'].map((name) => [name, { type: 'string' }])) };
export function valid([act, what, ...rest], values) {
  const given = Object.keys(values);
  const only = (...names) => given.every((name) => names.includes(name));
  if (act === 'list') return !what && only('about');
  const either = /^G[1-9]\d*$/.test(what) ? ['plan', 'gate'] : [];
  if (act === 'withdraw') return Boolean(what) && !rest.length && given.length < 2 && only(...either);
  if (!what || act !== 'ask') return false;
  const { type, need, file, again, session, ahead, until } = values;
  if (what === 'closure' && ahead) return !rest.length && only('ahead', 'until') && until?.trim() !== '';
  if (what === 'closure' && session !== undefined) return !rest.length && only('session') && Boolean(session.trim());
  if (what === 'go' && (type ?? need) !== undefined) {
    return !rest.length && only('type', 'need') && ['talk', 'framing'].includes(type) && Boolean(need?.trim());
  }
  if (what === 'acceptance') return !rest.length && only('file') && Boolean(file);
  const reasoned = again === undefined || Boolean(file && again.trim());
  if (what === 'arbitration') return !rest.length && only('file', 'again') && reasoned;
  return !given.length && rest.length === (what === 'go' ? 1 : 0);
}
export function run([act, what, plan], { type, need, file, again, about, session, ahead, until, ...either }) {
  if (act === 'list') return list(openRegistry(), about);
  if (act === 'withdraw') return withdraw(openRegistry(), caller(), what, Object.keys(either)[0]);
  // The end of a yes given ahead: empty when it has none, undefined for any other question.
  const end = ahead ? until?.trim() ?? '' : undefined;
  const given = { kind: type, need: need?.trim(), again: again?.trim(), of: session?.trim(), until: end };
  const gate = ask(openRegistry(), caller(), what, plan ?? file, given);
  return JSON.stringify(gate, null, 2);
}
