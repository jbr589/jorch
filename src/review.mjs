// What reads the answer of a reviewer: the lines that begin with a grade, the total of its verdict, and whether both agree. For
// `jorch integrate`, the question to deliver a commit with its findings, and `jorch lessons`.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { refuse, tryOr } from './config.mjs';
import { screened } from './secrets.mjs';

export const GRADES = ['critical', 'major', 'minor'];

// After the marks of a list, of bold or of code. In lower case: a line that begins with `Minor` is prose.
const FINDING = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(?:\*\*|__|`)*(critical|major|minor)(?![A-Za-z])/;

export const findingsOf = (text) => text.split(/\r\n|\r|\n/).flatMap((line) => {
  const [, grade] = FINDING.exec(line) ?? [];
  return grade ? [{ grade, line }] : [];
});

// The number of findings that a verdict gives, or null when it gives none.
export function totalOf(findings) {
  const count = /(\d+) +findings?\b/.exec(findings);
  if (count) return Number(count[1]);
  const grades = [...findings.matchAll(/(\d+) +(?:critical|major|minor)\b/g)];
  if (grades.length) return grades.reduce((sum, [, number]) => sum + Number(number), 0);
  return /\bno findings?\b/i.test(findings) ? 0 : null;
}

// The serious findings of these numbers, in words: `1 critical and 2 major findings`.
export function serious({ critical, major }) {
  const parts = [[critical, 'critical'], [major, 'major']].filter(([number]) => number);
  return `${parts.map((part) => part.join(' ')).join(' and ')} finding${critical + major > 1 ? 's' : ''}`;
}

// The review is the answer of the reviewer, whose last line names the commit it judges. Returns what the evidence keeps of it, and
// `subject`, of the question to deliver `head` with its serious findings, which another commit or another finding changes: null
// when it has none.
export function readReview(file, head) {
  const text = tryOr(() => readFileSync(file, 'utf8'), '');
  const verdicts = [...text.matchAll(/^`?(Verdict: .*, commit (\w+))`?\.?\s*$/gm)];
  if (verdicts.length !== 1 || verdicts[0][2] !== head) {
    refuse('not-reviewed', `${file} must hold one line "Verdict: <findings>, commit ${head}", of a review of that commit`);
  }
  const verdict = screened(verdicts[0][1], `the verdict of ${file}`);
  const findings = findingsOf(text);
  const counts = Object.fromEntries(GRADES.map((grade) => [grade, findings.filter((one) => one.grade === grade).length]));
  const said = verdict.slice('Verdict: '.length, verdict.lastIndexOf(', commit '));
  const uncounted = (gives, lines, grade = 'a grade') => refuse('not-reviewed', `${file}: its verdict gives ${gives}, and \
${lines} line${lines === 1 ? ' begins' : 's begin'} with ${grade}: have its reviewer correct its answer, each finding on a line that \
begins with its grade`);
  const total = totalOf(said);
  if (total !== findings.length) {
    uncounted(total === null ? 'no total that can be read' : `a total of ${total}`, findings.length);
  }
  for (const grade of GRADES) {
    const given = [...said.matchAll(new RegExp(`(\\d+) +${grade}\\b`, 'g'))];
    const sum = given.reduce((all, [, number]) => all + Number(number), 0);
    if (given.length && sum !== counts[grade]) uncounted(`${sum} ${grade}`, counts[grade], grade);
  }
  const lines = findings.filter(({ grade }) => grade !== 'minor').map(({ line }) => line);
  const digest = () => createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
  return { review: { file: resolve(file), verdict, ...counts }, subject: lines.length ? `deliver ${head} ${digest()}` : null };
}
