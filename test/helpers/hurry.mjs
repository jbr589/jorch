// Preloaded in a jorch command by a test: a delay of more than a minute, or than `OVER` ms, passes 200 times faster, or `TIMES` times,
// and is written in the file `DELAYS`. Nothing that jorch starts inherits it: a criterion and a test run get a clean environment.
import { appendFileSync } from 'node:fs';

const timer = globalThis.setTimeout;
globalThis.setTimeout = (act, delay, ...rest) => {
  if (!(delay > (process.env.OVER ?? 60_000))) return timer(act, delay, ...rest);
  appendFileSync(process.env.DELAYS, `${delay}\n`);
  return timer(act, delay / (process.env.TIMES ?? 200), ...rest);
};
