// Captures a need, without analysis: by a session or the human. Lists the ideas, shows one, and sets some aside.
import { capture, drop, listed, show } from '../idea.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch idea <title> [--file <text>] | --list [--all] [--json] | --show <name> | --drop <name>...';
export const options = {
  file: { type: 'string' }, list: { type: 'boolean' }, all: { type: 'boolean' }, json: { type: 'boolean' },
  show: { type: 'string' }, drop: { type: 'boolean' },
};
export function valid(words, { file, list, all, json, show: one, drop: aside }) {
  const asked = [list, one !== undefined, aside].filter(Boolean).length;
  if (asked > 1 || (asked && file !== undefined) || (!list && (all || json))) return false;
  if (aside) return words.length > 0;
  return asked ? !words.length : words.length === 1 && Boolean(words[0].trim());
}
export function run(words, values) {
  const [registry, actor] = [openRegistry(), caller()];
  if (values.list) return listed(registry, actor, values);
  if (values.show !== undefined) return show(registry, actor, values.show);
  return values.drop ? drop(registry, actor, words) : capture(registry, actor, words[0], values.file);
}
