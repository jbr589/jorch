// The frictions, the findings of reviews and the refusals of a period, to learn from past sessions. It creates and changes nothing.
import { LISTS, lessons, midnightOf } from '../lessons.mjs';
import { openRegistry } from '../registry.mjs';

export const usage = 'jorch lessons [frictions|findings|refusals] [--since <year-month-day>] [--repo <name>]';
export const options = { since: { type: 'string' }, repo: { type: 'string' } };
export const valid = ([list, ...rest], { since }) =>
  !rest.length && (list === undefined || LISTS.includes(list)) && (since === undefined || midnightOf(since) !== null);
export const run = ([list], values) => lessons(openRegistry({ readOnly: true }), list, values);
