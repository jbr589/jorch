// Closes an item of the caller, or accepts the current report of a session or sends it back.
import { acknowledge } from '../pending.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { ack } from '../report.mjs';

export const usage = 'jorch ack <item|I<n>> | ack <session> [--send-back <reason>]';
export const options = { 'send-back': { type: 'string' } };
const isItem = (word) => /^I?\d+$/.test(word); // `I<n>`: an instruction
export const valid = (words, { 'send-back': reason }) =>
  words.length === 1 && reason?.trim() !== '' && !(isItem(words[0]) && reason);
export function run([word], { 'send-back': reason }) {
  if (!isItem(word)) return ack(openRegistry(), caller(), word, reason?.trim());
  const own = word.startsWith('I');
  acknowledge(openRegistry(), caller(), own ? word : Number(word));
  return own ? `${word} is acknowledged` : `notice ${word} is closed`;
}
