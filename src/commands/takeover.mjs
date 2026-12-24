// The first act of a session that relieves another one: takes its job, then shows the state, read now, and what the other one left.
import { takeover, told } from '../handover.mjs';
import { status } from '../lifecycle.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch takeover';
export const valid = (words) => !words.length;
export async function run() {
  const registry = openRegistry();
  const row = await takeover(registry, caller());
  return `${await status([])}\n\n${told(registry, row)}`;
}
