// Asks for the merge of the work of the calling session into the trunk.
import { oneLine } from '../config.mjs';
import { integrate } from '../integrate.mjs';
import { whereItGoes } from '../push.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { tryCommand } from '../trials.mjs';

export const usage = 'jorch integrate --review <file>   (in a talk: jorch integrate [--review <file>])';
export const options = { review: { type: 'string' } };
export const valid = (words, { review }) => !words.length && review !== '';

// What the merge of a run or of a talk has played, from its evidence. A framing, which plays no test, gets no line.
function testsLine({ run, evidence }, talk) {
  if (run === null && !talk) return '';
  const { tests } = JSON.parse(evidence) ?? {};
  if (!tests) return '\ntests: not recorded';
  const { files, ran, criterion, suite } = tests;
  const named = files.slice(0, 10).map(oneLine).join(', ');
  const more = files.length > 10 ? `, and ${files.length - 10} more` : '';
  // A talk may name no test though its code changes, as when it only deletes one.
  const since = talk ? 'since' : 'since no code changes and';
  const none = suite ? `none played apart, ${since} no test of the work was selected` : `none, ${since} no test was selected`;
  const played = files.length ? `${ran} ran in ${files.length} file${files.length > 1 ? 's' : ''}: ${named}${more}` : none;
  const again = criterion ? ' The criterion was played again on the merge.'
    : ' The criterion was not played again: the merge holds the files that the check has judged.';
  return `\ntests: ${played}.${talk ? '' : again}${suite ? ' The whole suite was played on the merge.' : ''}`;
}

export async function run(words, { review }) {
  const registry = openRegistry();
  const row = await integrate(registry, caller(), review);
  const sql = "SELECT repo.* FROM session JOIN repo ON repo.path = session.repo WHERE address = ? AND type = 'talk'";
  const talk = registry.get(sql, row.session);
  const leaves = talk ? `\n${whereItGoes(registry, registry.dir, talk)}` : '';
  const untried = JSON.parse(row.evidence)?.untried
    ? `\nNobody has tried this commit. Its trial stays in the list: ${tryCommand(row.session)}` : '';
  return `${row.head} is integrated: ${row.expected}..${row.merge}${testsLine(row, talk)}${untried}${leaves}`;
}
