// The human runs the trial that a run has shown, or puts it off; without an address, the trials that wait and those left to try.
import { createInterface } from 'node:readline';
import { caller, openRegistry } from '../registry.mjs';
import { tryTrial } from '../trial.mjs';

export const usage = 'jorch try [<session>]\n  | try <session> --later ["<why>"]';
export const options = { later: { type: 'boolean' } };
export const valid = (words, { later }) => (later ? [1, 2].includes(words.length) : words.length <= 1);

// One line typed on the terminal; empty when it is closed, by Ctrl+C or Ctrl+D.
const ask = (question) => new Promise((resolve) => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  terminal.on('close', () => resolve('')).on('SIGINT', () => terminal.close());
  terminal.question(question, (answer) => {
    resolve(answer);
    terminal.close();
  });
});

export const run = ([address, why], { later }) => tryTrial(openRegistry(), caller(), address,
  { later: later ? why ?? '' : undefined, answer: process.stdin.isTTY && process.stdout.isTTY ? ask : undefined });
