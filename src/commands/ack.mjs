// Closes an item of the caller, or accepts the current report of a session or sends it back.
import { acknowledge } from '../pending.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { ack } from '../report.mjs';

export const usage = 'jorch ack <item> | ack <session> [--send-back <reason>]';
export const options = { 'send-back': { type: 'string' } };
const isItem = (word) => /^\d+$/.test(word);
export const valid = (words, { 'send-back': reason }) =>
  words.length === 1 && reason?.trim() !== '' && !(isItem(words[0]) && reason);
export function run([word], { 'send-back': reason }) {
  if (!isItem(word)) return ack(openRegistry(), caller(), word, reason?.trim());
  acknowledge(openRegistry(), caller(), Number(word));
  return `notice ${word} is closed`;
}
