// Records the trial of the head of a run, and prints the message to say to the human.
import { caller, openRegistry } from '../registry.mjs';
import { showTrial } from '../trial.mjs';

export const usage = 'jorch trial --file <json>';
export const options = { file: { type: 'string' } };
export const valid = (words, { file }) => !words.length && Boolean(file);
export const run = (words, { file }) => showTrial(openRegistry(), caller(), file);
