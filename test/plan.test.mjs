import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { caller } from '../src/registry.mjs';
import { ask } from '../src/gates.mjs';
import { findPlan, planAt, readPlan, revisionOf } from '../src/plan.mjs';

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
    tx.run("INSERT INTO repo VALUES (?, 'dev')", repo);
    tx.run("INSERT INTO session (address, name, repo, type, attempt) VALUES ('S1', 'MAIN', ?, 'orchestrator', 1)", repo);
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

test('a plan of the registry is found by its id or by its path', (t) => {
  const registry = makeRepo(t).registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo VALUES ('/r', 'dev'), ('/s', 'dev')");
    tx.run("INSERT INTO plan (repo, name, path) VALUES ('/r', 'P', 'p.md'), ('/r', 'Q', 'q.md'), ('/s', 'Q', 'other.md')");
  });
  assert.equal(findPlan(registry, 'P').path, 'p.md');
  assert.equal(findPlan(registry, 'p.md').name, 'P');
  assert.throws(() => findPlan(registry, 'X'), refused('unknown-plan'));
  assert.throws(() => findPlan(registry, 'Q'), refused('ambiguous-plan'));
  // The repository of the last orchestrator comes first, also once its lease is over; a plan of another one is still found.
  for (const [address, repo, path] of [['S1', '/s', 'other.md'], ['S2', '/r', 'q.md']]) {
    seed(registry, (tx) => {
      tx.run("INSERT INTO session (address, name, repo, type) VALUES (?, 'MAIN', ?, 'orchestrator')", address, repo);
      tx.run("INSERT INTO lease (session, state) VALUES (?, 'closed')", address);
    });
    assert.equal(findPlan(registry, 'Q').path, path);
    assert.equal(findPlan(registry, 'P').path, 'p.md');
  }
});
