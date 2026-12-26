// Loaded into the process of a reading by NODE_OPTIONS: it is killed when it is about to write an answer of the forge in the push file,
// that is after all that it has to tell and before the file.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const { readFileSync, renameSync } = fs;
fs.renameSync = (from, to) => {
  const answered = String(to).endsWith('push/repo.json') && JSON.parse(readFileSync(from, 'utf8')).ci?.answered;
  if (answered > Number(process.env.DIE_AFTER)) process.kill(process.pid, 'SIGKILL');
  return renameSync(from, to);
};
syncBuiltinESMExports();
