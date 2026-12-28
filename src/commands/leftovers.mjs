// What the sessions leave behind, listed. It only reads.
import { leftovers } from '../leftovers.mjs';
import { openRegistry } from '../registry.mjs';

export const usage = 'jorch leftovers';
export const valid = (words) => !words.length;
export const run = () => leftovers(openRegistry({ readOnly: true }));
