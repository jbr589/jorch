// The slice of the registry of a host test. An empty one stays active, with the limit that was set on it: a test that opens a real group
// takes both away. That very slice and nothing else: stopping a slice stops all that it holds, and `app-jorch.slice` holds the real
// sessions of the machine.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

export const sliceName = ({ id }) => {
  assert.match(id, /^[0-9a-f]+$/);
  return `app-jorch-${id}.slice`;
};

export function dropSlice(registry) {
  for (const verb of ['stop', 'revert']) spawnSync('systemctl', ['--user', verb, sliceName(registry)], { timeout: 30_000 });
}

// The id is read at once: the folder of the registry may be gone at the end of the test.
export function sliceAtEnd(t, registry) {
  const own = { id: registry.id };
  t.after(() => dropSlice(own));
}
