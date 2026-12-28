// `/jorch:status`, in a session: the text of `jorch eta`, shown to the human and never given to the model. It answers the command by
// itself, without `next`, which would cost a turn. Its file `status.md`
// is in `plugin-commands/`: in `commands/`, it would be a command `/status` of this repository, which would take the place of the one
// of Claude Code.
//
// And the figures of the Claude quota, which each session has from its last answer, go to jorch. A window is `fresh` when its figure
// or its reset differ from those that this module last gave for it: a session left idle gives old ones again.
export function register(on) {
  const given = new Map();
  on('session.measure', async ($, e, next) => {
    try {
      const windows = e.rateLimits.map(Object).filter(({ kind }) => ['five_hour', 'seven_day'].includes(kind))
        .map(({ kind, percentUsed, resetsAt }) => {
          const last = given.get(kind);
          const fresh = !last || last.percentUsed !== percentUsed || last.resetsAt !== resetsAt;
          given.set(kind, { percentUsed, resetsAt });
          return { kind, percentUsed, resetsAt, fresh };
        });
      // Below the 30 seconds of a command without a timeout, and above what `usage` waits for its lock.
      if (windows.length) await $.process.run(['jorch', 'usage', '--take', JSON.stringify(windows)], { timeoutMs: 10_000 });
    } catch {
      // The quota is only shown: nothing of the session depends on it.
    }
    return next(e);
  });
  on('command.run', { command: 'jorch:status' }, async ($) => {
    let text;
    try {
      const { exitCode, stdout, stderr } = await $.process.run(['jorch', 'eta']);
      text = exitCode === 0 ? stdout : stderr || stdout || `jorch eta ended with exit code ${exitCode}, and said nothing`;
    } catch (error) {
      // It cannot be started, or it still ran after the timeout: the message says which.
      text = `jorch eta gave no answer: ${error.message}`;
    }
    return { text: text.replace(/\n$/, ''), isTextDisplayOnly: true };
  });
}
