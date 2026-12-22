// The act of the human that starts the orchestrator, or puts another one in its place.
import { startOrchestrator } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch start <repository> --permission-mode <mode> [--trunk <branch>] [--replace]';
export const options = { trunk: { type: 'string' }, 'permission-mode': { type: 'string' }, replace: { type: 'boolean' } };
export const valid = (words, { 'permission-mode': mode }) => words.length === 1 && Boolean(mode);
export async function run([path], { trunk, 'permission-mode': mode, replace }) {
  const { session, look } = await startOrchestrator(openRegistry(), caller(), { path, trunk, mode, replace });
  return `${session.address} is the orchestrator. See it with: ${look}`;
}
