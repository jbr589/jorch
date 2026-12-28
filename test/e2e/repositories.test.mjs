// Several repositories under one orchestrator. Criterion 1: two plans with the same name and the same text, each from its go to its
// closure, merged on its own trunk; and no text for a person or a session names a plan without its repository. Criterion 3: a
// repository just added. Criterion 7: what one run asks of the other, and an instruction on one of the two. Criterion 8: a
// handover of the orchestrator while each repository has a run and an unused go.
import { PROJECT, makeRepo, seed } from '../helpers/repo.mjs';
import { NOTHING, WORK, addWeb, ok, planText, refused, startProject, testFile, until } from '../helpers/e2e.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { DELIVERY_DELAY, SILENCE_DELAY as SILENT } from '../../src/config.mjs';

const GO = 'Give the go (Recommended)';

test('two repositories with the same plan: two gates, two gos, two merges, each on its own trunk, and every plan named in full', async (t) => {
  const files = { 'kiwi.md': planText('kiwi') };
  const project = await startProject(t, files);
  const web = makeRepo(t, files);
  web.git('branch', '-m', 'dev', 'next');
  const texts = [];
  // As project.H and project.harness, and every output is kept.
  const heard = (jorch) => async (...args) => {
    const result = await jorch(...args);
    texts.push(result.stdout, result.stderr);
    return result;
  };
  const as = (address) => ({ ...project.harness(address), jorch: heard(project.harness(address).jorch) });
  const [H, O] = [heard(project.H), as('S1')];

  // No orchestrator was ever started in the second one.
  assert.equal(ok(await H('repo', 'add', web.repo, '--name', 'web', '--trunk', 'next')).stdout, `web: ${web.repo}, trunk next\n`);
  for (const name of ['repo', 'web']) await project.gate(O, GO, 'go', `${name}:kiwi.md`);
  const revision = web.git('rev-parse', 'next:kiwi.md');
  assert.deepEqual((await project.rows('gate')).map((gate) => [gate.repo, gate.revision, gate.decision]),
    [[project.repo, revision, 'go'], [web.repo, revision, 'go']]);
  assert.deepEqual((await project.rows('notice')).map(({ text }) => text.split('\n').at(-1)),
    ['Next: run jorch launch repo:kiwi', 'Next: run jorch launch web:kiwi']);
  refused(await project.O.jorch('launch', 'kiwi'), 'ambiguous-plan', /repo:kiwi, web:kiwi/);
  for (const [address, name] of [['S2', 'repo'], ['S3', 'web']]) {
    assert.match(ok(await O.jorch('launch', `${name}:kiwi`)).stdout, new RegExp(`^${address} runs ${name}:kiwi\\. `));
  }
  ok(await H('status'));
  ok(await H('status', '--json'));

  const places = { S2: [project.git, 'dev', project.repo], S3: [web.git, 'next', web.repo] };
  for (const [address, [git, trunk, path]] of Object.entries(places)) {
    const S = as(address);
    assert.equal((await project.session(address)).repo, path);
    const base = git('rev-parse', trunk);
    ok(await S.jorch('status'));
    const head = await project.ready(WORK, address);
    assert.equal(ok(await S.jorch('integrate', '--review', project.out('review.md', address))).stdout,
      `${head} is integrated: ${base}..${git('rev-parse', trunk)}\ntests: 1 ran in 1 file: test/hello.test.mjs. \
The criterion was not played again: the merge holds the files that the check has judged.\n`);
    assert.equal(git('show', '-s', '--format=%P', trunk), `${base} ${head}`);
    ok(await project.report({}, address));
    await S.endTurn();
    assert.match(ok(await O.jorch('wait')).stdout, new RegExp(`^notice \\d+: report ${address} \\(${address === 'S2' ? 'repo' : 'web'}\\)\n[^]*\nNext: jorch close ${address}\n`));
    ok(await H('status'));
    assert.match(ok(await O.jorch('close', address)).stdout, new RegExp(`^${address} is closed\\nused: [^\\n]+; no estimate\\n$`));
    assert.equal(git('branch', '--list', address), '');
  }
  assert.deepEqual(project.left(), NOTHING);
  assert.deepEqual((await project.rows('plan')).map(({ repo, name, state }) => [repo, name, state]),
    [[project.repo, 'kiwi', 'done'], [web.repo, 'kiwi', 'done']]);
  assert.deepEqual([project.git, web.git].map((git) => git('rev-list', '--merges', '--count', '--all')), ['1', '1']);
  refused(await H('gate', 'withdraw', 'web:kiwi'), 'no-go', /plan web:kiwi has no go: it is done/);
  refused(await O.jorch('gate', 'ask', 'go', 'web:kiwi.md'), 'plan-over', /plan web:kiwi is done/);
  ok(await H('gate', 'list'));

  // The file may come without its repository where the plan has just been named with it.
  const all = [...texts, ...project.fake.runs().map(({ prompt }) => prompt), ...(await project.rows('notice')).map(({ text }) => text)];
  assert.deepEqual(all.flatMap((text) => text.split('\n')).filter((line) => /(?<!:)kiwi(?!\.md, revision )/.test(line)), []);
});

// `repo` and `web` have the same plans, and `kiwi` runs in both: S2 in the first one, S3 in the second one.
async function launchBoth(t, files = { 'kiwi.md': planText('kiwi') }) {
  const project = await startProject(t, files);
  const web = await addWeb(t, project, files);
  for (const name of ['repo', 'web']) {
    await project.go(`${name}:kiwi.md`);
    ok(await project.O.jorch('launch', `${name}:kiwi`));
  }
  return { ...project, web, T: project.harness('S3') };
}

test('one run asks the run of the same plan of another repository, which answers, and every text says which one', async (t) => {
  const project = await launchBoth(t);
  const { H, O, S, T, web, text, rows } = project;
  const handed = async (as) => ok(await as.jorch('gate', 'list')).stderr;
  const about = () => ['--object', 'web:kiwi.md', '--revision', web.git('rev-parse', 'dev:kiwi.md')];
  assert.match(ok(await S.jorch('request', 'web:kiwi', 'question', '--file', text('which port?'), ...about())).stdout,
    /^Q1 is sent to web:kiwi \(S3\)/);
  assert.match(await handed(T), /Q1, a question from repo:kiwi \(S2\), about "web:kiwi\.md" at [^]*> which port\?/);
  ok(await T.jorch('answer', '1', '--file', text('8080')));
  assert.match(await handed(S), /web:kiwi \(S3\) answers Q1, the question that repo:kiwi \(S2\) asked:\n {2}> 8080/);
  ok(await T.jorch('note', 'repo:kiwi', 'web:kiwi', '--file', text('both use 8080')));
  assert.match(await handed(S), /Notes on your plan repo:kiwi, quoted: [^]*by web:kiwi \(S3\), [^]*> both use 8080/);

  // The file of the other repository changes on its trunk: who asked is told, and nobody answers.
  ok(await S.jorch('request', 'web:kiwi', 'question', '--file', text('still so?'), ...about()));
  web.commit({ 'kiwi.md': planText('kiwi', { more: 'changed\n' }), 'other.md': planText('kiwi') });
  assert.match(await handed(S), /web:kiwi \(S3\) will not answer Q2, [^\n]+\n {2}> web:kiwi\.md has changed on dev/);
  refused(await T.jorch('answer', '2', '--file', text('yes')), 'request-closed');
  refused(await O.jorch('gate', 'ask', 'go', 'web:other.md'), 'plan-id-taken', /the id web:kiwi belongs to kiwi\.md$/m);

  // The command that a notice gives is accepted as it is.
  await T.endTurn();
  project.later(SILENT);
  ok(await H('status'));
  const silent = () => rows('notice').then((all) => all.find(({ kind, object }) => kind === 'silent' && object === 'S3')?.text);
  const [, ...command] = /jorch (request) (\S+) (act) --file <text>/.exec(await silent());
  assert.deepEqual(command, ['request', 'web:kiwi', 'act']);
  assert.match(ok(await O.jorch(...command, '--file', text('file your report'))).stdout, /^Q3 is sent to web:kiwi \(S3\)/);

  seed(project.registry(), (tx) => tx.run('UPDATE plan SET attempts = ceiling WHERE repo = ?', web.repo));
  await T.die().catch(() => {});
  await until('the end of S3', async () => /^S3 run KIWI \(web\): active, interrupted/m.test((await H('status')).stdout));
  refused(await O.jorch('resume', 'S3'), 'ceiling', /plan web:kiwi has used the 5 attempts of its go$/m);

  const texts = [ok(await H('status')).stdout, ok(await H('request', '--list')).stdout, ...(await rows('notice')).map((row) => row.text)];
  // The status gives the file of a ready plan after its name.
  const lines = texts.flatMap((one) => one.replaceAll('web:kiwi (kiwi.md)', 'web:kiwi').split('\n'));
  assert.deepEqual(lines.filter((line) => /(?<!:)kiwi(?!\.md, revision )/.test(line)), []);
});

test('two gos given in one dialog, the repository of one gone since: its question stays open, the other go counts', async (t) => {
  const project = await startProject(t, { 'a.md': planText('a') });
  const { O, H, root } = project;
  const web = await addWeb(t, project, { 'b.md': planText('b') });
  const ask = async (file) => JSON.parse(ok(await O.jorch('gate', 'ask', 'go', file)).stdout).questions;
  const both = { questions: [...await ask('web:b.md'), ...await ask('repo:a.md')] };
  const GO = 'Give the go (Recommended)';
  const place = web.moveTo(join(root, 'elsewhere'));
  await O.answer(both, GO);
  const { detail } = (await project.rows('event')).findLast(({ act }) => act === 'gate-answer');
  const why = ['moved', `web is no longer in ${web.repo}: jorch repo move web <its new path>`];
  assert.deepEqual(JSON.parse(detail), [{ gate: 'G1', refused: why }, { gate: 'G2', answered: GO }]);
  ok(await H('gate', 'list'));
  const gates = async () => (await project.rows('gate')).map(({ state, answer }) => [state, answer]);
  assert.deepEqual(await gates(), [['asked', null], ['decided', GO]]);
  assert.deepEqual([(await project.plan('a')).state, (await project.plan('b')).state], ['queued', 'no go']);
  // Once it is back, the same question is asked again, and its answer counts.
  ok(await H('repo', 'move', 'web', place));
  await project.gate(O, GO, 'go', 'web:b.md');
  assert.deepEqual([(await gates()).length, (await project.plan('b')).state], [2, 'queued']);
});

test('an instruction on the repository of the orchestrator: the other one starts, merges and is told nothing', async (t) => {
  const project = await launchBoth(t, { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') });
  const { H, O, S, T, web } = project;
  for (const name of ['repo', 'web']) await project.go(`${name}:plum.md`);
  await project.instruct({ words: 'nothing moves here', scope: 'repo', repo: 'repo', blocks: 'all' });
  ok(await O.jorch('ack', 'I1'));

  refused(await S.jorch('task', 'start'), 'instructed');
  await project.ready(WORK, 'S3');
  ok(await T.jorch('integrate', '--review', project.out('review.md', 'S3')));
  assert.equal(web.git('rev-list', '--merges', '--count', 'dev'), '1');

  const { stdout } = ok(await H('status'));
  assert.match(stdout, /^instruction I1 \(blocks all, scope repo repo\): "nothing moves here"$/m);
  assert.match(stdout, /^plan repo:plum has its go and waits: instruction I1 blocks every act /m);
  assert.match(stdout, /^plan web:plum has its go and waits: jorch launch web:plum/m);
  refused(await O.jorch('launch', 'repo:plum'), 'instructed');
  assert.match(ok(await O.jorch('launch', 'web:plum')).stdout, /^S4 runs web:plum\. /);
  refused(await O.jorch('idea', 'here', '--repo', 'repo'), 'instructed');
  ok(await O.jorch('idea', 'there', '--repo', 'web'));
  await project.instruct({ lift: 'I1' });
  const told = (await project.rows('notice')).filter(({ kind }) => kind.startsWith('instruction')).map(({ recipient }) => recipient);
  assert.deepEqual([...new Set(told)].sort(), ['S0', 'S1', 'S2']);
});

test('a repository just added, where no orchestrator was ever started: a go, a launch, a merge, a closure and a talk', async (t) => {
  const project = await startProject(t);
  const { H, O, fake, rows } = project;
  const web = await addWeb(t, project, { 'w.md': planText('fresh') });
  web.git('branch', '-m', 'dev', 'next');
  ok(await H('repo', 'add', web.repo, '--trunk', 'next'));
  const base = web.git('rev-parse', 'next');
  await project.go('web:w.md');
  assert.match(ok(await O.jorch('launch', 'web:fresh')).stdout, /^S2 runs web:fresh\. /);
  await project.finish();
  ok(await O.jorch('close', 'S2'));
  assert.equal(web.git('show', '-s', '--format=%P', 'next').split(' ')[0], base);
  assert.equal(web.git('rev-list', '--merges', '--count', 'next'), '1');
  assert.equal(web.git('branch', '--list', 'S2'), '');
  assert.equal(project.merges(), 0, 'nothing in the other one');

  ok(await H('talk', 'CHAT', '--repo', 'web'));
  assert.equal((await project.session('S3')).repo, web.repo);
  assert.equal(web.git('rev-parse', 'S3'), web.git('rev-parse', 'next'));
  assert.equal(fake.runs().at(-1).cwd, project.path('S3'));
  assert.deepEqual((await rows('session')).map(({ type }) => type), ['orchestrator', 'run', 'talk']);
});

test('a notice left open comes back with the name that its repository has now, though it was written before there were two', async (t) => {
  const files = { 'p.md': planText(), 'q.md': planText('other') };
  const project = await startProject(t, files);
  const { H, O } = project;
  await project.go('q.md');
  await project.launch();
  await project.finish();
  await O.endTurn();
  const wait = async (left = 60) => (await O.jorch('wait', '--hook', String(3600 + left))).stderr;
  const heads = (text) => [...text.matchAll(/^notice \d+: (.*)$/gm)].map(([, head]) => head);
  // Two turns that an outage ends.
  for (const [names, before] of [['', () => {}], [' (repo)', () => addWeb(t, project, files)]]) {
    await before();
    const text = await wait();
    assert.ok(heads(text).includes(`report S2${names}`), text);
    await O.type(text, { origin: 'task-notification' });
    await O.failTurn('overloaded_error');
    project.later(DELIVERY_DELAY);
  }
  ok(await H('repo', 'add', project.repo, '--name', 'site'));
  assert.match(ok(await H('status')).stdout, /S1 is late: (gate-decided G1|report S2) has waited too long/);
  project.later(SILENT);
  assert.ok(heads(await wait()).includes('report S2 (site)'));
  const last = heads(await wait(0)); // its last word: all that is open
  for (const head of ['gate-decided G1 (site)', 'report S2 (site)']) assert.ok(last.includes(head), last.join());
  // Neither the orchestrator nor what it asked, but a go, is of one repository: its folder says nothing.
  await project.instruct({ words: 'be brief' });
  seed(project.registry(), (tx) => {
    tx.run("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'handover-failed', 'S1', 'x')");
    // A confirmed instruction tells nobody: its notice is opened again, for its head to be read.
    tx.run("UPDATE notice SET handled = 0 WHERE kind = 'gate-decided' AND text LIKE '%(instruction, %'");
  });
  const told = ok(await O.jorch('status')).stderr;
  for (const head of [/^notice \d+: gate-decided G\d+$/m, /^notice \d+: handover-failed S1$/m]) assert.match(told, head);
});

test('once a repository gives its name to another one, the command of each notice still open reaches the same plan', async (t) => {
  const project = await launchBoth(t, { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') });
  const { H, O, S, web, text, rows } = project;
  await project.go('repo:plum.md');
  await project.go('repo:kiwi.md'); // given again to the plan that runs
  await S.endTurn();
  project.later(SILENT);
  ok(await H('status'));
  seed(project.registry(), (tx) => tx.run(`INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'failed-start', 'S2',
    'S2 never started' || char(10) || 'Next: jorch launch repo:kiwi, which clears what is left of this start')`));
  const commands = async () => (await rows('notice')).filter(({ handled, text }) => !handled && /[a-z]+:(kiwi|plum)/.test(text))
    .map(({ kind, object, text }) => `${kind} ${object} ${/jorch (?:launch|request) \S+:\w+/.exec(text)}`).sort();
  const wanted = (name) => ['failed-start S2 jorch launch NAME:kiwi', 'gate-decided G3 jorch launch NAME:plum',
    'gate-decided G4 jorch launch NAME:kiwi', 'silent S2 jorch request NAME:kiwi'].map((one) => one.replace('NAME', name));
  const ofFirst = async () => (await commands()).filter((one) => !/ (S3|G1|G2) /.test(one));
  assert.deepEqual(await ofFirst(), wanted('repo'));
  ok(await H('repo', 'add', project.repo, '--name', 'site'));
  ok(await H('repo', 'add', web.repo, '--name', 'repo'));
  assert.deepEqual(await ofFirst(), wanted('site'));
  const silent = (await rows('notice')).find(({ kind, object }) => kind === 'silent' && object === 'S2').text;
  const [, ...command] = /jorch (request) (\S+) (act) --file <text>/.exec(silent);
  assert.match(ok(await O.jorch(...command, '--file', text('file your report'))).stdout, /^Q1 is sent to site:kiwi \(S2\)/);
  assert.match(ok(await O.jorch('launch', 'site:plum')).stdout, /^S4 runs site:plum\. /);
});

test('a jorch.json that becomes refused stops the plans and the merges of its repository, and of no other', async (t) => {
  const files = { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') };
  const project = await launchBoth(t, files);
  const { H, O, git, web, rows } = project;
  for (const address of ['S2', 'S3']) await project.ready(WORK, address);
  const broken = JSON.stringify({ ...PROJECT, notCode: ['docs/'] });
  web.commit({ 'jorch.json': broken });
  for (const name of ['repo', 'web']) await project.go(`${name}:plum.md`);

  const why = 'jorch.json of web: the pattern docs/ matches no file';
  const { plans, repos } = JSON.parse(ok(await H('status', '--json')).stdout);
  assert.deepEqual(plans.map(({ name, waits }) => [name, waits?.code]), [['repo:plum', undefined], ['web:plum', 'bad-project-file']]);
  assert.deepEqual(repos.map(({ name, lacks }) => [name, lacks.length]), [['repo', 0], ['web', 1]]);
  const told = (await rows('notice')).filter(({ kind, text }) => kind !== 'late' && text.includes('docs/')).map(({ text }) => text);
  assert.ok(told.length && told.every((text) => text.includes(why)), told.join('\n'));
  refused(await O.jorch('launch', 'web:plum'), 'bad-project-file', new RegExp(why));
  refused(await project.integrate('S3'), 'bad-project-file', /jorch\.json of web at [0-9a-f]{40}: the pattern docs\//);
  ok(await project.integrate('S2'));
  assert.equal(project.merges(), 1);
  assert.match(ok(await O.jorch('launch', 'repo:plum')).stdout, /^S4 runs repo:plum\. /);

  // Corrected on the trunk by hand, it holds nothing back. A run that brings such a file is refused, in its own repository only.
  web.commit({ 'jorch.json': JSON.stringify(PROJECT) });
  project.commit({ 'jorch.json': broken }, 'S4');
  ok(await project.S.jorch('status'));
  await project.ready({ 'src/plum.mjs': '', 'test/plum.test.mjs': testFile('plum') }, 'S4');
  const trunk = git('rev-parse', 'dev');
  refused(await project.integrate('S4'), 'bad-project-file', /jorch\.json of repo at [0-9a-f]{40}: the pattern docs\//);
  assert.equal(git('rev-parse', 'dev'), trunk);
  ok(await project.integrate('S3'));
  ok(await project.report({}, 'S3'));
  await project.T.endTurn();
  ok(await O.jorch('close', 'S3'));
  assert.match(ok(await O.jorch('launch', 'web:plum')).stdout, /^S5 runs web:plum\. /);
});

test('what a merge takes out is looked for in its own repository, which the notice names', async (t) => {
  const project = await launchBoth(t);
  const { O, web } = project;
  const line = { 'src/shared.mjs': 'export const shared = 1;\n' };
  // Landed by others in both, under the same name: only the run of web takes it out.
  for (const at of [project.commitOnTrunk, web.commit]) at(line);
  project.inTree('S3', 'merge', '-q', 'dev');
  await project.ready({ ...WORK, 'src/shared.mjs': 'export const mine = 1;\n' }, 'S3');
  await project.ready(WORK, 'S2');
  for (const address of ['S2', 'S3']) {
    ok(await project.integrate(address));
    ok(await project.report({}, address));
  }
  const { stderr } = ok(await O.jorch('status'));
  assert.match(stderr, /^notice \d+: report S2 \(repo\)\nS2 reports done \(report 1, OK\)\nNext: /m);
  assert.match(stderr, /^notice \d+: report S3 \(web\)\nS3 reports done \(report 1, ANOMALY\)\nwork of others taken out: src\/shared\.mjs\n/m);
});

test('a handover with a run and an unused go in each repository: the new orchestrator launches and closes all of them', async (t) => {
  const files = { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') };
  const project = await launchBoth(t, files);
  const { O, web, text, rows } = project;
  for (const name of ['repo', 'web']) await project.go(`${name}:plum.md`);

  ok(await O.jorch('handover', '--note', text('nothing special')));
  await O.endTurn();
  const N = project.harness('S4');
  const { stdout } = ok(await N.jorch('takeover'));
  for (const name of ['repo', 'web']) {
    assert.match(stdout, new RegExp(`^S\\d run KIWI \\(${name}\\): `, 'm'));
    assert.match(stdout, new RegExp(`^plan ${name}:plum has its go and waits: jorch launch ${name}:plum(;|$)`, 'm'));
  }

  // Each run changes a test of its own: the trunk has those of the former ones.
  const over = async (address) => {
    await project.ready({ [`src/${address}.mjs`]: '', [`test/${address}.test.mjs`]: testFile(address) }, address);
    ok(await project.integrate(address));
    ok(await project.report({ Detail: `\n- D1: test/${address}.test.mjs\n- Deviations: none` }, address));
    await project.harness(address).endTurn();
    ok(await N.jorch('close', address));
  };
  for (const address of ['S2', 'S3']) await over(address);
  for (const [address, name] of [['S5', 'repo'], ['S6', 'web']]) {
    assert.match(ok(await N.jorch('launch', `${name}:plum`)).stdout, new RegExp(`^${address} runs ${name}:plum\\. `));
    await over(address);
  }
  assert.deepEqual((await rows('plan')).map(({ repo, name, state }) => `${repo === web.repo ? 'web' : 'repo'}:${name} ${state}`).sort(),
    ['repo:kiwi done', 'repo:plum done', 'web:kiwi done', 'web:plum done']);
  for (const git of [project.git, web.git]) {
    assert.equal(git('rev-list', '--merges', '--count', 'dev'), '2');
    assert.equal(git('branch', '--list', 'S2', 'S3', 'S5', 'S6'), '');
  }
});
