// Preloaded in a jorch command by a test: a delay of more than a minute, or than `OVER` ms, passes 200 times faster, or `TIMES` times,
// and is written in the file `DELAYS`. With `PASSED`, it passes once the file `<PASSED>-<delay>` is there instead. A criterion and a test
// run get a clean environment, and nothing of this. The command of a `jorch-heavy` inherits it.
import { appendFileSync, existsSync } from 'node:fs';

const timer = globalThis.setTimeout;
globalThis.setTimeout = (act, delay, ...rest) => {
  if (!(delay > (process.env.OVER ?? 60_000))) return timer(act, delay, ...rest);
  appendFileSync(process.env.DELAYS, `${delay}\n`);
  if (!process.env.PASSED) return timer(act, delay / (process.env.TIMES ?? 200), ...rest);
  const look = setInterval(() => {
    if (!existsSync(`${process.env.PASSED}-${delay}`)) return;
    clearInterval(look);
    act(...rest);
  }, 10);
  return look;
};
