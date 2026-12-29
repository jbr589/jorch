// What the merge would refuse about a commit, said before it: to the check of a task, and before the question of an acceptance.
import { matchesGlob, normalize } from 'node:path';
import { Refusal, loadAdapters, readProject, refuse } from './config.mjs';
import { changedFiles, commitOf, list, prepareMerge } from './git.mjs';
import { planAt } from './plan.mjs';
import { projectOf, refOf } from './repo.mjs';

const { isRules } = await loadAdapters();

// What neither a framing nor a talk may land, whatever else it lands: the rules that every session reads, and a plan that somebody
// relies on. Returns what refuses such a file.
export function guarded(tx, repo, who) {
  const sql = `SELECT path, name, state FROM plan WHERE repo = ? AND (state IN ('queued', 'running', 'done')
    OR EXISTS (SELECT 1 FROM run WHERE plan = plan.id AND live = 1))`;
  const held = new Map(tx.all(sql, repo).map((plan) => [plan.path, plan]));
  return (file) => {
    if (file === 'jorch.json' || isRules(file)) refuse('rules-file', `${who} never lands ${file}: a plan changes it`);
    const { name, state } = held.get(file) ?? {};
    const way = 'the human withdraws its go and its run ends first; a done plan is never rewritten';
    if (name) refuse('plan-held', `${file} is the plan ${refOf(tx, { repo, name })}, which is ${state}: ${way}`);
  };
}

// The files to run on the prepared commit: `own`, those of the work alone, and with them those of what landed beside it. A test
// that the work deletes is not one of them. `named`: the test files that the work of a talk names, in place of a criterion, which
// is then null; `earlier`: those that its former merges have changed or named, which never stand for a new test.
export function selectTests(repo, { expected, merge }, { test, notCode }, criterion, landed, { named = [], earlier = [] } = {}) {
  const isIn = (file, globs) => globs.some((glob) => matchesGlob(file, glob));
  const changed = changedFiles(repo, expected, merge);
  const patterns = (words) => words.map(normalize).filter((word) => !/\.\.|\{.*\{|.{999}/s.test(word)); // too long to compare
  const others = landed.flatMap(({ revision }) => (revision ? planAt(repo, revision).criterion : []));
  const [mine, theirs] = [patterns(criterion ?? []), patterns(others)];
  const beside = new Set(landed.flatMap((one) => one.changed));
  // What a talk has named is a file, not a pattern.
  const talked = new Set([...landed.flatMap((one) => one.named ?? []), ...earlier]);
  const present = list(repo, ['ls-tree', '-r', '--name-only', '--full-tree', '-z', merge]);
  const tests = present.filter((file) => isIn(file, test.match));
  const unknown = named.filter((file) => !tests.includes(file));
  if (unknown.length) refuse('no-tests', `${unknown.join(', ')}: no test file of the merge, by test.match`);
  const own = tests.filter((file) => changed.includes(file) || named.includes(file) || isIn(file, mine));
  const code = changed.filter((file) => !isIn(file, [...test.match, ...notCode]));
  const none = `no test changed, none named by ${criterion ? 'the criterion' : '--test'}`;
  if (code.length && !own.length) refuse('no-tests', `${none}, for ${code.join(', ')}`);
  const files = tests.filter((file) => own.includes(file) || beside.has(file) || talked.has(file) || isIn(file, theirs));
  return { files, own };
}

// The refusal that `jorch integrate` would give now about `head`, of the run `run`, for its tests or for a conflict with the
// present trunk, or null. The merge commit made to see it is left alone, as after a refused merge. Any other refusal or failure
// says nothing here: `jorch integrate` will.
export function foresee(tx, { id, session, repo, trunk, revision }, head, attempt) {
  try {
    const expected = commitOf(repo, `refs/heads/${trunk}`);
    const merge = prepareMerge({ repo, expected, head, run: id, session, attempt });
    const project = readProject(repo, expected, projectOf(tx, repo, expected));
    selectTests(repo, { expected, merge }, project, planAt(repo, revision).criterion, []);
    return null;
  } catch (error) {
    return error instanceof Refusal && ['no-tests', 'merge-conflict'].includes(error.code) ? error : null;
  }
}
