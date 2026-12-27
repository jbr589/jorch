// What the merge would refuse about a commit, said before it: to the check of a task, and before the question of an acceptance.
import { matchesGlob, normalize } from 'node:path';
import { Refusal, readProject, refuse } from './config.mjs';
import { changedFiles, commitOf, list, prepareMerge } from './git.mjs';
import { planAt } from './plan.mjs';
import { projectOf } from './repo.mjs';

// The files to run on the prepared commit: `own`, those of the work alone, and with them those of what landed beside it. A test
// that the work deletes is not one of them.
export function selectTests(repo, { expected, merge }, { test, notCode }, criterion, landed) {
  const isIn = (file, globs) => globs.some((glob) => matchesGlob(file, glob));
  const changed = changedFiles(repo, expected, merge);
  const named = (words) => words.map(normalize).filter((word) => !/\.\.|\{.*\{|.{999}/s.test(word)); // too long to compare
  const others = landed.flatMap(({ revision }) => (revision ? planAt(repo, revision).criterion : []));
  const [mine, theirs] = [named(criterion), named(others)];
  const beside = new Set(landed.flatMap((one) => one.changed));
  const present = list(repo, ['ls-tree', '-r', '--name-only', '--full-tree', '-z', merge]);
  const tests = present.filter((file) => isIn(file, test.match));
  const own = tests.filter((file) => changed.includes(file) || isIn(file, mine));
  const code = changed.filter((file) => !isIn(file, [...test.match, ...notCode]));
  if (code.length && !own.length) refuse('no-tests', `no test changed, none named by the criterion, for ${code.join(', ')}`);
  const files = tests.filter((file) => own.includes(file) || beside.has(file) || isIn(file, theirs));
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
