// Files the report of the calling session.
import { caller, openRegistry } from '../registry.mjs';
import { report } from '../report.mjs';

export const usage = 'jorch report <file>';
export function run([file]) {
  const { version, verdict, precheck } = report(openRegistry(), caller(), file);
  return `report ${version} is filed: ${verdict}, ${precheck}. What becomes of it reaches your jorch wait, in the background`;
}
