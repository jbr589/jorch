// The size-S plan file, as docs/plan-format.md describes it: what this version runs, and a refusal for everything else.
import { relative, resolve } from 'node:path';
import { git, isList, oneLine, orRefuse, refuse, runGit, tryOr } from './config.mjs';
import { modelOf } from './policy.mjs';
import { checkTrunk, isOpen, refOf, split } from './repo.mjs';

// What is accepted for each key that a later version will open further, and the refusal of the others.
const PROFILE = {
  status: ['ready', 'plan-not-ready'],
  size: ['S', 'plan-size'],
  acceptance: ['yes or after or no', 'plan-acceptance'],
  publication: ['no', 'plan-publication'],
};
// When the human tries the work, by the `acceptance` of the header: before its merge, after it, or not at all.
const MOMENTS = { yes: 'before', after: 'after', no: 'none' };
const ROLES = ['implement', 'test', 'edit']; // those whose work ends with a commit
const SECTIONS = ['Definition of done', 'Task'];
const ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
export const BRIEFS = 'docs/briefs/';
export const isBrief = (path = '') => path.startsWith(BRIEFS);
// From this many points in its definition of done on, a plan is large: its go says it, and refuses nothing.
export const LARGE = 10;

const bad = (reason) => refuse('bad-plan', reason);

function pairs(text, pattern, where) {
  const found = {};
  for (const line of text.split('\n').filter((line) => line.trim())) {
    const [, key, value = ''] = pattern.exec(line) ?? bad(`${where}: cannot read "${line}"`);
    if (Object.hasOwn(found, key)) bad(`${where}: ${key} is given twice`);
    found[key] = value.trim();
  }
  return found;
}
// `- key: value`, which may go on over indented lines. An estimate may hold what `.` leaves out, as U+2028: it is never refused.
const items = (text, where) => pairs(text.replace(/\n {2,}(?=\S)/g, ' '), /^- ([a-zA-Z0-9]+):(?: (.*|(?<=^- estimate: )[^]*))?$/, where);

function exactly(found, keys, where, optional = []) {
  const known = [...keys, ...optional];
  for (const key of Object.keys(found)) if (!known.includes(key)) refuse('plan-key', `${where}: unknown key ${key}`);
  for (const key of keys) if (!Object.hasOwn(found, key)) bad(`${where}: ${key} is missing`);
}

function list(text, name) {
  const value = tryOr(() => JSON.parse(text), null);
  return isList(value) ? value : bad(`task: ${name} must be a JSON list of non-empty strings`);
}

// `40 min, 3 $` as { minutes, usd }; null when there is none; what cannot be read, as it is. It is shown, and decides nothing.
function estimateOf(text = null) {
  const [, minutes, usd] = /^(\d{1,9}) min, (\d{1,9}(?:\.\d{1,6})?) \$$/.exec(text) ?? [];
  return minutes ? { minutes: Number(minutes), usd: Number(usd) } : text;
}
export const estimateText = (it) =>
  (it === null ? 'none given' : typeof it === 'string' ? `cannot be read ("${oneLine(it)}")` : `${it.minutes} min, ${it.usd} $`);

export function parse(text) {
  const found = /^---\n([^]*?)\n---\n([^]*)$/.exec(text.replaceAll('\r\n', '\n'));
  const [, top, body] = found ?? bad('the file must start with a header between two --- lines');
  const header = pairs(top, /^([a-zA-Z0-9]+):(?: (.*))?$/, 'header');
  exactly(header, ['id', 'requires', ...Object.keys(PROFILE)], 'header');
  if (!ID.test(header.id)) bad('header: id is made of letters, digits and hyphens');
  for (const [key, [accepted, code]] of Object.entries(PROFILE)) {
    const known = accepted.split(' or ').includes(header[key]);
    if (!known) refuse(code, `${key} must be ${accepted} in this version, not "${header[key]}"`);
  }

  // Whether each prerequisite is done is a question for the launch.
  const requires = header.requires ? header.requires.split(',').map((id) => id.trim()) : [];
  if (requires.some((id, index) => !ID.test(id) || id === header.id || requires.indexOf(id) !== index)) {
    refuse('plan-requires', `requires lists the ids of other plans, separated by commas, each once, not "${header.requires}"`);
  }

  // Any other heading of this level is refused: what it says would reach nobody.
  const sections = body.split(/^## /m).slice(1).map((section) => /^(.*)\n?([^]*)$/.exec(section).slice(1));
  const titles = sections.map(([title]) => title.trim());
  const tasks = titles.filter((title) => /^tasks?\b/i.test(title));
  if (tasks.length > 1 || tasks[0] === 'Tasks') refuse('plan-tasks', 'this version runs a plan of one task');
  if (titles.join('\n') !== SECTIONS.join('\n')) bad(`the "## " headings must be ${SECTIONS.join(', then ')}, and no other`);
  const [done, task] = sections.map(([, content]) => content.trim());

  const dod = Object.entries(items(done, SECTIONS[0])).map(([id, item]) => ({ id, text: item }));
  if (!dod.length || dod.some(({ id, text: item }, index) => id !== `D${index + 1}` || !item)) {
    bad('the definition of done is a list of D1, D2... in this order, none of them empty');
  }
  // The fields end at the first empty line; the rest is the prompt, whatever it looks like.
  const [fields] = task.split(/\n\s*\n/, 1);
  const prompt = task.slice(fields.length).trim();
  const given = items(fields, 'task');
  exactly(given, ['role', 'scope', 'criterion'], 'task', ['tier', 'effort', 'estimate']);
  const { role, scope, criterion, estimate, ...level } = given;
  if (!ROLES.includes(role)) bad(`task: role must be one of ${ROLES.join(', ')}`);
  modelOf({ effort: level.effort }); // whether its tier has a model is asked at the go and at each start: the policy changes
  if (!prompt) bad('task: the prompt is missing, after an empty line');
  const texts = { role, scope: list(scope, 'scope'), criterion: list(criterion, 'criterion'), prompt, estimate: estimateOf(estimate) };
  return { id: header.id, requires, trial: MOMENTS[header.acceptance], dod, ...texts, ...level };
}

// The revision of a plan is the blob of its file on the trunk; null when the trunk has no such file.
export const revisionOf = (repo, trunk, path) =>
  runGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}:${path}`], [0, 1]).stdout.trim() || null;

// The authorized text, from its blob and from nowhere else: a worktree, or a later trunk, may say something different.
export const planAt = (repo, revision) =>
  parse(orRefuse('no-plan', `cannot read the plan ${revision}`, () => git(repo, ['cat-file', 'blob', revision])));

// The level at which the work of a plan is written, `text` being what it says at this revision: each field is the one of `go`, a
// gate, else the one of the text, never the one of a former go. The go that counts is the last one given on this revision; once
// withdrawn, it takes its level with it. `writer`: the model with which OpenCode writes, which only a go gives.
const LAST = `SELECT gate.id AS gate, tier, effort, writer, trial FROM gate JOIN plan ON plan.id = plan WHERE type = 'go' AND decision = 'go' AND plan.state <> 'no go'
  AND plan = ? AND gate.revision = ? ORDER BY decided_at DESC, gate.id DESC`;
export const lastGo = (tx, id, revision) => tx.get(LAST, id, revision);
export const levelOf = (tx, { id, revision }, { role, tier, effort }, go = lastGo(tx, id, revision)) =>
  ({ role, tier: go?.tier ?? tier ?? null, effort: go?.effort ?? effort ?? null, writer: go?.writer ?? null });
// The moment of the trial of a plan at a revision, found as its level is: `before`, `after` or `none`.
export const momentOf = (tx, { id, revision }, text, go = lastGo(tx, id, revision)) => go?.trial ?? text.trial;

// The plan as the trunk has it now, refused if it is outside the profile. `shown`: how a refusal names its file.
export function readPlan(repo, trunk, file, shown = (path) => path) {
  const path = relative(repo, resolve(repo, file));
  if (path.startsWith('..')) refuse('no-plan', `${file} is outside ${repo}`);
  const revision = revisionOf(repo, trunk, path) ?? refuse('no-plan', `there is no ${shown(path)} on ${trunk}`);
  return { path, revision, ...planAt(repo, revision) };
}

// The row of the repository whose trunk has the file of a go, and this `file` in it: the one that the word names, else the only one
// known, else the only one that has it. One that cannot be read may have it too: as long as work is open there, it is not guessed.
export function locate(tx, word) {
  const { repo: named, name, unknown } = split(tx, word);
  const known = named ? [named] : tx.all('SELECT * FROM repo ORDER BY label');
  if (known.length === 1 && !unknown) {
    checkTrunk(known[0]);
    return { ...known[0], file: name };
  }
  const at = (row) => ({ ...row, file: relative(row.path, resolve(row.path, name)) });
  const inside = known.map(at).filter(({ file }) => !file.startsWith('..'));
  const lost = inside.filter((row) => !tryOr(() => (checkTrunk(row), true), false));
  const found = inside.filter((row) => !lost.includes(row) && revisionOf(row.path, row.trunk, row.file));
  const full = (rows) => rows.map(({ label, file }) => `${label}:${file}`);
  if (found.length > 1) refuse('ambiguous-plan', `${word} is on several trunks: give one of ${full(found).join(', ')}`);
  const hidden = lost.find(({ path }) => isOpen(tx, path));
  if (hidden) {
    const say = `write which one you mean: ${full([...found, hidden]).join(', ')}`;
    refuse('which-repository', `${hidden.label} cannot be read and may have ${word} too: ${say}`);
  }
  const all = known.map(({ label }) => label).join(', ');
  return found[0] ?? refuse('no-plan', `no trunk that can be read has ${word}, among those of ${all}${unknown}`);
}

// The files of a trunk, or of a commit, that have a line of this pattern, each with what its header says, not a block that quotes one.
function headed(row, pattern, ref = `refs/heads/${row.trunk}`) {
  const hits = runGit(row.path, ['grep', '--no-color', '-zliE', pattern, ref, '--'], [0, 1]).stdout.split('\0').filter(Boolean);
  return hits.map((hit) => {
    const header = /^---\r?\n([^]*?)\n---\r?\n/.exec(git(row.path, ['cat-file', 'blob', hit]))?.[1] ?? '';
    const said = (key) => new RegExp(`^${key}: *(.*?)\\s*$`, 'm').exec(header)?.[1];
    return { id: said('id'), status: said('status'), requires: said('requires'), file: hit.slice(ref.length + 1) };
  });
}

// The same for those that have this id, in capitals or not, whatever their status.
export const withId = (row, name, ref) =>
  headed(row, `^id: *${name}[[:space:]]*$`, ref).filter(({ id }) => id?.toLowerCase() === name.toLowerCase());

const READY = '^status: *ready[[:space:]]*$';
// Refuses the first of these files that a commit has as a plan, ready, and that this version cannot run.
export function checkPlans(repo, commit, files) {
  const plans = headed({ path: repo }, READY, commit).filter(({ id, status, file }) => id && status === 'ready' && files.includes(file));
  for (const { file } of plans) {
    try {
      parse(git(repo, ['cat-file', 'blob', `${commit}:${file}`]));
    } catch (error) {
      throw Object.assign(error, { message: `${file}: ${error.message}` });
    }
  }
}

// The files that a commit has as plans or briefs, whatever their status, by their header.
export const planFiles = (repo, commit) => headed({ path: repo }, '^id:', commit)
  .filter(({ id, status }) => id && status !== undefined).map(({ file }) => file);

// The command of a new go, as a text of jorch gives it. A brief is never announced: only its question shows what it says.
export const askGo = (tx, { repo, path }) =>
  `jorch gate ask go ${isBrief(path) ? refOf(tx, { repo, name: path }) : '<plan file> --announce'}`;

// The plans of a trunk that are ready and have no go: the key `ready` of "The status" in docs/registry.md. One that cannot be read
// gives none.
export function readyPlans(tx, row) {
  const state = (id) => tx.get('SELECT state FROM plan WHERE repo = ? AND name = ?', row.path, id)?.state;
  const done = (ids) => ids.split(',').every((id) => !id.trim() || state(id.trim()) === 'done');
  const found = tryOr(() => (checkTrunk(row), headed(row, READY)), []);
  // A brief whose last question, about this very text, was answered "Not now".
  const last = `SELECT gate.state = 'decided' AND decision IS NULL AS off FROM gate JOIN plan ON plan.id = plan WHERE type = 'go'
    AND plan.repo = ? AND name = ? AND gate.revision = ? ORDER BY gate.id DESC`;
  const isOff = (id, file) => isBrief(file) && tx.get(last, row.path, id, revisionOf(row.path, row.trunk, file))?.off;
  return found.filter(({ id, status, requires = '', file }) =>
    id && status === 'ready' && (state(id) ?? 'no go') === 'no go' && done(requires) && !isOff(id, file));
}

// The plans of this id, in capitals or not, on the trunks known, or on the one that the word names: the row of the repository, with
// the `file` and the `id`. A header is read apart from `parse`: a plan of any status counts, and a block that quotes one does not.
export function plansNamed(tx, word) {
  const { repo: named, name, unknown } = split(tx, word);
  if (!ID.test(name)) refuse('no-plan', `${word} is not the id of a plan${unknown}`);
  return (named ? [named] : tx.all('SELECT * FROM repo ORDER BY label')).flatMap((row) => {
    checkTrunk(row); // one that cannot be read may have it too
    return withId(row, name).map((it) => ({ ...row, ...it }));
  });
}

export function namedPlan(tx, word) {
  const found = plansNamed(tx, word);
  if (found.length < 2) return found[0] ?? refuse('no-plan', `no trunk has a plan ${word}`);
  const files = found.map(({ label, file }) => `${label}:${file}`).join(', ');
  return refuse('ambiguous-plan', `${word} is the id of several plans: ${files}`);
}

// The row of a plan that had a go asked, or has a note, by its id or by the path of its file, with or without its repository.
// When several repositories have one, none is guessed. `none`: what to do without any. `as`: how to compare the names.
export function findPlan(tx, word, none = (unknown) => refuse('unknown-plan', `no go was ever asked for ${word}${unknown}`), as = '') {
  const { repo, name, unknown } = split(tx, word);
  const sql = `SELECT * FROM plan WHERE (name = ?1 ${as} OR path = ?1) AND repo = ifnull(?2, repo)`;
  const found = tx.all(sql, name, repo?.path ?? null);
  const full = found.map((plan) => refOf(tx, plan)).join(', ');
  if (found.length > 1) refuse('ambiguous-plan', `${word} is the name of several plans: give one of ${full}`);
  return found[0] ?? none(unknown);
}
