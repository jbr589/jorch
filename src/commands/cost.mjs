// What the sessions closed last have used, beside the estimate of their plan: to read before writing an estimate.
export { costs as run } from '../cost.mjs';
export const usage = 'jorch cost [--json]';
export const options = { json: { type: 'boolean' } };
export const valid = (words) => !words.length;
