// What the hook of a session gives of the Claude quota, for usage.json. Never typed by hand: `jorch eta` shows it.
import { UsageError, stateDir, tryOr } from '../config.mjs';
import { takeUsage } from '../quota.mjs';

export const usage = 'jorch usage --take <json>';
export const options = { take: { type: 'string' } };
export const valid = (words, { take }) => !words.length && take !== undefined;
export function run(words, { take }) {
  const list = tryOr(() => JSON.parse(take), null);
  if (!Array.isArray(list)) throw new UsageError(usage);
  takeUsage(stateDir(), list);
}
