// Hands a brief about a repository to OpenCode, and prints its answer. Without `--send`, it only shows what would leave.
import { delegate } from '../delegate.mjs';
import { isModel } from '../harness/opencode.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = `jorch delegate [<commit>] --file <brief> [--since <commit>] [--model <provider/model[#variant]>] [--repo <name>] [--send]`;
export const options = {
  ...Object.fromEntries(['file', 'since', 'model', 'repo'].map((name) => [name, { type: 'string' }])), send: { type: 'boolean' },
};
export const valid = (words, { file, since, model }) =>
  words.length <= 1 && Boolean(file) && since !== '' && (model === undefined || isModel(model));
export const run = ([commit], asked) => delegate(openRegistry(), caller(), { commit, ...asked });
