// The conversation of a session, closed or open, to be read. It starts nothing and writes nothing.
export { run } from '../read.mjs';
export const usage = 'jorch read <session> [--full]';
export const options = { full: { type: 'boolean' } };
