// Hands a brief about a repository to OpenCode, and prints its answer. Without `--send`, it only shows what would leave. With a name, the
// conversation can be gone on with, watched in a tab, and forgotten.
import { delegate } from '../delegate.mjs';
import { isModel } from '../harness/opencode.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { named } from './talk.mjs';

export const usage = `jorch delegate [<commit>] --file <brief> [--since <commit>] [--model <provider/model[#variant]>] [--repo <name>]
  [--name <NAME>] [--send [--window]]
jorch delegate [<commit>] --to <NAME> --file <brief> [--since <commit>] [--send]
jorch delegate --forget <NAME>`;
export const options = {
  ...Object.fromEntries(['file', 'since', 'model', 'repo', 'name', 'to', 'forget'].map((name) => [name, { type: 'string' }])),
  send: { type: 'boolean' }, window: { type: 'boolean' },
};
const isName = (text) => named([text, 'one']); // as for `jorch frame`
export function valid(words, values) {
  const { file, since, model, repo, name, to, forget, send, window } = values;
  if (forget !== undefined) return !words.length && Object.keys(values).length === 1 && isName(forget);
  if (words.length > 1 || !file || since === '' || (model !== undefined && !isModel(model))) return false;
  if (to !== undefined) return isName(to) && [model, repo, name, window].every((one) => one === undefined);
  return (name === undefined || isName(name)) && (!window || Boolean(name !== undefined && send));
}
export const run = ([commit], asked) => delegate(openRegistry(), caller(), { commit, ...asked });
