// Asks the gate that confirms what the human has decided for several sessions, or that lifts it.
import { instruct } from '../instruction.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch instruct --file <json> | instruct --lift <id>';
export const options = { file: { type: 'string' }, lift: { type: 'string' } };
export const valid = (words, { file, lift }) =>
  !words.length && (file === undefined) !== (lift === undefined) && /^I?[1-9]\d*$/.test(lift ?? '1');
export async function run(_, { file, lift }) {
  const gate = await instruct(openRegistry(), caller(), { file, lift: lift && Number(lift.replace('I', '')) });
  return JSON.stringify(gate, null, 2);
}
