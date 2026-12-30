// The names that jorch writes in its registry and publishes: the acts, by what refuses them, and the kinds of notices. It imports nothing.

// Only the human does these. A session may execute one of them when a decided gate says so.
export const HUMAN_ACTS = ['start', 'talk', 'frame', 'withdraw', 'abandon', 'reopen', 'repo', 'idea-drop', 'update', 'try', 'put-off', 'put-off-over'];

// Every act that `write` knows, by the `blocks` of an instruction that refuses it: `launch`, `integration` (the landing is an act
// of its own), `push`, `all`, or never, which also owes no acknowledgement. Every kind of notice follows. Both lists are published in
// docs/registry.md: any other name is a defect.
const CLASSES = {
  launch: 'talk frame reopen launch resume claim handover',
  integration: 'integrate integrated idea idea-drop brief',
  push: 'push',
  all: 'task-start task-write',
  never: `start withdraw abandon opening release released close removing removed abandoned ceiling SessionStart UserPromptSubmit
    Stop StopFailure PostToolUse gate-ask gate-answer task-check task-checked task-failed task-written sign prepared merge-found
    integration-refused report ack decide handled observed interactive closure-needed Interrupt PermissionRequest listen deliver
    request answer request-withdraw request-lapse note stopping takeover give-up given-up repo pushed push-failed cost
    heavy heavy-ended update refused trial try put-off put-off-over trial-end`,
};
export const BLOCKS = Object.fromEntries(
  Object.entries(CLASSES).flatMap(([kind, acts]) => acts.split(/\s+/).map((act) => [act, kind])));
export const ACTS = Object.keys(BLOCKS);
export const KINDS = [
  'report', 'sent-back', 'gate-decided', 'may-close', 'gate-lapsed', 'go-withdrawn', 'closure-needed', 'integration-blocked',
  'worktree-kept',
  'turn-failed', 'interrupted', 'failed-start', 'late', 'gate-unanswered', 'gate-waiting', 'silent', 'deaf', 'gate-unproven',
  'slot-free', 'request', 'answer', 'request-lapsed', 'request-overdue', 'instruction', 'instruction-again', 'instruction-over',
  'context', 'handover-failed', 'push-blocked', 'trunk-red', 'updated', 'leftovers', 'tried', 'trial-moment', 'trial-bad',
];
