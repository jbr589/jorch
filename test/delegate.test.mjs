// A brief handed to OpenCode, with a false `opencode` and a false `bwrap` in PATH: no model, no network, and no true box. What only the true
// ones show is in test/host/opencode.test.mjs.
import { CLI, PROJECT, run, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs, {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { decide } from '../src/decide.mjs';
import { delegate, harmless } from '../src/delegate.mjs';
import { answer as receive, ask } from '../src/gates.mjs';
import { answerOf, isModel, tooFree, withOpencode } from '../src/harness/opencode.mjs';
import { MODEL, answered, living, ok, refusal, setUp, until } from './fixtures/opencode/set-up.mjs';
import { answer, writeRow } from './helpers/answer.mjs';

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
  const none = join(made.root, 'git-alone');
  mkdirSync(none);
  symlinkSync(PATH.split(':').map((folder) => join(folder, 'git')).find(existsSync), join(none, 'git'));
  Object.assign(process.env, { JORCH_OUT: out });
  t.after(() => (JORCH_OUT === undefined ? delete process.env.JORCH_OUT : (process.env.JORCH_OUT = JORCH_OUT)));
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
      process.env.PATH = PATH;
    }
  };
  const change = (path, edit) => {
    const choice = JSON.parse(readFileSync(path, 'utf8'));
    edit(choice);
    writeFileSync(path, JSON.stringify(choice));
  };
  return { ...made, state, show, reply, choose, send, change };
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
