// A brief: the plan of a small task, added to the trunk by one commit without any checkout, whose go is given by its question only.
import { PROJECT, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { test } from 'node:test';
import { WORK, addWeb, begun, deadlyGit, ends, ok, planText, refused, slowTest, startProject } from './helpers/e2e.mjs';

const GO = 'Give the go (Recommended)';
const PATH = (id) => `docs/briefs/${id}.md`;
const FILE = PATH('tidy');
const ASK = `Next: jorch gate ask go ${FILE}`;
const text = (changes) => planText('tidy', changes);
const OTHER = text({ more: 'Say goodbye too.\n' });

// A project without any plan, whose orchestrator is S1. `brief` is typed by `who`, or by the orchestrator; its last argument may be
// variables.
async function setUp(t, files = {}) {
  const project = await startProject(t, files);
  const { git, repo, O } = project;
  const main = { jorch: project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }) };
  return {
    ...project,
    main,
    brief: (words = text(), who = main, ...more) => who.jorch('brief', '--file', project.text(words), ...more),
    tip: () => git('rev-parse', 'dev'),
    blob: (file = FILE) => execFileSync('git', ['-C', repo, 'cat-file', 'blob', `dev:${file}`], { encoding: 'utf8' }),
    briefs: () => git('ls-tree', '-r', '--name-only', 'dev', 'docs/briefs/').split('\n').filter(Boolean),
    ask: async (...more) => JSON.parse(ok(await O.jorch('gate', 'ask', 'go', FILE, ...more)).stdout),
    judged: async () => ok(await project.H('gate', 'list')),
    ready: async () => JSON.parse(ok(await project.H('status', '--json')).stdout).ready.map(({ name }) => name),
    // The work of a run, which `startProject` calls `ready`.
    work: project.ready,
  };
}
// Runs `script` once, just before the first git command that holds `words`.
function meanwhile({ root }, words, script) {
  const bin = join(root, 'bin-meanwhile');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh
case "$*" in *"${words}"*) [ -e '${bin}/done' ] || { : > '${bin}/done'; ${script.replaceAll('GIT', `'${real}'`)}; };; esac
exec '${real}' "$@"\n`, { mode: 0o700 });
  return { PATH: `${bin}:${process.env.PATH}` };
}
// The trunk moves to a commit of these files just before the first landing.
function moving(project, files) {
  const former = project.git('rev-parse', 'dev');
  const next = project.commitOnTrunk(files);
  project.git('update-ref', 'refs/heads/dev', former);
  return meanwhile(project, 'update-ref', `GIT -C '${project.repo}' update-ref refs/heads/dev ${next}`);
}

test('the orchestrator or the human adds one file by one commit, which gives the command of its go; no checkout nor index moves', async (t) => {
  const project = await setUp(t);
  const { git, repo, H, brief, tip, blob } = project;
  writeFileSync(join(repo, 'work-in-progress'), 'mine');
  const checkout = () =>
    [git('rev-parse', 'HEAD'), git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(repo, '.git', 'index'))];
  const [before, base] = [checkout(), tip()];
  // The spaces around the text are left out, and the line ends of Windows are written as line feeds; a tab is text.
  const { stdout, stderr } = ok(await brief(`\n${text({ more: 'a\tb' }).replaceAll('\n', '\r\n')}\r\n\r\n`));
  assert.equal(stdout, `${FILE} is on dev of ${repo}, commit ${tip()}\n${ASK}\n`);
  assert.equal(stderr, '');
  assert.equal(git('rev-parse', 'dev~1'), base);
  assert.equal(git('diff', '--name-status', base, 'dev'), `A\t${FILE}`);
  assert.equal(blob(), `${text({ more: 'a\tb' })}\n`);
  assert.equal(git('log', '-1', '--format=%B', 'dev'), 'Brief: tidy\n\nJorch-Brief: S1');
  ok(await brief(planText('human'), { jorch: H }));
  assert.deepEqual(checkout(), before);
  const events = (await project.rows('event')).filter(({ act }) => act === 'brief');
  assert.deepEqual(events.map(({ actor, object }) => `${actor} ${object}`), [`S1 ${FILE}`, `H ${PATH('human')}`]);
  assert.equal(JSON.parse(events[1].detail).commit, tip());
  assert.equal((await project.rows('plan')).length, 0, 'the go makes the plan, as for any other');
  for (const wrong of [[], ['x', '--file', 'y'], ['--file', '']]) assert.equal((await H('brief', ...wrong)).code, 2, wrong.join(' '));

  // With several repositories, the one that is named, and its name in the command.
  const web = await addWeb(t, project);
  refused(await brief(), 'which-repository');
  assert.match(ok(await brief(text(), project.main, '--repo', 'web')).stdout, new RegExp(`\nNext: jorch gate ask go web:${FILE}\n$`));
  assert.equal(web.git('ls-tree', '-r', '--name-only', 'dev', 'docs/briefs/'), FILE);
  ok(await project.jorch(['brief', '--file', project.text(planText('folder'))], { cwd: web.repo }));
  assert.equal(git('ls-tree', '-r', '--name-only', 'dev', 'docs/briefs/'), `${PATH('human')}\n${FILE}`);
});

test('a text that is no plan, a secret, a character that hides or reverses a line: refused, and nothing is written', async (t) => {
  const project = await setUp(t);
  const { brief, tip } = project;
  const base = tip();
  const refusals = [
    ['plan-not-ready', text({ status: 'draft' })], ['plan-size', text({ size: 'M' })], ['plan-publication', text({ publication: 'yes' })],
    ['plan-effort', text({ level: ['effort: huge'] })], ['plan-key', text({ level: ['model: x'] })], ['bad-plan', 'Tidy the docs.'],
    ['bad-plan', text({ level: ['estimate: 1 min, 1 $', 'estimate: 1 min, 1 $'] })],
    ['plan-tasks', `${text()}\n## Task 2\n`], ['secret', text({ more: `-----BEGIN ${'PRIVATE KEY'}-----\n` })],
    ['no-text', text({ more: 'a\0b' })], ['no-text', ' \n'],
    ...['\x1b[31m', '\x07', 'a\rb', '\x85', '\x7f', '\u202E', '\u2066', '\u200F'].map((odd) => ['bad-plan', text({ more: `x${odd}y\n` })]),
  ];
  for (const [code, words] of refusals) refused(await brief(words), code);
  refused(await brief(text({ more: 'x\x1by\n' })), 'bad-plan', /: line 20 of \S+ holds a control character, or one that reverses a line/);
  // The line of the file, whose empty lines at its start do not land.
  refused(await brief(`\n \r\n\n${text({ more: 'x\x1by\n' })}`), 'bad-plan', /: line 23 of /);
  assert.equal(tip(), base);
  assert.deepEqual((await project.rows('event')).filter(({ act }) => act === 'brief'), []);
  // What cannot be read in an estimate is no reason.
  ok(await brief(text({ level: ['estimate: soon'] })));
});

test('neither a run, a talk nor a framing adds a brief; an instruction stops the orchestrator, and the human is reminded', async (t) => {
  const project = await setUp(t, { 'p.md': planText(), 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }) });
  const { H, O, brief, tip } = project;
  await project.launch();
  ok(await H('talk', 'CHAT'));
  await project.gate(O, GO, 'go', '--type', 'framing', '--name', 'READ-CI', '--need', 'x');
  ok(await O.jorch('launch', '--gate', '2'));
  await begun(project);
  assert.deepEqual((await project.rows('session')).map(({ type }) => type), ['orchestrator', 'run', 'talk', 'framing']);
  for (const address of ['S2', 'S3', 'S4']) refused(await brief(text(), project.harness(address)), 'not-orchestrator');
  ok(await brief(OTHER));
  refused(await brief(OTHER, project.S), 'not-orchestrator', /./); // the same text again too
  const base = tip();
  await project.instruct({ words: 'nothing lands tonight', blocks: 'integration' });
  refused(await brief(), 'instructed', /nothing lands tonight/);
  assert.equal(tip(), base);
  assert.match(ok(await brief(text(), { jorch: H })).stderr, /^reminder: instruction I1 blocks every landing/m);
});

test('an id that another file of the trunk has, in capitals or not, a draft too, is refused; so is a file with another id', async (t) => {
  const draft = planText('Tidy', { status: 'draft' });
  const project = await setUp(t, { 'docs/plans/old.md': draft });
  const { brief, tip } = project;
  const base = tip();
  refused(await brief(), 'plan-id-taken', /^refused: plan-id-taken: the id tidy is the one of docs\/plans\/old\.md: /);
  assert.equal(tip(), base);
  // A block that quotes a header has no id.
  project.commitOnTrunk({ 'docs/plans/old.md': `# Notes\n\n\`\`\`\n${draft}\`\`\`\n` });
  ok(await brief());
  project.commitOnTrunk({ [PATH('used')]: planText('elsewhere'), [PATH('notes')]: 'no header\n' });
  for (const id of ['used', 'notes']) refused(await brief(planText(id)), 'plan-id-taken', new RegExp(`${id}\\.md is there, with another id`));
});

test('the ids are read again on each commit that the brief is made on', async (t) => {
  const project = await setUp(t);
  const env = moving(project, { 'late.md': planText('tidy') });
  refused(await project.brief(text(), project.main, env), 'plan-id-taken', /late\.md/);
  assert.deepEqual(project.briefs(), []);
});

test('a plan with a go, a live run, or that is over holds its id and its file; a note and a question without a yes hold nothing', async (t) => {
  const project = await setUp(t);
  const { H, O, brief, tip } = project;
  const registry = project.registry();
  const set = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const add = (name, path, state) => set('INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, ?)', project.repo, name, path, state);
  ok(await brief());
  ok(await H('note', 'tidy', '--file', project.text('Mind the tests.')));
  assert.equal((await project.plan('tidy')).state, 'no go');
  ok(await brief(OTHER));
  await project.ask();
  ok(await brief(text({ more: 'Again.\n' })));

  const base = tip();
  for (const [state, why] of [['queued', 'the human withdraws its go'], ['running', 'the human withdraws its go'],
    ['done', 'another id'], ['abandoned', 'another id']]) {
    set("UPDATE plan SET state = ? WHERE name = 'tidy'", state);
    refused(await brief(OTHER), 'plan-held', new RegExp(`plan tidy \\(${FILE}\\) is ${state}: .*${why}`));
  }
  // By its id in capitals, and by its file under another id. The one of another repository holds nothing.
  add('CAPITALS', 'old.md', 'done');
  add('renamed', PATH('moved'), 'queued');
  for (const id of ['capitals', 'moved']) refused(await brief(planText(id)), 'plan-held');
  assert.equal(tip(), base);
  await addWeb(t, project);
  ok(await brief(text(), project.main, '--repo', 'web'));
});

test('a go withdrawn leaves the brief held as long as its run lives', async (t) => {
  const project = await setUp(t);
  const { H, O, brief } = project;
  ok(await brief());
  await project.launch(FILE, 'tidy');
  ok(await H('gate', 'withdraw', 'tidy'));
  assert.equal((await project.plan('tidy')).state, 'no go');
  refused(await brief(OTHER), 'plan-held', /plan tidy \(.*\) is no go, run by S2: /);
  ok(await H('abandon', 'S2'));
  assert.match(ok(await brief(OTHER)).stdout, new RegExp(`${ASK}\n$`));
  assert.match(await project.launch(FILE, 'tidy'), /^S3 runs tidy/);
});

test('a go given just before the trunk moves stops the brief that would replace its text', async (t) => {
  const project = await setUp(t);
  ok(await project.brief());
  await project.ask();
  const base = project.tip();
  const script = join(project.root, 'go.mjs');
  writeFileSync(script, `import { DatabaseSync } from 'node:sqlite';
new DatabaseSync(${JSON.stringify(join(project.state, 'registry.db'))}).exec("UPDATE plan SET state = 'queued'");\n`);
  const env = meanwhile(project, 'commit-tree', `'${process.execPath}' '${script}'`);
  refused(await project.brief(OTHER, project.main, env), 'plan-held');
  assert.equal(project.tip(), base);
});

test('before its go a brief is written over: one file, another revision, and an answer about the former text starts nothing', async (t) => {
  const project = await setUp(t);
  const { O, git, brief, tip, ask, judged } = project;
  ok(await brief());
  const [asked, former] = [await ask(), git('rev-parse', `dev:${FILE}`)];
  assert.match(ok(await brief(OTHER)).stdout, new RegExp(`commit ${tip()}\n${ASK}\n$`));
  assert.notEqual(git('rev-parse', `dev:${FILE}`), former);
  assert.deepEqual(project.briefs(), [FILE]);
  assert.equal(git('diff', '--name-status', 'dev~1', 'dev'), `M\t${FILE}`);
  await O.answer(asked, GO);
  await judged();
  assert.deepEqual([(await project.plan('tidy')).state, (await project.rows('gate'))[0].state], ['no go', 'lapsed']);
  refused(await O.jorch('launch', 'tidy'), 'no-go');
});

test('the same text again makes no commit, at any time, and gives the command of the go, or the state of the plan', async (t) => {
  const project = await setUp(t);
  const { O, repo, brief, tip } = project;
  ok(await brief());
  const base = tip();
  const there = `${FILE} is on dev of ${repo} already, with this very text\n`;
  const again = async (next) => {
    const at = tip();
    assert.equal(ok(await brief()).stdout, there + next);
    assert.equal(tip(), at);
  };
  await again(`${ASK}\n`);
  assert.equal(tip(), base);
  await project.go(FILE);
  for (const state of ['queued', 'running', 'done', 'abandoned']) {
    seed(project.registry(), (tx) => void tx.run('UPDATE plan SET state = ?', state));
    await again(`Plan tidy is ${state}\n`);
  }
  assert.equal((await project.rows('event')).filter(({ act }) => act === 'brief').length, 1);
  refused(await O.jorch('launch', 'tidy'), 'no-go');
});

test('a brief of 40 lines lands in silence; one more, and a line says that a framing may serve better', async (t) => {
  const { brief, blob } = await setUp(t);
  const long = (lines) => text({ more: 'x\n'.repeat(lines - text().trim().split('\n').length) });
  assert.equal(ok(await brief(long(40))).stderr, '');
  assert.equal(blob().split('\n').length, 41);
  assert.equal(ok(await brief(long(41))).stderr, `warning: ${FILE} has 41 lines, above 40: a framing may serve better\n`);
  assert.equal(blob().split('\n').length, 42);
});

for (const [when, commits] of [['before', 0], ['after', 1]]) {
  test(`killed just ${when} the trunk moves, the same brief ends well`, async (t) => {
    const project = await setUp(t);
    const base = project.tip();
    const landed = () => Number(project.git('rev-list', '--count', `${base}..dev`));
    const env = deadlyGit(project, 'update-ref', when);
    assert.equal((await project.brief(text(), project.main, env)).signal, 'SIGKILL');
    assert.equal(landed(), commits);
    assert.match(ok(await project.brief()).stdout, new RegExp(`${ASK}\n$`));
    assert.deepEqual([landed(), project.briefs()], [1, [FILE]]);
  });
}

test('two at once, and a trunk that moves meanwhile: one commit or none for each, one file for each id', async (t) => {
  const project = await setUp(t);
  const { git, brief, tip, H } = project;
  const base = tip();
  const all = await Promise.all([brief(), brief(), brief(planText('more')), H('idea', 'heard in passing')]);
  all.forEach(ok);
  assert.equal(git('rev-list', '--count', `${base}..dev`), '3');
  assert.deepEqual(project.briefs(), [PATH('more'), FILE]);
  // The other one has landed another text meanwhile: this one comes after it, and is what the file holds.
  const last = text({ more: 'The last one.\n' });
  ok(await brief(last, project.main, moving(project, { [FILE]: OTHER, 'other.txt': 'x' })));
  assert.equal(project.blob(), last);
  assert.equal(git('diff', '--name-only', 'dev~1', 'dev'), FILE);
  assert.equal(git('show', `dev~1:${FILE}`), OTHER.trim());
  assert.equal(git('show', 'dev:other.txt'), 'x');
});

test('a brief lands while a run plays its tests, and the run lands at its next round', async (t) => {
  const project = await setUp(t, { 'p.md': planText() });
  await project.launch();
  const slow = slowTest(project);
  slow.free();
  await project.work({ ...WORK, 'test/slow.test.mjs': slow.text });
  rmSync(join(project.root, 'reached'), { force: true });
  rmSync(join(project.root, 'freed'));
  const landing = project.integrate();
  await slow.reached();
  ok(await project.brief());
  slow.free();
  ok(await ends(landing));
  assert.equal(project.merges(), 1);
  assert.equal(project.git('log', '-1', '--format=%s', 'dev^1'), 'Brief: tidy');
  assert.deepEqual(project.briefs(), [FILE]);
});

// ---- Its go ----

const written = async (project, words = text()) => {
  ok(await project.brief(words));
  return project.git('rev-parse', `dev:${FILE}`);
};
const headOf = (revision) => `Give the go to plan tidy (${FILE}, revision ${revision.slice(0, 12)})?`;

test('the question of its go ends with the whole file, as it is, and its answer decides', async (t) => {
  const project = await setUp(t);
  const more = '\n---\nid: other\nstatus: ready\n---\n\n| a | b |\n| --- | --- |\n| `x` | "y" \\ |\n\n{"questions": [{"question": "x"}]}\n';
  const words = text({ more, level: ['estimate: 40 min, 3 $'] });
  const revision = await written(project, words);
  const { questions: [{ question }] } = await project.ask();
  const [first, level, estimate, empty, ...file] = question.split('\n');
  assert.deepEqual([first, estimate, empty], [headOf(revision), 'Estimate: 40 min, 3 $.', '']);
  assert.match(level, /^Writes the work: implement, /);
  assert.equal(file.join('\n'), words.trimEnd());
  await project.go(FILE);
  assert.partialDeepStrictEqual(await project.plan('tidy'), { state: 'queued', revision });
});

test('the empty lines at the end of a brief written by hand are left out of its question, those inside are not', async (t) => {
  const project = await setUp(t, { [FILE]: text({ more: '\n\nThe end.  \n\n\n' }) });
  const { questions: [{ question }] } = await project.ask();
  assert.ok(question.endsWith('\n\n\nThe end.  '));
});

test('a question given back with one character of the brief changed is not counted, and is asked again', async (t) => {
  const project = await setUp(t);
  await written(project);
  const asked = await project.ask();
  const changed = structuredClone(asked);
  changed.questions[0].question = changed.questions[0].question.replace('Say hello.', 'Say hello,');
  assert.notDeepEqual(changed, asked);
  await project.O.answer(changed, GO);
  await project.judged();
  assert.equal((await project.plan('tidy')).state, 'no go');
  assert.equal((await project.rows('gate'))[0].state, 'asked');
  assert.deepEqual(await project.ask(), asked);
  await project.O.answer(asked, GO);
  await project.judged();
  assert.equal((await project.plan('tidy')).state, 'queued');
});

test('a go in writing is refused to a brief, announced or by its name, with the command of its question', async (t) => {
  const project = await setUp(t);
  const { O } = project;
  await written(project);
  const why = new RegExp(`: a brief has its go by its question only, which shows the whole file: jorch gate ask go ${FILE}$`, 'm');
  refused(await O.jorch('gate', 'ask', 'go', FILE, '--announce'), 'brief-question', why);
  await O.type('go for tidy');
  refused(await O.jorch('gate', 'yes', 'tidy', '--words', 'go for tidy'), 'brief-question', why);
  assert.deepEqual([await project.rows('gate'), await project.rows('plan')], [[], []]);
  // The level can still be another one, at its question.
  assert.match((await project.ask('--tier', 'deep', '--effort', 'low')).questions[0].question, /\nWrites the work: implement, tier deep .*, effort low/);
});

test('the notices of a go withdrawn and of a changed text give the question of a brief, never its announcement', async (t) => {
  const project = await setUp(t);
  const { H } = project;
  const told = async (kind) => (await project.rows('notice')).filter((one) => one.kind === kind).at(-1).text;
  await written(project);
  await project.go(FILE);
  ok(await H('gate', 'withdraw', 'tidy'));
  const lost = await told('go-withdrawn');
  assert.match(lost, new RegExp(`before a new go \\(jorch gate ask go ${FILE}\\)`));
  await project.go(FILE);
  // Another plan that waits keeps its own text beside.
  project.commitOnTrunk({ [FILE]: OTHER });
  ok(await H('status'));
  const alone = await told('slot-free');
  assert.match(alone, new RegExp(`\nNext: tell the human what waits for them; a changed plan needs a new go: jorch gate ask go ${FILE}$`));
  assert.doesNotMatch(lost + alone, /announce/);
  project.commitOnTrunk({ 'p.md': planText(), [FILE]: text() });
  await project.go('p.md');
  project.commitOnTrunk({ 'p.md': planText('hello', { more: 'More.\n' }), [FILE]: OTHER });
  ok(await H('status'));
  assert.match(await told('slot-free'), new RegExp(`: jorch gate ask go (<plan file> --announce, or jorch gate ask go ${FILE}|${FILE}, or \
jorch gate ask go <plan file> --announce)$`));
});

test('the takeover gives the question of a brief whose go has lapsed, for when the human has written there', async (t) => {
  const project = await setUp(t);
  const { O } = project;
  await written(project);
  await project.ask('--tier', 'deep', '--effort', 'low');
  ok(await O.jorch('handover', '--note', project.text('Look at the parser.')));
  await O.endTurn();
  const { stdout } = ok(await project.harness('S2').jorch('takeover'));
  assert.match(stdout, new RegExp(`^  ask it only once the human has written in this window, since a question on screen holds back the reports: \
jorch gate ask go ${FILE} --tier deep --effort low$`, 'm'));
  assert.doesNotMatch(stdout, /announce it\b|gate ask go .*--announce/);
});

test('a brief put off by "Not now" leaves the ready plans until its text changes, and no other answer has it leave', async (t) => {
  const project = await setUp(t, { 'p.md': planText() });
  const { H, O, ready, ask, judged } = project;
  const answered = async (option) => {
    await O.answer(await ask(), option);
    await judged();
  };
  await written(project);
  assert.deepEqual(await ready(), ['tidy', 'hello']);
  await ask();
  assert.deepEqual(await ready(), ['tidy', 'hello'], 'no answer');
  await answered('I must think about it');
  assert.deepEqual(await ready(), ['tidy', 'hello'], 'free words');
  await answered('Not now');
  assert.deepEqual(await ready(), ['hello']);
  await project.go('p.md', 'Not now');
  assert.deepEqual(await ready(), ['hello'], 'any other plan stays');
  await ask();
  assert.deepEqual(await ready(), ['tidy', 'hello'], 'asked again');
  await answered('Not now');
  // The new holder reads the same list.
  ok(await O.jorch('handover', '--note', project.text('Look at the parser.')));
  await O.endTurn();
  const taken = ok(await project.harness('S2').jorch('takeover')).stdout;
  assert.match(taken, /^ready, no go: hello /m);
  assert.doesNotMatch(taken, /^ready, no go: tidy /m);
  ok(await project.brief(OTHER, { jorch: H }));
  assert.deepEqual(await ready(), ['tidy', 'hello'], 'a new text');
  // The former text again: what the human said of it still holds.
  ok(await project.brief(text(), { jorch: H }));
  assert.deepEqual(await ready(), ['hello']);
});

test('a brief put off in a repository stays listed in another one that has the same text', async (t) => {
  const project = await setUp(t);
  const revision = await written(project);
  await project.go(FILE, 'Not now');
  assert.deepEqual(await project.ready(), []);
  const web = await addWeb(t, project, { [FILE]: project.blob() });
  assert.equal(web.git('rev-parse', `dev:${FILE}`), revision);
  assert.deepEqual(await project.ready(), ['web:tidy']);
});

test('a "Not now" that takes back a go puts a brief off, its run abandoned or not; a go lost in another way does not', async (t) => {
  const project = await setUp(t);
  const { H, O, ready } = project;
  await written(project);
  await project.go(FILE);
  assert.deepEqual(await ready(), []);
  ok(await H('gate', 'withdraw', 'tidy'));
  assert.deepEqual(await ready(), ['tidy'], 'withdrawn by the human');
  await project.go(FILE);
  await project.go(FILE, 'Not now');
  assert.deepEqual([(await project.plan('tidy')).state, await ready()], ['no go', []]);
  // Its run abandoned without that answer, its work is not finished.
  await project.launch(FILE, 'tidy');
  ok(await H('abandon', 'S2'));
  assert.deepEqual([(await project.plan('tidy')).state, await ready()], ['no go', ['tidy']]);
  await project.launch(FILE, 'tidy');
  await project.go(FILE, 'Not now');
  ok(await H('abandon', 'S3'));
  assert.deepEqual([(await project.plan('tidy')).state, await ready()], ['no go', []]);
  // A question that lapses decides nothing.
  await project.ask();
  ok(await O.jorch('handover', '--note', project.text('Look at the parser.')));
  await O.endTurn();
  ok(await project.harness('S4').jorch('takeover'));
  assert.equal((await project.rows('gate')).at(-1).state, 'lapsed');
  assert.deepEqual(await ready(), ['tidy']);
});

test('the briefs are private in the list of what is published', () => {
  const { public: shown, private: kept } = JSON.parse(readFileSync(new URL('../publish.json', import.meta.url), 'utf8'));
  assert.ok(kept.includes('docs/briefs/**'));
  assert.ok(shown.some((glob) => matchesGlob(FILE, glob)), 'else this line would hide nothing');
});
