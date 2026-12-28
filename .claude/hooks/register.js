// `/jorch:status`, in a session: the text of `jorch eta`, shown to the human and never given to the model. It answers the command by
// itself, without `next`, which would cost a turn. Its file `status.md`
// is in `plugin-commands/`: in `commands/`, it would be a command `/status` of this repository, which would take the place of the one
// of Claude Code.
export function register(on) {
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
