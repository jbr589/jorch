// The act of the human that starts a talk; `frame` starts a framing the same way.
import { startSession } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = `jorch talk <NAME> [need] [--repo <name>] [--permission-mode <mode>]
  [--tier <tier>] [--effort <effort>] [--chrome]`;
export const options = { ...Object.fromEntries(
  ['repo', 'permission-mode', 'tier', 'effort'].map((name) => [name, { type: 'string' }])), chrome: { type: 'boolean' } };
export const named = ([name, need]) => /^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(name ?? '') && need?.trim() !== '';
export const valid = (words) => words.length < 3 && named(words);
export const starts = (act, type) => async ([name, need], { 'permission-mode': mode, ...asked }) => {
  const { session, look } = await startSession(openRegistry(), caller(), act, { type, name, need: need?.trim(), mode, ...asked });
  return { text: `${session.address} is a ${type}. See it with: ${look}`, show: session.address };
};
export const run = starts('talk', 'talk');
