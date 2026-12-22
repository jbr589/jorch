// Tells whether this repository could be made public now. It publishes nothing.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';

const PUBLIC_LICENSE = /^\s*(?:MIT License|ISC License|BSD [23]-Clause License|Apache License|Mozilla Public License|GNU (?:Affero |Lesser )?General Public License)/i;
const lists = JSON.parse(readFileSync('publish.json', 'utf8'));
const problems = [];

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const inList = (file, name) => lists[name].some((pattern) => matchesGlob(file, pattern));
// A file in both lists is private: `docs/**` is public, `docs/plans/**` is not.
const hidden = files.filter((file) => inList(file, 'private'));
for (const file of files) {
  if (!hidden.includes(file) && !inList(file, 'public')) problems.push(`${file}: in neither list of publish.json`);
}

if (!PUBLIC_LICENSE.test(readFileSync('LICENSE', 'utf8'))) problems.push('LICENSE: not a public license');

// With CI set, private terms that cannot be checked are a failure: here that holds on a workstation too.
const content = spawnSync(process.execPath, [join(import.meta.dirname, 'check-content.mjs')], {
  stdio: 'inherit', env: { ...process.env, CI: 'true' },
});
if (content.status !== 0) problems.push('content check: failed');

for (const problem of problems) console.error(problem);
console.log(`check-publish: ${files.length - hidden.length} public files, ${hidden.length} private, ${problems.length} problems`);
process.exitCode = problems.length ? 1 : 0;
