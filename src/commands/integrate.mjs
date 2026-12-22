// Asks for the merge of the work of the calling session into the trunk.
import { integrate } from '../integrate.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch integrate --review <file>';
export const options = { review: { type: 'string' } };
export const valid = (words, { review }) => !words.length && Boolean(review);
export async function run(words, { review }) {
  const { head, expected, merge } = await integrate(openRegistry(), caller(), review);
  return `${head} is integrated: ${expected}..${merge}`;
}
