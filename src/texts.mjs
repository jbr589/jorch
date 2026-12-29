// The command `texts` of `jorch.json`, played on a text before it lands: a matter of seconds, without preparation nor turn.
import { stripVTControlCharacters } from 'node:util';
import { oneLine, readProject, refuse, shown } from './config.mjs';
import { atCommit, quotable } from './git.mjs';
import { projectOf } from './repo.mjs';
import { hidden } from './secrets.mjs';

const DELAY = 60_000;

// Plays it on `commit`, what would land on `expected`, the trunk, which alone says the command. Red there and green on the trunk:
// refused. Returns the warning of any other end that is not green, else null.
export async function playTexts(registry, { repo, expected, commit }) {
  let texts;
  try {
    ({ texts } = readProject(repo, expected, projectOf(registry, repo, expected)));
  } catch (error) {
    // What stops no text today stops none, but it is said.
    return error.code === 'no-project-file' ? null : `texts was not played: ${error.message}`;
  }
  if (!texts) return null;
  const play = (at) => atCommit({ repo, dir: registry.dir, commit: at }, ({ run }) => run(texts, DELAY))
    .catch((error) => ({ code: null, signal: null, stdout: '', stderr: error.message }));
  const own = await play(commit);
  if (own.code === 0) return null;
  const { code, signal } = own;
  const { stdout, stderr, notes } = quotable(own);
  // No secret, before any cut. And a cut before the cleaning, which would take hours on a long run of spaces.
  const last = `${hidden(stdout)}\n${hidden(stderr)}`.slice(-5000);
  const end = shown(oneLine(stripVTControlCharacters(last))).slice(-500);
  const missing = notes.length ? ` [${notes.join('; ')}]` : '';
  const said = `(${signal ?? code ?? 'no start'}): ${end || (missing ? 'nothing else' : 'no output')}${missing}`;
  const command = `the command texts, ${texts.join(' ')},`;
  if (code === null) return `${command} gives no result on this text ${said}`; // not a red: the trunk is not asked
  const trunk = (await play(expected)).code;
  if (trunk === 0) refuse('texts-red', `${command} is red on this text and green on the trunk: correct what it names ${said}`);
  const there = trunk === null ? 'and gives no result on the trunk' : 'and on the trunk';
  return `${command} is red on this text ${there} ${said}`;
}
