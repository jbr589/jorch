// Ends a run before its closure: by the human, or by the orchestrator when an arbitration gate says so.
export { abandon as run } from '../lifecycle.mjs';
export const usage = 'jorch abandon <session>';
