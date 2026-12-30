// Records the trial of the head of a run, and prints the message to say to the human; or ends, on their words, one left after its
// merge.
import { caller, openRegistry } from '../registry.mjs';
import { endByWords, showTrial } from '../trial.mjs';

export const usage = 'jorch trial --file <json>\n  | trial --end <session> <good|bad|dropped> --words <their exact words>';
export const options = { file: { type: 'string' }, end: { type: 'string' }, words: { type: 'string' } };
export const valid = (rest, { file, end, words }) => (end === undefined ? !rest.length && Boolean(file) && words === undefined
  : file === undefined && rest.length === 1 && ['good', 'bad', 'dropped'].includes(rest[0]) && Boolean(words?.trim()));
export const run = ([verdict], { file, end, words }) => (end === undefined ? showTrial(openRegistry(), caller(), file)
  : endByWords(openRegistry(), caller(), end, verdict, words.trim()));
