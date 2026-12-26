// What a session asks of another: sends a request, takes one back, gives one up, or lists them.
import { observe } from '../pending.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { giveUp, list, send, withdraw } from '../request.mjs';

export const usage = `jorch request <JORCH|plan|address> <question|act> --file <text> [--follows <id>]
    [--object <o> [--revision <r>]]
  | request --withdraw <id> | request --lapse <id> <reason> | request --list`;
const text = ['file', 'object', 'revision', 'follows', 'withdraw', 'lapse'];
export const options = { ...Object.fromEntries(text.map((name) => [name, { type: 'string' }])), list: { type: 'boolean' } };
const isId = (word) => /^Q?[1-9]\d*$/.test(word);
const idOf = (word) => Number(word.replace('Q', ''));

export function valid(words, values) {
  const only = (...names) => Object.keys(values).every((name) => names.includes(name));
  if (values.list) return !words.length && only('list');
  if (values.withdraw !== undefined) return !words.length && only('withdraw') && isId(values.withdraw);
  if (values.lapse !== undefined) return words.length === 1 && words[0].trim() !== '' && only('lapse') && isId(values.lapse);
  const { file, object, revision, follows = '1' } = values;
  const asked = words.length === 2 && ['question', 'act'].includes(words[1]) && Boolean(file);
  return asked && only('file', 'object', 'revision', 'follows') && !(revision && !object) && isId(follows);
}

export function run([first, type], { list: all, withdraw: back, lapse, follows, ...values }) {
  const [registry, actor] = [openRegistry(), caller()];
  observe(registry); // what the trunk or a deadline has changed is recorded before the request is read
  if (all) return list(registry);
  if (back) return withdraw(registry, actor, idOf(back));
  if (lapse) return giveUp(registry, actor, idOf(lapse), first.trim());
  return send(registry, actor, { ...values, to: first, type, follows: follows && idOf(follows) });
}
