// What a scan finds, and what it does not: the same cases with the false scanner in CI and with the real one in `test/host`.
import { makeRepo } from './repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEnv } from '../../src/config.mjs';
import { prepareMerge } from '../../src/git.mjs';
import { scan, scanLeaving } from '../../src/scan.mjs';
import { noScripts } from './noexec.mjs';
import { BINARY, OWN, RULE, excusing, planted, without } from './scanner.mjs';

const refs = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();
// The branch `dev`, whose first commit `base` is what the remote holds: `files`, and the rules of the scanner itself.
function setUp(t, files = {}) {
  const made = makeRepo(t, { 'a.txt': 'one\n', '.gitleaks.toml': OWN, ...files });
  const base = made.git('rev-parse', 'dev');
  const of = (to, rules = base, freed = [], from = base) => scan(made.repo, from, to, rules, freed);
  // A merge of `parents` whose content is the one of the first, with these files changed. Moves no branch.
  const merge = (parents, files) => {
    const [first] = parents;
    made.git('checkout', '-q', '--detach', first);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(made.repo, name), text);
    made.git('add', '-A');
    const tree = made.git('write-tree');
    made.git('reset', '-q', '--hard');
    made.git('checkout', '-q', 'main');
    return made.git('commit-tree', tree, ...parents.flatMap((one) => ['-p', one]), '-m', 'merge');
  };
  // A commit beside `dev`, on top of `base`.
  const beside = (changes) => {
    const tip = made.git('rev-parse', 'dev');
    made.git('branch', '-f', 'dev', base);
    const commit = made.commit(changes, `beside with ${Object.keys(changes)}`);
    made.git('branch', '-f', 'dev', tip);
    return commit;
  };
  // A commit on `dev` that changes nothing, whose message is this one to the letter.
  const say = (text) => {
    const args = ['commit-tree', 'dev^{tree}', '-p', 'dev'];
    const commit = execFileSync('git', ['-C', made.repo, ...args], { env: cleanEnv(), input: text, encoding: 'utf8' }).trim();
    made.git('branch', '-f', 'dev', commit);
    return commit;
  };
  return { ...made, base, of, merge, beside, say };
}
const found = async (scanning, ...findings) => assert.deepEqual((await scanning).findings.sort(), findings.sort());

// Each way to hide a text from a git that reads the repository itself, by name: `git` acts there, `home` is the home folder of whoever scans.
const DRIVER = ['config', 'diff.hidden.textconv', 'true'];
export const BLINDS = {
  'the attributes of the repository': ({ git, repo }) => {
    mkdirSync(join(repo, '.git/info'), { recursive: true });
    writeFileSync(join(repo, '.git/info/attributes'), '*.txt diff=hidden\n');
    git(...DRIVER);
  },
  'the attributes of the human': ({ home }) => {
    mkdirSync(join(home, '.config/git'), { recursive: true });
    writeFileSync(join(home, '.config/git/attributes'), '*.txt diff=hidden\n');
    writeFileSync(join(home, '.gitconfig'), '[diff "hidden"]\n\ttextconv = true\n');
  },
  'git replace': ({ git, repo }, commit) => {
    if (!commit) return;
    const clean = execFileSync('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { env: cleanEnv(), input: 'clean\n', encoding: 'utf8' });
    git('replace', git('rev-parse', `${commit}:token.txt`), clean.trim());
  },
  'color.ui': ({ git }) => git('config', 'color.ui', 'always'),
  'format.pretty': ({ git }) => git('config', 'format.pretty', 'oneline'),
  // Written in each commit made from now on: a reader that obeys it gets other characters for the message.
  'i18n.commitEncoding': ({ git }) => git('config', 'i18n.commitEncoding', 'UTF-16LE'),
};

// The findings in what leaves, as `<file>:<line>:<rule>`, `-` before what is found in the base alone.
const places = (found) => found.map(({ file, line, rule, ofBase }) => `${ofBase ? '-' : ''}${file}:${line}:${rule}`);
const leaves = async (made, commit, base, rules = made.base) => places((await scanLeaving(made.repo, commit, base, rules)).findings);
// `count` lines that say their number, so that a file that changes in part is still found again after a rename.
const filler = (count, from = 1) => Array.from({ length: count }, (_, at) => `line ${from + at}\n`).join('');

export function playCases(test) {
  test('what leaves: each file of the commit is read, whatever brought it, and no message, each with the id of its content', async (t) => {
    const made = setUp(t);
    const secret = planted();
    const old = made.commit({ 'src/\u00e9 b.txt': `x\n${secret}\n` }, `add ${planted()}`);
    const head = made.commit({ 'b.txt': `${planted()}\n`, 'twice.txt': `${planted()} ${planted()}\n` }, 'more');
    const { findings: found } = await scanLeaving(made.repo, head, null, made.base);
    assert.deepEqual(places(found), [`b.txt:1:${RULE}`, `src/\u00e9 b.txt:2:${RULE}`, `twice.txt:1:${RULE}`]);
    assert.deepEqual(found.map((one) => one.blob), ['b.txt', 'src/\u00e9 b.txt', 'twice.txt'].map((file) => made.git('rev-parse', `${head}:${file}`)));
    assert.ok(!JSON.stringify(found).includes(secret.slice(8)));
    assert.deepEqual(await leaves(made, old, null), [`src/\u00e9 b.txt:2:${RULE}`]);
  });

  test('what leaves with a base: a line that the diff takes out or shows is found, once, and one that it leaves out is not', async (t) => {
    const token = () => `${planted()}\n`;
    const [removed, context, shifted, far, renamed, moved, gone, link, unchanged] = Array.from({ length: 9 }, token);
    const made = setUp(t, {
      'removed.txt': `a\n${removed}b\n`,
      'context.txt': `${context}b\n`,
      'shifted.txt': `${filler(8)}${shifted}b\n`,
      'far.txt': `${far}${filler(8)}end\n`,
      'renamed.txt': `${renamed}${filler(8)}`,
      'moved.txt': `${filler(8)}${moved}`,
      'gone.txt': `x\n${gone}`,
      'link.txt': link.trim(),
      'unchanged.txt': unchanged,
    });
    const plain = made.commit({
      'renamed.txt': null,
      'moved.txt': null,
      'removed.txt': 'a\nb\n',
      'context.txt': `${context}c\n`,
      // A line added just above, in the same part of the diff.
      'shifted.txt': `${filler(8)}new\n${shifted}c\n`,
      'far.txt': `${far}${filler(8)}END\n`,
      'renamed2.txt': `${renamed}other\n${filler(7, 2)}`,
      'moved2.txt': `${filler(8)}${moved}`,
      'gone.txt': null,
    });
    // `link.txt` becomes a link whose target is, to the byte, what it held.
    made.git('read-tree', plain);
    made.git('update-index', '--cacheinfo', `120000,${made.git('rev-parse', `${made.base}:link.txt`)},link.txt`);
    const head = made.git('commit-tree', made.git('write-tree'), '-p', plain, '-m', 'a link');
    made.git('read-tree', 'HEAD');
    const kept = ['context.txt:1', 'far.txt:1', 'link.txt:1', 'moved2.txt:9', 'renamed2.txt:1', 'shifted.txt:10', 'unchanged.txt:1'].map((one) => `${one}:${RULE}`);
    const out = ['gone.txt:2', 'link.txt:1', 'removed.txt:2'].map((one) => `-${one}:${RULE}`);
    const [gonePlace, linkPlace, removedPlace] = out;
    const [contextPlace, farPlace, linkKept, movedPlace, renamedPlace, shiftedPlace, unchangedPlace] = kept;
    assert.deepEqual(await leaves(made, head, made.base), [contextPlace, farPlace, gonePlace, linkKept, linkPlace, movedPlace, removedPlace,
      renamedPlace, shiftedPlace, unchangedPlace]);
    assert.deepEqual(await leaves(made, head, null), kept);
    const { findings: found } = await scanLeaving(made.repo, head, made.base, made.base);
    assert.equal(found.find((one) => one.file === 'gone.txt').blob, made.git('rev-parse', `${made.base}:gone.txt`));
  });

  test('what leaves with a base: a finding of several lines counts when the diff holds any of them, and one is not another', async (t) => {
    const rules = `${OWN}
[[rules]]
id = "own-long"
regex = '''BEGIN-k\\n(?:[a-z]+\\n){6}END-k'''

[[rules]]
id = "own-short"
regex = '''BEGIN-s\\n[a-z]+\\nEND-s'''

[[rules]]
id = "own-before"
regex = '''needle[0-9]{8}'''
path = '''^old'''

[[rules]]
id = "own-after"
regex = '''needle[0-9]{8}'''
path = '''^new'''
`;
    const block = (sixth) => `BEGIN-k\na\nb\nc\nd\n${sixth}\nf\nEND-k\n`;
    const short = 'BEGIN-s\nabc\nEND-s\n';
    const needle = ['nee', 'dle12345678'].join('');
    const made = setUp(t, {
      '.gitleaks.toml': rules,
      'long.txt': block('e'),
      'broken.txt': `${short}${filler(8)}`,
      'old.txt': `${needle}\n${filler(8)}`,
    });
    const head = made.commit({
      'old.txt': null,
      'long.txt': block('E'),
      // The first block is cut in two, and the file holds another one further down.
      'broken.txt': `BEGIN-s\n1\nabc\nEND-s\n${filler(8)}${short}`,
      'new.txt': `${needle}\nother\n${filler(7, 2)}`,
      // The same rule at the very line of the cut block, in another file.
      'other.txt': short,
    });
    assert.deepEqual(await leaves(made, head, made.base), [
      'broken.txt:13:own-short', '-broken.txt:1:own-short', '-long.txt:1:own-long', 'new.txt:1:own-after', '-old.txt:1:own-before', 'other.txt:1:own-short',
    ]);
  });

  test('what leaves with a base: a block of several lines left in place counts once when its first line is not shown', async (t) => {
    const rules = `${OWN}
[[rules]]
id = "own-long"
regex = '''BEGIN-k\\n(?:[a-z]+\\n){6}END-k'''
`;
    const block = 'BEGIN-k\na\nb\nc\nd\ne\nf\nEND-k\n';
    const made = setUp(t, {
      '.gitleaks.toml': rules,
      'intact.txt': `${block}port 1\n`,
      'below.txt': `${filler(12)}${block}port 1\n`,
      'split.txt': `${block}port 1\n`,
    });
    const head = made.commit({
      'intact.txt': `${block}port 2\n`,
      // Another part of the diff, above, moves the block down.
      'below.txt': `new\n${filler(12)}${block}port 2\n`,
      // A line added inside the block, far from its first one: it is no longer in the new content.
      'split.txt': `${block.replace('f\n', 'f\ng\n')}port 1\n`,
    });
    assert.deepEqual(await leaves(made, head, made.base), ['below.txt:14:own-long', 'intact.txt:1:own-long', '-split.txt:1:own-long']);
  });

  test('what leaves with a base: a block that ends on a last line without a line feed goes on to the end of its file', async (t) => {
    const rules = `${OWN}
[[rules]]
id = "own-long"
regex = '''BEGIN-k\\n(?:[a-z]+\\n){6}END-k'''
`;
    const block = 'BEGIN-k\na\nb\nc\nd\ne\nf\nEND-k';
    const token = planted();
    const made = setUp(t, {
      '.gitleaks.toml': rules,
      'cut.txt': block,
      'ended.txt': `${block}\n`,
      'intact.txt': `port 1\n${block}`,
      'one.txt': `${token}\n${filler(8)}port 1`,
      'split.txt': block,
    });
    const head = made.commit({
      // The line taken out is too far from the first one to show it.
      'cut.txt': block.replace('e\n', 'E\n'),
      'ended.txt': `${block.replace('e\n', 'E\n')}\n`,
      // Left in place, moved down by a line, and shown in part.
      'intact.txt': `new\nport 2\n${block}`,
      'one.txt': `${token}\n${filler(8)}port 2`,
      // Nothing is taken out, and the first line of the block is not shown.
      'split.txt': block.replace('f\n', 'f\ng\n'),
    });
    assert.deepEqual(await leaves(made, head, made.base), ['-cut.txt:1:own-long', '-ended.txt:1:own-long', 'intact.txt:3:own-long',
      `one.txt:1:${RULE}`, '-split.txt:1:own-long']);
  });

  test('what leaves: a file whose name cannot be matched with that of git counts, each time as the content of its commit', async (t) => {
    const token = planted();
    const made = setUp(t, { 'sub/kept.txt': `${planted()}\n` });
    const input = (args, data) => execFileSync('git', ['-C', made.repo, ...args], { env: cleanEnv(), input: data, encoding: 'utf8' }).trim();
    // The name is not UTF-8: a sequence of three bytes, cut after the second one.
    const named = (parent, text) => {
      made.git('read-tree', parent);
      const blob = input(['hash-object', '-w', '--stdin'], text);
      input(['update-index', '--index-info'], Buffer.from(`100644 ${blob}\t"c\\342\\202.t"\n`));
      const commit = made.git('commit-tree', made.git('write-tree'), '-p', parent, '-m', 'a name');
      made.git('read-tree', 'HEAD');
      return commit;
    };
    const one = named(made.base, `${token}\n`);
    const two = named(one, `${token}\nmore\n`);
    const [name, kept] = ['c\ufffd\ufffd.t', 'sub/kept.txt'];
    const of = async (commit, base) => (await scanLeaving(made.repo, commit, base, made.base)).findings
      .map(({ file, ofBase, blob }) => [file, ofBase, blob]);
    const keptBlob = made.git('rev-parse', `${made.base}:${kept}`);
    assert.deepEqual(await of(one, null), [[name, false, one], [kept, false, keptBlob]]);
    assert.deepEqual(await of(two, null), [[name, false, two], [kept, false, keptBlob]]);
    // Deleted: found in the base alone, where the untouched file, which the diff does not hold, is not.
    const gone = made.git('commit-tree', `${made.base}^{tree}`, '-p', one, '-m', 'gone');
    assert.deepEqual(await of(gone, one), [[name, true, one], [kept, false, keptBlob]]);
    const later = made.git('commit-tree', `${made.base}^{tree}`, '-p', two, '-m', 'gone later');
    assert.deepEqual(await of(later, two), [[name, true, two], [kept, false, keptBlob]]);
  });

  test('what leaves: a file that the scanner would take for a binary one, or named in .gitattributes, is read, in the diff too', async (t) => {
    const attributes = '*.dat binary\n*.txt -diff\n';
    const files = () => ({
      ...Object.fromEntries(BINARY.map(([at, magic], rank) => [`magic-${String(rank).padStart(2, '0')}`, `${' '.repeat(at)}${magic}\n${planted()}\n`])),
      'nul.raw': `\0\n${planted()}\n`, 'set.dat': `${planted()}\n`, 'unset.txt': `${planted()}\n`,
    });
    const made = setUp(t, { '.gitattributes': attributes, ...files() });
    const names = Object.keys(files());
    const line = (file) => `${file}:${file.startsWith('magic') || file.startsWith('nul') ? 2 : 1}:${RULE}`;
    const head = made.commit(Object.fromEntries(names.map((name) => [name, `\0changed\n`])));
    assert.deepEqual(await leaves(made, made.base, null), names.sort().map(line));
    assert.deepEqual(await leaves(made, head, made.base), names.map((name) => `-${line(name)}`));
  });

  test('what leaves: the rules are those of the commit given, not those that leave, and no list of freed findings counts', async (t) => {
    const made = setUp(t);
    const head = made.commit({ '.gitleaks.toml': excusing('b.txt'), 'b.txt': `${planted()}\n` });
    assert.deepEqual(await leaves(made, head, null, made.base), [`b.txt:1:${RULE}`]);
    assert.deepEqual(await leaves(made, head, null, head), []);
    const mark = made.commit({ 'c.txt': `${planted()} # ${['gitleaks', 'allow'].join(':')}\n` });
    assert.deepEqual(await leaves(made, mark, null, made.base), [`b.txt:1:${RULE}`, `c.txt:1:${RULE}`]);
    assert.equal((await scanLeaving(made.repo, mark, null, made.base)).unusable, false);
    const broken = made.commit({ '.gitleaks.toml': 'no rules at all\n' });
    const { findings, unusable } = await scanLeaving(made.repo, mark, null, broken);
    assert.deepEqual([places(findings), unusable], [[`b.txt:1:${RULE}`, `c.txt:1:${RULE}`], true]);
  });

  test('a secret is found in each commit, corrected by a later one or not, and in a message, by its place and never by its text', async (t) => {
    const { of, commit } = setUp(t);
    const [first, second] = [planted(), planted()];
    const one = commit({ 'src/a b.txt': `x\nkey ${first}\n` }, 'add');
    const two = commit({ 'src/a b.txt': 'x\n' }, `correct\n\nit was ${second}`);
    const result = await of(two);
    assert.deepEqual(result, { findings: [`${one}:src/a b.txt:${RULE}:2`, `${two}:(message):${RULE}:3`], said: undefined });
    await found(of(two, undefined, [], one), `${two}:(message):${RULE}:3`);
  });

  test('of a merge, what it brings itself is read, whatever the number of its parents; what a branch brought before is not found again', async (t) => {
    const { of, commit, merge, beside } = setUp(t);
    const before = { 'b.txt': `${planted()}\n` };
    const theirs = beside(before);
    const mine = commit({ 'c.txt': 'c\n' });
    const own = { 'd.txt': `d\n${planted()}\n` };
    const two = merge([mine, theirs], { ...own, ...before });
    await found(of(two), `${theirs}:b.txt:${RULE}:1`, `${two}:d.txt:${RULE}:2`);
    await found(of(two, undefined, [], theirs), `${two}:d.txt:${RULE}:2`);
    const other = beside({ 'e.txt': 'e\n' });
    const three = merge([mine, beside({ 'f.txt': 'f\n' }), other], own);
    await found(of(three), `${three}:d.txt:${RULE}:2`);
    // Both kinds in one range: what the merge of two parents only takes in is still found once, and stays free once it is.
    const both = merge([three, theirs], { ...before, 'g.txt': `${planted()}\n` });
    const [taken, ...brought] = [`${theirs}:b.txt:${RULE}:1`, `${three}:d.txt:${RULE}:2`, `${both}:g.txt:${RULE}:1`];
    await found(of(both), taken, ...brought);
    await found(of(both, undefined, [taken]), ...brought);
  });

  test('of a merge resolved after a conflict, the file has its own name, a real folder `b` too, and an exception on it holds', async (t) => {
    const names = ['a.txt', 'b/a.txt', 'src/\u00e9 b.txt', 'b/other.txt', 'gone.txt'];
    const all = (text) => Object.fromEntries(names.map((name) => [name, text]));
    const { of, commit, merge, beside } = setUp(t, { ...all('one\n'), 'src/a.txt': 'x\n' });
    // A conflict in each, but in the fourth, and by a removal in the last.
    const theirs = beside({ ...all('theirs\n'), 'b/other.txt': 'one\n' });
    const mine = commit({ ...all('mine\n'), 'b/other.txt': 'one\n', 'gone.txt': null });
    const head = merge([mine, theirs], all(`x\n${planted()}\n`));
    const findings = Object.fromEntries(names.map((name) => [name, `${head}:${name}:${RULE}:2`]));
    await found(of(head), ...Object.values(findings));
    for (const name of names) {
      const rules = commit({ '.gitleaks.toml': excusing(name) }, `excuse ${name}`);
      await found(of(head, rules), ...names.filter((one) => one !== name).map((one) => findings[one]));
    }
  });

  test('a merge in which jorch puts both entries of a changelog is read: a secret of each is found, and nothing without one', async (t) => {
    const changelog = (...entries) => `# Changes\n\n## [Unreleased]\n\n${entries.join('')}- old\n  See the guide.\n`;
    const entry = (who, text = 'nothing to hide') => `- ${who}: ${text}.\n  See the guide.\n`;
    const { repo, of, commit, beside, base } = setUp(t, { 'CHANGELOG.md': changelog() });
    // What the trunk has landed since `base`, then what jorch merges into it: both add an entry at the same place.
    const merged = (mine, theirs) => {
      const head = beside({ 'CHANGELOG.md': changelog(mine) });
      refs(repo, 'branch', '-f', 'dev', base);
      const trunk = commit({ 'CHANGELOG.md': changelog(theirs) });
      const merge = prepareMerge({ repo, expected: trunk, head, run: 1, attempt: 1 });
      assert.equal(refs(repo, 'cat-file', 'blob', `${merge}:CHANGELOG.md`), changelog(mine, theirs).trimEnd());
      return { head, trunk, merge };
    };
    const clean = merged(entry('mine'), entry('theirs'));
    assert.deepEqual(await of(clean.merge, base, [], clean.trunk), { findings: [], said: undefined });
    const secret = merged(entry('mine', planted()), entry('theirs'));
    await found(of(secret.merge, base, [], secret.trunk), `${secret.head}:CHANGELOG.md:${RULE}:5`);
    // Of the entry of the trunk, pushed already: the merge holds it after the one of the head, so it shows as one that it adds.
    const known = merged(entry('mine'), entry('theirs', planted()));
    const finding = `${known.merge}:CHANGELOG.md:${RULE}:7`;
    await found(of(known.merge, base, [], known.trunk), finding);
    await found(of(known.merge, base, [finding], known.trunk));
  });

  const UNPROVED = /^Error: the temporary folder runs no script, .* Set TMPDIR to a folder that runs scripts$/;

  test('a temporary folder that runs no script: a secret of a merge after a conflict is still found, and it is said', async (t) => {
    const { of, commit, merge, beside } = setUp(t);
    const theirs = beside({ 'a.txt': 'theirs\n' });
    const head = merge([commit({ 'a.txt': 'mine\n' }), theirs], { 'a.txt': `${planted()}\n` });
    t.after(noScripts());
    const { findings, said } = await of(head);
    assert.deepEqual(findings, [`${head}:b/a.txt:${RULE}:1`]);
    assert.match(said, /^the temporary folder runs no script: /);
    // Freed, it leaves nothing to report: the scan proves nothing.
    await assert.rejects(of(head, undefined, findings), UNPROVED);
  });

  test('a temporary folder that runs no script: where a rule or an exception judges the wrong name after a conflict, the scan fails', async (t) => {
    const { of, commit, merge, beside } = setUp(t, { 'conf/a.txt': 'one\n' });
    const theirs = beside({ 'conf/a.txt': 'theirs\n' });
    const needle = ['nee', 'dle12345678'].join('');
    const head = merge([commit({ 'conf/a.txt': 'mine\n' }), theirs], { 'conf/a.txt': `${planted()}\n${needle}\n` });
    const rules = {
      'an exception on b/': [without('^b/'), [`${RULE}:1`]],
      'a rule of its own on a folder': [`[[rules]]\nid = "own"\nregex = '''needle[0-9]{8}'''\npath = '''^conf/'''\n`, ['own:2']],
    };
    for (const [name, [text, own]] of Object.entries(rules)) {
      rules[name] = [commit({ '.gitleaks.toml': text }, name), own];
      await found(of(head, rules[name][0]), ...own.map((one) => `${head}:conf/a.txt:${one}`));
    }
    t.after(noScripts());
    for (const [name, [held]] of Object.entries(rules)) await assert.rejects(of(head, held), UNPROVED, name);
  });

  test('a temporary folder that runs no script: a conflict by a removal fails a scan that finds nothing, and it alone', async (t) => {
    const { of, commit, merge, beside } = setUp(t);
    const theirs = beside({ 'a.txt': 'theirs\n' });
    const head = merge([commit({ 'a.txt': null }), theirs], { 'a.txt': 'kept\n' });
    assert.deepEqual(await of(head), { findings: [], said: undefined }, 'with a folder that runs scripts');
    t.after(noScripts());
    await assert.rejects(of(head), UNPROVED);
  });

  test('a temporary folder that runs no script: without a merge that had a conflict in the range, nothing changes but what is said', async (t) => {
    const { of, commit, merge, beside } = setUp(t);
    const theirs = beside({ 'a.txt': 'theirs\n' });
    const old = merge([commit({ 'a.txt': 'mine\n' }), theirs], { 'a.txt': 'both\n' });
    const side = beside({ 'b.txt': 'b\n' });
    const clean = merge([commit({ 'c.txt': 'c\n' }), side], { 'b.txt': 'b\n', 'd.txt': 'its own\n' });
    const after = merge([old, side], { 'b.txt': 'b\n' });
    t.after(noScripts());
    for (const [name, to, from] of [['a merge without conflict', clean], ['a conflict before the range', after, old]]) {
      const { findings, said } = await of(to, undefined, [], from);
      assert.deepEqual(findings, [], name);
      assert.match(said, /^the temporary folder runs no script: /, name);
    }
    await assert.rejects(of(after), UNPROVED, 'the same, its conflict in the range');
  });

  test('no exception on a path excuses a message, whatever the path', async (t) => {
    const { of, commit } = setUp(t);
    const head = commit({ 'token.txt': `${planted()}\n` }, `tried with ${planted()}`);
    const inMessage = `${head}:(message):${RULE}:1`;
    for (const path of ['.*', '^$', '^[^/]*$', '(^|/)messages?/', '(^|/)tmp/', 'jorch', '^[(]message[)]$', '[0-9a-f]{40}', '^-$|stdin']) {
      const rules = commit({ '.gitleaks.toml': without(path) }, `except ${path}`);
      const excused = new RegExp(path).test('token.txt');
      await found(of(head, rules), inMessage, ...(excused ? [] : [`${head}:token.txt:${RULE}:1`]));
    }
  });

  test('a message is read whatever it begins with, as a binary file too, from its first line and whatever its length', async (t) => {
    const { of, say } = setUp(t);
    const findings = BINARY.map(([at, magic]) => {
      const text = `${'-'.repeat(at)}${magic}-12: tried`;
      return `${say(`${text} with ${planted()}\n`)}:(message):${RULE}:1`;
    });
    findings.push(`${say(`\n\nlate ${planted()}`)}:(message):${RULE}:3`);
    findings.push(`${say(`${'a line of text\n\n'.repeat(20_000)}${planted()}\n`)}:(message):${RULE}:40001`);
    await found(of(say('nothing\n')), ...findings);
  });

  // A commit on `dev` that changes nothing, written header by header: what `git commit` alone does not write is there too.
  function written({ git, repo }, { author = 'a <a@x>', committer = author, headers = [], message = 'work\n' }) {
    const lines = [`tree ${git('rev-parse', 'dev^{tree}')}`, `parent ${git('rev-parse', 'dev')}`, `author ${author} 1700000000 +0100`,
      `committer ${committer} 1700000001 -0230`, ...headers.map(([name, value]) => `${name} ${value.replaceAll('\n', '\n ')}`)];
    const args = ['-C', repo, 'hash-object', '-t', 'commit', '-w', '--stdin', '--literally'];
    const input = Buffer.concat([Buffer.from(`${lines.join('\n')}\n\n`), Buffer.from(message)]);
    const commit = execFileSync('git', args, { env: cleanEnv(), input, encoding: 'utf8' }).trim();
    git('branch', '-f', 'dev', commit);
    return commit;
  }
  const signed = (body, kind = 'PGP SIGNATURE', armor = '') => `-----BEGIN ${kind}-----\n${armor}\n${body}\n=Ab1d\n-----END ${kind}-----`;
  const tagged = (text, signature = '') => `object ${'1'.repeat(40)}\ntype commit\ntag v1\ntagger t <t@x> 1700000000 +0000\n\n${text}\n${signature}`;

  test('a message is read as its commit holds it, whatever encoding it declares, and each other text that a person writes there', async (t) => {
    const made = setUp(t);
    const [secret, mail] = [planted(), planted()];
    // Bytes that are no UTF-8, and a NUL: the message is read as it is, to the last of them.
    const bytes = written(made, { message: Buffer.from(`caf\xe9 \x00 \xff\n${planted()}\n`, 'latin1') });
    await found(made.of(bytes), `${bytes}:(message):${RULE}:2`);
    const declared = written(made, { headers: [['encoding', 'UTF-16LE']], message: `fix\n\nuse ${planted()}\n` });
    const authored = written(made, { author: `${secret} <a@x>`, committer: 'c <c@x>' });
    const committed = written(made, { committer: `c <${mail}@x>` });
    const released = written(made, { headers: [['mergetag', tagged(`release ${planted()}`)]] });
    const two = written(made, { headers: [['mergetag', tagged('one')], ['mergetag', tagged(`two ${planted()}`)]] });
    const others = written(made, { headers: [['x-note', 'nothing'], ['x-note', `first\n\nthen ${planted()}`], [planted(), '']] });
    const findings = [`${declared}:(message):${RULE}:3`, `${authored}:(author):${RULE}:1`, `${committed}:(committer):${RULE}:1`,
      `${released}:(mergetag):${RULE}:6`, `${two}:(mergetag 2):${RULE}:6`, `${others}:(header 2):${RULE}:3`, `${others}:(header 3):${RULE}:1`];
    await found(made.of(others, undefined, [], bytes), ...findings);
    // Each is freed by its own name, and no exception on a path excuses any.
    await found(made.of(others, undefined, findings.slice(1), bytes), findings[0]);
    await found(made.of(others, undefined, [findings[0]], bytes), ...findings.slice(1));
    const rules = made.commit({ '.gitleaks.toml': without('.*'), '.gitleaksignore': `${findings[1]}\n` });
    await found(made.of(others, rules, [], bytes), ...findings.filter((one) => one !== findings[1]));
  });

  test('a text that several commits hold is found in each of them, and a rule matches across no two texts', async (t) => {
    const made = setUp(t);
    const who = `${planted()} <a@x>`;
    const [one, two] = [written(made, { author: who }), written(made, { author: who, committer: 'c <c@x>' })];
    await found(made.of(two), ...['author', 'committer'].map((name) => `${one}:(${name}):${RULE}:1`), `${two}:(author):${RULE}:1`);
    const across = `${OWN}\n[[rules]]\nid = "across"\nregex = '''first[\\s\\S]*second'''\n`;
    const rules = made.commit({ '.gitleaks.toml': across });
    const apart = written(made, { author: 'first <a@x>', committer: 'second <c@x>', message: 'second\n' });
    const whole = written(made, { message: 'first\n\nsecond\n' });
    await found(made.of(apart, rules, [], rules));
    await found(made.of(whole, rules, [], apart), `${whole}:(message):across:1`);
  });

  test('the signatures of a commit, its tree and its parents are not read; a text put where a signature stands is', async (t) => {
    const made = setUp(t);
    const needle = `[[rules]]\nid = "needle"\nregex = '''needle[0-9]|[0-9a-f]{40}'''\n`;
    const rules = made.commit({ '.gitleaks.toml': `${OWN}\n${needle}` });
    const headers = [['gpgsig', signed('needle1AAAA')], ['gpgsig-sha256', signed('needle2AAAA', 'SSH SIGNATURE')]];
    const clean = written(made, { headers });
    await found(made.of(clean, rules, [], rules));
    const tags = [signed('needle3AAAA'), signed('needle4AAAA', 'SSH SIGNATURE'), signed('needle5AAAA', 'PGP SIGNATURE', 'Version: 1\n')];
    const merged = written(made, { headers: tags.map((one) => ['mergetag', tagged('v1', one).replace('1'.repeat(40), 'the commit')]) });
    await found(made.of(merged, rules, [], clean));
    const disguised = written(made, { headers: [
      ['mergetag', tagged('v1', signed(`${planted()}`))],
      ['mergetag', `${tagged('v1', signed('AAAA', 'PGP SIGNATURE', 'Comment: needle6\n'))}\nafter needle7`],
      ['mergetag', tagged(signed('needle8AAAA'), 'after')],
    ].map(([name, value]) => [name, value.replace('1'.repeat(40), 'the commit')]) });
    const { findings } = await made.of(disguised, rules, [], merged);
    const names = findings.map((one) => one.split(':').slice(1, 3).join(':')).sort();
    assert.deepEqual(names, [`(mergetag 2):needle`, '(mergetag 2):needle', '(mergetag 3):needle', `(mergetag):${RULE}`].sort());
  });

  test('a held rule on blank lines finds none that jorch adds to a message, and counts from its first line', async (t) => {
    const { of, commit, say } = setUp(t);
    const rule = (id, form) => `\n[[rules]]\nid = "${id}"\nregex = '''${form}'''\n`;
    const forms = { blank: '\\n{3,}', before: '\\s*needle[0-9]', after: 'needle[0-9]\\s{3,}' };
    const rules = commit({ '.gitleaks.toml': `${OWN}${Object.entries(forms).map((one) => rule(...one)).join('')}` });
    const [first, second] = [say('needle1 here\n'), say('here is needle2\n')];
    await found(of(say('nothing'), rules), `${first}:(message):before:1`, `${second}:(message):before:1`);
  });

  test('without rules at the named commit, those of the scanner, and it is said; its list of findings still counts', async (t) => {
    const { of, commit } = setUp(t);
    const head = commit({ 'token.txt': `${planted()}\n${planted()}\n` });
    const [one, two] = [1, 2].map((line) => `${head}:token.txt:${RULE}:${line}`);
    for (const [name, text] of [['absent', null], ['empty', '']]) {
      const rules = commit({ '.gitleaks.toml': text, '.gitleaksignore': `${one}\n` }, name);
      const said = `no rules in .gitleaks.toml of ${rules}: those of the scanner itself are used`;
      assert.deepEqual(await of(head, rules), { findings: [two], said }, name);
    }
  });

  test('an excuse counts once the named commit holds it, and never when it comes with the branch', async (t) => {
    const { of, commit, git } = setUp(t);
    const secret = commit({ 'token.txt': `${planted()} # ${['gitleaks', 'allow'].join(':')}\n` }, 'add');
    const finding = `${secret}:token.txt:${RULE}:1`;
    await found(of(secret), finding);
    const rules = commit({ '.gitleaks.toml': excusing('token.txt') });
    await found(of(rules), finding);
    await found(of(secret, rules));
    git('branch', '-f', 'dev', secret);
    const message = commit({ 'other.txt': `${planted()}\n` }, `add ${planted()}`);
    const list = commit({ '.gitleaksignore': `# false ones\n${finding}\n${message}:(message):${RULE}:1\n` });
    const beside = `${message}:other.txt:${RULE}:1`;
    await found(of(list), finding, `${message}:(message):${RULE}:1`, beside);
    await found(of(list, list), beside);
  });

  test('what the human has freed passes, and nothing beside it', async (t) => {
    const { of, commit } = setUp(t);
    const head = commit({ 'token.txt': `${planted()}\n${planted()}\n` });
    const [one, two] = [1, 2].map((line) => `${head}:token.txt:${RULE}:${line}`);
    await found(of(head), one, two);
    await found(of(head, undefined, [one]), two);
    await found(of(head, undefined, [one, two]));
  });

  test('rules that name another file, or that the scanner cannot read: its own rules, without any exception, and it is said', async (t) => {
    const { of, commit, root, base, git } = setUp(t);
    const secret = commit({ 'token.txt': `${planted()}\n` });
    const finding = `${secret}:token.txt:${RULE}:1`;
    const elsewhere = join(root, 'rules.toml');
    writeFileSync(elsewhere, excusing('token.txt'));
    const wrong = {
      'another file, by its whole path': [`[extend]\npath = "${elsewhere}"\n`, /name another file/],
      'another file, after a list': [`[extend]\ndisabledRules = ["x"]\npath = "${elsewhere}"\n`, /name another file/],
      'another file of the checkout': ['[extend]\npath = "rules.toml"\n', /name another file/],
      'no TOML': ['[extend\n', /gitleaks failed: .*toml/],
    };
    for (const [name, [text, why]] of Object.entries(wrong)) {
      git('branch', '-f', 'dev', base);
      const rules = commit({ '.gitleaks.toml': text, '.gitleaksignore': `${finding}\n` }, name);
      const { findings, said } = await of(secret, rules);
      assert.deepEqual(findings, [finding], name);
      assert.match(said, new RegExp(`^\\.gitleaks\\.toml of ${rules} cannot be used, `), name);
      assert.match(said, why, name);
    }
    git('branch', '-f', 'dev', base);
    // The key `path` of a rule is not the one of `extend`.
    const rules = commit({ '.gitleaks.toml': `${excusing('token.txt')}\n[[rules]]\nid = "x"\npath = '''[.]x$'''\n` });
    assert.deepEqual(await of(secret, rules), { findings: [], said: undefined });
  });

  for (const [name, blind] of Object.entries(BLINDS)) {
    test(`a text is still found where git would hide it: ${name}`, async (t) => {
      const { HOME } = process.env;
      t.after(() => (process.env.HOME = HOME));
      const made = setUp(t);
      const home = (process.env.HOME = join(made.root, 'home'));
      mkdirSync(home);
      const clean = made.commit({ 'token.txt': 'nothing\n' });
      blind({ ...made, home });
      await found(made.of(clean));
      const head = made.commit({ 'token.txt': `${planted()}\n` }, `added\n\nuse ${planted()}`);
      blind({ ...made, home }, head);
      await found(made.of(head), `${head}:token.txt:${RULE}:1`, `${head}:(message):${RULE}:3`);
    });
  }

  test('nothing to read is no failure: an image, an empty file, a rename, a deletion, a changed right, a submodule, no commit at all', async (t) => {
    const { of, commit, git, repo, base } = setUp(t);
    let from = base;
    const step = async (what, to) => {
      assert.deepEqual(await of(to, undefined, [], from), { findings: [], said: undefined }, what);
      from = to;
    };
    await step('no commit', base);
    await step('image', commit({ 'i.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 0x0a, 0xff]) }));
    await step('empty file', commit({ empty: '' }));
    await step('rename', commit({ 'a.txt': null, 'b.txt': 'one\n' }));
    await step('deletion', commit({ 'b.txt': null }));
    git('checkout', '-q', '--detach', 'dev');
    git('update-index', '--chmod=+x', 'empty');
    git('commit', '-q', '-m', 'right');
    await step('right', git('rev-parse', 'HEAD'));
    git('update-index', '--add', '--cacheinfo', `160000,${base},lib`);
    git('commit', '-q', '-m', 'submodule');
    await step('submodule', git('rev-parse', 'HEAD'));
    git('checkout', '-q', '-f', 'main');
    assert.equal(refs(repo, 'status', '--porcelain'), '');
  });

  test('a range that git cannot read is a failed scan: a name, a commit that is not here, a shallow copy', async (t) => {
    const { of, commit, root, repo, base } = setUp(t);
    const head = commit({ 'token.txt': `${planted()}\n` });
    await assert.rejects(of(head, undefined, [], 'dev'), /^Error: git failed: /, 'the empty repository knows no name');
    await assert.rejects(of(head, undefined, [], 'f'.repeat(40)), /^Error: git failed: /);
    const tip = commit({ 'a.txt': 'two\n' });
    const copy = join(root, 'copy');
    execFileSync('git', ['clone', '-q', '--depth=1', '--branch=dev', `file://${repo}`, copy], { env: cleanEnv(), stdio: 'pipe' });
    await assert.rejects(scan(copy, base, tip, tip), /^Error: git failed: /);
  });

  test('a repository whose identifiers are longer is read as well', async (t) => {
    const { root } = makeRepo(t);
    const repo = join(root, 'long');
    mkdirSync(repo);
    refs(repo, 'init', '-q', '--object-format=sha256');
    const commit = (text) => {
      writeFileSync(join(repo, 'token.txt'), text);
      refs(repo, 'add', 'token.txt');
      refs(repo, '-c', 'user.name=test', '-c', 'user.email=test', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'work');
      return refs(repo, 'rev-parse', 'HEAD');
    };
    const [base, head] = [commit('one\n'), commit(`${planted()}\n`)];
    await found(scan(repo, base, head, base), `${head}:token.txt:${RULE}:1`);
  });
}
