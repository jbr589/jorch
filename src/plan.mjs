// The size-S plan file, as docs/plan-format.md describes it: what this version runs, and a refusal for everything else.
import { relative, resolve } from 'node:path';
import { git, isList, orRefuse, refuse, runGit, tryOr } from './config.mjs';

// What is accepted for each key that a later version will open further, and the refusal of the others.
const PROFILE = {
  status: ['ready', 'plan-not-ready'],
  size: ['S', 'plan-size'],
  acceptance: ['yes or no', 'plan-acceptance'],
  publication: ['no', 'plan-publication'],
};
const ROLES = ['implement', 'test', 'edit']; // those whose work ends with a commit
const SECTIONS = ['Definition of done', 'Task'];
const ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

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
// `- key: value`, which may go on over indented lines.
const items = (text, where) => pairs(text.replace(/\n {2,}(?=\S)/g, ' '), /^- ([a-zA-Z0-9]+):(?: (.*))?$/, where);

function exactly(found, keys, where) {
  for (const key of Object.keys(found)) if (!keys.includes(key)) refuse('plan-key', `${where}: unknown key ${key}`);
  for (const key of keys) if (!Object.hasOwn(found, key)) bad(`${where}: ${key} is missing`);
}

function list(text, name) {
  const value = tryOr(() => JSON.parse(text), null);
  return isList(value) ? value : bad(`task: ${name} must be a JSON list of non-empty strings`);
}

function parse(text) {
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
  exactly(given, ['role', 'scope', 'criterion'], 'task');
  const { role, scope, criterion } = given;
  if (!ROLES.includes(role)) bad(`task: role must be one of ${ROLES.join(', ')}`);
  if (!prompt) bad('task: the prompt is missing, after an empty line');
  const texts = { role, scope: list(scope, 'scope'), criterion: list(criterion, 'criterion'), prompt };
  return { id: header.id, requires, acceptance: header.acceptance === 'yes', dod, ...texts };
}

// The revision of a plan is the blob of its file on the trunk; null when the trunk has no such file.
export const revisionOf = (repo, trunk, path) =>
  runGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}:${path}`], [0, 1]).stdout.trim() || null;

// The authorized text, from its blob and from nowhere else: a worktree, or a later trunk, may say something different.
export const planAt = (repo, revision) =>
  parse(orRefuse('no-plan', `cannot read the plan ${revision}`, () => git(repo, ['cat-file', 'blob', revision])));

// The plan as the trunk has it now, refused if it is outside the profile.
export function readPlan(repo, trunk, file) {
  const path = relative(repo, resolve(repo, file));
  if (path.startsWith('..')) refuse('no-plan', `${file} is outside ${repo}`);
  const revision = revisionOf(repo, trunk, path) ?? refuse('no-plan', `there is no ${path} on ${trunk}`);
  return { path, revision, ...planAt(repo, revision) };
}

// The row of a plan that has already been submitted to a go, by its id or by the path of its file. When several repositories
// have one, it is the one of the last orchestrator.
export function findPlan(tx, name) {
  const found = tx.all('SELECT * FROM plan WHERE name = ? OR path = ?', name, name);
  const last = tx.get('SELECT repo FROM lease JOIN session ON address = session ORDER BY id DESC')?.repo;
  const here = found.filter(({ repo }) => repo === last);
  const [plan, other] = here.length ? here : found;
  if (other) refuse('ambiguous-plan', `${name} is a plan in ${plan.repo} and in ${other.repo}`);
  return plan ?? refuse('unknown-plan', `no go was ever asked for ${name}`);
}
