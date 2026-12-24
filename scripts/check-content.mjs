// Refuses content that must not be public: run from the root of the repository (npm does it).
// A finding names the file, the line and the rule, never the text found: the output of CI is read by more people.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';

// Domains reserved for examples are free to use, and so are `git@host:`, `name@1.2.3` and `name@1.service`.
const EMAIL = new RegExp([
  /(?<![\w.+-])(?!git@[\w.-]+:)[\w.+-]+@/,
  /(?!\d+\.\d)(?!(?:[\w-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost|service|scope|slice)(?![\w-]))/,
  /(?:[\w-]+\.)+[a-z]{2,}/,
].map((part) => part.source).join(''), 'i');

const RULES = [
  // The last two forms are a Windows folder and a home folder flattened into one name by a harness.
  ['home-path', /(?<![\w.~-])\/(?:(?:home|Users)\/[\w.-]+|root\/[\w.-])|\b[a-z]:\\{1,2}Users\\|(?<![\w-])-(?:home|Users)-\w/i],
  ['email', EMAIL, (file) => file !== 'LICENSE'],
  ['private-host', /(?<![\w.])(?:10\.\d+|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+(?!\w|\.\d)/],
  ['private-host', /(?<![\w:])f[cd][\da-f]{2}:[\da-f:]*:[\da-f]*/i],
  ['private-host', /[\w-]\.(?:lan|corp|intranet|localdomain|home\.arpa|ts\.net)(?![\w-]|\.\w)/i],
  // `x.local` is also ordinary code: it is a host only in an address.
  ['private-host', /(?:\/\/|@)[\w.-]+\.(?:local|internal|home)(?![\w-]|\.\w)|\b[\w-]+\.(?:local|internal|home):\d/i],
  ['private-host', /\w:\/\/(?!localhost:)[a-z][\w-]*:\d/i],
  ['iso-date', /(?<!\d)(?:19|20)\d\d-[01]\d-[0-3]\d(?!\d)/, (file) => /^docs\/(?:spec|plans)\//.test(file)],
];

function fail(message) {
  console.error(`check-content: ${message}`);
  process.exit(1);
}

function readTerms(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    fail(`the file of JORCH_PRIVATE_TERMS cannot be read (${error.code})`);
  }
  // A byte order mark left in place would silently disable the first pattern.
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      return [new RegExp(line, 'iu')];
    } catch {
      return fail(`invalid pattern at line ${index + 1} of the file of JORCH_PRIVATE_TERMS`);
    }
  });
}

const terms = process.env.JORCH_PRIVATE_TERMS ? readTerms(process.env.JORCH_PRIVATE_TERMS) : [];
if (!terms.length && process.env.CI) fail('JORCH_PRIVATE_TERMS gives no pattern: private terms cannot be checked');

// Files not added yet are read too, so that a finding shows before the commit.
const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
const files = [...new Set(listed.split('\0').filter(Boolean))];
const isPrivate = (text) => terms.some((term) => term.test(text));
let findings = 0;

files.forEach((file, index) => {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat || stat.isDirectory()) return;
  const content = stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file, 'utf8');
  const label = isPrivate(file) ? `(name withheld, entry ${index + 1} of git ls-files)` : file;
  // Line 0 is the name of the file.
  [file, ...content.split(/\r?\n/)].forEach((text, line) => {
    const found = RULES.filter(([, pattern, applies]) => (!applies || applies(file)) && pattern.test(text)).map(([rule]) => rule);
    if (isPrivate(text)) found.push('private-term');
    for (const rule of new Set(found)) {
      findings += 1;
      console.error(`${label}:${line}: ${rule}`);
    }
  });
});

console.log(`check-content: ${files.length} files, ${findings} findings, ${terms.length
  ? `${terms.length} private patterns` : 'private terms NOT checked (JORCH_PRIVATE_TERMS gives none)'}`);
process.exitCode = findings ? 1 : 0;
