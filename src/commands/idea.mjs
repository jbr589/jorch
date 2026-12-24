// Captures a need, without analysis: by a session or the human.
import { capture } from '../idea.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch idea <title> [--file <text>]';
export const options = { file: { type: 'string' } };
export const valid = ([title, ...more]) => Boolean(title?.trim()) && !more.length;
export const run = ([title], { file }) => capture(openRegistry(), caller(), title, file);
