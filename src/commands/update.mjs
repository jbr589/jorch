// Installs a commit of jorch in its own folder, whatever sessions are open. `--into` is the call by which the code installed asks the code
// of that commit to do it: nobody types it.
import { install, update } from '../update.mjs';

export const usage = 'jorch update <commit>';
export const options = { into: { type: 'string' } };
export const run = ([commit], { into }) => (into === undefined ? update(commit) : install(commit, into));
