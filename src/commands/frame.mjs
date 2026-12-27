// The act of the human that starts a framing, whose need is stated.
import { named, starts } from './talk.mjs';
export { options } from './talk.mjs';
export const usage = `jorch frame <NAME> <need> [--repo <name>] [--permission-mode <mode>]
  [--tier <tier>] [--effort <effort>] [--chrome]`;
export const valid = (words) => words.length === 2 && named(words);
export const run = starts('frame', 'framing');
