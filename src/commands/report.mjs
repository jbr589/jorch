// Files the report of the calling session.
import { causesOf } from '../decide.mjs';
import { covered } from '../finished.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { report } from '../report.mjs';

export const usage = 'jorch report <file>';
export function run([file]) {
  const registry = openRegistry();
  const row = report(registry, caller(), file);
  const { session, version, verdict, precheck } = row;
  const why = causesOf(row);
  const mark = why ? `${precheck}: ${why}` : precheck;
  const filed = `report ${version} is filed: ${verdict}, ${mark}. What becomes of it will be handed to you`;
  const cover = covered(registry, session, { inside: true });
  if (!cover || cover.why) return filed;
  return `${filed}\nG${cover.id}, the yes given ahead, covers ${session}: ask nothing, end your turn`;
}
