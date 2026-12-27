// What past sessions leave to learn from: their frictions, the findings of their reviews, and the refusals of jorch. Gathered here,
// never grouped by cause: no program can tell it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { quoted, shellQuote, shown, tryOr } from './config.mjs';
import { SCHEMA, TOOL, openRegistry } from './registry.mjs';
import { refOf, repoFor } from './repo.mjs';
import { isNone } from './report.mjs';
import { screened } from './secrets.mjs';

export const LISTS = ['frictions', 'findings', 'refusals'];
const LOCKED = 1000; // how long a refusal waits to be recorded, in milliseconds
const LONGEST = 300; // of a reason

// One event for a command that ends refused. The refusal has been said: nothing here adds to it, fails it, creates or upgrades a
// registry, and writes in none of a former schema: one that waits for its upgrade is left as it is. Its actor is T, since an old attempt or a closed session is refused any act. `line`: what was printed, screened whole,
// before the cut: a secret cut in two is no longer recognized.
export function recordRefusal(verb, code, line) {
  tryOr(() => {
    const registry = openRegistry({ readOnly: true, timeout: LOCKED });
    try {
      if (registry.get('SELECT schema FROM meta').schema !== SCHEMA) return;
      registry.write(TOOL, 'refused', (tx, event) => {
        const reason = tryOr(() => [...screened(line, 'a reason')].slice(0, LONGEST).join(''));
        Object.assign(event, { object: process.env.JORCH_SESSION || null, detail: { verb, code, reason } });
      });
    } finally {
      registry.close();
    }
  });
}

// As year, month and day, on this machine.
const day = (time) => new Date(time).toLocaleDateString('sv');

// The time at which the day `text` begins, or null when it is no date.
export function midnightOf(text) {
  const [, year, month, date] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? [];
  const time = year && new Date(Number(year), month - 1, Number(date)).getTime();
  return year && day(time) === text ? time : null;
}

// The sessions whose last report was filed in the period, and those closed in it without any: the newest first. The first sessions
// of a registry have no time of their own: the one of their first event stands for it.
const firstEvent = (act) => `(SELECT min(at) FROM event WHERE act = '${act}' AND object = address)`;
const SESSIONS = `SELECT * FROM (
  SELECT address, name, type, repo, fields, ifnull(report.at, ${firstEvent('report')}) AS time FROM session
    JOIN report ON report.session = address AND version = (SELECT max(version) FROM report WHERE session = address)
  UNION ALL
  SELECT address, name, type, repo, NULL, ifnull(closed_at, ${firstEvent('close')}) FROM session
    WHERE state = 'closed' AND NOT EXISTS (SELECT 1 FROM report WHERE session = address)
) WHERE time >= ?1 AND (?2 IS NULL OR repo = ?2) ORDER BY time DESC, CAST(substr(address, 2) AS INTEGER) DESC`;

const frictionOf = ({ fields }) => {
  const text = fields && JSON.parse(fields).Frictions;
  return text && !isNone(text) ? text : null;
};

// After the marks of a list, of bold or of code. In lower case: a line that begins with `Minor` is prose.
const FINDING = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(?:\*\*|__|`)*(critical|major|minor)(?![A-Za-z])/;
const VERDICT = /^[*_`]*Verdict:[*_`]* (.*), commit [*_`]*\w+[*_`.]*\s*$/gm;

// The number of findings that a verdict gives, or null when it gives none.
function totalOf(findings) {
  const count = /(\d+) +findings?\b/.exec(findings);
  if (count) return Number(count[1]);
  const grades = [...findings.matchAll(/(\d+) +(?:critical|major|minor)\b/g)];
  if (grades.length) return grades.reduce((sum, [, number]) => sum + Number(number), 0);
  return /\bno findings?\b/i.test(findings) ? 0 : null;
}

// The reviews of the output folder of a session: { path, findings, whole }. `whole`: its findings cannot be counted, so it is named
// to be read, and never passes for a clean one. So is what cannot be read, the folder included.
function reviewsOf(folder) {
  const unread = (path) => ({ path, findings: [], whole: true });
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    return error.code === 'ENOENT' ? [] : [unread(folder)];
  }
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md') && /review/i.test(entry.name));
  const texts = new Set(); // two files with the same text are one review
  return files.map(({ name }) => name).sort().flatMap((name) => {
    const path = join(folder, name);
    const text = tryOr(() => readFileSync(path, 'utf8'));
    if (text === undefined) return [unread(path)];
    if (texts.has(text)) return [];
    texts.add(text);
    const findings = text.split(/\r\n|\r|\n/).flatMap((line) => {
      const [, grade] = FINDING.exec(line) ?? [];
      return grade ? [{ grade, line }] : [];
    });
    const [verdict, other] = text.matchAll(VERDICT);
    return [{ path, findings, whole: !verdict || Boolean(other) || totalOf(verdict[1]) !== findings.length }];
  });
}

// The events `refused` of the period. Before the first one of the registry, those of integrations stand for them. `first`: its time.
function refusalsOf(registry, since, repo) {
  const { at: first } = registry.get("SELECT min(at) AS at FROM event WHERE act = 'refused'");
  const sql = `SELECT object, detail FROM event LEFT JOIN session ON address = object WHERE at >= ?1
    AND (act = 'refused' OR act = 'integration-refused' AND (?2 IS NULL OR at < ?2)) AND (?3 IS NULL OR repo = ?3) ORDER BY id`;
  const rows = registry.all(sql, since, first, repo).map(({ object, detail }) => {
    const { verb = 'integrate', code, reason } = JSON.parse(detail);
    return { session: object, verb, code, reason };
  });
  const codes = [...Map.groupBy(rows, ({ code }) => code)]
    .sort(([one, some], [other, more]) => more.length - some.length || one.localeCompare(other));
  // A zero must not pass for a quiet week.
  const recorded = first === null ? ', only those of integrations are recorded' : first > since ? `, recorded since ${day(first)}` : '';
  return { total: rows.length, codes, recorded };
}

// What an agent wrote: quoted, and no control character of it reaches a terminal, nor one that reverses a line. Tabs stay.
const data = (text) => quoted(text).split('\n').map((line) => line.split('\t').map(shown).join('\t')).join('\n');

const many = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

// One block for each session that has a text to show.
function blocks(registry, sessions, textsOf) {
  return sessions.flatMap((session) => {
    const texts = textsOf(session);
    if (!texts.length) return [];
    const { address, name, type } = session;
    const plan = registry.get('SELECT plan.repo, plan.name FROM run JOIN plan ON plan.id = run.plan WHERE session = ?', address);
    const head = `${address} ${name}, ${type}${plan ? `, plan ${refOf(registry, plan)}` : ''}`;
    return [[shown(head), ...texts].join('\n')];
  }).join('\n\n');
}

function refusalList({ codes }) {
  return codes.map(([code, rows]) => {
    const same = Map.groupBy(rows, ({ verb, session, reason }) => JSON.stringify([verb, session, reason]));
    const lines = [...same.values()].map((found) => {
      const [{ verb, session, reason }] = found;
      const times = found.length > 1 ? `, ${found.length} times` : '';
      return data(`${verb}, ${session ?? 'the human'}${times}${reason ? `: ${reason}` : ''}`);
    });
    return [`${shown(code)}: ${rows.length}`, ...lines].join('\n');
  }).join('\n\n');
}

export function lessons(registry, list, { since: given, repo: named }) {
  const ago = new Date();
  ago.setDate(ago.getDate() - 7);
  const since = given ?? day(ago);
  const start = midnightOf(since);
  const repo = named === undefined ? null : repoFor(registry, {}, named).path;
  const within = named === undefined ? '' : ` in ${named}`;
  const sessions = () => registry.all(SESSIONS, start, repo);
  const reviews = ({ address }) => reviewsOf(join(registry.dir, 'out', address));

  if (list === 'frictions') {
    const found = blocks(registry, sessions(), (session) => {
      const text = frictionOf(session);
      return text ? [data(text)] : [];
    });
    return found || `no friction since ${since}${within}`;
  }
  if (list === 'findings') {
    const found = blocks(registry, sessions(), (session) => reviews(session)
      .filter(({ findings, whole }) => whole || findings.length)
      .map(({ path, findings, whole }) =>
        [`${shown(path)}${whole ? ' (to read whole)' : ''}`, ...findings.map(({ line }) => data(line))].join('\n')));
    return found || `no finding since ${since}${within}`;
  }
  const refusals = refusalsOf(registry, start, repo);
  const { total, codes, recorded } = refusals;
  if (list === 'refusals') {
    if (!total) return `no refusal since ${since}${within}${recorded}`;
    return `${recorded ? `refusals since ${since}${within}${recorded}\n\n` : ''}${refusalList(refusals)}`;
  }

  const found = sessions();
  const naming = found.filter(frictionOf).length;
  const perSession = found.map(reviews);
  const counted = perSession.flat().filter(({ whole }) => !whole);
  const grades = ['critical', 'major', 'minor']
    .map((grade) => `${counted.flatMap(({ findings }) => findings).filter((one) => one.grade === grade).length} ${grade}`);
  const serious = ({ findings, whole }) => !whole && findings.some(({ grade }) => grade !== 'minor');
  const twice = perSession.filter((own) => own.filter(serious).length > 1).length;
  const repeated = named === undefined ? '' : ` --repo ${/^[\w./-]+$/.test(named) ? named : shellQuote(named)}`;
  const see = (which) => `See: jorch lessons ${which} --since ${since}${repeated}`;
  const listed = codes.map(([code, rows]) => `${shown(code)} ${rows.length}`).join(', ');
  return [
    `since ${since}${within}: ${many(found.length, 'session')}`,
    `frictions: ${many(naming, 'session')} name${naming === 1 ? 's' : ''} one. ${see('frictions')}`,
    `findings: ${grades.join(', ')} in ${many(counted.length, 'review')}, ${perSession.flat().length - counted.length} to read \
whole; ${many(twice, 'session')} had two reviews or more with a critical or major one. ${see('findings')}`,
    `refusals: ${total}${recorded}${listed && `: ${listed}`}. ${see('refusals')}`,
  ].join('\n');
}
