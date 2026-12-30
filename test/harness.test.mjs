import { makeRepo, run, tempDir, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as real from '../src/adapters.mjs';
import { CHECK_DELAY, VERSION } from '../src/config.mjs';
import { execFileSync } from 'node:child_process';
import { TESTED, checkKey, keyRivals, launchArgs, shellEnv } from '../src/harness/claude-code.mjs';
import { isAlive, takeRights } from '../src/hold.mjs';
import { take } from '../src/reserve.mjs';
import { newAddress, notify } from '../src/registry.mjs';
import * as scope from '../src/runner/scope.mjs';
import { totalmem } from 'node:os';
import * as tmux from '../src/runner/tmux.mjs';
import * as fakeAdapters from './helpers/fake-harness.mjs';
import { until } from './helpers/e2e.mjs';

const { useFake } = fakeAdapters;
const refused = (code) => (error) => error.code === code;
const row = (registry, address = 'S1') => registry.get('SELECT * FROM session WHERE address = ?', address);

// A run reserved as a launch does it, by this process.
function setup(t) {
  const project = makeRepo(t);
  const fake = useFake(t, project.state);
  const registry = project.registry();
  const reserve = (address) =>
    seed(registry, (tx) => {
      let key = address;
      if (!key) {
        tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo') ON CONFLICT DO NOTHING", project.repo);
        tx.run("INSERT INTO plan (repo, name, path, state) VALUES (?, 'P', 'p.md', 'running') ON CONFLICT DO NOTHING", project.repo);
        key = newAddress(tx);
        tx.run("INSERT INTO session (address, name, repo, type, permission_mode) VALUES (?, 'P', ?, 'run', 'manual')", key, project.repo);
        if (key === 'S1') tx.run("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S1', 'r1', ?)", VERSION);
      }
      return take(tx, 'session', key, CHECK_DELAY);
    });
  const open = (session, prompt = 'Follow the plan.') => fakeAdapters.open(registry, session, { cwd: project.repo, prompt });
  const active = async () => {
    open(reserve());
    await until('the start', () => row(registry).turn === 1);
    return fake.harness('S1');
  };
  return { ...project, fake, registry, reserve, open, active };
}

test('the arguments of a start and of a resume', (t) => {
  const dir = tempDir(t);
  const session = { address: 'S1', name: 'P', permission_mode: 'plan', harness_id: null };
  const cases = [
    [session, 'Follow the plan.', '--no-chrome', []],
    [session, '--version', '--no-chrome', []],
    [{ ...session, harness_id: 'abc' }, 'Go on.', '--no-chrome', ['--resume', 'abc']],
    [{ ...session, chrome: 0 }, 'Go on.', '--no-chrome', []],
    [{ ...session, chrome: 1 }, 'Go on.', '--chrome', []],
    [{ ...session, chrome: 1, harness_id: 'abc' }, 'Go on.', '--chrome', ['--resume', 'abc']],
  ];
  for (const [who, prompt, chrome, more] of cases) {
    const [command, ...args] = launchArgs(who, dir, prompt);
    assert.equal(command, 'claude');
    const plugin = args[args.indexOf('--plugin-dir') + 1];
    assert.deepEqual(args, [
      ...['--name', 'S1 P', '--permission-mode', 'plan', '--settings', join(dir, 'settings.json'), '--plugin-dir', plugin],
      chrome,
      ...more,
      ...['--', prompt],
    ]);
    assert.equal(JSON.parse(readFileSync(join(plugin, '.claude-plugin/plugin.json'), 'utf8')).name, 'jorch');
  }
  const { hooks } = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  const armed = ['SessionStart', 'UserPromptSubmit', 'Stop'];
  const told = ['StopFailure', 'Interrupt', 'PermissionRequest'];
  assert.deepEqual(Object.keys(hooks), [...armed, ...told, 'PostToolUse']);
  for (const event of armed) {
    const [hook, wait] = hooks[event][0].hooks;
    assert.match(hook.command, /cli\.mjs' hook$/);
    assert.match(wait.command, /cli\.mjs' wait --hook 86400$/);
    assert.deepEqual([wait.asyncRewake, wait.timeout], [true, 86_400]);
  }
  for (const event of [...told, 'PostToolUse']) assert.deepEqual(hooks[event][0].hooks.map(({ asyncRewake }) => asyncRewake), [undefined]);
  assert.equal(hooks.PostToolUse[0].matcher, 'AskUserQuestion');
  for (const mode of ['bypassPermissions', 'dontAsk', undefined]) {
    assert.throws(() => launchArgs({ ...session, permission_mode: mode }, dir, 'x'), refused('permission-mode'));
  }
});

// The files of a folder, by their path in it.
const filesOf = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map(({ parentPath, name }) => [relative(dir, join(parentPath, name)), readFileSync(join(parentPath, name), 'utf8')]));

test('the level of a role is in a copy of the definitions, made for one start: its own lines, and nothing else', (t) => {
  const dir = tempDir(t);
  const session = { address: 'S1', name: 'P', permission_mode: 'plan', harness_id: null };
  const start = (level, who = session) => launchArgs(who, dir, 'Go on.', level);
  const plain = start();
  const at = plain.indexOf('--plugin-dir') + 1;
  const [shipped, copy] = [plain[at], join(dir, 'plugin')];
  const before = filesOf(shipped);
  const file = 'agents/implement.md';
  const [model] = /^model: .*$/m.exec(before[file]);
  for (const [level, lines] of [
    [{ model: 'model-a', effort: 'high' }, ['model: model-a', 'effort: high']], [{ model: 'model-b' }, ['model: model-b']],
    [{ model: null, effort: 'low' }, [model, 'effort: low']], // and nothing is left of the start before
  ]) {
    const args = start({ role: 'implement', ...level });
    assert.deepEqual(args, plain.with(at, copy), 'the session itself has no other option');
    assert.deepEqual(filesOf(copy), { ...before, [file]: before[file].replace(model, lines.join('\n')) });
  }
  assert.deepEqual(start({ role: 'test', effort: 'max' }), plain.with(at, copy));
  assert.deepEqual(filesOf(copy)[file], before[file], 'another role keeps its own');
  // Without a level any more, the folder of always, and no copy that something could still read.
  assert.deepEqual([start(null), existsSync(copy), filesOf(shipped)], [plain, false, before]);

  // The level of a session is an option, at a resume too.
  const more = (...args) => assert.deepEqual(args[0].filter((word) => !plain.includes(word)), args.slice(1));
  more(start({ model: 'model-a', effort: 'high' }), '--model', 'model-a', '--effort', 'high');
  more(start({ model: null, effort: 'low' }), '--effort', 'low');
  more(start({ model: 'model-a', effort: null }, { ...session, harness_id: 'abc' }), '--model', 'model-a', '--resume', 'abc');
  assert.equal(existsSync(copy), false);
});

const KEY = 'false-key-of-the-harness-tests';

test('a key is given to the harness by a command that prints its file, whatever the path holds', (t) => {
  const dir = tempDir(t);
  const file = join(dir, "a key's folder", 'the key $HOME `x`');
  mkdirSync(join(dir, "a key's folder"));
  writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
  const session = { address: 'S1', name: 'P', permission_mode: 'manual', harness_id: null };
  const settings = (key_file) => {
    const args = launchArgs({ ...session, key_file }, dir, 'x');
    assert.ok(!args.join(' ').includes(KEY));
    return JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  };
  const helper = settings(file).apiKeyHelper;
  assert.equal(execFileSync('sh', ['-c', helper], { encoding: 'utf8' }), `${KEY}\n`);
  assert.ok(!readFileSync(join(dir, 'settings.json'), 'utf8').includes(KEY));
  assert.deepEqual(Object.keys(settings(null)), ['hooks']);
});

test('a key file that cannot pay is refused, and one that others can read is a warning', (t) => {
  const dir = tempDir(t);
  const at = (name, content, mode = 0o600) => {
    const file = join(dir, name);
    writeFileSync(file, content);
    chmodSync(file, mode);
    return file;
  };
  const rest = 'it must hold the API key that pays for this session';
  const no = (file, what) => assert.throws(() => checkKey(file), { code: 'no-key', message: `the key file ${file} ${what}: ${rest}` });
  no(join(dir, 'nothing'), 'is missing');
  no(at('empty', ''), 'is empty');
  no(at('blank', ' \n\t \n'), 'is empty');
  // Root reads any file, whatever its mode: the CI runs as root.
  if (process.getuid() !== 0) no(at('closed', KEY, 0), 'cannot be read (EACCES)');
  no(dir, 'is not a regular file');
  no('/dev/null', 'is not a regular file');
  assert.equal(checkKey(at('own', KEY)), undefined);
  assert.equal(checkKey(undefined), undefined);
  for (const mode of [0o640, 0o604]) {
    const open = at(`open-${mode}`, KEY, mode);
    assert.equal(checkKey(open), `others can read ${open}: chmod 600 it`);
  }
});

test('a settings file that sets what can win over the key is named, without its value', (t) => {
  const { HOME } = process.env;
  t.after(() => (process.env.HOME = HOME));
  const [home, repo] = [tempDir(t), tempDir(t)];
  process.env.HOME = home;
  const files = [join(home, '.claude', 'settings.json'), ...['settings.json', 'settings.local.json'].map((n) => join(repo, '.claude', n))];
  for (const file of files) mkdirSync(join(file, '..'), { recursive: true });
  const text = (file, names) => `${file} sets ${names} under env: another account may pay, or your key may be sent elsewhere. `
    + 'If you do not want that, take it out of env, then run jorch start again with --replace';
  assert.deepEqual(keyRivals(repo), []); // none of the files is there
  const names = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
    ...['BEDROCK', 'VERTEX', 'FOUNDRY', 'MANTLE', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD'].map((n) => `CLAUDE_CODE_USE_${n}`)];
  for (const file of files) {
    for (const name of names) {
      writeFileSync(file, JSON.stringify({ env: { [name]: 'false-value', HTTPS_PROXY: 'x' } }));
      assert.deepEqual(keyRivals(repo), [text(file, name)], `${name} in ${file}`);
    }
    rmSync(file);
  }
  const [user] = files;
  const said = (content) => {
    writeFileSync(user, content);
    return keyRivals(repo);
  };
  const env = (values) => JSON.stringify({ env: values });
  for (const name of names) assert.deepEqual(said(env({ [name]: '' })), [], name);
  for (const name of names.slice(3)) {
    const words = ['0', 'false', 'no', 'off', 'FALSE', 'No', 'Off', false, 0];
    for (const off of words) assert.deepEqual(said(env({ [name]: off })), [], `${name}: ${off}`);
  }
  // Only a provider is turned off by these words: anywhere else, they are a value.
  for (const name of names.slice(0, 3)) {
    for (const value of ['0', 'false', 'no', 'off']) {
      assert.deepEqual(said(env({ [name]: value })), [text(user, name)], `${name}: ${value}`);
    }
  }
  // Only the whole word turns off, and only a whole name counts.
  assert.deepEqual(said(env({ CLAUDE_CODE_USE_VERTEX: 'none' })), [text(user, 'CLAUDE_CODE_USE_VERTEX')]);
  assert.deepEqual(said(env({ CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', OLD_ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL_OLD: 'x' })), []);
  const shapes = ['', '{', 'null', '[]', '"env"', '{}', '{"env":null}', '{"env":"ANTHROPIC_API_KEY"}'];
  for (const broken of [...shapes, env({ ANTHROPIC_API_KEY: null })]) {
    assert.deepEqual(said(broken), [], broken);
  }
  rmSync(user);
  mkdirSync(user); // cannot be read as a file
  assert.deepEqual(keyRivals(repo), []);
});

test('preflight says what is missing', (t) => {
  const { HOME, PATH } = process.env;
  t.after(() => Object.assign(process.env, { HOME, PATH }));
  const home = tempDir(t);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  Object.assign(process.env, { HOME: home, PATH: bin });
  const tool = (name, code) => {
    writeFileSync(join(bin, name), `#!/bin/sh\nexit ${code}\n`);
    chmodSync(join(bin, name), 0o700);
  };
  const trust = (path, value) =>
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [path]: { hasTrustDialogAccepted: value } } }));
  const repo = join(home, 'work', 'repo');
  mkdirSync(repo, { recursive: true });

  assert.throws(() => real.preflight(repo, 'bypassPermissions'), refused('permission-mode'));
  tool('systemctl', 1);
  assert.throws(() => real.preflight(repo, 'manual'), refused('no-user-manager'));
  tool('systemctl', 0);
  assert.throws(() => real.preflight(repo, 'manual'), refused('no-tmux'));
  tool('tmux', 0);
  assert.throws(() => real.preflight(repo, 'manual'), refused('not-trusted'));
  trust(repo, false);
  assert.throws(() => real.preflight(repo, 'manual'), refused('not-trusted'));
  trust(join(home, 'work'), true);
  assert.throws(() => real.preflight(repo, 'manual'), refused('not-trusted'));
  trust(repo, true);
  real.preflight(repo, 'manual');
  symlinkSync(repo, join(home, 'link'));
  real.preflight(join(home, 'link'), 'manual');

  // With a key: after the mode and before the rest, and the trust question is asked through a setting that gives the key.
  const key = join(home, "a key's file");
  const without = join(home, 'nothing');
  assert.throws(() => real.preflight(repo, 'bypassPermissions', without), refused('permission-mode'));
  tool('systemctl', 1);
  assert.throws(() => real.preflight(repo, 'manual', without), refused('no-key'));
  tool('systemctl', 0);
  writeFileSync(key, KEY, { mode: 0o644 });
  chmodSync(key, 0o644);
  // What `preflight` says to `start` about the key, as it says it.
  const warned = (file) => {
    const said = [];
    real.preflight(repo, 'manual', file, (...words) => said.push(words.join(' ')));
    return said;
  };
  const unread = `others can read ${key}: chmod 600 it`;
  assert.deepEqual(warned(key), [unread]);
  const own = join(home, 'own');
  writeFileSync(own, KEY, { mode: 0o600 });
  assert.deepEqual(warned(own), []);
  // What a settings file sets is said with a key only, after what is said of its file, and before the refusals that follow.
  const settings = join(repo, '.claude', 'settings.json');
  mkdirSync(join(repo, '.claude'));
  writeFileSync(settings, '{"env":{"ANTHROPIC_API_KEY":"x"}}');
  const [first, second, ...more] = warned(key);
  assert.deepEqual([first, more], [unread, []]);
  assert.ok(second.startsWith(`${settings} sets ANTHROPIC_API_KEY `), second);
  assert.deepEqual(warned(undefined), []);
  const said = [];
  trust(repo, false);
  assert.throws(() => real.preflight(repo, 'manual', key, (text) => said.push(text)), refused('not-trusted'));
  assert.deepEqual(said, [first, second]);
  trust(repo, true);
  real.preflight(repo, 'manual', key); // nobody to tell
  trust(repo, false);
  assert.throws(() => real.preflight(repo, 'manual', key), (error) => {
    const [, json] = /^write (\{.*\}) to a file, then run claude --settings <that file> once in (\S+) and accept/.exec(error.message);
    assert.equal(execFileSync('/bin/sh', ['-c', JSON.parse(json).apiKeyHelper], { env: { PATH: '/bin:/usr/bin' } }).toString(), KEY);
    return error.code === 'not-trusted';
  });
  assert.throws(() => real.preflight(repo, 'manual'), { message: `run claude once in ${repo} and accept its trust question` });
});

test('preflight says a Claude Code newer than the one tested, after its refusals, and only to somebody who listens', (t) => {
  const { HOME, PATH } = process.env;
  t.after(() => Object.assign(process.env, { HOME, PATH }));
  const home = tempDir(t);
  const bin = join(home, 'bin');
  const repo = join(home, 'repo');
  [bin, repo, join(repo, '.claude')].forEach((folder) => mkdirSync(folder));
  Object.assign(process.env, { HOME: home, PATH: bin });
  const tool = (name, script) => writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
  const trust = (value) =>
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: value } } }));
  ['systemctl', 'tmux'].forEach((name) => tool(name, 'exit 0'));
  trust(true);
  const said = (...key) => {
    const heard = [];
    real.preflight(repo, 'manual', key[0], (text) => heard.push(text));
    return heard;
  };
  const answers = (output, code = 0) => tool('claude', `echo '${output}'\nexit ${code}`);
  const newer = (version) => `Claude Code ${version} is newer than ${TESTED}, the last version tested`;

  assert.equal(TESTED, '2.1.358');
  assert.deepEqual(said(), [], 'no claude at all');
  for (const version of ['2.1.359', '2.1.1000', '2.2.0', '3.0.0']) {
    answers(`${version} (Claude Code)`);
    assert.deepEqual(said(), [newer(version)], version);
  }
  for (const version of ['2.1.358', '2.1.357', '2.1.99', '2.0.999', '1.9.999']) {
    answers(`${version} (Claude Code)`);
    assert.deepEqual(said(), [], version);
  }
  for (const output of ['', '2.1.999', 'Claude Code 2.1.999', 'error: 2.1.999 (Claude Code)']) {
    answers(output);
    assert.deepEqual(said(), [], output);
  }
  answers('2.1.999 (Claude Code)', 1);
  assert.deepEqual(said(), [], 'it fails');
  tool('claude', "trap '' TERM\necho '2.1.999 (Claude Code)'\nexec /bin/sleep 60");
  const before = Date.now();
  assert.deepEqual(said(), [], 'it does not answer');
  assert.ok(Date.now() - before < 30_000);

  // After what is said of a key.
  tool('claude', `echo >> "${join(home, 'asked')}"\necho '2.1.359 (Claude Code)'`);
  const key = join(home, 'key');
  writeFileSync(key, KEY, { mode: 0o600 });
  writeFileSync(join(repo, '.claude', 'settings.json'), '{"env":{"ANTHROPIC_API_KEY":"x"}}');
  const [rival, last, ...more] = said(key);
  assert.deepEqual([last, more], [newer('2.1.359'), []]);
  assert.match(rival, / sets ANTHROPIC_API_KEY /);
  rmSync(join(home, 'asked'));
  // Nobody to tell: the version is not asked. Refused: it is not said.
  real.preflight(repo, 'manual');
  real.preflight(repo, 'manual', key);
  trust(false);
  const heard = [];
  assert.throws(() => real.preflight(repo, 'manual', undefined, (text) => heard.push(text)), refused('not-trusted'));
  assert.deepEqual([heard, existsSync(join(home, 'asked'))], [[], false]);
});

// `systemctl` replaced by a script: a unit is a file of `units`, and nothing answers while `silent` is there.
function unitsOf(t) {
  const { PATH } = process.env;
  t.after(() => Object.assign(process.env, { PATH }));
  const dir = tempDir(t);
  const [units, silent] = [join(dir, 'units'), join(dir, 'silent')];
  mkdirSync(units);
  const script = `#!/bin/sh
[ -e '${silent}' ] && exit 1
cd '${units}' || exit 1
[ "$2" = stop ] && { shift 2; rm "$@"; exit; }
for pattern; do :; done
for unit in $pattern; do [ ! -e "$unit" ] || echo "$unit loaded active running x"; done
`;
  writeFileSync(join(dir, 'systemctl'), script, { mode: 0o700 });
  process.env.PATH = `${dir}:${PATH}`;
  return { units, silent };
}

test('the real stop waits for systemd to see the groups gone, and leaves the newer attempts alone', async (t) => {
  const { units, silent } = unitsOf(t);
  const names = ['ab-S1-2', 'ab-S1-9', 'ab-S1-10', 'ab-S10-1', 'cd-S1-1'].map((name) => `jorch-${name}.scope`);
  for (const name of [...names, 'silent']) writeFileSync(name === 'silent' ? silent : join(units, name), '');
  let over = false;
  const stopped = real.stop({ id: 'ab' }, { address: 'S1', attempt: 9 }).then(() => (over = true));
  await pause(200);
  assert.equal(over, false, 'no answer does not mean gone');
  rmSync(silent);
  await stopped;
  assert.deepEqual(readdirSync(units).sort(), names.slice(2).sort());
});

test('the sessions of this registry that still have a group are told by a look that stops nothing; without an answer, nobody knows', (t) => {
  const { units, silent } = unitsOf(t);
  assert.deepEqual(real.living({ id: 'ab' }), []);
  const names = ['ab-S1-2', 'ab-S10-1', 'ab-push-S3-1', 'cd-S4-1'].map((name) => `jorch-${name}.scope`);
  for (const name of names) writeFileSync(join(units, name), '');
  assert.deepEqual(real.living({ id: 'ab' }), ['S1', 'S10']);
  assert.deepEqual(readdirSync(units).sort(), names.sort());
  writeFileSync(silent, '');
  assert.equal(real.living({ id: 'ab' }), null);
});

test('the launch file is private and holds a clean environment, with the identity of the session', (t) => {
  const { registry, state } = setup(t);
  t.after(() => delete process.env.JORCH_ADAPTERS);
  process.env.JORCH_ADAPTERS = 'some/adapters.mjs';
  process.env.JORCH_LEAK = 'x';
  t.after(() => delete process.env.JORCH_LEAK);
  const file = tmux.launchFile(registry, { address: 'S1', attempt: 3 }, { cwd: '/', command: ['true'] });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { env } = JSON.parse(readFileSync(file, 'utf8'));
  const identity = Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith('JORCH_')));
  assert.deepEqual(identity, {
    JORCH_SESSION: 'S1', JORCH_ATTEMPT: '3', JORCH_STATE_DIR: state, JORCH_OUT: join(state, 'out', 'S1'),
    JORCH_ADAPTERS: join(process.cwd(), 'some/adapters.mjs'),
  });
  assert.equal(env.PATH, process.env.PATH);
  assert.equal(statSync(env.JORCH_OUT).mode & 0o777, 0o700);
});

test('the fake adapters export what the real ones do', () => {
  for (const [name, value] of Object.entries(real)) {
    assert.equal(typeof fakeAdapters[name], typeof value, name);
    assert.equal(fakeAdapters[name].length, value.length, name);
  }
  assert.equal(scope.groupName({ id: 'ab' }, { address: 'S1', attempt: 2 }), 'jorch-ab-S1-2');
});

// A `tmux` of the test, first in PATH: it writes what it is asked, and finds no window of the name that `lost` holds.
test('a window has the address and the name of its session, and show finds one that version 2a opened', (t) => {
  const dir = tempDir(t);
  const [log, lost] = [join(dir, 'log'), join(dir, 'lost')];
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
[ -e '${dir}/hung' ] && exec sleep 30
case "$*" in *select-window*) [ -e '${lost}' ] && case "$*" in *"$(cat '${lost}')"*) exit 1;; esac;; esac
exit 0
`;
  writeFileSync(join(dir, 'tmux'), script, { mode: 0o700 });
  const { PATH, TMUX } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  delete process.env.TMUX; // whoever runs the tests may be inside one
  t.after(() => {
    process.env.PATH = PATH;
    if (TMUX) process.env.TMUX = TMUX;
    else delete process.env.TMUX;
  });
  const [registry, session] = [{ id: 'ab', dir, all: () => [] }, { address: 'S2', name: 'HELLO', attempt: 3 }];
  const asked = () => {
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    rmSync(log);
    return lines;
  };
  tmux.openWindow(registry, session, ['true']);
  assert.match(asked()[0], / new-window -t =jorch: -d -n S2 HELLO -c /);
  const found = (name) => `-L jorch-ab select-window -t =jorch:=${name}`;
  const attach = '-L jorch-ab attach-session -t =jorch';
  tmux.show(registry, session);
  assert.deepEqual(asked(), [found('S2 HELLO'), attach]);
  // Inside this tmux, the window changes and nothing is attached; inside another one, or one whose name only begins alike, it is.
  const inside = (socket) => {
    process.env.TMUX = `${socket},4242,0`;
    tmux.show(registry, session);
    delete process.env.TMUX;
    return asked();
  };
  assert.deepEqual(inside('/tmp/tmux-1000/jorch-ab'), [found('S2 HELLO')]);
  for (const socket of ['/tmp/tmux-1000/default', '/tmp/tmux-1000/jorch-abc', '/tmp/jorch-ab/default']) {
    assert.deepEqual(inside(socket), [found('S2 HELLO'), attach], socket);
  }
  writeFileSync(lost, 'S2 HELLO');
  tmux.show(registry, session);
  assert.deepEqual(asked(), [found('S2 HELLO'), found('jorch-ab-S2-3'), attach]);
  writeFileSync(lost, '=jorch:=');
  assert.throws(() => tmux.show(registry, session), { code: 'no-window' });
  assert.deepEqual(asked(), [found('S2 HELLO'), found('jorch-ab-S2-3')]);
  // Not there to change a window either: the same refusal.
  process.env.TMUX = '/tmp/tmux-1000/jorch-ab,4242,0';
  assert.throws(() => tmux.show(registry, session), { code: 'no-window' });
  delete process.env.TMUX;
  asked();
  writeFileSync(join(dir, 'hung'), '');
  const before = Date.now();
  assert.throws(() => tmux.show(registry, session), { code: 'no-window' });
  assert.ok(Date.now() - before < 20_000, 'a tmux that hangs is given up');
});

// A `tmux` of the test that opens a window and refuses all the rest.
test('a tmux that refuses the tabs opens the window all the same, with one warning', (t) => {
  const dir = tempDir(t);
  const log = join(dir, 'log');
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$*" in *' new-window '*) exit 0;; esac
echo "refused here" >&2
exit 1
`;
  writeFileSync(join(dir, 'tmux'), script, { mode: 0o700 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  const said = t.mock.method(console, 'error', () => {});
  const session = { address: 'S1', name: 'JORCH', type: 'orchestrator', attempt: 1 };
  assert.equal(tmux.openWindow({ id: 'ab', dir, all: () => [session] }, session, ['true']), 'tmux -L jorch-ab attach');
  const acts = readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[4]);
  assert.deepEqual(acts, ['new-window', 'set-option', 'if-shell', 'source-file']);
  assert.deepEqual(said.mock.calls.map((call) => call.arguments), [['warning: tmux refuses a part of the tab bar: refused here']]);
});

// A `tmux` of the test that has no session until its `new-session`, which it refuses: another start has made it just before.
test('two starts at once, and no window yet: the one that comes second to make the session of tmux opens its window there', (t) => {
  const dir = tempDir(t);
  const [log, refusal, full] = ['log', 'refusal', 'full'].map((name) => join(dir, name));
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$*" in
  *' new-window '*) [ -e '${dir}/made' ] && [ ! -e '${full}' ] && exit 0; echo "no room" >&2; exit 1;;
  *' new-session '*) : > '${dir}/made'; cat '${refusal}' >&2; exit 1;;
esac
`;
  writeFileSync(join(dir, 'tmux'), script, { mode: 0o700 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  // What a start asks of tmux when its `new-session` is refused with this, and what it answers.
  const start = (type, said) => {
    for (const name of ['made', 'log']) rmSync(join(dir, name), { force: true });
    writeFileSync(refusal, `${said}\n`);
    let answer;
    try {
      answer = tmux.openWindow({ id: 'ab', dir, all: () => [] }, { address: 'S2', name: 'P', type, attempt: 1 }, ['true']);
    } catch (error) {
      answer = [error.code, error.message];
    }
    const asked = readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ').slice(4, 8).join(' '));
    return [answer, asked.filter((line) => line.startsWith('new-'))];
  };
  const duplicate = 'duplicate session: jorch';
  for (const [type, window] of [['run', 'new-window -t =jorch: -d'], ['orchestrator', 'new-window -b -t =jorch:0']]) {
    assert.deepEqual(start(type, duplicate), ['tmux -L jorch-ab attach', [window, 'new-session -s jorch -d', window]], type);
  }
  const window = 'new-window -t =jorch: -d';
  assert.deepEqual(start('run', 'no server'), [['no-window', 'tmux cannot open a window: no server\n'], [window, 'new-session -s jorch -d']]);
  writeFileSync(full, '');
  assert.deepEqual(start('run', duplicate), [['no-window', 'tmux cannot open a window: no room\n'], [window, 'new-session -s jorch -d', window]]);
});

test('a tmux that hangs on a tab is not asked for the tabs of the other sessions', (t) => {
  const dir = tempDir(t);
  const log = join(dir, 'log');
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$*" in *' set-option '*) exec sleep 30;; esac
`;
  writeFileSync(join(dir, 'tmux'), script, { mode: 0o700 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  const said = t.mock.method(console, 'error', () => {});
  const sessions = ['S1', 'S2', 'S3'].map((address) => ({ address, name: 'P', type: 'run', attempt: 1 }));
  assert.equal(tmux.openWindow({ id: 'ab', dir, all: () => sessions }, sessions[2], ['true']), 'tmux -L jorch-ab attach');
  const acts = readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ')[4]);
  assert.deepEqual(acts, ['new-window', 'set-option', 'source-file']);
  assert.deepEqual(said.mock.calls.map((call) => call.arguments),
    [['warning: tmux does not answer, so some tabs may not say what their session is: spawnSync tmux ETIMEDOUT']]);
});

test('a start: claimed by the window, reported by the harness, its launch file gone', async (t) => {
  const { fake, registry, state, repo, active } = setup(t);
  await active();
  const [only, ...others] = fake.runs();
  assert.equal(others.length, 0);
  const { process: pane, harness_id: id, ...session } = row(registry);
  assert.equal(session.state, 'active');
  assert.equal(session.holder, null);
  assert.deepEqual([only.address, only.attempt, only.cwd, only.resumed, only.id], ['S1', 1, repo, false, id]);
  assert.ok(isAlive(pane));
  assert.notEqual(JSON.parse(pane).pid, only.pid);
  assert.deepEqual(readdirSync(join(state, 'out', 'S1')), ['settings.json']); // what the start keeps
  assert.deepEqual(fake.groups(), ['S1-1']);
});

test('a window whose claim is refused runs no harness', async (t) => {
  const { fake, registry, reserve, open } = setup(t);
  fake.set({ hold: true });
  open(reserve());
  await until('the window', () => fake.groups().length === 1);
  seed(registry, (tx) => takeRights(tx, 'S1'));
  fake.set({});
  await until('the end of the window', () => fake.groups().length === 0);
  assert.deepEqual(fake.runs(), []);
  assert.equal(row(registry).process, null);
});

test('the window ends with its harness, and a detached child stays until its group is stopped', async (t) => {
  const { fake, registry, active } = setup(t);
  const harness = await active();
  const file = await harness.detach();
  const size = () => statSync(file).size;
  await harness.die();
  await until('the end of the window', () => !isAlive(row(registry).process));
  const before = size();
  await until('the child still writes', () => size() > before);
  assert.deepEqual(fake.groups(), ['S1-1']);
  await fakeAdapters.stop(registry, { address: 'S1', attempt: 1 });
  assert.deepEqual(fake.groups(), []);
  const after = size();
  await pause(150);
  assert.equal(size(), after);
});

test('stop reaches every attempt of the session up to its own, and neither another session nor another registry', async (t) => {
  const { fake, registry, reserve, open } = setup(t);
  fake.set({ hold: true });
  for (let n = 0; n < 10; n++) reserve();
  const session = row(registry);
  const foreign = { id: 'ffffffff', dir: registry.dir };
  open(session);
  for (const attempt of [2, 9, 10]) open({ ...session, attempt });
  open(row(registry, 'S10'));
  fakeAdapters.open(foreign, { ...session, attempt: 3 }, { cwd: '/', prompt: 'x' });
  const [mine, others] = [['S1-1', 'S1-2', 'S1-9'], ['S1-10', 'S1-3', 'S10-1']];
  await until('the windows', () => fake.groups().length === 6);
  assert.deepEqual(fake.groups(), [...mine, ...others].sort());
  await fakeAdapters.stop(registry, { address: 'S1', attempt: 9 });
  assert.deepEqual(fake.groups(), others);
});

// The witness says whether the folder is still there when the end of its test stops it: it is of the group that `useFake` kills.
// The command stops itself, so only the end of the test ends it; started before `useFake`, it is the last one stopped, and the
// removal follows at once.
test('a test folder goes once what the test started has stopped, though it was made before the helpers that stop it', { timeout: 30_000 }, async (t) => {
  let witness, command;
  t.after(() => [witness, command].forEach((running) => running?.child.kill('SIGKILL')));
  await t.test('leaves a command and a process', async (sub) => {
    const { state, jorch } = makeRepo(sub);
    command = jorch(['export'], { env: { NODE_OPTIONS: "--import=data:text/javascript,process.kill(process.pid,'SIGSTOP')" } });
    useFake(sub, state);
    const script = `trap 'trap "" TERM; test -d "$0" && echo there; exit' TERM; echo ready; while :; do sleep 0.02; done`;
    witness = run('sh', ['-c', script, state], { env: { FAKE_GROUP: `S1-1@${state}` } });
    await once(witness.child.stdout, 'data');
  });
  assert.equal(command.child.signalCode, 'SIGKILL');
  assert.equal((await witness).stdout, 'ready\nthere\n');
});

test('the hooks record the turn and what runs in the background, the waiting command excepted', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  assert.deepEqual([row(registry).turn, row(registry).background], [1, null]);
  const task = (command) => ({ id: 'b1', type: 'shell', status: 'running', description: 'x', command });
  const waiting = [task('jorch wait'), task('/opt/bin/jorch wait')];
  await harness.endTurn([...waiting, task('jorch wait; sleep 9'), { id: 'a', type: 'subagent' }]);
  const { turn, background } = row(registry);
  assert.equal(turn, 0);
  assert.deepEqual(JSON.parse(background).map(({ command }) => command), ['jorch wait; sleep 9', undefined]);
  await harness.type('Go on', { origin: 'peer' });
  assert.equal(row(registry).turn, 1);
  await harness.endTurn(null);
  assert.equal(row(registry).background, null); // the harness did not say: unknown
});

test('a turn that ends on an error is over, what runs in the background is unknown, and the orchestrator is told', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  await harness.endTurn([]);
  await harness.type('Go on', { origin: 'peer' });
  await harness.failTurn('server_error');
  assert.deepEqual([row(registry).turn, row(registry).background, row(registry).state], [0, null, 'active']);
  const [{ text, ...notice }, ...others] = registry.all('SELECT recipient, kind, object, text FROM notice');
  assert.deepEqual([{ ...notice }, others], [{ recipient: 'S0', kind: 'turn-failed', object: 'S1' }, []]);
  assert.match(text, /server_error.*\nNext: tell the human/);
});

test('a turn that the human stops is over, and only a run tells the orchestrator', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  await harness.interrupt('permission_denied');
  assert.deepEqual([row(registry).turn, row(registry).background], [0, null]);
  const [{ kind, object, text }, ...others] = registry.all('SELECT kind, object, text FROM notice');
  assert.deepEqual([kind, object, others], ['turn-failed', 'S1', []]);
  assert.match(text, /stopped by the human \(permission_denied\).*\nNext: /);
  seed(registry, (tx) => tx.run('DELETE FROM run'));
  await harness.type('Go on', { origin: 'peer' });
  await harness.interrupt();
  assert.deepEqual([row(registry).turn, registry.all('SELECT kind FROM notice').length], [0, 1]);
});

test('a dialog is recorded until the turn ends, a new prompt or an answer', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  const dialog = () => row(registry).dialog && JSON.parse(row(registry).dialog);
  const ends = [
    () => harness.endTurn([]),
    () => harness.type('Go on', { origin: 'peer' }),
    () => harness.answer({ questions: [{ question: 'Which?', header: 'h', options: [] }] }, 'x'),
    () => harness.failTurn('server_error'),
    () => harness.interrupt(),
  ];
  for (const end of ends) {
    await harness.permission('AskUserQuestion');
    assert.equal(dialog().tool, 'AskUserQuestion');
    assert.ok(Math.abs(Date.now() - dialog().since) < 60_000);
    await end();
    assert.equal(dialog(), null);
  }
});

test('the end of a turn, however it ends, starts the delays of what it has received; a compaction or a clear forgets', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  const item = () => registry.get('SELECT marks, since FROM notice WHERE id = 1');
  const { stderr } = await harness.jorch('status');
  assert.equal(stderr, '');
  seed(registry, (tx) => notify(tx, 'S1', 'sent-back', 'S1', 'what', 'next'));
  assert.equal(item().since, null); // created during the turn
  for (const end of [() => harness.endTurn([]), () => harness.failTurn('x'), () => harness.interrupt()]) {
    seed(registry, (tx) => tx.run('UPDATE notice SET since = NULL'));
    await end();
    assert.ok(item().since);
  }
  for (const forget of [() => harness.compact(), () => harness.clear()]) {
    assert.match((await harness.jorch('status')).stderr, /^notice 1: /);
    assert.equal(item().marks, 1);
    await forget();
    assert.equal(item().marks, 0);
  }
});

test('a hook waits for a registry that is busy longer than a command would', async (t) => {
  const { registry, state, active } = setup(t);
  const harness = await active();
  await harness.endTurn([]);
  const other = new DatabaseSync(join(state, 'registry.db'));
  t.after(() => other.close());
  other.exec('BEGIN IMMEDIATE');
  const typed = harness.type('Go on', { origin: 'peer' });
  await pause(6000);
  other.exec('ROLLBACK');
  await typed;
  assert.equal(row(registry).turn, 1);
});

test('a turn of the orchestrator that ends on an error sends it no notice: it would only wake itself up', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  seed(registry, (tx) => tx.run('DELETE FROM run'));
  await harness.failTurn('server_error');
  assert.deepEqual([row(registry).turn, registry.all('SELECT kind FROM notice')], [0, []]);
});

test('a cleared conversation adds a transcript, and a resume goes on with the last one', async (t) => {
  const { fake, registry, reserve, open, active } = setup(t);
  const harness = await active();
  const first = row(registry).harness_id;
  await harness.clear();
  const second = row(registry).harness_id;
  assert.notEqual(second, first);
  seed(registry, (tx) => tx.run("UPDATE session SET state = 'reported' WHERE address = 'S1'"));
  await harness.die();
  await fakeAdapters.stop(registry, row(registry));
  open(reserve('S1'), 'Go on.');
  await until('the resume', () => row(registry).turn === 1);
  assert.equal(row(registry).state, 'reported');
  const last = fake.runs().at(-1);
  assert.deepEqual([last.id, last.attempt, last.resumed], [second, 2, true]);
  const paths = registry.all("SELECT * FROM transcript WHERE session = 'S1'").map(({ path }) => path);
  assert.equal(paths.length, 2);
  const sent = ['Follow the plan.', 'Go on.'].map(real.fingerprint);
  assert.equal(real.whoWrote(paths, sent, []), 'machine-only');
  await fake.harness('S1').type('Wait', { during: true });
  assert.equal(real.whoWrote(paths, sent, []), 'human');
});

test('stopped with a command in the background, a session still reads as the machine; with words left in its queue, it does not', async (t) => {
  const { registry, reserve, open, active, fake } = setup(t);
  let harness = await active();
  await harness.endTurn([{ id: 'b1', type: 'shell', status: 'running', description: 'x', command: 'jorch wait' }]);
  await fakeAdapters.stop(registry, row(registry));
  const [{ path }] = registry.all('SELECT path FROM transcript');
  const who = () => real.whoWrote([path], ['Follow the plan.', 'Go on.'].map(real.fingerprint), []);
  assert.match(readFileSync(path, 'utf8').trim().split('\n').at(-1), /"enqueue".*<task-notification>.*killed/);
  assert.equal(who(), 'machine-only');
  open(reserve('S1'), 'Go on.');
  await until('the resume', () => row(registry).turn === 1);
  harness = fake.harness('S1');
  await harness.type('Done', { origin: 'peer', during: true });
  assert.equal(who(), 'machine-only');
  await harness.queue('Wait');
  await fakeAdapters.stop(registry, row(registry));
  assert.equal(who(), 'unknown');
});

test('an answer decides the gate through the hook, a free text does not', async (t) => {
  const { registry, active } = setup(t);
  const harness = await active();
  seed(registry, (tx) => tx.run("UPDATE session SET state = 'reported' WHERE address = 'S1'"));
  const { stdout, stderr } = await harness.jorch('gate', 'ask', 'closure');
  assert.equal(stderr, '');
  const input = JSON.parse(stdout);
  const paths = registry.all('SELECT path FROM transcript').map(({ path }) => path);
  const gates = () => registry.get('SELECT * FROM gate ORDER BY id DESC');
  const ids = () => registry.all('SELECT tool_use FROM gate WHERE tool_use IS NOT NULL').map(({ tool_use: id }) => id);
  const who = (since) => real.whoWrote(paths, [real.fingerprint('Follow the plan.')], ids(), since);
  const { label } = input.questions[0].options[0];
  // The row of the answer comes after the hook: the next command of the session judges it.
  const answers = async (...args) => (await harness.answer(...args), harness.jorch('gate', 'list'));
  await answers(input);
  assert.deepEqual([gates().state, who()], ['asked', 'machine-only']);
  await answers(input, label);
  assert.deepEqual([gates().state, who()], ['decided', 'machine-only']);
  await answers(input, 'Later');
  assert.equal(who(), 'human');
  await pause(5);

  // A note joined to the answer that decides is newer than the decision: the human has said something since.
  const again = JSON.parse((await harness.jorch('gate', 'ask', 'closure')).stdout);
  await answers(again, label, 'After the tests');
  assert.partialDeepStrictEqual(gates(), { id: 2, state: 'decided', decision: 'close', tool_use: null });
  assert.equal(who(gates().decided_at), 'human');
  const pure = JSON.parse((await harness.jorch('gate', 'ask', 'closure')).stdout);
  await answers(pure, label);
  assert.deepEqual([gates().id, who(gates().decided_at), who()], [3, 'machine-only', 'human']);
});

test('any event tells of its conversation: one whose start was lost is known at the next event', async (t) => {
  const { registry, jorch, active } = setup(t);
  await active();
  const events = ['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'PermissionRequest', 'PostToolUse'];
  for (const event of events) {
    const input = JSON.stringify({ hook_event_name: event, session_id: `after-${event}`, transcript_path: `/${event}` });
    await jorch(['hook'], { env: { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' }, input });
    assert.equal(row(registry).harness_id, `after-${event}`);
  }
  const paths = registry.all('SELECT path FROM transcript').map(({ path }) => path);
  assert.deepEqual(paths.slice(1).sort(), events.map((event) => `/${event}`).sort());
});

test('a hook exits 0 and prints nothing, whatever happens', async (t) => {
  const { registry, jorch, active } = setup(t);
  await active();
  const { harness_id: id } = row(registry);
  const [{ path }] = registry.all('SELECT path FROM transcript');
  const payload = JSON.stringify({ hook_event_name: 'Stop', session_id: id, transcript_path: path, background_tasks: [] });
  const silent = { code: 0, signal: null, stdout: '', stderr: '' };
  const S1 = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
  const cases = [
    [{ ...S1, JORCH_ATTEMPT: '0' }, payload],
    [{}, payload],
    [S1, 'not json'],
    [S1, '{"hook_event_name":"Other"}'],
    [S1, '{"hook_event_name":"PostToolUse"}'],
    [{ ...S1, JORCH_STATE_DIR: '/dev/null' }, payload],
  ];
  for (const [env, input] of cases) {
    assert.deepEqual({ ...(await jorch(['hook'], { env, input })) }, silent);
    assert.equal(row(registry).turn, 1);
  }
  assert.deepEqual({ ...(await jorch(['hook'], { env: S1, input: payload })) }, silent);
  assert.equal(row(registry).turn, 0);
  // The same conversation, its file moved: the last path given is the one to read.
  const moved = { hook_event_name: 'SessionStart', session_id: id, transcript_path: '/moved' };
  assert.deepEqual({ ...(await jorch(['hook'], { env: S1, input: JSON.stringify(moved) })) }, silent);
  assert.deepEqual(registry.all('SELECT path FROM transcript').map(({ path }) => path), ['/moved']);
});

test('the pane gives the exit code of its harness and starts it where it is told', async (t) => {
  const { registry, reserve, repo } = setup(t);
  const command = ['sh', '-c', 'pwd > "$JORCH_OUT/seen"; exit 7'];
  const file = tmux.launchFile(registry, reserve(), { cwd: repo, command });
  const pane = fileURLToPath(new URL('../src/runner/pane.mjs', import.meta.url));
  assert.equal((await run(process.execPath, [pane, file])).code, 7);
  assert.equal(readFileSync(join(registry.dir, 'out/S1/seen'), 'utf8').trim(), repo);
  assert.equal(existsSync(file), false);
});

test('a harness that ends before its start leaves why, with the last lines of its window; after it, nothing', async (t) => {
  const { root, registry, reserve, repo } = setup(t);
  // The window as tmux gives it: the pane that is asked for, then more than what is kept.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const lines = 'echo "$*"; for i in 1 2 3 4 5; do echo "line $i"; echo; done; printf "%0600d end\\n" 0';
  writeFileSync(join(bin, 'tmux'), `#!/bin/sh\n${lines}\n`, { mode: 0o700 });
  const pane = fileURLToPath(new URL('../src/runner/pane.mjs', import.meta.url));
  const ends = async (session, script) => {
    const file = tmux.launchFile(registry, session, { cwd: repo, command: ['sh', '-c', script] });
    const env = { PATH: `${bin}:${process.env.PATH}`, TMUX: 'x', TMUX_PANE: '%7' };
    await run(process.execPath, [pane, file], { env });
    return tmux.takeFailure(registry, session);
  };
  const session = reserve();
  const why = await ends(session, 'exit 7');
  assert.match(why, /^exit code 7: [^\n]*0 end$/);
  assert.ok(why.length < 520, why);
  assert.equal(tmux.takeFailure(registry, session), null, 'read once');
  seed(registry, (tx) => tx.run("UPDATE session SET process = NULL, holder = NULL, deadline = NULL"));
  assert.match(await ends(reserve('S1'), 'kill -9 $$'), /^SIGKILL: /);
  seed(registry, (tx) => tx.run("UPDATE session SET process = NULL, holder = NULL, deadline = NULL"));
  assert.match(await ends(reserve('S1'), 'x'.repeat(2 ** 18)), /E2BIG/); // thrown, where the others are an event

  seed(registry, (tx) => tx.run("UPDATE session SET process = NULL, holder = NULL, deadline = NULL"));
  // Nobody waits for this start any more.
  const late = `UPDATE session SET deadline = 0 WHERE address = 'S1'`;
  const sql = join(root, 'sql.mjs');
  writeFileSync(sql, `import { DatabaseSync } from 'node:sqlite';\nnew DatabaseSync(process.argv[2]).exec(process.argv[3]);`);
  const does = (statement) => `'${process.execPath}' '${sql}' '${join(registry.dir, 'registry.db')}' "${statement}"; exit 7`;
  assert.equal(await ends(reserve('S1'), does(late)), null);
  seed(registry, (tx) => tx.run("UPDATE session SET process = NULL, holder = NULL, deadline = NULL"));

  // Its start is reported: what the window shows is the conversation, which is kept nowhere else.
  assert.equal(await ends(reserve('S1'), does("UPDATE session SET holder = NULL WHERE address = 'S1'")), null);
});

// ---- The limits of memory ----

const GB = 1024 ** 3;
const percent = (share) => Math.max(GB, Math.floor((totalmem() * share) / 100));

// `systemctl` replaced by a script that notes its arguments: the version and the controllers of the user manager are the ones that the
// test gives, and `refuse` makes `set-property` fail.
function memoryHost(t) {
  const { PATH } = process.env;
  t.after(() => Object.assign(process.env, { PATH }));
  const dir = tempDir(t);
  const [bin, state, cgroup] = ['bin', 'state', 'cgroup'].map((name) => join(dir, name));
  [bin, state, cgroup].forEach((folder) => mkdirSync(folder));
  const [log, refuse] = [join(dir, 'log'), join(dir, 'refuse')];
  const set = ({ version = '259 (259.9-1)', group = `/../../..${cgroup}`, controllers = 'cpu memory pids', setting, down = false } = {}) => {
    if (controllers === null) rmSync(join(cgroup, 'cgroup.controllers'), { force: true });
    else writeFileSync(join(cgroup, 'cgroup.controllers'), `${controllers}\n`);
    writeFileSync(join(bin, 'systemctl'), `#!/bin/sh
echo "$*" >> '${log}'
case "$2" in
  show) ${down ? 'exit 1;; unused) ' : ''}printf 'Version=%s\\nControlGroup=%s\\n' '${version}' '${group}';;
  set-property) if [ -e '${refuse}' ]; then read -r what < '${refuse}'; case "$*" in
    *"$what"*) echo 'Failed to set unit properties:' >&2; echo 'no such thing' >&2; exit 1;; esac; fi;;
esac
`, { mode: 0o700 });
    writeFileSync(join(state, 'config.json'), setting === undefined ? '{}' : JSON.stringify({ memory: setting }));
    rmSync(log, { force: true });
  };
  process.env.PATH = bin;
  const said = t.mock.method(console, 'error', () => {});
  const registry = { id: 'ab', dir: state };
  const start = (setting, more = {}) => {
    set({ setting, ...more });
    said.mock.resetCalls();
    const command = scope.wrap(registry, 'unit', ['true']);
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    return {
      command,
      set: calls.filter((call) => call.startsWith('--user set-property ')),
      said: said.mock.calls.map(({ arguments: [text] }) => text),
    };
  };
  return { registry, state, refuse, set, start, log };
}

const BEFORE = ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--unit=unit', '--property=TimeoutStopSec=5'];
const limited = (session, swap = true) => [
  ...BEFORE, '--slice=app-jorch-ab.slice', ...(session ? [`--property=MemoryMax=${session}`] : []),
  ...(swap ? ['--property=MemorySwapMax=0', '--property=OOMPolicy=continue'] : []), '--', 'true',
];
const WEIGHED = '--user set-property --runtime app-jorch.slice CPUWeight=20';
const sliceSet = (total, swap = 0) => [WEIGHED, `--user set-property --runtime app-jorch-ab.slice MemoryMax=${total} MemorySwapMax=${swap}`];

test('each group has the limit of a session and no swap, and the slice of its registry the total, set before it starts', (t) => {
  const { start } = memoryHost(t);
  for (const [setting, session, total] of [
    [undefined, percent(40), percent(60)],
    [{ session: '2G', total: '3072M' }, 2 * GB, 3 * GB],
    [{ session: '100%', total: '100%' }, percent(100), percent(100)],
  ]) {
    assert.deepEqual(start(setting), { command: limited(session), set: sliceSet(total), said: [] }, JSON.stringify(setting));
  }
  // `none` takes a limit out; the swap stays closed as long as one of the two is there. The former total is taken out too.
  assert.deepEqual(start({ session: 'none' }), { command: limited(null), set: sliceSet(percent(60)), said: [] });
  assert.deepEqual(start({ total: 'none' }), { command: limited(percent(40)), set: sliceSet('infinity'), said: [] });
  assert.deepEqual(start({ session: 'none', total: 'none' }),
    { command: limited(null, false), set: sliceSet('infinity', 'infinity'), said: [] });
});

test('the group of a push has the same limits, beside its own', (t) => {
  const { registry, set } = memoryHost(t);
  set();
  const [unit, ...rest] = scope.apart(registry, 'repo', 60_000, ['true']).slice(5);
  assert.match(unit, /^--unit=jorch-ab-push-repo-\d+$/);
  assert.deepEqual(rest, ['--property=TimeoutStopSec=5', '--slice=app-jorch-ab.slice', `--property=MemoryMax=${percent(40)}`,
    '--property=MemorySwapMax=0', '--property=OOMPolicy=continue', '--property=RuntimeMaxSec=60', '--', 'true']);
});

test('a wrong setting of memory is said in one line, and the group has the default in its place', (t) => {
  const { state, start } = memoryHost(t);
  const { command, said } = start({ session: '1M' });
  assert.deepEqual(command, limited(percent(40)));
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`^warning: ${join(state, 'config.json')}: memory\\.session must be .*, not "1M": left out$`));
});

test('a machine that cannot limit a group starts it all the same, and says why in one line', (t) => {
  const { start } = memoryHost(t);
  const none = (why) => ({ command: [...BEFORE, '--', 'true'], set: [], said: [`warning: no limit of memory is set: ${why}`] });
  assert.deepEqual(start(undefined, { version: '252 (252.22-1~deb12u1)' }), none('systemd 252 is older than 253'));
  assert.deepEqual(start(undefined, { version: '252.22-1' }), none('systemd 252 is older than 253'));
  assert.deepEqual(start(undefined, { version: 'x' }), none('systemd of an unknown version is older than 253'));
  assert.deepEqual(start(undefined, { version: '253 (253-1)' }).command, limited(percent(40)));
  const controller = none('the user manager of systemd has no memory controller');
  assert.deepEqual(start(undefined, { controllers: 'cpu pids' }), controller);
  assert.deepEqual(start(undefined, { controllers: null }), controller);
  assert.deepEqual(start(undefined, { group: '' }), controller);
  assert.deepEqual(start(undefined, { down: true }), none('systemd does not answer'));
  // Nothing was asked, so nothing is missing.
  assert.deepEqual(start({ session: 'none', total: 'none' }, { version: '252' }), { command: [...BEFORE, '--', 'true'], set: [], said: [] });
});

test('a total that cannot be set is said, and the group starts with the limit of a session', (t) => {
  const { refuse, start } = memoryHost(t);
  writeFileSync(refuse, 'MemoryMax');
  const { command, set, said } = start();
  assert.deepEqual([command, set], [limited(percent(40)), sliceSet(percent(60))]);
  assert.deepEqual(said, ['warning: the limit of memory of all sessions together cannot be set: Failed to set unit properties: no such thing']);
});

test('a CPU weight of jorch that cannot be set is said, and the limits of memory are set all the same', (t) => {
  const { refuse, start } = memoryHost(t);
  writeFileSync(refuse, 'CPUWeight');
  const { command, set, said } = start();
  assert.deepEqual([command, set], [limited(percent(40)), sliceSet(percent(60))]);
  assert.deepEqual(said, ['warning: the CPU weight of jorch cannot be set: Failed to set unit properties: no such thing']);
});

test('the file that runs before each Bash command raises what the shell starts, says nothing, and is a copy of the session', (t) => {
  const dir = tempDir(t);
  const { CLAUDE_ENV_FILE: file, ...more } = shellEnv(dir);
  assert.deepEqual([file, more], [join(dir, 'shell-env.sh'), {}]);
  assert.equal(statSync(file).mode & 0o777, 0o400);
  const script = `set -o noclobber -e; . '${file}'; cat /proc/self/oom_score_adj`;
  const done = execFileSync('bash', ['-c', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(done, '500\n');
  // What a command has put in its place does not outlive the next start.
  chmodSync(file, 0o600);
  writeFileSync(file, 'echo mine\n', { flag: 'a' });
  shellEnv(dir);
  assert.ok(!readFileSync(file, 'utf8').includes('mine'));
  rmSync(file);
  mkdirSync(join(file, 'x'), { recursive: true });
  shellEnv(dir);
  assert.ok(statSync(file).isFile());
});

// The pane on a harness that is a shell script. `events` is the count of the kills that it reads.
function killedPane(t) {
  const { registry, reserve, repo, root } = setup(t);
  const events = join(root, 'memory.events');
  const pane = fileURLToPath(new URL('../src/runner/pane.mjs', import.meta.url));
  const count = (kills) => writeFileSync(events, `oom 7\noom_kill ${kills}\noom_group_kill 9\n`);
  reserve(); // makes S1
  return async (script, before = 0) => {
    if (before === null) rmSync(events, { force: true });
    else count(before);
    seed(registry, (tx) => tx.run('UPDATE session SET process = NULL, holder = NULL, deadline = NULL'));
    const session = reserve('S1');
    const grows = `kill_one() { printf 'oom_kill %s\\n' "$1" > '${events}'; }; ${script}`;
    const file = tmux.launchFile(registry, session, { cwd: repo, command: ['sh', '-c', grows], env: { JORCH_MEMORY_EVENTS: events } });
    const { code } = await run(process.execPath, [pane, file]);
    return { code, killed: tmux.wasKilled(registry, session) };
  };
}

test('the pane notes a harness ended by SIGKILL within 5 seconds of a kill for lack of memory, and no other end', async (t) => {
  const ends = killedPane(t);
  // At its end, or seen a while before it.
  assert.equal((await ends('kill_one 1; kill -9 $$')).killed, true);
  assert.equal((await ends('sleep 1.5; kill_one 1; sleep 2; kill -9 $$')).killed, true);
  assert.equal((await ends('kill_one 3; kill -9 $$', 2)).killed, true);
  // Long before it.
  assert.equal((await ends('sleep 1.5; kill_one 1; sleep 7; kill -9 $$')).killed, false);
  // No kill since the start, another end, a count that cannot be read at first or at all.
  assert.equal((await ends('kill -9 $$', 3)).killed, false);
  assert.deepEqual(await ends('kill_one 1; exit 137'), { code: 137, killed: false });
  assert.equal((await ends('kill_one 1; kill -TERM $$')).killed, false);
  assert.equal((await ends('kill_one 5; kill -9 $$', null)).killed, false);
  assert.equal((await ends('echo odd > "$JORCH_MEMORY_EVENTS"; kill -9 $$')).killed, false);
});

test('the pane takes back the mark of the commands before it starts the harness, and lowers nothing else', async (t) => {
  const { registry, reserve, repo } = setup(t);
  const pane = fileURLToPath(new URL('../src/runner/pane.mjs', import.meta.url));
  // Under a value that a shell has set, where the system allows it.
  const under = async (value) => {
    seed(registry, (tx) => tx.run('UPDATE session SET process = NULL, holder = NULL, deadline = NULL'));
    const command = ['sh', '-c', 'cat /proc/self/oom_score_adj > "$JORCH_OUT/adj"'];
    const file = tmux.launchFile(registry, reserve('S1'), { cwd: repo, command });
    const script = `echo ${value} > /proc/self/oom_score_adj 2> /dev/null || exit 9; exec "$0" "$1" "$2"`;
    const { code } = await run('sh', ['-c', script, process.execPath, pane, file]);
    return code === 9 ? null : Number(readFileSync(join(registry.dir, 'out/S1/adj'), 'utf8'));
  };
  reserve(); // makes S1
  assert.equal(await under(500), 200);
  assert.equal(await under(200), 200);
  const low = await under(100);
  assert.ok(low === null || low === 100, String(low));
});

// ---- The temporary folder of a session ----

// `start(from)`: the TMPDIR and CLAUDE_CODE_TMPDIR that a session gets from a start made with this TMPDIR. `said`: the warnings.
function temporary(t) {
  const { registry } = setup(t);
  const machine = tempDir(t);
  const { TMPDIR } = process.env;
  t.after(() => (process.env.TMPDIR = TMPDIR));
  const said = t.mock.method(console, 'error', () => {});
  const start = (from, address = 'S1', attempt = 1) => {
    process.env.TMPDIR = from;
    const file = tmux.launchFile(registry, { address, attempt }, { cwd: '/', command: ['true'] });
    const { env } = JSON.parse(readFileSync(file, 'utf8'));
    return [env.TMPDIR, env.CLAUDE_CODE_TMPDIR];
  };
  const parent = join(machine, `jorch-${registry.id}`);
  return { registry, machine, parent, start, warnings: () => said.mock.calls.map(({ arguments: [text] }) => text) };
}
const mode = (path) => statSync(path).mode & 0o777;

test('each start gives a session a folder that only its user reads, and a resume finds what was left there', (t) => {
  const { machine, parent, start, warnings } = temporary(t);
  const own = join(parent, 'S1');
  assert.deepEqual(start(relative(process.cwd(), machine)), [own, own]); // the harness runs elsewhere
  assert.deepEqual([mode(parent), mode(own)], [0o700, 0o700]);
  writeFileSync(join(own, 'left'), 'x');
  for (const path of [parent, own]) fs.chmodSync(path, 0o755);
  assert.deepEqual(start(machine, 'S1', 2), [own, own]);
  assert.deepEqual([mode(parent), mode(own), readFileSync(join(own, 'left'), 'utf8')], [0o700, 0o700, 'x']);
  assert.deepEqual(warnings(), []);
});

test('a session started from another one gets its folder beside it; any other TMPDIR is a temporary folder as it is', (t) => {
  const { registry, machine, parent, start } = temporary(t);
  const [first] = start(machine);
  const beside = join(parent, 'S2');
  for (const from of [first, `${first}/`]) assert.deepEqual(start(from, 'S2'), [beside, beside], from);
  // Below the folder of a session, a session of another registry, and names that are no address.
  const others = [join(first, 'below'), join(machine, 'jorch-other', 'S1'), join(parent, 'S1x'), join(parent, 'xS1')];
  for (const from of others) {
    mkdirSync(from, { recursive: true });
    const nested = join(from, `jorch-${registry.id}`, 'S2');
    assert.deepEqual(start(from, 'S2'), [nested, nested], from);
  }
});

test('a link or what another user owns in the place of a folder is not used, and one warning says why', (t) => {
  const made = temporary(t);
  const { registry, start, warnings } = made;
  const elsewhere = tempDir(t);
  fs.chmodSync(elsewhere, 0o755);
  const cases = {
    folder: (parent) => [mkdirSync(parent), symlinkSync(elsewhere, join(parent, 'S1'))],
    parent: (parent) => symlinkSync(elsewhere, parent),
    dangling: (parent) => [mkdirSync(parent), symlinkSync(join(elsewhere, 'gone'), join(parent, 'S1'))],
    file: (parent) => [mkdirSync(parent), writeFileSync(join(parent, 'S1'), 'x')],
  };
  let count = 0;
  for (const [name, put] of Object.entries(cases)) {
    const machine = tempDir(t);
    put(join(machine, `jorch-${registry.id}`));
    assert.deepEqual(start(machine), [machine, undefined], name);
    assert.equal(warnings().length, ++count, name);
    assert.match(warnings().at(-1), /^warning: S1 has no temporary folder of its own: \S+ is not a folder of yours$/, name);
  }
  assert.deepEqual([mode(elsewhere), readdirSync(elsewhere)], [0o755, []]);

  const machine = tempDir(t);
  start(machine);
  const uid = process.getuid();
  const mocked = t.mock.method(process, 'getuid', () => uid + 1);
  assert.deepEqual(start(machine, 'S1', 2), [machine, undefined]);
  assert.match(warnings().at(-1), /jorch-\S+ is not a folder of yours$/);
  mocked.mock.restore();
});

test('a folder that cannot be made: the session starts as before, never in the folder of the session that starts it', (t) => {
  const { machine, parent, start, warnings } = temporary(t);
  const file = join(machine, 'file');
  writeFileSync(file, '');
  assert.deepEqual(start(file), [file, undefined]);
  assert.match(warnings().join('\n'), /^warning: S1 has no temporary folder of its own: [^\n]*ENOTDIR[^\n]*$/);
  const [first] = start(machine);
  writeFileSync(join(parent, 'S2'), '');
  assert.deepEqual(start(first, 'S2'), [machine, undefined]);
});

test('the parent taken by the removal of its last folder, just as this one is made: made again', (t) => {
  const { machine, parent, start, warnings } = temporary(t);
  const { mkdirSync: make } = fs;
  let taken = false;
  const mocked = t.mock.method(fs, 'mkdirSync', (path, ...more) => {
    if (path === join(parent, 'S1') && !taken) {
      taken = true;
      fs.rmdirSync(parent);
    }
    return make(path, ...more);
  });
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  assert.deepEqual(start(machine), [join(parent, 'S1'), join(parent, 'S1')]);
  assert.deepEqual([taken, warnings()], [true, []]);
});

// A `tmux` of the test, which writes the TMPDIR that it is given.
test('a tmux server that a session starts has the temporary folder of the machine', (t) => {
  const { registry, machine, parent, start } = temporary(t);
  const [own] = start(machine);
  const dir = tempDir(t);
  const log = join(dir, 'log');
  writeFileSync(join(dir, 'tmux'), `#!/bin/sh\necho "$TMPDIR" >> '${log}'\n`, { mode: 0o700 });
  const { PATH } = process.env;
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  const session = { address: 'S2', name: 'P', type: 'run', attempt: 1 };
  const given = (from) => {
    process.env.TMPDIR = from;
    tmux.openWindow({ id: registry.id, dir, all: () => [session] }, session, ['true']);
    const found = [...new Set(readFileSync(log, 'utf8').trim().split('\n'))];
    rmSync(log);
    return found;
  };
  assert.deepEqual(given(own), [machine]);
  assert.deepEqual(given(join(parent, 'S1', 'below')), [join(parent, 'S1', 'below')]);
});
