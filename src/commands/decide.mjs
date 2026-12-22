// Records what the human has decided in their own words, in the session that calls.
import { decide } from '../decide.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch decide --about <plan|session> --subject <key> --words <text>';
export const options = { about: { type: 'string' }, subject: { type: 'string' }, words: { type: 'string' } };
export const valid = (words, values) => !words.length && Object.keys(options).every((name) => values[name]?.trim());
export async function run(_, { about, subject, words }) {
  const trimmed = { about: about.trim(), subject: subject.trim(), words: words.trim() };
  const gate = await decide(openRegistry(), caller(), trimmed);
  return `${gate} is recorded. It opens no right: a go, a closure, an abandon or an instruction still needs its gate`;
}
