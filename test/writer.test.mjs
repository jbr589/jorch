// `jorch gate ask go --writer` and `jorch task write`, with the false `opencode` and `bwrap` of the tests of `jorch delegate`: the real
// command, a run in a worktree of its own, and the lines of the brief that OpenCode plays, which come from the plan and from `--file`.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { VERSION } from '../src/config.mjs';
import { ask } from '../src/gates-ask.mjs';
import { told } from '../src/handover.mjs';
import { identity } from '../src/hold.mjs';
import { levelOf } from '../src/plan.mjs';
import { planText, until } from './helpers/e2e.mjs';
import { setUp as withFalse } from './fixtures/opencode/set-up.mjs';

process.env.HOME = join(process.env.TMPDIR, 'no-home'); // of the human who runs this, nothing is read
const M = 'acme/small#low';
const BIG = 'acme/big';
const USED = JSON.stringify({ info: { tokens: { input: 100, output: 20, reasoning: 3, cache: { read: 50, write: 7 } }, cost: 0.25 } });
const PLAN = planText('hello', { scope: ['**'] }).replace('## Definition of done', '# Say hello\n\n## Definition of done');
const PROSE = 'The plan, all the files of web at its commit, what the run asks to correct and the output of a red check leave for this \
provider. Claude leads and reviews.';

// `S1` runs the plan `hello`, its task running, with the go of the talk `S2` that names `writer`.
function setUp(t, { writer = M, files = {}, program = {}, opencode, state = 'running', project } = {}) {
  const made = withFalse(t, { files: { 'p.md': PLAN, ...files }, program, ...(opencode && { opencode }) });
  const { registry, root, repo } = made;
  if (project) made.commit({ 'jorch.json': JSON.stringify(project) });
  const base = made.git('rev-parse', 'dev');
  const revision = made.git('rev-parse', 'dev:p.md');
  const path = join(root, 'wt');
  made.git('worktree', 'add', '-q', '-b', 'S1', path, 'dev');
  const sql = (text, ...values) => seed(registry, (tx) => void tx.run(text, ...values));
  sql("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'running')", repo, revision);
  sql(`INSERT INTO session (address, name, repo, type, state, attempt, process) VALUES ('S1', 'HELLO', ?, 'run', 'active', 1, ?)`,
    repo, identity());
  sql("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S1', ?, ?)", revision, VERSION);
  sql("INSERT INTO worktree VALUES ('S1', ?, 'S1', ?, 'owned')", path, base);
  sql("INSERT INTO task (run, state, start_commit) VALUES (1, ?, ?)", state, base);
  sql("UPDATE session SET type = 'orchestrator' WHERE address = 'S2'"); // it asks the goes
  sql("INSERT INTO lease (session) VALUES ('S2')");
  let at = 0;
  const go = (model, more = {}) => sql(`INSERT INTO gate (session, type, repo, target, subject, plan, revision, question, options,
    state, decision, decided_at, writer, tier) VALUES ('S2', 'go', ?, 'hello', ?, 1, ?, '', '[]', 'decided', 'go', ?, ?, ?)`,
  repo, `${revision} implement ${++at}`, revision, at, model, more.tier ?? null);
  if (writer !== false) go(writer);
  const jorch = (args, env = {}) => made.jorch(args, { cwd: path, env: { ...made.env, JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1', ...env } });
  const file = (lines) => made.brief([lines].flat().join('\n'));
  const git = (...args) => made.git('-C', path, ...args);
  return {
    ...made, path, sql, go, jorch, file, base, revision,
    git,
    write: (lines, ...more) => jorch(['task', 'write', ...(lines ? ['--file', file(lines)] : []), ...more]),
    head: () => git('rev-parse', 'HEAD'),
    stored: () => JSON.parse(registry.get('SELECT writer FROM task').writer),
    task: () => ({ ...registry.get('SELECT state, failures, holder, writer FROM task') }),
    events: (act = 'task-written') => registry.all('SELECT * FROM event WHERE act = ? ORDER BY id', act)
      .map(({ object, detail }) => ({ object, ...JSON.parse(detail) })),
    // What each call has given to OpenCode: the id of its conversation, its model and its prompt.
    calls: () => made.first('run').map(({ words }) => ({ id: words[words.indexOf('-s') + 1], model: words[words.indexOf('-m') + 1],
      title: words[words.indexOf('--title') + 1], prompt: words.at(-1) })),
  };
}

const ok = (done) => (assert.equal(done.code, 0, done.stderr), done.stdout.replace(/\n$/, '').split('\n'));
const no = (done, code, words = /./) => {
  assert.equal(done.code, 3, done.stdout + done.stderr);
  assert.match(done.stderr, new RegExp(`^refused: ${code}: `));
  assert.match(done.stderr, words);
};

// ---- The go ----

const ORCHESTRATOR = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' };
const asked = (made, ...args) => made.jorch(['gate', 'ask', 'go', 'p.md', ...args], ORCHESTRATOR);
const question = (done) => (assert.equal(done.code, 0, done.stderr), JSON.parse(done.stdout).questions[0].question);
// The plan before its first go: no run, and no go of it.
const noRun = (made) => {
  made.sql("UPDATE plan SET state = 'no go'");
  made.sql('UPDATE run SET live = 0');
};
const gates = (made) => made.registry.all("SELECT state, writer FROM gate WHERE question <> '' ORDER BY id").map(({ state, writer }) => `${state} ${writer}`);

test('a go with a writer says in place of the level who writes, and what leaves; without one, Claude writes', async (t) => {
  const made = setUp(t, { writer: false });
  noRun(made);
  const lines = question(await asked(made, '--writer', M)).split('\n');
  assert.equal(lines[1], `Writes the work: OpenCode, with ${M}. ${PROSE}`);
  assert.deepEqual(gates(made), [`asked ${M}`]);
  // The variant is not looked for, and the question is made with the one asked.
  assert.equal(made.first('models').length, 1);
  assert.deepEqual(made.first('models')[0].words.slice(1), ['models', '--standalone']);
  const plain = question(await asked(made)).split('\n');
  assert.match(plain[1], /^Writes the work: implement, tier .*\.$/);
  assert.deepEqual(gates(made), ['asked null']);
  assert.equal(made.first('models').length, 1, 'no writer, OpenCode is not asked');
});

test('a setting that wins over the effort of an agent of Claude says nothing of a writer', async (t) => {
  const made = setUp(t, { writer: false, files: { '.claude/settings.json': JSON.stringify({ env: { CLAUDE_CODE_EFFORT_LEVEL: 'low' } }) } });
  noRun(made);
  assert.match(question(await asked(made, '--effort', 'high')), /CLAUDE_CODE_EFFORT_LEVEL/);
  assert.doesNotMatch(question(await asked(made, '--writer', M)), /CLAUDE_CODE_EFFORT_LEVEL/);
});

test('a go that replaces a writer says so, and the live run has it from its next call', async (t) => {
  const made = setUp(t);
  made.sql("UPDATE plan SET state = 'queued'");
  const other = question(await asked(made, '--writer', BIG)).split('\n')[1];
  assert.equal(other, `Writes the work: OpenCode, with ${BIG}. ${PROSE} It replaces OpenCode with ${M}. S1 has it from its next call.`);
  const same = question(await asked(made, '--writer', M)).split('\n')[1];
  assert.equal(same, `Writes the work: OpenCode, with ${M}. ${PROSE}`);
  const back = question(await asked(made)).split('\n')[1];
  assert.match(back, new RegExp(`^Writes the work: implement, tier [^,]*, usual effort, instead of OpenCode, with ${M}\\. S1 has it from its next call\\.$`));
});

test('an announced go holds OpenCode and the model, and another writer or none takes a new number', (t) => {
  const made = setUp(t, { writer: false });
  noRun(made);
  const announce = (writer) => ask(made.registry, { session: 'S2', attempt: 1 }, 'go', 'p.md', { announce: true, writer, limit: 2000 });
  assert.match(announce(M), new RegExp(`holds "G1", "hello", "OpenCode", "${M}": `));
  assert.match(announce(M), /^G1 is announced/);
  assert.match(announce(BIG), /^G2 is announced/);
  assert.match(announce(undefined), /^G3 is announced/);
  assert.doesNotMatch(announce(undefined), /OpenCode/);
  assert.match(announce(M), /^G4 is announced/);
  assert.deepEqual(gates(made), [`lapsed ${M}`, `lapsed ${BIG}`, 'lapsed null', `asked ${M}`]);
});

test('before the human sees it, a go with a writer is refused for a repository not listed, and a model that OpenCode does not have', async (t) => {
  const made = setUp(t, { writer: false, opencode: { model: M, repos: [] } });
  noRun(made);
  no(await asked(made, '--writer', M), 'not-listed');
  // Without a session, that is said first.
  no(await made.jorch(['gate', 'ask', 'go', 'p.md', '--writer', M], { JORCH_SESSION: '' }), 'no-session');
  assert.deepEqual([gates(made), made.calls(), made.first('models')], [[], [], []]);
  made.set({ model: M, repos: ['web'] });
  no(await asked(made, '--writer', 'acme/none#low'), 'unknown-model', /no model acme\/none: it has, of acme: acme\/small, acme\/big$/m);
  no(await asked(made, '--writer', 'zed/none'), 'unknown-model', /no model zed\/none: it has none of zed$/m);
  assert.deepEqual(gates(made), []);
  assert.equal(made.first('models').length, 2);
});

// ---- The programs of the box ----

const at = (path) => fileURLToPath(new URL(`./fixtures/opencode/programs/${path}`, import.meta.url));
const PROGRAMS = { hello: { run: at('current/hello'), repos: ['web'] }, other: { run: at('tools/other-tool'), repos: ['web'] } };
const LINE = `hello (${at('current')}, read only); other (${at('tools')}, read only)`;
const withPrograms = (programs) => ({ model: M, repos: ['web', 'site'], programs });

test('the question of a go with a writer holds the programs of its box, just under who writes, and no other question does', async (t) => {
  const made = setUp(t, { writer: false, opencode: withPrograms(PROGRAMS) });
  noRun(made);
  const lines = question(await asked(made, '--writer', M)).split('\n');
  assert.deepEqual(lines.slice(1, 3), [`Writes the work: OpenCode, with ${M}. ${PROSE}`, `Programs in the box: ${LINE}`]);
  assert.match(lines[3], /^Estimate: /);
  assert.doesNotMatch(question(await asked(made)), /Programs in the box/);
  // A program of another repository, missing from this machine: the question is the one without any.
  made.set(withPrograms({ away: { run: '/nowhere/away', repos: ['site'] } }));
  const elsewhere = question(await asked(made, '--writer', M));
  made.set(withPrograms(undefined));
  assert.equal(question(await asked(made, '--writer', M)), elsewhere);
  assert.doesNotMatch(elsewhere, /Programs in the box/);
  // One try for the one question of a go that had programs.
  assert.deepEqual(made.tries().map(({ words }) => words.slice(4)), [[PROGRAMS.hello.run, PROGRAMS.other.run]]);
});

test('an announced go with a writer asks for the programs of its box in the text that the human reads', async (t) => {
  const made = setUp(t, { writer: false, opencode: withPrograms(PROGRAMS) });
  noRun(made);
  const done = await asked(made, '--writer', M, '--announce');
  assert.equal(done.code, 0, done.stderr);
  assert.ok(done.stdout.includes(`\nWrites the work: OpenCode, with ${M}. ${PROSE}\nPrograms in the box: ${LINE}\n`), done.stdout);
  assert.ok(done.stdout.includes(`which holds "G1", "hello", "OpenCode", "${M}", ${JSON.stringify(LINE)}: `), done.stdout);
});

test('a program that is wrong or missing is refused before the go is asked, and before OpenCode is', async (t) => {
  const made = setUp(t, { writer: false });
  noRun(made);
  for (const [entry, code] of [[{ run: '/nowhere/x', repos: ['web'] }, 'no-program'], [{ run: 'x', repos: ['web'] }, 'bad-config']]) {
    made.set(withPrograms({ tool: entry }));
    no(await asked(made, '--writer', M), code, /programs\.tool/);
    no(await asked(made, '--writer', M, '--announce'), code, /programs\.tool/);
  }
  assert.deepEqual([gates(made), made.calls(), made.tries()], [[], [], []]);
});

test('a go with a writer is not asked for programs with which the box does not start', async (t) => {
  const made = withFalse(t, { files: { 'p.md': PLAN }, bwrap: { picky: 'bwrap: no' }, opencode: withPrograms(PROGRAMS) });
  const done = await made.jorch(['gate', 'ask', 'go', 'p.md', '--writer', M], { env: { ...made.env, ...ORCHESTRATOR } });
  no(done, 'bad-config', /the box does not start with hello \(.*: bwrap: no$/m);
  assert.equal(made.first('models').length, 0);
});

test('jorch task write has the programs of the setting of each call, in its box and in the preface', async (t) => {
  const made = setUp(t, { opencode: withPrograms(PROGRAMS) });
  ok(await made.write('$ hello > said; other-tool >> said'));
  assert.deepEqual(made.tries().map(({ words }) => words.slice(4)), [[PROGRAMS.hello.run, PROGRAMS.other.run]]);
  assert.equal(made.git('show', 'HEAD:said'), 'hello from the program\nanother program');
  assert.ok(made.calls()[0].prompt.includes('not a parameter of the tool. Beside the system and Node, your shell also has: hello, other-tool. What you \
change in the copy'), made.calls()[0].prompt);
  const { options } = made.second()[0];
  assert.deepEqual(options.filter(([, from]) => from?.startsWith(at(''))), [at('current'), at('tools')].map((path) => ['--ro-bind', path, path]));
  made.set(withPrograms({ other: PROGRAMS.other }));
  ok(await made.write('$ other-tool > again'));
  assert.equal(made.tries().length, 2);
  assert.equal(made.calls()[1].prompt, `This follows what you were asked before, on a fresh copy at the head of the run: what is not in it was \
not kept. Beside the system and Node, your shell also has: other-tool.\n\n$ other-tool > again`);
  assert.deepEqual(made.second()[1].options.filter(([, from]) => from?.startsWith(at(''))), [['--ro-bind', at('tools'), at('tools')]]);
  // Refused before anything is sent, and the task is as it was.
  const before = made.task();
  made.set(withPrograms({ gone: { run: '/nowhere/x', repos: ['web'] } }));
  no(await made.write('more'), 'no-program', /programs\.gone/);
  assert.deepEqual(made.task(), before);
  assert.equal(made.calls().length, 2);
});

test('jorch task write tries the box outside the registry, and passes on the list that it has tried', async (t) => {
  const made = withPrograms(PROGRAMS);
  const run = setUp(t, { opencode: made });
  const config = join(run.state, 'config.json');
  // The setting changes while the box is tried: what was tried is what the call has.
  const changed = JSON.stringify({ opencode: withPrograms({ other: PROGRAMS.other }) });
  run.bwrap({ registry: join(run.state, 'registry.db'), rewrite: [config, changed] });
  ok(await run.write('$ hello'));
  assert.deepEqual(run.tries().map(({ held }) => held), [false]);
  assert.equal(readFileSync(config, 'utf8'), changed);
  assert.ok(run.calls()[0].prompt.includes('your shell also has: hello, other-tool.'), run.calls()[0].prompt);
  assert.deepEqual(run.second()[0].options.filter(([, from]) => from?.startsWith(at(''))).map(([, from]) => from), [at('current'), at('tools')]);
});

test('jorch task write starts no box for a task that cannot be written, and says why', async (t) => {
  const made = setUp(t, { opencode: withPrograms({ gone: { run: '/nowhere/x', repos: ['web'] } }), state: 'failed' });
  no(await made.write('more'), 'task-not-running');
  made.sql("UPDATE task SET state = 'running'");
  made.set(withPrograms(PROGRAMS));
  made.sql('UPDATE gate SET writer = NULL');
  no(await made.write('more'), 'no-writer');
  assert.deepEqual(made.calls(), []);
  assert.deepEqual(made.tries(), []);
});

test('jorch task write with programs and a setting with no list of repositories is bad-config', async (t) => {
  const made = setUp(t);
  made.set({ model: M, programs: PROGRAMS });
  no(await made.write('more'), 'bad-config', /opencode in .*config\.json must be/);
});

test('without programs, the preface of jorch task write is what it was', async (t) => {
  const made = setUp(t);
  ok(await made.write('say hi'));
  assert.ok(made.calls()[0].prompt.includes('not a parameter of the tool. What you change in the copy'), made.calls()[0].prompt);
  assert.deepEqual(made.tries(), []);
});

test('when OpenCode cannot list its models, no go is asked', async (t) => {
  const made = setUp(t, { writer: false, program: { models: { fail: 'no network' } } });
  no(await asked(made, '--writer', M), 'opencode-failed', /opencode models ended with 1: no network/);
  assert.deepEqual(gates(made), []);
});

test('--writer is for a plan alone, with no tier nor effort, and names a model', async (t) => {
  const made = setUp(t);
  for (const args of [['go', 'p.md', '--writer', M, '--tier', 'deep'], ['go', 'p.md', '--writer', M, '--effort', 'low'],
    ['go', 'p.md', '--writer', 'small'], ['go', '--type', 'talk', '--name', 'READ-CI', '--need', 'x', '--writer', M],
    ['closure', '--writer', M]]) {
    const done = await made.jorch(['gate', 'ask', ...args], ORCHESTRATOR);
    assert.equal(done.code, 2, args.join(' '));
  }
  assert.deepEqual(made.first('models'), []);
});

test('the last go given on the revision counts whole, and jorch status gives its writer', async (t) => {
  const made = setUp(t);
  const level = () => levelOf(made.registry, { id: 1, revision: made.revision }, { role: 'implement' });
  const status = async () => JSON.parse((await made.jorch(['status', '--json'])).stdout).sessions.find(({ address }) => address === 'S1').run;
  assert.equal((await status()).writer, M);
  made.go(BIG);
  assert.equal(level().writer, BIG);
  made.go(null, { tier: 'deep' });
  assert.deepEqual(level(), { role: 'implement', tier: 'deep', effort: null, writer: null });
  assert.equal((await status()).writer, null);
});

// ---- One call ----

const BODY = (made) => made.git('log', '-1', '--format=%B', 'S1');

test('a first call gives the whole prompt, brings one commit, and leaves in the registry what it has used', async (t) => {
  const made = setUp(t);
  const lines = ok(await made.write(['$ echo hi > hi.txt', `used ${USED}`, 'say I have written it']));
  const head = made.head();
  assert.deepEqual(lines, [`written: ${head}`, '1 file', 'OpenCode answers:', '  > [0]', '  > I have written it', 'Next: jorch task check.']);
  assert.equal(made.git('rev-parse', `${head}^`), made.base);
  assert.equal(BODY(made), `Say hello\n\nWritten by ${M} with OpenCode, for S1.`);
  const [call] = made.calls();
  assert.equal(call.model, M);
  assert.equal(call.title, 'jorch web hello try 1');
  assert.match(call.id, /^ses_[0-9a-f]{24}$/);
  assert.match(call.prompt, /^You write the work of one task of the repository web, in a throwaway copy of it\./);
  assert.ok(call.prompt.includes('Read the task and the code around it before you write'));
  assert.ok(call.prompt.includes(`\n\nThe task, as authorized:\n\n${PLAN.trim()}\n\n$ echo hi > hi.txt`), call.prompt);
  assert.doesNotMatch(call.prompt, /judged red/);
  const { minutes, ...event } = made.events()[0];
  assert.ok(minutes >= 0);
  assert.deepEqual(event, { object: head, writer: M, try: 1, call: 'first', conversation: call.id, outcome: 'written', reason: null,
    commit: head, files: 1, read: 107, written: 23, cached: 50, usd: 0.25 });
  assert.equal(made.registry.get("SELECT count(*) AS n FROM event WHERE act = 'task-write'").n, 1);
  assert.deepEqual(made.stored(), { conversation: { id: call.id, model: M, try: 1, begun: true }, last: 'written', commits: 1 });
  assert.equal(made.task().holder, null);
  assert.deepEqual(made.first('session')[0].words.slice(1), ['session', 'export', '--standalone', '--sanitize', call.id]);
});

test('jorch task write has jorch_look and /pictures, which the preface names and nothing of which comes back in the commit', async (t) => {
  const made = setUp(t);
  const lines = ['$ ls -A /pictures; printf "GIF89a;" > /pictures/a.gif', '$ cp /pictures/a.gif kept.gif', 'see /pictures/a.gif'];
  const answer = ok(await made.write(lines));
  assert.match(answer[5], /^ {2}> image image\/gif 7 [0-9a-f]{64}$/, answer.join('\n'));
  assert.equal(made.git('diff', '--name-only', made.base, made.head()), 'kept.gif');
  assert.ok(made.calls()[0].prompt.includes(`Only your shell and your tool jorch_look see the copy. Your tool jorch_look shows you a picture (PNG, JPEG, \
WebP or GIF, 5 MiB at most), by its path. Write in /pictures those that are only to be looked at, since /tmp is emptied at each command. Each \
command starts`), made.calls()[0].prompt);
  // Empty at the next turn, and nothing of the checkout stays.
  assert.equal(ok(await made.write('$ ls -A /pictures | wc -l'))[2], '  > 0');
  assert.deepEqual(readdirSync(join(made.state, 'checkouts')), [], 'its files go with those of the copy');
});

test('a correction goes on in the conversation, with its point alone; what cannot be exported is null', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  no(await made.write(), 'nothing-to-say');
  assert.equal(made.calls().length, 1);
  ok(await made.write('$ echo two > two'));
  made.sql("UPDATE task SET state = 'done'");
  ok(await made.write('$ echo three > three'));
  const [first, second, third] = made.calls();
  assert.deepEqual([second.id, third.id], [first.id, first.id]);
  assert.equal(second.prompt, 'This follows what you were asked before, on a fresh copy at the head of the run: what is not in it was \
not kept.\n\n$ echo two > two');
  assert.equal(made.git('log', '--format=%s', `${made.base}..S1`), 'Say hello: correction 2\nSay hello: correction 1\nSay hello');
  const events = made.events();
  assert.deepEqual(events.map(({ call }) => call), ['first', 'correction', 'correction']);
  assert.deepEqual([events[0].read, events[0].written, events[0].cached, events[0].usd], [null, null, null, null]);
});

test('an export of odd content gives null for what it does not hold', async (t) => {
  const made = setUp(t);
  for (const [used, expected] of [['not json', [null, null, null, null]], ['{"info":null}', [null, null, null, null]],
    ['FAIL {"info":{"cost":1}}', [null, null, null, null]], // an export that says it has failed
    ['{"info":{"tokens":{"input":"9","output":1,"cache":{"read":2}},"cost":0}}', [null, 1, 2, 0]]]) {
    made.sql('UPDATE task SET writer = NULL');
    ok(await made.write(`used ${used}`));
    const { read, written, cached, usd } = made.events().at(-1);
    assert.deepEqual([read, written, cached, usd], expected, used);
  }
});

test('nothing changed says what is next, by what the branch has and the task is at', async (t) => {
  const made = setUp(t);
  const head = made.head();
  assert.deepEqual(ok(await made.write('say I see nothing to do')), [`nothing: ${head}`, 'OpenCode answers:', '  > I see nothing to do',
    'Next: jorch task failed <reason>.']);
  assert.deepEqual(made.events().at(-1), { ...made.events().at(-1), outcome: 'nothing', commit: null, files: 0 });
  assert.equal(ok(await made.write('say why')).at(-1), 'Next: read why: give it to the next reviewer, or ask again, once. Else jorch task failed <reason>.');
  ok(await made.write('$ echo x > x'));
  // The calls that brought nothing are not counted among the corrections.
  assert.equal(made.git('log', '-1', '--format=%s'), 'Say hello');
  assert.equal(ok(await made.write('say no more')).at(-1), 'Next: jorch task check.');
  made.sql("UPDATE task SET state = 'done', results = ?", JSON.stringify({ [made.head()]: { green: true } }));
  assert.equal(ok(await made.write('say fine')).at(-1), 'Next: read why: give it to the next reviewer, or ask again, once. Else no commit is to be checked.');
});

test('a cut brings what was written, says it, and is followed in the same conversation; a second one is for the human', async (t) => {
  const made = setUp(t);
  const lines = ok(await made.write(['$ echo half > half', 'fail 1 quota is gone']));
  const head = made.head();
  assert.equal(lines[0], `cut: ${head}: it ended with 1: working quota is gone`);
  assert.equal(lines[1], 'What it had written is in that commit: 1 file.');
  assert.equal(lines.at(-1), 'Next: jorch task write, once more, in the background.');
  const [event] = made.events();
  assert.deepEqual([event.outcome, event.commit, event.files], ['cut', head, 1]);
  assert.match(event.reason, /quota is gone/);
  assert.equal(made.stored().conversation.begun, true);
  await made.write(); // no file: the cut is enough to say, and the text of the call is sent again
  const [first, second] = made.calls();
  assert.equal(second.id, first.id);
  assert.equal(second.prompt, 'This follows what you were asked before, on a fresh copy at the head of the run: what is not in it was \
not kept.\n\nYour last call was cut: go on with the task.\n\n$ echo half > half\nfail 1 quota is gone');
  assert.equal(made.events().at(-1).call, 'after-cut');
  // Cut with nothing written, a conversation that has begun is still the one that goes on.
  made.sql('UPDATE task SET writer = json_set(writer, ?, 0)', '$.cuts.n');
  ok(await made.write(['$ echo more > more', 'say done']));
  ok(await made.write('fail 1 again'));
  await made.write();
  assert.deepEqual(made.calls().slice(-2).map(({ id }) => id), [first.id, first.id]);
});

test('what a call leaves out is named, written or cut, and a conversation that has only that has begun', async (t) => {
  const made = setUp(t);
  const rules = '$ echo "* text" > .gitattributes';
  const cut = ok(await made.write([rules, 'fail 1 gone']));
  assert.deepEqual(cut.slice(1, 3), [`Nothing was written: ${made.head()} is the head as it was.`, 'left out, not brought back: .gitattributes']);
  assert.equal(made.stored().conversation.begun, true);
  made.sql('UPDATE task SET writer = NULL');
  const written = ok(await made.write([rules, '$ echo one > one']));
  assert.deepEqual(written.slice(1, 3), ['1 file', 'left out, not brought back: .gitattributes']);
});

test('the reason of a cut is given with its secrets hidden, in the answer and in the event', async (t) => {
  const made = setUp(t);
  // Escaped, so that --file holds no secret.
  const lines = ok(await made.write([`noise "token gh\\u0070_${'a'.repeat(36)}\\n"`, 'fail 1 gone']));
  for (const said of [lines[0], made.events()[0].reason]) {
    assert.match(said, /<hidden: looks like /);
    assert.doesNotMatch(said, /ghp_/);
  }
});

test('the second cut of a try, its corrections included, is for the human; a conversation never begun gives the whole prompt again', async (t) => {
  const made = setUp(t);
  const head = made.head();
  const lines = ok(await made.write('fail 1 no such variant'));
  assert.deepEqual(lines.slice(0, 2), [`cut: ${head}: it ended with 1: working no such variant`, `Nothing was written: ${head} is the head as it was.`]);
  assert.equal(made.stored().conversation.begun, false);
  const second = ok(await made.write('fail 1 again'));
  assert.equal(second.at(-1), 'Next: ask the human: Claude finishes, wait for OpenCode, or stop.');
  const [one, two] = made.calls();
  assert.notEqual(two.id, one.id);
  assert.ok(two.prompt.includes('The task, as authorized:'));
  assert.equal(made.events().at(-1).call, 'after-cut');
  // A new try counts its cuts from nothing.
  made.sql("UPDATE task SET failures = 1");
  assert.equal(ok(await made.write('fail 1 third')).at(-1), 'Next: jorch task write, once more, in the background.');
});

test('a killed call counts as a cut: a begun conversation is gone on with', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  made.sql('UPDATE task SET writer = json_set(writer, ?, json(?))', '$.last', 'null');
  ok(await made.write());
  const [first, second] = made.calls();
  assert.equal(second.id, first.id);
  assert.match(second.prompt, /Your last call was cut/);
});

// Kills the `jorch` that has called OpenCode, the first time that it is played: its call never ends.
const killed = (made) => {
  const mark = join(made.root, 'killed');
  return `$ [ -e ${mark} ] || { touch ${mark}; p=$$; while [ $p -gt 1 ]; do p=$(awk '/^PPid/ { print $2 }' /proc/$p/status); \
if tr '\\0' ' ' < /proc/$p/cmdline | grep -q 'cli[.]mjs task write'; then kill -9 $p; break; fi; done; }`;
};
// The state that a killed call leaves, without its process.
const asKilled = (made) => made.sql('UPDATE task SET writer = json_set(writer, ?, json(?))', '$.last', 'null');

test('a killed call is one of the two cuts after which the human is asked, counted once', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  asKilled(made);
  // A call refused before anything is sent puts the former state back: the killed one is not counted twice.
  const before = made.task();
  writeFileSync(join(made.path, 'uncommitted'), 'x\n');
  no(await made.write('more'), 'dirty-worktree');
  assert.deepEqual(made.task(), before);
  rmSync(join(made.path, 'uncommitted'));
  const lines = ok(await made.write('fail 1 quota'));
  assert.equal(lines.at(-1), 'Next: ask the human: Claude finishes, wait for OpenCode, or stop.');
  assert.deepEqual(made.stored().cuts, { try: 1, n: 2 });
  // The cuts of the first try are not those of the second, and a call of the first one that was killed is none of it either.
  made.sql('UPDATE task SET failures = 1');
  asKilled(made);
  assert.equal(ok(await made.write('fail 1 quota')).at(-1), 'Next: jorch task write, once more, in the background.');
  asKilled(made);
  made.sql('UPDATE task SET writer = json_set(writer, ?, json(?))', '$.cuts', '{"try":1,"n":2}');
  ok(await made.write('$ echo two > two'));
  assert.deepEqual(made.stored().cuts, { try: 2, n: 1 });
});

test('two killed calls in a row are two cuts, and the text of the first call is sent until one ends', async (t) => {
  const made = setUp(t);
  const twice = killed(made);
  assert.notEqual((await made.write([twice, 'FINDING-XYZ'])).code, 0);
  assert.deepEqual([made.stored().last, made.stored().conversation.begun, made.stored().cuts], [null, false, undefined]);
  rmSync(join(made.root, 'killed'));
  assert.notEqual((await made.write()).code, 0);
  assert.deepEqual([made.stored().last, made.stored().cuts], [null, { try: 1, n: 1 }]);
  ok(await made.write());
  assert.deepEqual(made.stored().cuts, { try: 1, n: 2 });
  const [first, second, third] = made.calls();
  assert.deepEqual([second.prompt, third.prompt], [first.prompt, first.prompt]);
  assert.ok(third.prompt.endsWith('\nFINDING-XYZ'), third.prompt);
});

test('after a cut, a call without --file sends its text again, a new --file takes its place, and a call that ends drops it', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  assert.equal(made.stored().text, undefined);
  const goOn = 'This follows what you were asked before, on a fresh copy at the head of the run: what is not in it was not kept.\n\n\
Your last call was cut: go on with the task.';
  ok(await made.write(['say OLD', 'fail 1 gone']));
  ok(await made.write());
  assert.equal(made.calls().at(-1).prompt, `${goOn}\n\nsay OLD\nfail 1 gone`);
  // Refused before anything is sent, a new text does not take the place of the one kept.
  writeFileSync(join(made.path, 'uncommitted'), 'x\n');
  no(await made.write('say REFUSED'), 'dirty-worktree');
  rmSync(join(made.path, 'uncommitted'));
  assert.equal(made.stored().text, 'say OLD\nfail 1 gone');
  ok(await made.write(['say NEW', 'fail 1 gone']));
  ok(await made.write());
  assert.equal(made.calls().at(-1).prompt, `${goOn}\n\nsay NEW\nfail 1 gone`);
  // A call that brings nothing ends its text, and so does one that writes.
  ok(await made.write('say fine'));
  assert.equal(made.stored().text, undefined);
  no(await made.write(), 'nothing-to-say');
  ok(await made.write('$ echo two > two'));
  assert.equal(made.stored().text, undefined);
});

test('a text sent again that changes nothing is answered as the one that was given', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  made.sql('UPDATE task SET results = ?', JSON.stringify({ [made.head()]: { green: true } }));
  assert.notEqual((await made.write([killed(made), 'say no finding holds'])).code, 0);
  assert.equal(ok(await made.write()).at(-1), 'Next: read why: give it to the next reviewer, or ask again, once. Else jorch task failed <reason>.');
});

test('a second try begins another conversation, which is given what was red, without its file nor a secret', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  const why = `the criterion ended with 1\nFailed tests:\nsays hello\ntoken ghp_${'a'.repeat(36)}\nWhole output: /s/out/check-1.log`;
  made.sql('UPDATE task SET failures = 1, results = ?', JSON.stringify({ old: { green: false, why: 'an older red' },
    new: { green: false, why }, fine: { green: true } }));
  ok(await made.write());
  const [first, second] = made.calls();
  assert.notEqual(second.id, first.id);
  assert.equal(second.title, 'jorch web hello try 2');
  assert.ok(second.prompt.includes('A first try was judged red:\n  > the criterion ended with 1\n  > Failed tests:\n  > says hello'), second.prompt);
  assert.doesNotMatch(second.prompt, /Whole output|ghp_|older red/);
  assert.match(second.prompt, /gitlab|github|<hidden|token/i);
  const { call, try: turn } = made.events().at(-1);
  assert.deepEqual([call, turn], ['first', 2]);
});

test('in a second try the red comes first, then the text, also one kept from the first', async (t) => {
  const made = setUp(t);
  ok(await made.write(['say KEPT', 'fail 1 gone']));
  made.sql('UPDATE task SET failures = 1, results = ?', JSON.stringify({ x: { green: false, why: 'RED' } }));
  ok(await made.write());
  const { prompt } = made.calls()[1];
  assert.ok(prompt.endsWith('\n\nA first try was judged red:\n  > RED\n\nsay KEPT\nfail 1 gone'), prompt);
});

test('another writer in a later go begins another conversation', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  made.go(BIG);
  // A red of the try under way is not "a first try": nothing has failed.
  made.sql('UPDATE task SET results = ?', JSON.stringify({ x: { green: false, why: 'red of this try' } }));
  ok(await made.write('$ echo two > two'));
  const [first, second] = made.calls();
  assert.doesNotMatch(second.prompt, /judged red|red of this try/);
  assert.notEqual(second.id, first.id);
  assert.equal(second.model, BIG);
  assert.ok(second.prompt.includes('The task, as authorized:'));
  // The same model again, in another later go, goes on.
  made.go(BIG);
  ok(await made.write('$ echo three > three'));
  assert.equal(made.calls()[2].id, second.id);
});

// ---- Refusals ----

test('without a go that names a writer, off the list, or out of the states of a commit, nothing leaves', async (t) => {
  const made = setUp(t, { writer: false });
  no(await made.write(), 'no-writer');
  made.go(M);
  made.sql("UPDATE plan SET state = 'no go'");
  no(await made.write(), 'no-writer');
  made.sql("UPDATE plan SET state = 'running'");
  made.go(null);
  no(await made.write(), 'no-writer');
  made.go(M);
  made.set({ model: M, repos: [] });
  no(await made.write(), 'not-listed');
  made.set({ model: M, repos: ['web'] });
  for (const state of ['todo', 'failed']) {
    made.sql('UPDATE task SET state = ?', state);
    no(await made.write(), 'task-not-running', new RegExp(`it is "${state}"`));
  }
  assert.deepEqual([made.calls(), made.events(), made.task().writer], [[], [], null]);
});

test('an instruction that holds the start of a task holds a call too', async (t) => {
  const made = setUp(t);
  made.sql(`INSERT INTO gate (session, type, target, question, options, state) VALUES ('S2', 'instruction', 'x', '', '[]', 'decided')`);
  made.sql(`INSERT INTO instruction (words, scope, blocks, gate, session) VALUES ('stop', 'all', 'all', (SELECT max(id) FROM gate), 'S2')`);
  const done = await made.write();
  assert.equal(done.code, 3);
  assert.match(done.stderr, /^refused: (unacknowledged|instructed): /);
  assert.deepEqual(made.calls(), []);
});

test('a --file that holds a secret, or too much, is refused, and nothing leaves', async (t) => {
  const made = setUp(t);
  no(await made.write(`token ghp_${'a'.repeat(36)}`), 'secret');
  no(await made.write('x'.repeat(130_000)), 'prompt-too-long', /shorten the text of --file/);
  assert.deepEqual([made.calls(), made.task().writer, made.task().holder], [[], null, null]);
});

test('a prompt holds 120000 bytes at most, counted as bytes', async (t) => {
  const made = setUp(t);
  const size = (text) => Buffer.byteLength(text);
  ok(await made.write('é'.repeat(100)));
  const free = 120_000 - (size(made.calls()[0].prompt) - 200);
  const text = `${'é'.repeat(Math.floor(free / 2))}${'x'.repeat(free % 2)}`;
  made.sql('UPDATE task SET writer = NULL');
  ok(await made.write(text));
  assert.equal(size(made.calls()[1].prompt), 120_000);
  made.sql('UPDATE task SET writer = NULL');
  no(await made.write(`${text}x`), 'prompt-too-long', /would hold 120001 bytes, 120000 at most/);
  assert.equal(made.calls().length, 2);
});

test('a refusal before anything is sent leaves the task as it was', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  const before = made.task();
  writeFileSync(join(made.path, 'uncommitted'), 'x\n');
  no(await made.write('more'), 'dirty-worktree');
  assert.deepEqual(made.task(), before);
  assert.equal(made.calls().length, 1);
  assert.deepEqual(made.events().at(-1), { object: made.head(), writer: M, try: 1, call: 'correction', outcome: 'refused', reason: 'dirty-worktree' });
});

test('refused once the commit is made, the call counts as written, and names it', async (t) => {
  const made = setUp(t);
  const done = await made.write(['$ echo one > one', `$ echo dirty > ${join(made.root, 'wt', 'a.txt')}`, `used ${USED}`]);
  no(done, 'dirty-worktree', /the work is in the commit [0-9a-f]{40}/);
  const commit = /the work is in the commit ([0-9a-f]{40})/.exec(done.stderr)[1];
  assert.equal(made.head(), made.base);
  const [event] = made.events();
  assert.deepEqual([event.outcome, event.reason, event.commit, event.files, event.read], ['written', 'dirty-worktree', commit, 1, 107]);
  assert.deepEqual([made.stored().last, made.stored().conversation.begun, made.stored().commits, made.task().holder], ['written', true, 1, null]);
});

test('a worktree that cannot be read once the work is done is told with the commit that holds it', async (t) => {
  const made = setUp(t);
  const index = made.git('-C', made.path, 'rev-parse', '--absolute-git-dir');
  const done = await made.write(['$ echo one > one', `$ echo garbage > ${join(index, 'index')}`]);
  no(done, 'merge-failed', /cannot be read: .*the work is in the commit [0-9a-f]{40}/s);
  assert.equal(made.events()[0].outcome, 'written');
});

test('while a call is at work, a check, another call and the end of the try wait', async (t) => {
  const made = setUp(t);
  const [began, go] = [join(made.root, 'began'), join(made.root, 'go')];
  made.git('-C', made.path, 'commit', '-q', '--allow-empty', '-m', 'not judged');
  const call = made.write(`$ touch ${began}; while [ ! -e ${go} ]; do sleep 0.05; done; echo x > x`);
  await until('the call is at work', () => existsSync(began));
  // Held longer than a preparation and the 2 hours of a call: two hours and a half.
  const held = made.registry.get('SELECT deadline FROM task').deadline - Date.now();
  assert.ok(held > 149 * 60_000 && held <= 150 * 60_000, String(held));
  no(await made.write('more'), 'in-progress');
  no(await made.jorch(['task', 'failed', 'because']), 'in-progress');
  no(await made.jorch(['task', 'check']), 'in-progress');
  no(await made.write(undefined, '--over'), 'in-progress');
  const { last, conversation } = made.stored();
  assert.deepEqual([last, conversation.begun], [null, false]);
  writeFileSync(go, '');
  ok(await call);
});

// ---- Claude finishes, and who writes next ----

test('--over calls nobody, and from then on a fresh agent writes, until a later go', async (t) => {
  const made = setUp(t);
  ok(await made.write('$ echo one > one'));
  const head = made.head();
  assert.deepEqual(ok(await made.write(undefined, '--over')),
    [`Claude finishes: OpenCode is called no more, until a later go. Next: a fresh agent goes on from ${head}.`]);
  no(await made.write('more'), 'no-writer');
  no(await made.write(undefined, '--over'), 'no-writer');
  assert.equal(made.calls().length, 1);
  assert.deepEqual(made.events().at(-1), { object: head, writer: M, try: 1, outcome: 'over' });
  made.go(M);
  ok(await made.write('$ echo two > two'));
});

test('--over and --file do not go together, and no other act takes them', async (t) => {
  const made = setUp(t);
  for (const args of [['write', '--over', '--file', 'x'], ['write', 'now'], ['check', '--over'], ['start', '--file', 'x']]) {
    assert.equal((await made.jorch(['task', ...args])).code, 2, args.join(' '));
  }
});

const takeover = (made) => told(made.registry, { outgoing: 'S1', incoming: 'S1', note: 'n', at: Date.now(), lapsed: '[]' });
const start = async (made) => (made.sql("UPDATE task SET state = 'todo'"), ok(await made.jorch(['task', 'start'])).join('\n'));

test('task start and a takeover say who writes next, also once Claude finishes', async (t) => {
  const made = setUp(t, { writer: false });
  made.go(null);
  assert.equal(await start(made), 'The task is running. Next: a fresh agent does it and commits, then jorch task check.');
  assert.match(takeover(made), /^who writes next: a fresh agent$/m);
  made.go(M);
  assert.equal(await start(made), `The task is running. Next: jorch task write, in the background: OpenCode does it, with ${M}. Then jorch task check.`);
  assert.match(takeover(made), new RegExp(`^who writes next: OpenCode, with ${M}: jorch task write$`, 'm'));
  no(await made.jorch(['task', 'start']), 'task-started', /jorch task write, then jorch task check/);
  ok(await made.write(undefined, '--over'));
  const over = await start(made);
  assert.equal(over, 'The task is running. Next: a fresh agent does it and commits, then jorch task check. A fresh agent writes from now on: not jorch task write.');
  assert.match(takeover(made), /^who writes next: a fresh agent$/m);
});

test('task check says who writes next, green, red, and on a commit that is judged', async (t) => {
  const project = { prepare: ['true'], test: { command: ['node', '--test', '--test-reporter=junit'], match: ['test/*.test.mjs'] }, notCode: ['docs/**', 'hello'] };
  const plan = planText('hello', { scope: ['**'], criterion: ['grep', '-q', 'good', 'hello'] });
  const made = setUp(t, { files: { 'p.md': plan }, project });
  const commit = (text) => {
    writeFileSync(join(made.path, 'hello'), text);
    made.git('-C', made.path, 'add', 'hello');
    made.git('-C', made.path, 'commit', '-q', '-m', text);
  };
  const next = async () => ok(await made.jorch(['task', 'check'])).at(-1);
  const both = async (claude, openCode) => {
    assert.equal(await next(), openCode);
    made.go(null);
    assert.equal(await next(), `${claude} A fresh agent writes from now on: not jorch task write.`);
    made.go(M);
  };
  commit('bad');
  assert.equal(await next(), 'First failure. Next: jorch task start, then jorch task write: a last try by OpenCode.');
  await start(made).catch(() => {});
  made.sql("UPDATE task SET state = 'running'");
  await both('Already counted. Next: commit a change and check it, or jorch task failed <reason>.',
    'Already counted. Next: jorch task write, then jorch task check, or jorch task failed <reason>.');
  commit('good');
  assert.equal(await next(), 'The task is done. Next: a fresh review of this commit, then jorch integrate. Findings go to jorch task write --file <findings>.');
  writeFileSync(join(made.path, 'untested.js'), 'x\n');
  made.git('-C', made.path, 'add', 'untested.js');
  made.git('-C', made.path, 'commit', '-q', '-m', 'code without a test');
  await both('The task is done. Next: correct what jorch integrate would refuse, commit, then check it again.',
    'The task is done. Next: correct what jorch integrate would refuse, by jorch task write --file <text>, or by a fresh agent \
for a merge of the trunk or a rewrite, then check it again.');
  const done = made.head();
  commit('bad again');
  await both(`The task stays done on ${done}. Next: commit a fix and check it.`,
    `The task stays done on ${done}. Next: jorch task write --file <what is red>, then check what it brings.`);
});

test('a lapsed brief go is asked again with its writer', (t) => {
  const made = setUp(t);
  made.commit({ 'docs/briefs/b.md': planText('b') });
  const revision = made.git('rev-parse', 'dev:docs/briefs/b.md');
  made.sql("INSERT INTO plan (repo, name, path, revision) VALUES (?, 'b', 'docs/briefs/b.md', ?)", made.repo, revision);
  made.sql(`INSERT INTO gate (session, type, repo, target, subject, plan, revision, question, options, state, writer)
    VALUES ('S1', 'go', ?, 'b', ?, 2, ?, '', '[]', 'lapsed', ?)`, made.repo, `${revision} implement`, revision, M);
  const id = made.registry.get('SELECT max(id) AS id FROM gate').id;
  const text = told(made.registry, { outgoing: 'S1', incoming: 'S1', note: 'n', at: Date.now(), lapsed: JSON.stringify([id]) });
  assert.ok(text.includes(`jorch gate ask go docs/briefs/b.md --writer '${M}'`), text);
});

// ---- Judged afterwards ----

test('the line of a closed run says who wrote, in how many calls, how long and with how many tokens', async (t) => {
  const made = setUp(t);
  const line = async () => ok(await made.jorch(['cost'], { JORCH_SESSION: '' })).find((one) => one.startsWith('S1 '));
  ok(await made.write(['$ echo one > one', `used ${USED}`]));
  const bigger = JSON.stringify({ info: { tokens: { input: 2000, output: 100, cache: { read: 500 } }, cost: 0 } });
  ok(await made.write(['$ echo two > two', `used ${bigger}`])); // the totals of the conversation grow: the last ones count
  made.sql('UPDATE task SET failures = 1');
  ok(await made.write(['$ echo three > three', `used ${USED}`]));
  made.go(BIG);
  made.sql("UPDATE task SET writer = json_set(writer, '$.conversation.try', 0)");
  ok(await made.write('say no export'));
  made.sql("UPDATE event SET detail = json_set(detail, '$.minutes', 1.25) WHERE act = 'task-written'");
  made.sql("UPDATE session SET state = 'closed', cost = '{}' WHERE address = 'S1'");
  made.sql("INSERT INTO transcript VALUES ('S1', 'h', '/nowhere')");
  assert.ok((await line()).endsWith(`; written by OpenCode with ${M} and ${BIG}: 4 calls, 5 min, at least 2k tokens read, 123 written, 550 from the cache, 0.25 $`), await line());
  const [found] = JSON.parse(ok(await made.jorch(['cost', '--json'], { JORCH_SESSION: '' }))[0]);
  assert.deepEqual(found.writer, { models: [M, BIG], calls: 4, minutes: 5, read: 2107, written: 123, cached: 550, usd: 0.25, whole: false, over: false });
});

const closedLine = async (made) => {
  made.sql("INSERT INTO transcript VALUES ('S1', 'h', '/nowhere')");
  made.sql("UPDATE session SET state = 'closed', cost = '{}' WHERE address = 'S1'");
  return ok(await made.jorch(['cost'], { JORCH_SESSION: '' })).find((one) => one.startsWith('S1 '));
};

test('a run that Claude has finished says so', async (t) => {
  const made = setUp(t);
  ok(await made.write('fail 1 gone'));
  ok(await made.write(undefined, '--over'));
  assert.match(await closedLine(made), /written by OpenCode with acme\/small#low: 1 call, [\d.]+ min, tokens unknown, then by Claude$/);
});

test('a run that OpenCode never wrote says nothing of it, even when a call was refused', async (t) => {
  const made = setUp(t);
  writeFileSync(join(made.path, 'uncommitted'), 'x\n');
  no(await made.write(), 'dirty-worktree');
  assert.doesNotMatch(await closedLine(made), /OpenCode/);
});
