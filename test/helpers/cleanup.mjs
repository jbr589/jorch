// The end of a test. `t.after` runs its hooks in the order of registration, and a folder is made before what writes in it. So one
// hook for each test: it stops what the test started, the last one first, and only then removes its folders.
import { rmSync } from 'node:fs';

const tests = new WeakMap();

function ending(t) {
  let end = tests.get(t);
  if (end) return end;
  tests.set(t, (end = { stops: [], folders: [] }));
  t.after(async () => {
    for (const stop of end.stops.reverse()) await stop();
    for (const folder of end.folders) rmSync(folder, { recursive: true, force: true });
  });
  return end;
}

export const removeAtEnd = (t, folder) => void ending(t).folders.push(folder);
// `stop` resolves once what it stops writes nothing more.
export const stopAtEnd = (t, stop) => void ending(t).stops.push(stop);

// A command of `run`: killed if it still runs, and waited for.
export function killAtEnd(t, running) {
  stopAtEnd(t, () => (running.child.kill('SIGKILL'), running));
  return running;
}
