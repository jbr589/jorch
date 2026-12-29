// OpenCode writes code: it works in a throwaway copy of the head of a run, and what it has changed there comes back as one commit. Once
// OpenCode has had the copy, git never reads it, neither its files nor its settings: a filter or a submodule would run a program of its
// choice. jorch reads the copy itself, and git is only given contents, by its input.
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { git, refuse, runGit, tryOr } from './config.mjs';
import { harmless, makeCopy } from './delegate.mjs';
import { atCommit, blobs, changedFiles, commonOf, headOf, inFlight, list, ownFolders } from './git.mjs';
import { withOpencode } from './harness/opencode.mjs';

const LIMIT = 2 * 60 * 60_000; // for one call of OpenCode
const LARGEST = 20 * 2 ** 20; // of one file that comes back, in bytes

// Below, a path holds one character for each byte of its name, so that none is lost.
const bytes = (path) => Buffer.from(path, 'latin1');
const said = (path) => bytes(path).toString();
const under = (root, path) => Buffer.concat([Buffer.from(`${root}/`), bytes(path)]);
// The folders that hold a path, the outermost first: '' is the root.
const above = (path) => (path ? ['', ...[...path.matchAll(/\//g)].map(({ index }) => path.slice(0, index))] : []);
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);

// What the copy holds, but for the `.git` of its root and the folders of the submodules `links`. `files`: by path, each entry that is no
// folder, with a `mark` that differs once it has been touched: no program of the box can set the change time back. `repos`: the folders
// with a `.git` of their own. `unread`: the folders that cannot be read, which must not pass for empty ones.
function walk(root, links) {
  const [files, repos, unread] = [new Map(), new Set(), new Set()];
  const visit = (folder) => {
    try {
      for (const name of readdirSync(under(root, folder), 'latin1')) {
        const path = folder ? `${folder}/${name}` : name;
        if (name === '.git') {
          if (folder) repos.add(folder);
          continue;
        }
        const stat = lstatSync(under(root, path), { bigint: true });
        if (!stat.isDirectory()) {
          files.set(path, {
            isFile: stat.isFile(), isLink: stat.isSymbolicLink(), isRun: Boolean(stat.mode & 0o100n), size: stat.size,
            mark: `${stat.ino} ${stat.size} ${stat.mode} ${stat.ctimeNs}`,
          });
        } else if (!links.has(path)) visit(path);
      }
    } catch {
      unread.add(folder);
    }
  };
  visit('');
  return { files, repos, unread };
}

// The content of a file, or the target of a link; null for what is neither, what cannot be read and what is too large.
function contentOf(root, path, { isFile, isLink, size }) {
  if ((!isFile && !isLink) || size > LARGEST) return null;
  try {
    return isLink ? readlinkSync(under(root, path), 'buffer') : readFileSync(under(root, path));
  } catch {
    return null;
  }
}

// Which of `paths` git ignores by these `.gitignore` files, [path, content], asked in the new folder `folder`, which holds nothing else.
function ignored(repo, folder, rules, paths) {
  mkdirSync(folder);
  for (const [path, content] of rules) {
    mkdirSync(under(folder, dirname(path)), { recursive: true });
    writeFileSync(under(folder, path), content);
  }
  const args = [`--git-dir=${commonOf(repo)}`, '--work-tree=.', 'check-ignore', '--no-index', '--stdin', '-z'];
  // `./` before each name: git would take `:!x` for a pattern, and end the whole call.
  const input = bytes(paths.map((path) => `./${path}\0`).join(''));
  const { stdout } = runGit(folder, args, [0, 1], input, { GIT_INDEX_FILE: join(folder, '..', 'no-index') }, 'latin1');
  return new Set(stdout.split('\0').filter(Boolean).map((one) => one.slice(2)));
}

const ASKED = ['filter', 'ident', 'working-tree-encoding', 'eol', 'text', 'crlf']; // `crlf`: the former name of `text`
// By path, the attributes that the `.gitattributes` of the commit `head` give, whatever those of the files of a worktree say, asked in
// `target` with its settings. The merge in `land` reads its rules in the same way.
function attributesOf(target, head, paths) {
  const input = bytes(paths.map((path) => `${path}\0`).join(''));
  const args = [`--attr-source=${head}`, 'check-attr', '--stdin', '-z', ...ASKED];
  const fields = runGit(target, args, [0], input, {}, 'latin1').stdout.split('\0');
  return new Map(paths.map((path, at) => [path, Object.fromEntries(ASKED.map((name, n) => [name, fields[(at * ASKED.length + n) * 3 + 2]]))]));
}

const isFilter = (value) => !['unspecified', 'unset'].includes(value);

// Whether a commit would hold something else than these bytes of the disk. `atInput`: `core.autocrlf` is `input`.
function isConverted(attributes, content, atInput) {
  const { filter, ident, 'working-tree-encoding': encoding, eol, text, crlf } = attributes;
  if ([filter, ident, encoding].some(isFilter)) return true;
  const known = (value) => (['set', 'unset', 'input', 'auto'].includes(value) ? value : null);
  const kind = known(text) ?? known(crlf);
  if (kind === 'unset') return false; // no line end of such a file is converted, whatever `eol` says
  if (eol === 'crlf') return true;
  if (!content.includes('\r\n')) return false;
  // With `auto`, git converts no file that it takes for binary, and one with a NUL byte is binary for it.
  if (kind === 'auto' || (atInput && !kind && eol !== 'lf')) return !content.includes(0);
  return kind === 'set' || kind === 'input' || eol === 'lf';
}

// What OpenCode has done to the copy `root`, between the walks `before` and `after`, as entries for the index, their content stored:
// { added, deleted, left }. `tree`: the files of the head, by path, with their mode and blob.
function takeBack({ repo, temporary, root, before, after, tree, links, worktree, head, atInput }) {
  const touched = [...after.files.keys()].filter((path) => before.files.get(path)?.mark !== after.files.get(path).mark);
  const gone = [...before.files.keys()].filter((path) => !after.files.has(path));
  const whole = new Set([...after.repos, ...after.unread]);
  const isWithin = (path) => [...above(path), path].some((folder) => whole.has(folder));
  // Of those folders, the outermost ones that hold something of OpenCode.
  const folders = [...whole].filter((folder) => !above(folder).some((one) => whole.has(one))
    && (after.unread.has(folder) || !before.repos.has(folder)
      || [...touched, ...gone].some((path) => path.startsWith(`${folder}/`))));
  const changed = touched.filter((path) => !isWithin(path));
  const deleted = gone.filter((path) => tree.has(path) && !isWithin(path));

  // What git ignores stays out, unless the head tracks it, by the rules of the head or by those of the copy.
  const tracked = new Set([...tree.keys()].flatMap((path) => [...above(path), path]));
  const asked = [...changed, ...folders.map((folder) => `${folder}/`)].filter((path) => !tracked.has(path.replace(/\/$/, '')));
  const heads = [...tree].filter(([path, { mode }]) => nameOf(path) === '.gitignore' && mode.startsWith('100'));
  const texts = blobs(repo, heads.map(([, { id }]) => id)).map((text) => bytes(text));
  const byHead = ignored(repo, join(temporary, 'head'), heads.map(([path], at) => [path, texts[at]]), asked);
  const copies = [...after.files].filter(([path, entry]) => nameOf(path) === '.gitignore' && entry.isFile)
    .map(([path, entry]) => [path, contentOf(root, path, entry)]).filter(([, content]) => content);
  const byCopy = ignored(repo, join(temporary, 'copy'), copies, asked);
  const isOut = (path) => byHead.has(path) || byCopy.has(path);
  // A file that only the copy lets in would go without a word: it is named.
  let left = [...byHead].filter((path) => !byCopy.has(path)).map((path) => path.replace(/\/$/, ''));
  left = left.concat(folders.filter((folder) => !isOut(`${folder}/`)).map((folder) => folder || '.'));

  // Each `.gitattributes` of the head stays, and no other one comes: nothing that OpenCode writes may call a filter at the merge. A
  // folder of that name counts too: a file in it would take the place of the file of the head.
  const isRules = (path) => path.split('/').includes('.gitattributes');
  const taken = changed.filter((path) => !isOut(path));
  // A submodule keeps its number: nothing takes its place, or that of a folder above it.
  const overLink = (path) => links.has(path) || [...links].some((link) => link.startsWith(`${path}/`));
  left = left.concat(taken.filter((path) => isRules(path) || overLink(path)));
  const usable = taken.filter((path) => !isRules(path) && !overLink(path));

  let attributes;
  try {
    attributes = attributesOf(worktree.path, head, usable);
  } catch {
    attributes = attributesOf(repo, head, usable); // the worktree has gone meanwhile: `land` refuses, and names the commit
  }
  const added = [];
  for (const path of usable) {
    const entry = after.files.get(path);
    const content = contentOf(root, path, entry);
    if (content === null || (entry.isFile && isConverted(attributes.get(path), content, atInput))) {
      left.push(path);
      continue;
    }
    const mode = entry.isLink ? '120000' : entry.isRun ? '100755' : '100644';
    added.push({ path, mode, id: git(repo, ['hash-object', '-w', '--no-filters', '--stdin'], content) });
  }

  const taking = new Set(added.map(({ path }) => path));
  // It goes only with its folder, when a file takes the place of that.
  const isKept = (path) => isRules(path) && !above(path).some((folder) => taking.has(folder));
  return { added, deleted: deleted.filter((path) => !isKept(path)), left: left.concat(deleted.filter(isKept)) };
}

// The files of a tree or of an index, by path, from the output of `ls-tree -r -z` or `ls-files -s -z`.
const entriesOf = (stdout, pattern) => new Map(stdout.split('\0').filter(Boolean).map((line) => {
  const [, mode, id, path] = pattern.exec(line);
  return [path, { mode, id }];
}));

// The totals of the conversation `id`, from what OpenCode exports of it, of which nothing else is kept: it holds the whole
// conversation. What cannot be read is null.
async function usedBy(say, id) {
  const { code, stdout } = await say('session', 'export', '--standalone', '--sanitize', id);
  const info = Object(code === 0 ? tryOr(() => JSON.parse(stdout).info, null) : null);
  const { input, output, reasoning = 0, cache } = Object(info.tokens);
  const { read, write: stored = 0 } = Object(cache);
  const sum = (...counts) => (counts.every(Number.isFinite) ? counts.reduce((all, one) => all + one) : null);
  return { read: sum(input, stored), written: sum(output, reasoning), cached: sum(read), usd: sum(info.cost) };
}

// The tree of the index of `env`, which starts as the head, with what comes back. A name that git refuses goes to `left`.
function treeOf({ repo, head, tree, env }, { added, deleted, left }) {
  const zero = '0'.repeat(head.length);
  const lines = [...deleted.map((path) => `0 ${zero}\t${path}\0`), ...added.map(({ path, mode, id }) => `${mode} ${id}\t${path}\0`)];
  runGit(repo, ['update-index', '-z', '--index-info'], [0], bytes(lines.join('')), env);
  const held = entriesOf(runGit(repo, ['ls-files', '-s', '-z'], [0], '', env, 'latin1').stdout, /^(\d+) (\w+) \d\t([^]*)$/);
  for (const { path } of added) if (!held.has(path)) left.push(path);

  // Whatever the list above has missed: the rules of the head must be those of the merge, but where a file has taken their folder.
  const taking = new Set(added.map(({ path }) => path));
  const rules = (files) => [...files.keys()].filter((path) => nameOf(path) === '.gitattributes');
  const differ = [...new Set([...rules(tree), ...rules(held)])].filter((path) => held.get(path)?.id !== tree.get(path)?.id
    || held.get(path)?.mode !== tree.get(path)?.mode).filter((path) => held.has(path) || !above(path).some((one) => taking.has(one)));
  if (differ.length) refuse('attributes-changed', `the commit would change the rules of ${differ.map(said).join(', ')}: none is made`);
  return git(repo, ['write-tree'], '', env);
}

// Whether git goes through the folder `root` to read the file of this absolute path: each link on the way is followed, one that leads to
// nothing too. `root` has no link in it.
function goesThrough(root, file) {
  const names = file.split('/');
  let [at, follows] = ['/', 40];
  while (names.length) {
    const next = join(at, names.shift()); // `at` has no link in it, so `..` is its parent
    if (next === root || next.startsWith(`${root}/`)) return true;
    let target;
    try {
      target = readlinkSync(next);
    } catch {
      at = next;
      continue;
    }
    if (!follows--) return false; // git gives up too
    if (isAbsolute(target)) at = '/';
    names.unshift(...target.split('/'));
  }
  return false;
}

// What would lose the work once it is done, or let the rules of the merge differ from those that were asked: refused before anything is sent.
function refuseUnfit(repo, worktree, head) {
  const { path } = worktree;
  try {
    runGit(path, [`--attr-source=${head}`, 'check-attr', 'filter', '--', 'x']);
  } catch (error) {
    refuse('git-too-old', `writing needs git 2.41 or later, for --attr-source: ${error.message}`);
  }
  // `check-attr` prints such a filter as it prints no filter.
  if (runGit(path, ['config', '--get-regexp', '^filter\\.(unset|unspecified)\\.'], [0, 1]).status === 0) {
    refuse('converted-files', `${path} has settings for a filter named unset or unspecified, which git does not tell from no filter`);
  }
  // `--attr-source` does not cover this file of rules, nor the one that git reads where the setting is absent. The home alone leads to
  // the latter: the git that jorch runs has no XDG_CONFIG_HOME.
  const set = runGit(path, ['config', '--type=path', '--get', 'core.attributesFile'], [0, 1]);
  const rules = set.status === 0 ? set.stdout.replace(/\n$/, '') : join(homedir(), '.config/git/attributes');
  if (rules && (!isAbsolute(rules) || goesThrough(realpathSync(path), rules))) {
    refuse('converted-files', `the file of attributes ${rules} is relative or leads into ${path}, where the work could change its rules`);
  }
  try {
    for (const who of ['AUTHOR', 'COMMITTER']) git(repo, ['var', `GIT_${who}_IDENT`]);
  } catch (error) {
    refuse('no-identity', `git cannot commit in ${repo}: ${error.message}`);
  }
}

// Moves the branch of the run, its index and its files to `commit`, unless something has happened there meanwhile. The rules of the head
// are those of the look and of the merge, as they were for the question: a `.gitattributes` which git ignores there changes none.
function land(repo, worktree, head, commit) {
  const kept = `the work is in the commit ${commit}, which is not merged`;
  let now;
  try {
    now = headOf(worktree);
  } catch (error) {
    refuse('head-moved', `${error.message}: ${kept}`);
  }
  if (now !== head) refuse('head-moved', `${worktree.branch} is now at ${now}, not at ${head}: ${kept}`);
  let files;
  try {
    ({ files } = inFlight(repo, worktree, worktree.branch, false));
  } catch (error) {
    refuse('merge-failed', `${worktree.path} cannot be read: ${error.message}: ${kept}`);
  }
  if (files.length) refuse('dirty-worktree', `files not committed in ${worktree.path}: ${files.join(', ')}: ${kept}`);
  const rules = `--attr-source=${head}`;
  try {
    // A `.gitattributes` that git ignores there may take a filter of the head away, or give one: the worktree was clean by its own
    // rules, and the merge would find a file changed, read it again through its filter, or put it aside.
    const seen = git(worktree.path, [rules, 'status', '--porcelain', '-uno', '--ignore-submodules=all']);
    if (seen) throw new Error(`changed by the rules of the head: ${seen.split('\n').map((line) => line.slice(3)).join(', ')}`);
    const merge = ['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', commit];
    runGit(worktree.path, [rules, '-c', 'core.hooksPath=/dev/null', ...merge]);
  } catch (error) {
    const advice = 'find the cause before you merge by hand, since a plain `git merge` deletes an ignored file that is in its way';
    refuse('merge-failed', `${error.message}: ${advice}: ${kept}`);
  }
}

// Has OpenCode work in a copy of the head of the run, and commits what it has changed on the branch of the run, in its worktree. `what`:
// { repo, worktree: { path, branch, state }, prepare, model, programs, id, title, prompt, message, asking }, `programs` being those of the
// second box. `dir` is the state folder, `asking`
// is called just before OpenCode is: nothing has left until then.
// Returns { outcome, commit, files, left, answer, why, used }: `outcome` is `written`, `cut` or `nothing`, `commit` the head that the
// run has then, `files` those of the new commit, `left` the entries that did not come back, `why` the reason of a cut, `used` the
// totals of the conversation `id`. A refusal once the commit is made has its `commit`, `files` and `used`.
export async function write(dir, { repo, worktree, prepare, model, programs, id, title, prompt, message, asking }) {
  const head = headOf(worktree);
  const dirty = inFlight(repo, worktree, worktree.branch, false).files;
  if (dirty.length) refuse('dirty-worktree', `files not committed in ${worktree.path}: ${dirty.join(', ')}`);
  refuseUnfit(repo, worktree, head);
  const autocrlf = (...type) => git(worktree.path, ['config', ...type, '--default=false', 'core.autocrlf']);
  const atInput = autocrlf().toLowerCase() === 'input';
  if (!atInput && autocrlf('--type=bool') === 'true') {
    refuse('converted-files', `core.autocrlf is true in ${worktree.path}: no file of the copy would be the one that a commit holds`);
  }
  const listed = runGit(repo, ['ls-tree', '-r', '-z', '--full-tree', head], [0], '', {}, 'latin1').stdout;
  const all = entriesOf(listed, /^(\d+) \w+ (\w+)\t([^]*)$/);
  const links = new Set([...all].filter(([, { mode }]) => mode === '160000').map(([path]) => path));
  const tree = new Map([...all].filter(([path]) => !links.has(path)));
  const what = { commit: head, files: list(repo, ['ls-tree', '-r', '-z', '--name-only', head]), repo };

  const temporary = mkdtempSync(join(tmpdir(), 'jorch-write-'));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, 'index') };
    runGit(repo, ['read-tree', head], [0], '', env);
    const done = await withOpencode(async (ask, open, say) => ({ ...await atCommit({ repo, dir, commit: head, prepare }, async (checkout) => {
      const root = checkout.path;
      makeCopy(root, what);
      const before = walk(root, links);
      let [answer, why] = ['', undefined];
      asking?.();
      try {
        answer = await ask(checkout, model, title, prompt, id, undefined, LIMIT);
      } catch (error) {
        if (error.code !== 'opencode-failed') throw error;
        why = error.message; // what is written comes back too
      }
      ownFolders(root);
      const back = takeBack({ repo, temporary, root, before, after: walk(root, links), tree, links, worktree, head, atInput });
      return { ...back, answer: harmless(answer), why: why && harmless(why) };
    }), used: await usedBy(say, id) }), programs);

    const written = treeOf({ repo, head, tree: all, env }, done);
    const isSame = written === git(repo, ['rev-parse', `${head}^{tree}`]);
    const commit = isSame ? head : git(repo, ['commit-tree', written, '-p', head, '-F', '-'], message);
    const files = isSame ? [] : changedFiles(repo, head, commit);
    const { answer, why, used } = done;
    try {
      if (!isSame) land(repo, worktree, head, commit);
    } catch (error) {
      throw Object.assign(error, { commit, files, used });
    }
    const outcome = why !== undefined ? 'cut' : isSame ? 'nothing' : 'written';
    return { outcome, commit, files, left: done.left.sort().map(said), answer, why, used };
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
