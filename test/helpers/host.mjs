// What the host checks share: an API key pays for their sessions, never the subscription of whoever runs them. The variable
// gives the path of its file; the key itself is read by the harness alone. Without it, this import fails before any session.
import assert from 'node:assert/strict';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';

const NAME = 'HOST_CHECK_KEY_FILE'; // not JORCH_: repo.mjs erases those
const FILE = process.env[NAME] ?? '';
try {
  accessSync(FILE, constants.R_OK);
  assert.ok(FILE.startsWith('/') && statSync(FILE).size > 0);
} catch {
  throw new Error(`${NAME} must give the absolute path of a readable file that holds an API key: it pays for the host checks`);
}

export const KEY_FILE = FILE; // for the check of `--api-key-file`, which gives the path to jorch and reads nothing

// The settings of the temporary repository. A worktree has them only when they are committed. The variable of the harness for a
// key would do nothing: jorch gives its sessions a clean environment, and a dialog would ask about it.
export const hostSettings = (more = {}) =>
  JSON.stringify({ model: 'haiku', apiKeyHelper: `cat '${FILE.replaceAll("'", "'\\''")}'`, remoteControlAtStartup: false, ...more });

// Who has paid, by the conversations: `token` is the helper, `login` the subscription. Not documented, so seen at each check.
export function assertPaid(paths) {
  const rows = paths.flatMap((path) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const payers = new Set(rows.filter(({ type }) => type === 'api-request-route').map(({ credential }) => credential));
  assert.deepEqual([...payers], ['token'], 'the key alone pays for a host check');
}
