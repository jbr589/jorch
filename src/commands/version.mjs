// The version of jorch, the number of its schema and the one of its hooks, for a report of a problem. A contract between versions: the
// one installed reads this line in the code of the one that `jorch gate ask update` asks about.
import { HOOKS, VERSION } from '../config.mjs';
import { SCHEMA } from '../registry.mjs';

export const usage = 'jorch version';
export const valid = (words) => !words.length;
export const run = () => `jorch ${VERSION}, schema ${SCHEMA} of the registry, hooks ${HOOKS}`;
