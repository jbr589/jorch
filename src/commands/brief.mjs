// Adds a small task to the trunk, as a plan of one task that needs no framing. Its go is then asked by its question.
import { brief } from '../brief.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch brief --file <file> [--repo <name>]';
export const options = { file: { type: 'string' }, repo: { type: 'string' } };
export const valid = (words, { file }) => !words.length && Boolean(file);
export const run = (words, { file, repo }) => brief(openRegistry(), caller(), file, repo);
