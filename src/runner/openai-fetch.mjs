// The one call of openai-quota.mjs, in a process of its own: a name of host that is being looked up cannot be stopped, and would hold
// the command that asked far beyond its time, while this process is killed. The address and the headers come on the standard input,
// since no argument of a process may hold a token. It writes the status and the body, or nothing: no text of an error leaves it.
import { text } from 'node:stream/consumers';

try {
  const [address, headers] = JSON.parse(await text(process.stdin));
  const answer = await fetch(address, { headers, redirect: 'error' });
  process.stdout.write(JSON.stringify([answer.status, await answer.text()]));
} catch {
  process.exitCode = 1;
}
