// A brief handed to OpenCode, with a false `opencode`, a false `bwrap` and a false `gitleaks` in PATH: no model, no network, and no true box. What only the true
// ones show is in test/host/opencode.test.mjs. The tabs are on a true tmux, on the server of the registry of each test, with a false
// `systemd-run`: without tmux, these are skipped.
import { CLI, PROJECT, run, seed } from './helpers/repo.mjs';
import { ask } from './helpers/ask.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs, {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv } from '../src/config.mjs';
import { decide } from '../src/decide.mjs';
import { delegate, harmless, locked } from '../src/delegate.mjs';
import { answer as receive } from '../src/gates-answer.mjs';
import { answerOf, isModel, tooFree, withOpencode } from '../src/harness/opencode.mjs';
import { identity } from '../src/hold.mjs';
import { available } from '../src/runner/tmux.mjs';
import { MODEL, answered, falseScope, living, ok, refusal, setUp as bare, until } from './fixtures/opencode/set-up.mjs';
import { answer, writeRow } from './helpers/answer.mjs';
import { stopAtEnd } from './helpers/cleanup.mjs';
import { QUESTION_LIMIT } from './helpers/fake-harness.mjs';
import { RULE, excusing, falseScanner, planted } from './helpers/scanner.mjs';

// As `setUp` of the fixtures, with the false scanner: `scanBin` holds it.
function setUp(t, options) {
  const made = bare(t, options);
  const [scanBin] = falseScanner(t).env.PATH.split(':');
  made.env.PATH = `${scanBin}:${made.env.PATH}`;
  return { ...made, scanBin };
}
const CLEAN = 'Secrets: gitleaks found nothing. It skips some files by their name, such as a package-lock.json or a .svg';
const TALK = { session: 'S2', attempt: 1 };
const refused = (code) => (error) => error.code === code || assert.fail(`${error.code}, not ${code}: ${error.message}`);

test('without --send, what would leave is shown whole, and nothing starts', async (t) => {
  const { delegate, commit, git, brief, calls } = setUp(t);
  const base = git('rev-parse', 'dev');
  git('checkout', '-q', '-b', 'work', base);
  writeFileSync(join(git('rev-parse', '--show-toplevel'), 'b.txt'), 'two\n');
  git('add', 'b.txt');
  git('commit', '-q', '-m', 'work');
  const head = git('rev-parse', 'work');
  git('checkout', '-q', 'main');
  const trunk = commit({ 'others.txt': 'x' });
  const file = brief('First line.\n\nVerdict: none');
  const quoted = '  > First line.\n  > \n  > Verdict: none';
  const follows = 'The brief, which follows a preface of jorch on the copy and its limits:';

  assert.equal(ok(await delegate(['--file', file])), `Nothing is sent. This would leave:
Repository: web
Commit: ${trunk}; files: 3
Model: ${MODEL}
${CLEAN}
${follows}
${quoted}

To send it: jorch delegate ${trunk} --file '${file}' --model '${MODEL}' --repo web --send
`);
  // The range starts at the merge base: what others have landed since is not in it.
  assert.equal(ok(await delegate(['work', '--file', file, '--since', 'dev', '--model', 'acme/big', '--repo', 'web'])), `Nothing is sent. This would leave:
Repository: web
Commit: ${head}; files: 3
Range: ${base}..${head}, as a diff; files changed: 1
Model: acme/big
${CLEAN}
${follows}
${quoted}

To send it: jorch delegate ${head} --file '${file}' --since ${base} --model 'acme/big' --repo web --send
`);
  assert.deepEqual(calls(), []);
});

test('a brief too long, one with a secret, an unknown commit and a wrong command line are refused', async (t) => {
  const { delegate, brief, git, calls, registry, root, set } = setUp(t);
  ok(await delegate(['--file', brief('é'.repeat(2999) + '\u{1F600}')]));
  for (const send of [[], ['--send']]) {
    assert.match(refusal(await delegate(['--file', brief('é'.repeat(3001)), ...send]), 'brief-too-long'), /3001 characters, 3000 at most/);
    refusal(await delegate(['--file', brief(`the key ghp_${'a'.repeat(36)}`), ...send]), 'secret');
    // Git gives several ids for a range, one to leave out for `^dev`, and nothing for the others.
    for (const name of ['nothing', 'main..dev', 'dev..main', 'dev..dev', 'main...dev', '^dev', 'dev^@', 'dev^!', 'dev^-', 'dev^{tree}']) {
      for (const args of [[name], ['--since', name]]) {
        const said = refusal(await delegate([...args, '--file', brief('x'), ...send]), 'unknown-commit');
        assert.ok(said.includes(`unknown-commit: ${name} is no commit of web\n`), said);
      }
    }
  }
  // What stands for one commit is taken, in a repository of SHA-256 too, whose ids are longer.
  const wide = join(root, 'wide');
  git('init', '-q', '-b', 'dev', '--object-format=sha256', wide);
  seed(registry, (tx) => tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'wide')", wide));
  set({ model: MODEL, repos: ['web', 'wide'] });
  const within = (...args) => git('-C', wide, '-c', 'user.name=test', '-c', 'user.email=test', ...args);
  for (const text of ['one', 'two']) within('commit', '-q', '--allow-empty', '-m', text);
  for (const [repo, at, length] of [['web', git, 40], ['wide', within, 64]]) {
    at('checkout', '-q', '--detach', 'dev');
    at('tag', 'light', 'dev~1');
    at('tag', '-a', '-m', 'x', 'annotated', 'dev~1');
    at('branch', 'before', 'dev~1');
    const [tip, id] = ['dev', 'dev~1'].map((name) => at('rev-parse', name));
    assert.equal(id.length, length);
    for (const name of ['before', 'light', 'annotated', 'HEAD~1', id.slice(0, 10), id]) {
      const args = ['--file', brief('x'), '--repo', repo];
      assert.ok(ok(await delegate([name, ...args])).includes(`\nCommit: ${id}; files: `), `${name} of ${repo}`);
      assert.ok(ok(await delegate([...args, '--since', name])).includes(`\nRange: ${id}..${tip}, as a diff; `), `${name} of ${repo}, in --since`);
    }
    refusal(await delegate(['before..dev', '--file', brief('x'), '--repo', repo]), 'unknown-commit');
  }
  git('checkout', '-q', '--orphan', 'alone');
  git('commit', '-q', '--allow-empty', '-m', 'alone');
  git('checkout', '-q', '-f', 'main');
  refusal(await delegate(['--file', brief('x'), '--since', 'alone']), 'no-merge-base');
  const file = brief('x');
  for (const args of [[], ['dev', 'dev', '--file', file], ['--file', file, '--since', ''], ['--file', file, '--model', 'small'], ['--file', '']]) {
    const { code, stderr } = await delegate(args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^usage: jorch delegate /);
  }
  for (const wrong of ['', 'a', 'a/', '/b', '-a/b', 'a/b c', 'a/b#', undefined]) assert.equal(isModel(wrong), false, wrong);
  for (const right of ['a/b', 'a.b-c/d/e:f', 'a/b#high']) assert.ok(isModel(right), right);
  assert.deepEqual(calls(), []);
});

test('only a repository that the human has listed leaves, and a wrong setting is refused', async (t) => {
  const { delegate, set, file, calls } = setUp(t, { opencode: undefined });
  for (const send of [[], ['--send']]) {
    set(undefined);
    refusal(await delegate(['--file', file, ...send]), 'not-listed');
    for (const repos of [[], ['other', 'web2']]) {
      set({ model: MODEL, repos });
      refusal(await delegate(['--file', file, ...send]), 'not-listed');
    }
  }
  const whole = { model: MODEL, repos: ['web'] };
  const wrongs = [null, 1, 'web', ['web'], [whole], {}, ...[undefined, null, 1, 'small', [MODEL], { name: MODEL }].map((model) => ({ ...whole, model })),
    ...[undefined, null, 1, 'web', { web: true }, ['web', 1], ['web', null], ['web', ['web']], ['web', {}]].map((repos) => ({ ...whole, repos }))];
  for (const wrong of wrongs) {
    set(wrong);
    for (const more of [[], ['--send'], ['--model', MODEL]]) refusal(await delegate(['--file', file, ...more]), 'bad-config');
  }
  assert.deepEqual(calls(), []);
  set({ model: MODEL, repos: ['other', 'web'] });
  ok(await delegate(['--file', file]));
});

// ---- The yes of the human, in a session ----

// What the session S2 does: `show` writes the question, `question` reads it, `choose` asks and answers it, `send` tries to send in this process:
// it is refused before anything starts, or else finds no `bwrap` in PATH, which has git alone.
function talk(t, options) {
  const made = setUp(t, options);
  const { registry, out, file, state } = made;
  const { PATH, JORCH_OUT } = process.env;
  const scanning = `${made.scanBin}:${PATH}`;
  const none = join(made.root, 'git-alone');
  mkdirSync(none);
  // What the scan needs too, so that the line of the question is the same when it is sent.
  for (const name of ['git', 'sed']) symlinkSync(PATH.split(':').map((folder) => join(folder, name)).find(existsSync), join(none, name));
  symlinkSync(join(made.scanBin, 'gitleaks'), join(none, 'gitleaks'));
  Object.assign(process.env, { JORCH_OUT: out, PATH: scanning });
  t.after(() => {
    process.env.PATH = PATH;
    if (JORCH_OUT === undefined) delete process.env.JORCH_OUT;
    else process.env.JORCH_OUT = JORCH_OUT;
  });
  const show = async (asked = {}) => {
    const text = await delegate(registry, TALK, { file, ...asked });
    const [, path] = /^Ask the human: jorch gate ask arbitration --file '(.*)'$/m.exec(text);
    return path;
  };
  const reply = ({ questions }, rank) => ({
    tool_input: { questions }, tool_response: { questions, answers: { [questions[0].question]: questions[0].options[rank].label }, annotations: {} },
  });
  const choose = (path, rank, { again, source } = {}) =>
    answer(registry, TALK, reply(ask(registry, TALK, 'arbitration', path, { again }), rank), source);
  const send = async (asked = {}) => {
    process.env.PATH = none;
    try {
      return await delegate(registry, TALK, { file, ...asked, send: true }).then(() => 'sent', ({ code }) => code);
    } finally {
      process.env.PATH = scanning;
    }
  };
  const change = (path, edit) => {
    const choice = JSON.parse(readFileSync(path, 'utf8'));
    edit(choice);
    writeFileSync(path, JSON.stringify(choice));
  };
  return { ...made, state, show, reply, choose, send, change, none };
}
const YES = 'no-opencode'; // past the yes: `bwrap` is then looked for

test('a session is given the question, sends after a yes to it, and may send the same thing again', async (t) => {
  const { delegate, registry, out, file, choose, git, calls } = talk(t);
  const env = { JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', JORCH_OUT: out };
  const shown = ok(await delegate(['--file', file], env));
  const [path] = readdirSync(out).map((name) => join(out, name));
  assert.match(path, /\/delegate-[0-9a-f]{12}\.json$/);
  const command = `jorch delegate ${git('rev-parse', 'dev')} --file '${file}' --model '${MODEL}' --repo web --send`;
  assert.ok(shown.endsWith(`\nAsk the human: jorch gate ask arbitration --file '${path}'\nOnce they have chosen to send it: ${command}\n`), shown);
  const choice = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual([choice.about, choice.options.map(({ label }) => label)], ['S2', ['Send it', 'Do not send it']]);
  const leaves = shown.slice('Nothing is sent. This would leave:\n'.length, shown.indexOf('\n\nAsk the human'));
  assert.equal(choice.question, `Send this to OpenCode?\n${leaves}`, 'the human reads what is shown');

  assert.match(refusal(await delegate(['--file', file, '--send'], env), 'no-yes'), /jorch delegate [0-9a-f]{40} /);
  choose(path, 0);
  assert.deepEqual(calls(), [], 'nothing has started before the yes');
  const events = registry.get('SELECT count(*) AS n FROM event').n;
  for (let time = 0; time < 2; time++) assert.match(ok(await delegate(['--file', file, '--send'], env)), /^Answer of /);
  assert.equal(registry.get('SELECT count(*) AS n FROM event').n, events, 'the gate is the only trace');
  refusal(await delegate(['--file', file], { ...env, JORCH_OUT: undefined }), 'no-folder');
  refusal(await delegate(['--file', file], { ...env, JORCH_OUT: join(out, 'gone') }), 'no-folder');
});

test('only the latest gate counts: open, not judged, a no, or a no after a yes, it lets nothing leave', async (t) => {
  const { registry, show, reply, choose, send } = talk(t);
  const path = await show();
  assert.equal(await send(), 'no-yes', 'never asked');
  const question = ask(registry, TALK, 'arbitration', path);
  assert.equal(await send(), 'no-yes', 'open');
  const payload = { ...reply(question, 0), tool_use_id: 'toolu_a' };
  receive(registry, TALK, payload);
  assert.equal(await send(), 'no-yes', 'not judged');
  writeRow(registry, 'S2', payload);
  (await import('../src/pending.mjs')).prove(registry);
  assert.equal(await send(), YES);
  choose(path, 1, { again: 'they have second thoughts' });
  assert.equal(await send(), 'no-yes', 'a no after a yes');
  choose(path, 0, { again: 'and third ones' });
  assert.equal(await send(), YES);
  ask(registry, TALK, 'arbitration', path, { again: 'once more' });
  assert.equal(await send(), 'no-yes', 'a new question is open');
});

test('a yes is for one commit, range, model, brief, repository and session', async (t) => {
  const { show, choose, send, git, commit, brief, registry, set, root } = talk(t);
  const first = git('rev-parse', 'dev');
  choose(await show(), 0);
  assert.equal(await send(), YES);
  assert.equal(await send({ commit: first, model: MODEL, repo: 'web' }), YES, 'the same thing in other words');
  commit({ 'b.txt': 'two\n' });
  assert.equal(await send(), 'no-yes', 'the trunk has moved');
  assert.equal(await send({ commit: first }), YES);
  const others = [{ commit: first }, {}, { commit: first, since: first }, { commit: first, model: 'acme/big' }];
  assert.equal(new Set(await Promise.all(others.map(show))).size, 4, 'each has a subject of its own');
  choose(await show(), 1);
  assert.equal(await send({ commit: first }), YES, 'a no to something else');
  assert.equal(await send({ commit: first, since: first }), 'no-yes', 'a range');
  assert.equal(await send({ commit: first, model: 'acme/big' }), 'no-yes', 'another model');
  set({ model: 'acme/big', repos: ['web'] });
  assert.equal(await send({ commit: first }), 'no-yes', 'another model by default');
  set({ model: MODEL, repos: ['web', 'site'] });
  assert.equal(await send({ commit: first }), YES);
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'site')", join(root, 'copy'));
    tx.run("INSERT INTO session (address, name, repo, type, state, attempt) SELECT 'S3', 'Y', repo, 'talk', 'active', 1 FROM session");
  });
  git('clone', '-q', '--branch', 'dev', '.', join(root, 'copy'));
  assert.equal(await send({ commit: first, repo: 'site' }), 'no-yes', 'another repository with the same commit');
  await assert.rejects(delegate(registry, { session: 'S3', attempt: 1 }, { file: join(root, 'brief.md'), commit: first, send: true }), refused('no-yes'));
  brief('Read b.txt.');
  assert.equal(await send({ commit: first }), 'no-yes', 'another brief');
  brief('Read a.txt.\nsay done');
  assert.equal(await send({ commit: first }), YES);
});

test('a choice that the session has worded, put in another order or made about something else is no yes', async (t) => {
  const { show, choose, send, change, registry, repo } = talk(t, { files: { 'p.md': 'x' } });
  seed(registry, (tx) => void tx.run("INSERT INTO plan (repo, name, path) VALUES (?, 'hello', 'p.md')", repo));
  const again = 'another try';
  const cases = {
    'another question': (choice) => { choice.question = 'Shall we go on?'; },
    'one more line in the question': (choice) => { choice.question += '\nIt is a small thing.'; },
    'another description': (choice) => { choice.options[0].description = 'It is a small thing.'; },
    'another description of the no': (choice) => { choice.options[1].description = 'It is a pity.'; },
    'another label of the no': (choice) => { choice.options[1].label = 'Later'; },
    'one more option': (choice) => choice.options.push({ label: 'Later', description: 'Later.' }),
  };
  for (const [name, edit] of Object.entries(cases)) {
    const path = await show();
    change(path, edit);
    choose(path, 0, { again });
    assert.equal(await send(), 'no-yes', name);
  }
  const elsewhere = await show();
  change(elsewhere, (choice) => { choice.about = 'hello'; });
  choose(elsewhere, 0);
  assert.equal(await send(), 'no-yes', 'about a plan');
  // `Do not send it` comes first and gets the mark; its rank is the one of a yes.
  const path = await show();
  change(path, (choice) => choice.options.reverse());
  choose(path, 0, { again });
  assert.equal(await send(), 'no-yes', 'the no with the mark');
  choose(path, 1, { again });
  assert.equal(await send(), 'no-yes', 'another order');
  choose(await show(), 0, { again });
  assert.equal(await send(), YES, 'and the true question');
});

test('words recorded by jorch decide are no yes, and what the question adds of them is made again the same way', async (t) => {
  const { registry, show, choose, send, state } = talk(t);
  const path = await show();
  const { subject } = JSON.parse(readFileSync(path, 'utf8'));
  const talked = join(state, 'talked.jsonl');
  const write = (text) => writeFileSync(talked, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' },
    message: { content: text } })}\n`);
  seed(registry, (tx) => void tx.run("INSERT INTO transcript VALUES ('S2', 'talked', ?)", talked));
  const words = 'Send it (Recommended)';
  write(words);
  await decide(registry, TALK, { about: 'S2', subject, words });
  assert.equal(await send(), 'no-yes', 'words alone');
  choose(path, 0);
  const [{ question }] = registry.all("SELECT question FROM gate WHERE source = 'question'");
  assert.ok(question.includes('Recorded from what you have written, to confirm or correct:'), question);
  assert.equal(await send(), YES, 'the question shows them, and is made again with them');
  write('Send it, but tomorrow');
  await decide(registry, TALK, { about: 'S2', subject, words: 'but tomorrow' });
  assert.equal(await send(), 'no-yes', 'words since');
});

test('a yes given in another session, or not to a question, lets nothing leave', async (t) => {
  const { registry, show, reply, choose, send } = talk(t);
  seed(registry, (tx) => {
    tx.run("INSERT INTO session (address, name, repo, type, state, attempt) SELECT 'S3', 'Y', repo, 'talk', 'active', 1 FROM session");
  });
  const other = { session: 'S3', attempt: 1 };
  answer(registry, other, reply(ask(registry, other, 'arbitration', await show()), 0));
  assert.equal(registry.get('SELECT state FROM gate').state, 'decided');
  assert.equal(await send(), 'no-yes', 'the very question, about S2, answered in S3');
  choose(await show(), 0, { again: 'here' });
  assert.equal(await send(), YES);
  seed(registry, (tx) => void tx.run("UPDATE gate SET source = 'free' WHERE session = 'S2'"));
  assert.equal(await send(), 'no-yes', 'the same row, not from a question');
});

test('a yes that nothing proves lets nothing leave', async (t) => {
  const { registry, show, choose, send } = talk(t);
  choose(await show(), 0, { source: null });
  assert.equal(registry.get('SELECT state FROM gate').state, 'decided');
  assert.equal(registry.get("SELECT object FROM notice WHERE kind = 'gate-unproven'").object, 'G1');
  assert.equal(await send(), 'no-yes');
});

test('the human sends at once from a terminal, and a session that jorch did not start does not', async (t) => {
  const { delegate, file, calls, git, assertClean } = setUp(t);
  refusal(await delegate(['--file', file, '--send'], { CLAUDE_CODE_SESSION_ID: 'of-nobody' }), 'no-session');
  assert.deepEqual(calls(), []);
  ok(await delegate(['--file', file], { CLAUDE_CODE_SESSION_ID: 'of-nobody' }));
  const said = ok(await delegate(['--file', file, '--send']));
  assert.equal(said.split('\n')[0], `Answer of ${MODEL} on web at ${git('rev-parse', 'dev')}:`);
  assertClean();
});

// ---- The boxes ----

const NODE = dirname(dirname(process.execPath));
const NODE_MOUNT = NODE.startsWith('/usr') ? [] : [['--ro-bind', NODE, NODE]];
const same = (option, path) => [option, path, path];
// Both start so: nothing of the machine but the system, no name, no process, no network.
const BOTH = [['--unshare-all'], ['--die-with-parent'], ['--new-session'], ['--clearenv'], same('--ro-bind', '/usr'), same('--ro-bind', '/etc/passwd'),
  ['--symlink', 'usr/bin', '/bin'], ['--symlink', 'usr/lib', '/lib'], ['--symlink', 'usr/lib64', '/lib64'], ['--proc', '/proc'], ['--dev', '/dev'],
  ['--tmpfs', '/tmp']];

test('OpenCode has its program, its data folder and an empty folder, the network, and no shell but the one of jorch', async (t) => {
  const { delegate, brief, home, bin, first, calls, assertClean } = setUp(t);
  assert.equal(answered(await delegate(['--file', brief('folder'), '--send'], { SECRET: 'x', LC_ALL: 'C' })), 'folder: 0 entries');
  assert.deepEqual(calls().map(({ words }) => words[1]), ['--version', 'debug', 'run'], 'its rights are asked before anything is sent');
  const [{ options, words, env }] = first('run');
  const [, folder] = options.find(([, , to]) => to === '/run/jorch');
  const [program, data] = [join(bin, 'opencode'), join(home, '.local/share/opencode')];
  const vars = Object.fromEntries(options.filter(([option]) => option === '--setenv').map(([, name, value]) => [name, value]));
  const { OPENCODE_CONFIG_CONTENT: settings, ...others } = vars;
  const mounts = options.filter(([option]) => option !== '--setenv');
  const shells = new Set(['bash', 'sh', 'dash', 'rbash', 'zsh'].map((name) => `/usr/bin/${name}`).filter(existsSync).map((path) => realpathSync(path)));
  assert.ok(shells.size > 1);
  assert.deepEqual(mounts, [...BOTH, ['--share-net'], ...['/etc/ssl', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf'].map((path) => same('--ro-bind', path)),
    same('--ro-bind-try', '/etc/ca-certificates'), ['--tmpfs', home], ...NODE_MOUNT, same('--ro-bind', program), same('--bind', data),
    ['--tmpfs', '/review'], ['--chdir', '/review'], ['--ro-bind', folder, '/run/jorch'],
    ...[...shells].map((path) => ['--ro-bind', join(folder, 'sh'), path])], 'the covers of the shells come last');
  assert.deepEqual(others, { HOME: home, XDG_DATA_HOME: join(home, '.local/share'), PATH: `${NODE}/bin:/usr/bin:/bin`, LANG: 'C.UTF-8',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_AUTOUPDATE: '1' });
  assert.deepEqual(JSON.parse(settings), { shell: '/run/jorch/sh', permission: { '*': 'deny', bash: 'allow', external_directory: 'allow' }, share: 'disabled' });
  assert.deepEqual(env, [], 'bwrap itself shows its environment to its box');
  assert.deepEqual(words.slice(0, -1), [program, 'run', '--standalone', '--agent', 'build', '--archived', '-m', MODEL, '--title', words.at(-2)]);
  assertClean();
});

test('a command is played in a box of its own, with the copy and Node, and neither the network nor what the first one has', async (t) => {
  const { delegate, brief, second, state, assertClean } = setUp(t);
  const said = answered(await delegate(['--file', brief("$ cat a.txt; echo wrong >&2; exit 7\n$ printf '%s' \"$PWD:$HOME\"; echo new > a.txt\n$ cat a.txt"), '--send'], { SECRET: 'x' }));
  const [, place] = /\[7\]\n(.*):\/tmp\[0\]/.exec(said);
  assert.equal(said, `one\n2>wrong\n[7]\n${place}:/tmp[0]\nnew\n[0]`);
  const [{ options, words, env }, ...others] = second();
  assert.equal(others.length, 2);
  const [, copy] = options.find(([option]) => option === '--bind');
  assert.ok(copy.startsWith(join(state, 'checkouts')) && copy.endsWith('/tree') && place === copy, copy);
  const variables = [['HOME', '/tmp'], ['PATH', `${NODE}/bin:/usr/local/bin:/usr/bin:/bin`], ['LANG', 'C.UTF-8']].map((one) => ['--setenv', ...one]);
  assert.deepEqual(options, [...BOTH, same('--ro-bind-try', '/etc/alternatives'), ...NODE_MOUNT, ['--bind', copy, '/review'], ['--chdir', '/review'], ...variables]);
  assert.deepEqual(env, []);
  assert.deepEqual(words, ['/bin/bash', '-c', 'cat a.txt; echo wrong >&2; exit 7']);
  assertClean();
});

test('what comes by the socket is a list of arguments, or nothing is run, and no word of it is an option of the box', async (t) => {
  const { delegate, brief, second } = setUp(t);
  const wrong = ['no JSON', 'null', '[]', '{}', '{"args":"-c id"}', '{"args":["-c",1]}', '{"args":["-c","id"],"copy":"/"}', '{"args":["-c","id\\u0000"]}'];
  const said = answered(await delegate(['--file', brief(wrong.map((line) => `raw ${line}`).join('\n')), '--send']));
  assert.equal(said, wrong.map(() => 'jorch: this is no list of arguments: nothing was run\n[126]').join('\n'));
  assert.deepEqual(second(), []);
  const args = ['--bind', '/', '/all'];
  answered(await delegate(['--file', brief(`raw ${JSON.stringify({ args })}`), '--send']));
  const [{ options, words }] = second();
  assert.deepEqual(words, ['/bin/bash', ...args]);
  assert.ok(!options.flat().includes('/all'));
});

test('a line without an end, or a command too long for the system, is refused and stops nothing', async (t) => {
  const { delegate, brief, second } = setUp(t);
  const said = answered(await delegate(['--file', brief('long 1048570\nendless 1048580\n$ echo after'), '--send']));
  assert.match(said, /^jorch: spawn E2BIG\n\[126\]\njorch: this is no list of arguments: nothing was run\n\[126\]\nafter\n\[0\]$/);
  assert.equal(second().length, 1);
});

test('a box that is killed is no command that ended well', async (t) => {
  const { delegate, brief } = setUp(t);
  assert.equal(answered(await delegate(['--file', brief('$ echo on; kill -9 $PPID; sleep 5'), '--send'])), 'on\n[126]');
});

test('a long output comes whole and in order', async (t) => {
  const { delegate, brief } = setUp(t);
  const numbers = Array.from({ length: 200_000 }, (_, at) => at + 1).join('\n');
  assert.ok(answered(await delegate(['--file', brief('$ seq 200000'), '--send'])) === `${numbers}\n[0]`);
});

test('when the shell that asked goes, its command and its box are killed', async (t) => {
  const { delegate, brief, assertClean } = setUp(t);
  const mark = String(700_000 + process.pid);
  // The third command looks for the first one, once its shell is killed.
  const alive = `grep -lzx '[${mark[0]}]${mark.slice(1)}' /proc/[0-9]*/cmdline 2> /dev/null`; // a pattern that is not the word itself
  const look = `for i in $(seq 200); do ${alive} > /dev/null || break; sleep 0.05; done; ${alive} || echo gone`;
  assert.equal(answered(await delegate(['--file', brief(`leave$ echo on; sleep ${mark}\n$ ${look}`), '--send'])), 'on\n[null]\ngone\n[0]');
  assertClean();
});

test('a command whose output nobody reads waits, and holds nothing back at the end', async (t) => {
  const { delegate, brief, assertClean } = setUp(t);
  const said = await delegate(['--file', brief(`stall touch begun; head -c 50000000 /dev/zero; touch ended
$ until test -e begun; do sleep 0.05; done; sleep 1; ls begun ended 2> /dev/null`), '--send']);
  assert.equal(answered(said), 'begun\n[2]');
  assertClean();
});

test('a command that has ended, with output that nobody has read, does not hold the answer', async (t) => {
  const { delegate, brief, assertClean } = setUp(t);
  // Each writes until nothing takes more, whatever the buffers of this machine hold, and is stopped then: 124 says that it was still writing.
  const said = await delegate(['--file', brief(`stall timeout 1 head -c 50000000 /dev/zero; echo $? > out
stall timeout 1 head -c 50000000 /dev/zero >&2; echo $? > errors
$ for i in $(seq 200); do test -s out && test -s errors && break; sleep 0.05; done; sleep 1; cat errors out`), '--send']);
  assert.equal(answered(said), '124\n124\n[0]');
  assertClean();
});

test('two calls at once play their commands each in its own copy', async (t) => {
  const { delegate, file, root, brief, assertClean } = setUp(t);
  const [other, begun, over] = ['other.md', 'begun', 'over'].map((name) => join(root, name));
  writeFileSync(other, '$ echo second >> a.txt; cat a.txt');
  brief(`$ echo first >> a.txt; touch '${begun}'; for i in $(seq 600); do test -e '${over}' && break; sleep 0.05; done; test -e '${over}' && cat a.txt`);
  // The second call does all its work while the command of the first one plays: git may fail when it adds a worktree and removes another at once.
  // Were it to wait for the first one, that command would give up after half a minute, without a word.
  const first = delegate(['--file', file, '--send']);
  await until(() => existsSync(begun), 'the first command never ran');
  const second = await delegate(['--file', other, '--send']);
  writeFileSync(over, '');
  assert.deepEqual([await first, second].map(answered), ['one\nfirst\n[0]', 'one\nsecond\n[0]']);
  assertClean();
});

test('what OpenCode leaves at work when it ends is stopped before its answer', async (t) => {
  const { delegate, brief, assertClean } = setUp(t);
  const mark = String(800_000 + process.pid);
  assert.equal(answered(await delegate(['--file', brief(`left$ echo on; sleep ${mark}\nsay done`), '--send'])), 'on\ndone');
  assert.deepEqual(living(mark), []);
  assertClean();
});

test('a call that is killed leaves no process, and its copy goes with the next one', async (t) => {
  const { delegate, brief, file, state, calls } = setUp(t);
  const mark = String(900_000 + process.pid);
  const running = delegate(['--file', brief(`$ echo on; sleep ${mark}`), '--send']);
  await until(() => living(mark).length, 'the command never ran');
  running.child.kill('SIGKILL');
  await running;
  await until(() => !living(mark).length, 'the command still runs');
  await until(() => !living(join(state, '../bin/opencode')).length, 'OpenCode still runs');
  assert.equal(readdirSync(join(state, 'checkouts')).length, 1);
  rmSync(calls()[0].options.find(([, , to]) => to === '/run/jorch')[1], { recursive: true }); // the socket, in /tmp, stays until the system cleans it
  brief('say done');
  assert.equal(answered(await delegate(['--file', file, '--send'])), 'done');
  assert.deepEqual(readdirSync(join(state, 'checkouts')), []);
});

test('a shell that OpenCode takes in spite of the setting is the one of jorch', async (t) => {
  const names = ['bash', 'sh', 'dash', 'rbash', 'zsh'].filter((name) => existsSync(`/usr/bin/${name}`));
  const { delegate, brief, second } = setUp(t);
  const said = answered(await delegate(['--file', brief(names.map((name) => `${name}$ echo ${name}`).join('\n')), '--send']));
  assert.equal(said, names.map((name) => `${name}\n[0]`).join('\n'));
  assert.deepEqual(second().map(({ words }) => words), names.map((name) => ['/bin/bash', '-c', `echo ${name}`]));
});

test('each of the five shells is covered in the first box, on a machine that has them all', async (t) => {
  const { env, calls } = setUp(t);
  const { PATH, HOME } = process.env;
  const { realpathSync: real } = fs;
  const names = ['bash', 'sh', 'dash', 'rbash', 'zsh'];
  const paths = new Map(names.map((name) => [`/usr/bin/${name}`, `/usr/bin/true-${name}`]));
  const mocked = t.mock.method(fs, 'realpathSync', (path, ...more) => paths.get(path) ?? real(path, ...more));
  t.after(() => {
    Object.assign(process.env, { PATH, HOME });
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  Object.assign(process.env, env);
  syncBuiltinESMExports(); // for the names that src/ imports
  await withOpencode(() => {});
  const [{ options }] = calls();
  const [, folder] = options.find(([, , to]) => to === '/run/jorch');
  assert.deepEqual(options.filter(([, from]) => from === join(folder, 'sh')).map(([option, , to]) => [option, to]),
    names.map((name) => ['--ro-bind', `/usr/bin/true-${name}`]));
});

test('Node is mounted alone when the folder of its installation holds the logins', async (t) => {
  const { jorch, home, env, file, first, second, brief } = setUp(t);
  const node = join(home, '.local/bin/node');
  mkdirSync(dirname(node));
  copyFileSync(process.execPath, node);
  chmodSync(node, 0o755);
  brief('$ echo on');
  const args = [CLI, 'delegate', '--file', file, '--send'];
  const done = await run(node, args, { cwd: join(home, '../repo'), env: { ...env, JORCH_STATE_DIR: join(home, '../state') } });
  assert.equal(answered(done), 'on\n[0]');
  for (const [{ options }] of [first('run'), second()]) {
    const mounts = options.filter(([option, , to]) => /bind/.test(option) && to.startsWith(home)).map(([, , to]) => to);
    assert.ok(mounts.includes(node) && !mounts.includes(join(home, '.local')), mounts.join(' '));
  }
});

// ---- The rights ----

const rule = (action, effect, resource = '*') => ({ action, effect, resource });
const SHELL = [rule('*', 'deny'), rule('shell', 'allow'), rule('external_directory', 'allow')];
const agent = (...permissions) => JSON.stringify([{ id: 'build', permissions: SHELL }, { id: 'odd', permissions }]);

test('an agent may have the shell and nothing else, by the last rule that matches', () => {
  assert.deepEqual(tooFree(agent(rule('*', 'allow'), rule('read', 'allow'), ...SHELL, rule('browser', 'deny'), rule('read', 'deny', '*.env'))), []);
  assert.deepEqual(tooFree(agent(...SHELL, rule('read', 'allow'), rule('read', 'deny'), rule('edit', 'allow'), rule('*', 'deny'))), []);
  for (const [why, free, ...rules] of [
    ['allowed after', 'read', ...SHELL, rule('read', 'allow')],
    ['allowed for some files', 'edit', ...SHELL, rule('edit', 'allow', 'plans/*')],
    ['denied for some files only', 'read', ...SHELL, rule('read', 'allow'), rule('read', 'deny', '*.env')],
    ['another one is denied', 'read', ...SHELL, rule('read', 'allow'), rule('grep', 'deny')],
    ['all is allowed after', '*', ...SHELL, rule('*', 'allow')],
    ['nothing denies all', '*', rule('shell', 'allow'), rule('read', 'deny')],
    ['all is denied for some files only', '*', rule('*', 'deny', 'src/*'), rule('shell', 'allow')],
    ['an effect that is not known', 'read', ...SHELL, rule('read', 'ask')],
    ['no effect', 'read', ...SHELL, { action: 'read', resource: '*' }],
    ['no action', 'undefined', ...SHELL, { effect: 'allow', resource: '*' }],
    ['not a rule', 'undefined', ...SHELL, null],
  ]) assert.deepEqual(tooFree(agent(...rules)), [`odd: ${free}`], why);
  assert.deepEqual(tooFree(agent()), ['odd: *'], 'no rule');
  assert.deepEqual(tooFree(JSON.stringify([{ id: 'odd', permissions: 'none' }])), ['odd: *', 'odd: undefined']);
  for (const text of ['', 'none', '[]', '{}', 'null', '{"build":[]}']) assert.deepEqual(tooFree(text), ['no agent can be read'], text);
});

test('nothing is sent when OpenCode has more rights than the shell, or does not say them', async (t) => {
  for (const [program, reason] of [
    [{ agents: agent(...SHELL, rule('read', 'allow')) }, /more than the shell, so nothing is sent: odd: read$/m],
    [{ agents: 'none' }, /no agent can be read$/m],
    [{ broken: 'no such command' }, /its agents cannot be read: no such command$/m],
  ]) {
    const { delegate, file, first, assertClean } = setUp(t, { program });
    assert.match(refusal(await delegate(['--file', file, '--send']), 'opencode-rights'), reason);
    assert.deepEqual(first('run'), []);
    assertClean();
  }
});

// ---- The copy ----

test('the copy is prepared as the trunk says, and is a repository of one commit that says nothing of the true one', async (t) => {
  const prepare = (text) => JSON.stringify({ ...PROJECT, prepare: ['sh', '-c', text] });
  const { delegate, commit, git, repo, root, bin, brief, home, assertClean } = setUp(t, { files: {
    'jorch.json': prepare('echo old > made.txt'), '.gitignore': 'made.txt\nkept.txt\n', 'lib/b.txt': 'b\n',
  } });
  const old = git('rev-parse', 'dev');
  // Tracked though ignored; a name that git could read as a pattern; a link to nothing; a submodule that nobody has filled.
  git('checkout', '-q', '-b', 'work', old);
  writeFileSync(join(repo, 'kept.txt'), 'kept\n');
  symlinkSync('/nowhere', join(repo, 'link'));
  writeFileSync(join(repo, ':odd'), 'odd\n');
  git('--literal-pathspecs', 'add', '-f', 'kept.txt', 'link', ':odd');
  git('update-index', '--add', '--cacheinfo', `160000,${old},sub`);
  git('commit', '-q', '-m', 'the words of a commit');
  git('checkout', '-q', '-f', 'main');
  commit({ 'jorch.json': prepare('rm lib/b.txt; echo new > made.txt; mkdir -p filled; echo "gitdir: /elsewhere" > filled/.git') });
  // What git is told on this machine changes nothing of it.
  writeFileSync(join(home, '.gitconfig'), '[user]\n name = Somebody\n[commit]\n gpgsign = true\n[core]\n hooksPath = /nowhere\n excludesFile = /nowhere\n');
  // The true git, which notes the value that it finds for each of these settings.
  const trace = join(root, 'trace');
  writeFileSync(join(bin, 'git'), `#!/bin/sh
PATH='${process.env.PATH}' GIT_TRACE2_EVENT='${trace}' GIT_TRACE2_CONFIG_PARAMS=maintenance.auto,gc.auto exec git "$@"\n`, { mode: 0o755 });
  const [before, status] = [git('for-each-ref'), git('status', '--porcelain')];
  const said = answered(await delegate(['work', '--file', brief(`$ git log --all --format='%an %ae %s'
$ git status --short; git config --local --list | grep -v ^core; git remote; ls .git/hooks .git/worktrees 2> /dev/null
$ git ls-files | paste -sd ' '; cat made.txt; test -e filled/.git || echo none
$ grep -rlF -e '${repo}' -e '${old}' -e 'the words of' . || echo nothing
$ git rm -q a.txt; ls`), '--send']));
  assert.equal(said, `jorch jorch A copy made by jorch
[0]
[2]
.gitignore :odd a.txt jorch.json kept.txt link
new
none
[0]
nothing
[0]
:odd
filled
jorch.json
kept.txt
lib
link
made.txt
sub
[0]`);
  assert.deepEqual([git('for-each-ref'), git('status', '--porcelain')], [before, status], 'the true one is as it was');
  const events = readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const { sid } = events.find(({ event, argv }) => event === 'start' && argv.includes('commit'));
  const found = events.filter((one) => one.sid === sid && one.event === 'def_param').map(({ param, value }) => [param, value]);
  assert.deepEqual(found, [['maintenance.auto', 'false'], ['gc.auto', '0']], 'no upkeep starts in the background');
  assertClean();
});

test('a preparation that fails, or a trunk without a jorch.json, is refused before anything is sent', async (t) => {
  const { delegate, commit, file, first, assertClean } = setUp(t, { files: { 'jorch.json': JSON.stringify({ ...PROJECT, prepare: ['false'] }) } });
  refusal(await delegate(['--file', file, '--send']), 'prepare-failed');
  assertClean();
  commit({ 'jorch.json': null });
  refusal(await delegate(['--file', file, '--send']), 'no-project-file');
  assert.deepEqual(first('run'), []);
});

test('the diff starts at the merge base, byte for byte, in a file whose name nothing has, which the prompt gives', async (t) => {
  const { delegate, commit, git, repo, brief, first, file } = setUp(t, { files: {
    'jorch.diff': 'mine\n', 'jorch.json': JSON.stringify({ ...PROJECT, prepare: ['sh', '-c', 'rm jorch.diff; echo made > __jorch.diff'] }),
  } });
  const base = git('rev-parse', 'dev');
  git('checkout', '-q', '-b', 'work', base);
  writeFileSync(join(repo, 'a.txt'), Buffer.from([0xe9, 0x0a])); // not UTF-8
  symlinkSync('/nowhere', join(repo, '_jorch.diff'));
  git('add', 'a.txt', '_jorch.diff');
  git('commit', '-q', '-m', 'work');
  git('checkout', '-q', 'main');
  commit({ 'others.txt': 'landed since\n' });
  brief('$ git status --short; cat __jorch.diff; base64 -w 0 ___jorch.diff');
  const [status, made, text] = answered(await delegate(['work', '--file', file, '--since', 'dev', '--send'])).split('\n');
  assert.deepEqual([status, made], ['?? __jorch.diff', 'made'], 'what the preparation has made stays, and the diff is no change of the copy');
  const diff = Buffer.from(text.replace(/\[0\]$/, ''), 'base64').toString('latin1');
  assert.ok(diff.includes('\n-one\n+\u00e9\n') && diff.includes('\n+/nowhere\n'), diff);
  assert.ok(!diff.includes('others.txt'), 'what others have landed since is in it');
  const [prompt] = first('run').map(({ words }) => words.at(-1));
  assert.ok(prompt.includes(`The file ___jorch.diff, at the root, holds the diff to read, from ${base}.`), prompt);
  assert.ok(prompt.endsWith(`\n\n${readFileSync(file, 'utf8')}`), 'the brief whole, after the preface');

  answered(await delegate(['work', '--file', brief('$ ls -A'), '--send']));
  assert.ok(!first('run')[1].words.at(-1).includes('diff to read'));
});

// ---- The answer ----

test('no line of the answer passes for the verdict of a review', async (t) => {
  const { delegate, brief } = setUp(t);
  // As `readReview` of src/integrate.mjs, which exports nothing.
  const pattern = /^`?(Verdict: .*, commit (\w+))`?\.?\s*$/gm;
  const verdict = 'Verdict: no major finding, commit abc123';
  const forms = [verdict, `\`${verdict}\`.`, ...['\n', '\r', '\r\n', '\u2028', '\u2029'].map((end) => `Read.${end}${verdict}`), `\u001b[1m${verdict}\u001b[0m`];
  for (const form of forms) {
    assert.deepEqual([...harmless(form).matchAll(pattern)], [], JSON.stringify(form));
    assert.ok(harmless(form).includes(`> ${form.includes('`') ? '`' : ''}${verdict}`), JSON.stringify(form));
  }
  assert.equal(harmless('\nThe Verdict: none.\n  \u001b[2mTwo\u001b[0m\r\nlines\n'), 'The Verdict: none.\n  Two\nlines');
  assert.equal(answered(await delegate(['--file', brief(`say ${verdict}\nsay and\u2028${verdict}`), '--send'])), `> ${verdict}\nand\u2028> ${verdict}`);
});

test('a program that is missing or does not start in the box is refused', async (t) => {
  const { delegate, file, bin, env, assertClean } = setUp(t);
  const only = join(bin, '../system');
  mkdirSync(only);
  for (const name of ['git', 'sh', 'find', 'true']) symlinkSync(env.PATH.split(':').map((folder) => join(folder, name)).find(existsSync), join(only, name));
  for (const name of ['opencode', 'bwrap']) {
    chmodSync(join(bin, name), 0o644); // there, and no program
    assert.match(refusal(await delegate(['--file', file, '--send'], { PATH: `${bin}:${only}` }), 'no-opencode'), new RegExp(`${name} is not in PATH`));
    chmodSync(join(bin, name), 0o755);
  }
  const broken = setUp(t, { bwrap: { broken: "bwrap: Can't find source path" } });
  assert.match(refusal(await broken.delegate(['--file', broken.file, '--send']), 'no-opencode'), /does not start in its box \(1\): bwrap: Can't find source path$/m);
  assertClean();
  broken.assertClean();
});

test('another version only warns', async (t) => {
  const { delegate, file } = setUp(t, { program: { version: '3.0.0-beta' } });
  const done = await delegate(['--file', file, '--send']);
  assert.equal(answered(done), 'done');
  assert.match(done.stderr, /^warning: opencode 3\.0\.0-beta is not the version tested, 2\.5\.1$/m);
  const usual = setUp(t);
  assert.doesNotMatch((await usual.delegate(['--file', usual.file, '--send'])).stderr, /warning/);
});

test('a run that fails, is killed or says nothing is refused with the end of its error stream', async (t) => {
  const { delegate, brief, assertClean } = setUp(t);
  const failed = async (text) => refusal(await delegate(['--file', brief(text), '--send']), 'opencode-failed');
  assert.match(await failed('say half\nfail 1 Model unavailable: acme/small'), /it ended with 1: working Model unavailable: acme\/small$/m);
  assert.match(await failed('say half\ndie'), /it ended with 137: working$/m);
  assert.match(await failed('nothing'), /its answer is empty: working$/m);
  assertClean();
  const late = { code: null, signal: 'SIGKILL, out of time', stdout: 'half', stderr: `${'x\n'.repeat(20)}last\n` };
  assert.throws(() => answerOf(late), (error) => refused('opencode-failed')(error) && error.message === `30 minutes are gone: ${'x\n'.repeat(9)}last`);
});

test('OpenCode has 30 minutes, and nothing of the exchange stays after them', async (t) => {
  const { env, repo, second } = setUp(t);
  const { PATH, HOME } = process.env;
  Object.assign(process.env, env);
  const mark = String(500_000 + process.pid);
  const line = `${JSON.stringify({ args: ['-c', `echo on; sleep ${mark}`] })}\n`;
  let [folder, given, early, late] = [];
  t.after(() => {
    Object.assign(process.env, { PATH, HOME });
    for (const socket of [early, late]) socket?.destroy();
  });
  const run = async (command, limit) => {
    folder = command[command.indexOf('/run/jorch') - 1];
    assert.ok(existsSync(join(folder, 'sock')));
    given = limit;
    [early, late] = [0, 1].map(() => connect(join(folder, 'sock')).on('error', () => {}));
    early.write(line);
    await Promise.all([once(early, 'data'), once(late, 'connect')]);
    early.write(line); // a connection asks for one command
    assert.equal(await Promise.race([once(early, 'data'), pause(500, 'silence')]), 'silence');
    return { code: null, signal: 'SIGKILL, out of time', stdout: '', stderr: '' };
  };
  await assert.rejects(withOpencode((ask) => ask({ run, path: repo }, MODEL, 'title', 'prompt')), refused('opencode-failed'));
  assert.deepEqual(living(mark), [], 'a command outlives it');
  late.resume().write(line);
  await once(late, 'close');
  assert.equal(second().length, 1, 'a command is played after the end');
  assert.equal(given, 30 * 60_000);
  assert.equal(existsSync(folder), false);
});

test('a caller of `ask` may give OpenCode another time, which the reason of the cut then says', async (t) => {
  const { env, repo } = setUp(t);
  const { PATH, HOME } = process.env;
  Object.assign(process.env, env);
  t.after(() => Object.assign(process.env, { PATH, HOME }));
  let given;
  const run = async (command, limit) => (given = limit, { code: null, signal: 'SIGKILL, out of time', stdout: '', stderr: '' });
  const call = withOpencode((ask) => ask({ run, path: repo }, MODEL, 'title', 'prompt', undefined, undefined, 90 * 60_000));
  await assert.rejects(call, { code: 'opencode-failed', message: '90 minutes are gone: it says nothing' });
  assert.equal(given, 90 * 60_000);
});

// ---- A conversation that has a name ----

const fileIn = (state, name) => join(state, 'delegate', name);
const conversation = (state, name = 'TRY') => JSON.parse(readFileSync(fileIn(state, `${name}.json`), 'utf8'));
const runs = (first) => first('run').map(({ words }) => words);
const after = (words, option) => words[words.indexOf(option) + 1];
// The folder of the socket of a call that was killed stays in /tmp until the system cleans it.
const dropSockets = (calls) => calls().flatMap(({ options }) => options.filter(([, , to]) => to === '/run/jorch'))
  .forEach(([, folder]) => rmSync(folder, { recursive: true, force: true }));
const IN_S2 = (out) => ({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1', JORCH_OUT: out });

test('a name is part of what the human says yes to, and the question says what that yes is for', async (t) => {
  const { delegate, registry, out, file, choose, git, state } = talk(t);
  const env = IN_S2(out);
  const commit = git('rev-parse', 'dev');
  const shown = ok(await delegate(['--file', file, '--name', 'TRY'], env));
  const sentence = 'Conversation: TRY. This yes is for it whole: up to 5 follow-ups, each with its own brief and commit, in the same '
    + 'repository, with the same model, without another question.';
  assert.ok(shown.includes(`\nRepository: web\n${sentence}\nCommit: ${commit}; files: 2\n`), shown);
  assert.ok(shown.endsWith(`Once they have chosen to send it: jorch delegate ${commit} --file '${file}' --model '${MODEL}' --repo web --name TRY --send\n`), shown);
  const [path] = readdirSync(out).map((name) => join(out, name));
  assert.ok(JSON.parse(readFileSync(path, 'utf8')).question.includes(sentence));

  for (const name of [['--name', 'OTHER'], []]) ok(await delegate(['--file', file, ...name], env));
  assert.equal(new Set(readdirSync(out).map((one) => JSON.parse(readFileSync(join(out, one), 'utf8')).subject)).size, 3, 'a subject each');

  choose(path, 0);
  refusal(await delegate(['--file', file, '--send'], env), 'no-yes'); // the same brief without the name
  refusal(await delegate(['--file', file, '--name', 'OTHER', '--send'], env), 'no-yes');
  assert.equal(registry.get('SELECT count(*) AS n FROM session').n, 1);
  answered(await delegate(['--file', file, '--name', 'TRY', '--send'], env));
  assert.equal(conversation(state).gate, 1);
});

// As `jorch delegate` writes the choice file: its question, the newest one of the folder.
const asked = (shown) => {
  const [, path] = /^Ask the human: jorch gate ask arbitration --file '(.*)'$/m.exec(shown);
  return { path, question: JSON.parse(readFileSync(path, 'utf8')).question };
};
const tooLong = (done) => refusal(done, 'brief-too-long').trim().replace(/^refused: brief-too-long: /, '');

test('in a session, a brief is accepted up to the limit of the whole question, as gate ask shows it, and refused one over', async (t) => {
  for (const name of [[], ['--name', 'TRY']]) {
    const { delegate, jorch, env, brief, out, registry, choose, send } = talk(t);
    const run = (text, ...more) => delegate(['--file', brief(text), ...name, ...more], IN_S2(out));
    const gateAsk = (path) => jorch(['gate', 'ask', 'arbitration', '--file', path], { env: { ...env, ...IN_S2(out) } });
    const around = asked(ok(await run('x'))).question.length - 1;
    const room = QUESTION_LIMIT - around;
    const over = (text, length, count) => `the question about ${text} holds ${length} characters, brief included, ${QUESTION_LIMIT} at most: \
take ${count} off the brief`;
    const written = readdirSync(out);
    const file = brief('x');
    for (const [text, extra, count] of [['y'.repeat(room + 1), 1, '1 character'], ['y'.repeat(room + 2), 2, '2 characters'],
      [`${'y'.repeat(room - 1)}\u{1F600}`, 1, '1 character'], ['y'.repeat(3001), 3001 - room, `${3001 - room} characters`]]) {
      for (const send of [[], ['--send']]) {
        assert.equal(tooLong(await run(text, ...send)), over(file, QUESTION_LIMIT + extra, count));
      }
    }
    assert.deepEqual(readdirSync(out), written, 'no choice file is written');
    assert.equal(registry.get('SELECT count(*) AS n FROM gate').n, 0);

    // A character outside the plane of 16 bits counts twice, as the harness counts it.
    ok(await run(`${'y'.repeat(room - 2)}\u{1F600}`));
    const { path, question } = asked(ok(await run('y'.repeat(room))));
    assert.equal(question.length, QUESTION_LIMIT);
    assert.equal(JSON.parse(ok(await gateAsk(path))).questions[0].question, question);
    choose(path, 0);
    assert.equal(await send(name.length ? { name: name[1] } : {}), YES);
    const choice = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...choice, subject: 'other', question: `${question}y` }));
    assert.match(refusal(await gateAsk(path), 'question-too-long'), /take 1 character off the question\./);
  }
});

test('what the question adds of the words of the human counts in the limit', async (t) => {
  const { delegate, jorch, env, brief, out, registry, state } = talk(t);
  const run = (text) => delegate(['--file', brief(text)], IN_S2(out));
  const room = QUESTION_LIMIT - (asked(ok(await run('x'))).question.length - 1);
  const text = 'y'.repeat(room);
  const { path } = asked(ok(await run(text)));
  const { subject } = JSON.parse(readFileSync(path, 'utf8'));
  const talked = join(state, 'talked.jsonl');
  writeFileSync(talked, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' },
    message: { content: 'send it later' } })}\n`);
  seed(registry, (tx) => void tx.run("INSERT INTO transcript VALUES ('S2', 'talked', ?)", talked));
  await decide(registry, TALK, { about: 'S2', subject, words: 'send it later' });
  // What `jorch gate ask` finds too many, with the words that it adds itself.
  const gate = await jorch(['gate', 'ask', 'arbitration', '--file', path], { env: { ...env, ...IN_S2(out) } });
  const [, count] = /take (\d+) characters off the question\./.exec(refusal(gate, 'question-too-long'));
  assert.ok(tooLong(await run(text)).endsWith(`holds ${QUESTION_LIMIT + Number(count)} characters, brief included, ${QUESTION_LIMIT} at most: \
take ${count} characters off the brief`));
});

test('a follow-up, which asks nothing, keeps 3,000 characters, in a session as in a terminal', async (t) => {
  const { delegate, brief, out } = setUp(t);
  answered(await delegate(['--file', brief('say one'), '--name', 'TRY', '--send']));
  for (const env of [IN_S2(out), {}]) {
    ok(await delegate(['--to', 'TRY', '--file', brief('y'.repeat(3000))], env));
    const said = tooLong(await delegate(['--to', 'TRY', '--file', brief('y'.repeat(3001))], env));
    assert.ok(said.endsWith('holds 3001 characters, 3000 at most'), said);
  }
});

test('a command line with a name that is wrong is a usage error', async (t) => {
  const { delegate, file, calls } = setUp(t);
  const wrongs = [['--name', 'try', '--file', file], ['--name', '', '--file', file], ['--to', 'A_B', '--file', file], ['--to', 'TRY'],
    ...[['--model', MODEL], ['--repo', 'web'], ['--name', 'B'], ['--window']].map((more) => ['--to', 'TRY', '--file', file, '--send', ...more]),
    ['--window', '--send', '--file', file], ['--window', '--name', 'TRY', '--file', file],
    ['--forget', 'try'], ['--forget', 'TRY', '--send'], ['--forget', 'TRY', '--file', file], ['dev', '--forget', 'TRY']];
  for (const args of wrongs) {
    const { code, stderr } = await delegate(args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^usage: jorch delegate /);
  }
  assert.deepEqual(calls(), []);
});

test('follow-ups go on in the same conversation, on a fresh copy, five times, and the name stays taken until it is forgotten', async (t) => {
  const { delegate, commit, git, brief, first, set, state, assertClean } = setUp(t);
  const base = git('rev-parse', 'dev');
  assert.equal(ok(await delegate(['--file', brief('say one'), '--name', 'TRY', '--send'])), `Answer of ${MODEL} on web at ${base}:\none\n`);
  const [run] = runs(first);
  const id = after(run, '-s');
  assert.match(id, /^ses_[0-9a-f]{24}$/);
  assert.equal(after(run, '--title'), 'jorch web TRY');
  assert.ok(!run.at(-1).includes('This follows'));
  const file = fileIn(state, 'TRY.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { subject, question, ...kept } = conversation(state);
  assert.deepEqual(kept, { id, label: 'web', model: MODEL, commit: base, session: null, gate: null, sent: 0, answered: true, holder: null,
    scan: { findings: [] } });
  assert.match(subject, /^delegate-/);
  assert.ok(question.includes('say one'));

  set({ model: 'acme/other', repos: ['web'] }); // the conversation keeps its model
  const next = commit({ 'b.txt': 'two\n' });
  const shown = ok(await delegate(['--to', 'TRY', '--file', brief('say two')]));
  assert.ok(shown.includes(`\nConversation: TRY, follow-up 1 of 5\nCommit: ${base}; files: 2\nModel: ${MODEL}\n`), shown);
  assert.ok(shown.endsWith(`To send it: jorch delegate ${base} --to TRY --file '${join(state, '../brief.md')}' --send\n`), shown);
  assert.equal(runs(first).length, 1, 'nothing is sent without --send');
  // By default the commit of before, then the one given, which is then the one of before.
  const commits = [undefined, next, undefined, base, undefined];
  const expected = [base, next, next, base, base];
  for (const [at, given] of commits.entries()) {
    const since = at === 1 ? ['--since', base] : [];
    const said = ok(await delegate([...(given ? [given] : []), '--to', 'TRY', '--file', brief(`$ ls\nsay ${at}`), ...since, '--send']));
    const names = expected[at] === next ? (since.length ? 'a.txt\nb.txt\njorch.diff\njorch.json' : 'a.txt\nb.txt\njorch.json') : 'a.txt\njorch.json';
    assert.equal(said, `Answer of ${MODEL} on web at ${expected[at]}:\n${names}\n[0]\n${at}\n`);
    const words = runs(first).at(-1);
    assert.deepEqual([after(words, '-s'), after(words, '-m')], [id, MODEL]);
    assert.ok(words.at(-1).startsWith('This follows what you were asked before, on a fresh copy: nothing that you changed is in it. '), words.at(-1));
    assert.deepEqual([conversation(state).sent, conversation(state).commit], [at + 1, expected[at]]);
  }
  for (const send of [[], ['--send']]) refusal(await delegate(['--to', 'TRY', '--file', brief('x'), ...send]), 'follow-ups-spent');
  for (const send of [[], ['--send']]) refusal(await delegate(['--file', brief('x'), '--name', 'TRY', ...send]), 'name-taken');
  assert.equal(runs(first).length, 6);
  assert.equal(ok(await delegate(['--forget', 'TRY'])), 'The conversation TRY is forgotten\n');
  assert.ok(!existsSync(file));
  answered(await delegate(['--file', brief('say again'), '--name', 'TRY', '--send']));
  assert.notEqual(after(runs(first).at(-1), '-s'), id);
  assertClean();
});

test('a turn counts only once OpenCode has answered, and a first one that it never answered names nothing', async (t) => {
  const { delegate, brief, state, commit, git, assertClean } = setUp(t);
  const send = async (text, ...args) => delegate([...args, '--file', brief(text), '--send']);
  refusal(await send('fail 1 no model', '--name', 'TRY'), 'opencode-failed');
  assert.ok(!existsSync(fileIn(state, 'TRY.json')));
  refusal(await send('x', '--to', 'TRY'), 'no-conversation');
  refusal(await send('say half\nfail 1 cut', '--name', 'TRY'), 'opencode-failed');
  assert.deepEqual([conversation(state).answered, conversation(state).sent], [true, 0], 'it has answered, then failed');
  const before = git('rev-parse', 'dev');
  const next = commit({ 'b.txt': 'two\n' });
  refusal(await send('fail 1 no model', next, '--to', 'TRY'), 'opencode-failed');
  assert.deepEqual([conversation(state).sent, conversation(state).commit, conversation(state).holder], [0, before, null]);
  refusal(await send('say half\nfail 1 cut', next, '--to', 'TRY'), 'opencode-failed');
  assert.deepEqual([conversation(state).sent, conversation(state).commit, conversation(state).holder], [1, next, null]);
  commit({ 'jorch.json': JSON.stringify({ ...PROJECT, prepare: ['false'] }) });
  refusal(await send('say x', '--to', 'TRY'), 'prepare-failed');
  assert.deepEqual([conversation(state).sent, conversation(state).holder], [1, null]);
  assertClean();
});

test('a conversation that is unknown, cannot be read, or whose repository is no longer listed gets nothing', async (t) => {
  const { delegate, file, set, state, first } = setUp(t);
  for (const args of [['--to', 'NONE', '--file', file], ['--to', 'NONE', '--file', file, '--send'], ['--forget', 'NONE']]) {
    refusal(await delegate(args), 'no-conversation');
  }
  answered(await delegate(['--file', file, '--name', 'TRY', '--send']));
  set({ model: MODEL, repos: ['other'] });
  for (const send of [[], ['--send']]) refusal(await delegate(['--to', 'TRY', '--file', file, ...send]), 'not-listed');
  set({ model: MODEL, repos: ['web'] });
  refusal(await delegate(['--forget', 'TRY'], { CLAUDE_CODE_SESSION_ID: 'of-nobody' }), 'no-session');
  refusal(await delegate(['--to', 'TRY', '--file', file, '--send'], { CLAUDE_CODE_SESSION_ID: 'of-nobody' }), 'no-session');
  for (const text of ['{', '{}', 'null', '{"id":"ses_1","label":"web","model":"a/b"}']) {
    writeFileSync(fileIn(state, 'TRY.json'), text);
    refusal(await delegate(['--to', 'TRY', '--file', file, '--send']), 'bad-conversation');
    refusal(await delegate(['--file', file, '--name', 'TRY', '--send']), 'bad-conversation');
  }
  assert.equal(runs(first).length, 1);
  ok(await delegate(['--forget', 'TRY']));
  assert.ok(!existsSync(fileIn(state, 'TRY.json')));
});

test('one turn at a time, as long as the process that plays it lives and no longer', async (t) => {
  const { delegate, brief, root, state, calls, assertClean } = setUp(t);
  const [over, begun] = [join(root, 'over'), join(root, 'begun')];
  const held = () => `$ touch '${begun}'; for i in $(seq 600); do test -e '${over}' && break; sleep 0.05; done\nsay done`;
  const other = join(root, 'other.md');
  writeFileSync(other, 'say other');
  const busy = async () => {
    refusal(await delegate(['--to', 'TRY', '--file', other, '--send']), 'busy');
    refusal(await delegate(['--forget', 'TRY']), 'busy');
    refusal(await delegate(['--file', other, '--name', 'TRY', '--send']), 'name-taken');
  };
  // A first turn that is killed leaves a name that is free.
  const lost = delegate(['--file', brief(held()), '--name', 'TRY', '--send']);
  await until(() => existsSync(begun), 'never began');
  await busy();
  lost.child.kill('SIGKILL');
  await lost;
  refusal(await delegate(['--to', 'TRY', '--file', other, '--send']), 'no-conversation');
  answered(await delegate(['--file', brief('say first'), '--name', 'TRY', '--send']));
  rmSync(begun);
  const running = delegate(['--to', 'TRY', '--file', brief(held()), '--send']);
  await until(() => existsSync(begun), 'never began');
  await busy();
  writeFileSync(over, '');
  answered(await running);
  rmSync(over);
  rmSync(begun);
  const killed = delegate(['--to', 'TRY', '--file', brief(held()), '--send']);
  await until(() => existsSync(begun), 'never began');
  killed.child.kill('SIGKILL');
  await killed;
  assert.equal(answered(await delegate(['--to', 'TRY', '--file', other, '--send'])), 'other');
  assert.equal(conversation(state).sent, 2);
  dropSockets(calls);
  assertClean();
});

test('one yes is for the whole conversation, of the session that got it and of the human', async (t) => {
  const { delegate, registry, out, show, choose, brief, file, git, state, commit } = talk(t);
  const first = git('rev-parse', 'dev');
  const [env, other] = [IN_S2(out), { JORCH_SESSION: 'S3', JORCH_ATTEMPT: '1', JORCH_OUT: out }];
  seed(registry, (tx) => void tx.run("INSERT INTO session (address, name, repo, type, state, attempt) SELECT 'S3', 'Y', repo, 'talk', 'active', 1 FROM session"));
  const path = await show({ name: 'TRY' });
  choose(path, 0);
  refusal(await delegate(['--file', brief('Read a.txt.\nsay done'), '--name', 'TRY', '--send'], other), 'no-yes');
  answered(await delegate(['--file', file, '--name', 'TRY', '--send'], env));
  const gates = () => registry.get('SELECT count(*) AS n FROM gate').n;
  const next = commit({ 'b.txt': 'two\n' });
  assert.equal(answered(await delegate([next, '--to', 'TRY', '--file', brief('say more'), '--send'], env)), 'more');
  assert.equal(gates(), 1, 'no other question');
  const questions = readdirSync(out).length;
  const shown = ok(await delegate(['--to', 'TRY', '--file', brief('say x')], env));
  assert.match(shown, /\nTo send it: jorch delegate .* --to TRY --file .* --send\n$/);
  assert.equal(readdirSync(out).length, questions, 'a follow-up has no question to ask');
  assert.match(refusal(await delegate(['--to', 'TRY', '--file', brief('say x'), '--send'], other), 'no-yes'), /was given in S2: S3 has none/);
  refusal(await delegate(['--forget', 'TRY'], other), 'human-only');
  assert.equal(answered(await delegate(['--to', 'TRY', '--file', brief('say human'), '--send'])), 'human');
  // The last word of the human on that question counts, whoever sends.
  const again = 'another look';
  const send = () => delegate(['--to', 'TRY', '--file', brief('say x'), '--send'], env);
  choose(path, 1, { again });
  refusal(await send(), 'no-yes');
  choose(path, 0, { again });
  answered(await send());
  ask(registry, TALK, 'arbitration', path, { again });
  refusal(await send(), 'no-yes'); // a question that is open
  choose(path, 0, { again });
  assert.equal(conversation(state).sent, 3);

  ok(await delegate(['--forget', 'TRY'], env));
  assert.deepEqual(readdirSync(fileIn(state, '.')).filter((name) => name !== 'lock.db'), ['G1'], 'the number of the gate alone stays');
  // The latest yes is another gate, which has opened nothing: it opens one.
  brief('Read a.txt.\nsay done');
  answered(await delegate([first, '--file', file, '--name', 'TRY', '--send'], env));
  assert.equal(conversation(state).gate, registry.get('SELECT max(id) AS id FROM gate').id);
});

test('a gate opens one conversation, once OpenCode has answered, also after --forget', async (t) => {
  const { delegate, out, show, choose, brief, state } = talk(t);
  const env = IN_S2(out);
  const file = brief('fail 1 no model');
  choose(await show({ name: 'TRY' }), 0);
  const send = () => delegate(['--file', file, '--name', 'TRY', '--send'], env);
  refusal(await send(), 'opencode-failed');
  refusal(await send(), 'opencode-failed'); // the same yes serves again
  brief('say half\nfail 1 cut');
  const second = await show({ name: 'TRY' });
  choose(second, 0);
  refusal(await send(), 'opencode-failed');
  ok(await delegate(['--forget', 'TRY'], env));
  assert.match(refusal(await send(), 'no-yes'), /G2 has opened its conversation: only a new yes opens another one, asked with --again/);
  choose(second, 0, { again: 'once more' });
  refusal(await send(), 'opencode-failed');
  assert.equal(conversation(state).gate, 3);
});

test('what the human writes after the yes of a conversation holds its follow-ups back', async (t) => {
  const { delegate, registry, out, show, choose, brief, state } = talk(t);
  const env = IN_S2(out);
  const file = brief('say done');
  const path = await show({ name: 'TRY' });
  choose(path, 0);
  answered(await delegate(['--file', file, '--name', 'TRY', '--send'], env));
  const talked = join(state, 'talked.jsonl');
  writeFileSync(talked, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' },
    message: { content: 'send no more of it' } })}\n`);
  seed(registry, (tx) => void tx.run("INSERT INTO transcript VALUES ('S2', 'talked', ?)", talked));
  await decide(registry, TALK, { about: 'S2', subject: JSON.parse(readFileSync(path, 'utf8')).subject, words: 'send no more of it' });
  refusal(await delegate(['--to', 'TRY', '--file', file, '--send'], env), 'no-yes');
});

test('a conversation that the human has opened takes no follow-up of a session', async (t) => {
  const { delegate, file, out } = setUp(t);
  answered(await delegate(['--file', file, '--name', 'TRY', '--send']));
  refusal(await delegate(['--to', 'TRY', '--file', file, '--send'], IN_S2(out)), 'no-yes');
  refusal(await delegate(['--forget', 'TRY'], IN_S2(out)), 'human-only');
});

// ---- The interface ----

test('the interface keeps the session of its terminal only where the system itself holds keys back', async (t) => {
  const { env, calls, repo, second } = setUp(t, { program: { quit: 0 } });
  const before = { ...process.env };
  const { readFileSync: read } = fs;
  let held;
  const mocked = t.mock.method(fs, 'readFileSync', (path, ...more) => {
    if (path !== '/proc/sys/dev/tty/legacy_tiocsti') return read(path, ...more);
    if (held instanceof Error) throw held;
    return held;
  });
  t.after(() => {
    Object.assign(process.env, before);
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  Object.assign(process.env, env, { TERM: 'tmux-256color' });
  syncBuiltinESMExports();
  for (const [value, isKept] of [['0\n', false], ['1\n', true], [new Error('no such file'), true]]) {
    held = value;
    await withOpencode((ask, open) => open({ path: repo }, 'ses_of-test'));
    const { options, words } = calls().filter(({ words }) => words[1] === '--standalone').at(-1);
    assert.deepEqual(words.slice(1), ['--standalone', '-s', 'ses_of-test']);
    assert.equal(options.some(([option]) => option === '--new-session'), isKept, String(value));
    assert.ok(options.some((one) => one.join(' ') === '--setenv TERM tmux-256color'));
  }
  // The first boxes of everything else keep it, and so do those of the commands.
  assert.ok(calls().filter(({ words }) => words[1] !== '--standalone').every(({ options }) => options.some(([one]) => one === '--new-session')));
  assert.deepEqual(second(), []);
});

// ---- The tab ----

const noTmux = !available() && 'no tmux here';

// A tab on the tmux server of the registry of the test, in no scope. `screen`: all that it has shown.
function tabs(t, options, body) {
  const made = setUp(t, options);
  const scopes = falseScope(made, body);
  const server = `jorch-${made.registry.id}`;
  const tmux = (...args) => spawnSync('tmux', ['-L', server, ...args], { env: cleanEnv(), encoding: 'utf8' });
  stopAtEnd(t, () => void tmux('kill-server'));
  const target = (name) => `=jorch:=OC ${name}`;
  const screen = (name = 'TRY') => tmux('capture-pane', '-p', '-J', '-S', '-', '-t', target(name)).stdout;
  const isOpen = (name = 'TRY') => tmux('list-panes', '-t', target(name)).status === 0;
  const sees = async (text, times = 1) => {
    for (const end = Date.now() + 10_000; screen().split(text).length <= times; await pause(30)) {
      assert.ok(Date.now() < end, `not ${times} times "${text}" in:\n${screen()}`);
    }
  };
  const type = (...keys) => void tmux('send-keys', '-t', target('TRY'), ...keys);
  const enter = (text = '') => type(...(text ? [text] : []), 'Enter');
  const exchange = () => readdirSync(fileIn(made.state, '.')).filter((name) => /\.(tab|turn|done|new)$/.test(name)).sort();
  return { ...made, scopes, tmux, screen, isOpen, sees, type, enter, exchange };
}
const PROMPT = '-- Enter: go on in OpenCode. q: close this tab.';

test('a tab shows a turn and its answer, plays the follow-ups, opens the interface on Enter and closes on q', { skip: noTmux }, async (t) => {
  const { delegate, brief, commit, git, registry, first, second, state, scopes, screen, isOpen, sees, type, enter, exchange, assertClean } = tabs(t);
  const base = git('rev-parse', 'dev');
  const done = await delegate(['--file', brief('say one'), '--name', 'TRY', '--window', '--send']);
  assert.equal(done.stdout, `Answer of ${MODEL} on web at ${base}:\none\n`, done.stderr);
  assert.ok(done.stderr.includes(`The tab OC TRY: tmux -L jorch-${registry.id} attach\n`), done.stderr);
  const [scope] = scopes();
  assert.match(scope, new RegExp(`--user --scope .*--unit=jorch-${registry.id}-OC-TRY-\\d+ .*-- \\S+ \\S+/src/runner/delegate\\.mjs ${state} TRY$`));
  const limits = `--slice=app-jorch-${registry.id}\\.slice --property=MemoryMax=\\d+ --property=MemorySwapMax=0 --property=OOMPolicy=continue`;
  assert.match(scope, new RegExp(limits));
  await sees(PROMPT);
  assert.ok(screen().includes(`== TRY: ${MODEL} on web at ${base}\n  > say one\n`), screen());
  assert.ok(screen().includes('working\n'), screen());
  assert.ok(screen().includes('== Answer\none\n'), screen());
  assert.ok(screen().includes(`${PROMPT} A follow-up: jorch delegate --to TRY --file <brief> --send`), screen());
  assert.deepEqual(exchange(), ['TRY.tab'], 'the answer has been taken');
  assert.equal(statSync(fileIn(state, 'TRY.tab')).mode & 0o777, 0o600);
  const id = after(runs(first)[0], '-s');

  const next = commit({ 'b.txt': 'two\n' });
  assert.equal(answered(await delegate([next, '--to', 'TRY', '--file', brief('$ cat b.txt\nsay two'), '--send'])), 'two\n[0]\ntwo');
  await sees(PROMPT, 2);
  assert.ok(screen().includes(`== TRY: ${MODEL} on web at ${next}\n  > $ cat b.txt\n  > say two\n`), screen());
  assert.equal(scopes().length, 1, 'in the same tab');
  assert.deepEqual([conversation(state).sent, after(runs(first)[1], '-s')], [1, id]);
  // One that fails leaves the interface on the copy of the last answer.
  const failed = await delegate([base, '--to', 'TRY', '--file', brief('fail 1 cut off'), '--send'], { TERM: 'of-the-caller' });
  assert.match(refusal(failed, 'opencode-failed'), /it ended with 1: working cut off/);
  await sees(PROMPT, 3);
  assert.ok(screen().includes('refused: opencode-failed: it ended with 1'), screen());

  enter();
  await sees(`interface of ${id}, in a folder of 0 entries, on a `);
  assert.ok(!screen().includes('of-the-caller'), 'the terminal of the tab is the one of tmux');
  assert.ok(isOpen());
  refusal(await delegate(['--to', 'TRY', '--file', brief('say no'), '--send']), 'human-writes');
  refusal(await delegate(['--forget', 'TRY']), 'busy');
  assert.equal(readdirSync(join(state, 'checkouts')).length, 1, 'the copy of the last turn');
  enter('$ cat b.txt');
  await sees('two\n[0]', 2);
  assert.equal(second().at(-1).words.at(-1), 'cat b.txt');
  enter('quit');
  await sees(PROMPT, 4);
  assert.deepEqual(readdirSync(join(state, 'checkouts')), []);
  assert.equal(answered(await delegate(['--to', 'TRY', '--file', brief('say three'), '--send'])), 'three');
  await sees(PROMPT, 5);

  refusal(await delegate(['--forget', 'TRY']), 'busy');
  type('q');
  await until(() => !isOpen(), 'the tab stays');
  await until(() => !exchange().length, `left: ${exchange()}`);
  assert.equal(answered(await delegate(['--to', 'TRY', '--file', brief('say without'), '--send'])), 'without');
  assert.equal(scopes().length, 1);
  assert.equal(conversation(state).sent, 3);
  ok(await delegate(['--forget', 'TRY']));
  assertClean();
});

test('a turn in a tab is played at once, a second one is refused, and what is typed meanwhile is lost', { skip: noTmux }, async (t) => {
  const { delegate, brief, root, state, isOpen, sees, type, assertClean } = tabs(t);
  const over = join(root, 'over');
  const running = delegate(['--file', brief(`say a\n$ echo on >&2; for i in $(seq 600); do test -e '${over}' && break; sleep 0.05; done`), '--name', 'TRY', '--window', '--send']);
  await sees('Preparing the copy...');
  await sees('working');
  await until(() => existsSync(fileIn(state, 'TRY.tab')), 'no tab');
  refusal(await delegate(['--to', 'TRY', '--file', brief('say no'), '--send']), 'busy');
  refusal(await delegate(['--forget', 'TRY']), 'busy');
  type('q', 'Enter');
  await pause(300);
  writeFileSync(over, '');
  answered(await running);
  await sees(PROMPT);
  await pause(400);
  assert.ok(isOpen(), 'a q typed during the turn has closed it');
  type('C-c');
  await until(() => !isOpen(), 'the tab stays');
  assertClean();
});

test('a tab that is closed during a turn is refused at once, and nothing of it stays', { skip: noTmux }, async (t) => {
  const { delegate, brief, tmux, state, bin, calls, exchange, assertClean } = tabs(t);
  const mark = String(400_000 + process.pid);
  answered(await delegate(['--file', brief('say first'), '--name', 'TRY', '--window', '--send']));
  const running = delegate(['--to', 'TRY', '--file', brief(`$ sleep ${mark}`), '--send']);
  await until(() => living(mark).length, 'never began');
  tmux('kill-window', '-t', '=jorch:=OC TRY');
  const done = await running;
  assert.match(refusal(done, 'opencode-failed'), /the tab OC TRY was closed, or never started, before it gave an answer/);
  await until(() => !living(mark).length && !living(join(bin, 'opencode')).length, 'something of the boxes still runs');
  assert.deepEqual([conversation(state).sent, conversation(state).holder], [0, null]);
  await until(() => !exchange().length, `left: ${exchange()}`);
  assert.equal(answered(await delegate(['--to', 'TRY', '--file', brief('say after'), '--send'])), 'after');
  dropSockets(calls);
  assertClean(); // the copy went with that call
});

test('what a tab that was killed has left goes with the next command, and a killed command leaves its tab at work', { skip: noTmux }, async (t) => {
  const { delegate, brief, root, state, calls, sees, isOpen, exchange, screen, assertClean } = tabs(t);
  const [over, begun] = [join(root, 'over'), join(root, 'begun')];
  const running = delegate(['--file', brief(`$ touch '${begun}'; for i in $(seq 600); do test -e '${over}' && break; sleep 0.05; done\nsay late`), '--name', 'TRY', '--window', '--send']);
  await until(() => existsSync(begun), 'never began');
  running.child.kill('SIGKILL');
  await running;
  assert.ok(isOpen());
  writeFileSync(over, '');
  await sees(PROMPT);
  assert.ok(screen().includes('== Answer\n'), screen());
  assert.deepEqual([conversation(state).answered, exchange()], [true, ['TRY.done', 'TRY.tab']]);
  answered(await delegate(['--file', brief('say x')]).then((done) => (assert.deepEqual(exchange(), ['TRY.tab']), done)));
  const { pid } = JSON.parse(JSON.parse(readFileSync(fileIn(state, 'TRY.tab'), 'utf8')).process);
  process.kill(pid, 'SIGKILL');
  await until(() => !isOpen(), 'the tab stays');
  assert.deepEqual(exchange(), ['TRY.tab']);
  ok(await delegate(['--file', brief('say x')]));
  assert.deepEqual(exchange(), []);
  dropSockets(calls);
  assertClean();
});

test('a tab that never starts is refused at once, and the name stays free', { skip: noTmux }, async (t) => {
  const { delegate, brief, state, exchange, bin, env } = tabs(t, {}, 'exit 1');
  const args = ['--file', brief('say x'), '--name', 'TRY', '--window', '--send'];
  const start = Date.now();
  assert.match(refusal(await delegate(args), 'opencode-failed'), /never started/);
  assert.ok(Date.now() - start < 8000, 'waited');
  assert.ok(!existsSync(fileIn(state, 'TRY.json')));
  assert.deepEqual(exchange(), []);
  writeFileSync(join(bin, 'tmux'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  refusal(await delegate(args, { PATH: env.PATH }), 'no-window');
  assert.ok(!existsSync(fileIn(state, 'TRY.json')));
  assert.deepEqual(exchange(), []);
});

test('a tab opened from a session, its server and what it plays, do not use the temporary folder of the session', { skip: noTmux }, async (t) => {
  const made = tabs(t);
  const { delegate, brief, state, registry, root } = made;
  const [seen, turn] = [join(root, 'seen'), join(root, 'turn.json')];
  falseScope(made, `echo "$TMPDIR" > '${seen}'; cp '${fileIn(state, 'TRY.turn')}' '${turn}'; exit 1`);
  const machine = process.env.TMPDIR;
  const own = join(machine, `jorch-${registry.id}`, 'S2');
  mkdirSync(own, { recursive: true });
  refusal(await delegate(['--file', brief('say x'), '--name', 'TRY', '--window', '--send'], { TMPDIR: own }), 'opencode-failed');
  assert.equal(readFileSync(seen, 'utf8'), `${machine}\n`);
  assert.equal(JSON.parse(readFileSync(turn, 'utf8')).env.TMPDIR, machine);
});

// Loaded in the process of a tab. As it is about to show an answer, it waits while the file `gate` is there, and says so in `reached`.
// As it puts what a command waits for, it notes in `owed` who has the conversation then.
const watched = (gate, reached, owed) => `import fs, { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (to.endsWith('.done')) writeFileSync(${JSON.stringify(owed)}, readFileSync(to.replace(/done$/, 'json')));
  return rename(from, to);
};
syncBuiltinESMExports();
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (text, ...more) => {
  if (String(text).includes('== Answer') && existsSync(${JSON.stringify(gate)})) {
    writeFileSync(${JSON.stringify(reached)}, '');
    while (existsSync(${JSON.stringify(gate)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  return write(text, ...more);
};
`;

test('a turn is not over before its command is owed its answer, and no command takes the answer of another', { skip: noTmux }, async (t) => {
  const made = tabs(t);
  const { delegate, brief, root, state, exchange, calls, assertClean } = made;
  const [hook, gate, reached, owed] = ['hook.mjs', 'gate', 'reached', 'owed.json'].map((name) => join(root, name));
  writeFileSync(hook, watched(gate, reached, owed));
  falseScope(made, `while [ "$1" != -- ]; do shift; done; shift; export NODE_OPTIONS='--import ${hook}'; exec "$@"`);
  const other = join(root, 'other.md');
  writeFileSync(other, 'say other');
  answered(await delegate(['--file', brief('say one'), '--name', 'TRY', '--window', '--send']));

  // OpenCode has answered, and the tab has not given the answer yet.
  writeFileSync(gate, '');
  const first = delegate(['--to', 'TRY', '--file', brief('say two'), '--send']);
  await until(() => existsSync(reached), 'no answer to show');
  let isOver = false;
  const second = delegate(['--to', 'TRY', '--file', other, '--send']).finally(() => (isOver = true));
  await until(() => isOver || existsSync(fileIn(state, 'TRY.turn')), 'the second command does nothing');
  assert.ok(!existsSync(fileIn(state, 'TRY.turn')), 'a second turn is claimed before the first one is over');
  refusal(await second, 'busy');
  rmSync(gate);
  assert.equal(answered(await first), 'two');
  const tab = () => JSON.parse(readFileSync(fileIn(state, 'TRY.tab'), 'utf8')).process;
  assert.equal(JSON.parse(readFileSync(owed, 'utf8')).holder, tab(), 'the conversation is free before its answer is owed');

  // The tab is lost while the file of answers holds that of another command: this one.
  rmSync(reached);
  writeFileSync(gate, '');
  const lost = delegate(['--to', 'TRY', '--file', brief('say three'), '--send']);
  await until(() => existsSync(reached), 'no answer to show');
  const foreign = JSON.stringify({ answer: 'foreign', waiter: identity() });
  writeFileSync(fileIn(state, 'TRY.done'), foreign);
  process.kill(JSON.parse(tab()).pid, 'SIGKILL');
  assert.match(refusal(await lost, 'opencode-failed'), /was closed, or never started, before it gave an answer/);
  assert.equal(readFileSync(fileIn(state, 'TRY.done'), 'utf8'), foreign);
  assert.deepEqual(exchange(), ['TRY.done', 'TRY.tab']);
  dropSockets(calls);
  assertClean();
});

// A call in this process, as the human in a terminal: what it does before its first wait is done when it returns.
function inProcess(t, { env, registry }) {
  const before = { ...process.env };
  t.after(() => Object.assign(process.env, before));
  Object.assign(process.env, env);
  delete process.env.CLAUDE_CODE_SESSION_ID; // of whoever runs the tests
  return (asked) => delegate(registry, { name: 'H' }, { send: true, ...asked }).then(() => 'answered', (error) => error.code);
}

test('what has changed between the first look and the turn still counts', async (t) => {
  const made = setUp(t);
  const { brief, state } = made;
  const send = inProcess(t, made);
  const file = brief('say x');
  assert.equal(await send({ file, name: 'TRY' }), 'answered');
  const held = conversation(state);
  const write = (value) => writeFileSync(fileIn(state, 'TRY.json'), JSON.stringify(value));
  for (const [asked, change, code] of [
    [{ name: 'OTHER' }, () => writeFileSync(fileIn(state, 'OTHER.json'), JSON.stringify(held)), 'name-taken'],
    [{ to: 'TRY' }, () => rmSync(fileIn(state, 'TRY.json')), 'no-conversation'],
    [{ to: 'TRY' }, () => write({ ...held, sent: 5 }), 'follow-ups-spent'],
    // An answer that a command still waits for is not overwritten; one that nobody waits for is.
    [{ to: 'TRY' }, () => writeFileSync(fileIn(state, 'TRY.done'), JSON.stringify({ waiter: identity(process.ppid) })), 'busy'],
    [{ to: 'TRY' }, () => writeFileSync(fileIn(state, 'TRY.done'), '{}'), 'answered'],
  ]) {
    write(held);
    const asking = send({ file, ...asked });
    change();
    assert.equal(await asking, code);
  }
  assert.ok(!existsSync(fileIn(state, 'TRY.done')));
});

test('a follow-up takes the repository of its conversation, wherever it is asked from', async (t) => {
  const { delegate, jorch, registry, file, root, git, set, env } = setUp(t);
  answered(await delegate(['--file', file, '--name', 'TRY', '--send']));
  git('clone', '-q', '--branch', 'dev', '.', join(root, 'copy'));
  seed(registry, (tx) => void tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'site')", join(root, 'copy')));
  set({ model: MODEL, repos: ['web', 'site'] });
  const shown = ok(await jorch(['delegate', '--to', 'TRY', '--file', file], { env, cwd: join(root, 'copy') }));
  assert.ok(shown.includes('\nRepository: web\n'), shown);
});

test('a tab whose process says nothing is waited for 30 seconds, and what another has taken since stays', { skip: noTmux }, async (t) => {
  const made = tabs(t, {}, 'exec sleep 60');
  const { state, brief } = made;
  const send = inProcess(t, made);
  let at = Date.now();
  t.mock.method(Date, 'now', () => at);
  const still = (asked) => Promise.race([asked, pause(500, 'waits')]);
  for (const [name, other] of [['TRY', identity(process.ppid)], ['OWN', null]]) {
    const asked = send({ file: brief('say x'), name, window: true });
    const file = fileIn(state, `${name}.json`);
    for (let tries = 0; !existsSync(file) || conversation(state, name).holder === identity(); tries++) {
      assert.ok(tries < 500, 'the turn is not the tab\'s');
      await pause(20);
    }
    if (other) writeFileSync(file, JSON.stringify({ ...conversation(state, name), holder: other }));
    assert.equal(await still(asked), 'waits');
    at += 29_999;
    assert.equal(await still(asked), 'waits');
    at += 2;
    assert.equal(await Promise.race([asked, pause(5000, 'waits')]), 'opencode-failed');
    if (other) assert.equal(conversation(state, name).holder, other);
    else assert.ok(!existsSync(file), 'the name stays taken');
  }
});

test('a tab keeps the turn that it plays and the answer that it owes, however slow it or its command is', { skip: noTmux }, async (t) => {
  // With no `exec`, the tab is not the child of tmux, which continues a child of its own as soon as it stops.
  const { delegate, brief, state, sees, isOpen, type, exchange } = tabs(t, {}, 'while [ "$1" != -- ]; do shift; done; shift; "$@"');
  answered(await delegate(['--file', brief('say one'), '--name', 'TRY', '--window', '--send']));
  await sees(PROMPT);
  const tab = () => JSON.parse(readFileSync(fileIn(state, 'TRY.tab'), 'utf8')).process;
  const { pid } = JSON.parse(tab());
  // Neither is stopped while it holds the lock of the conversations: the other would wait for it in vain.
  const stop = (one) => locked(state, () => process.kill(one, 'SIGSTOP'));
  // Stopped, the tab has not taken the turn yet: it is its already.
  stop(pid);
  const running = delegate(['--to', 'TRY', '--file', brief('say two'), '--send']);
  await until(() => existsSync(fileIn(state, 'TRY.turn')), 'no turn left for the tab');
  assert.equal(conversation(state).holder, tab());
  assert.match(readFileSync(`/proc/${pid}/stat`, 'utf8'), /\) T /, 'the tab is not stopped');
  // Stopped, the command has not taken its answer yet: the tab closes without it.
  stop(running.child.pid);
  process.kill(pid, 'SIGCONT');
  await sees(PROMPT, 2);
  type('q');
  await until(() => !isOpen(), 'the tab stays');
  assert.deepEqual(exchange(), ['TRY.done']);
  running.child.kill('SIGCONT');
  assert.equal(answered(await running), 'two');
  assert.deepEqual(exchange(), []);
});

test('a tab whose first turn had no answer offers nothing but q, and keeps the name from another tab', { skip: noTmux }, async (t) => {
  const { delegate, brief, first, sees, screen, isOpen, type, enter } = tabs(t);
  const done = await delegate(['--file', brief('fail 1 no model'), '--name', 'TRY', '--window', '--send']);
  refusal(done, 'opencode-failed');
  await sees('-- q: close this tab.');
  assert.ok(!screen().includes('Enter: go on'), screen());
  enter();
  await pause(500);
  assert.ok(!screen().includes('for OpenCode'), screen());
  assert.equal(first('--standalone').length, 0);
  for (const window of [[], ['--window']]) {
    assert.match(refusal(await delegate(['--file', brief('say x'), '--name', 'TRY', ...window, '--send']), 'name-taken'), /the tab OC TRY is still open/);
  }
  refusal(await delegate(['--to', 'TRY', '--file', brief('say x'), '--send']), 'no-conversation');
  type('q');
  await until(() => !isOpen(), 'the tab stays');
});

test('nothing that OpenCode writes drives the terminal of the tab', { skip: noTmux }, async (t) => {
  const { delegate, brief, tmux, screen, sees } = tabs(t);
  const copied = `\u001b]52;c;${Buffer.from('taken').toString('base64')}\u0007`;
  answered(await delegate(['--file', brief(`noise ${JSON.stringify(`seen${copied}${'\u009d'}52;c;eA==\u0007 end\n`)}\nsay ${copied}done`), '--name', 'TRY', '--window', '--send']));
  await sees(PROMPT);
  assert.ok(screen().includes('seen'), screen());
  assert.equal(tmux('list-buffers').stdout, '');
});

test('the interface is refused where the repository is no longer listed, and says how it failed', { skip: noTmux }, async (t) => {
  const { delegate, brief, set, first, sees, screen, enter, state } = tabs(t, { program: { quit: 3 } });
  answered(await delegate(['--file', brief('say one'), '--name', 'TRY', '--window', '--send']));
  await sees(PROMPT);
  enter();
  await sees('refused: opencode-failed: the interface of OpenCode ended with 3');
  await sees(PROMPT, 2);
  set({ model: MODEL, repos: ['other'] });
  enter();
  await sees('refused: not-listed');
  await sees(PROMPT, 3);
  assert.equal(first('--standalone').length, 1, screen());
  // With one follow-up left, the tab still offers one; with none, it says so.
  set({ model: MODEL, repos: ['web'] });
  writeFileSync(fileIn(state, 'TRY.json'), JSON.stringify({ ...conversation(state), sent: 3 }));
  answered(await delegate(['--to', 'TRY', '--file', brief('say four'), '--send']));
  await sees(`${PROMPT} A follow-up: `, 4);
  answered(await delegate(['--to', 'TRY', '--file', brief('say five'), '--send']));
  await sees(`${PROMPT} Its 5 follow-ups are sent.`);
});

// ---- The secrets in what leaves ----

const line = (said) => said.split('\n').filter((one) => one.startsWith('Secrets: '));
// No part of it: the scanners hide it whole.
const assertHidden = (said, ...secrets) => secrets.forEach((one) => assert.ok(!said.includes(one.slice(-12)), said));
// A false scanner that fails, with a time of day that changes, in the place of the one of `scanBin`.
const breaks = (scanBin, why = 'boom') => writeFileSync(join(scanBin, 'gitleaks'),
  `#!/bin/sh\necho "$(($$ % 12 + 1)):$(($$ % 50 + 10))AM ERR ${why}" >&2; exit 1\n`);

test('the question has one line on the secrets: nothing, or how many, with the file, rule and line of the first three, never their text', async (t) => {
  const [one, two, three, four] = [planted(), planted(), planted(), planted()];
  const { delegate, commit, file, show } = talk(t);
  const said = async (...args) => ok(await delegate(['--file', file, ...args]));
  assert.deepEqual(line(await said()), [CLEAN]);
  const base = commit({ 'a.key': `\n${one}\n`, 'b.key': `${two}\n` });
  assert.deepEqual(line(await said()), [`Secrets: gitleaks found 2: a.key line 2 (${RULE}); b.key line 1 (${RULE})`]);
  const more = commit({ 'c.key': `${three}\n`, 'd.key': `${four}\n` });
  const full = await said(more);
  assert.deepEqual(line(full), [`Secrets: gitleaks found 4, the first 3: a.key line 2 (${RULE}); b.key line 1 (${RULE}); c.key line 1 (${RULE})`]);
  assertHidden(full, one, two, three, four);
  // Taken out since `base`: in the diff alone.
  const gone = commit({ 'a.key': null, 'c.key': 'x\n', 'd.key': null });
  assert.deepEqual(line(await said(gone)), [`Secrets: gitleaks found 1: b.key line 1 (${RULE})`]);
  const since = await said(gone, '--since', more);
  assert.deepEqual(line(since), [`Secrets: gitleaks found 4, the first 3: a.key line 2 of the base (${RULE}); b.key line 1 (${RULE}); \
c.key line 1 of the base (${RULE})`]);
  assertHidden(since, one, two, three, four);
  const question = JSON.parse(readFileSync(await show({ commit: more }), 'utf8')).question;
  assert.deepEqual(line(question), line(full), 'the question holds it');
  assertHidden(question, one, two, three, four);
});

test('the rules are those of the trunk, not those of what leaves', async (t) => {
  const { delegate, git, commit, repo, file } = setUp(t);
  const trunk = commit({ 'a.key': `${planted()}\n` });
  git('checkout', '-q', '-b', 'work', trunk);
  writeFileSync(join(repo, '.gitleaks.toml'), excusing('a.key'));
  git('add', '.gitleaks.toml');
  git('commit', '-q', '-m', 'excuse it');
  git('checkout', '-q', 'main');
  assert.deepEqual(line(ok(await delegate(['work', '--file', file]))), [`Secrets: gitleaks found 1: a.key line 1 (${RULE})`]);
  commit({ '.gitleaks.toml': excusing('a.key') });
  assert.deepEqual(line(ok(await delegate(['work', '--file', file]))), [CLEAN]);
  commit({ '.gitleaks.toml': 'no rules at all\n' });
  assert.deepEqual(line(ok(await delegate(['work', '--file', file]))),
    [`Secrets: gitleaks found 1: a.key line 1 (${RULE}). The .gitleaks.toml of the trunk cannot be used: only the rules of gitleaks itself have read`]);
});

test('a scan that cannot be made says why, the same at each try, and neither it nor a finding refuses the first turn', async (t) => {
  const { delegate, commit, file, scanBin, env, root } = setUp(t);
  breaks(scanBin);
  const why = 'Secrets: nothing was scanned: gitleaks failed: ERR boom';
  for (const _ of [1, 2]) assert.deepEqual(line(ok(await delegate(['--file', file]))), [why]);
  assert.equal(answered(await delegate(['--file', file, '--send'])), 'done');
  const only = join(root, 'system');
  mkdirSync(only);
  for (const name of ['git', 'sh', 'sed', 'find', 'true']) symlinkSync(env.PATH.split(':').map((folder) => join(folder, name)).find(existsSync), join(only, name));
  rmSync(join(scanBin, 'gitleaks'));
  const [, bin] = env.PATH.split(':');
  const missing = { PATH: `${bin}:${only}` };
  assert.deepEqual(line(ok(await delegate(['--file', file], missing))), ['Secrets: nothing was scanned: gitleaks is not on this machine: install it']);
  assert.equal(answered(await delegate(['--file', file, '--send'], missing)), 'done');
  writeFileSync(join(scanBin, 'gitleaks'), `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dirname, 'helpers/scanner.mjs')}' "$@"\n`, { mode: 0o700 });
  commit({ 'a.key': `${planted()}\n` });
  assert.equal(answered(await delegate(['--file', file, '--send'])), 'done');
});

test('a name or a reason that looks like a secret, is long or would break the line is tamed', async (t) => {
  const token = `ghp_${'a'.repeat(36)}`;
  const { delegate, commit, file, scanBin } = setUp(t);
  const secret = planted();
  commit({
    [`1-${token}`]: `${secret}\n`,
    [`2-a\u2028b\u202ec\td`]: `${secret}\n`,
    [`3-${'n'.repeat(100)}`]: `${secret}\n`,
  });
  const said = ok(await delegate(['--file', file]));
  assert.deepEqual(line(said), [`Secrets: gitleaks found 3: <hidden: looks like a GitHub token> line 1 (${RULE}); 2-a b\ufffdc d line 1 (${RULE}); \
...${'n'.repeat(80)} line 1 (${RULE})`]);
  assert.ok(!said.includes(token));
  breaks(scanBin, `cannot read ${token}`);
  assert.deepEqual(line(ok(await delegate(['--file', file]))), ['Secrets: nothing was scanned: <hidden: looks like a GitHub token>']);
  breaks(scanBin, 'r'.repeat(250));
  assert.deepEqual(line(ok(await delegate(['--file', file]))), [`Secrets: nothing was scanned: ...${'r'.repeat(200)}`]);
});

test('a yes holds for the line on the secrets that the human has read: another result asks a new one', async (t) => {
  const { show, choose, send, commit, git, none } = talk(t);
  const first = commit({ 'a.key': `${planted()}\n` });
  choose(await show({ commit: first }), 0);
  assert.equal(await send({ commit: first }), YES);
  const scanner = join(none, 'gitleaks');
  const usual = realpathSync(scanner);
  rmSync(scanner);
  assert.equal(await send({ commit: first }), 'no-yes', 'nothing can be scanned any more');
  symlinkSync(usual, scanner);
  assert.equal(await send({ commit: first }), YES);
  commit({ '.gitleaks.toml': excusing('a.key') });
  assert.notEqual(git('rev-parse', 'dev'), first);
  assert.equal(await send({ commit: first }), 'no-yes', 'the finding is excused now');
});

// The trunk with a rule of its own, `own`, that reads what `form` matches.
const owning = (form) => `[extend]\nuseDefault = true\n\n[[rules]]\nid = "own"\nregex = '''${form}'''\n`;

test('a follow-up is refused when what would leave has a finding that the first turn did not have, and nothing leaves', async (t) => {
  const [one, two] = [planted(), planted()];
  const { delegate, commit, brief, state, first, assertClean } = setUp(t);
  const needles = ['nee', 'dle'].join('');
  commit({ '.gitleaks.toml': owning(`${needles}-[1]`) });
  const start = commit({ 'a.key': `${needles}-1 ${needles}-2\n${needles}-2\n${one}\n`, 'b.txt': 'x\n' });
  const send = (commit, ...more) => delegate([commit, '--to', 'TRY', '--file', brief('say x'), ...more, '--send']);
  answered(await delegate([start, '--file', brief('say x'), '--name', 'TRY', '--send']));
  const record = conversation(state).scan;
  const blob = JSON.stringify(record.findings).match(/[0-9a-f]{40}/)[0];
  assert.deepEqual(record.findings, [['a.key', 'own', 1], ['a.key', RULE, 3]].map((one) => JSON.stringify([...one, blob])));
  assertHidden(JSON.stringify(conversation(state)), one);

  // The same findings: on the same commit, on one that changes another file, and in the diff that takes one out.
  answered(await send(start));
  answered(await send(commit({ 'b.txt': 'y\n' })));
  const without = commit({ 'a.key': null });
  answered(await send(without, '--since', start));
  const runsSoFar = runs(first).length;
  const refused = async (commit, found, ...more) => {
    const said = refusal(await send(commit, ...more), 'secret');
    assert.equal(said, `refused: secret: what would leave has what the first turn of TRY did not have, ${found}: \
open another conversation, under another name, whose question shows it\n`);
    assertHidden(said, one, two);
    ok(await delegate([commit, '--to', 'TRY', '--file', brief('say x'), ...more]));
  };
  commit({ 'a.key': `${needles}-1 ${needles}-2\n${needles}-2\n${one}\n` });
  await refused(commit({ 'c.key': `${two}\n` }), `1: c.key line 1 (${RULE})`);
  // Changed since: asked again, both.
  const changed = commit({ 'c.key': null, 'a.key': `${needles}-1 ${needles}-2\n${needles}-2\n${one}\nmore\n` });
  await refused(changed, `2: a.key line 1 (own); a.key line 3 (${RULE})`);
  // The same content under another name.
  await refused(commit({ 'a.key': null, 'd.key': `${needles}-1 ${needles}-2\n${needles}-2\n${one}\n` }), `2: d.key line 1 (own); d.key line 3 (${RULE})`);
  // The same content of the same file: another line, then another rule.
  commit({ '.gitleaks.toml': owning(`(?<=\\n)${needles}-[2]`) });
  await refused(start, '1: a.key line 2 (own)');
  commit({ '.gitleaks.toml': owning(`${needles}-[1]`).replace('"own"', '"other"') });
  await refused(start, '1: a.key line 1 (other)');
  assert.equal(runs(first).length, runsSoFar, 'nothing has left');
  assert.deepEqual([conversation(state).sent, conversation(state).scan], [3, record], 'what the first turn had, not the later ones');
  assertClean();
});

test('a follow-up that cannot be scanned is refused when the first turn was, and only then, and no record is a clean one', async (t) => {
  const { delegate, commit, git, brief, state, scanBin, assertClean } = setUp(t);
  const usual = readFileSync(join(scanBin, 'gitleaks'));
  const heals = () => writeFileSync(join(scanBin, 'gitleaks'), usual);
  const send = (name) => delegate(['--to', name, '--file', brief('say x'), '--send']);
  const open = async (name) => answered(await delegate(['--file', brief('say x'), '--name', name, '--send']));
  const notScanned = `refused: not-scanned: what would leave cannot be scanned, and the first turn of TRY was: gitleaks failed: ERR boom. \
open another conversation, under another name, whose question says so\n`;
  await open('TRY');
  breaks(scanBin);
  assert.equal(refusal(await send('TRY'), 'not-scanned'), notScanned);
  await open('BLIND');
  assert.deepEqual(conversation(state, 'BLIND').scan, { unscanned: true });
  answered(await send('BLIND'));
  heals();
  answered(await send('BLIND'));
  // Without a record, as written by an older version, or with one that cannot be read: scanned, with nothing found.
  const write = (scan) => writeFileSync(fileIn(state, 'TRY.json'), JSON.stringify({ ...conversation(state), scan }));
  for (const record of [undefined, null, 'x', {}, { findings: 'x' }, { unscanned: 'yes' }]) {
    write(record);
    breaks(scanBin);
    refusal(await send('TRY'), 'not-scanned');
    heals();
  }
  write(undefined);
  answered(await send('TRY'));
  commit({ 'a.key': `${planted()}\n` });
  const next = git('rev-parse', 'dev');
  for (const record of [undefined, { findings: 'x' }, { findings: 5 }]) {
    write(record);
    refusal(await delegate([next, '--to', 'TRY', '--file', brief('say x'), '--send']), 'secret');
  }
  // The first turn that was not scanned had no finding.
  refusal(await delegate([next, '--to', 'BLIND', '--file', brief('say x'), '--send']), 'secret');
  assertClean();
});
