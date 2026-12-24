// The repositories: the human adds each one once, and says where its folder has moved. Anybody lists them.
import { loadAdapters } from '../config.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { add, lacks, move } from '../repo.mjs';

export const usage = `jorch repo add <path> [--name <name>] [--trunk <branch>] | repo list
  | repo move <name> <new path> [--without <commit>]...`;
export const options = { name: { type: 'string' }, trunk: { type: 'string' }, without: { type: 'string', multiple: true } };
export function valid([act, ...words], values) {
  const only = (count, ...names) => words.length === count && Object.keys(values).every((name) => names.includes(name));
  if (act === 'add') return only(1, 'name', 'trunk');
  return act === 'move' ? only(2, 'without') : act === 'list' && only(0);
}

export async function run([act, word, path], { without, ...asked }) {
  const registry = openRegistry();
  await loadAdapters(); // for `lacks`
  const rows = {
    // With the ones that it has set aside, which wait for their new path.
    add: () => registry.all("SELECT * FROM repo WHERE path = ?1 OR instr(path, ?1 || '//') = 1 ORDER BY path",
      add(registry, caller(), word, asked).path),
    move: () => [move(registry, caller(), word, path, without)],
    list: () => registry.all('SELECT * FROM repo ORDER BY label'),
  }[act]();
  const missing = (row) => lacks(row).map((text) => `warning: ${text}`);
  const lines = rows.flatMap((row) => [`${row.label}: ${row.path}, trunk ${row.trunk}`, ...missing(row)]);
  return lines.join('\n') || 'no repository is known: jorch repo add <path>';
}
