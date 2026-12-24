// Answers a request: its addressee only.
import { observe } from '../pending.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { answer } from '../request.mjs';

export const usage = 'jorch answer <id> --file <text>';
export const options = { file: { type: 'string' } };
export const valid = (words, { file }) => words.length === 1 && /^Q?[1-9]\d*$/.test(words[0]) && Boolean(file);
export function run([id], { file }) {
  const registry = openRegistry();
  observe(registry); // a request whose revision has changed lapses before it is answered
  return answer(registry, caller(), Number(id.replace('Q', '')), file);
}
