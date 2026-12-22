// The act of the human that starts a talk; `frame` starts a framing the same way.
import { startSession } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch talk <NAME> [need] [--repo <path>] [--permission-mode <mode>]';
export const options = { repo: { type: 'string' }, 'permission-mode': { type: 'string' } };
export const named = ([name, need]) => /^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(name ?? '') && need?.trim() !== '';
export const valid = (words) => words.length < 3 && named(words);
export const starts = (act, type) => async ([name, need], { repo: path, 'permission-mode': mode }) => {
  const { session, look } = await startSession(openRegistry(), caller(), act, { type, name, need: need?.trim(), path, mode });
  return `${session.address} is a ${type}. See it with: ${look}`;
};
export const run = starts('talk', 'talk');
