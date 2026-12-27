// Starts the harness of an interrupted session again: without one, the orchestrator.
export { resume as run } from '../lifecycle.mjs';
export const usage = 'jorch resume [session]';
export const valid = (words) => words.length < 2;
