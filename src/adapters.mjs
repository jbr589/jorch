// The harness, the window and the process group, as the rest of jorch sees them. JORCH_ADAPTERS names a module that replaces
// this one: it must export the same functions.
import { fileURLToPath } from 'node:url';
import { refuse } from './config.mjs';
import * as harness from './harness/claude-code.mjs';
import * as scope from './runner/scope.mjs';
import * as tmux from './runner/tmux.mjs';

export { answeredBy, callerConversation, dialogWaits, fingerprint, humanSaid, isRules, whoWrote } from './harness/claude-code.mjs';
export { stop } from './runner/scope.mjs';
export { show, takeFailure } from './runner/tmux.mjs';

// To be called before any reservation: each refusal says what to do.
export function preflight(repo, permissionMode) {
  harness.checkMode(permissionMode);
  if (!scope.available()) refuse('no-user-manager', 'no systemd user manager answers, and jorch cannot stop a session without it');
  if (!tmux.available()) refuse('no-tmux', 'install tmux: a session runs in one of its windows');
  if (!harness.isTrusted(repo)) refuse('not-trusted', `run claude once in ${repo} and accept its trust question`);
}

// Opens the window of a start already reserved: `session` is the row that `take` returned. Its `harness_id`, when there is one,
// is the conversation that goes on.
export function open(registry, session, { cwd, prompt }) {
  const command = harness.launchArgs(session, tmux.outDir(registry, session.address), prompt);
  const file = tmux.launchFile(registry, session, { cwd, command });
  const pane = fileURLToPath(new URL('./runner/pane.mjs', import.meta.url));
  return tmux.openWindow(registry, session, scope.wrap(scope.groupName(registry, session), [process.execPath, pane, file]));
}
