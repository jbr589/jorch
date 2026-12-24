// Hands the job of the calling session over to a new one, with a short note of what the registry does not hold.
import { handover } from '../handover.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch handover --note <file>';
export const options = { note: { type: 'string' } };
export const valid = (words, { note }) => !words.length && Boolean(note);
export async function run(_, { note }) {
  const { session, look, warnings } = await handover(openRegistry(), caller(), note);
  const next = `${session.address} takes over as soon as you have ended your turn: end it now. See it with: ${look}`;
  return [next, ...warnings].join('\n');
}
