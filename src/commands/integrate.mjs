// Asks for the merge of the work of the calling session into the trunk.
import { oneLine } from '../config.mjs';
import { integrate } from '../integrate.mjs';
import { caller, openRegistry } from '../registry.mjs';

export const usage = 'jorch integrate --review <file>';
export const options = { review: { type: 'string' } };
export const valid = (words, { review }) => !words.length && Boolean(review);

// What the merge of a run has played, from its evidence. A framing, which plays no test, gets no line.
function testsLine({ run, evidence }) {
  if (run === null) return '';
  const { tests } = JSON.parse(evidence) ?? {};
  if (!tests) return '\ntests: not recorded';
  const { files, ran, criterion, suite } = tests;
  const named = files.slice(0, 10).map(oneLine).join(', ');
  const more = files.length > 10 ? `, and ${files.length - 10} more` : '';
  const none = suite ? 'none played apart, since no code changes and no test of the work was selected'
    : 'none, since no code changes and no test was selected';
  const played = files.length ? `${ran} ran in ${files.length} file${files.length > 1 ? 's' : ''}: ${named}${more}` : none;
  const again = criterion ? 'The criterion was played again on the merge.'
    : 'The criterion was not played again: the merge holds the files that the check has judged.';
  return `\ntests: ${played}. ${again}${suite ? ' The whole suite was played on the merge.' : ''}`;
}

export async function run(words, { review }) {
  const row = await integrate(openRegistry(), caller(), review);
  return `${row.head} is integrated: ${row.expected}..${row.merge}${testsLine(row)}`;
}
