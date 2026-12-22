// Launches a plan that has its go: by the orchestrator, or by the human.
import { launch } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch launch <plan>';
export async function run([plan]) {
  const { session, look } = await launch(openRegistry(), caller(), plan);
  return `${session.address} runs ${plan}. See it with: ${look}`;
}
