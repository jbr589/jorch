// The version of jorch and the number of its schema, for a report of a problem.
import { VERSION } from '../config.mjs';
import { SCHEMA } from '../registry.mjs';

export const usage = 'jorch version';
export const valid = (words) => !words.length;
export const run = () => `jorch ${VERSION}, schema ${SCHEMA} of the registry`;
