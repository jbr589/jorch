// `ask` as its callers have it: with the limit of the harness, the fake one here.
import { ask as bare } from '../../src/gates-ask.mjs';
import { QUESTION_LIMIT } from './fake-harness.mjs';

export const ask = (registry, actor, type, file, more) => bare(registry, actor, type, file, { limit: QUESTION_LIMIT, ...more });
