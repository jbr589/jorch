// Files the report of the calling session.
import { covered } from '../finished.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { report } from '../report.mjs';

export const usage = 'jorch report <file>';
export function run([file]) {
  const registry = openRegistry();
  const { session, version, verdict, precheck } = report(registry, caller(), file);
  const filed = `report ${version} is filed: ${verdict}, ${precheck}. What becomes of it will be handed to you`;
  const cover = covered(registry, session, { inside: true });
  if (!cover || cover.why) return filed;
  return `${filed}\nG${cover.id}, the yes given ahead, covers ${session}: ask nothing, end your turn`;
}
