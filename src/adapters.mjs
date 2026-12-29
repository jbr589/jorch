// The harness, the window and the process group, as the rest of jorch sees them. JORCH_ADAPTERS names a module that replaces
// this one: it must export the same functions.
import { fileURLToPath } from 'node:url';
import { refuse } from './config.mjs';
import * as harness from './harness/claude-code.mjs';
import * as scope from './runner/scope.mjs';
import * as tmux from './runner/tmux.mjs';

export {
  answeredBy, archive, callerConversation, contextSize, costOf, dialogWaits, effortRival, fingerprint, hasWords, humanSaid, isRules,
  isTrusted, QUESTION_LIMIT, readConversations, refusalIn, typedByHuman, typedSince, whoWrote,
} from './harness/claude-code.mjs';
export { apart, living, stop } from './runner/scope.mjs';
export { markTab, show, takeFailure, wasKilled } from './runner/tmux.mjs';

// To be called before any reservation: each refusal says what to do. What may be wrong with a key goes to `warn` at once.
export function preflight(repo, permissionMode, keyFile, warn) {
  harness.checkMode(permissionMode);
  if (keyFile) [harness.checkKey(keyFile), ...harness.keyRivals(repo)].filter(Boolean).forEach((text) => warn?.(text));
  if (!scope.available()) refuse('no-user-manager', 'no systemd user manager answers, and jorch cannot stop a session without it');
  if (!tmux.available()) refuse('no-tmux', 'install tmux: a session runs in one of its windows');
  if (!harness.isTrusted(repo)) {
    // Where Claude Code was never logged in, it asks for a login before the trust question, unless it is given the key.
    const trust = `once in ${repo} and accept its trust question`;
    const keyed = () => `write ${JSON.stringify(harness.keySettings(keyFile))} to a file, then run claude --settings <that file>`;
    refuse('not-trusted', `${keyFile ? keyed() : 'run claude'} ${trust}`);
  }
  const newer = warn && harness.newerVersion(); // after the last refusal, and only for somebody to tell
  if (newer) warn(newer);
}

// Opens the window of a start already reserved: `session` is the row that `take` returned. Its `harness_id`, when there is one,
// is the conversation that goes on. `level`: { role, model, effort }, without a role for the session itself, or null.
export function open(registry, session, { cwd, prompt, level }) {
  const out = tmux.outDir(registry, session.address);
  const command = harness.launchArgs(session, out, prompt, level);
  const file = tmux.launchFile(registry, session, { cwd, command, env: harness.shellEnv(out) });
  const pane = fileURLToPath(new URL('./runner/pane.mjs', import.meta.url));
  const group = scope.groupName(registry, session);
  return tmux.openWindow(registry, session, scope.wrap(registry, group, [process.execPath, pane, file]));
}
