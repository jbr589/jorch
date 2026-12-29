// The first act of a session that relieves another one: takes its job, then shows the state, read now, what the other one left,
// and what to do of the former orchestrators.
import { takeover, told } from '../handover.mjs';
import { formers } from '../lifecycle.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { status } from '../status.mjs';

export const usage = 'jorch takeover';
export const valid = (words) => !words.length;
export async function run() {
  const registry = openRegistry();
  const row = await takeover(registry, caller());
  const parts = [await status([], { orders: false }), told(registry, row), formers(registry, row).join('\n')];
  return parts.filter(Boolean).join('\n\n');
}
