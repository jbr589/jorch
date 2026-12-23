// Attaches a fact to one or several plans.
import { addNote } from '../note.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch note <plan>... --file <text>';
export const options = { file: { type: 'string' } };
export const valid = (words, { file }) => words.length > 0 && Boolean(file);
export function run(plans, { file }) {
  return addNote(openRegistry(), caller(), plans, file);
}
