// What is open, in which state, and what forbids its closure.
export { status as run } from '../lifecycle.mjs';
export const usage = 'jorch status';
export const valid = (words) => !words.length;
