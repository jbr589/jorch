import { makeRepo, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { caller } from '../src/registry.mjs';
import { TESTED } from '../src/harness/claude-code.mjs';
import { findPlan, locate, planAt, readPlan, revisionOf } from '../src/plan.mjs';
import { refOf, repoFor, split } from '../src/repo.mjs';

const refused = (code) => (error) => error.code === code;
const PLAN = `---
id: hello
status: ready
size: S
requires:
acceptance: no
publication: no
---

# Hello

## Definition of done

- D1: it says hello: always
- D2: a test
  covers it

## Task

- role: implement
- scope: ["src/**",
  "test/**"]
- criterion: ["node", "--test", "test/hello.test.mjs"]

Say hello.

- role: this line belongs to the prompt

### Notes

Nothing more.
`;

test('a size-S plan is read from the trunk, with its blob as revision', (t) => {
  const { repo, git, commit } = makeRepo(t, { 'docs/p.md': PLAN });
  const revision = git('rev-parse', 'dev:docs/p.md');
  const expected = {
    path: 'docs/p.md',
    revision,
    id: 'hello',
    requires: [],
    acceptance: false,
    dod: [
      { id: 'D1', text: 'it says hello: always' },
      { id: 'D2', text: 'a test covers it' },
    ],
    role: 'implement',
    estimate: null,
    scope: ['src/**', 'test/**'],
    criterion: ['node', '--test', 'test/hello.test.mjs'],
    prompt: 'Say hello.\n\n- role: this line belongs to the prompt\n\n### Notes\n\nNothing more.',
  };
  assert.deepEqual(readPlan(repo, 'dev', 'docs/p.md'), expected);
  assert.deepEqual(readPlan(repo, 'dev', `${repo}/docs/../docs/p.md`), expected);

  commit({ 'other.txt': 'x' });
  assert.equal(revisionOf(repo, 'dev', 'docs/p.md'), revision, 'another file does not change it');
  commit({ 'docs/p.md': PLAN.replace('Say hello.', 'Say goodbye.') });
  assert.notEqual(revisionOf(repo, 'dev', 'docs/p.md'), revision);
  assert.match(planAt(repo, revision).prompt, /^Say hello/, 'the authorized text stays readable');
  commit({ 'docs/p.md': null });
  assert.equal(revisionOf(repo, 'dev', 'docs/p.md'), null);
});

test('the example of the documentation is a valid plan', (t) => {
  const guide = readFileSync(new URL('../docs/plan-format.md', import.meta.url), 'utf8');
  const [, example] = /^````markdown\n([^]*?)^````$/m.exec(guide);
  const { repo } = makeRepo(t, { 'p.md': example });
  assert.equal(readPlan(repo, 'dev', 'p.md').id, 'greet-by-name');
});

test('the prerequisites are the ids that requires lists', (t) => {
  const { repo } = makeRepo(t, { 'p.md': PLAN.replace('requires:', 'requires: first, Second-2') });
  assert.deepEqual(readPlan(repo, 'dev', 'p.md').requires, ['first', 'Second-2']);
});

test('a plan says whether the human tries the result before it is merged', (t) => {
  const { repo } = makeRepo(t, { 'p.md': PLAN.replace('acceptance: no', 'acceptance: yes') });
  assert.equal(readPlan(repo, 'dev', 'p.md').acceptance, true);
});

test('a plan may ask a tier, an effort or both beside its role; whether the tier has a model is not asked here', (t) => {
  const asked = [['- tier: deep', { tier: 'deep' }], ['- effort: max', { effort: 'max' }],
    ['- effort: low\n- tier: later', { tier: 'later', effort: 'low' }]];
  const files = asked.map(([lines], index) => [`${index}.md`, PLAN.replace('- role: implement', `${lines}\n- role: implement`)]);
  const { repo } = makeRepo(t, { ...Object.fromEntries(files), 'p.md': PLAN });
  const { path, revision, ...plain } = readPlan(repo, 'dev', 'p.md');
  for (const [index, [, level]] of asked.entries()) {
    assert.partialDeepStrictEqual(readPlan(repo, 'dev', `${index}.md`), { ...plain, ...level });
  }
  assert.deepEqual([plain.tier, plain.effort], [undefined, undefined]);
});

test('an estimate is read as minutes and dollars; one that cannot be read is given as it is, and is never a refusal', (t) => {
  const read = [
    ['40 min, 3 $', { minutes: 40, usd: 3 }], ['5 min, 0.25 $', { minutes: 5, usd: 0.25 }], ['0 min, 0 $', { minutes: 0, usd: 0 }],
    ...['', 'soon', '40 min', '3 $, 40 min', '1.5 min, 3 $', '-1 min, 3 $', '40 min, 3,5 $', '40 min, 3. $', '40 min, 3 € ou 4 $', 'null',
      '40 min, 3 $ or more', '40 min,\u20283 $', 'a\u2029b', `${'9'.repeat(400)} min, 3 $`].map((text) => [text, text]),
  ];
  const files = read.map(([text], index) => [`${index}.md`, PLAN.replace('- role', `- estimate: ${text}`.trimEnd() + '\n- role')]);
  const twice = PLAN.replace('- role', '- estimate: 1 min, 1 $\n- estimate: 1 min, 1 $\n- role');
  const { repo, commit } = makeRepo(t, { ...Object.fromEntries(files), 'p.md': PLAN, 'twice.md': twice });
  const { path, revision, ...plain } = readPlan(repo, 'dev', 'p.md');
  assert.equal(plain.estimate, null);
  for (const [index, [text, estimate]] of read.entries()) {
    const { path: _, revision: __, ...found } = readPlan(repo, 'dev', `${index}.md`);
    assert.deepEqual(found, { ...plain, estimate }, text);
  }
  assert.throws(() => readPlan(repo, 'dev', 'twice.md'), refused('bad-plan'));
  // Any other field is read as before.
  commit({ 'p.md': PLAN.replace('- role', '- effort: low\u2028\n- role'), 'done.md': PLAN.replace('- D1: ', '- D1: a\u2028b ') });
  for (const file of ['p.md', 'done.md']) assert.throws(() => readPlan(repo, 'dev', file), refused('bad-plan'), file);
});

test('Windows line ends change nothing', (t) => {
  const { repo } = makeRepo(t, { 'p.md': PLAN.replaceAll('\n', '\r\n') });
  assert.deepEqual(readPlan(repo, 'dev', 'p.md').scope, ['src/**', 'test/**']);
});

test('a file that is not on the trunk is no plan', (t) => {
  const { repo } = makeRepo(t, { 'docs/p.md': PLAN });
  for (const path of ['none.md', 'docs', '../p.md', '/etc/hostname']) {
    assert.throws(() => readPlan(repo, 'dev', path), refused('no-plan'), path);
  }
  assert.throws(() => readPlan(repo, 'none', 'docs/p.md'), refused('no-plan'));
});

const swap = (from, to) => {
  assert.ok(PLAN.includes(from));
  return PLAN.replace(from, to);
};
const task = PLAN.slice(PLAN.indexOf('## Task'));
const OUTSIDE = [
  ['a draft', 'plan-not-ready', swap('status: ready', 'status: draft')],
  ['size M', 'plan-size', swap('size: S', 'size: M')],
  ['itself as prerequisite', 'plan-requires', swap('requires:', 'requires: hello')],
  ['a prerequisite that is no id', 'plan-requires', swap('requires:', 'requires: two words')],
  ['a prerequisite given twice', 'plan-requires', swap('requires:', 'requires: other, other')],
  ['a prerequisite left empty', 'plan-requires', swap('requires:', 'requires: other,')],
  ['an acceptance neither yes nor no', 'plan-acceptance', swap('acceptance: no', 'acceptance: maybe')],
  ['an acceptance both yes and no', 'plan-acceptance', swap('acceptance: no', 'acceptance: yes or no')],
  ['an acceptance left empty', 'plan-acceptance', swap('acceptance: no', 'acceptance:')],
  ['a publication', 'plan-publication', swap('publication: no', 'publication: yes')],
  ['two tasks', 'plan-tasks', `${PLAN}\n${task}`],
  ['a numbered second task', 'plan-tasks', `${PLAN}\n${task.replace('Task', 'Task 2')}`],
  ['a list of tasks', 'plan-tasks', swap('## Task', '## Tasks')],
  ['another type', 'plan-key', swap('size: S', 'size: S\ntype: talk')],
  ['a key that hides in a prototype', 'bad-plan', swap('size: S', 'size: S\n__proto__: x')],
  ['an epic', 'plan-key', swap('size: S', 'size: S\nepic: big')],
  ['an effort that nobody knows', 'plan-effort', swap('- role: implement', '- role: implement\n- effort: huge')],
  ['an effort left empty', 'plan-effort', swap('- role: implement', '- role: implement\n- effort:')],
  ['a tier given twice', 'bad-plan', swap('- role: implement', '- role: implement\n- tier: deep\n- tier: fast')],
  ['a model in the place of a tier', 'plan-key', swap('- role: implement', '- role: implement\n- model: x')],
  ['an unknown task field', 'plan-key', swap('- role: implement', '- role: implement\n- depends: T1')],
];
const BROKEN = [
  ['no header', PLAN.slice(4)],
  ['a missing key', swap('acceptance: no\n', '')],
  ['a key given twice', swap('size: S', 'size: S\nsize: S')],
  ['a header line without a key', swap('size: S', 'size: S\n# comment')],
  ['an id with a space', swap('id: hello', 'id: hello you')],
  ['an empty id', swap('id: hello', 'id:')],
  ['another section', swap('## Task', '## Context\n\nRead me.\n\n## Task')],
  ['no task', PLAN.slice(0, PLAN.indexOf('## Task'))],
  ['no definition of done', swap('## Definition of done', '### Definition of done')],
  ['an empty definition of done', PLAN.replace(/- D1[^]*?covers it\n/, '')],
  ['a gap in the definition of done', swap('- D2', '- D3')],
  ['an empty item', swap('D1: it says hello: always', 'D1:')],
  ['free text in the definition of done', swap('- D1', 'And also:\n- D1')],
  ['a model as role', swap('role: implement', 'role: opus')],
  ['the scout as role: it commits nothing', swap('role: implement', 'role: scout')],
  ['the reviewer as role: it commits nothing', swap('role: implement', 'role: reviewer')],
  ['a criterion as one string', swap('["node", "--test", "test/hello.test.mjs"]', 'node --test')],
  ['an empty criterion', swap('["node", "--test", "test/hello.test.mjs"]', '[]')],
  ['a criterion with a number', swap('"--test"', '1')],
  ['no scope', PLAN.replace(/- scope[^]*?\]\n/, '')],
  ['no prompt', PLAN.slice(0, PLAN.indexOf('\nSay hello.'))],
];

test('each thing outside the profile has its own refusal, and a mistake of format is one', (t) => {
  const cases = [...OUTSIDE, ...BROKEN.map(([name, text]) => [name, 'bad-plan', text])];
  const files = Object.fromEntries(cases.map(([, , text], index) => [`${index}.md`, text]));
  const { repo, registry: open } = makeRepo(t, { ...files, 'good.md': PLAN });
  const registry = open();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo);
    tx.run("INSERT INTO session (address, name, repo, type, attempt) VALUES ('S1', 'JORCH', ?, 'orchestrator', 1)", repo);
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
  });
  const main = caller({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' });
  const before = registry.dump();
  for (const [index, [name, code]] of cases.entries()) {
    assert.throws(() => readPlan(repo, 'dev', `${index}.md`), refused(code), name);
    assert.throws(() => ask(registry, main, 'go', `${index}.md`), refused(code), name);
  }
  assert.deepEqual(registry.dump(), before, 'nothing is written');
  ask(registry, main, 'go', 'good.md');
  assert.notDeepEqual(registry.dump(), before);
});

const says = (code, message) => (error) => error.code === code && (assert.equal(error.message, message), true);

test('a plan of the registry is found by its id or by its path, with or without its repository, and never guessed', (t) => {
  const registry = makeRepo(t).registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/r', 'dev', 'r'), ('/s', 'dev', 's')");
    tx.run("INSERT INTO plan (repo, name, path) VALUES ('/r', 'P', 'p.md'), ('/r', 'Q', 'q.md'), ('/s', 'Q', 'other.md')");
  });
  assert.equal(findPlan(registry, 'P').path, 'p.md');
  assert.equal(findPlan(registry, 'p.md').name, 'P');
  assert.equal(findPlan(registry, 'r:Q').path, 'q.md');
  assert.equal(findPlan(registry, 's:Q').path, 'other.md');
  assert.equal(findPlan(registry, 's:other.md').name, 'Q');
  assert.throws(() => findPlan(registry, 'X'), says('unknown-plan', 'no go was ever asked for X'));
  assert.throws(() => findPlan(registry, 's:P'), says('unknown-plan', 'no go was ever asked for s:P'));
  assert.throws(() => findPlan(registry, 't:Q'), says('unknown-plan', 'no go was ever asked for t:Q. No repository is named t: r, s'));
  const both = says('ambiguous-plan', 'Q is the name of several plans: give one of r:Q, s:Q');
  assert.throws(() => findPlan(registry, 'Q'), both);
  // The repository of the orchestrator settles nothing.
  seed(registry, (tx) => {
    tx.run("INSERT INTO session (address, name, repo, type) VALUES ('S1', 'JORCH', '/s', 'orchestrator')");
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
  });
  assert.throws(() => findPlan(registry, 'Q'), both);
});

test('a plan has its repository in its name only from the second one on; before a colon, only a known name counts', (t) => {
  const registry = makeRepo(t).registry();
  const sql = "INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', ?)";
  const add = (path, label) => seed(registry, (tx) => tx.run(sql, path, label));
  add('/r', 'r');
  assert.equal(refOf(registry, { repo: '/r', name: 'P' }), 'P');
  assert.partialDeepStrictEqual(split(registry, 'r:P'), { repo: { path: '/r' }, name: 'P', unknown: '' });
  add('/s', 's');
  assert.equal(refOf(registry, { repo: '/r', name: 'P' }), 'r:P');
  assert.partialDeepStrictEqual(split(registry, 's:docs/a:b.md'), { repo: { path: '/s' }, name: 'docs/a:b.md', unknown: '' });
  const known = '. No repository is named fix: r, s';
  assert.deepEqual(split(registry, 'fix: the thing\nand r:P'), { repo: null, name: 'fix: the thing\nand r:P', unknown: known });
  assert.deepEqual(split(registry, 'plain text'), { repo: null, name: 'plain text', unknown: '' });
});

test('the file of a go is the one that a single trunk has, or that its repository names; it is not guessed otherwise', (t) => {
  const one = makeRepo(t, { 'both.md': PLAN, 'one.md': PLAN });
  const two = makeRepo(t, { 'both.md': PLAN, 'two.md': PLAN, 'x:y.md': PLAN });
  const registry = one.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => tx.run(sql, ...values));
  const at = (word) => { const { label, file } = locate(registry, word); return `${label} ${file}`; };
  const add = "INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', ?)";
  assert.throws(() => at('one.md'), refused('no-plan'), 'no repository yet');
  fixture(add, one.repo, 'one');
  assert.equal(at('one.md'), 'one one.md');
  fixture(add, two.repo, 'two');
  assert.deepEqual(['one.md', 'two.md', 'x:y.md', 'two:both.md', join(two.repo, 'both.md')].map(at),
    ['one one.md', 'two two.md', 'two x:y.md', 'two both.md', 'two both.md']);
  assert.throws(() => at('both.md'), says('ambiguous-plan', 'both.md is on several trunks: give one of one:both.md, two:both.md'));
  assert.throws(() => at('no.md'), says('no-plan', 'no trunk that can be read has no.md, among those of one, two'));
  assert.throws(() => at('web:both.md'),
    says('no-plan', 'no trunk that can be read has web:both.md, among those of one, two. No repository is named web: one, two'));
  // One that cannot be read may have the file too, which counts as long as work is open there.
  const place = `${two.repo}-gone`;
  renameSync(two.repo, place);
  assert.equal(at('both.md'), 'one both.md');
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'hello', 'both.md', 'queued')", two.repo);
  assert.throws(() => at('both.md'), says('which-repository',
    'two cannot be read and may have both.md too: write which one you mean: one:both.md, two:both.md'));
  assert.equal(at('one:both.md'), 'one both.md');
  assert.throws(() => at('two:both.md'), refused('moved'));
});

test('without a name, the repository is the one of the session at work, else the only one, else the folder of the human', (t) => {
  const [one, two] = [makeRepo(t), makeRepo(t)];
  const registry = one.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => tx.run(sql, ...values));
  const [human, main, run] = [{}, { session: 'S1' }, { session: 'S2' }];
  const from = (folder, ...args) => {
    const before = process.cwd();
    process.chdir(folder);
    try { return repoFor(registry, ...args).label; } finally { process.chdir(before); }
  };
  assert.throws(() => from(one.repo, human), refused('unknown-repository'));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'one')", one.repo);
  fixture("INSERT INTO session (address, name, repo, type) VALUES ('S1', 'JORCH', ?, 'orchestrator')", one.repo);
  assert.deepEqual([from('/', human), from('/', main)], ['one', 'one']);
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'two')", two.repo);
  fixture("INSERT INTO session (address, name, repo, type) VALUES ('S2', 'HELLO', ?, 'run')", two.repo);
  assert.deepEqual([from(one.repo, run), from(two.repo, human)], ['two', 'two']);
  assert.deepEqual([from('/', human, 'one'), from('/', main, two.repo)], ['one', 'two']);
  const which = says('which-repository', 'say which one, with --repo <name>: one, two');
  assert.throws(() => from('/', human), which);
  assert.throws(() => from(one.repo, main), which, 'neither its folder nor its own repository');
  assert.throws(() => from(one.repo, human, 'web'),
    says('unknown-repository', 'no repository is named web: one, two. The human adds one: jorch repo add <path>'));
});

test('the documents give the last version of Claude Code tested as jorch has it', () => {
  const given = (file, pattern) => pattern.exec(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))?.[1];
  assert.equal(given('README.md', /Last tested with version\s+(\d+\.\d+\.\d+)/), TESTED);
  assert.equal(given('docs/getting-started.md', /Claude Code newer than\s+(\d+\.\d+\.\d+)\*\*,\s+the last version tested/), TESTED);
});
