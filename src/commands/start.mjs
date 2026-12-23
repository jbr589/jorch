// The act of the human that starts the orchestrator, or puts another one in its place.
import { startOrchestrator } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch start <repository> --permission-mode <mode> [--api-key-file <absolute path>] [--trunk <branch>] [--replace]';
export const options = {
  trunk: { type: 'string' }, 'permission-mode': { type: 'string' }, 'api-key-file': { type: 'string' }, replace: { type: 'boolean' },
};
// An empty value, as of a variable that is not set, must never fall back in silence on the account. On one line, as every message.
export const valid = (words, { 'permission-mode': mode, 'api-key-file': key }) =>
  words.length === 1 && Boolean(mode) && (key === undefined || /^\/[^\r\n]*$/.test(key));

const paidBy = (key) => (key ? `the key of ${key} paid` : 'Claude Code paid as it is set up');

export async function run([path], { trunk, 'permission-mode': mode, 'api-key-file': keyFile = null, replace }) {
  const asked = { path, trunk, mode, replace, keyFile };
  const { session, look, before, warning } = await startOrchestrator(openRegistry(), caller(), asked);
  const pays = `the key of ${keyFile} pays for this session and for those started from now on. The agents can read this file.`;
  const changed = before && before.key_file !== keyFile;
  return [
    `${session.address} is the orchestrator. See it with: ${look}`,
    ...(keyFile ? [pays] : []),
    ...(warning ? [`warning: ${warning}`] : []),
    ...(changed ? [`the payer has changed: until now ${paidBy(before.key_file)}. The open sessions keep theirs.`] : []),
  ].join('\n');
}
