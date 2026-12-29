// The human runs the trial that a run has shown; without an address, the trials that wait.
import { caller, openRegistry } from '../registry.mjs';
import { tryTrial } from '../trial.mjs';

export const usage = 'jorch try [<session>]';
export const valid = (words) => words.length <= 1;
export const run = ([address]) => tryTrial(openRegistry(), caller(), address);
