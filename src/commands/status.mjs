// What waits for the human, what is open, in which state, and what forbids its closure.
export { status as run } from '../lifecycle.mjs';
export const usage = 'jorch status [--json]';
export const options = { json: { type: 'boolean' } };
export const valid = (words) => !words.length;
