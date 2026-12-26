// A small task without a framing, from its brief to its closure. Only `jorch` commands and the orders of the harness.
import { PROJECT } from '../helpers/repo.mjs';
import { NOTHING, WORK, ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const FILE = 'docs/briefs/tidy.md';
const GO = 'Give the go (Recommended)';
const YES = 'Accept it (Recommended)';
const TEXT = planText('tidy', { level: ['estimate: 40 min, 3 $'] });
const brief = async (project, text) => ok(await project.O.jorch('brief', '--file', project.text(text)));

// What the registry holds of a run and of its plan: every row that is about them, and the acts in their order. What differs from one
// project to another is replaced by its name or by its form.
async function rowsOf(project, address) {
  const { git, state, repo } = project;
  const all = await project.rows();
  const [run] = all.filter((row) => row.table === 'run' && row.session === address);
  const gate = `G${all.find((row) => row.table === 'gate' && row.type === 'go' && row.plan === run.plan).id}`;
  const about = ({ table, ...row }) => {
    if (['plan', 'gate'].includes(table)) return (table === 'plan' ? row.id : row.plan) === run.plan;
    if (table === 'task') return row.run === run.id;
    if (table === 'session') return row.address === address;
    if (table === 'notice') return [address, gate].includes(row.object);
    return ['run', 'worktree', 'integration', 'report', 'transcript', 'sent_prompt'].includes(table) && row.session === address;
  };
  const names = { [state]: 'STATE', [repo]: 'REPO' };
  const found = project.fake.runs().find((one) => one.address === address);
  Object.assign(names, { [found.id]: 'TALK', [createHash('sha256').update(found.prompt.trim()).digest('hex')]: 'PROMPT' });
  const [last] = all.filter((row) => row.table === 'integration' && row.session === address);
  Object.assign(names, { [last.expected]: 'BASE', [last.merge]: 'MERGE', [last.head]: 'HEAD', [git('rev-parse', `dev:${FILE}`)]: 'PLAN' });
  const known = (text) => Object.entries(names).reduce((words, [one, name]) => words.replaceAll(one, name), text)
    .replace(new RegExp(`\\b${address}\\b`, 'g'), 'RUN').replace(new RegExp(`\\b${gate}\\b`, 'g'), 'GATE').replace(/^toolu_.*$/, 'CALL');
  const neutral = (key, value) => {
    if (value === null || (/(^|_)at$/.test(key) && Number.isInteger(value))) return value && 'TIME';
    if (['id', 'plan', 'run'].includes(key) && Number.isInteger(value)) return 'NUMBER';
    if (['process', 'listener'].includes(key)) return Object.keys(JSON.parse(value)).join(' ');
    return typeof value === 'string' ? known(value) : value;
  };
  const rows = all.filter(about).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, neutral(key, value)])));
  const acts = all.filter(({ table, actor, object }) => table === 'event' && [actor, object].includes(address)).map(({ act }) => act);
  return { rows, acts: acts.filter((act) => !['observed', 'handled', 'deliver'].includes(act)) }; // whose moment is a matter of timing
}

test('landed, asked, launched, merged and closed, a brief leaves the rows of the same plan landed by a framing', async (t) => {
  const over = async (project, address) => {
    const { O, git } = project;
    await project.go(FILE);
    assert.match(ok(await O.jorch('launch', 'tidy')).stdout, new RegExp(`^${address} runs tidy`));
    await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
    const base = git('rev-parse', 'dev');
    const head = await project.ready(WORK, address);
    ok(await project.integrate(address));
    assert.equal(git('show', '-s', '--format=%P', 'dev'), `${base} ${head}`);
    ok(await project.report({}, address));
    await project.harness(address).endTurn();
    ok(await O.jorch('close', address));
    assert.deepEqual(project.left(address), NOTHING);
    assert.equal((await project.plan('tidy')).state, 'done');
    return rowsOf(project, address);
  };
  const small = await startProject(t, {});
  await brief(small, TEXT);
  const found = await over(small, 'S2');

  const framed = await startProject(t, { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) });
  await framed.gate(framed.O, GO, 'go', '--type', 'framing', '--name', 'TIDY', '--need', 'tidy');
  ok(await framed.O.jorch('launch', '--gate', '1'));
  await until('the turn of S2', async () => (await framed.session()).turn === 1);
  framed.review(framed.commit({ [FILE]: TEXT }));
  ok(await framed.integrate());
  assert.equal(framed.git('rev-parse', `dev:${FILE}`), small.git('rev-parse', `dev:${FILE}`));
  const expected = await over(framed, 'S3');
  assert.deepEqual(found, expected);
  assert.deepEqual([...new Set(found.rows.map(({ table }) => table))].sort(),
    ['gate', 'integration', 'notice', 'plan', 'report', 'run', 'sent_prompt', 'session', 'task', 'transcript', 'worktree']);
});

test('a brief with an acceptance, its code covered by a test that its criterion names, is merged after the yes and not before', async (t) => {
  const project = await startProject(t, { 'test/hello.test.mjs': testFile('says hello') });
  const { S, git } = project;
  await brief(project, planText('tidy', { acceptance: 'yes', criterion: ['node', '--test', 'test/hello.test.mjs'] }));
  await project.launch(FILE, 'tidy');
  const base = git('rev-parse', 'dev');
  await project.ready({ 'src/hello.mjs': WORK['src/hello.mjs'] });
  refused(await project.integrate(), 'not-accepted');
  assert.equal(git('rev-parse', 'dev'), base);
  await project.gate(S, YES, 'acceptance', '--file', project.text('Open the page.'));
  ok(await project.integrate());
  assert.deepEqual([project.merges(), git('diff', '--name-only', base, 'dev')], [1, 'src/hello.mjs']);
  const [{ evidence }] = (await project.rows('integration')).filter(({ state }) => state === 'integrated');
  assert.deepEqual(JSON.parse(evidence).tests, { files: ['test/hello.test.mjs'], ran: 1 });
});

for (const [name, criterion] of [['with no test changed nor named', ['true']],
  ['with the path of its test inside a longer word', ['sh', '-c', 'node --test test/hello.test.mjs']]]) {
  test(`the code of a brief ${name} is refused, and nothing is merged`, async (t) => {
    const project = await startProject(t, { 'test/hello.test.mjs': testFile('says hello') });
    await brief(project, planText('tidy', { criterion }));
    await project.launch(FILE, 'tidy');
    await project.ready({ 'src/hello.mjs': WORK['src/hello.mjs'] });
    refused(await project.integrate(), 'no-tests', /src\/hello\.mjs/);
    assert.equal(project.merges(), 0);
  });
}

test('a file outside the scope of a brief is named in the report of its run, and an estimate that cannot be read stops nothing', async (t) => {
  const project = await startProject(t, {});
  await brief(project, planText('tidy', { level: ['estimate: soon'] }));
  await project.launch(FILE, 'tidy');
  await project.ready({ ...WORK, 'docs/other.md': 'x\n' });
  ok(await project.integrate());
  ok(await project.report());
  const [{ anomalies, precheck }] = await project.rows('report');
  assert.match(anomalies, /docs\/other\.md/);
  assert.doesNotMatch(anomalies, /src\/hello|test\/hello/);
  assert.notEqual(precheck, 'OK');
});
