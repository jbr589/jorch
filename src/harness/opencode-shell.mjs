// The shell of OpenCode in its box: it plays nothing there. Its arguments go to jorch by the socket, one line of JSON, and jorch plays
// them in another box. What comes back is one line for each piece of output, `[1 or 2, base64]`, then `[0, exit code]`.
import { connect } from 'node:net';

let [code, rest] = [126, ''];
const socket = connect('/run/jorch/sock', () => socket.write(`${JSON.stringify({ args: process.argv.slice(2) })}\n`));
socket.setEncoding('utf8').on('data', (text) => {
  const lines = (rest + text).split('\n');
  rest = lines.pop();
  for (const [to, what] of lines.map((line) => JSON.parse(line))) {
    if (to) process[to === 1 ? 'stdout' : 'stderr'].write(Buffer.from(what, 'base64'));
    else code = what;
  }
});
socket.on('error', (error) => console.error(`jorch does not answer: ${error.message}`));
socket.on('close', () => { process.exitCode = code; });
